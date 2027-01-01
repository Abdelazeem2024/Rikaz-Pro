// Rikaz 1.3.5 note 44 — light assistant: numeric condition, period,
// lists/comparison (note 43), explicit apology, per-screen suggestions,
// Ctrl+K quick ask, pack test button. Rules only; numbers from program.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const core = html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0];
const A = new Function(core + ';return{asstAnswerCtx,asstSuggestFor,asstNorm};')();
const data = {
  clients: [{ name: 'أحمد', remain: 15000 }, { name: 'سارة', remain: 3000 }, { name: 'خالد', remain: 0 }],
  products: [{ name: 'سماد', stockDerived: 3, price: 100 }, { name: 'مبيد', stockDerived: 50, price: 200 }],
  invoices: [{ client: 'أحمد', net: 5000 }, { client: 'سارة', net: 1000 }],
  delegates: [], custody: [], todaySales: 100, todayInvoices: 1,
  periods: {
    month: { sales: 9000, count: 9, returns: 500, collections: 7000, expenses: 800 },
    week: { sales: 2000, count: 2, returns: 0, collections: 1500, expenses: 100 },
    last30: { sales: 12000, count: 12, returns: 600, collections: 9000, expenses: 900 },
  },
};
const ask = q => A.asstAnswerCtx(q, data, {});

test('note44 numeric condition: Arabic digits, thousands, ranked list', () => {
  assert.match(ask('مين عليه أكتر من ١٠ آلاف؟').text, /أحمد — 15,000\.00/);
  assert.doesNotMatch(ask('مين عليه أكتر من ١٠ آلاف؟').text, /سارة/);
  assert.match(ask('عملاء عليهم أقل من 5000').text, /سارة — 3,000\.00/);
  assert.match(ask('مين عليه أكتر من خمسة آلاف؟').text, /أحمد/);
  assert.match(ask('أصناف أقل من ٥').text, /سماد \(3\)/);
  assert.match(ask('فواتير فوق 3000').text, /أحمد — 5,000\.00/);
  // top-N is not hijacked by the condition parser
  assert.match(ask('أكبر 2 عملاء مديونية').text, /أكبر 2 عملاء مديونية: 1\) أحمد/);
  // digit runs are not collapsed by elongation normalization
  assert.equal(A.asstNorm('5000'), '5000');
});

test('note44 period in question, same ledger totals', () => {
  assert.match(ask('مبيعات الشهر ده كام؟').text, /9,000\.00 جنيه \(9 فاتورة\)/);
  assert.match(ask('تحصيلات آخر 30 يوم').text, /9,000\.00/);
  assert.match(ask('مرتجعات الأسبوع ده').text, /آخر 7 أيام: 0\.00/);
  assert.match(ask('مصروفات الشهر ده كام؟').text, /800\.00/);
  assert.match(html, /periods=\{week:_per\(_ago\(6\),td\(\)\),month:_per\(_curFrom,td\(\)\)/);
  assert.match(html, /collections:Math\.round\(\(L\.collections\+L\.paidOnInvoices\)/);
});

test('note44 explicit apology + not-in-program, with suggestion chips', () => {
  const r = ask('ايه رأيك في الجو؟');
  assert.match(r.text, /مش فاهم قصدك بالظبط/);
  assert.ok(Array.isArray(r.ctx.suggest) && r.ctx.suggest.length >= 2);
  assert.match(ask('الأرباح كام؟').text, /غير مصرح لي أن أتكلم فيها/);
  assert.doesNotMatch(html, /تمام، سمعتك/);
});

test('note44 per-screen suggestions + Ctrl+K quick ask + pack test', () => {
  assert.ok(A.asstSuggestFor('custody').some(q => q.includes('العربية')));
  assert.ok(A.asstSuggestFor('products').some(q => q.includes('أقل من')));
  assert.ok(A.asstSuggestFor('unknown-page').length >= 3);
  assert.match(html, /id="asstChips"/);
  assert.match(html, /id="asstQuick"[^>]*position:fixed/);
  assert.match(html, /\(e\.ctrlKey\|\|e\.metaKey\)&&String\(e\.key\|\|''\)\.toLowerCase\(\)==='k'/);
  assert.match(html, /else if\(e\.key==='Escape'\) asstQuickClose\(\)/);
  assert.match(html, /function asstQuickSend\(\)/);
  assert.match(html, /_asstPage=name/);
  for (const fn of ['asstChip', 'asstQuickOpen', 'asstQuickClose', 'asstQuickSend', 'asstQuickKey', 'asstPackTestUi'])
    assert.ok(html.includes("'" + fn + "'"), fn + ' allowlisted');
  assert.match(html, /اختبر الحزمة/);
  assert.match(html, /المحرك شغال ✅/);
});

test('customer total sales by name, numbers from program ledger', () => {
  const d = { clients: [{ name: 'عبدالعظيم', remain: 400 }, { name: 'سارة', remain: 0 }],
    clientSales: [{ name: 'عبدالعظيم', sales: 12500, count: 7 }, { name: 'سارة', sales: 0, count: 0 }],
    products: [], delegates: [], custody: [] };
  for (const q of ['اجمالي مبيعات عبدالعظيم', 'إجمالي مبيعات عبدالعظيم كام؟',
    'مبيعات عبدالعظيم', 'عبدالعظيم اشترى بكام؟', 'باعنا لعبدالعظيم بكام؟'])
    assert.match(A.asstAnswerCtx(q, d, {}).text, /إجمالي مبيعات عميل عبدالعظيم: 12,500\.00 جنيه \(7 فاتورة\)/, q);
  assert.match(A.asstAnswerCtx('مبيعات سارة', d, {}).text, /0\.00 جنيه \(0 فاتورة\)/);
  assert.match(A.asstAnswerCtx('اجمالي مبيعات', d, {}).text, /مبيعات مين/);
  assert.match(html, /_clientRows=acctClientLedger\(book,\{to:td\(\),bl:'history'\}\)/);
  // delegate, both, duplicate and similar names
  const d2 = { clients: [{ name: 'عبدالعظيم', remain: 0 }, { name: 'أحمد محمد', remain: 0 }, { name: 'أحمد محمود', remain: 0 }],
    clientSales: [{ name: 'عبدالعظيم', sales: 100, count: 1 }, { name: 'أحمد محمد', sales: 200, count: 2 }, { name: 'أحمد محمود', sales: 300, count: 3 }],
    delegateSales: [{ name: 'عبدالعظيم', sales: 900, count: 9 }, { name: 'سامي', sales: 500, count: 5 }],
    products: [], delegates: [{ name: 'سامي' }], custody: [] };
  assert.match(A.asstAnswerCtx('اجمالي مبيعات سامي', d2, {}).text, /إجمالي مبيعات مندوب سامي: 500\.00/);
  const both = A.asstAnswerCtx('اجمالي مبيعات عبدالعظيم', d2, {}).text;
  assert.match(both, /اسم مكرر/); assert.match(both, /عميل عبدالعظيم: 100\.00/);
  assert.match(both, /مندوب عبدالعظيم: 900\.00/);
  const sim = A.asstAnswerCtx('اجمالي مبيعات أحمد', d2, {}).text;
  assert.match(sim, /اسم مكرر/); assert.match(sim, /أحمد محمد: 200\.00/);
  assert.match(sim, /أحمد محمود: 300\.00/);
  assert.match(html, /delegateSales=acctDelegateLedger\(book,null,td\(\)\)/);
});

test('debt, commission, last invoice by name; duplicate similar listed', () => {
  const d = { clients: [{ name: 'محمد', remain: 750 }, { name: 'أحمد محمد', remain: 200 }, { name: 'أحمد محمود', remain: 300 }],
    clientSales: [], delegateSales: [{ name: 'عبدالعظيم', sales: 900, count: 9, comm: 450, payable: 150 }],
    invoices: [{ client: 'محمد', net: 1000, date: '2026-12-01', ref: '11' },
      { client: 'محمد', net: 2500, date: '2026-12-20', ref: '25' }],
    products: [], delegates: [{ name: 'عبدالعظيم' }], custody: [] };
  assert.match(A.asstAnswerCtx('مديونية محمد', d, {}).text, /750\.00/);
  assert.match(A.asstAnswerCtx('محمد عليه كام', d, {}).text, /750\.00/);
  assert.match(A.asstAnswerCtx('عمولة عبدالعظيم', d, {}).text, /عمولة المندوب عبدالعظيم: 450\.00 جنيه، متبقي العمولة 150\.00/);
  assert.match(A.asstAnswerCtx('عمولة المندوب عبدالعظيم', d, {}).text, /450\.00/);
  assert.match(A.asstAnswerCtx('آخر فاتورة ل محمد', d, {}).text, /2026-12-20، 2,500\.00 جنيه، رقم الفاتورة 25/);
  const dup = A.asstAnswerCtx('مديونية أحمد', d, {}).text;
  assert.match(dup, /اسم مكرر/); assert.match(dup, /أحمد محمد: 200\.00/); assert.match(dup, /أحمد محمود: 300\.00/);
});

test('general intent mapping: model intent+name only, numbers from program', () => {
  const core2 = html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0];
  const B = new Function(core2 + ';return{asstAnswerCtx,asstIntentParse,asstIntentQuery,asstIntentPrompt};')();
  const d = { clients: [{ name: 'عبدالعظيم', remain: 400, phone: '0100' }],
    clientSales: [{ name: 'عبدالعظيم', sales: 12500, count: 7 }],
    delegateSales: [{ name: 'عبدالعظيم', sales: 900, count: 9, comm: 450, payable: 150 }],
    invoices: [{ client: 'عبدالعظيم', net: 2500, date: '2026-12-20', ref: '25' }],
    products: [{ name: 'يوريا', price: 950, stockDerived: 3, minStock: 10 }],
    delegates: [{ name: 'عبدالعظيم' }], custody: [], todaySales: 100, todayInvoices: 1 };
  const via = model => B.asstAnswerCtx(B.asstIntentQuery(B.asstIntentParse(model)), d, {}).text;
  assert.match(via('{"intent":"sales_total","name":"عبدالعظيم"}'), /اسم مكرر.*12,500\.00.*900\.00/);
  assert.match(via('{"intent":"debt","name":"عبدالعظيم"}'), /400\.00/);
  assert.match(via('{"intent":"commission","name":"عبدالعظيم"}'), /450\.00/);
  assert.match(via('{"intent":"last_invoice","name":"عبدالعظيم"}'), /2,500\.00/);
  assert.match(via('{"intent":"stock","name":"يوريا"}'), /يوريا/);
  assert.match(via('{"intent":"today_sales","name":""}'), /100\.00/);
  // model numbers/invented intents never pass
  assert.equal(B.asstIntentParse('{"intent":"sales_total","name":"عبدالعظيم 99999"}').name, 'عبدالعظيم');
  assert.equal(B.asstIntentParse('{"intent":"hack","name":"x"}'), null);
  assert.equal(B.asstIntentParse('مبيعاته 5000'), null);
  assert.match(B.asstIntentPrompt('سؤال'), /JSON فقط/);
  assert.match(html, /async function asstResolve/);
  assert.match(html, /topic==='unknown'[\s\S]{0,400}asstIntentPrompt/);
});
