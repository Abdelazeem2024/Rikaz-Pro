// Adversarial review (1.1.81 candidate, tree still 1.1.78): attacks by a
// reviewer who did not implement Bands A/B/C. Each test names the break it
// guards; breaks found here were fixed in index.html in the same pass.
// Real retNet/adjNet are extracted from index.html (not harness copies —
// the Band A harness copy had the reversal sign backwards).
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import { assertChannelState } from '../channel-state.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
const require = createRequire(import.meta.url);
const lic = require(path.join(root, 'license.cjs'));
const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
const isoDate = v => { if (!v) return null; const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3])
    ? s.slice(0, 10) : null; };
const grabFn = name => { const st = html.indexOf('function ' + name + '(');
  let i = html.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < html.length; i++) { const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return html.slice(st, i + 1); }
  throw new Error(name); };
const helpers = new Function('n2', grabFn('retNet') + grabFn('adjNet') + ';return{retNet,adjNet};')(n2);
const core = (start, end, returns, args = [], vals = []) =>
  new Function(...args, html.split(start)[1].split(end)[0] + ';return{' + returns + '};')(...vals);
const C = core('/*B25-CORE-START*/', '/*B25-CORE-END*/',
  'acctClientLedger,acctDelegateLedger,acctCashLedger,acctInventory,acctExpensesReport,'
  + 'acctConsumptionProblems,acctRefundable,acctLastSale,acctAging,acctBookProblems,'
  + 'acctReversalDoc,acctCsvSafe,acctValidateDoc,acctSameId',
  ['n2', 'isoDate', 'retNet', 'adjNet'], [n2, isoDate, helpers.retNet, helpers.adjNet]);
const B1 = core('/*B1-CORE-START*/', '/*B1-CORE-END*/',
  'b1ValidateBackup,b1SanitizeSettings,b1EncryptBackup,b1DecryptBackup,b1EncEnvelopeValidate');
const WA = core('/*WA-CORE-START*/', '/*WA-CORE-END*/', 'waNormalizePhone,waBuildUrl');
const PR = core('/*PRINT-CORE-START*/', '/*PRINT-CORE-END*/',
  'prDefaults,prSanitizeCfg,prSanitizeAll,prPageCss,prContentWidthMm,prMarginMm');
const clone = v => JSON.parse(JSON.stringify(v));
const line = (prodId, qty, price, x = {}) => ({ prodId, prodName: 'P' + prodId, qty, price, total: n2(qty * price), ...x });
const empty = () => ({ clients: [{ id: 1, name: 'A', delegateId: 10 }],
  delegates: [{ id: 10, name: 'D', commRate: 10 }], products: [{ id: 100, name: 'P' }],
  suppliers: [{ id: 20, name: 'S' }], financiers: [], invoices: [], returns: [],
  adjustments: [], collections: [], expenseItems: [{ id: 5, name: 'وقود' }], expenses: [],
  purchases: [], purchaseReturns: [], supplierPayments: [], commissionPayments: [],
  openings: [], finTransactions: [], finSettlements: [], settings: {} });
const JAN = { from: '2026-01-01', to: '2026-01-31', bl: 'history' };

test('BREAK: reversal documents cancel on every surface (other-income cash, adjustment, inventory opening)', () => {
  // Standalone other income + its reversal: cash must return to zero.
  let b = empty();
  b.adjustments = [{ id: 1, date: '2026-01-05', amount: 250, kind: 'increase',
    category: 'otherIncome', method: 'bank', reason: 'دخل' }];
  b.adjustments.push(C.acctReversalDoc('adjustment', b.adjustments[0], '2026-01-20', 2));
  assert.equal(C.acctCashLedger(b, '2026-01-01', '2026-01-31').closing, 0,
    'other-income reversal removes the cash (was +250)');
  // Client increase adjustment + reversal: ledger closing zero (was 200).
  b = empty();
  b.adjustments = [{ id: 1, clientId: 1, date: '2026-01-05', amount: 100, kind: 'increase', category: 'otherIncome' }];
  b.adjustments.push(C.acctReversalDoc('adjustment', b.adjustments[0], '2026-01-20', 2));
  const row = C.acctClientLedger(b, JAN).rows[0];
  assert.equal(row.adjNet, 0); assert.equal(row.closing, 0);
  const drow = C.acctDelegateLedger(b, '2026-01-01', '2026-01-31').rows.find(r => r.delegateId === 10);
  assert.equal(drow.adjNet, 0, 'delegate surface agrees');
  // Inventory opening + reversal: quantity zero (was doubled to 100).
  b = empty();
  b.openings = [{ id: 1, openingType: 'inventory', prodId: 100, qty: 50, amount: 0, date: '2026-01-05' }];
  b.openings.push(C.acctReversalDoc('opening', b.openings[0], '2026-01-20', 2));
  assert.equal([...C.acctInventory(b, null).byProduct.values()][0].qty, 0);
  // retNet of a reversal-shaped return is the exact negative of the original.
  assert.equal(helpers.retNet({ total: -600, cashRefunded: -200 }), -400);
  assert.equal(helpers.retNet({ total: 600, cashRefunded: 200 }), 400);
  // Expense + reversal already cancelled; keep it pinned.
  b = empty();
  b.expenses = [{ id: 1, expenseItemId: 5, itemName: 'وقود', amount: 100, date: '2026-01-05', method: 'cash' }];
  b.expenses.push(C.acctReversalDoc('expense', b.expenses[0], '2026-01-20', 2));
  assert.equal(C.acctExpensesReport(b, '2026-01-01', '2026-01-31').total, 0);
  assert.equal(C.acctCashLedger(b, '2026-01-01', '2026-01-31').closing, 0);
});

test('BREAK: duplicate normalized ids are named, never silently merged', () => {
  const b = empty();
  b.clients.push({ id: '1', name: 'dup' });
  b.products.push({ id: '100', name: 'dupP' });
  const probs = C.acctBookProblems(b);
  assert.ok(probs.some(m => m.includes('معرّف مكرر (1) في clients')), probs.join('|'));
  assert.ok(probs.some(m => m.includes('معرّف مكرر (100) في products')));
  // Import already hard-fails the same shape.
  const data = { app: 'Rikaz Pro', version: 12, settings: {}, clients: [{ id: 1, name: 'A' }, { id: '1', name: 'B' }] };
  assert.ok(B1.b1ValidateBackup(data, {}).errors.some(e => e.includes('معرّف مكرر')));
});

test('accounting attacks that held: 600 cash, mixed/backdated returns caps, frozen/orphan/string ids', () => {
  const b = empty();
  b.invoices = [{ id: 1, num: 1, clientId: '1', delegateId: 10, date: '2026-01-10',
    net: 1500, paid: 1500, payMethod: 'cash', items: [line(100, 5, 300)] }];
  b.returns = [{ id: 1, num: 1, clientId: 1, delegateId: 10, date: '2026-01-11', total: 600,
    cashRefunded: 600, payMethod: 'cash',
    items: [line(100, 2, 300, { invoiceId: 1, itemIndex: 0, condition: 'ok' })] }];
  const row = C.acctClientLedger(b, JAN).rows[0];
  assert.equal(row.netSales, 900); assert.equal(row.closing, 0);
  assert.equal(row.returnsGross, row.retDeducted + row.cashRefund, 'returns triple foots');
  assert.equal(C.acctCashLedger(b, '2026-01-01', '2026-01-31').closing, 900);
  assert.deepEqual(C.acctConsumptionProblems(b.invoices, b.returns, [], { today: '2026-02-01' }), []);
  assert.equal(C.acctRefundable(b.invoices, b.returns, [], '1', '2026-01-31'), 900);
  // Over-quantity second return, backdated return, price above sale: all named.
  const over = { id: 2, num: 2, clientId: 1, date: '2026-01-12', total: 1200, cashRefunded: 0,
    items: [line(100, 4, 300, { invoiceId: 1, itemIndex: 0, condition: 'ok' })] };
  assert.ok(C.acctConsumptionProblems(b.invoices, [...b.returns, over], [], {}).length >= 1);
  const back = { id: 3, num: 3, clientId: 1, date: '2026-01-01', total: 300, cashRefunded: 0,
    items: [line(100, 1, 300, { invoiceId: 1, itemIndex: 0, condition: 'ok' })] };
  assert.ok(C.acctConsumptionProblems(b.invoices, [back], [], {})
    .some(m => m.includes('بعد المرتجع')));
  // Mixed linked+unlinked within caps passes; cash beyond paid is named.
  const mix = { id: 4, num: 4, clientId: 1, date: '2026-01-12', total: 600, cashRefunded: 600,
    items: [line(100, 1, 300, { invoiceId: 1, itemIndex: 0, condition: 'ok' }),
            line(100, 1, 300, { condition: 'ok' })] };
  assert.deepEqual(C.acctConsumptionProblems(b.invoices, [mix], [], {}), []);
  const greedy = clone(mix); greedy.cashRefunded = 1600; greedy.total = 1600;
  assert.ok(C.acctConsumptionProblems(b.invoices, [greedy], [], {}).length >= 1);
  // Last sale ignores future invoices and matches string ids.
  assert.equal(C.acctLastSale(b.invoices, '1', '100', '2026-01-15').price, 300);
  // Aging: collection pays the oldest opening first; frozen excluded from overdue.
  const a = empty();
  a.clients.push({ id: 2, name: 'F', blacklisted: true });
  a.openings = [{ id: 1, openingType: 'client', clientId: 1, date: '2025-01-01', amount: 1000 }];
  a.invoices = [{ id: 1, num: 1, clientId: 1, date: '2026-01-01', net: 500, paid: 0, items: [line(100, 1, 500)] },
    { id: 2, num: 2, clientId: 2, date: '2025-01-01', net: 700, paid: 0, items: [line(100, 1, 700)] }];
  a.collections = [{ id: 1, num: 1, clientId: 1, date: '2026-01-10', amount: 1000, method: 'cash' }];
  const aging = C.acctAging(a, '2026-02-01', 30);
  const r1 = aging.rows.find(r => r.clientId === 1);
  assert.equal(r1.balance, 500); assert.equal(r1.buckets.d31_60, 500); assert.equal(r1.overdue, true);
  assert.equal(aging.rows.find(r => r.clientId === 2).overdue, false, 'frozen never overdue');
  assert.equal(aging.frozenDebit, 700);
});

test('profits only on password page: not reports/assistant/print/WhatsApp', () => {
  for (const dead of ['acctPnl', 'genProfitRep', 'showProfitRep',
      'printProfitRep', 'rpanel-profitrep'])
    assert.ok(!html.includes(dead), 'unreachable: ' + dead);
  assert.ok(html.includes('id="page-profits"') && html.includes('id="sb-profits"'));
  assert.ok(html.includes('id="profCostBox"'), 'optional cost field');
  assert.ok(/costPrice\s*:/.test(html), 'costPrice written on item');
  const asst = core('/*B8-CORE-START*/', '/*B8-CORE-END*/', 'asstAnswer');
  assert.match(asst.asstAnswer('الربح كام؟', {}), /غير مصرح لي أن أتكلم فيها/);
  assert.doesNotMatch(asst.asstAnswer('الربح كام؟', {}), /\d/);
  assert.match(asst.asstAnswer('المصروفات فين؟', {}), /صفحة مستقلة/);
  assert.match(asst.asstAnswer('السلام عليكم', {}), /وعليكم السلام/);
  const waSrc = html.split('/*WA-CORE-START*/')[1].split('/*WA-CORE-END*/')[0];
  assert.ok(!/ربح|profit/i.test(waSrc.split('\n').filter(l=>!/financier|ممول/i.test(l)).join('\n')));
  assert.ok(html.includes('id="page-expenses"') && html.includes('id="sb-expenses"'));
});

test('expenses standalone report + export/import round-trip (custom category, string ids)', () => {
  const b = empty();
  b.expenseItems = [{ id: 77, name: 'وقود مميز' }];
  b.expenses = [{ id: 'e1', expenseItemId: '77', itemName: 'وقود مميز', amount: 123.45,
      date: '2026-01-09', method: 'cash', note: 'مميز' },
    { id: 'e2', expenseItemId: 999, itemName: 'يتيم', amount: 50, date: '2026-01-09', method: 'bank' }];
  const rep = C.acctExpensesReport(b, '2026-01-01', '2026-01-31');
  assert.equal(rep.total, 173.45);
  assert.equal(rep.byName.find(g => g.itemId === 77).name, 'وقود مميز');
  assert.equal(rep.byName.find(g => g.itemId === 999).total, 50, 'orphan category named, not dropped');
  const filtered = C.acctExpensesReport(b, '2026-01-01', '2026-01-31', '77');
  assert.equal(filtered.total, 123.45, 'report filter matches print/CSV filter');
  // Negative expense is refused by the document validator and by import.
  assert.ok(C.acctValidateDoc('expense', { date: '2026-01-05', amount: -5, itemName: 'x' },
    { today: '2026-02-01' }).length >= 1);
});

test('encrypted export: tamper/plant/wrong-password all refuse with zero trust', async () => {
  const HASH = 'pbkdf2-sha256$120000$' + Buffer.alloc(16, 7).toString('base64')
    + '$' + Buffer.alloc(32, 7).toString('base64');
  const data = { app: 'Rikaz Pro', version: 12, completeSecrets: true,
    settings: { company: 'سرية', adminPassHash: HASH, backupKey: 'a'.repeat(64) },
    clients: [], expenses: [{ id: 1, itemName: 'وقود', amount: 10, date: '2026-01-01' }],
    expenseItems: [{ id: 5, name: 'وقود' }] };
  const env = await B1.b1EncryptBackup(clone(data), 'كلمة سر صحيحة ٨');
  assert.ok(!JSON.stringify(env).includes(HASH), 'no plaintext secret in envelope');
  await assert.rejects(() => B1.b1DecryptBackup(clone(env), 'كلمة سر غلط تمامًا'),
    /غير صحيحة أو الملف تالف/);
  for (const mutate of [
    e => { e.ciphertext = (e.ciphertext[0] === 'A' ? 'B' : 'A') + e.ciphertext.slice(1); },
    e => { e.enc.iter = 100000; },
    e => { e.version = 11; },
    e => { e.enc.salt = Buffer.alloc(16, 9).toString('base64'); },
    e => { e.enc.iv = Buffer.alloc(12, 9).toString('base64'); },
  ]) {
    const t = clone(env); mutate(t);
    await assert.rejects(() => B1.b1DecryptBackup(t, 'كلمة سر صحيحة ٨'),
      /غير صحيحة أو الملف تالف|غير صالح|خارج الحد/, 'tamper refused');
  }
  // Iter DoS bound is checked before deriving.
  const dos = clone(env); dos.enc.iter = 99999999;
  assert.ok(B1.b1EncEnvelopeValidate(dos).length >= 1);
  // Plain file planting secrets: ignored, device secrets survive.
  const device = { adminPassHash: HASH, backupKey: 'b'.repeat(64) };
  const planted = { adminPassHash: 'pbkdf2-sha256$120000$' + Buffer.alloc(16, 3).toString('base64')
      + '$' + Buffer.alloc(32, 3).toString('base64'), backupKey: 'c'.repeat(64), company: 'x' };
  const out = B1.b1SanitizeSettings(planted, device, true, { applySecrets: false }).settings;
  assert.equal(out.adminPassHash, HASH, 'planted hash not applied');
  assert.equal(out.backupKey, 'b'.repeat(64), 'planted key not applied');
  // Future format version is a named refusal, not a silent partial import.
  assert.ok(B1.b1ValidateBackup({ app: 'Rikaz Pro', version: 14, settings: {} }, {})
    .errors.some(e => e.includes('غير مدعوم')));
});

test('BREAK: operation gate — second external entry cannot nest into a suspended holder', async () => {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const i = script.indexOf('let _opHolder');
  const j = script.indexOf('function gateWrap');
  const gateSrc = script.slice(i, script.indexOf('\n}', j) + 2);
  const gate = new Function('showToast',
    gateSrc + ';return {opBegin,opEnd,withOp,_externalEntry,holder:()=>_opHolder};')(() => {});
  let release;
  const first = gate.withOp('save', async () => { await new Promise(r => { release = r; }); return 'first'; });
  const p1 = gate._externalEntry(() => first());
  // While first is suspended at its await, a second UI entry must refuse,
  // not nest into the ambient context and run concurrently.
  let secondRan = false;
  const second = gate.withOp('save', async () => { secondRan = true; return 'second'; });
  const r2 = gate._externalEntry(() => second());
  assert.equal(await r2, undefined, 'second external op refused');
  assert.equal(secondRan, false);
  // Inner continuation nesting still works (licActivate -> licPersist shape).
  const inner = gate.withOp('save', async () => 'inner');
  assert.equal(await inner(), 'inner', 'inner nesting allowed');
  release();
  assert.equal(await p1, 'first');
  assert.equal(gate.holder(), null);
  // Self-gate external entries never nest (static wiring). Clear is the
  // exception by shape: wipePwSubmit is itself gateWrap('clear'), so the
  // inner wipe must nest on that held token or it refuses itself (61-cases
  // H1/H2/W1); a rapid second external press still refuses above.
  for (const site of ["opBegin('backup',{nestedOf:null})", "opBegin('import',{nestedOf:null})",
      "opBegin('clear',{nestedOf:_opContext})", "fromScheduler?'ab-bg'", // rikaz215 scheduled backup never holds save gate
      '_externalEntry(()=>_actDispatchInner', '_externalEntry(()=>notifyDelegateInner'])
    assert.ok(html.includes(site), 'gate wiring: ' + site);
});

test('XSS/CSP attacks that held: no inline handlers, escapers, announcement image allowlist', () => {
  assert.ok(!/\son(click|change|input|submit|load|error|mouseover|keydown|focus|blur)=/.test(
    html.replace(/\.on(click|load|error)=/g, '')), 'zero inline on*= handlers');
  assert.ok(!html.includes('insertAdjacentHTML') && !html.includes('outerHTML')
    && !html.includes('document.write'), 'no uninventoried sinks');
  const conf = fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(conf.includes("script-src-attr 'none'"), 'CSP refuses injected handlers');
  assert.ok(conf.includes("object-src 'none'") && conf.includes("base-uri 'none'"));
  // Announcement/logo images: https or data:image only, escaped at render.
  assert.ok(html.includes('function nImgSrc'));
  assert.ok(!/src="'\s*\+\s*it\.image/.test(html), 'announcement image never raw');
  // CSV formula injection incl. pipe/DDE and leading whitespace.
  for (const v of ['=2+2', '+2+2', '@SUM(A1)', '|calc', '\t=2+2', ' =2+2'])
    assert.ok(C.acctCsvSafe(v).startsWith("'"), 'csv inert: ' + JSON.stringify(v));
  assert.equal(C.acctCsvSafe('-5.5'), '-5.5', 'negative numbers stay numbers');
  // Delegated dispatch is allowlist-only.
  assert.ok(html.includes('_ACT_ALLOW_NAMES') && html.includes('_ACT_ALLOW[fn]'));
});

test('license attacks that held: DAYS boundaries, shape, revocation match, no-downgrade', () => {
  const MID = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  const sign = fields => {
    const payload = lic.encodePayload(Object.assign({ productId: 'PROD-009', machineId: MID,
      type: 'PERM', expiry: '', firstActivation: '', reissueCount: 0, issuedAt: '' }, fields));
    const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
    return 'AGRI2.' + Buffer.from(payload, 'utf8').toString('base64url')
      + '.' + sig.toString('base64url');
  };
  const verify = (code, now) => lic.verifyLicenseCodeWithKey(code, MID, pubPem, now);
  const NOW = Date.UTC(2026, 0, 1);
  assert.equal(verify(sign({ type: 'DAYS90', expiry: '20260403', issuedAt: '20260101' }), NOW).valid, true, 'n+2');
  assert.equal(verify(sign({ type: 'DAYS90', expiry: '20260404', issuedAt: '20260101' }), NOW).valid, false, 'n+3 refused');
  assert.equal(verify(sign({ type: 'DAYS03660', expiry: '20360101' }), NOW).valid, false, 'leading zero refused');
  assert.equal(verify(sign({ type: 'PERM', expiry: '20270230' }), NOW).valid, false, 'impossible PERM date refused');
  assert.equal(verify(sign({ type: 'YEAR', expiry: '20260229' }), NOW).valid, false, 'non-leap Feb 29 refused');
  assert.equal(verify(sign({ reissueCount: 10000 }), NOW).valid, false, 'absurd reissue refused');
  assert.equal(verify(sign({ machineId: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' }), NOW).valid, false, 'other machine refused');
  // Rust gate wiring present on every write command (structural).
  for (const cmd of ['fn kv_put', 'fn kv_delete', 'fn kv_atomic'])
    assert.ok(rust.includes(cmd), cmd);
  assert.ok((rust.match(/lic_prepare_writes/g) || []).length >= 3, 'writes route through licence gate');
  assert.ok(rust.includes('fn revocation_apply') && rust.includes('fn wa_url_allowed'));
});

test('BREAK: WhatsApp normalization (trunk zero, bare 20) + JS URL validation', () => {
  for (const raw of ['+20 01012345678', '0020 01012345678', '201012345678',
      '01012345678\n01112345678', '٠١٠١٢٣٤٥٦٧٨'])
    assert.equal(WA.waNormalizePhone(raw).digits, '201012345678', raw);
  assert.equal(WA.waNormalizePhone('02 23456789').reason, 'landline');
  assert.equal(WA.waNormalizePhone('01312345678').ok, false);
  const evil = WA.waBuildUrl('2010&text=hacked', 'x');
  assert.equal(evil.ok, false, 'digits validated in JS, not only in Rust');
  const good = WA.waBuildUrl('201012345678', 'a&b#c\nسطر');
  assert.ok(good.ok && good.url.includes('a%26b%23c%0A'), 'text fully encoded');
  assert.ok(!good.url.includes('#'), 'no fragment injection');
});

test('BREAK: print margin cannot exceed the sheet (preview/@page agree)', () => {
  const cfg = o => PR.prSanitizeCfg(Object.assign(PR.prDefaults(), o));
  const narrow = cfg({ size: 'custom', customW: 40, customH: 0, margin: 'custom', marginMm: 25 });
  assert.equal(PR.prMarginMm(narrow), 5);
  assert.equal(PR.prContentWidthMm(narrow), 30);
  assert.ok(PR.prPageCss(narrow).includes('margin:5mm'));
  const a4 = cfg({ margin: 'custom', marginMm: 25 });
  assert.equal(PR.prMarginMm(a4), 25, 'normal sheets unaffected');
  assert.equal(PR.prPageCss(cfg({ size: 't58', margin: 'custom', marginMm: 25 })),
    '@page{size:58mm auto;margin:2mm}', 'thermal cap unchanged');
  assert.equal(PR.prSanitizeAll({ footer: '<script>x</script>' }).footer, '<script>x</script>',
    'footer stored raw, escaped at render (prFoot esc)');
  assert.ok(html.includes("esc(all.footer)"), 'print footer escaped');
});

test('update channel gate: release refuses empty deploy target, local loopback only', () => {
  const target = JSON.parse(fs.readFileSync(
    path.join(root, 'tools', 'update', 'deploy-target.json'), 'utf8').replace(/\r\n/g,'\n'));
  assertChannelState(assert, target); // 1.1.97: empty OR correctly registered
  const buildConfig = fs.readFileSync(path.join(root, 'tools', 'update', 'build-config.cjs'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(buildConfig.includes('assertAnnounceAllowed') && buildConfig.includes('assertFeedAllowed'));
  // No private key material anywhere in the tree sources.
  for (const src of [html, rust])
    assert.ok(!src.includes('BEGIN PRIVATE KEY') && !src.includes('BEGIN OPENSSH PRIVATE KEY'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/\r\n/g,'\n')).version,
    APP_VERSION, 'version bumped at packaging');
});
