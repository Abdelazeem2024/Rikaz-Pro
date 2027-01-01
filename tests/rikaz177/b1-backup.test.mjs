// B1 (1.1.77) guards: extract the pure core from index.html and prove the owner requirement —
// complete export round-trips field-by-field (incl. licence + logo fingerprint + secrets
// since owner 2026-12-24), corrupt/partial/planted files hard-fail. Run: node --test tests/rikaz177/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g,'\n');
const coreSrc = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const core = new Function(coreSrc + ';return {B1_STORES,B1_EXTRA_STORES,B1_LOCAL_KEYS,B1_SECRET_SETTINGS,'
  + 'b1ValidateBackup,b1SanitizeSettings,b1Counters,b1Retention,b1Chunk,b1Diff,b1Stable,b1SecretsInExport};')();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const clone = v => JSON.parse(JSON.stringify(v));

function seeded() {
  const logo = 'data:image/png;base64,' + Buffer.from('RIKAZ-LOGO-BYTES-حرف-مميز').toString('base64');
  const data = {
    app: 'Rikaz Pro', version: 11, appVersion: '1.1.76', exportDate: '2026-12-22T00:00:00Z',
    settings: { companyName: 'شركة البذرة المميزة', invPrefix: 'SEED', logo, adminUser: 'seed-admin',
      nextInvNum: 1002, nextFinId: 1, seeded: true, customText: 'كل حرف وجملة هنا' },
    clients: [{ id: 7, name: 'عميل بذرة', phone: '0100-SEED', route: 'خط البذرة', delegateId: 3, notes: 'ملاحظة مميزة' }],
    products: [{ id: 9, name: 'صنف بذرة', itemType: 'مبيد', price: 123.45, cost: 67.89, unit: 'لتر' }],
    delegates: [{ id: 3, name: 'مندوب بذرة', commRate: 4.5 }],
    invoices: [{ id: 'inv-seed', num: 1001, clientId: 7, delegateId: 3, date: '2026-12-01', refNum: 'REF-SEED',
      net: 300, paid: 100, commRate: 4.5, items: [{ prodId: 9, prodName: 'صنف بذرة', qty: 2, price: 150, cost: 100, total: 300 }] }],
    returns: [{ id: 'ret-seed', num: 1, clientId: 7, date: '2026-12-02', total: 150, cashRefunded: 0,
      items: [{ prodId: 9, qty: 1, price: 150, total: 150 }] }],
    adjustments: [{ id: 'adj-seed', num: 1, clientId: 7, date: '2026-12-03', amount: 25, kind: 'discount' }],
    financiers: [{ id: 'fin-seed', code: 'FIN-0050', name: 'ممول بذرة' }],
    finTransactions: [{ id: 'ftx-seed', finId: 'fin-seed', type: 'deposit', amount: 5000, date: '2026-12-01' }],
    finSettlements: [{ id: 'fst-seed', finId: 'fin-seed', accruedTotal: 111 }],
    suppliers: [{ id: 4, name: 'مورد بذرة', phone: '0100-SUP' }],
    purchases: [{ id: 'pur-seed', num: 1, supplierId: 4, date: '2026-12-01', net: 200, paid: 50,
      items: [{ prodId: 9, prodName: 'صنف بذرة', qty: 2, price: 100, total: 200 }] }],
    purchaseReturns: [{ id: 'pret-seed', num: 1, supplierId: 4, date: '2026-12-02', total: 100, cashRefunded: 0,
      items: [{ prodId: 9, qty: 1, price: 100, total: 100 }] }],
    expenses: [{ id: 'exp-seed', date: '2026-12-03', itemName: 'نقل بذرة', amount: 75, method: 'cash' }],
    expenseItems: [{ id: 1, name: 'نقل بذرة' }],
    collections: [{ id: 'col-seed', num: 1, clientId: 7, delegateId: 3, date: '2026-12-04', amount: 40, method: 'cash' }],
    supplierPayments: [{ id: 'spay-seed', supplierId: 4, date: '2026-12-05', amount: 30, method: 'cash' }],
    commissionPayments: [{ id: 'cpay-seed', delegateId: 3, date: '2026-12-06', amount: 10, method: 'cash' }],
    openings: [{ id: 'open-seed', openingType: 'client', clientId: 7, date: '2026-11-30', amount: 500 }],
    custodyMoves: [{ id: 'cust-seed', kind: 'load', delegateId: 3, prodId: 9, prodName: 'صنف بذرة', unit: 'لتر', qty: 20, date: '2026-12-03', note: 'تحميل عهدة بذرة' }],
    reminders: [{ id: 'rem-seed', text: 'تذكير بذرة', at: 1798761600000, done: false, firedAt: null, createdAt: 123 }],
    extraStores: {
      license: [{ id: 'main', installId: 'A'.repeat(32), code: 'SEED-LICENCE-CODE', activatedAt: 123, trialStart: 100 }],
      drafts: [{ id: 'current', clName: 'مسودة بذرة', items: [{ prodName: 'x' }] }],
      priceHistory: [{ id: 'ph-seed', prodId: 9, price: 123.45 }],
      counters: [{ id: 'nextInvNum', value: 1002 }],
      revocations: [{ id: 'main', entries: [{ codeSha256: 'b'.repeat(64) }] }], trashInvoices: [{ id: 'inv-trash-1', deletedAt: '2026-12-30T00:00:00.000Z', invoice: { id: 'inv-trash-1', num: 999, clientId: 7, date: '2026-12-29', net: 10, paid: 0, items: [{ prodId: 9, qty: 1, price: 10, total: 10 }] } }],
    },
    localState: {
      rikazLic_v1: JSON.stringify({ code: 'SEED-LICENCE-CODE', installId: 'A'.repeat(32) }),
      rikazNotify_v1: JSON.stringify([{ key: 'seed-notify', title: 'تنبيه بذرة' }]),
      rosettaHCLog_v3: JSON.stringify([{ ok: true, note: 'فحص بذرة' }]),
      rosettaDraft: JSON.stringify({ clName: 'مسودة بذرة' }),
    },
    quarantine: { rows: [{ store: 'invoices', id: 'bad1', data: '{corrupt' }], stores: {} },
  };
  data.counts = {};
  for (const st of core.B1_STORES) data.counts[st] = data[st].length;
  for (const st of core.B1_EXTRA_STORES) data.counts['extra:' + st] = data.extraStores[st].length;
  return data;
}

// Simulated device store + the same apply rules importText uses (core sanitize/counters).
function restore(file, device) {
  const v = core.b1ValidateBackup(file);
  assert.deepEqual(v.errors, [], 'seeded file must validate');
  const out = { stores: {}, local: {} };
  for (const st of core.B1_STORES) out.stores[st] = clone(file[st]);
  for (const st of core.B1_EXTRA_STORES) out.stores[st] = clone(file.extraStores[st]);
  for (const k of core.B1_LOCAL_KEYS) if (k in file.localState) out.local[k] = file.localState[k];
  out.settings = core.b1SanitizeSettings(file.settings, device.settings, true).settings;
  Object.assign(out.settings, core.b1Counters(file));
  return out;
}

test('round-trip: every store/field/text/image/licence/local key field-by-field', () => {
  const file = seeded();
  const device = { settings: { adminPassHash: 'device-hash', profitPassHash: 'device-profit',
    backupKey: 'f'.repeat(64), autoBackup: { dir: 'D:\\device' } } };
  const got = restore(clone(file), device);
  for (const st of core.B1_STORES) assert.deepEqual(core.b1Diff(file[st], got.stores[st], st), [], st);
  for (const st of core.B1_EXTRA_STORES) assert.deepEqual(core.b1Diff(file.extraStores[st], got.stores[st], st), [], st);
  assert.equal(got.stores.license[0].code, 'SEED-LICENCE-CODE', 'licence applied on restore');
  assert.equal(sha(got.settings.logo), sha(file.settings.logo), 'logo fingerprint identical');
  assert.equal(got.settings.companyName, 'شركة البذرة المميزة');
  assert.equal(got.settings.customText, 'كل حرف وجملة هنا');
  for (const k of core.B1_LOCAL_KEYS) assert.equal(got.local[k], file.localState[k], k);
  // device secrets/device state survive; file never carried them
  assert.equal(got.settings.adminPassHash, 'device-hash');
  assert.equal(got.settings.backupKey, 'f'.repeat(64));
  assert.equal(got.settings.autoBackup.dir, 'D:\\device');
  // counters recomputed from data incl. FIN code (R-028)
  assert.equal(got.settings.nextFinId, 51);
  assert.equal(got.settings.nextInvNum, 1002);
  assert.equal(got.settings.nextClId, 8);
});

test('owner 2026-12-24: complete plain carries+applies secrets; legacy planted secrets ignored', () => {
  // legacy file (no completeSecrets): planted secrets ignored, device keeps its own
  const file = seeded();
  assert.deepEqual(core.b1SecretsInExport(file), []);
  file.settings.backupKey = 'e'.repeat(64);
  file.settings.profitPassHash = 'planted';
  file.settings.pwLockUntil = 9999999999999;
  const got = restore(file, { settings: { backupKey: 'f'.repeat(64) } });
  assert.equal(got.settings.backupKey, 'f'.repeat(64));
  assert.equal(got.settings.profitPassHash, undefined);
  assert.equal(got.settings.pwLockUntil, undefined);
  // complete plain file: secrets travel and apply (round-trip, owner choice)
  const complete = seeded();
  complete.completeSecrets = true;
  complete.settings.backupKey = 'e'.repeat(64);
  complete.settings.adminPassHash = 'pbkdf2-sha256$120000$' + Buffer.alloc(16, 5).toString('base64')
    + '$' + Buffer.alloc(32, 5).toString('base64');
  assert.ok(core.b1SecretsInExport(complete).includes('settings.adminPassHash'));
  const applied = core.b1SanitizeSettings(complete.settings,
    { backupKey: 'f'.repeat(64), adminPassHash: 'device' }, true,
    { applySecrets: true, applyDeviceSettings: true }).settings;
  assert.equal(applied.backupKey, 'e'.repeat(64));
  assert.equal(applied.adminPassHash, complete.settings.adminPassHash);
  assert.deepEqual(core.b1ValidateBackup(complete).errors, []);
});

test('corrupt / partial / planted files hard-fail with zero-apply errors', () => {
  const cases = {
    'negative paid': d => { d.invoices[0].paid = -5; },
    // B9: paid>net is a client credit the program itself records; its own backup must restore (see b9 test)
    'negative price': d => { d.invoices[0].items[0].price = -1; },
    'cash over return total': d => { d.returns[0].cashRefunded = 999; },
    'zero adjustment': d => { d.adjustments[0].amount = 0; },
    'counts mismatch': d => { d.counts.clients = 99; },
    'client without name': d => { delete d.clients[0].name; },
    'object id': d => { d.clients[0].id = { x: 1 }; },
    'markup id': d => { d.invoices[0].id = '1);payload//'; },
    'duplicate doc num': d => { d.invoices.push(clone(d.invoices[0])); d.invoices[1].id = 'inv-2'; d.counts.invoices = 2; },
    'duplicate financier code': d => { d.financiers.push({ id: 'fin2', code: 'FIN-0050', name: 'x' }); d.counts.financiers = 2; },
    'orphan fin transaction': d => { d.finTransactions[0].finId = 'nope'; },
    'counters duplicate id': d => { d.extraStores.counters.push({ id: 'nextInvNum', value: 1 }); d.counts['extra:counters'] = 2; },
    'case-variant store': d => { d.extraStores.Clients = []; },
    'unknown store': d => { d.extraStores.evil = [{ id: 1 }]; },
    'settings not object': d => { d.settings = 'x'; },
    'invalid logo': d => { d.settings.logo = 'https://evil.example/x.png'; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const d = seeded(); mutate(d);
    const v = core.b1ValidateBackup(d);
    assert.ok(v.errors.length > 0, name + ' must hard-fail');
  }
  // a garbage localState key is skipped with a named warning; the data still restores (K1)
  { const d = seeded(); d.localState.rikazNotify_v1 = 'not json';
    const v = core.b1ValidateBackup(d);
    assert.equal(v.errors.length, 0); assert.ok(v.warnings.some(w => /rikazNotify_v1/.test(w))); }
  // __proto__ via JSON.parse (real file shape)
  const proto = JSON.parse(JSON.stringify(seeded()).replace('"extraStores":{', '"extraStores":{"__proto__":[{"id":1}],'));
  assert.ok(core.b1ValidateBackup(proto).errors.length > 0, '__proto__ store must hard-fail');
  // return-cap problems are hard errors, not warnings
  const cap = core.b1ValidateBackup(seeded(), { returnCapProblems: ['مرتجع يتجاوز المبيع'] });
  assert.ok(cap.errors.some(e => e.includes('سقف المرتجع')));
});

test('retention pools are separate (N-25/R-058/R-060)', () => {
  const names = [];
  for (let i = 1; i <= 20; i++) names.push('rikaz_auto_backup_2026-12-' + String(i).padStart(2, '0') + '.json');
  for (let i = 1; i <= 8; i++) names.push('rikaz_before_import_2026-12-0' + i + '_000000000.json');
  const plan = core.b1Retention(names, 15, 5);
  // PDF18 policy: last15 + daily base 30d + monthly 12 — 20 daily bases all kept
  assert.equal(plan.deleteAuto.length, 0);
  assert.equal(plan.deletePre.length, 3);
  assert.ok(plan.deleteAuto.every(n => n.includes('auto')));
  assert.ok(plan.deletePre.every(n => n.includes('before')));
});

test('chunking covers a large restore (N-19: 7000 ops)', () => {
  const ops = Array.from({ length: 7000 }, (_, i) => ({ op: 'put', store: 'invoices', key: i }));
  const chunks = core.b1Chunk(ops, 4000);
  assert.deepEqual(chunks.map(c => c.length), [4000, 3000]);
});

test('static guards: trust boundary in Rust + page', () => {
  assert.ok(!/fn kv_clear/.test(rust), 'kv_clear must not exist');
  assert.ok(!rust.includes('kv_clear,'), 'kv_clear must not be in the handler');
  assert.ok(rust.includes('ALLOWED_STORES'), 'store allowlist');
  assert.ok(rust.includes('secure_delete'), 'secure_delete pragma');
  assert.ok(rust.includes('update_verify_signature'), 'Rust verifies update signature');
  assert.ok(rust.includes('MAX_OPS: usize = 250_000'));
  assert.ok(html.includes('BACKUP_FORMAT_VERSION = 13'), 'v13 custody store; v12 envelope, v11/v10 files stay readable');
  assert.ok(!/\bon(click|input|change|focus|blur|mousedown|keydown)\s*=\s*["']/.test(html), 'R-074: zero inline handlers');
  assert.ok(html.includes('cancelDraftTimer();   // B1/NEW-D3'));
  assert.ok(html.includes('ensureBackupKey'), 'backupKey persisted before signing');
});
