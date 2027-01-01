// Rikaz 1.3.5 note 47 — external analysts' confirmed findings.
// Hand-checked numbers; every fix has a case that fails without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const seg = (a, b) => {
  const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b);
  return html.slice(i, j);
};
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

const C = new Function('n2', 'isoDate', 'retNet', 'adjNet',
  seg('/*B25-CORE-START*/', '/*B25-CORE-END*/') +
  ';return {acctBookProblems,acctEditGuardProblems,acctReversalDoc,acctReversalProblems,' +
  'acctConsumptionProblems,acctInventory,acctCustodyBalanceOf,acctClientLedger,' +
  'acctDelegateLedger,acctFinancierLedger,acctFreezeClientTransfer,acctFreezeLegacyCommRates,' +
  'acctClientBalanceAsOf,acctInPeriod,acctToday};')(n2, isoDate, retNet, adjNet);
const B1 = new Function(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/') +
  ';return {b1ValidateBackup,b1NormalizeLegacy,b1DocErrors};')();

const line = (prodId, qty, price, x = {}) =>
  ({ prodId, prodName: 'P' + prodId, qty, price, total: n2(qty * price), ...x });
const empty = () => ({
  clients: [{ id: 1, name: 'عميل', delegateId: 7, route: 'أ' }],
  delegates: [{ id: 7, name: 'مندوب أ', commRate: 5 }, { id: 8, name: 'مندوب ب', commRate: 10 }],
  products: [{ id: 100, name: 'صنف' }], suppliers: [{ id: 9, name: 'مورد' }],
  invoices: [], returns: [], adjustments: [], collections: [], purchases: [],
  purchaseReturns: [], supplierPayments: [], commissionPayments: [], expenses: [],
  expenseItems: [], openings: [], financiers: [], finTransactions: [],
  finSettlements: [], custodyMoves: [], settings: {},
});
const inv = (id, num, date, net, paid, x = {}) => ({
  id, num, clientId: 1, delegateId: 7, route: 'أ', date, net, paid,
  commRate: 5, items: [line(100, net / 100, 100)], createdAt: id * 1000, ...x,
});

test('note47-1 duplicate/orphan/mismatched reversal named; guard blocks orphaning', () => {
  const book = empty();
  const orig = inv(1, 1, '2026-01-05', 1000, 0);
  const rev = C.acctReversalDoc('invoice', orig, '2026-01-06', 2);
  book.invoices = [orig, rev];
  assert.deepEqual(C.acctReversalProblems(book), [], 'legitimate reversal is clean');
  // duplicate reversal
  const dup = { ...rev, id: 3 };
  assert.match(C.acctReversalProblems({ ...book, invoices: [orig, rev, dup] }).join(' '),
    /عكسي مكرر/);
  // orphan reversal
  assert.match(C.acctReversalProblems({ ...book, invoices: [rev] }).join(' '),
    /يتيم/);
  // mirror mismatch
  assert.match(C.acctReversalProblems(
    { ...book, invoices: [orig, { ...rev, net: -900 }] }).join(' '), /لا يطابق أصله/);
  // reversal of a reversal
  const rev2 = { ...rev, id: 4, reversalOf: 2 };
  assert.match(C.acctReversalProblems({ ...book, invoices: [orig, rev, rev2] }).join(' '),
    /يعكس مستندًا عكسيًا/);
  // edit guard: deleting the original orphans the reversal -> refused by name
  const probs = C.acctEditGuardProblems(book, { ...book, invoices: [rev] }, {});
  assert.ok(probs.some(m => /يتيم/.test(m)), probs.join(' | '));
  // edit guard: creating a second reversal -> refused
  const probs2 = C.acctEditGuardProblems(book, { ...book, invoices: [orig, rev, dup] }, {});
  assert.ok(probs2.some(m => /مكرر/.test(m)), probs2.join(' | '));
  // structural: reversal edit/delete refused in UI paths
  assert.match(html, /المستند العكسي لا يُعدَّل/);
  assert.match(html, /لهذا المستند مستند عكسي قائم أصلًا/);
});

test('note47-2 legitimate reversals restore; return reversal releases consumption', () => {
  // customer return + its reversal: consumption released, no false errors
  const book = empty();
  book.invoices = [inv(1, 1, '2026-01-05', 1000, 1000)];
  const ret = { id: 2, num: 1, clientId: 1, delegateId: 7, date: '2026-01-06',
    total: 400, cashRefunded: 400, invoiceId: 1, items: [line(100, 4, 100, { invoiceId: 1, itemIndex: 0 })] };
  const retRev = C.acctReversalDoc('return', ret, '2026-01-07', 3);
  book.returns = [ret, retRev];
  const cons = C.acctConsumptionProblems(book.invoices, book.returns, [], {});
  assert.deepEqual(cons, [], 'return reversal must not read as a new over-return: ' + cons);
  // purchase return mirror
  const pur = { id: 1, num: 1, supplierId: 9, date: '2026-01-05', net: 1000, paid: 1000,
    items: [line(100, 10, 100)] };
  const pret = { id: 2, num: 1, supplierId: 9, date: '2026-01-06', total: 400,
    cashRefunded: 400, purchaseId: 1, items: [line(100, 4, 100, { purchaseId: 1, itemIndex: 0 })] };
  const pretRev = C.acctReversalDoc('purchaseReturn', pret, '2026-01-07', 3);
  const pcons = C.acctConsumptionProblems([pur], [pret, pretRev], [], { purchase: true });
  assert.deepEqual(pcons, [], 'purchase-return reversal releases: ' + pcons);
  // backup: invoice + reversal sharing the number validates clean
  const data = { ...empty(), app: 'Rikaz Pro', version: 10, settings: {},
    invoices: [inv(1, 1, '2026-01-05', 1000, 0),
      C.acctReversalDoc('invoice', inv(1, 1, '2026-01-05', 1000, 0), '2026-01-06', 2)] };
  const v = B1.b1ValidateBackup(data, {});
  assert.deepEqual(v.errors, [], JSON.stringify(v).slice(0, 400));
  // adjustment reversal with legacy/missing reversalOrigKind still validates
  const adjRev = { id: 5, num: 1, clientId: 1, kind: 'reversal', reversalOf: 4,
    date: '2026-01-06', amount: -200, reason: 'عكس' };
  assert.deepEqual(B1.b1DocErrors('adjustment', adjRev), []);
  assert.deepEqual(B1.b1DocErrors('adjustment',
    { ...adjRev, reversalOrigKind: 'adjustment' }), []);
  // normalize repairs the kind from the original in the same file
  const normData = { adjustments: [
    { id: 4, num: 1, clientId: 1, kind: 'increase', date: '2026-01-05', amount: 200 },
    { ...adjRev, reversalOrigKind: 'adjustment' }] };
  B1.b1NormalizeLegacy(normData);
  const fixed = normData.adjustments.find(a => a.id === 5);
  assert.equal(fixed.reversalOrigKind, 'increase');
});

test('note47-3 custody unload/damage capped to actual custody; damaged cannot sound-unload', () => {
  const book = empty();
  book.openings = [{ openingType: 'inventory', prodId: 100, qty: 100, date: '2026-01-01' }];
  const mv = (id, kind, qty, date) => ({ id, kind, delegateId: 7, prodId: 100, qty, date });
  // load 10 (warehouse 90), unload 25 -> only 10 restock, excess named
  book.custodyMoves = [mv(1, 'load', 10, '2026-01-02'), mv(2, 'unload', 25, '2026-01-03')];
  let invRes = C.acctInventory(book, null);
  assert.equal(invRes.byProduct.get('100').qty, 100, 'excess unload creates no stock');
  assert.ok(invRes.problems.some(m => /يتجاوز عهدة المندوب السليمة/.test(m)), invRes.problems.join('|'));
  // damaged return: load 10, sell 10, damaged return 5, unload 5 -> no restock
  book.invoices = [inv(1, 1, '2026-01-02', 1000, 0)];
  book.returns = [{ id: 2, num: 1, clientId: 1, delegateId: 7, date: '2026-01-03',
    total: 500, cashRefunded: 0, condition: 'damaged', items: [line(100, 5, 100)] }];
  book.custodyMoves = [mv(1, 'load', 10, '2026-01-02'), mv(2, 'unload', 5, '2026-01-04')];
  invRes = C.acctInventory(book, null);
  assert.equal(invRes.byProduct.get('100').qty, 90,
    'damaged goods cannot sound-unload; warehouse 100-10 load, sale from custody');
  const bal = C.acctCustodyBalanceOf(book, 7, 100, null);
  assert.equal(bal.sound, 0); assert.equal(bal.damaged, 5);
  // damage move consumes the damaged pile first, no excess named
  book.custodyMoves.push(mv(3, 'damage', 5, '2026-01-05'));
  invRes = C.acctInventory(book, null);
  assert.ok(!invRes.problems.some(m => /إتلاف.*يتجاوز/.test(m)), invRes.problems.join('|'));
  assert.equal(C.acctCustodyBalanceOf(book, 7, 100, null).damaged, 0);
  // structural: save caps + transferIn pair edit
  assert.match(html, /أكبر من عهدة المندوب الفعلية/);
  assert.match(html, /editing the transferIn half edits the whole pair/);
});

test('note47-4/5/6 full-ledger guard, header link, closed-period re-dating', () => {
  assert.match(html, /invoiceId:\(document\.getElementById\('retInvPick'\)\|\|\{\}\)\.value/);
  assert.match(html, /acctEditGuardProblems\(_bookG,_afterG/);
  // commission-negative: return edit after commission paid is guarded
  const book = empty();
  book.invoices = [inv(1, 1, '2026-01-05', 1000, 1000)];
  book.collections = [];
  book.commissionPayments = [{ id: 1, delegateId: 7, date: '2026-01-10', amount: 50 }];
  const after = { ...book, returns: [{ id: 2, num: 1, clientId: 1, delegateId: 7,
    date: '2026-01-06', total: 1000, cashRefunded: 1000, commRate: 5,
    items: [line(100, 10, 100)] }] };
  const probs = C.acctEditGuardProblems(book, after, {});
  assert.ok(probs.some(m => /عمولة مصروفة/.test(m)),
    'negative remaining commission named: ' + probs.join(' | '));
  // closed period: both dates checked on invoice/return/financier/custody
  assert.match(html, /لا تعديل ولا إعادة تأريخ/);
  assert.match(html, /closedThrough&&periodTo<=C\.settings\.closedThrough/);
  assert.match(html, /الفترة مقفلة حتى '\+C\.settings\.closedThrough\+' — سجّل حركة عكسية/);
});

test('note47-7 client transfer freezes past delegate/route/rate incl. returns', () => {
  const book = empty();
  book.clients = [{ id: 1, name: 'عميل', delegateId: 8, route: 'ب' }]; // already moved
  book.invoices = [{ ...inv(1, 1, '2026-01-05', 1000, 1000), delegateId: null, route: '', commRate: 0 }];
  book.returns = [{ id: 2, num: 1, clientId: 1, delegateId: null, route: '',
    date: '2026-01-06', total: 200, cashRefunded: 200, commRate: 0, items: [line(100, 2, 100)] }];
  book.collections = [{ id: 3, num: 1, clientId: 1, delegateId: null, date: '2026-01-07',
    amount: 100, commRate: 0 }];
  const stamps = C.acctFreezeClientTransfer(book, 1, 7, 'أ', 5, 'مندوب أ');
  assert.equal(stamps.invoices[0].delegateId, 7);
  assert.equal(stamps.invoices[0].route, 'أ');
  assert.equal(stamps.invoices[0].commRate, 5);
  assert.equal(stamps.returns[0].delegateId, 7);
  assert.equal(stamps.returns[0].commRate, 5, 'return rate frozen too');
  assert.equal(stamps.collections[0].delegateId, 7);
  // apply stamps: commission stays with 7, never moves to 8
  for (const st of Object.keys(stamps))
    book[st] = book[st].map(r => stamps[st].find(x => x.id === r.id) || r);
  const led = C.acctDelegateLedger(book, null, null);
  const r7 = led.rows.find(r => String(r.delegateId) === '7');
  const r8 = led.rows.find(r => String(r.delegateId) === '8');
  assert.ok(r7 && r7.sales === 1000, 'past sales stay with old delegate');
  assert.ok(!r8 || r8.sales === 0, 'new delegate inherits no past sales');
  // null old delegate: past stays unattributed after transfer
  const book2 = empty();
  book2.clients = [{ id: 1, name: 'عميل', delegateId: 8, route: 'ب' }];
  book2.invoices = [{ ...inv(1, 1, '2026-01-05', 1000, 0), delegateId: null, route: '' }];
  const st2 = C.acctFreezeClientTransfer(book2, 1, null, '', 0, '');
  assert.equal(st2.invoices[0].delegateFrozenNone, true);
  book2.invoices = st2.invoices;
  const led2 = C.acctDelegateLedger(book2, null, null);
  const r8b = led2.rows.find(r => String(r.delegateId) === '8');
  assert.ok(!r8b || r8b.sales === 0, 'unattributed past never becomes the new delegate\'s');
  // rate-change freeze covers returns
  const book3 = empty();
  book3.returns = [{ id: 2, num: 1, clientId: 1, delegateId: 7, date: '2026-01-06',
    total: 200, cashRefunded: 200, items: [line(100, 2, 100)] }];
  const fr = C.acctFreezeLegacyCommRates(book3, 7, 5);
  assert.equal(fr.returns.length, 1);
  assert.equal(fr.returns[0].commRate, 5);
});

test('note47-8 balanceAfter is as of the document date', () => {
  const book = empty();
  book.invoices = [inv(1, 1, '2026-01-05', 1000, 0), inv(2, 2, '2026-02-05', 500, 0)];
  assert.equal(C.acctClientBalanceAsOf(book, 1, '2026-01-31'), 1000);
  assert.equal(C.acctClientBalanceAsOf(book, 1, '2026-02-28'), 1500);
  assert.match(html, /retObj\.clientBalanceAfter=n2\(acctClientBalanceAsOf/);
  assert.match(html, /balanceBefore: _balAsOf/);
});

test('note47-9 future documents do not count today', () => {
  const book = empty();
  book.invoices = [inv(1, 1, '2020-01-05', 1000, 1000),
    inv(2, 2, '2099-01-05', 700, 700)];
  const led = C.acctClientLedger(book, {});
  assert.equal(led.rows[0].closing, 0, 'future invoice excluded from today balance');
  assert.equal(led.rows[0].sales, 1000);
  const future = C.acctClientLedger(book, { to: '2099-12-31' });
  assert.equal(future.rows[0].sales, 1700, 'explicit future period includes it');
  const dl = C.acctDelegateLedger(book, null, null);
  const r7 = dl.rows.find(r => String(r.delegateId) === '7');
  assert.equal(r7.accrued, 50, 'commission today = 5% of 1000 collected, not future');
  assert.equal(C.acctInPeriod('2099-01-05', null, null), false);
  assert.equal(C.acctInPeriod('2099-01-05', null, '2099-12-31'), true);
  // derived stock as of today
  assert.match(html, /acctInventory\(book,acctToday\(\)\)/);
});

test('note47-10 financier profit_paid reversal un-allocates settlements', () => {
  const book = empty();
  book.financiers = [{ id: 1, name: 'ممول' }];
  book.finSettlements = [{ id: 1, finId: 1, periodFrom: '2020-01-01',
    periodTo: '2020-01-31', profitDue: 1000, date: '2020-01-31' }];
  book.finTransactions = [
    { id: 1, finId: 1, type: 'profit_paid', amount: 1500, date: '2020-02-01' },
    { id: 2, finId: 1, type: 'profit_paid', amount: -600, date: '2020-02-02',
      kind: 'reversal', reversalOf: 1 },
    { id: 3, finId: 1, type: 'deposit', amount: 9999, date: '2099-01-01' },
  ];
  const row = C.acctFinancierLedger(book).rows[0];
  assert.equal(row.profitPaid, 900);
  assert.equal(row.settlements[0].allocated, 900);
  assert.equal(row.settlements[0].remaining, 100, 'remaining rises again after reversal');
  assert.equal(row.advanceLeft, 0);
  assert.equal(row.profitRemaining, 100);
  assert.equal(row.principal, 0, 'future deposit excluded today');
  assert.equal(row.futureCount, 1);
  assert.match(html, /async function reverseFinTx/);
});

test('note47-11/12/14/15/16/17 last-invoice, commRate default, margin, salawat, low-stock, search', () => {
  // last invoice: future + reversed original excluded, canonical tie
  assert.match(html, /_reversedIds\.has\(acctKey\(inv\.id\)\)/);
  assert.match(html, /isoDate\(inv\.date\)>td\(\)/);
  assert.match(html, />مستقبلي</);
  // dead commRate setting wired as new-delegate default
  assert.match(html, /_dc\.value=\(C\.settings&&C\.settings\.commRate/);
  // print custom margin input both places
  assert.match(html, /id="prMarginMm"/);
  assert.match(html, /id="ptMarginMm"/);
  assert.match(html, /on\('ptMarginMm','change'/);
  // salawat immediate stop/start, hide timer owned
  assert.match(html, /function salawatStop\(\)/);
  assert.match(html, /if\(!en\) salawatStop\(\);/);
  // low-stock refresh centralized in derived-stock refresh
  const segRefresh = seg('async function acctRefreshStockDerived()', 'function acctFill(');
  assert.match(segRefresh, /lowStockRefresh\(\)/);
  // global search deep links
  assert.match(html, /async function goToReturn\(id\)/);
  assert.match(html, /function goToProduct\(id\)/);
  assert.match(html, /data-fn-mousedown="goToReturn"/);
  assert.match(html, /data-fn-mousedown="goToProduct"/);
});

test('note47-13 export UI for every store + Arabic headers, no secrets', () => {
  for (const t of ['delegates', 'products', 'suppliers', 'purchases', 'purchaseReturns',
    'expenses', 'expenseItems', 'collections', 'supplierPayments', 'commissionPayments',
    'openings', 'custodyMoves', 'financiers', 'finTransactions', 'finSettlements']) {
    assert.ok(html.includes(`data-args-click='["${t}"]'`), 'button for ' + t);
  }
  assert.match(html, /const _AR_HDR=\{/);
  assert.match(html, /headers=extra\.map\(arHdr\)/);
  assert.match(html, /_SECRET_KEYS=new Set\(\['cost','costPrice','unitCost','password'/);
  assert.match(html, /'exportCSV',/); // allowlisted
});

test('note47-18 assistant corrupt .part heals; Content-Range required', () => {
  assert.match(html, /Content-Range غير صالح عند الاستئناف/);
  assert.match(html, /جزء مكتمل الحجم تالف — حُذف ويُعاد التنزيل/);
  const rs = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
  assert.match(rs, /fn pack_finalize_in/);
  assert.match(rs, /pack_corrupt_full_size_part_heals/);
  assert.match(rs, /حُذف الجزء التالف لإعادة التنزيل/);
});

test('note47-19 CI runs npm test and the identity gate', () => {
  const yml = fs.readFileSync(path.join(root, '.github/workflows/tests.yml'), 'utf8');
  assert.match(yml, /run: npm test/);
  assert.match(yml, /run: node tools\/check-identity\.mjs/);
});

test('note47-20 announcement tool enforces the program image-host rule', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-ann-'));
  try {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const pubB64 = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
    const keyFile = path.join(dir, 'key.pem');
    fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const tool = path.join(root, 'tools/update/make-announcement.mjs');
    const run = (target, extra = [], id = 'a1') => {
      const dt = path.join(dir, 'deploy-target.json');
      fs.writeFileSync(dt, JSON.stringify(target));
      try {
        execFileSync(process.execPath, [tool, '--key-file', keyFile, '--id', id,
          '--title', 'عنوان', '--body', 'نص', '--out', path.join(dir, 'announcements.json'),
          '--deploy-target', dt, ...extra], { encoding: 'utf8', stdio: 'pipe' });
        return 0;
      } catch (e) { return e.status; }
    };
    // updates-only (owner 2027-01-02): no registered announce channel -> refused, nothing written
    assert.notEqual(run({ feedHosts: [], publicKey: '' },
      ['--image-url', 'https://evil.example/x.png']), 0);
    assert.equal(fs.existsSync(path.join(dir, 'announcements.json')), false);
    // image on a foreign host -> refused
    assert.notEqual(run({ announceHosts: ['ann.example.com'], announcePublicKey: pubB64 },
      ['--image-url', 'https://evil.example/x.png']), 0);
    // image on the registered announce host -> signed (tool preserved, dormant)
    assert.equal(run({ announceHosts: ['ann.example.com'], announcePublicKey: pubB64 },
      ['--image-url', 'https://ann.example.com/x.png']), 0);
    // retained item with a foreign image -> refused on the next publish
    assert.notEqual(run({ announceHosts: ['other.example.com'], announcePublicKey: pubB64 }, [], 'a2'), 0);
    // no image + updates-only target -> still refused by name
    fs.rmSync(path.join(dir, 'announcements.json'), { force: true });
    assert.notEqual(run({ feedHosts: [], publicKey: '' }), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('note47 small: adjustment delete wording follows effect; auto-backup on edits', () => {
  assert.match(html, /سينقص رصيد العميل بمبلغ/);
  assert.match(html, /سيُلغى الدخل الآخر المسجل بمبلغ/);
  assert.ok((html.match(/scheduleAutoBackup\(\)/g) || []).length >= 20);
});

test('note48 owner decisions: overpay commission, wipe password, manual return, custody load', () => {
  const book = empty();
  book.invoices = [inv(1, 1, '2026-01-05', 1000, 0),
    inv(2, 2, '2026-02-05', 500, 0)];
  book.collections = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10',
    amount: 1500, method: 'cash', commRate: 5, allocations: [], createdAt: 7 }];
  const row = C.acctDelegateLedger(book, null, null).rows.find(r => r.delegateId === 7);
  // collected 1500 on debt 1000: overpay 500 earns now; February invoice
  // filled by that advance must not commission it twice. Base 1500, comm 75.
  assert.equal(row.commBase, 1500); assert.equal(row.comm, 75);
  // wipe: password required, modal (never prompt), no password = no wipe
  assert.match(html, /id="wipePwModal"/);
  assert.match(html, /المسح يحتاج كلمة مرور — اضبط كلمة مرور البرنامج من الإعدادات أولًا/);
  assert.match(html, /async function wipePwSubmit\(\)/);
  assert.ok(!/prompt\([^)]*كلمة/.test(html));
  // unlinked return: manual value, no last-invoice auto-fill
  assert.match(html, /اكتب قيمة المنتج يدويًا \(فارغ\/صفر لا يُحفظ\)/);
  assert.ok(!html.includes('سعر آخر فاتورة لهذا العميل:'));
  // custody load deducts warehouse; sale from custody no second deduct
  const b2 = empty();
  b2.openings = [{ openingType: 'inventory', prodId: 100, qty: 100, date: '2026-01-01' }];
  b2.custodyMoves = [{ id: 1, kind: 'load', delegateId: 7, prodId: 100, qty: 20, date: '2026-01-02' }];
  b2.invoices = [inv(1, 1, '2026-01-03', 1000, 0)]; // sells 10 from car
  assert.equal(C.acctInventory(b2, null).byProduct.get('100').qty, 80);
  assert.equal(C.acctCustodyBalanceOf(b2, 7, 100, null).sound, 10);
});
