// Rikaz 1.1.84 Band B — items 3/9/12/14 pure core + wiring.
// No cost/profit anywhere; delegate = company/distributor sales rep.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/\r\n/g,'\n'));

const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null; };
const retNet = r => { const t = n2(r && r.total), cash = n2(r && r.cashRefunded);
  const c = t >= 0 ? Math.min(Math.max(cash, 0), t) : Math.max(Math.min(cash, 0), t);
  return n2(t - c); };
const adjNet = a => { const v = n2(a && a.amount);
  if (a && a.kind === 'reversal') return a.reversalOrigKind === 'increase' ? n2(-v) : v;
  return a && a.kind === 'increase' ? n2(-v) : v; };
const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = n => n2(n).toFixed(2);

const seg = (a, b) => html.split(a)[1].split(b)[0];
const acct = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/')
  + ';return {acctClientLedger,acctDelegateLedger};')(n2, isoDate, retNet, adjNet);
const wa = new Function(seg('/*WA-CORE-START*/', '/*WA-CORE-END*/')
  + ';return {custDisplayName,waReportText,waBalanceText};')();
const B = new Function('n2', seg('/*BAND183B-CORE-START*/', '/*BAND183B-CORE-END*/')
  + ';return {stmBreakdown,stmWhyHtml,stmWaLines,settlePeriod,invMatchesFilter,'
  + 'invBatchPlan,INV_BATCH_CAP,REPORT_PRINT_INVENTORY};')(n2);

// Full book: opening before period, period opening, sales, paid on invoices,
// collection vouchers, returns split deducted/cash, settlement increase +
// deduction + a reversal of an increase.
const book = {
  clients: [{ id: 1, name: 'أحمد سامي', phone: '01012345678', delegateId: 7, route: 'خط أ' }],
  delegates: [{ id: 7, name: 'مندوب الشركة', commRate: 5 }],
  products: [{ id: 100, name: 'سماد', itemType: 'مغذي' }],
  invoices: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2025-12-20', net: 1000, paid: 400,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] },
    { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-01-10', net: 3000, paid: 500,
      items: [{ prodId: 100, prodName: 'سماد', qty: 3, price: 1000, total: 3000 }] },
    { id: 3, num: 3, clientId: 1, delegateId: 7, date: '2026-01-20', net: 2000, paid: 0,
      items: [{ prodId: 100, prodName: 'سماد', qty: 2, price: 1000, total: 2000 }] },
  ],
  returns: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-15', total: 600, cashRefunded: 200,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 600, total: 600 }] },
  ],
  collections: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-25', amount: 700 },
    { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-01-26', amount: 300 },
  ],
  adjustments: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-12', kind: 'increase', amount: 150 },
    { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-01-13', kind: 'deduct', amount: 50 },
    { id: 3, num: 3, clientId: 1, delegateId: 7, date: '2026-01-14', kind: 'reversal',
      reversalOf: 1, reversalOrigKind: 'increase', amount: -150 },
  ],
  openings: [
    { id: 1, openingType: 'client', clientId: 1, date: '2025-12-01', amount: 900 },
    { id: 2, openingType: 'client', clientId: 1, date: '2026-01-05', amount: 250 },
  ],
};

test('item 14: breakdown equation exact with counts, from the ledger row', () => {
  const led = acct.acctClientLedger(book, { from: '2026-01-01', to: '2026-01-31', bl: 'history' });
  const row = led.rows.find(r => r.clientId === 1);
  // opening = 900 + (1000-400) = 1500; movement = 5000-500-1000-400+0-50+250
  assert.equal(row.opening, 1500);
  assert.equal(row.closing, 1500 + 5000 - 500 - 1000 - 400 + 0 - 50 + 250);
  const bd = B.stmBreakdown(row);
  assert.equal(bd.ok, true);
  assert.equal(bd.computed, bd.closing);
  assert.equal(bd.closing, 4800);
  const byKey = Object.fromEntries(bd.lines.map(l => [l.key, l]));
  assert.deepEqual([byKey.sales.value, byKey.sales.count], [5000, 2]);
  assert.deepEqual([byKey.paidOnInvoices.value, byKey.paidOnInvoices.count], [500, 1]);
  assert.deepEqual([byKey.collections.value, byKey.collections.count], [1000, 2]);
  assert.deepEqual([byKey.retDeducted.value, byKey.retDeducted.count], [400, 1]);
  assert.deepEqual([byKey.adjIncrease.value, byKey.adjIncrease.count], [0, 2], 'increase + its reversal');
  assert.deepEqual([byKey.adjDeduct.value, byKey.adjDeduct.count], [50, 1]);
  assert.deepEqual([byKey.openingsIn.value, byKey.openingsIn.count], [250, 1]);
  assert.equal(byKey.opening.value, 1500);
  // explanatory returns: gross = deducted + cash, cash not deducted twice
  assert.equal(bd.returnsGross, 600);
  assert.equal(bd.cashRefund, 200);
  assert.equal(bd.returnsDiff, 0);
});

test('item 14: why-card collapsed, period labelled, counts beside lines, readable colours', () => {
  const led = acct.acctClientLedger(book, { from: '2026-01-01', to: '2026-01-31', bl: 'history' });
  const bd = B.stmBreakdown(led.rows.find(r => r.clientId === 1));
  const card = B.stmWhyHtml(bd, 'من 2026-01-01 إلى 2026-01-31', fmt, esc);
  assert.match(card, /لماذا هذا الرقم؟ — الفترة: من 2026-01-01 إلى 2026-01-31/);
  assert.match(card, /stm-why-body" hidden/, 'collapsed on screen');
  assert.match(card, /aria-expanded="false"/);
  assert.match(card, /data-fn-click="stmWhyToggle"/, 'CSP delegation, no inline handler');
  assert.ok(!/on(click|change|input)=/.test(card));
  for (const frag of ['رصيد افتتاحي <b>1500.00</b>', '+ فواتير بيع (عدد 2) <b>5000.00</b>',
    '− مدفوع على الفواتير (عدد 1) <b>500.00</b>', '− سندات تحصيل (عدد 2) <b>1000.00</b>',
    '− مرتجعات مخصومة من الرصيد (عدد 1) <b>400.00</b>', '+ زيادات تسوية (عدد 2)',
    '− خصومات تسوية (عدد 1) <b>50.00</b>', '+ أرصدة افتتاحية داخل الفترة (عدد 1) <b>250.00</b>',
    'الرصيد الختامي 4800.00 جنيه',
    'مرتجعات إجمالية (عدد 1) <b>600.00</b> = مخصومة من الرصيد 400.00 + مسترد نقدًا 200.00',
    'لا يُخصم من الرصيد مرة أخرى']) assert.ok(card.includes(frag), frag);
  // explicit contrast in both screen and print CSS (dark app, light card)
  for (const css of [html.slice(0, html.indexOf('</head>')), html.split('function prCss')[1].split('function prOpen')[0]]) {
    assert.match(css, /\.stm-why\{[^}]*background:#ffffff;color:#1a1a2e/);
    assert.match(css, /\.stm-why-btn\{[^}]*background:#0a3d2e;color:#ffffff/);
    assert.match(css, /\.stm-title\{[^}]*color:#0a3d2e/);
  }
  // legacy returns mismatch is named, never hidden
  const bad = B.stmBreakdown({ closing: 0, returnsGross: 100, retDeducted: 0, cashRefund: 150, retCount: 1 });
  assert.equal(bad.returnsDiff, -50);
  assert.match(B.stmWhyHtml(bad, 'كل الفترات', fmt, esc), /فرق مرتجعات قديم مسمّى/);
});

test('items 3/14: WhatsApp same breakdown, «م /» name once, period labelled', () => {
  assert.equal(wa.custDisplayName('أحمد سامي'), 'م / أحمد سامي');
  assert.equal(wa.custDisplayName('م / أحمد سامي'), 'م / أحمد سامي', 'never doubled');
  assert.equal(wa.custDisplayName('م/أحمد سامي'), 'م / أحمد سامي', 'old format unified');
  assert.equal(wa.custDisplayName(''), '');
  const led = acct.acctClientLedger(book, { from: '2026-01-01', to: '2026-01-31', bl: 'history' });
  const bd = B.stmBreakdown(led.rows.find(r => r.clientId === 1));
  const text = wa.waReportText({ title: 'كشف حساب', name: 'أحمد سامي',
    periodLabel: 'الفترة: من 2026-01-01 إلى 2026-01-31', lines: B.stmWaLines(bd) }, fmt);
  assert.ok(text.includes('\nم / أحمد سامي\n'), text);
  assert.ok(!text.includes('م/ أحمد'), 'no old unspaced format');
  for (const frag of ['الفترة: من 2026-01-01 إلى 2026-01-31',
    '+ فواتير بيع (عدد 2): 5000.00 جنيه', '− سندات تحصيل (عدد 2): 1000.00 جنيه',
    'مرتجعات إجمالية (عدد 1) (توضيحي — لا تُخصم مرة أخرى): 600.00 جنيه',
    'منها مسترد نقدًا (لا يخصم من الرصيد): 200.00 جنيه',
    'الرصيد الختامي: 4800.00 جنيه (مدين)']) assert.ok(text.includes(frag), frag + '\n' + text);
  assert.ok(!/ربح|تكلفة/.test(text), 'no cost/profit in WhatsApp');
  // screen/print wiring: one head builder, one breakdown, both statement types
  assert.match(html, /stmHeadHtml\('كشف حساب: '\+custDisplayName\(custName\),cl\?cl\.phone/);
  assert.match(html, /class="stm-phone">الهاتف: /);
  assert.match(html, /class="stm-period">الفترة: /);
  assert.equal((html.match(/stmWhyHtml\(bd,periodTxt\(from,to\),fmt,esc\)/g) || []).length, 1);
  assert.equal((html.match(/whyCard/g) || []).length >= 3, true, 'summary + detailed share the card');
  assert.equal((html.match(/lines:stmWaLines\(bd\)/g) || []).length, 2, 'summary + detailed WhatsApp');
  assert.match(html, /function printStm\(\)\{[\s\S]*?stm-why-body[\s\S]*?hidden=false/,
    'print expands the card');
});

test('item 9: period shortcuts days/months/year exact, incl. month-end clamp', () => {
  assert.deepEqual(B.settlePeriod('d30', '2026-02-15'), { from: '2026-01-17', to: '2026-02-15', label: 'آخر 30 يوم' });
  assert.deepEqual(B.settlePeriod('d90', '2026-02-15').from, '2025-11-18');
  assert.equal(B.settlePeriod('m3', '2026-02-15').from, '2025-11-15');
  assert.equal(B.settlePeriod('m6', '2026-02-15').from, '2025-08-15');
  assert.equal(B.settlePeriod('y1', '2026-02-15').from, '2025-02-15');
  assert.equal(B.settlePeriod('year', '2026-02-15').from, '2026-01-01');
  assert.equal(B.settlePeriod('month', '2026-02-15').from, '2026-02-01');
  assert.equal(B.settlePeriod('m3', '2026-05-31').from, '2026-02-28', 'clamped to month end');
  assert.equal(B.settlePeriod('y1', '2024-02-29').from, '2023-02-28', 'leap clamp');
  assert.equal(B.settlePeriod('nope', '2026-02-15'), null);
  // panel: shortcuts + real date fields; generator reads from/to
  for (const k of ['d30', 'd90', 'm3', 'm6', 'y1', 'year', 'month'])
    assert.ok(html.includes(`data-fn-click="settleShortcut" data-args-click='["${k}"]'`), k);
  assert.match(html, /<input class="fc" type="date" id="rSettleFrom"/);
  assert.match(html, /<input class="fc" type="date" id="rSettleTo"/);
  assert.match(html, /const \{from,to\}=_repPeriod\('rSettleFrom','rSettleTo'\);/);
  assert.ok(!html.split('id="rpanel-clientsettle"')[1].split('id="rpanel-perf"')[0].includes('من شهر'), 'dead month selects gone');
});

test('item 12: invoice filter shared, batch cap/order/empty named', () => {
  const inv = { num: 12, refNum: 'A-9', date: '2026-01-10' };
  assert.equal(B.invMatchesFilter(inv, 'أحمد', '', '', 'INV', 'أحمد سامي'), true);
  assert.equal(B.invMatchesFilter(inv, 'inv-12', '', '', 'INV', ''), true);
  assert.equal(B.invMatchesFilter(inv, 'a-9', '', '', 'INV', ''), true);
  assert.equal(B.invMatchesFilter(inv, 'سارة', '', '', 'INV', 'أحمد'), false);
  assert.equal(B.invMatchesFilter(inv, '', '2026-01-11', '', 'INV', ''), false);
  assert.equal(B.invMatchesFilter(inv, '', '', '2026-01-09', 'INV', ''), false);
  assert.equal(B.INV_BATCH_CAP, 100);
  const many = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, num: i + 1, date: '2026-01-01' }));
  const capped = B.invBatchPlan(many, B.INV_BATCH_CAP);
  assert.deepEqual([capped.ok, capped.reason, capped.count, capped.cap], [false, 'cap', 101, 100]);
  assert.deepEqual(B.invBatchPlan([], 100).reason, 'empty');
  const plan = B.invBatchPlan([
    { id: 2, num: 2, date: '2026-01-20' }, { id: 1, num: 1, date: '2026-01-10' },
    { id: 3, num: 3, date: '2026-01-10' }], 100);
  assert.deepEqual(plan.rows.map(r => r.id), [1, 3, 2], 'oldest first on paper');
  // wiring: per-row button, batch button, page breaks, cap toast names both numbers
  assert.match(html, /data-fn-click="printInvoiceById"/);
  assert.match(html, /data-fn-click="printFilteredInvoices">🖨️ طباعة الفواتير المفلترة/);
  assert.match(html, /pr-page-break/);
  assert.match(html, /الحد الأقصى للطباعة دفعة واحدة/);
  assert.match(html, /function invoicePrintHtml\(inv\)/);
  assert.equal((html.match(/invoicePrintHtml\(inv\)/g) || []).length >= 3, true,
    'saved + by-id + batch share one template');
});

test('item 13 inventory + CSP allowlist + no version bump', () => {
  assert.equal(pkg.version, APP_VERSION, 'no version bump in this band');
  const allow = new Set(html.match(/const _ACT_ALLOW_NAMES=\[([\s\S]*?)\];/)[1]
    .match(/'(\w+)'/g).map(x => x.slice(1, -1)));
  for (const f of new Set([...html.matchAll(/data-fn-\w+="(\w+)"/g)].map(m => m[1])))
    assert.ok(allow.has(f), 'data-fn not in allowlist: ' + f);
  for (const r of B.REPORT_PRINT_INVENTORY) {
    assert.match(html, new RegExp(`function ${r.gen}\\(`), r.key + ' gen ' + r.gen);
    assert.match(html, new RegExp(`function ${r.print}\\(`), r.key + ' print ' + r.print);
    assert.ok(html.includes(`id="${r.out}"`), r.key + ' out ' + r.out);
  }
  assert.ok(B.REPORT_PRINT_INVENTORY.length >= 27);
  // commission blind-button regression: print reads commResult, card is shown
  assert.match(html, /function printComm\(\)\{\s*\n\s*if\(!_printGuard\('commResult'\)\) return;/);
  assert.ok(!html.includes("printSection('commPrint')"));
  assert.match(html, /el\.style\.display='';\s*\n\s*el\.innerHTML='<div style="font-weight:700;margin-bottom:8px">عمولات/);
});
