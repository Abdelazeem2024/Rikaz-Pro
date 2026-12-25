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
  assert.match(ask('الأرباح كام؟').text, /البيانات دي مش في البرنامج/);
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
