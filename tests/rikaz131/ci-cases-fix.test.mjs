// Rikaz 1.3.31 — CI 1.3.30 cases 372/376 (F2, S1, R031B, PW5) + owner
// WhatsApp-all-surfaces and custody three-section order. Root causes:
// licence restore row omitted revokedCodeHash (false verification diff),
// cases checked login before deferred boot finished, light check omitted
// collections/openings, tombstones dropped the sticky revocation marker.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));

test('licence restore plan: canonical row, device marker only, code identity', () => {
  const core = seg('/*B67-CORE-START*/', '/*B67-CORE-END*/');
  const { licRestorePlan } = new Function(core + ';return {licRestorePlan};')();
  const NOW = Date.UTC(2026, 11, 26);
  const dev = { installId: 'A'.repeat(32), trialStart: NOW - 40 * 86400000,
    revokedCodeHash: 'devmarker', code: '', codeReissueCount: 0, codeMachineId: '' };
  const forged = { trialStart: NOW, code: '', revokedCodeHash: 'filemarker' };
  const p = licRestorePlan(dev, forged, { now: NOW, codeOkHw: false });
  assert.equal(p.row.revokedCodeHash, 'devmarker', 'device sticky marker travels');
  const p2 = licRestorePlan({ ...dev, revokedCodeHash: '' }, forged, { now: NOW, codeOkHw: false });
  assert.equal(p2.row.revokedCodeHash, '', 'file-planted marker never trusted');
  assert.equal(p2.row.codeReissueCount, 0);
  assert.equal(p2.row.codeMachineId, '');
  const p3 = licRestorePlan(dev, { code: 'AGRI2.x.y', trialStart: NOW - 86400000 },
    { now: NOW, codeOkHw: true, matchedHw: 'B'.repeat(32), codeType: 'permanent',
      codeExpiresAt: null, codeReissueCount: 3, codeMachineId: 'B'.repeat(32) });
  assert.equal(p3.row.codeReissueCount, 3);
  assert.equal(p3.row.codeMachineId, 'B'.repeat(32));
  assert.equal(p3.row.revokedCodeHash, 'devmarker',
    'restore alone never clears revocation; only a valid new code in Rust does');
  // every licence-row writer carries the canonical fields
  assert.match(html, /codeReissueCount:codeOk\?/);
  assert.match(html, /LICREC\.revokedCodeHash=String\(back\.revokedCodeHash\|\|''\)/,
    'licPersist mirrors Rust readback');
  const rust = read('src-tauri/src/main.rs');
  assert.equal((rust.match(/"revokedCodeHash": lic_str\(old_rec, "revokedCodeHash"\)/g) || []).length, 2,
    'both Rust tombstones preserve the marker');
  assert.equal((rust.match(/"maxSeen": lic_num\(old_rec, "maxSeen"\)/g) || []).length, 2,
    'both Rust tombstones preserve maxSeen');
  assert.match(read('tests/import-regression/lib/backend.mjs'),
    /revokedCodeHash: rec\.revokedCodeHash \|\| ''/, 'harness tombstone mirrors Rust');
});

test('fresh balances: invoice 1000 + collection 400 + opening 500 - return net 200 - adjustment 50 = 850', async () => {
  const stores = {
    invoices: [{ clientId: '07', net: 1000, paid: 0, num: 5, date: '2026-01-05' }],
    returns: [{ clientId: 7, total: 300, cashRefunded: 100, date: '2026-01-06' }],
    adjustments: [
      { clientId: 7, amount: 50, kind: 'deduct', date: '2026-01-07' },
      { clientId: null, amount: 999, kind: 'increase', date: '2026-01-07' }, // standalone: never a receivable
    ],
    collections: [{ clientId: '7', amount: 400, date: '2026-01-08' }],
    openings: [
      { clientId: 7, openingType: 'client', amount: 500, date: '2026-01-01' },
      { clientId: 7, openingType: 'supplier', amount: 777, date: '2026-01-01' },
    ],
  };
  const BAL = new Map([[7, { sales: 1000, paid: 0, returns: 0, adjustments: 0, cashRefunded: 0, opening: 0 }],
    [99, { sales: 10, paid: 0, returns: 0, adjustments: 5, cashRefunded: 0, opening: 5 }]]);
  const code = seg('let _balCheckChain', 'function runLightCheck()');
  const api = new Function('BAL', 'acctId', 'n2', 'retNet', 'adjNet', 'idbCursorAggregate', 'localDayStr', 'isoDate',
    code + ';return {_freshBalances,_applyFreshBalances,_balCheckQueued};')(
    BAL,
    v => { const n = Number(v); return Number.isFinite(n) ? n : v; },
    v => Math.round((Number(v) || 0) * 100) / 100,
    r => Math.round((r.total - Math.min(Math.max(r.cashRefunded || 0, 0), r.total)) * 100) / 100,
    a => a.kind === 'increase' ? -a.amount : a.amount,
    async (store, fn, init) => (stores[store] || []).reduce((acc, rec) => fn(rec, acc), init),
    () => '2026-12-31',
    v => { const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/); return m?m[0]:null; });
  const { freshBAL, counts, maxNum } = await api._freshBalances(null);
  assert.equal(maxNum, 5);
  assert.deepEqual(counts, { invoices: 1, returns: 1, adjustments: 2, collections: 1, openings: 2 });
  assert.equal(freshBAL.size, 1, 'string/numeric client ids unify, standalone excluded');
  api._applyFreshBalances(freshBAL);
  const b = BAL.get(7);
  assert.deepEqual(b, { sales: 1000, paid: 400, returns: 200, adjustments: 50, cashRefunded: 100, opening: 500 });
  assert.equal(b.opening + b.sales - b.paid - b.returns - b.adjustments, 850);
  assert.deepEqual(BAL.get(99), { sales: 0, paid: 0, returns: 0, adjustments: 0, cashRefunded: 0, opening: 0 },
    'stale row zeroed fully');
  // single-flight queue: second check waits for the first
  const order = [];
  await Promise.all([
    api._balCheckQueued(async () => { await new Promise(r => setTimeout(r, 20)); order.push(1); }),
    api._balCheckQueued(async () => { order.push(2); }),
  ]);
  assert.deepEqual(order, [1, 2]);
  assert.match(html, /DATA_VER!==verAtStart/, 'stale snapshot guard');
});

test('login cases await deferred boot; harness waits deferred + health', () => {
  for (const rel of ['tests/import-regression/lib/cases.mjs',
                     'tests/import-regression/lib/cases-np.mjs',
                     'tests/import-regression/lib/cases-b18.mjs']) {
    const src = read(rel);
    const bad = src.split('\n').filter(l => /doLogin\(\)/.test(l) && !/await doLogin\(\)/.test(l) && !/^\s*\/\//.test(l));
    assert.deepEqual(bad, [], rel + ' unawaited doLogin: ' + bad.join(' | '));
  }
  const app = read('tests/import-regression/lib/app.mjs');
  assert.match(app, /await _bootDeferred/);
  assert.match(app, /await _bootHealth/);
  assert.match(html, /_bootHealth=_bootDeferred\.then/);
});

test('WhatsApp: all 23 surfaces snapshot, share attached, fallback opens WhatsApp', async () => {
  const outs = [...html.matchAll(/data-fn-click="waShareReport" data-args-click='\["([A-Za-z]+)"\]'/g)]
    .map(m => m[1]).sort();
  assert.deepEqual(outs, ['acctSummary', 'liContent', 'rBalOut', 'rBsOut', 'rClOut', 'rDailyOut', 'rDlOut',
    'rExpOut', 'rLiOut', 'rMonthOut', 'rOverdueOut', 'rPerfOut', 'rRetOut', 'rRtOut',
    'rSettleOut', 'rSplitOut'], '16 report buttons');
  assert.equal((html.match(/data-fn-click="waShareStatement"/g) || []).length, 1);
  assert.equal((html.match(/data-fn-click="custodyWaReport"/g) || []).length, 1);
  for (const out of [...outs, 'stmContent', 'custRepOut'])
    assert.ok(html.includes("waSnapSet('" + out + "'") || html.includes('waSnapLedger(\'' + out + '\''),
      out + ' generator stamps a WhatsApp snapshot');
  assert.match(html, /id="waFallbackBtn" data-fn-click="waOpenFallbackNow">فتح واتساب فقط</);
  assert.ok(html.includes("'waOpenFallbackNow'"), 'fallback allowlisted for CSP');
  assert.match(read('src-tauri/src/main.rs'), /async fn open_whatsapp/);

  // Execute the shipped open flow with stubbed OS surfaces.
  const code = seg('async function waSaveAndOpenWhatsApp()', 'async function waRevealPdf()');
  const run = async ({ share, canShare }) => {
    const calls = { share: 0, invoke: [], save: 0, toasts: [] };
    const api = new Function('navigator', 'File', 'invoke', 'showToast', 'waPdfBytes',
      'waSavePdfFile', 'waBuildUrl', 'waSetBusy', '_waCurrent', '_waBusy', 'waInvoiceStillCurrent',
      code + ';return {waOpenNow,waOpenFallbackNow};')(
      { share: share ? async () => { calls.share++; if (share === 'abort') { const e = new Error('x'); e.name = 'AbortError'; throw e; } if (share === 'fail') throw new Error('no target'); } : undefined,
        canShare: () => !!canShare },
      class { constructor(parts, name, opts) { this.name = name; this.type = opts.type; } },
      async (cmd, args) => { calls.invoke.push([cmd, args.url]); },
      m => calls.toasts.push(String(m)),
      async () => new Uint8Array([37, 80, 68, 70]),
      async () => { calls.save++; return { path: 'C:\\\\report.pdf' }; },
      () => ({ ok: true, url: 'https://wa.me/201012345678?text=x' }),
      () => {},
      { filename: 'تقرير.pdf', caption: 'تقرير', phone: { ok: true, digits: '201012345678' }, savedPath: '' },
      false, async () => true);
    return { api, calls };
  };
  let r = await run({ share: 'ok', canShare: true });
  await r.api.waOpenNow();
  assert.equal(r.calls.share, 1, 'attached share first');
  assert.deepEqual(r.calls.invoke, [], 'share success: no wa.me');
  r = await run({ share: 'abort', canShare: true });
  await r.api.waOpenNow();
  assert.deepEqual(r.calls.invoke, [], 'cancelled sheet: no surprise fallback');
  assert.ok(r.calls.toasts.some(t => t.includes('فتح واتساب فقط')), 'cancel names the fallback button');
  await r.api.waOpenFallbackNow();
  assert.equal(r.calls.save, 1);
  assert.deepEqual(r.calls.invoke, [['open_whatsapp', 'https://wa.me/201012345678?text=x']],
    'fallback button opens WhatsApp after saving the PDF');
  r = await run({ share: 'fail', canShare: true });
  await r.api.waOpenNow();
  assert.equal(r.calls.invoke.length, 1, 'share failure falls through to WhatsApp');
  r = await run({ share: null, canShare: false });
  await r.api.waOpenNow();
  assert.equal(r.calls.invoke.length, 1, 'no share API: WhatsApp opens directly');
});

test('custody report: only new / deduct / in-car, in owner order', () => {
  const txtFn = seg('function custodyReportText(o){', '/*CUSTODY-CORE-END*/');
  const htmlFn = seg('function custodyReportHtml(dl,cutoff,comp,now){', 'async function custodyRenderPage()');
  for (const fn of [txtFn, htmlFn]) {
    const iNew = fn.indexOf('البضاعة الجديدة المحمّلة اليوم');
    const iDed = fn.indexOf('خصم من العهدة اليوم (بدون فاتورة)');
    const iCar = fn.indexOf('اللي في العربية دلوقتي');
    assert.ok(iNew >= 0 && iNew < iDed && iDed < iCar, 'owner order');
    for (const gone of ['البضاعة القديمة', 'تسويات اليوم', 'تالف/عينة في العربية', 'زيادة مرفوضة'])
      assert.ok(!fn.includes(gone), 'no extra section: ' + gone);
  }
});

test('overdue counts from last invoice: new invoice resets, 30 means >30 to infinity', () => {
  const n2 = v => { const x = Number(v); if (!Number.isFinite(x)) return 0;
    return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100; };
  const isoDate = v => { if (!v) return null; const s = String(v).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3])
      ? s.slice(0, 10) : null; };
  const retNet = r => { const t = n2(r && r.total);
    return n2(t - Math.min(Math.max(n2(r && r.cashRefunded), 0), t)); };
  const adjNet = a => { const v = n2(a && a.amount); if (!a) return 0;
    if (a.kind === 'reversal') return a.reversalOrigKind === 'increase' ? v : n2(-v);
    return a.kind === 'increase' ? n2(-v) : v; };
  const core = html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
  const { acctAging } = new Function('n2', 'isoDate', 'retNet', 'adjNet',
    core + ';return {acctAging};')(n2, isoDate, retNet, adjNet);
  const inv = (id, clientId, date, net, paid = 0, x = {}) =>
    ({ id, num: id, clientId, date, items: [], net, paid, ...x });
  const book = {
    clients: [
      { id: 1, name: 'قديم', route: 'خط أ', delegateId: 7 },
      { id: 2, name: 'جدد', route: 'خط ب', delegateId: 7 },
      { id: 3, name: 'حد بالضبط', route: 'خط أ', delegateId: 7 },
      { id: 4, name: 'افتتاحي فقط', route: 'خط ج', delegateId: 7 },
    ],
    delegates: [], products: [], returns: [], adjustments: [], collections: [],
    invoices: [
      inv(1, 1, '2026-01-01', 1000),                 // 200 days before asOf
      inv(2, 2, '2026-01-01', 1000),                 // old debt…
      inv(3, 2, '2026-07-19', 100),                  // …but new invoice yesterday: reset
      inv(4, 3, '2026-06-20', 500),                  // exactly 30 days before asOf
    ],
    openings: [{ id: 1, openingType: 'client', clientId: 4, date: '2026-01-01', amount: 400 }],
  };
  const a30 = acctAging(book, '2026-07-20', 30);
  const by = id => a30.rows.find(r => r.clientId === id);
  assert.equal(by(1).daysSinceLastInvoice, 200);
  assert.equal(by(1).overdue, true, 'more than 30, no upper bound');
  assert.equal(by(2).daysSinceLastInvoice, 1, 'new invoice resets count to 0,1,2');
  assert.equal(by(2).overdue, false, 'old open debt does not override the reset');
  assert.equal(by(3).daysSinceLastInvoice, 30);
  assert.equal(by(3).overdue, false, 'exactly 30 is not more than 30');
  assert.equal(by(4).lastInvoice, null);
  assert.equal(by(4).overdue, true, 'no-invoice opening debt still named, never hidden');
  assert.deepEqual(a30.overdueRows.map(r => r.clientId).sort(), [1, 4]);
  const a60 = acctAging(book, '2026-07-20', 60);
  assert.equal(a60.rows.find(r => r.clientId === 1).overdue, true, '60 means >60 to infinity');
  // report surface: total + detailed names + route + last activity by default
  const gen = seg('async function genOverdue(){', 'function printOverdueRep()');
  for (const frag of ['إجمالي المتأخرات', '<th>خط السير</th>', '<th>آخر فاتورة</th>',
    '<th>منذ آخر فاتورة (أيام)</th>', '<th>آخر نشاط</th>', 'overdueTotal'])
    assert.ok(gen.includes(frag), 'overdue report carries ' + frag);
  assert.ok(!html.includes('data-args-change=\'["genOverdue","rOverdueOut"]\''),
    'route/last activity are default columns, not optional checkboxes');
});

test('tasks: auto-delete 3 days after due, newest top, delete button top-left', async () => {
  assert.match(html, /REM_KEEP_MS=3\*86400000/);
  assert.match(html, /function remExpired\(r,now\)\{ return !!r&&Number\.isFinite\(r\.at\)&&\(r\.at\+REM_KEEP_MS\)<=now; \}/);
  const load = seg('async function remLoad(){', 'function remBadge(){');
  assert.match(load, /idbDel\('reminders',r\.id\)/, 'expired notes deleted from store');
  assert.match(load, /notifyClose\('reminder-'\+r\.id\)/, 'their notification closed too');
  assert.match(html, /sort\(\(a,b\)=>\(\(b\.createdAt\|\|b\.at\)-\(a\.createdAt\|\|a\.at\)\)\|\|\(b\.at-a\.at\)\)/,
    'newest on top');
  assert.match(html, /\.rem-del\{position:absolute;top:10px;left:48px;/, 'delete button top-left');
  const render = seg('function tasksRender(){', 'async function tasksOpen(){');
  assert.match(render, /class="rem-del"[^>]*data-fn-click="tasksDelete"/);
  assert.equal((render.match(/tasksDelete/g) || []).length, 1, 'one delete button per note');
  // behaviour: run the shipped remExpired + tasksDelete against stubs
  const src = seg('function remNorm(r){', 'function remDueList(')
    + seg('function remExpired(', 'function remBadge(){')
    + seg('async function tasksDelete(id){', 'let _remChecking=false;');
  const deleted = [], closed = [];
  const api = new Function('idbAll', 'idbDel', 'notifyClose', 'remBadge', 'tasksNew',
    'tasksRender', 'showToast',
    'let REM_LIST=[],REM_EDIT_ID=null;const REM_KEEP_MS=3*86400000;'
    + src + ';return {remExpired,remLoad,tasksDelete,setList:v=>{REM_LIST=v},getList:()=>REM_LIST};')(
    async () => [
      { id: 'old', text: 'منتهية', at: Date.now() - 4 * 86400000, done: false, color: 0, createdAt: 1 },
      { id: 'edge', text: 'ثلاثة أيام بالضبط', at: Date.now() - 3 * 86400000, done: true, color: 0, createdAt: 2 },
      { id: 'live', text: 'لسه', at: Date.now() - 2 * 86400000, done: false, color: 0, createdAt: 3 },
    ],
    async (store, id) => { deleted.push([store, id]); },
    k => closed.push(k), () => {}, () => {}, () => {}, () => {});
  const list = await api.remLoad();
  assert.deepEqual(list.map(r => r.id), ['live'], 'due+3d auto-deleted, due+2d kept');
  assert.deepEqual(deleted.map(d => d[1]).sort(), ['edge', 'old']);
  assert.ok(closed.includes('reminder-old') && closed.includes('reminder-edge'));
  deleted.length = 0;
  api.setList(list);
  await api.tasksDelete('live');
  assert.ok(deleted.some(d => d[0] === 'reminders' && d[1] === 'live'), 'manual delete button removes the note');
});
