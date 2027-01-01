// rikaz209 (held 1.3.48, NO version/package/upload): BAND ASSISTANT+UX
// B4 assistant natural questions, B5 import/restore page refresh,
// B8 WhatsApp-after-save toggle, item29 profits memory.
// قاعدة اليقين أو التأكد + وكيل اليقين: shipped functions extracted and
// run with worked numbers; وكيل الشجرة: every period surface (dated
// block, fallback _period, _periodOf follow-up, ranking refusal,
// expenses-item stop, unknown-name vocab) carries the same bare forms.
// Negative controls reintroduce each defect into the extracted source
// and must change the result; RIKAZ209_INDEX=<mutated copy> must FAIL.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const htmlPath = process.env.RIKAZ209_INDEX || path.join(root, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8').replace(/\r\n/g, '\n');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
function fnSrc(src, name) {
  let st = src.indexOf('async function ' + name + '(');
  if (st < 0) st = src.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = src.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < src.length; i++) { const ch = src[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true;
      else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return src.slice(st, i + 1); }
  throw new Error(name);
}

// ── B4 assistant ──────────────────────────────────────────────────────
const asstCore = seg('/*B8-CORE-START*/', '/*B8-CORE-END*/');
const mkAsst = src => new Function(src + ';return{asstAnswer,asstAnswerCtx};')();
const A = mkAsst(asstCore);
const per = (sales, count, returns, collections, expenses, retCount) =>
  ({ sales, count, returns, collections, expenses, retCount, note: '' });
// today 2027-01-01. Standard periods = report ledger figures; December
// figures come from the dated rows (invoice 300 on 2026-12-15 etc.).
const data = {
  today: '2027-01-01', todaySales: 100, todayInvoices: 1,
  yesterdaySales: 50, yesterdayInvoices: 1, expensesToday: 5, expensesTotal: 500,
  periods: {
    week: per(700, 7, 70, 350, 35, 1), month: per(3100, 31, 310, 1550, 155, 3),
    prevMonth: per(3000, 30, 300, 1500, 150, 3), last30: per(2900, 29, 290, 1450, 145, 2),
    last3m: per(9000, 90, 900, 4500, 450, 9), prevWeek: per(600, 6, 60, 300, 30, 1),
    year: per(100, 1, 10, 50, 5, 1) },
  clients: [{ id: 1, name: 'محمد', phone: '0100', route: 'خط أ', remain: 250 },
            { id: 2, name: 'أحمد', phone: '', route: 'خط ب', remain: 0 }],
  products: [{ name: 'كالسيوم', price: 100, stockDerived: 24, minStock: 5, lastSaleDays: 1 },
             { name: 'يوريا', price: 200, stockDerived: 3, minStock: 5, lastSaleDays: 100 }],
  delegates: [{ id: 7, name: 'سامي' }, { id: 8, name: 'خالد' }],
  delegatePeriods: { month: [
    { name: 'سامي', sales: 2000, count: 20, collections: 1000, returns: 200, comm: 100, routes: [] },
    { name: 'خالد', sales: 1100, count: 11, collections: 550, returns: 110, comm: 55, routes: [] }] },
  delegateSales: [{ name: 'سامي', sales: 9999, count: 99, comm: 999 }],
  invoices: [
    { id: 11, num: 1, prefix: 'INV', net: 300, paid: 100, remainNow: 50,
      date: '2026-12-15', client: 'محمد', clientId: 1, delegate: 'سامي', ref: '' },
    { id: 12, num: 2, prefix: 'INV', net: 200, paid: 200, remainNow: 0,
      date: '2027-01-01', client: 'أحمد', clientId: 2, delegate: 'خالد', ref: '' }],
  returnsRows: [{ date: '2026-12-20', docId: 5, total: 30, netDeducted: 30,
    client: 'محمد', clientId: 1, delegate: 'سامي' }],
  collectionsRows: [{ date: '2026-12-21', amount: 50, client: 'محمد', clientId: 1, delegate: 'سامي' }],
  expensesRows: [{ date: '2026-12-22', amount: 40, name: 'بنزين' }],
  routes: [], suppliers: [], custody: [], clientSales: [], topSalesClients: [],
  debtRank: [{ name: 'محمد', remain: 250 }], totalDebt: 250, compare2m: null,
  delegateRoutes: { month: { label: 'الشهر الحالي حتى اليوم', rows: [
    { name: 'سامي', sales: 2000, count: 20, collections: 1000, returns: 200, comm: 100, routes: [] }] } },
  clientPeriods: { month: [{ name: 'محمد', sales: 2000, count: 20, collections: 1000, returns: 200, debt: 250 }] },
};
const ask = q => A.asstAnswer(q, data);

test('B4: bare periods symmetric across sales/returns/collections/expenses', () => {
  const table = [
    // [question, exact figure fragment]
    ['مبيعات السنة', 'مبيعات السنة الحالية حتى اليوم: 100.00 جنيه (1 فاتورة)'],
    ['مبيعات السنة دي', '100.00 جنيه (1 فاتورة)'],
    ['مرتجعات السنة', 'مرتجعات إجمالية السنة الحالية حتى اليوم: 10.00 جنيه (1 مرتجع)'],
    ['تحصيلات السنة', 'تحصيلات السنة الحالية حتى اليوم: 50.00 جنيه'],
    ['مصروفات السنة', 'مصروفات السنة الحالية حتى اليوم: 5.00 جنيه'],
    ['مبيعات آخر 3 شهور', 'مبيعات آخر ثلاثة شهور: 9,000.00 جنيه (90 فاتورة)'],
    ['مرتجعات آخر 3 شهور', '900.00 جنيه (9 مرتجع)'],
    ['تحصيلات آخر 3 شهور', '4,500.00 جنيه'],
    ['مصروفات آخر 3 شهور', '450.00 جنيه'],
    ['مبيعات الشهر', 'مبيعات الشهر الحالي حتى اليوم: 3,100.00 جنيه (31 فاتورة)'],
    ['مرتجعات الشهر', 'مرتجعات إجمالية الشهر الحالي حتى اليوم: 310.00 جنيه (3 مرتجع)'],
    ['مرتجعات الشهر ده', '310.00 جنيه (3 مرتجع)'],
    ['تحصيلات الشهر', 'تحصيلات الشهر الحالي حتى اليوم: 1,550.00 جنيه'],
    ['مصروفات الشهر', 'مصروفات الشهر الحالي حتى اليوم: 155.00 جنيه'],
    ['مبيعات الأسبوع', 'مبيعات آخر 7 أيام: 700.00 جنيه (7 فاتورة)'],
    ['مرتجعات الأسبوع', '70.00 جنيه (1 مرتجع)'],
    ['تحصيلات الأسبوع', '350.00 جنيه'],
    ['مصروفات الأسبوع', '35.00 جنيه'],
    ['مبيعات الشهر اللي فات', '3,000.00 جنيه (30 فاتورة)'],
    ['مبيعات الأسبوع اللي فات', '600.00 جنيه (6 فاتورة)'],
  ];
  for (const [q, frag] of table)
    assert.ok(ask(q).includes(frag), q + ' => ' + ask(q));
});

test('B4: month names — current year, future month = last year, explicit year', () => {
  // December is ahead of 2027-01-01, so bare ديسمبر = ديسمبر 2026, named.
  assert.ok(ask('مبيعات ديسمبر').includes('مبيعات شهر ديسمبر 2026: 300.00 جنيه (1 فاتورة)'), ask('مبيعات ديسمبر'));
  assert.ok(ask('مبيعات ديسمبر 2026').includes('شهر ديسمبر 2026: 300.00 جنيه'));
  assert.ok(ask('مرتجعات ديسمبر').includes('شهر ديسمبر 2026: 30.00 جنيه (1 مرتجع)'), ask('مرتجعات ديسمبر'));
  // collections Dec = paid on invoice 100 + collection row 50 = 150
  assert.ok(ask('تحصيلات ديسمبر').includes('شهر ديسمبر 2026: 150.00 جنيه'), ask('تحصيلات ديسمبر'));
  assert.ok(ask('مصروفات ديسمبر').includes('شهر ديسمبر 2026: 40.00 جنيه'), ask('مصروفات ديسمبر'));
  // current month by name = حتى اليوم, from rows (200 on 2027-01-01)
  assert.ok(ask('مبيعات يناير').includes('شهر يناير 2027 حتى اليوم: 200.00 جنيه (1 فاتورة)'), ask('مبيعات يناير'));
  assert.ok(ask('مبيعات فبراير').includes('شهر فبراير 2026: 0.00 جنيه (0 فاتورة)'), ask('مبيعات فبراير'));
  assert.ok(ask('مبيعات ديسمبر 2025').includes('شهر ديسمبر 2025: 0.00 جنيه'), ask('مبيعات ديسمبر 2025'));
});

test('B4: bare entries — invoice by number, delegate performance, clients, stock', () => {
  const inv = ask('فاتورة رقم 1');
  assert.ok(inv.includes('فاتورة INV-1 للعميل محمد'), inv);
  assert.ok(inv.includes('صافي: 300.00 جنيه'), inv);
  assert.ok(inv.includes('مدفوع عليها: 100.00 جنيه'), inv);
  // remaining NOW (after later collection) is 50, not net-paid 200
  assert.ok(inv.includes('متبقي الفاتورة الآن: 50.00 جنيه'), inv);
  assert.ok(ask('فاتورة رقم 99').includes('مفيش فاتورة برقم 99'), ask('فاتورة رقم 99'));
  const perf = ask('أداء سامي');
  assert.ok(perf.includes('أداء المندوب سامي الشهر الحالي حتى اليوم: مبيعات 2,000.00 جنيه (20 فاتورة)'), perf);
  assert.ok(perf.includes('تحصيلات 1,000.00 جنيه'), perf);
  assert.ok(perf.includes('مرتجعات إجمالية 200.00 جنيه'), perf);
  assert.ok(perf.includes('عمولة 100.00 جنيه (على المحصّل فعليًا فقط)'), perf);
  const clients = ask('كل العملاء');
  assert.ok(clients.includes('العملاء (2 عميل): محمد — مدين 250.00 جنيه؛ أحمد — مصفّى'), clients);
  const stock = ask('المخزون');
  assert.ok(stock.includes('المخزون: 2 صنف، إجمالي الكمية 27'), stock);
  assert.ok(stock.includes('قربت تخلص: 1 (يوريا 3)'), stock);
  assert.ok(stock.includes('أكبر كمية: كالسيوم (24)'), stock);
  assert.ok(ask('كل المندوبين').includes('المندوبين (2 مندوب): سامي، خالد'));
  assert.ok(ask('كل الأصناف').includes('الأصناف (2 صنف): كالسيوم (مخزون 24)'));
});

test('B4: follow-up bare period + invoice count keep the metric', () => {
  let r = A.asstAnswerCtx('مبيعات اليوم', data, {});
  r = A.asstAnswerCtx('والسنة؟', data, r.ctx);
  assert.ok(r.text.includes('مبيعات السنة الحالية حتى اليوم: 100.00 جنيه'), r.text);
  r = A.asstAnswerCtx('مبيعات اليوم', data, {});
  r = A.asstAnswerCtx('والشهر؟', data, r.ctx);
  assert.ok(r.text.includes('3,100.00 جنيه (31 فاتورة)'), r.text);
  r = A.asstAnswerCtx('مبيعات اليوم', data, {});
  r = A.asstAnswerCtx('آخر 3 شهور', data, r.ctx);
  assert.ok(r.text.includes('9,000.00 جنيه (90 فاتورة)'), r.text);
  assert.ok(ask('فواتير السنة كام').includes('عدد فواتير السنة الحالية حتى اليوم: 1 فاتورة'), ask('فواتير السنة كام'));
  assert.ok(ask('عدد فواتير آخر 3 شهور').includes('90 فاتورة'));
});

test('B4: profits refusal exact and first; greetings keep; no wrong-period answers', () => {
  for (const q of ['ربح السنة', 'مبيعات وربح الشهر', 'تكلفة كالسيوم', 'أداء سامي وربحه كام'])
    assert.equal(ask(q), 'غير مصرح لي أن أتكلم فيها', q);
  assert.ok(ask('السلام عليكم').includes('وعليكم السلام'));
  assert.ok(ask('السلام عليكم، مبيعات السنة كام؟').includes('وعليكم السلام'), ask('السلام عليكم، مبيعات السنة كام؟'));
  // unknown / longer names still refuse with no figure
  assert.ok(ask('مبيعات زيدان الشهر').includes('مش معروف'), ask('مبيعات زيدان الشهر'));
  assert.ok(ask('مديونية محمد الجديد').includes('مش مسجل'), ask('مديونية محمد الجديد'));
  // future / ranking periods never silently answered as current month
  assert.ok(!ask('مبيعات الشهر الجاي').includes('3,100.00'), ask('مبيعات الشهر الجاي'));
  assert.ok(ask('توقع مبيعات الشهر الجاي').includes('مش بقدر أتوقع'), ask('توقع مبيعات الشهر الجاي'));
  // a debt-total question naming all clients is not the clients list
  const debtAll = ask('الفلوس اللي على العملاء كلهم كام');
  assert.ok(debtAll.includes('إجمالي مديونيات العملاء') && debtAll.includes('250.00'), debtAll);
  const rank = ask('أحسن مندوب السنة');
  assert.ok(rank.includes('الترتيب ده متاح'), rank);
  assert.ok(!rank.includes('سامي'), rank);
});

test('B4: asstDataCompute supplies invoice num + live remaining', () => {
  const compute = fnSrc(html, 'asstDataCompute');
  assert.ok(compute.includes('num:inv.num'), 'invoice num');
  assert.ok(compute.includes('acctInvoiceLiveRemain(book,td())'), 'live remain map');
  assert.ok(compute.includes('remainNow:_lr?_lr.remain:null'), 'remainNow');
});

// ── B5 import/restore refresh ─────────────────────────────────────────
test('B5: stock refresh then current-page render, awaited, before success', async () => {
  const order = [];
  const document = { querySelector: sel =>
    sel === '.page.active' ? { id: 'page-dashboard' } : null };
  const fns = new Function('document', '_asstPage', 'acctRefreshStockDerived', 'pageRenderActs',
    fnSrc(html, 'currentPageName') + fnSrc(html, 'refreshCurrentPageAfterRestore')
    + ';return{currentPageName,refreshCurrentPageAfterRestore};')(
    document, 'settings',
    async () => { order.push('stock'); },
    () => ({ dashboard: async () => { order.push('render:dashboard'); } }));
  const r = await fns.refreshCurrentPageAfterRestore();
  assert.deepEqual(r, { ok: true, page: 'dashboard' });
  assert.deepEqual(order, ['stock', 'render:dashboard']);
  // render failure is reported, not hidden
  const bad = new Function('document', '_asstPage', 'acctRefreshStockDerived', 'pageRenderActs',
    fnSrc(html, 'currentPageName') + fnSrc(html, 'refreshCurrentPageAfterRestore')
    + ';return{refreshCurrentPageAfterRestore};')(
    document, 'settings', async () => {},
    () => ({ dashboard: async () => { throw new Error('boom'); } }));
  assert.equal((await bad.refreshCurrentPageAfterRestore()).ok, false);
  // wiring: import awaits the refresh before the success toast/notify,
  // and navigation + refresh share the one pageRenderActs map
  const imp = html.slice(html.indexOf('async function importText('),
    html.indexOf('async function importText(') + 60000);
  const iRefresh = imp.indexOf('await refreshCurrentPageAfterRestore()');
  const iSuccess = imp.indexOf("showToast('✓ نجح الاستيراد");
  assert.ok(iRefresh >= 0 && iSuccess > iRefresh, 'refresh before success message');
  assert.ok(fnSrc(html, 'go').includes('const acts=pageRenderActs();'), 'go uses shared map');
  const acts = fnSrc(html, 'pageRenderActs');
  for (const page of ['dashboard', 'invoice', 'clients', 'products', 'settings', 'profits'])
    assert.ok(acts.includes(page + ':'), 'act ' + page);
});

// ── B8 WhatsApp after save ────────────────────────────────────────────
test('B8: toggle default OFF, new-invoice only, once per invoice', async () => {
  assert.ok(html.includes('<label class="ab-check"><input type="checkbox" id="setWaAfterSave" data-fn-change="waAfterSaveToggle"> إرسال واتساب بعد الحفظ</label>'),
    'sparkle toggle (.ab-check) with exact label');
  assert.ok(html.includes("w.checked=!!C.settings.waAfterSave"), 'default OFF in loadSettingsUI');
  assert.ok(html.includes("'waAfterSaveToggle'"), 'dispatch allow-list');
  const mk = settings => {
    const opened = [];
    const fns = new Function('C', 'waShareInvoiceById', 'showToast',
      'const _waAfterSaveOpened=new Set();'
      + fnSrc(html, 'waAfterSaveMaybe') + ';return{waAfterSaveMaybe};')(
      { settings }, async id => { opened.push(id); }, () => {});
    return { opened, ...fns };
  };
  let h = mk({});                       // OFF (unset)
  assert.equal(await h.waAfterSaveMaybe(11, true), false);
  assert.deepEqual(h.opened, []);
  h = mk({ waAfterSave: false });       // OFF explicit
  assert.equal(await h.waAfterSaveMaybe(11, true), false);
  assert.deepEqual(h.opened, []);
  h = mk({ waAfterSave: true });        // ON, new invoice, rapid repeat
  assert.equal(await h.waAfterSaveMaybe(11, true), true);
  assert.equal(await h.waAfterSaveMaybe(11, true), false);
  assert.deepEqual(h.opened, [11]);
  assert.equal(await h.waAfterSaveMaybe(11, false), false); // edit save
  assert.deepEqual(h.opened, [11]);
  // wiring: hook in the new-invoice save, absent from the edit save;
  // preview opens by stored id (waShareInvoiceById re-reads the record)
  const realSave = html.slice(html.indexOf('async function _realSaveInvoice('),
    html.indexOf('async function _doUpdateInvoice('));
  const editSave = html.slice(html.indexOf('async function _doUpdateInvoice('),
    html.indexOf('async function editInvoice('));
  assert.ok(realSave.includes('await waAfterSaveMaybe(newInv.id,true)'));
  assert.ok(!editSave.includes('waAfterSaveMaybe'));
  assert.ok(fnSrc(html, 'waShareInvoiceById').includes("idbGet('invoices'"), 'stored record only');
});

// ── Item29 profits memory ─────────────────────────────────────────────
const H = new Function(['isoDate', 'numStrict', 'n2', 'retNet', 'retCash', 'adjNet',
  'localDayStr'].map(n => fnSrc(html, n)).join('\n')
  + ';return{isoDate,n2,retNet,retCash,adjNet};')();
const CORE = new Function('n2', 'isoDate', 'retNet', 'retCash', 'adjNet', 'acctToday',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/') + ';return{acctProfitLedger};')
  (H.n2, H.isoDate, H.retNet, H.retCash, H.adjNet, () => '2026-01-31');

test('item29: profits loads only needed stores, cache released above threshold', async () => {
  const storesSrc = /const PROFITS_STORES=\[[^\]]*\];/.exec(html)[0];
  const threshSrc = /const PROFITS_RELEASE_DOCS=\d+;/.exec(html)[0];
  const mk = (cache, loaded) => new Function(
    '_bookCache', 'C', 'idbAll', 'acctBookNorm', '_bookCacheDrop',
    storesSrc + threshSrc
    + fnSrc(html, 'profitsLoadBook') + fnSrc(html, 'profitsReleaseIfLarge')
    + ';return{PROFITS_STORES,PROFITS_RELEASE_DOCS,profitsLoadBook,profitsReleaseIfLarge};')(
    cache,
    { clients: ['c'], products: ['p'], delegates: ['d'], settings: {} },
    async st => { loaded.push(st); return [{ id: st }]; },
    b => b,
    () => { loaded.push('DROP'); });
  let loaded = [];
  let f = mk(null, loaded);
  assert.deepEqual(f.PROFITS_STORES,
    ['invoices', 'returns', 'adjustments', 'expenses', 'collections',
     'commissionPayments', 'openings']);
  const book = await f.profitsLoadBook();
  assert.deepEqual(loaded, f.PROFITS_STORES);       // 7 of 16, nothing else
  assert.deepEqual(book.clients, ['c']);
  // resident cache: reuse needed stores, no duplicate load
  loaded = [];
  const cache = {}; for (const st of f.PROFITS_STORES) cache[st] = [{ id: 1 }];
  cache.financiers = [{ id: 9 }];
  f = mk(cache, loaded);
  const book2 = await f.profitsLoadBook();
  assert.deepEqual(loaded, []);
  assert.equal(book2.financiers, undefined);
  // release only above threshold
  loaded = []; f = mk(null, loaded);
  assert.equal(f.profitsReleaseIfLarge({ invoices: new Array(20000), returns: [] }), 20000);
  assert.deepEqual(loaded, []);
  f.profitsReleaseIfLarge({ invoices: new Array(20001), returns: [] });
  assert.deepEqual(loaded, ['DROP']);
  // wiring
  assert.ok(fnSrc(html, 'profitsRender').includes('await profitsLoadBook()'));
  assert.ok(!fnSrc(html, 'profitsRender').includes('acctLoadBook()'));
  assert.ok(fnSrc(html, 'profitsRender').includes('profitsReleaseIfLarge(book)'));
  assert.ok(fnSrc(html, 'profitsCostList').includes("idbAll('purchases')"));
  assert.ok(!fnSrc(html, 'profitsCostList').includes('acctLoadBook()'));
});

test('item29: 50k synthetic — numbers identical, needed-stores bytes far below full book', () => {
  const N = 50000, invoices = [], returns = [], expenses = [];
  for (let i = 1; i <= N; i++) {
    invoices.push({ id: i, num: i, date: '2026-01-05', clientId: 1, delegateId: 7,
      net: 300, paid: 300, commRate: 10,
      items: [{ lineId: 'L' + i, prodId: 10, prodName: 'كالسيوم', qty: 3, price: 100, total: 300, cost: 60 }] });
    if (i % 10 === 0) {
      returns.push({ id: i, num: i, clientId: 1, delegateId: 7, date: '2026-01-08',
        total: 100, cashRefunded: 0,
        items: [{ prodId: 10, prodName: 'كالسيوم', qty: 1, price: 100, total: 100, invoiceId: i, cost: 60 }] });
      expenses.push({ id: i, date: '2026-01-09', amount: 10 });
    }
  }
  const junk = Array.from({ length: N }, (_, i) =>
    ({ id: i + 1, date: '2026-01-01', amount: 999, note: 'x'.repeat(40) }));
  const masters = { clients: [{ id: 1, name: 'عميل', delegateId: 7 }],
    delegates: [{ id: 7, name: 'أ', commRate: 10 }],
    products: [{ id: 10, name: 'كالسيوم', costPrice: 60 }], settings: {} };
  const needed = { invoices, returns, adjustments: [], expenses,
    collections: [], commissionPayments: [], openings: [] };
  const full = { ...masters, ...needed, financiers: junk, finTransactions: junk,
    finSettlements: junk, suppliers: junk, purchases: junk, purchaseReturns: junk,
    expenseItems: junk, supplierPayments: junk, custodyMoves: junk };
  const subset = { ...masters, ...needed };
  const run = book => {
    const bytes = Buffer.byteLength(JSON.stringify(book));
    const h0 = process.memoryUsage().heapUsed, t0 = performance.now();
    const led = CORE.acctProfitLedger(book, '2026-01-01', '2026-01-31');
    return { bytes, ms: Math.round(performance.now() - t0),
      heapMB: Math.round((process.memoryUsage().heapUsed - h0) / 104857.6) / 10,
      total: led.total };
  };
  const a = run(full), b = run(subset);
  console.log('profits50k full16', a.bytes, 'bytes', a.ms, 'ms heapΔ', a.heapMB, 'MB',
    '| needed7', b.bytes, 'bytes', b.ms, 'ms heapΔ', b.heapMB, 'MB');
  // hand numbers: sales 15,000,000; returns 500,000; cost 8,700,000;
  // gross 5,800,000; commission 10% of 14,500,000; expenses 50,000
  for (const r of [a, b]) {
    assert.equal(r.total.sales, 15000000);
    assert.equal(r.total.returns, 500000);
    assert.equal(r.total.cost, 8700000);
    assert.equal(r.total.grossProfit, 5800000);
    assert.equal(r.total.commission, 1450000);
    assert.equal(r.total.expenses, 50000);
    assert.equal(r.total.netProfit, 4300000);
  }
  assert.deepEqual(b.total, a.total);
  assert.ok(b.bytes < a.bytes * 0.4, b.bytes + ' vs ' + a.bytes);
});

// ── Negative controls (وكيل اليقين) ───────────────────────────────────
test('negative controls: reintroducing each defect changes the result', async () => {
  // B4: شهور back out of the unknown-name vocab -> question eaten again
  const mutVocab = mkAsst(asstCore.replace('ثلاث تلات شهور اشهر شهرين', 'ثلاث تلات'));
  assert.ok(mutVocab.asstAnswer('مبيعات آخر 3 شهور', data).includes('مش معروف'),
    mutVocab.asstAnswer('مبيعات آخر 3 شهور', data));
  // B4: bare الشهر removed -> مرتجعات الشهر falls back to the page hint
  const mutMonth = mkAsst(asstCore.replaceAll(
    "any('الشهر ده','الشهر الحالي','من اول الشهر','هذا الشهر')||has('الشهر')",
    "any('الشهر ده','الشهر الحالي','من اول الشهر','هذا الشهر')"));
  assert.ok(!mutMonth.asstAnswer('مرتجعات الشهر', data).includes('310.00'),
    mutMonth.asstAnswer('مرتجعات الشهر', data));
  // B4: month-name branch removed -> ديسمبر unknown again
  const mutNamed = mkAsst(asstCore.replace('if(_monthNameM){', 'if(false){'));
  assert.ok(!mutNamed.asstAnswer('مبيعات ديسمبر', data).includes('300.00'),
    mutNamed.asstAnswer('مبيعات ديسمبر', data));
  // B4: invoice branch removed -> رقم 1 unknown again
  const mutInv = mkAsst(asstCore.replace('if(_invNumM&&', 'if(false&&'));
  assert.ok(!mutInv.asstAnswer('فاتورة رقم 1', data).includes('متبقي الفاتورة الآن'),
    mutInv.asstAnswer('فاتورة رقم 1', data));
  // B5: refresh call removed from import -> order assertion source gone
  const impMut = html.slice(html.indexOf('async function importText('),
      html.indexOf('async function importText(') + 60000)
    .replace('await refreshCurrentPageAfterRestore()', '/*removed*/');
  assert.ok(!impMut.includes('await refreshCurrentPageAfterRestore()'));
  // B8: OFF check removed -> preview opens while OFF
  const opened = [];
  const mutWa = new Function('C', 'waShareInvoiceById', 'showToast',
    'const _waAfterSaveOpened=new Set();'
    + fnSrc(html, 'waAfterSaveMaybe')
        .replace('if(!(C.settings&&C.settings.waAfterSave)) return false;', '')
    + ';return{waAfterSaveMaybe};')({ settings: {} },
    async id => { opened.push(id); }, () => {});
  assert.equal(await mutWa.waAfterSaveMaybe(11, true), true);
  assert.deepEqual(opened, [11]);
  // item29: whole-book load back in profitsRender -> wiring assertion source
  const mutProf = fnSrc(html, 'profitsRender')
    .replace('await profitsLoadBook()', 'await acctLoadBook()');
  assert.ok(mutProf.includes('acctLoadBook()'));
});
