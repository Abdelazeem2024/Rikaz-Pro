// Band D (1.1.84 add) — «مسح كل البيانات» wipe audit simulation.
// Owner: wipe erases EVERYTHING except the licence (deleting it would lose the
// paid activation and reset the trial) and the single named pre-wipe backup
// file (E23: no wipe without a copy). Seeds distinctive data in every store /
// key / cache / backup folder, runs the real wipe core extracted from
// index.html, then verifies: DB empty everywhere, browser state empty,
// old backups gone, export-after-wipe empty, restart state = first run.
// Run: node --test tests/rikaz183/bandD/wipe.test.mjs
import test from 'node:test';
import { APP_VERSION } from '../../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

const wipeSrc = script.split('/*WIPE-CORE-START*/')[1].split('/*WIPE-CORE-END*/')[0];
const W = new Function(wipeSrc + ';return {WIPE_KEEP_STORES,wipeFreshSettings,wipeStoresToClear,'
  + 'wipePlanOps,wipeIsAppLocalKey,wipeBrowserState,wipeOldBackups};')();

const listConst = (name) => {
  const m = script.match(new RegExp('const ' + name + "\\s*=\\s*\\[([\\s\\S]*?)\\];"));
  assert.ok(m, name + ' found');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
};
const BACKUP_STORES = listConst('BACKUP_STORES');
const B1_EXTRA_STORES = listConst('B1_EXTRA_STORES');
const B1_LOCAL_KEYS = listConst('B1_LOCAL_KEYS');
const DOC_COUNTERS = listConst('DOC_COUNTERS');
const LIC_LS_KEY = script.match(/const LIC_LS_KEY = '([^']+)'/)[1];
const MARK = 'WIPE-SEED-مميز-XYZ-98765';

// ── fake DB: Map<store, Map<id, rawJson>> ──
function seedDb() {
  const db = new Map();
  const put = (st, id, obj) => {
    if (!db.has(st)) db.set(st, new Map());
    db.get(st).set(String(id), typeof obj === 'string' ? obj : JSON.stringify(obj));
  };
  // every known business store + extras, distinctive rows (incl. a corrupt row)
  for (const st of [...BACKUP_STORES, ...B1_EXTRA_STORES]) {
    if (st === 'license' || st === 'revocations' || st === 'counters') continue; // seeded explicitly below
    put(st, 'seed-1', { id: 'seed-1', name: MARK + '-' + st, amount: 12345 });
    put(st, 'seed-2', { id: 'seed-2', note: MARK });
  }
  put('invoices', 'corrupt-1', '{not-json-' + MARK);
  // future/unknown stores: custody (another band) + a totally unknown one
  put('custodyMoves', 'cu-1', { id: 'cu-1', holder: MARK, amount: 777 });
  put('custody', 'cu-2', { id: 'cu-2', note: MARK });
  put('mysteryStore2099', 'm-1', { id: 'm-1', note: MARK });
  // settings: everything distinctive — company, logo, print, passwords, backup dir
  put('settings', 'main', {
    company: MARK, address: MARK, phone: '0100' + MARK, commRate: 9,
    logo: 'data:image/png;base64,' + Buffer.from(MARK).toString('base64'),
    adminUser: 'seed-admin', adminPassHash: 'pbkdf2-sha256$120000$AAAA$BBBB',
    profitPassHash: 'pbkdf2-sha256$120000$CCCC$DDDD', backupKey: 'a'.repeat(64),
    invPrefix: 'SEED', closedThrough: '2026-01-31', stockConvertedAt: '2026-02-01',
    print: { sizes: { invoice: 't58' }, footer: MARK }, printSettings: { printer: MARK },
    autoBackup: { enabled: false, dir: 'D:\\seed-backups', lastFile: MARK },
    salawatEnabled: true, salawatSound: true,
    updateSkipVersion: '9.9.9', updateHighestSeen: '9.9.9', annLastCheck: 123,
    pwFails: 3, loginFails: 2, seeded: true,
    ...Object.fromEntries(DOC_COUNTERS.map(c => [c, 5555])),
  });
  put('settings', 'stray-row', { id: 'stray-row', note: MARK });
  for (const c of DOC_COUNTERS) put('counters', c, { id: c, value: 5555 });
  put('counters', 'nextCustodyNum', { id: 'nextCustodyNum', value: 42 });
  // licence + revocations: the ONLY survivors
  put('license', 'main', { id: 'main', installId: 'A'.repeat(32), code: 'SEED-LIC-CODE', trialStart: 111 });
  put('revocations', 'main', { id: 'main', entries: [{ codeSha256: 'b'.repeat(64) }] });
  return db;
}
function applyOps(db, ops) {
  for (const o of ops) {
    if (!db.has(o.store)) db.set(o.store, new Map());
    if (o.op === 'delete') db.get(o.store).delete(String(o.key));
    else db.get(o.store).set(String(o.key), JSON.stringify(o.data));
  }
}
class FakeStorage {
  constructor(seed) { this.m = new Map(Object.entries(seed)); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

test('wipe simulation: seed everything -> wipe -> empty everywhere except licence', async () => {
  const db = seedDb();
  const allStores = [...db.keys()];
  const known = [...BACKUP_STORES, ...B1_EXTRA_STORES, 'settings', 'counters', 'drafts'];
  const storesToClear = W.wipeStoresToClear(allStores, known);
  // dynamic enumeration: future custody + unknown stores are in, licence out
  for (const st of ['custodyMoves', 'custody', 'mysteryStore2099', 'financiers',
    'finTransactions', 'finSettlements', 'expenses', 'expenseItems', 'drafts',
    'priceHistory', 'settings', 'counters'])
    assert.ok(storesToClear.includes(st), 'wiped store: ' + st);
  assert.ok(!storesToClear.includes('license') && !storesToClear.includes('revocations'));

  const rowsByStore = {};
  for (const st of storesToClear)
    rowsByStore[st] = [...(db.get(st) || new Map()).keys()].map(id => ({ id }));
  const { ops, fresh } = W.wipePlanOps(storesToClear, rowsByStore, DOC_COUNTERS);
  applyOps(db, ops);

  // every store empty except settings(main=fresh)/counters(reset)/licence/revocations
  for (const [st, rows] of db) {
    if (st === 'license' || st === 'revocations') { assert.equal(rows.size, 1, st + ' survives'); continue; }
    if (st === 'settings') {
      assert.deepEqual([...rows.keys()], ['main']);
      assert.deepEqual(JSON.parse(rows.get('main')), fresh);
      continue;
    }
    if (st === 'counters') {
      assert.equal(rows.size, DOC_COUNTERS.length, 'only known counters rewritten');
      for (const c of DOC_COUNTERS)
        assert.equal(JSON.parse(rows.get(c)).value, c === 'nextInvNum' ? 1001 : 1, c + ' reset');
      assert.ok(!rows.has('nextCustodyNum'), 'future counter row deleted, not kept');
      continue;
    }
    assert.equal(rows.size, 0, 'store empty after wipe: ' + st);
  }
  // no distinctive seed text anywhere in the DB except the licence code
  const dump = JSON.stringify([...db].map(([st, rows]) => [st, [...rows.values()]]));
  assert.ok(!dump.includes(MARK), 'no seed marker survives in DB');
  assert.ok(dump.includes('SEED-LIC-CODE'), 'licence survives');
  // fresh settings = first-run defaults: no company/logo/password/print/backup dir
  assert.equal(fresh.company, ''); assert.equal(fresh.logo, '');
  assert.equal(fresh.adminUser, 'admin'); assert.equal(fresh.adminPass, '');
  assert.equal(fresh.invPrefix, 'INV'); assert.equal(fresh.seeded, true);
  for (const k of ['adminPassHash', 'profitPassHash', 'backupKey', 'print', 'printSettings',
    'autoBackup', 'closedThrough', 'salawatEnabled', 'updateSkipVersion', 'annLastCheck'])
    assert.ok(!(k in fresh), 'fresh settings has no ' + k);

  // ── browser state: app keys + caches + IndexedDB gone, licence mirror + foreign kept ──
  const local = new FakeStorage({
    [LIC_LS_KEY]: JSON.stringify({ code: 'SEED-LIC-CODE' }),
    rikazNotify_v1: JSON.stringify([{ key: 'ann', title: MARK }]),
    rosettaHCLog_v3: JSON.stringify([{ note: MARK }]),
    rosettaDraft: JSON.stringify({ clName: MARK }),
    rikazFutureKey_v9: MARK, rosettaFuture: MARK,
    foreignAppKey: 'keep-me',
  });
  const session = new FakeStorage({ rikazSessionThing: MARK, other: 'keep' });
  const cacheNames = new Set(['rikaz-cache-v1', 'announcements']);
  const idbNames = new Set(['rosetta-old', 'rikaz-legacy']);
  const env = {
    localStorage: local, sessionStorage: session,
    caches: { keys: async () => [...cacheNames], delete: async n => cacheNames.delete(n) },
    indexedDB: {
      databases: async () => [...idbNames].map(name => ({ name })),
      deleteDatabase: (name) => { const rq = {}; queueMicrotask(() => { idbNames.delete(name); rq.onsuccess && rq.onsuccess(); }); return rq; },
    },
  };
  const br = await W.wipeBrowserState(env, LIC_LS_KEY, B1_LOCAL_KEYS);
  assert.deepEqual(br.errors, []);
  assert.deepEqual([...local.m.keys()].sort(), [LIC_LS_KEY]);
  assert.deepEqual([...session.m.keys()], []);
  assert.equal(cacheNames.size, 0); assert.equal(idbNames.size, 0);
  assert.ok(!JSON.stringify([...local.m.values()]).includes(MARK));

  // ── in-program backups: old ones in known folders deleted, pre-wipe file kept ──
  const folders = new Map([
    ['D:\\seed-backups', ['rikaz_auto_backup_2026-12-01.json', 'rikaz_before_import_2026-12-02_101010.json']],
    ['C:\\Docs\\Rikaz Pro Backups', ['rikaz_auto_backup_2026-12-20.json', 'rikaz_auto_backup_2026-12-22_213000.json']],
  ]);
  const fakeInvoke = async (cmd, { dir, filename }) => {
    if (cmd === 'backup_list') return [...(folders.get(dir) || [])];
    if (cmd === 'backup_delete') {
      const arr = folders.get(dir) || []; const i = arr.indexOf(filename);
      if (i >= 0) arr.splice(i, 1); return;
    }
    throw new Error(cmd);
  };
  const old = await W.wipeOldBackups(fakeInvoke,
    ['D:\\seed-backups', 'C:\\Docs\\Rikaz Pro Backups'],
    'C:\\Docs\\Rikaz Pro Backups', 'rikaz_auto_backup_2026-12-22_213000.json');
  assert.deepEqual(old.errors, []);
  assert.equal(old.deleted.length, 3, 'all old backups deleted');
  assert.deepEqual(folders.get('D:\\seed-backups'), []);
  assert.deepEqual(folders.get('C:\\Docs\\Rikaz Pro Backups'),
    ['rikaz_auto_backup_2026-12-22_213000.json'], 'only the pre-wipe file remains');

  // ── export after wipe is empty (shape mirrors buildBackupData stores) ──
  const exported = { settings: JSON.parse(db.get('settings').get('main')), extraStores: {}, localState: {} };
  for (const st of BACKUP_STORES)
    exported[st] = [...(db.get(st) || new Map()).values()].map(v => JSON.parse(v));
  for (const st of B1_EXTRA_STORES)
    exported.extraStores[st] = [...(db.get(st) || new Map()).values()].map(v => JSON.parse(v));
  for (const st of BACKUP_STORES) assert.equal(exported[st].length, 0, 'export empty: ' + st);
  assert.equal(exported.extraStores.drafts.length, 0);
  assert.equal(exported.extraStores.priceHistory.length, 0);
  assert.equal(exported.extraStores.license.length, 1, 'export still carries licence');
  assert.ok(!JSON.stringify(exported).includes(MARK), 'export has no seed marker');

  // ── restart state: seeded fresh settings, counters at start, no password ──
  const restart = JSON.parse(db.get('settings').get('main'));
  assert.equal(restart.seeded, true);
  assert.equal(restart.nextInvNum, 1001);
  for (const c of DOC_COUNTERS.filter(c => c !== 'nextInvNum')) assert.equal(restart[c], 1, c);
  assert.ok(!restart.adminPassHash && !restart.adminPass, 'login = first run (admin, no password)');
});

test('wipe wiring in index.html: dynamic enumeration, survives text, memory reset, no version bump', () => {
  const clear = script.slice(script.indexOf('async function confirmClear()'),
    script.indexOf('//  GLOBAL SEARCH'));
  assert.ok(clear.includes("invoke('kv_list_stores')"), 'stores enumerated dynamically');
  assert.ok(clear.includes('wipeStoresToClear(allStores,known)'));
  assert.ok(clear.includes('wipeBrowserState(') && clear.includes('wipeOldBackups('));
  assert.ok(clear.includes('FIN.financiers=[]') && clear.includes('NOTIFY_LIST=[]')
    && clear.includes('_hcLog=[]') && clear.includes("getElementById('asstLog')"),
    'in-memory caches/assistant/notifications reset');
  assert.ok(clear.includes('_settingsSyncMemory(fresh)'), 'settings memory replaced, not merged');
  assert.ok(!clear.includes("'financiers','finTransactions','finSettlements']"),
    'financiers no longer kept');
  assert.ok(script.includes('يبقى فقط: التفعيل/الترخيص'), 'confirm text names the only survivors');
  assert.ok(script.includes('احذفها يدويًا لصفر نسخ'), 'pre-wipe file named with manual-delete note');
  assert.ok(clear.includes('if(_clrOp===null) return;'), 'op gate null-check actually runs');
  // pre-clear copy must count financiers/settings (they are wiped now)
  const carried = script.slice(script.indexOf('function backupCarried'),
    script.indexOf('async function autoBackupRun'));
  assert.ok(!carried.includes("purpose==='clear'"), 'clear counts everything but licence');
  assert.equal(html.match(/const APP_VERSION = '([^']+)'/)[1], APP_VERSION, 'version bumped centrally in this band');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/\r\n/g,'\n')).version, APP_VERSION);
});
