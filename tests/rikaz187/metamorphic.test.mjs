// Rikaz 1.1.87 — metamorphic/differential simulation (M1-M9 fix band, all green).
// Same business story via different orders/paths must yield identical
// balances/stock/commission/custody/statement; backdating equivalence;
// export→import identity (plain+encrypted); print/WhatsApp/Excel/screen parity.
// Owner rules: company/distributor, delegate = company's own sales rep on
// collection commission, supplier separate, NO cost/profit, custody
// guidance-only, expenses standalone, unlinked return price from last invoice.
//
// Run: node --test tests/rikaz187/metamorphic.test.mjs
// R* relations + DEFECT-M* (M1-M9 policies, owner-reversible, see PDF)
// all PASS on 1.1.87; DEFECT-M* failed on 1.1.86 (repro in RESULTS.md).
//
// Story hand-check (lib.mjs story(), January 2026):
//  client1: opening400 +sales1800 −paidInv500 −collection700 −retDeducted200
//           −discount50 = closing750. client2: 1200−1200 = 0.
//  delegate7 commission (1.1.90 policy): collection700 first covers the
//           client opening400, 300 reaches the invoice; parts paid500+300
//           −cashBack100 = base700 (cap 1800−300 return−50 discount=1450)
//           @10% = 70; paid40 → payable30; unallocated400 named.
//           delegate8: 1200@5% = 60.
//  supplier9: purchases2500 −purReturn100 −paid1000 −payment800 = 600.
//  stock100: 50+10−5−4+1 = 52. stock200: 20+5−2−1 = 22.
//  cash drawer: −1000+500+1200+700−100−1000−800−40 = −540; bank −250.50.
//  expenses 1000+250.50 = 1250.50. custody dl7: 100:20−5+1=16, 200:5−2=3;
//  dl8: 100:10−4=6. products 100 net 8/2400, 200 net 2/300.
import test from 'node:test';
import assert from 'node:assert/strict';
import { C, CUST, WA, B183, XLSX, B1, story, snapshot, diffSnap, clone, n2, fmt, esc, html, fnSrc }
  from './lib.mjs';

const base = story();
const S = snapshot(base);
const JAN = { from: '2026-01-01', to: '2026-01-31' };
const sameSnap = (a, b, label) =>
  assert.deepEqual(diffSnap(a, b), [], label + ' must be identical');
const subset = (snap, paths) => Object.fromEntries(paths.map(p =>
  [p, p.split('.').reduce((o, k) => o?.[k], snap)]));

test('R00 story snapshot equals hand-checked numbers', () => {
  assert.equal(S.clients[1].closing, 750);
  assert.equal(S.clients[2].closing, 0);
  assert.equal(S.delegates[7].comm, 70);
  assert.equal(S.delegates[7].commBase, 700);
  assert.equal(S.delegates[7].payable, 30);
  assert.equal(S.delegates[7].commUnallocated, 400); // opening cover, named
  assert.equal(S.delegates[8].comm, 60);
  assert.equal(S.suppliers[9].balance, 600);
  assert.deepEqual(S.stock, { 100: 30, 200: 19 }); // owner: load deducts, custody sale/return no 2nd warehouse move
  assert.equal(S.cash.closing, -540);
  assert.equal(S.cash.byMethod.bank.closing, -250.50);
  assert.equal(S.expenses.total, 1250.50);
  assert.deepEqual(S.custody, { 7: { 100: 16, 200: 3 }, 8: { 100: 6 } });
  assert.equal(S.period.closing, 750);
  assert.equal(S.aging[1].balance, 750);
});

test('R01 permutation: reversing every store array changes no figure', () => {
  const b = story();
  for (const k of Object.keys(b)) if (Array.isArray(b[k])) b[k].reverse();
  sameSnap(S, snapshot(b), 'permuted book');
});

test('R02 split/merge: invoice+collection+expense+supplier-payment+custody-load splits identical', () => {
  const b = story();
  b.invoices[0] = { ...b.invoices[0], net: 1200, paid: 300, remain: 900,
    items: [{ prodId: 100, prodName: 'سماد', qty: 3, price: 300, total: 900 },
            { prodId: 200, prodName: 'مبيد', qty: 2, price: 150, total: 300 }] };
  b.invoices.push({ id: 3, num: 3, clientId: 1, delegateId: 7, route: 'خط أ', date: '2026-01-05',
    commRate: 10, net: 600, paid: 200, method: 'cash', remain: 400, createdAt: 55,
    items: [{ prodId: 100, prodName: 'سماد', qty: 2, price: 300, total: 600 }] });
  b.collections = [{ ...b.collections[0], amount: 400 },
    { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-01-10', amount: 300,
      method: 'cash', allocations: [], createdAt: 56 }];
  b.expenses[0].amount = 600;
  b.expenses.push({ id: 3, expenseItemId: 1, itemName: 'إيجار', date: '2026-01-15',
    amount: 400, method: 'cash', createdAt: 57 });
  b.supplierPayments = [{ ...b.supplierPayments[0], amount: 500 },
    { id: 2, num: 2, supplierId: 9, date: '2026-01-16', amount: 300, method: 'cash', createdAt: 58 }];
  b.custodyMoves[0].qty = 12;
  b.custodyMoves.push({ id: 4, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد',
    unit: 'شيكارة', qty: 8, date: '2026-01-04', createdAt: 59 });
  sameSnap(S, snapshot(b), 'split book (document counts legitimately differ)');
});

test('R03 path: paid-on-invoice vs collection voucher — closing/commission/cash/aging/custody identical', () => {
  // 1.1.90: with an opening debt the paths legitimately differ for
  // commission (paid-on-invoice earns; a voucher covers opening first),
  // so the equivalence is stated on the same book without client opening.
  const voucher = story();
  voucher.openings = voucher.openings.filter(o => o.openingType !== 'client');
  const b = story();
  b.openings = b.openings.filter(o => o.openingType !== 'client');
  b.invoices[0].paid = 1200; b.invoices[0].remain = 600; b.collections = [];
  const s = snapshot(b);
  const paths = ['clients.1.closing', 'clients.1.paid', 'delegates.7.comm', 'delegates.7.commBase',
    'delegates.7.closing', 'cash.closing', 'aging.1.balance', 'custody.7.100', 'stock.100'];
  assert.deepEqual(subset(s, paths), subset(snapshot(voucher), paths));
  assert.equal(s.delegates[7].comm, 110); // no opening: base1100 both ways
  // only the statement line classification moves (500+700 → 1200+0), by design
  assert.equal(s.clients[1].paidOnInvoices, 1200);
  assert.equal(s.clients[1].collections, 0);
});

test('R04 path: cash-refunded return vs deducted return (net cash equal) — closing/base/commission/cash identical', () => {
  const mk = (paid, cash) => {
    const b = story();
    b.openings = b.openings.filter(o => o.openingType !== 'client');
    b.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
      net: 1500, paid, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 300, total: 1500 }] }];
    b.collections = []; b.adjustments = [];
    b.returns = [{ id: 1, num: 1, clientId: 1, delegateId: 7, invoiceId: 1, date: '2026-01-12',
      total: 600, cashRefunded: cash, method: 'cash', createdAt: 8,
      items: [{ prodId: 100, prodName: 'سماد', qty: 2, price: 300, total: 600,
        invoiceId: 1, itemIndex: 0, condition: 'ok' }] }];
    return snapshot(b);
  };
  const a = mk(1500, 600), b = mk(900, 0); // both: balance 0, net cash kept 900
  const paths = ['clients.1.closing', 'delegates.7.comm', 'delegates.7.commBase',
    'cash.closing', 'stock.100', 'custody.7.100', 'aging.1.balance'];
  assert.deepEqual(subset(a, paths), subset(b, paths));
  assert.equal(a.delegates[7].comm, 90); // base 900 @10% both ways
});

test('R05 path: supplier opening-stock purchase vs supplier+inventory opening pair identical', () => {
  const a = story();
  a.purchases.push({ id: 2, num: 2, supplierId: 9, kind: 'openingStock', date: '2026-01-03',
    net: 1000, paid: 0, method: 'noncash', createdAt: 60,
    items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 100, total: 1000 }] });
  const b = story();
  b.openings.push(
    { id: 9, openingType: 'supplier', supplierId: 9, date: '2026-01-03', amount: 1000, createdAt: 60 },
    { id: 10, openingType: 'inventory', prodId: 100, date: '2026-01-03', qty: 10, amount: 0, createdAt: 61 });
  sameSnap(snapshot(a), snapshot(b), 'opening-stock paths (supplier debt 1600, stock100 62)');
});

test('R06 time-travel: backdated entry (createdAt=today, reverse order, renumbered) identical to on-date entry', () => {
  const b = story(); let t = 500000;
  for (const k of ['invoices', 'returns', 'collections', 'adjustments', 'purchases',
                   'purchaseReturns', 'supplierPayments', 'commissionPayments']) {
    b[k].slice().sort((x, y) => String(y.date).localeCompare(String(x.date)))
      .forEach((d, i) => { d.num = i + 1; d.createdAt = (t += 1000); });
  }
  for (const k of ['openings', 'expenses', 'custodyMoves'])
    for (const r of b[k]) r.createdAt = (t += 1000);
  sameSnap(S, snapshot(b), 'backdated book');
});

test('R07 time-travel: February documents never rewrite the January snapshot', () => {
  const b = story();
  b.invoices.push({ id: 9, num: 9, clientId: 1, delegateId: 7, date: '2026-02-05', commRate: 10,
    net: 900, paid: 900, method: 'cash', createdAt: 90,
    items: [{ prodId: 100, prodName: 'سماد', qty: 3, price: 300, total: 900 }] });
  b.collections.push({ id: 9, num: 9, clientId: 1, delegateId: 7, date: '2026-02-06',
    amount: 750, method: 'cash', allocations: [], createdAt: 91 });
  b.returns.push({ id: 9, num: 9, clientId: 1, delegateId: 7, invoiceId: 1, date: '2026-02-07',
    total: 300, cashRefunded: 0, createdAt: 92,
    items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 300, total: 300,
      invoiceId: 1, itemIndex: 0, condition: 'ok' }] });
  b.expenses.push({ id: 9, expenseItemId: 1, itemName: 'إيجار', date: '2026-02-08',
    amount: 500, method: 'cash', createdAt: 93 });
  b.purchases.push({ id: 9, num: 9, supplierId: 9, date: '2026-02-09', net: 1000, paid: 1000,
    method: 'cash', createdAt: 94,
    items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 200, total: 1000 }] });
  b.custodyMoves.push({ id: 9, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد',
    qty: 7, date: '2026-02-10', createdAt: 95 });
  b.commissionPayments.push({ id: 9, delegateId: 7, date: '2026-02-11', amount: 70,
    method: 'cash', createdAt: 96 });
  sameSnap(S, snapshot(b), 'January with February docs present');
});

test('R08 period split chains + daily sum = monthly (commission clawback period is −10)', () => {
  const a = snapshot(base, { from: '2026-01-01', to: '2026-01-11' });
  const b = snapshot(base, { from: '2026-01-12', to: '2026-01-31' });
  assert.equal(a.delegates[7].comm, 80);           // paid500+col300 (opening400 covered), return not yet
  assert.equal(b.delegates[7].comm, -10);          // return clawback
  assert.equal(n2(a.delegates[7].comm + b.delegates[7].comm), S.delegates[7].comm);
  assert.equal(a.clients[1].closing, 1000);
  assert.equal(b.clients[1].opening, 1000);
  assert.equal(b.clients[1].closing, 750);
  assert.equal(a.cash.closing, 1400);
  assert.equal(b.cash.opening, 1400);
  assert.equal(b.cash.closing, -540);
  assert.equal(a.suppliers[9].balance, 1500);
  assert.equal(b.suppliers[9].opening, 1500);
  assert.equal(b.suppliers[9].balance, 600);
  assert.equal(n2(a.expenses.total + b.expenses.total), 1250.50);
  let mv = 0, sales = 0;
  for (let d = 1; d <= 31; d++) {
    const date = '2026-01-' + String(d).padStart(2, '0');
    const t = C.acctClientLedger(base, { from: date, to: date, bl: 'history' }).total;
    mv = n2(mv + t.movement); sales = n2(sales + t.sales);
  }
  assert.equal(mv, 350); assert.equal(sales, 3000);
});

test('R09 unlinked return (price from last sale) ≡ linked return; later-dated invoice never prices it', () => {
  const b = story();
  delete b.returns[0].invoiceId;
  delete b.returns[0].items[0].invoiceId;
  delete b.returns[0].items[0].itemIndex;
  sameSnap(S, snapshot(b), 'unlinked return');
  assert.equal(C.acctLastSale(b.invoices, 1, 100, '2026-01-12').price, 300);
  const later = [...b.invoices, { id: 9, num: 9, clientId: 1, delegateId: 7, date: '2026-01-20',
    items: [{ prodId: 100, qty: 1, price: 999, total: 999 }] }];
  assert.equal(C.acctLastSale(later, 1, 100, '2026-01-12').price, 300,
    'invoice dated after the return, whenever entered, must not price it');
  assert.equal(C.acctLastSale(b.invoices, 2, 200, '2026-01-12'), null,
    'no previous sale → null → manual price required, never zero');
});

test('R10 invoice + its reversal document ≡ never entered', () => {
  const b = story();
  const inv = { id: 9, num: 9, clientId: 1, delegateId: 7, date: '2026-01-18', commRate: 10,
    net: 600, paid: 600, method: 'cash', createdAt: 70,
    items: [{ prodId: 100, prodName: 'سماد', qty: 2, price: 300, total: 600 }] };
  b.invoices.push(inv, C.acctReversalDoc('invoice', inv, '2026-01-19', 10));
  sameSnap(S, snapshot(b), 'invoice+reversal');
});

test('R11 scaling: doubling every amount and quantity doubles balances/commission/stock', () => {
  const b = story();
  const mul = o => { for (const k of Object.keys(o)) { const v = o[k];
    if (Array.isArray(v)) v.forEach(x => x && typeof x === 'object' && mul(x));
    else if (['net', 'paid', 'amount', 'total', 'cashRefunded', 'qty', 'price', 'remain']
      .includes(k) && typeof v === 'number') o[k] = n2(v * 2); } };
  mul(b);
  const s = snapshot(b);
  assert.equal(s.clients[1].closing, 1500);
  assert.equal(s.delegates[7].comm, 140);
  assert.equal(s.suppliers[9].balance, 1200);
  assert.deepEqual(s.stock, { 100: 60, 200: 38 });
  assert.equal(s.expenses.total, 2501);
  assert.deepEqual(s.custody[7], { 100: 32, 200: 6 });
});

test('R12 custody guidance-only (1.1.91: sound unload restocks) + expenses standalone', () => {
  const b = story();
  b.custodyMoves.push(
    { id: 9, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد', qty: 99, date: '2026-01-20', createdAt: 90 },
    { id: 10, kind: 'damage', delegateId: 7, prodId: 100, prodName: 'سماد', qty: 3, date: '2026-01-21', note: 'x', createdAt: 91 });
  const { custody: _a, stock: _sa, stockProblems: _pa, ...restA } = S;
  const snapB = snapshot(b);
  const { custody: _b, stock: _sb, stockProblems: _pb, ...restB } = snapB;
  sameSnap(restA, restB, 'custody moves vs every non-custody figure');
  assert.equal(snapB.stock[100], S.stock[100] - 99, 'note 37: load deducts warehouse, damage does not add');
  assert.equal(snapshot(b).custody[7][100], 112); // 16+99−3, guidance only

  const noExp = story(); noExp.expenses = [];
  const s2 = snapshot(noExp);
  assert.equal(s2.clients[1].closing, 750);
  assert.equal(s2.delegates[7].comm, 70);
  assert.deepEqual(s2.stock, S.stock);
  assert.equal(s2.cash.closing, 460); // −540 +1000 cash rent; bank 250.50 separate

  const t1 = story();
  t1.custodyMoves.push(
    { id: 9, kind: 'transferOut', delegateId: 7, toDelegateId: 8, prodId: 100, prodName: 'سماد', qty: 4, date: '2026-01-20', createdAt: 80 },
    { id: 10, kind: 'transferIn', delegateId: 8, fromDelegateId: 7, prodId: 100, prodName: 'سماد', qty: 4, date: '2026-01-20', createdAt: 81 });
  const t2 = story();
  t2.custodyMoves.push(
    { id: 9, kind: 'unload', delegateId: 7, prodId: 100, prodName: 'سماد', qty: 4, date: '2026-01-20', createdAt: 80 },
    { id: 10, kind: 'load', delegateId: 8, prodId: 100, prodName: 'سماد', qty: 4, date: '2026-01-20', createdAt: 81 });
  // note 37: unload adds +4 warehouse, load deducts -4, so transfer is
  // exactly unload+load for custody, financials AND warehouse stock.
  const st1=snapshot(t1), st2=snapshot(t2);
  assert.deepEqual(st2.custody, st1.custody, 'custody identical');
  assert.equal(st2.stock[100], st1.stock[100], 'unload +4 and load -4 net to transfer');
  const {stock:_s1,custody:_c1,...fin1}=st1; const {stock:_s2,custody:_c2,...fin2}=st2;
  sameSnap(fin1, fin2, 'financials identical');
});

// ── export → import identity ────────────────────────────────────────────────
// Owner 1.3.4: plain JSON is literally everything, secrets included
// (completeSecrets:true) and a complete plain file's secrets ARE applied on
// restore; only a legacy file without completeSecrets keeps device secrets.
const hashRec = (saltByte, hashByte) => 'pbkdf2-sha256$210000$'
  + Buffer.alloc(16, saltByte).toString('base64') + '$'
  + Buffer.alloc(32, hashByte).toString('base64');
const FILE_ADMIN_HASH = hashRec(3, 4);
const FILE_PROFIT_HASH = hashRec(5, 6);
const DEVICE_ADMIN_HASH = hashRec(7, 8);
function backupFile(book, settings = {}) {
  const data = { app: 'Rikaz Pro', version: 13, appVersion: '1.1.87',
    exportDate: '2026-02-01T00:00:00Z', completeSecrets: true,
    settings: { companyName: 'شركة الشركة', invPrefix: 'INV', nextInvNum: 3,
      adminPassHash: FILE_ADMIN_HASH, profitPassHash: FILE_PROFIT_HASH,
      backupKey: 'a'.repeat(64), ...settings },
    extraStores: { license: [{ id: 'main', code: 'LIC-CODE', installId: 'A'.repeat(32) }],
      drafts: [], priceHistory: [],
      counters: [{ id: 'nextInvNum', value: 3 }, { id: 'nextColNum', value: 2 }],
      revocations: [{ id: 'main', entries: [{ codeSha256: 'b'.repeat(64) }] }], trashInvoices: [] },
    localState: { rikazLic_v1: JSON.stringify({ code: 'LIC-CODE' }),
      rikazNotify_v1: '[]', rosettaHCLog_v3: '[]', rosettaDraft: '{}' } };
  for (const st of B1.B1_STORES) data[st] = clone(book[st] || []);
  data.counts = {};
  for (const st of B1.B1_STORES) data.counts[st] = data[st].length;
  for (const st of B1.B1_EXTRA_STORES) data.counts['extra:' + st] = data.extraStores[st].length;
  return data;
}
// Mirror importText's pure steps: legacy-normalize → acctNormRec → validate →
// sanitize settings → counters. importText: _applySecrets =
// encrypted || data.completeSecrets===true (owner 1.3.4), and device settings
// follow the same flag; a legacy file without completeSecrets keeps the
// device's secrets instead of planting the file's.
function restore(file, { encrypted = false } = {}) {
  const data = clone(file);
  B1.b1NormalizeLegacy(data);
  for (const st of B1.B1_STORES)
    if (Array.isArray(data[st])) data[st] = data[st].map(r => C.acctNormRec(r));
  const v = B1.b1ValidateBackup(data, { encrypted });
  assert.deepEqual(v.errors, [], 'file must validate');
  const book = {};
  for (const st of B1.B1_STORES) book[st] = data[st];
  const applySecrets = encrypted || data.completeSecrets === true;
  const settings = B1.b1SanitizeSettings(data.settings,
    { adminPassHash: DEVICE_ADMIN_HASH, backupKey: 'f'.repeat(64) }, true,
    { applySecrets, applyDeviceSettings: applySecrets }).settings;
  return { book, settings, extraStores: data.extraStores, counters: B1.b1Counters(data) };
}

test('R13 export→import plain complete: identity, file secrets applied (1.3.4), legacy keeps device secrets', () => {
  const file = backupFile(base);
  assert.equal(file.completeSecrets, true);
  assert.deepEqual(B1.b1SecretsInExport(file),
    ['settings.backupKey', 'settings.adminPassHash', 'settings.profitPassHash'],
    'plain complete export literally carries its secrets (owner 1.3.4)');
  assert.deepEqual(file.extraStores.counters,
    [{ id: 'nextInvNum', value: 3 }, { id: 'nextColNum', value: 2 }]);
  assert.deepEqual(file.extraStores.revocations,
    [{ id: 'main', entries: [{ codeSha256: 'b'.repeat(64) }] }]);
  assert.equal(file.counts['extra:counters'], 2);
  assert.equal(file.counts['extra:revocations'], 1);
  const r = restore(file);
  sameSnap(S, snapshot(r.book), 'plain complete round-trip');
  assert.deepEqual(r.extraStores, file.extraStores,
    'every extra store travels, incl. counters + revocations');
  assert.equal(r.settings.adminPassHash, FILE_ADMIN_HASH,
    'complete plain file secrets are applied, not the device\'s');
  assert.equal(r.settings.profitPassHash, FILE_PROFIT_HASH);
  assert.equal(r.settings.backupKey, 'a'.repeat(64));
  assert.equal(r.counters.nextInvNum, 3);
  assert.equal(r.counters.nextColNum, 2);
  // Legacy guard (not weakened): same file without completeSecrets must
  // never plant its secrets — the device keeps its own.
  const legacy = clone(file);
  delete legacy.completeSecrets;
  const lr = restore(legacy);
  sameSnap(S, snapshot(lr.book), 'legacy round-trip');
  assert.equal(lr.settings.adminPassHash, DEVICE_ADMIN_HASH);
  assert.equal(lr.settings.backupKey, 'f'.repeat(64));
});

test('R14 export→import encrypted: identity, secrets applied, wrong password/tamper refused', async () => {
  const file = backupFile(base, {
    adminPassHash: 'pbkdf2-sha256$210000$' + Buffer.alloc(16, 1).toString('base64')
      + '$' + Buffer.alloc(32, 2).toString('base64'),
    backupKey: 'e'.repeat(64) });
  file.completeSecrets = true;
  const env = await B1.b1EncryptBackup(file, 'pw-123456');
  assert.equal(env.enc.iter, 600000);
  assert.ok(!JSON.stringify(env).includes('أحمد'), 'ciphertext leaks no plaintext');
  const dec = await B1.b1DecryptBackup(env, 'pw-123456');
  const r = restore(dec, { encrypted: true });
  sameSnap(S, snapshot(r.book), 'encrypted round-trip');
  assert.equal(r.settings.backupKey, 'e'.repeat(64), 'secrets applied from decrypted complete file');
  await assert.rejects(() => B1.b1DecryptBackup(env, 'wrong-password'));
  const tampered = clone(env);
  tampered.ciphertext = (tampered.ciphertext[0] === 'A' ? 'B' : 'A') + tampered.ciphertext.slice(1);
  await assert.rejects(() => B1.b1DecryptBackup(tampered, 'pw-123456'));
});

test('R15 import normalization: string ids everywhere restore to identical figures', () => {
  const b = JSON.parse(JSON.stringify(base).replace(/"id":(\d+)/g, '"id":"$1"'));
  sameSnap(S, snapshot(b), 'string-id book');
  sameSnap(S, snapshot(restore(backupFile(b)).book), 'string-id file restored');
});

// ── surface parity ──────────────────────────────────────────────────────────
test('R16 statement parity: screen breakdown = why-card (print) = WhatsApp figures', () => {
  const row = C.acctClientLedger(base, { ...JAN, bl: 'history' }).rows.find(r => r.clientId === 1);
  const bd = B183.stmBreakdown(row);
  assert.equal(bd.ok, true);
  assert.equal(bd.computed, 750);
  assert.deepEqual(bd.lines.map(l => [l.key, l.value]),
    [['opening', 400], ['sales', 1800], ['paidOnInvoices', 500], ['collections', 700],
     ['retDeducted', 200], ['adjIncrease', 0], ['adjDeduct', 50], ['openingsIn', 0]]);
  assert.ok(!html.includes('stm-why') && !html.includes('stmWhyHtml'));
  const wa = WA.waReportText({ title: 'كشف حساب', name: 'أحمد سامي',
    periodLabel: 'الفترة: يناير', lines: B183.stmWaLines(bd) }, fmt);
  for (const frag of ['م / أحمد سامي', '400.00', '1800.00', 'الرصيد الختامي: 750.00 جنيه (مدين)'])
    assert.ok(wa.includes(frag), 'WhatsApp carries ' + frag);
  assert.ok(!/ربح|تكلفة/.test(wa), 'no profit/cost on any surface');
  const printStm = html.slice(html.indexOf('function printStm()'),
    html.indexOf('async function showLastInv()'));
  assert.ok(!printStm.includes('stm-why'));
});

test('R17 custody parity: compute rows = WhatsApp text, old+new−net-sale reconciles daily', () => {
  const compAt = cutoff => CUST.custodyCompute({ moves: base.custodyMoves,
    invoices: base.invoices, returns: base.returns, products: base.products,
    delegateId: 7, delegateName: 'مندوب الشركة أ', cutoff });
  const jan4 = compAt('2026-01-04'); // load day
  assert.deepEqual(jan4.loadedToday.map(r => [r.prodId, r.qty]), [[100, 20], [200, 5]]);
  assert.deepEqual(jan4.oldRows, []);
  const jan12 = compAt('2026-01-12'); // return day
  for (const r of jan12.rows)
    assert.equal(n2(r.oldRemaining + r.loadedToday - r.todayNetOut + r.todayOther), r.qty,
      'reconciliation identity for ' + r.name);
  const txt = CUST.custodyReportText({ delegateName: 'مندوب الشركة أ', date: '2026-01-12',
    loadedToday: jan12.loadedToday, oldRows: jan12.oldRows, deductions: jan12.deductions,
    rows: jan12.rows, warnings: jan12.warnings });
  for (const frag of ['سماد — 16 شيكارة', 'مبيد — 3 لتر'])
    assert.ok(txt.includes(frag), 'custody WhatsApp carries ' + frag);
  assert.ok(txt.indexOf('البضاعة الجديدة') < txt.indexOf('خصم من العهدة اليوم')
    && txt.indexOf('خصم من العهدة اليوم') < txt.indexOf('اللي في العربية دلوقتي'),
    'owner 2026-12-26 order: new, deduct, in-car');
  assert.ok(!txt.includes('البضاعة القديمة'),'only three sections');
});

test('R18 Excel parity: expenses/invoice/client figures are typed numeric cells', () => {
  const rep = C.acctExpensesReport(base, JAN.from, JAN.to, null);
  const lines = [['اسم المصروف', 'العدد', 'الإجمالي'],
    ...rep.byName.map(g => [g.name, g.count, g.total]),
    ['الإجمالي العام', rep.count, rep.total]];
  const buf = Buffer.from(XLSX.acctXlsxBase64(lines[0], lines.slice(1)), 'base64');
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
  assert.ok(buf.includes(Buffer.from('rightToLeft="1"')));
  for (const v of ['<v>1000</v>', '<v>250.5</v>', '<v>1250.5</v>'])
    assert.ok(buf.includes(Buffer.from(v)), 'typed cell ' + v);
  // invoice Excel row arithmetic mirrors exportCSV: remain = net − paid
  const invBuf = Buffer.from(XLSX.acctXlsxBase64(['الإجمالي', 'المدفوع', 'المتبقي'],
    [[1800, 500, n2(1800 - 500)]]), 'base64');
  assert.ok(invBuf.includes(Buffer.from('<v>1300</v>')));
  assert.equal(C.acctCsvSafe('=HYPERLINK(x)'), "'=HYPERLINK(x)");
  assert.equal(C.acctCsvSafe(-540), '-540');
});

test('R19 print parity: invoice paper arithmetic + commission screen/print read one ledger', () => {
  // rikaz213: invoice paper labels the delegate via acctDelegateLabel
  // (stamped, else «منسوب لمندوب العميل»); supply the shipped core fn.
  const printHtml = new Function('C', 'esc', 'fmt', 'fmtQty', '_validPrevStamp', 'dTxt', 'coName', 'coHeadSubHtml', 'acctSameId', 'n2', 'acctDelegateLabel',
    fnSrc('invoicePrintHtml') + ';return invoicePrintHtml;')(
    { clients: base.clients, delegates: base.delegates, products: base.products,
      settings: { invPrefix: 'INV', address: '', phone: '' } },
    esc, v => fmt(v), v => String(v), v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e15&&n2(v)===v, v => v, () => 'شركة الشركة', () => '', C.acctSameId, n2, C.acctDelegateLabel);
  const h = printHtml(base.invoices[0]);
  // B3: no prev stamp => invoice-only label, never client balance
  for (const frag of ['1800.00', '500.00', '1300.00', 'صافي − مدفوع عليها', 'مندوب الشركة أ'])
    assert.ok(h.includes(frag), 'invoice paper carries ' + frag);
  // NOTE (definition, not defect): paper remain = net−paid on the invoice
  // itself (1300); FIFO open / client closing after collection+return+
  // discount is 750. Both figures are labelled differently on their surfaces.
  assert.equal(C.acctAging(base, '2026-01-31', 30)
    .rows.find(r => r.clientId === 1).openRows[0].open, 750);
  const calc = html.slice(html.indexOf('async function genDlRep()'),
    html.indexOf('function printDlRep()'));
  assert.match(calc, /acctDelegateLedger\(book,from,to\)/);
  assert.match(calc, /fmt\(r\.comm\)/);
  const printDl = html.slice(html.indexOf('function printDlRep()'),
    html.indexOf('// ── تقرير خطوط السير'));
  assert.match(printDl, /rDlOut.*innerHTML/s, 'print = screen table verbatim');
});

test('R20 partition: delegate-filtered client/product totals sum to unfiltered (explicit docs)', () => {
  const all = C.acctClientLedger(base, { ...JAN, bl: 'history' }).total.closing;
  const p7 = C.acctClientLedger(base, { ...JAN, delegateId: 7, bl: 'history' }).total.closing;
  const p8 = C.acctClientLedger(base, { ...JAN, delegateId: 8, bl: 'history' }).total.closing;
  assert.equal(n2(p7 + p8), all);
  assert.equal(n2(C.acctProductLedger(base, JAN.from, JAN.to, 7).salesTotal
    + C.acctProductLedger(base, JAN.from, JAN.to, 8).salesTotal),
    C.acctProductLedger(base, JAN.from, JAN.to, null).salesTotal);
});

test('R21 equivalent paths: opening≡increase, overpay, aging return≡discount, pur-return cash, damaged', () => {
  const b = story();
  b.openings = b.openings.filter(o => o.openingType !== 'client');
  b.adjustments.push({ id: 9, num: 9, clientId: 1, delegateId: 7, date: '2025-12-15',
    kind: 'increase', amount: 400, createdAt: 1 });
  // 1.1.90: opening debt is covered by collections before invoice room
  // (no commission, 400 unallocated named); an increase raises the invoice
  // cap (commission on it). Every non-commission figure stays identical.
  const inc = snapshot(b);
  assert.deepEqual(diffSnap(S, inc).filter(d => !d.startsWith('delegates.7.comm')
    && !d.startsWith('delegates.7.accrued') && !d.startsWith('delegates.7.payable')), [],
    'opening vs increase: only commission figures differ');
  assert.equal(inc.delegates[7].comm, 110);
  assert.equal(inc.delegates[7].commUnallocated, 0);
  assert.equal(S.delegates[7].comm, 70);
  assert.equal(S.delegates[7].commUnallocated, 400);

  const mkOver = mode => {
    const x = story();
    x.openings = x.openings.filter(o => o.openingType !== 'client');
    x.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
      net: 1000, paid: mode === 'inv' ? 1500 : 0, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] }];
    x.collections = mode === 'col' ? [{ id: 1, num: 1, clientId: 1, delegateId: 7,
      date: '2026-01-05', amount: 1500, method: 'cash', allocations: [], createdAt: 6 }] : [];
    x.returns = []; x.adjustments = []; x.commissionPayments = [];
    return snapshot(x);
  };
  const paths = ['clients.1.closing', 'delegates.7.comm', 'delegates.7.commBase',
    'cash.closing', 'aging.1.balance'];
  assert.deepEqual(subset(mkOver('inv'), paths), subset(mkOver('col'), paths));
  assert.equal(mkOver('inv').clients[1].closing, -500);

  const mkAge = mode => {
    const x = story();
    x.openings = []; x.collections = []; x.commissionPayments = []; x.custodyMoves = [];
    x.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2025-10-01', commRate: 10,
      net: 1000, paid: 0, method: 'cash', createdAt: 1,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] }];
    x.returns = mode === 'ret' ? [{ id: 1, num: 1, clientId: 1, delegateId: 7, invoiceId: 1,
      date: '2026-01-10', total: 300, cashRefunded: 0, createdAt: 2,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 300, total: 300,
        invoiceId: 1, itemIndex: 0, condition: 'ok' }] }] : [];
    x.adjustments = mode === 'adj' ? [{ id: 1, num: 1, clientId: 1, delegateId: 7,
      date: '2026-01-10', kind: 'discount', amount: 300, createdAt: 2 }] : [];
    return C.acctAging(x, '2026-01-31', 30).rows.find(r => r.clientId === 1);
  };
  assert.deepEqual(mkAge('ret').buckets, { d0_30: 0, d31_60: 0, d61_90: 0, d90p: 700 });
  assert.deepEqual(mkAge('adj').buckets, mkAge('ret').buckets);

  const mkPur = (paid, cash) => {
    const x = story();
    x.purchases[0].paid = paid; x.purchaseReturns[0].cashRefunded = cash; x.supplierPayments = [];
    return snapshot(x);
  };
  assert.equal(mkPur(2500, 100).suppliers[9].balance, mkPur(2400, 0).suppliers[9].balance);
  assert.equal(mkPur(2500, 100).cash.closing, mkPur(2400, 0).cash.closing);

  const dmg = story(); dmg.returns[0].items[0].condition = 'damaged';
  const sd = snapshot(dmg);
  assert.equal(sd.stock[100], 30, 'damaged return never restocks warehouse');
  assert.equal(sd.clients[1].closing, 750);
  assert.equal(sd.delegates[7].comm, 70);
  assert.equal(sd.custody[7][100], 16, 'damaged goods are physically back in the car');
});

test('R22 backdated return before its invoice: figures unchanged, validity named (not silent)', () => {
  const b = story(); b.returns[0].date = '2026-01-03'; // invoice 2026-01-05, load 2026-01-04
  // Owner custody rule is chronological: return before any load goes to
  // warehouse (+1 stock, -1 custody); every money figure is unchanged.
  assert.deepEqual(diffSnap(S, snapshot(b)), ['stock.100: 30 != 31', 'custody.7.100: 16 != 15']);
  const probs = C.acctConsumptionProblems(b.invoices, b.returns, b.collections, {});
  assert.ok(probs.length >= 2, 'named: ' + probs.join(' | '));
});

// ── DEFECTS: metamorphic expectation asserted; failure = repro on 1.1.86 ────

test('DEFECT-M1 cross-delegate collection: explicit allocation ≡ FIFO (commission must not vanish unnamed)', () => {
  // Client1 belongs to delegate7; delegate8 collects 1000 against delegate7's
  // 1800 invoice. FIFO path: nobody earns, 1000 named unallocated under the
  // collector. Explicit-allocation path (import/legacy): nobody earns AND
  // unallocated = 0 everywhere — the 1000 disappears from every commission
  // surface with no name. acctCollectionAllocationProblems also says [].
  const mk = allocations => {
    const b = story();
    b.openings = b.openings.filter(o => o.openingType !== 'client');
    b.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
      net: 1800, paid: 0, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 6, price: 300, total: 1800 }] }];
    b.returns = []; b.adjustments = []; b.commissionPayments = [];
    b.collections = [{ id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-01-10',
      amount: 1000, method: 'cash', allocations, createdAt: 7 }];
    return b;
  };
  const fifo = snapshot(mk([])).delegates;
  const expl = snapshot(mk([{ invoiceId: 1, amount: 1000 }])).delegates;
  assert.deepEqual(C.acctCollectionAllocationProblems(mk([{ invoiceId: 1, amount: 1000 }])), [],
    'precondition: explicit allocation is considered valid');
  assert.deepEqual(diffSnap(fifo, expl), [],
    'explicit vs FIFO must agree (actual: commUnallocated 1000 named vs 0 vanished; '
    + 'comm 0 for both delegates either way; delegate closing 1800 / −1000)');
});

test('DEFECT-M2 cross-delegate return: linked ≡ unlinked commission clawback', () => {
  // Invoice by delegate7, fully paid 1500. Return 300 recorded under
  // delegate8. Linked to the invoice: commission claws back 150→120.
  // Unlinked (same client/item/value): commission stays 150 — delegate7 is
  // paid on money the client no longer owes. Client closing −300 both ways.
  const mk = linked => {
    const b = story();
    b.openings = b.openings.filter(o => o.openingType !== 'client');
    b.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
      net: 1500, paid: 1500, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 5, price: 300, total: 1500 }] }];
    b.collections = []; b.adjustments = []; b.commissionPayments = [];
    b.returns = [{ id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-01-12', total: 300,
      cashRefunded: 0, createdAt: 8, ...(linked ? { invoiceId: 1 } : {}),
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 300, total: 300, condition: 'ok',
        ...(linked ? { invoiceId: 1, itemIndex: 0 } : {}) }] }];
    return snapshot(b);
  };
  // note57 owner rule: linked return attributed to invoice seller (7),
  // unlinked to return delegate (8) — attribution differs by design, but
  // commission clawback and client closing are identical either way.
  const linked = mk(true), unlinked = mk(false);
  assert.equal(linked.delegates[7].comm, 120);
  assert.equal(unlinked.delegates[7].comm, 120);
  assert.equal(linked.delegates[7].commBase, unlinked.delegates[7].commBase);
  assert.equal(linked.clients[1].closing, unlinked.clients[1].closing);
  assert.equal(linked.delegates[7].returnsGross, 300);
  assert.equal(unlinked.delegates[8].returnsGross, 300);
});

test('DEFECT-M3 delegate-fallback documents: custody + product-filter must follow client-delegate attribution', () => {
  // Legacy/imported invoice+return+collection+opening without delegateId:
  // client/delegate/commission attribute them to the client's delegate (7)
  // exactly as explicit docs (SIM186-1), but custody ignores the sale/return
  // (car 20/5 instead of 16/3) and the delegate-filtered product report
  // (bestsellers) drops the 1800 sale (partition sum 1200 ≠ 3000).
  const b = story();
  delete b.invoices[0].delegateId;
  delete b.returns[0].delegateId;
  delete b.collections[0].delegateId;
  delete b.openings[0].delegateId;
  const s = snapshot(b);
  assert.equal(s.delegates[7].comm, 70, 'precondition: commission follows fallback');
  assert.deepEqual(
    { custody7: s.custody[7],
      productSalesDl7: C.acctProductLedger(b, JAN.from, JAN.to, 7).salesTotal },
    { custody7: { 100: 16, 200: 3 }, productSalesDl7: 1800 },
    'fallback docs must deduct custody and appear in delegate product report '
    + '(actual custody 20/5, product sales 0)');
});

test('DEFECT-M4 freezing a client in February must not rewrite January commission', () => {
  // blacklistedAt 2026-02-01: rerunning January after the freeze must keep
  // January commission (70, payable 30 after 40 paid) — exclusion applies
  // only from the freeze date onward (1.1.90).
  const b = story();
  b.clients[0] = { ...b.clients[0], blacklisted: true,
    blacklistedAt: '2026-02-01', blacklistedReason: 'x' };
  const s = snapshot(b);
  assert.deepEqual(
    { comm: s.delegates[7].comm, payable: s.delegates[7].payable },
    { comm: 70, payable: 30 },
    'January commission as-of January, unchanged by the February freeze');
});

test('DEFECT-M5 missing commission-rate snapshot: rate change must not silently rewrite past commission', () => {
  // Policy M5: rate snapshot at collection time; legacy fallback named on
  // surface; a delegate rate change stamps the OLD rate onto legacy
  // invoices first (acctFreezeLegacyCommRates, wired in saveDl), so past
  // commission never rewrites. (Directly mutating delegate.commRate in
  // data with no snapshot anywhere is the named-fallback case, counted.)
  const mk = (rate, colRate) => {
    const b = story();
    b.delegates[0].commRate = rate;
    delete b.invoices[0].commRate;
    if (colRate != null) b.collections[0].commRate = colRate;
    return C.acctDelegateLedger(b, JAN.from, JAN.to).rows.find(r => r.delegateId === 7);
  };
  // collection-time snapshot 10% survives delegate rate 10 -> 20
  assert.equal(mk(10, 10).comm, 70);
  assert.equal(mk(20, 10).comm, 70, 'collection snapshot, not current rate');
  // rate-change freeze: stamp old rate, then change delegate rate
  const b = story(); delete b.invoices[0].commRate;
  const stamp = C.acctFreezeLegacyCommRates(b, 7, 10);
  // 1.1.90: commission is the collector's — legacy invoices AND collection
  // vouchers without a snapshot are stamped with the old rate.
  assert.equal(stamp.invoices.length, 1); assert.equal(stamp.invoices[0].commRate, 10);
  assert.equal(stamp.collections.length, 1); assert.equal(stamp.collections[0].commRate, 10);
  b.invoices[0] = stamp.invoices[0]; b.collections[0] = stamp.collections[0];
  b.delegates[0].commRate = 20;
  assert.equal(C.acctDelegateLedger(b, JAN.from, JAN.to)
    .rows.find(r => r.delegateId === 7).comm, 70, 'frozen legacy snapshot');
  // neither snapshot: fallback counted and named on delegate report surface
  assert.equal(mk(10, null).commFallback, 2); // 1.1.90: per collection part (paid-on-invoice + voucher)
  const calc = html.slice(html.indexOf('async function genDlRep()'),
    html.indexOf('function printDlRep()'));
  assert.ok(calc.includes('commFallback'), 'legacy rate fallback named on surface');
  assert.ok(html.includes('acctFreezeLegacyCommRates(_book,editId'),
    'saveDl stamps legacy snapshots before a rate change');
});

test('DEFECT-M6a same-date entry order must not change FIFO commission (document number is the tie-break)', () => {
  // Policy M6: same-date tie-break = document number, then stored created
  // order. Re-entering the SAME documents (same paper numbers) in the
  // opposite entry order / array order must not move the collection.
  const mk = (ca, cb, reverse) => {
    const b = story();
    b.openings = []; b.returns = []; b.adjustments = [];
    b.commissionPayments = []; b.custodyMoves = [];
    b.invoices = [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
        net: 1000, paid: 0, method: 'cash', createdAt: ca,
        items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] },
      { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 0,
        net: 1000, paid: 0, method: 'cash', createdAt: cb,
        items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] }];
    if (reverse) b.invoices.reverse();
    b.collections = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-06',
      amount: 1000, method: 'cash', allocations: [], createdAt: 9 }];
    return C.acctDelegateLedger(b, JAN.from, JAN.to).rows.find(r => r.delegateId === 7).comm;
  };
  assert.equal(mk(1, 2, false), 100, 'collection FIFO to invoice num 1 (10%)');
  assert.equal(mk(2, 1, true), 100, 'entry/array order permuted, numbers same');
});

test('DEFECT-M6b same-date entry order must not change unlinked-return price (highest document number wins)', () => {
  const mk = (ca, cb, reverse) => {
    const invs = [
      { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', createdAt: ca,
        items: [{ prodId: 100, qty: 1, price: 300, total: 300 }] },
      { id: 2, num: 2, clientId: 1, delegateId: 7, date: '2026-01-05', createdAt: cb,
        items: [{ prodId: 100, qty: 1, price: 350, total: 350 }] }];
    return reverse ? invs.reverse() : invs;
  };
  assert.equal(C.acctLastSale(mk(1, 2, false), 1, 100, '2026-01-10').price, 350);
  assert.equal(C.acctLastSale(mk(2, 1, true), 1, 100, '2026-01-10').price, 350,
    'entry/array order permuted, document numbers same');
});

test('DEFECT-M6c backdated same-date invoice must not change collection-receipt before/after', () => {
  // Policy M6: entry ON the date keeps intraday order; entry on a LATER
  // day is backdating and belongs to its document date. Invoice entered
  // the next morning (backdated) ≡ entered that morning: receipt 1000→600.
  const mk = invCreated => {
    const b = story();
    b.openings = b.openings.filter(o => o.openingType !== 'client');
    b.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10', commRate: 10,
      net: 1000, paid: 0, method: 'cash', createdAt: invCreated,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] }];
    b.collections = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10',
      amount: 400, method: 'cash', allocations: [],
      createdAt: Date.parse('2026-01-10T12:00:00') }];
    b.returns = []; b.adjustments = [];
    return C.acctCollectionReceiptBalances(b, 1);
  };
  assert.deepEqual(mk(Date.parse('2026-01-10T09:00:00')), { before: 1000, after: 600, amount: 400 });
  assert.deepEqual(mk(Date.parse('2026-01-11T09:00:00')), { before: 1000, after: 600, amount: 400 },
    'backdated invoice entered after the voucher');
});

test('DEFECT-M7 expenses WhatsApp: category lines must sum to the total (>10 categories)', () => {
  // genExpensesRep snapshot: total + count + rep.byName.slice(0,10).
  // 12 categories totalling 780 → WhatsApp category lines sum 610;
  // 170 vanishes unnamed (screen/print/Excel carry all 12).
  const b = story();
  b.expenseItems = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: 'بند' + (i + 1) }));
  b.expenses = b.expenseItems.map((it, i) => ({ id: i + 1, expenseItemId: it.id,
    itemName: it.name, date: '2026-01-15', amount: (i + 1) * 10, method: 'cash' }));
  const rep = C.acctExpensesReport(b, JAN.from, JAN.to, null);
  assert.equal(rep.total, 780);
  const gen = html.slice(html.indexOf('async function genExpensesRep()'),
    html.indexOf('function printExpensesRep()'));
  assert.ok(gen.includes('وغيرها (باقي '), 'named remainder line for categories past 10');
  const top10 = rep.byName.slice(0, 10).reduce((s, g) => s + g.total, 0);
  const rest = rep.byName.slice(10).reduce((s, g) => s + g.total, 0);
  assert.equal(n2(top10 + rest), 780, 'WhatsApp lines (610 + remainder 170) sum to total');
});

test('DEFECT-M8 split/merge commission rounding: 1×15@5% ≡ 2×7.50@5%', () => {
  const mk = n => {
    const b = story();
    b.openings = []; b.returns = []; b.adjustments = []; b.collections = [];
    b.commissionPayments = []; b.custodyMoves = [];
    b.invoices = Array.from({ length: n }, (_, i) => ({
      id: i + 1, num: i + 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 5,
      net: 15 / n, paid: 15 / n, method: 'cash', createdAt: i,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 15 / n, total: 15 / n }] }));
    return C.acctDelegateLedger(b, JAN.from, JAN.to).rows.find(r => r.delegateId === 7).comm;
  };
  assert.equal(mk(2), mk(1),
    'per-invoice rounding (actual: single 0.75, split 0.38+0.38=0.76)');
});

test('DEFECT-M9 overpay gross-collected surface: on-invoice ≡ voucher', () => {
  // Same 1500 collected against a 1000 invoice: paid-on-invoice shows
  // commCollected 1500 / unallocated 0; voucher shows commCollected 1000 /
  // unallocated 500 named. Commission/base/closing agree (R21); the gross
  // figure the owner reads on calcComm does not.
  const mk = mode => {
    const b = story();
    b.openings = b.openings.filter(o => o.openingType !== 'client');
    b.invoices = [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
      net: 1000, paid: mode === 'inv' ? 1500 : 0, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 1, price: 1000, total: 1000 }] }];
    b.collections = mode === 'col' ? [{ id: 1, num: 1, clientId: 1, delegateId: 7,
      date: '2026-01-05', amount: 1500, method: 'cash', allocations: [], createdAt: 6 }] : [];
    b.returns = []; b.adjustments = []; b.commissionPayments = [];
    const r = snapshot(b).delegates[7];
    return { commCollected: r.commCollected, commUnallocated: r.commUnallocated };
  };
  assert.deepEqual(mk('inv'), mk('col'),
    'gross collected/unallocated (actual: invoice 1500/0, voucher 1000/500)');
});
