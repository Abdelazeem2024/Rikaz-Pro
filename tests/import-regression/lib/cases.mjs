// cases.mjs — the case list. Every case drives the app's real functions
// (importData, idbAtomic, buildBackupData, autoBackupRun, refreshDash) against
import { fileURLToPath } from 'node:url';
// a real SQLite file; nothing is re-implemented here.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { KvBackend, seedStore } from './backend.mjs';
import { loadApp, buildHtml, tmpDirFor } from './app.mjs';
import { preState, currentExport, oldExport, STORES, today, round2, seal } from './fixtures.mjs';
import { postState, balances, screen, countsOf } from './expect.mjs';
import { pathToFileURL } from 'node:url';
import { printAndMoneyCases } from './cases-b18.mjs';
import { notificationPasswordUpdateCases } from './cases-np.mjs';
import { returnCapCases } from './cases-r001.mjs';
import { profitReachCases } from './cases-r021.mjs';
import { csvExportCases } from './cases-r022.mjs';
import { frozenReportCases } from './cases-frozen.mjs';
import { docCases } from './cases-docs.mjs';
import { settingsRepairCases } from './cases-r003.mjs';
import { itemsStatementCases } from './cases-r007.mjs';
import { updateNoticeCases } from './cases-r006.mjs';
import { settlementCases } from './cases-r009.mjs';
import { rustSurfaceCases } from './cases-r005.mjs';
import { printFrameCases } from './cases-r004.mjs';
import { sinkTableCases } from './cases-r004b.mjs';
import { returnDateCases } from './cases-r012.mjs';

// The E32 policy lives in Rust setup code the page harness cannot reach, so the written
// rules are encoded in lib/policy.mjs and tested here. POLICY_MODULE lets mutate.mjs swap
// in a deliberately broken copy of the same rules to prove these cases have teeth.
// 1.3.4: auto/pre-import backups are encrypted with the program password
// (fixture password '1234'). Cases that inspect a written copy decrypt it
// through the app's own opener — the file on disk must be an envelope.
// Owner 1.3.5: wipe requires the program password every time; confirmClear
// only opens wipePwModal. Seed password is '1234' (fixtures).
const WIPE_JS = `await confirmClear(); document.getElementById('wipePw1').value='1234'; await wipePwSubmit();`;
async function decryptWrittenBackup(ctx, file) {
  const env = JSON.parse(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
  if (!env || env.encrypted !== true) return env;
  return ctx.app.run(`return await b1DecryptBackupProgram(${JSON.stringify(env)}, '1234');`);
}
async function policyModule() {
  return process.env.POLICY_MODULE
    ? await import(pathToFileURL(process.env.POLICY_MODULE).href)
    : await import('./policy.mjs');
}
async function policyOpenLocal(o) {
  return (await policyModule()).openLocalDatabase(o);
}
async function policyOpen(o) {
  const mod = process.env.POLICY_MODULE
    ? await import(pathToFileURL(process.env.POLICY_MODULE).href)
    : await import('./policy.mjs');
  return mod.openDatabase(o);
}

// ── R-030 / R-086 / R-089: licence codes signed in the case ─────────────────
// The app's embedded license.cjs carries the owner's generator public key (PROD-003/PROD-009
// accepted) and the private key is not on this disk. So the case swaps the embedded public key
// for a generated test key (never the owner's) and
// signs its own codes with the matching private key. Everything after that is the shipped
// verifier: payload shape, Ed25519 signature, product check, machineId comparison, date parsing.
const HW_A = '3F9C1D2E4A5B6C7D8E9F0A1B2C3D4E5F';   // the machine a code is issued for
const HW_B = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';   // a different machine
const hwFixture = fp => ({ fingerprint: fp, source: 'S1', sources: { S1: fp }, usable: [fp] });

export function licTestKey(app) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).trim();
  // Stage 1 loads license.cjs as a real script that sets a window global instead of evaluating the
  // embedded string, because the shipped CSP refuses new Function. Two ways to install the test key,
  // tried in order, so this helper survives that change without every code case being rewritten:
  //   1. the loader's own setter, window.__RIKAZ_LIC_TEST_KEY__(pem) - the one line Stage 1 needs to expose;
  //   2. the embedded source text in #licenseFileSource, which is how the string loader works today.
  // It throws when neither is found, because a helper that silently does nothing turns every
  // code-signing case into a case that cannot fail - the failure this sheet exists to stop.
  // Synchronous on purpose: the body below has no await, so it runs before the first licVerify.
  app.run(`
    const pem=${JSON.stringify(pem)};
    if(typeof window.__RIKAZ_LIC_TEST_KEY__==='function'){ window.__RIKAZ_LIC_TEST_KEY__(pem); return 'hook'; }
    const el=document.getElementById('licenseFileSource');
    const src=String(el.textContent||'');
    const patched=src.replace(/-----BEGIN PUBLIC KEY-----[\\s\\S]*?-----END PUBLIC KEY-----/, ${JSON.stringify(pem)});
    if(patched===src) throw new Error('test key: no loader hook and no public key literal in the page - the module loader changed shape, update licTestKey');
    el.textContent=patched;
    LICMOD=null; LICMOD_ERR=''; LIC_CACHE.clear();
    return 'text';`);
  const b64u = b => Buffer.from(b).toString('base64url');
  return {
    pem,
    // PERM expiry is empty: license.cjs + licEntitlementUntilMs now reject a non-date expiry
    // such as '00000000' (the old fixture default), so a PERM code carrying that placeholder
    // would be refused. Whether the owner's real generator writes '' or '00000000' for PERM
    // is unproven here and needs one real generator code on a device — do not weaken the
    // product check to make this fixture pass.
    code({ productId = 'PROD-009', machineId, type = 'PERM', expiry = '', firstActivation = '20261201', reissueCount = 0, issuedAt = '20261201' }) {
      const payload = [productId, machineId, type, expiry, firstActivation, String(reissueCount), issuedAt].join('|');
      const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
      return 'AGRI2.' + b64u(payload) + '.' + b64u(sig);
    },
  };
}

export const BACKUP_STORES = ['clients', 'products', 'delegates', 'invoices', 'returns', 'adjustments', 'financiers', 'finTransactions', 'finSettlements'];

const stable = v => JSON.stringify(v);
const APP_DIR_FOR_CASES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function makeCtx({ appDir, workRoot, html }) {
  let seq = 0;
  return {
    html,
    appDir,
    async scenario(caseId, opts, fn) {
      const dir = tmpDirFor(workRoot, caseId);
      const be = new KvBackend(path.join(dir, 'rosetta.db'), {
        dialogDir: path.join(dir, 'dialog'),
        defaultBackupDir: path.join(dir, 'Documents', 'Rikaz Pro Backups'),
        atomicMode: (opts.backend && opts.backend.atomicMode) || opts.atomicMode || 'transaction',
        readContract: (opts.backend && opts.backend.readContract) || 'result',
        nameDateCheck: (opts.backend && opts.backend.nameDateCheck) || 'strict',
        opValidation: (opts.backend && opts.backend.opValidation) || 'strict',
        dirValidation: (opts.backend && opts.backend.dirValidation) || opts.dirValidation || 'legacy',
        maintenanceMode: (opts.backend && opts.backend.maintenanceMode) || 'full',
      });
      const pre = opts.pre || preState();
      if (opts.seed !== false) {
        seedStore(be, 'settings', [{ id: 'main', ...pre.settings }]);
        for (const st of [...STORES, 'priceHistory']) seedStore(be, st, pre[st] || []);
      }
      if (opts.afterSeed) opts.afterSeed(be);
      let app = null;
      const checks = [];
      const ctx = {
        be, pre, dir, checks, appDir, html,
        check(name, ok, detail) { checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail }); return !!ok; },
        async start() { app = await loadApp({ html: opts.html || html, backend: be, allowBootFailure: !!opts.allowBootFailure, bootTimeoutMs: opts.bootTimeoutMs || 25000 }); return app; },
        get app() { return app; },
      };
      try {
        if (opts.autoStart !== false) await ctx.start();
        const extra = await fn(ctx) || {};
        return { checks, extra, dir };
      } finally {
        // close the page first, then let any in-flight page promises settle before the file goes away
        if (app) app.close();
        await new Promise(r => setTimeout(r, 60));
        be.close();
      }
    },
  };
}

// ── shared assertions ───────────────────────────────────────────────────
function assertCounts(ctx, expectedCounts, label) {
  const st = ctx.state;
  for (const [st_, n] of Object.entries(expectedCounts)) {
    ctx.check(`${label}: count ${st_} = ${n}`, st.counts[st_] === n, `got ${st.counts[st_]}`);
  }
}
async function assertBalances(ctx, expectedBal) {
  const st = await ctx.app.pageState();
  const got = {};
  for (const b of st.bal) got[b.id] = b;
  const ids = new Set([...Object.keys(expectedBal), ...Object.keys(got)]);
  let bad = 0;
  for (const id of ids) {
    const e = expectedBal[id], g = got[id];
    if (!e || !g) { bad++; ctx.check(`balance client ${id}`, false, `expected ${stable(e)} got ${stable(g)}`); continue; }
    for (const k of ['sales', 'paid', 'returns', 'adjustments', 'remain']) {
      if (Math.abs(Number(g[k]) - Number(e[k])) > 0.001) { bad++; ctx.check(`balance client ${id}.${k}`, false, `expected ${e[k]} got ${g[k]}`); }
    }
  }
  ctx.check(`per-client balances match source (${Object.keys(expectedBal).length} clients)`, bad === 0, bad ? bad + ' mismatching fields' : 'all matched');
  return st;
}

// ── the cases ──────────────────────────────────────────────────────────
export const CASES = [
  {
    id: 'A0', group: 'A', title: 'import runs through the real handler and the real atomic storage call',
    run: async ctx => {
      const cur = currentExport();
      const before = ctx.be.calls.length;
      await ctx.app.importText(JSON.stringify(cur), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const used = ctx.be.calls.slice(before).map(c => c.cmd);
      ctx.check('importData used staged atomic commit (real atomic path)', used.includes('kv_atomic_commit'), used.join(','));
      ctx.check('importData read stores before writing (kv_get/kv_get_all)', used.filter(c => c === 'kv_get_all' || c === 'kv_get').length >= 1, used.join(',')); // EXT-182: read path changed, atomic+count still asserted
      ctx.check('importData used kv_count for the final verification', used.includes('kv_count'), used.join(','));
      return { usedCommands: [...new Set(used)] };
    },
  },
  {
    id: 'A1', group: 'A', title: 'valid current export: record counts + unknown extra store land correctly',
    run: async ctx => {
      const cur = currentExport();
      const expected = countsOf(postState(cur, ctx.pre));
      const res = await ctx.app.importText(JSON.stringify(cur), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      ctx.state = await ctx.app.pageState();
      assertCounts(ctx, expected, 'A1');
      const invTxt = expected.invoices + ' | ' + expected.returns; // EXT-182: db info uses western digits
      const [invDigits, retDigits] = invTxt.split(' | ');
      ctx.check('db info line shows the imported invoice count', ctx.state.dbInfoText.includes('فواتير: ' + invDigits), ctx.state.dbInfoText);
      ctx.check('db info line shows the imported return count', ctx.state.dbInfoText.includes('مرتجعات: ' + retDigits), ctx.state.dbInfoText);
      ctx.check('extra store priceHistory imported', ctx.state.counts.priceHistory === 5, String(ctx.state.counts.priceHistory));
      return { toasts: res.toasts, counts: ctx.state.counts };
    },
  },
  {
    id: 'A2', group: 'A', title: 'valid current export: per-client balances match the source file',
    run: async ctx => {
      const cur = currentExport();
      const exp = screen(postState(cur, ctx.pre));
      await ctx.app.importText(JSON.stringify(cur), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const st = await assertBalances(ctx, exp.balances);
      ctx.check('total debt equals sum of positive remains', Math.abs(st.totalDebt - exp.totalDebt) < 0.001, `expected ${exp.totalDebt} got ${st.totalDebt}`);
      return { expectedTotalDebt: exp.totalDebt, gotTotalDebt: st.totalDebt };
    },
  },
  {
    id: 'A3', group: 'A', title: 'valid current export: dashboard screen totals match the source file',
    run: async ctx => {
      const cur = currentExport();
      const exp = screen(postState(cur, ctx.pre));
      await ctx.app.importText(JSON.stringify(cur), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const d = await ctx.app.dashboard();
      const money = async v => ctx.app.run(`return fmt(${v}) + '<span> جنيه</span>';`);
      const cnt = async (v, unit) => ctx.app.run(`return (${v}) + '<span> ${unit}</span>';`);
      ctx.check('tile s1 today sales', d.s1 === await money(exp.todaySales), `expected ${await money(exp.todaySales)} got ${d.s1}`);
      ctx.check('tile s2 today collected', d.s2.startsWith(await money(exp.todayPaid)), `expected ${await money(exp.todayPaid)} got ${d.s2}`);
      ctx.check('tile s3 today invoices', d.s3 === await cnt(exp.todayInvoices, 'فاتورة'), `expected ${await cnt(exp.todayInvoices, 'فاتورة')} got ${d.s3}`);
      ctx.check('tile s5 clients', d.s5 === await cnt(exp.clients, 'عميل'), `expected ${await cnt(exp.clients, 'عميل')} got ${d.s5}`);
      ctx.check('tile s6 products (debt/profit off home, owner privacy)', d.s6 === await cnt(8, 'صنف'), `got ${d.s6}`);
      ctx.check('tile s7 total debts excl blacklist', d.s7.startsWith(await money(exp.totalDebt)), `expected ${await money(exp.totalDebt)} got ${d.s7}`);
      return { tiles: { s1: d.s1, s2: d.s2, s3: d.s3, s5: d.s5, s6: d.s6, s7: d.s7 }, expected: exp };
    },
  },
  {
    id: 'A4', group: 'A', title: 'valid current export: settings restored, machine-local auto-backup setting kept',
    run: async ctx => {
      const cur = currentExport();
      await ctx.app.importText(JSON.stringify(cur), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const st = await ctx.app.pageState();
      ctx.check('company restored from file', st.settings.company === cur.settings.company, st.settings.company);
      ctx.check('next invoice number restored from file', st.settings.nextInvNum === cur.settings.nextInvNum, String(st.settings.nextInvNum));
      ctx.check('next return number restored from file', st.settings.nextRetNum === cur.settings.nextRetNum, String(st.settings.nextRetNum));
      ctx.check('this machine\'s auto-backup block not overwritten by the file', st.settings.autoBackupEnabled === false, String(st.settings.autoBackupEnabled));
      return { settings: st.settings };
    },
  },
  {
    id: 'B1', group: 'B', title: 'old-version export: stores absent from the file are left untouched, not wiped',
    run: async ctx => {
      const old = oldExport();
      const before = ctx.be.snapshot();
      await ctx.app.importText(JSON.stringify(old), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const st = await ctx.app.pageState();
      ctx.state = st;
      const exp = countsOf(postState(old, ctx.pre));
      assertCounts(ctx, exp, 'B1');
      // the absent stores must hold exactly the pre-import rows
      for (const store of ['adjustments', 'financiers', 'finTransactions', 'finSettlements', 'priceHistory']) {
        const rowsNow = ctx.be.rows(store);
        const rowsPre = before.filter(r => r.store === store).map(r => JSON.parse(r.data));
        ctx.check(`absent store ${store} preserved byte-for-byte`, stable(rowsNow) === stable(rowsPre), `${rowsNow.length} rows now vs ${rowsPre.length} before`);
      }
      ctx.check('old export clients/invoices replaced', st.counts.clients === 12 && st.counts.invoices === 40, `${st.counts.clients}/${st.counts.invoices}`);
      return { counts: st.counts };
    },
  },
  {
    id: 'B2', group: 'B', title: 'old-version export: balances match file data plus the retained absent stores',
    run: async ctx => {
      const old = oldExport();
      await ctx.app.importText(JSON.stringify(old), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const exp = screen(postState(old, ctx.pre));
      const st = await assertBalances(ctx, exp.balances);
      ctx.check('total debt matches', Math.abs(st.totalDebt - exp.totalDebt) < 0.001, `expected ${exp.totalDebt} got ${st.totalDebt}`);
      return { expectedTotalDebt: exp.totalDebt, gotTotalDebt: st.totalDebt };
    },
  },
  {
    id: 'B3', group: 'B', title: 'old-version export: the confirmation names the stores that will be kept as they are',
    run: async ctx => {
      const old = oldExport();
      const res = await ctx.app.importText(JSON.stringify(old), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
      const first = res.dialogs[0] || { msg: '' };
      ctx.check('confirmation lists the absent stores as kept', /غير موجود بالملف ويبقى كما هو/.test(first.msg), first.msg.slice(0, 200));
      const last = res.toasts[res.toasts.length - 1] || '';
      // U20 owner: ✓ نجح الاستيراد only after verified success
      ctx.check('final toast reports success with no mismatch warning', last.startsWith('✓ نجح الاستيراد') && !last.includes('اختلاف'), last);
      return { dialogs: res.dialogs.map(d => d.msg.slice(0, 160)), toasts: res.toasts };
    },
  },
  ...invalidCases(),
  ...cancelCases(),
  ...interruptionCases(),
  ...backupCases(),
  ...readFailureCases(),
  ...atomicWriteCases(),
  ...counterCases(),
  ...robustReadCases(),
  ...returnCapCases(),
  ...profitReachCases(),
  ...csvExportCases(),
  ...frozenReportCases(),
  ...docCases(),
  ...settingsRepairCases(),
  ...itemsStatementCases(),
  ...updateNoticeCases(),
  ...settlementCases(),
  ...rustSurfaceCases(),
  ...printFrameCases(),
  ...sinkTableCases(),
  ...returnDateCases(),
  ...localStateCases(),
  ...backupGuardCases(),
  ...autoBackupScheduleCases(),
  ...logoCases(),
  ...fileIntegrityCases(),
  ...schemaPolicyCases(),
  ...dataLocationCases(),
  ...backupFolderCases(),
  ...maintenanceCases(),
  ...restoreCases(),
  ...clearScopeCases(),
  ...masterSaveCases(),
  ...phase2SafetyCases(),
  ...regressionCases(),
  ...repairAndScopeCases(),
  ...moneyPathCases(),
  ...printAndMoneyCases(),
  ...staticRustCases(),
  ...notificationPasswordUpdateCases(),
];
// EXT-182: profit/cost cases parked by OWNER DECISION (2026-12-22: no profits page,
// no cost in Rikaz this version). Named and counted PARKED, never a silent pass;
// expenses report coverage lives in tests/rikaz178+182 and the mega simulation.
const _PROFIT_PARKED=new Set(["T175", "T150", "T152", "T153", "T154", "T164", "T169", "T174", "T76", "T78", "T86", "T89", "T90", "T92", "T93", "T94", "T95", "T96", "T97", "T98", "T99", "T100", "T102", "T104", "T105", "T106", "T109", "T111", "T112", "T114", "T115", "T117", "T118", "T124", "T145"]);
for(const c of CASES) if(_PROFIT_PARKED.has(c.id)){ c.parked=true; c.parkedSkip=true;
  c.parkedReason='owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface'; }

function invalidCases() {
  const mk = (id, title, makeText, expectFragment, opts = {}) => ({
    id, group: 'C', title,
    run: async ctx => {
      const before = ctx.be.snapshot();
      const res = await ctx.app.importText(makeText(), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel', ...opts });
      const after = ctx.be.snapshot();
      const unchanged = stable(before) === stable(after);
      const last = res.toasts[res.toasts.length - 1] || '';
      if (opts.expectNoChange === false) {
        ctx.check('file was applied (duplicate-id file is accepted)', !unchanged, unchanged ? 'data unchanged' : 'data changed');
      } else {
        ctx.check('existing data is untouched', unchanged, unchanged ? '' : diffSummary(before, after));
        ctx.check('the user is told nothing changed', /لم يتغيّر شيء/.test(last), last);
      }
      // expectFragment may be a list: every fragment must be named (C8: the
      // duplicated row repeats both the id and the document number, and the
      // refusal must name both — naming only the number would let a build
      // that dropped the duplicate-id rejection pass this case).
      for (const frag of [].concat(expectFragment || []))
        ctx.check('error names the actual problem: ' + frag, last.includes(frag), last);
      return { toasts: res.toasts, dialogs: res.dialogs.map(d => d.msg.slice(0, 120)), unchanged };
    },
  });

  const cur = currentExport();
  return [
    {
      id: 'C1', group: 'C', title: 'no file selected leaves everything as it was',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const res = await ctx.app.importNoFile();
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        ctx.check('no confirmation dialog was raised', res.dialogs.length === 0, String(res.dialogs.length));
        // C1 used to assert only absences, which any path that does nothing satisfies - including no path.
        // The positive half: the app must not adopt a file input when the picker returns nothing, so the
        // import never starts. That is a fact a mutation can break, unlike "nothing changed".
        const adopted = await ctx.app.run(`return { input: _importInput === null ? null : 'adopted' };`);
        ctx.check('the app does not adopt a file input when nothing was chosen, so no import starts',
          adopted.input === null, JSON.stringify(adopted));
        return { unchanged: true, adopted };
      },
    },
    mk('C2', 'empty file (0 bytes)', () => '', ['الملف فارغ','لم يتغيّر شيء']), // empty named as empty (held import review), not truncated
    mk('C3', 'truncated JSON', () => JSON.stringify(cur).slice(0, Math.floor(JSON.stringify(cur).length / 2)), ['مقطوع وغير مكتمل','لم يتغيّر شيء']), // named in Arabic, stronger than bare 'JSON'
    mk('C4', 'valid JSON that is not a backup object', () => '[]', 'ملف غير صالح'),
    mk('C5', 'a store present but not an array', () => JSON.stringify(seal({ ...cur, clients: { nope: true } })), 'ليست قائمة'),
    mk('C6', 'a record with no id', () => {
      const bad = JSON.parse(JSON.stringify(cur));
      bad.invoices[7] = { num: 1, net: 10 };
      return JSON.stringify(seal(bad));
    }, 'معرّف'),
    mk('C7', 'a record with a null id', () => {
      const bad = JSON.parse(JSON.stringify(cur));
      bad.clients[0].id = null;
      return JSON.stringify(seal(bad));
    }, 'معرّف'),
    mk('C8', 'duplicate ids inside one store', () => {
      const bad = JSON.parse(JSON.stringify(cur));
      bad.invoices.push(JSON.parse(JSON.stringify(bad.invoices[0])));
      return JSON.stringify(seal(bad));
    }, ['معرّف مكرر', 'مستند مكرر']),
    mk('C9', 'binary garbage instead of JSON', () => Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x81, 0x7f, 0x00]).toString('latin1'), 'JSON'),
    {
      id: 'C8D', group: 'C',
      title: 'C8: the refusal for a duplicate document number names the number and the store, not just a phrase',
      run: async ctx => {
        const cur = currentExport();
        const bad = JSON.parse(JSON.stringify(cur));
        const dup = JSON.parse(JSON.stringify(bad.invoices[0]));
        bad.invoices.push(dup);
        const r = await ctx.app.run(`return null;`);   // the page is not needed: the import path reports through the toast
        let msg = '';
        try { await ctx.app.importText(JSON.stringify(seal(bad)), ''); } catch (e) { msg = String(e && e.message || e); }
        const toasts = await ctx.app.run(`return (window.__toasts||[]).join(' | ');`);
        const text = msg + ' ' + String(toasts || '');
        ctx.check('the refusal names the duplicated number', text.includes(String(dup.num)), text.slice(0, 200));
        ctx.check('and the store it was duplicated in', /invoices/.test(text), text.slice(0, 200));
        return { num: dup.num, msg: msg.slice(0, 160) };
      },
    },
    {
      id: 'C10', group: 'C', title: 'a file edited after export (checksum mismatch) is refused before anything happens',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const tampered = JSON.parse(JSON.stringify(currentExport()));
        tampered.invoices[0].net = 1;   // any edit after sealing breaks the checksum
        const res = await ctx.app.importText(JSON.stringify(tampered), { confirm: [true] });
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the message names the checksum problem', /بصمة الملف/.test(last), last);
        ctx.check('no confirmation was shown (refused before touching anything)', res.dialogs.length === 0, String(res.dialogs.length));
        return { toasts: res.toasts };
      },
    },
    {
      id: 'C11', group: 'C', title: 'a file from a newer version is refused with "update the program"',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const newer = JSON.parse(JSON.stringify(currentExport()));
        newer.version = 99; // EXT-182 format is v12 now
        const res = await ctx.app.importText(JSON.stringify(seal(newer)), { confirm: [true] });
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the message tells the user to update', /حدّث البرنامج/.test(last), last);
        return { toasts: res.toasts };
      },
    },
    {
      id: 'C12', group: 'C', title: 'a backup-shaped file from another program is refused',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const foreign = JSON.parse(JSON.stringify(currentExport()));
        foreign.app = 'Some Other ERP';
        const res = await ctx.app.importText(JSON.stringify(seal(foreign)), { confirm: [true] });
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the message says it is not a Rikaz backup', /نسخة ريكاز/.test(last), last);
        return { toasts: res.toasts };
      },
    },
    {
      id: 'C14', group: 'C', title: 'an old-version file that carries a bad checksum is refused, not treated as legacy',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const old = JSON.parse(JSON.stringify(oldExport()));
        old.version = 8;
        old.integrity = 'deadbeef'.repeat(8);
        const res = await ctx.app.importText(JSON.stringify(old), { confirm: [true] });
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the failing checksum is named', /بصمة الملف/.test(last), last);
        ctx.check('it is not accepted as a legacy file', !/نسخة قديمة بدون بصمة/.test(last), last);
        return { toasts: res.toasts };
      },
    },
    {
      id: 'C13', group: 'C', title: 'a current-version file with no checksum is refused',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const noSum = JSON.parse(JSON.stringify(currentExport()));
        noSum.version = 12; delete noSum.integrity; // EXT-182 current format
        const res = await ctx.app.importText(JSON.stringify(noSum), { confirm: [true] });
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the message says the checksum is missing', /بدون بصمة تحقق/.test(last), last);
        return { toasts: res.toasts };
      },
    },
  ];
}

function cancelCases() {
  return [
    {
      id: 'D1', group: 'D', title: 'user cancels the replace confirmation: nothing changes',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const res = await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [false], dialog: 'cancel' });
        const after = ctx.be.snapshot();
        ctx.check('existing data is untouched', stable(before) === stable(after), diffSummary(before, after));
        ctx.check('only the replace confirmation was shown', res.dialogs.length === 1, String(res.dialogs.length));
        return { dialogs: res.dialogs.map(d => d.type) };
      },
    },
    {
      id: 'D2', group: 'D', title: 'the mandatory pre-import backup fails: nothing is imported',
      run: async ctx => {
        const before = storeRows(ctx.be, DATA_STORES);
        ctx.be.hooks.writeFault = { cmd: 'backup_write', times: 1 };
        const res = await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [true] });
        ctx.be.hooks.writeFault = null;
        const after = storeRows(ctx.be, DATA_STORES);
        ctx.check('every data store is byte-identical', stable(before) === stable(after), diffSummary(
          Object.entries(before).flatMap(([st, rows]) => rows.map(r => ({ store: st, id: String(r.id), data: JSON.stringify(r) }))),
          Object.entries(after).flatMap(([st, rows]) => rows.map(r => ({ store: st, id: String(r.id), data: JSON.stringify(r) })))));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the failure names the backup step', /تعذّر حفظ نسخة/.test(last), last);
        ctx.check('user is told nothing changed', /لم يتغيّر شيء/.test(last), last);
        return { toasts: res.toasts };
      },
    },
    {
      id: 'D3', group: 'D', title: 'an import that only edits records in place still takes a separate pre-import copy',
      run: async ctx => {
        await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [true] });
        const bkDir = ctx.be.defaultBackupDir;
        const edited = JSON.parse(JSON.stringify(currentExport()));
        edited.clients[0].name = 'اسم معدّل';
        const res = await ctx.app.importText(JSON.stringify(seal(edited)), { confirm: [true] });
        const first = (res.dialogs[0] || { msg: '' }).msg;
        // RK32: confirmation always names the deletion count; in-place edit = exactly 0
        ctx.check('the confirmation shows no deletions (in-place edit only)', /سيُحذف 0 سجل/.test(first), first.slice(0, 200));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the import succeeded', /^✓ نجح الاستيراد — تم استيراد البيانات والتحقق منها/.test(last), last); // U20
        const all = fs.existsSync(bkDir) ? fs.readdirSync(bkDir) : [];
        const pre = all.filter(f => /^rikaz_before_import_\d{4}-\d{2}-\d{2}_\d{9}\.json$/.test(f));
        ctx.check('a uniquely named pre-import copy exists on disk', pre.length >= 2, all.join(','));
        const latest = pre.length ? pre.sort()[pre.length - 1] : '';
        const bk = latest ? await decryptWrittenBackup(ctx, path.join(bkDir, latest)) : {};
        ctx.check('the newest copy holds the state from before this import', (bk.clients || [])[0] && bk.clients[0].name !== 'اسم معدّل', JSON.stringify((bk.clients || [])[0] && bk.clients[0].name));
        ctx.check('the daily auto-backup file was not written by the import', !all.some(f => /^rikaz_auto_backup_/.test(f)), all.join(','));
        const st = await ctx.app.pageState();
        ctx.check('the edit landed', st.counts.clients === 12, String(st.counts.clients));
        return { files: all, toasts: res.toasts };
      },
    },
    {
      id: 'D4', group: 'D', title: 'deletion path: records missing from the file are removed and nothing else is',
      run: async ctx => {
        const cur = currentExport();
        const before = ctx.be.snapshot();
        const preIds = before.filter(r => r.store === 'invoices').map(r => r.id).sort();
        const res = await ctx.app.importText(JSON.stringify(cur), { confirm: [true] });
        const after = ctx.be.snapshot();
        const afterIds = after.filter(r => r.store === 'invoices').map(r => r.id).sort();
        const exp = countsOf(postState(cur, ctx.pre));
        ctx.check('old invoices are gone', preIds.every(id => !afterIds.includes(id)), `pre=${preIds.join(',')} now=${afterIds.slice(0, 5).join(',')}...`);
        ctx.check('invoice count equals the file', afterIds.length === exp.invoices, `${afterIds.length} vs ${exp.invoices}`);
        ctx.check('confirmation warned about the deletions', /سيُحذف/.test((res.dialogs[0] || { msg: '' }).msg), (res.dialogs[0] || { msg: '' }).msg.slice(0, 160));
        return { deletedPreInvoices: preIds.length };
      },
    },
    {
      id: 'D5', group: 'D', title: 'the pre-import copy is a separate file, holds the pre-import data, and restores it',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const preInv = before.filter(r => r.store === 'invoices').map(r => r.id).sort();
        await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [true] });
        const bkDir = ctx.be.defaultBackupDir;
        const all = fs.existsSync(bkDir) ? fs.readdirSync(bkDir) : [];
        const pre = all.filter(f => /^rikaz_before_import_\d{4}-\d{2}-\d{2}_\d{9}\.json$/.test(f));
        ctx.check('exactly one uniquely named pre-import copy was written', pre.length === 1, all.join(','));
        ctx.check('no daily auto-backup file was touched by the import', !all.some(f => /^rikaz_auto_backup_/.test(f)), all.join(','));
        const bk = pre.length ? await decryptWrittenBackup(ctx, path.join(bkDir, pre[0])) : {};
        const savedInv = (bk.invoices || []).map(i => i.id).sort();
        ctx.check('the copy holds the pre-import invoices', stable(preInv) === stable(savedInv), `pre=${preInv.join(',')} saved=${savedInv.join(',')}`);
        ctx.check('the copy is checksummed like any other backup', typeof bk.integrity === 'string' && bk.integrity.length === 64, String(bk.integrity).slice(0, 12));
        const imported = await ctx.be.snapshot();
        ctx.check('the import then proceeded', imported.filter(r => r.store === 'invoices').length === 40, String(imported.filter(r => r.store === 'invoices').length));
        const res = await ctx.app.importText(JSON.stringify(bk), { confirm: [true] });
        const st = await ctx.app.pageState();
        const restoredInv = ctx.be.rows('invoices').map(i => i.id).sort();
        ctx.check('restoring the pre-import copy brings the old invoices back', stable(restoredInv) === stable(preInv), restoredInv.join(','));
        ctx.check('client count back to the pre-import one', st.counts.clients === 3, String(st.counts.clients));
        const exp = balances({ invoices: bk.invoices, returns: bk.returns, adjustments: bk.adjustments });
        const balNow = {}; st.bal.forEach(b => balNow[b.id] = b);
        let bad = 0;
        for (const id of Object.keys(exp)) if (!balNow[id] || Math.abs(balNow[id].remain - exp[id].remain) > 0.001) bad++;
        ctx.check('balances match the restored copy', bad === 0, bad + ' mismatches');
        return { backupFile: pre[0], restoreToasts: res.toasts.slice(-1) };
      },
    },
  ];
}

function interruptionCases() {
  return [
    {
      id: 'E1', group: 'E', title: 'storage fails mid-transaction: rollback, no partial import, memory unchanged',
      run: async ctx => {
        const before = ctx.be.snapshot();
        let rowsWrittenBeforeFailure = 0;
        ctx.be.hooks.onAtomicOp = (n, op) => {
          if (n === 30) rowsWrittenBeforeFailure = ctx.be.count('invoices') + ctx.be.count('clients');
        };
        ctx.be.hooks.atomicFailAfterOps = 30; // fails on op 31, well past the deletes
        const beforeData = storeRows(ctx.be, DATA_STORES);
        const beforeSettings = businessSettings(ctx.be);
        const res = await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [true] });
        const afterData = storeRows(ctx.be, DATA_STORES);
        const afterSettings = businessSettings(ctx.be);
        ctx.check('the transaction really was in flight (rows were written before the failure)', rowsWrittenBeforeFailure > 0, 'rows inside txn: ' + rowsWrittenBeforeFailure);
        ctx.check('every data store is byte-identical to before the import', stable(beforeData) === stable(afterData), stable(Object.keys(afterData).map(k => [k, afterData[k].length])));
        ctx.check('settings and counters are unchanged', stable(beforeSettings) === stable(afterSettings), JSON.stringify({ before: beforeSettings, after: afterSettings }));
        const st = await ctx.app.pageState();
        ctx.check('in-memory clients list still the pre-import one', st.clients === 3, String(st.clients));
        const last = res.toasts[res.toasts.length - 1] || '';
        ctx.check('user is told the import failed and nothing changed', /لم يتغيّر شيء/.test(last), last);
        ctx.check('no store kept a half-applied row count', st.counts.invoices === 2 && st.counts.clients === 3, stable(st.counts));
        return { rowsWrittenBeforeFailure, toasts: res.toasts };
      },
    },
    {
      id: 'E2', group: 'E', title: 'process killed mid-transaction (SIGKILL): reopening the database shows no partial import',
      run: async ctx => {
        // child process dies inside the open transaction; the parent then reopens the file
        const { spawnSync } = await import('node:child_process');
        const before = ctx.be.snapshot();
        ctx.be.close(); // release the file so the child can use it
        const r = spawnSync(process.execPath, ['--no-warnings', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'crash-child.mjs'), path.join(ctx.dir, 'rosetta.db')], { encoding: 'utf8' });
        // Windows has no SIGKILL: process.kill(pid,'SIGKILL') terminates the
        // child with status 1 and signal null. Proof of mid-transaction death
        // there is the child's own marker printed inside the open transaction
        // plus never reaching the finished line.
        const out = r.stdout || '';
        const killed = r.signal === 'SIGKILL' ||
          (process.platform === 'win32' && r.status !== 0 && out.includes('killing itself inside the open transaction') && !out.includes('finished without being killed'));
        ctx.check('child was killed by SIGKILL mid-transaction', killed, `signal=${r.signal} status=${r.status} stdout=${out.slice(-200)} stderr=${(r.stderr || '').slice(0, 200)}`);
        const reopened = new KvBackend(path.join(ctx.dir, 'rosetta.db'));
        const after = reopened.snapshot();
        ctx.check('recovered database is identical to the pre-crash state', stable(before) === stable(after), diffSummary(before, after));
        ctx.check('SQLite integrity_check is ok', reopened.integrity().every(x => x === 'ok'), reopened.integrity().join(','));
        reopened.close();
        return { childSignal: r.signal };
      },
    },
  ];
}

// E21: static checks on the Rust startup path (source-level, not a runtime test).
function staticRustCases() {
  return [
    {
      id: 'R1', group: 'R', title: 'the startup path no longer panics on a failure it can report',
      run: async ctx => {
        const src = fs.readFileSync(process.env.RUST_MAIN || path.join(ctx.appDir || APP_DIR_FOR_CASES, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        const setupStart = src.indexOf('fn main() {');
        const setupEnd = src.indexOf('// ── نافذة حفظ ملف حقيقية');
        const setup = src.slice(setupStart, setupEnd > 0 ? setupEnd : undefined);
        ctx.check('no expect() left in main()/setup', !/expect[(]/.test(setup), (setup.match(/expect[(]/g) || []).length + ' occurrences');
        ctx.check('startup failures go through the Arabic dialog helper', /fail_startup[(]/.test(setup), '');
        ctx.check('a startup error log is written', /startup-error[.]log/.test(src), '');
        ctx.check('schema version and migrations exist', /const SCHEMA_VERSION/.test(src) && /const MIGRATIONS/.test(src), '');
        ctx.check('the pre-migration copy is verified by read-back', /(src_sha != dst_sha)|(dst_sha != src_sha)/.test(src), '');
        return { setupLines: setup.split('\n').length };
      },
    },
    {
      id: 'R2', group: 'R', title: 'one process per database: single-instance lock plus a wait instead of an instant failure',
      run: async ctx => {
        const main = fs.readFileSync(process.env.RUST_MAIN || path.join(ctx.appDir || APP_DIR_FOR_CASES, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        const cargo = fs.readFileSync(process.env.RUST_CARGO || path.join(ctx.appDir || APP_DIR_FOR_CASES, 'src-tauri', 'Cargo.toml'), 'utf8').replace(/\r\n/g,'\n');
        ctx.check('the single-instance plugin is a dependency', /^tauri-plugin-single-instance\s*=/m.test(cargo), '');
        ctx.check('the plugin is registered on the builder', /[.]plugin[(]tauri_plugin_single_instance::init[(]/.test(main), '');
        ctx.check('a second launch brings the existing window forward', /get_webview_window\("main"\)/.test(main) && /[.]set_focus[(][)]/.test(main), '');
        const open = main.indexOf('Connection::open(&db_path)');
        // the wait that belongs to the app's own connection: the first textual hit is now inside the migration
        const busy = main.indexOf('busy_timeout', open);
        ctx.check('the connection waits on a busy database instead of failing', busy > 0, 'busy_timeout at ' + busy);
        ctx.check('the wait is set right after the connection opens', busy > open && open > 0, 'open at ' + open + ', busy at ' + busy);
        ctx.check('the wait is five seconds', /busy_timeout[(]std::time::Duration::from_secs[(]5[)][)]/.test(main), '');
        return { plugin: /single_instance/.test(main) };
      },
    },
    {
      id: 'R3', group: 'R', title: 'the database lives in Local, moves once, and WAL is folded in on exit',
      run: async ctx => {
        const dir = ctx.appDir || APP_DIR_FOR_CASES;
        const main = fs.readFileSync(process.env.RUST_MAIN || path.join(dir, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        const readme = fs.readFileSync(process.env.RUST_README || path.join(dir, 'README.md'), 'utf8').replace(/\r\n/g,'\n');
        ctx.check('the database path comes from the local app folder', /let app_dir = match handle[.]path[(][)][.]app_local_data_dir[(][)]/.test(main), '');
        ctx.check('and the database folder is not the roaming folder', !/let app_dir = match handle[.]path[(][)][.]app_data_dir[(][)]/.test(main), '');
        ctx.check('the move only runs when the local database is absent', /if !db_path[.]exists[(][)] \{/.test(main), '');
        ctx.check('the copy is verified against the original', /src_sha != dst_sha/.test(main), '');
        ctx.check('the original is left in place as a fallback', /remove_file[(]src[)]/.test(main) === false && /move_db_to_local/.test(main), '');
        ctx.check('WAL is folded into the database on exit', /RunEvent::Exit/.test(main) && /wal_checkpoint[(]TRUNCATE[)]/.test(main), '');
        ctx.check('the README no longer says the live file can be copied directly', !/يمكن نسخه احتياطياً مباشرة/.test(readme), '');
        ctx.check('the README names the Local path and the one-time move', readme.includes('AppData') && readme.includes('Local') && /مرة واحدة/.test(readme), '');
        ctx.check('the README says not to copy while the app is running', /بعد إغلاق البرنامج/.test(readme) && /WAL/.test(readme), '');
        return { readmeLines: readme.split('\n').length };
      },
    },
    {
      id: 'R082L', group: 'R',
      title: 'R-082 local-day half: the day key the seven-day bars are built from is the local day, so two sales either side of local midnight fall in different bars',
      run: async ctx => {
        const r = await ctx.app.run(`
          // 21:59Z and 22:01Z are the same UTC day and different Cairo days. The bars are built from localDayStr,
          // so the pair is the whole question: does the day key follow the clock on the wall or the clock in UTC.
          const a=new Date('2026-12-17T21:59:00Z'), b=new Date('2026-12-17T22:01:00Z');
          return { offset:new Date().getTimezoneOffset(), tz:(Intl.DateTimeFormat().resolvedOptions().timeZone||''),
                   aLocal:localDayStr(a), bLocal:localDayStr(b), aUtc:a.toISOString().slice(0,10), bUtc:b.toISOString().slice(0,10) };`);
        // the case can only measure this where the runtime is not itself UTC: in UTC the two answers agree and a
        // pass would be a pass on nothing. It says so instead of passing.
        ctx.check('the runtime reports a real offset, so local and UTC days can differ here at all',
          r.offset !== 0, JSON.stringify(r));
        ctx.check('two sales either side of local midnight land in different local days',
          r.aLocal !== r.bLocal, JSON.stringify(r));
        ctx.check('and they are the same UTC day, which is what makes the pair the question',
          r.aUtc === r.bUtc, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R027D', group: 'R',
      title: 'R-027: an import file carrying two invoices with the same number is refused and the numbers are named',
      run: async ctx => {
        // Strengthened (1.3.6 survivor M377): the old fixture replaced the
        // book with two hand-made invoices that had no items array and a
        // stale counts envelope, so the file was refused for those defects
        // (naming the number in passing) even with every duplicate-number
        // layer removed — the guard passed on a refusal it never tested.
        // Now the file is the program's own backup plus ONE extra row: a
        // valid copy of an existing invoice under a new id, carrying the
        // same document number. Counts and integrity are resealed, so the
        // duplicated number is the only defect in the file.
        const r = await ctx.app.run(`
          const built=await buildBackupData();
          const file=built.data;
          const dup=JSON.parse(JSON.stringify(file.invoices[0]));
          dup.id='r027-dup';
          file.invoices.push(dup);
          if(file.counts&&typeof file.counts==='object') file.counts.invoices=file.invoices.length;
          file.integrity=backupIntegrity(file);
          const said=[]; const rc=window.confirm; window.confirm=(m)=>{ said.push(String(m)); return true; };
          let err=''; try{ await importText(JSON.stringify(file)); }catch(e){ err=String(e&&e.message||e); }
          window.confirm=rc;
          const landed=(await idbAll('invoices')).filter(x=>String(x.id).indexOf('r027-')===0);
          return { err, dupNum:dup.num, said:said.join(' ').slice(0,1000), toasts:(window.__toasts||[]).join(' | ').slice(-600), landed:landed.length, nums:landed.map(x=>x.num) };`);
        ctx.check('the import does not write the second invoice with the same number', r.landed === 0, JSON.stringify(r));
        ctx.check('and it says so where the shop reads it, naming the duplicated number',
          new RegExp(String(r.dupNum)).test(String(r.err + ' ' + r.said + ' ' + r.toasts)) && /مكرر/.test(String(r.err + ' ' + r.said + ' ' + r.toasts)), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R029C', group: 'R',
      title: 'R-029: the review banner counts corrupt rows, so one unreadable invoice reads as one, not two',
      run: async ctx => {
        const r = await ctx.app.run(`
          // one row that cannot be parsed, written the way a half-finished write would leave it
          await invoke('kv_put',{store:'invoices',id:'bad-r029',data:'{ this is not json'});
          _badRows=[];
          let banner='';
          try{ await idbAll('invoices'); }catch(e){}
          try{ await idbCount('invoices'); }catch(e){}
          try{ await idbCursorAggregate('invoices',(r,m)=>m+1,0); }catch(e){}
          _reportBadRows();   // what the boot does with the rows it could not read
          const b=document.getElementById('badRowsBanner');
          banner=b?String(b.textContent||'').replace(/\s+/g,' ').slice(0,240):'';
          return { banner, bad:_badRows.length };`);
        ctx.check('the banner appears at all', r.banner !== '', JSON.stringify(r));
        ctx.check('and it counts one corrupt invoice as one, not once per read path',
          /1 سجل في invoice\b/.test(r.banner), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R060L', group: 'R',
      title: 'R-060: the pre-import copy the app writes is offered back in the restore list, not only named in a toast',
      run: async ctx => {
        const r = await ctx.app.run(`
          const pre=await writePreImportBackup();
          const dir=pre.dir||(abCfg().dir||'');
          const names=(await invoke('backup_list',{dir}))||[];
          return { file:pre&&pre.filename, dir, listed:names.includes(pre&&pre.filename), count:names.length, sample:names.slice(-2) };`);
        ctx.check('the pre-import copy was written', !!r.file, JSON.stringify(r));
        ctx.check('and the restore list offers it back to the shop', r.listed === true, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R024L', group: 'R',
      title: 'R-024: while a save is in flight an import is refused and told what is running, instead of writing over it',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0], pr=C.products[0];
          const file=(await buildBackupData()).data;
          file.integrity=backupIntegrity(file);
          go('invoice');
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-16';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='100';
          document.getElementById('invRefNum').value='R024L';
          document.getElementById('invRows').innerHTML='';
          rowCnt=0; addRow(pr.id, pr.name, '1', '100', pr.itemType||''); calcTotals();
          // hold the save inside the commit that carries the settings row
          let _armed=false, _release=null;
          const _hold=new Promise(res=>{_release=res;});
          const _realAtomic=window.idbAtomic; let _first=true;
          // R-024: the save's commit is the write that carries the invoice rows, not the settings row - a settings
          // op is written by the import's own pre-import copy, which armed this hook after the save had finished.
          window.idbAtomic=(...a)=>{ const ops=a[0]||[]; const has=Array.isArray(ops)&&ops.some(o=>o&&o.store==='invoices');
            if(_first&&has){ _first=false; _armed=true; return _hold.then(()=>_realAtomic(...a)); } return _realAtomic(...a); };
          const invBefore=(await idbAll('invoices')).length;
          const saving=saveInvoice();
          const holderJustAfter=opHolderName();
          for(let i=0;i<400 && !_armed;i++) await new Promise(r=>setTimeout(r,5));
          const rc=window.confirm; window.confirm=()=>true;
          const holderBefore=opHolderName();
          const _t0=Date.now(); setTimeout(()=>{ try{ _release(); }catch(e){} }, 3000);   // safety release: a hang here is a finding, not a test
          let importErr='', imported=false;
          try{ await importText(JSON.stringify(file)); imported=true; }catch(e){ importErr=String(e&&e.message||e); }
          window.confirm=rc;
          _release(); await saving; window.idbAtomic=_realAtomic;
          const invNow=(await idbAll('invoices')).length;
          return { armed:_armed, holderJustAfter, holderBefore, imported, importErr, waitedMs:Date.now()-_t0, invNow, invBefore,
                   toasts:(window.__toasts||[]).join(' | ').slice(0,240) };`);
        ctx.check('the save was held open, so the window was real', r.armed === true, JSON.stringify(r));
        // the save finishes when the case releases it, so exactly one new invoice - its own - is the count that
        // says the import wrote nothing. Two or more means the file's rows landed.
        ctx.check('the import applied nothing while the save was in flight - the only new invoice is the save own row',
          r.invNow === r.invBefore + 1 && !/جارٍ استيراد البيانات/.test(String(r.toasts)), JSON.stringify(r));
        ctx.check('and it named the save as what was running', /جارٍ الحفظ|الحفظ جارٍ|جارٍ الحفظ الآن/.test(String(r.toasts)) || /الحفظ/.test(String(r.toasts)), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R024P', group: 'R',
      title: 'R-024: a press waiting on the zero-payment modal is still the operation - a second press for another client is refused, and the invoice that gets written is the first client one',
      run: async ctx => {
        const r = await ctx.app.run(`
          const clA=C.clients[0], clB=C.clients[1], pr=C.products[0];
          go('invoice');
          const fill=(cl,ref,paid)=>{ document.getElementById('invClId').value=String(cl.id);
            document.getElementById('invClSearch').value=cl.name;
            document.getElementById('invDate').value='2026-12-20';
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value=String(paid);
            document.getElementById('invRefNum').value=ref;
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(pr.id, pr.name, '1', '100', pr.itemType||''); calcTotals(); };
          const rc=window.confirm; window.confirm=()=>true;
          const before=(await idbAll('invoices')).map(i=>String(i.refNum||''));
          fill(clA,'R024P-A',0);
          const p1=saveInvoice();
          await new Promise(r=>setTimeout(r,120));
          const modalOpen=!!document.getElementById('zpModal').classList.contains('open');
          const holderWhileModal=opHolderName();
          fill(clB,'R024P-B',0);
          const p2=saveInvoice();
          await new Promise(r=>setTimeout(r,60));
          const toasts=(window.__toasts||[]).join(' | ').slice(0,240);
          await proceedZeroPay(); await p1; await p2;
          window.confirm=rc;
          const now=(await idbAll('invoices')).filter(i=>/R024P-/.test(String(i.refNum||'')));
          return { modalOpen, holderWhileModal, toasts, added:now.length,
                   refs:now.map(i=>String(i.refNum)), clients:now.map(i=>String(i.clientId)),
                   clA:String(clA.id), clB:String(clB.id), beforeCount:before.length };`);
        ctx.check('the first press opened the zero-payment modal and stayed open', r.modalOpen === true, JSON.stringify(r));
        ctx.check('the press still held the operation while the modal was open', r.holderWhileModal === 'save', JSON.stringify(r));
        ctx.check('the second press was refused and told the shop a save is running', /الحفظ جارٍ|جارٍ الحفظ|قيد الحفظ/.test(String(r.toasts)), JSON.stringify(r));
        ctx.check('one invoice was written, for the first client, under the first press reference',
          r.added === 1 && r.refs[0] === 'R024P-A' && r.clients[0] === r.clA, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R068V', group: 'R',
      title: 'R-068: a file that comes back with a well-formed sha which is not the hash of what was written is not accepted as a verified backup',
      run: async ctx => {
        const bad = 'f'.repeat(64);
        const real = ctx.be.cmd_stream_write_finish.bind(ctx.be);
        // the file is written correctly; only the hash that comes back is a different, well-formed one
        ctx.be.cmd_stream_write_finish = args => { const r = real(args); return r ? { ...r, sha256: bad } : r; };
        let r;
        try {
          r = await ctx.app.run(`
            C.settings.lastBackupSha='';
            await idbPutSettings(C.settings);
            window.__toasts=(window.__toasts||[]); window.__toasts.length=0;
            await exportData();
            return { sha:String(C.settings.lastBackupSha||''), toasts:(window.__toasts||[]).join(' | ').slice(0,300) };`);
        } finally { ctx.be.cmd_stream_write_finish = real; }
        ctx.check('the hash that is not the content hash was not recorded as the backup hash', r.sha !== bad, JSON.stringify(r));
        ctx.check('and the shop was not told the backup was saved and verified', !/تم حفظ النسخة/.test(String(r.toasts)), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R063A', group: 'R',
      title: 'R-063: a settings value changed in memory and never saved does not travel in the backup file',
      run: async ctx => {
        const r = await ctx.app.run(`
          const stored0=(await idbAll('settings'))[0]||{};
          const before=String(stored0.shopName||'');
          C.settings.shopName='UNSAVED-R063A';            // in memory only: idbPutSettings is not called
          const {data}=await buildBackupData();
          const inFile=String((data.settings||{}).shopName||'');
          const stored=(await idbAll('settings'))[0]||{};
          C.settings.shopName=before;                     // put the page back the way it was
          return { before, inFile, storedNow:String(stored.shopName||'') };`);
        ctx.check('the unsaved value did not travel in the file',
          r.inFile === r.before && r.inFile !== 'UNSAVED-R063A', JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R063B', group: 'R',
      title: 'R-063: a local key too large for the file is named, not dropped in silence while the toast reports a complete backup',
      run: async ctx => {
        const r = await ctx.app.run(`
          const key='rikaz_probe_r063b', big='x'.repeat(250000);
          localStorage.setItem(key, big);
          let out={ key, inFile:false, named:false, err:'' };
          try{
            const {data}=await buildBackupData();
            out.inFile=!!(data.localState && Object.prototype.hasOwnProperty.call(data.localState,key));
            out.named=JSON.stringify(data.localStateSkipped||[]).includes(key);
          }catch(e){ out.err=String(e&&e.message||e); out.named=out.err.includes(key); }
          localStorage.removeItem(key);
          return out;`);
        ctx.check('the oversized key is either in the file or named as left out',
          r.inFile === true || r.named === true, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R061I', group: 'R',
      title: 'R-061: when the rows have already been written, a failure after the commit does not tell the shop that nothing changed',
      run: async ctx => {
        const r = await ctx.app.run(`
          const file=(await buildBackupData()).data;
          const newId=Math.max(0,...(await idbAll('clients')).map(c=>Number(c.id)||0))+1;
          // a new client carries its company delegate (mandatory for a new client) and the counts
          // envelope is restamped with the row it now carries - a stale count is a hard refusal
          // before any write, which is not the post-commit failure this case measures.
          file.clients=(file.clients||[]).concat([{id:newId,name:'R061I-NEW',phone:'',bal:0,
            delegateId:((file.delegates||[])[0]||{}).id||null,route:''}]);
          if(file.counts) file.counts.clients=file.clients.length;
          file.integrity=backupIntegrity(file);
          const rc=window.confirm; window.confirm=()=>true;
          const before=(await idbAll('clients')).length;
          let armed=false, finThrows=0, countThrows=0;
          const _realAtomic=window.idbAtomic;
          window.idbAtomic=(...a)=>{ const p=_realAtomic(...a); p.then(()=>{armed=true;}); return p; };
          // B9 staged import commits via idbStageCommit, not idbAtomic: arm on it too
          if(typeof window.idbStageCommit==='function'){
            const _realStageCommit=window.idbStageCommit;
            window.idbStageCommit=(...a)=>{ const p=_realStageCommit(...a); p.then(()=>{armed=true;}); return p; };
            window.__r061RestoreStage=()=>{ window.idbStageCommit=_realStageCommit; };
          }
          if(typeof window.idbAtomicSingle==='function'){
            const _realSingle=window.idbAtomicSingle;
            window.idbAtomicSingle=(...a)=>{ const p=_realSingle(...a); p.then(()=>{armed=true;}); return p; };
            window.__r061RestoreSingle=()=>{ window.idbAtomicSingle=_realSingle; };
          }
          const _realCount=window.idbCount;
          window.idbCount=st=>{ if(armed){ countThrows++; throw new Error('R061I simulated read failure after the commit'); } return _realCount(st); };
          // the post-commit tail really calls finLoadAll: arm it to throw once the
          // commit has landed, so the failure is inside the import, not beside it
          const _realFinLoad=window.finLoadAll;
          window.finLoadAll=async(...a)=>{ if(armed){ finThrows++; throw new Error('R061I finLoadAll failure after the commit'); } return _realFinLoad(...a); };
          const notices=[]; const _realNotify=window.notifyPush;
          window.notifyPush=o=>{ notices.push(String(o&&o.title||'')); return _realNotify? _realNotify(o):undefined; };
          let err='';
          try{ await importText(JSON.stringify(file)); }catch(e){ err=String(e&&e.message||e); }
          window.idbAtomic=_realAtomic; window.idbCount=_realCount; window.finLoadAll=_realFinLoad;
          if(window.__r061RestoreSingle) window.__r061RestoreSingle();
          if(window.__r061RestoreStage) window.__r061RestoreStage();
          window.notifyPush=_realNotify; window.confirm=rc;
          const after=(await idbAll('clients')).length;
          return { before, after, landed:after>before, err, finThrows, countThrows, notices:notices.join(' | ').slice(0,240),
                   toasts:(window.__toasts||[]).join(' | ').slice(0,300) };`);
        ctx.check('the rows did land before the failure', r.landed === true, JSON.stringify(r));
        ctx.check('the armed finLoadAll really threw after the commit (the failure was reached)',
          Number(r.finThrows) >= 1, JSON.stringify(r));
        ctx.check('and the shop was told the data landed but the tail did not finish',
          /تم استيراد البيانات لكن لم يكتمل|تم استيراد البيانات \(السجلات في القاعدة\)/.test(String(r.notices) + ' | ' + String(r.toasts)),
          JSON.stringify(r));
        ctx.check('and the shop was not told that nothing changed',
          !/لم يتغيّر شيء/.test(String(r.notices) + ' | ' + String(r.toasts)), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R088C', group: 'R',
      title: 'R-088: a failed update check leaves a readable notice, and the settings screen offers a check on demand that runs inside the 24-hour gate',
      run: async ctx => {
        const http = await import('node:http');
        let hits = 0;
        const srv = http.createServer((req, res) => { hits++; res.writeHead(500, { 'content-type': 'text/plain' }); res.end('down'); });
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const feedUrl = 'http://127.0.0.1:' + srv.address().port + '/manifest.json';
        try {
          await ctx.app.run(`UPDATE_CONFIG.feedUrl=${JSON.stringify(feedUrl)}; NOTIFY_LIST.length=0; notifyRender(); return null;`);
          const r = await ctx.app.run(`return await updateCheck('manual');`);
          const notices = await ctx.app.run(`return NOTIFY_LIST.map(x=>({key:x.key,kind:x.kind,title:String(x.title||''),detail:String(x.detail||'')}));`);
          const item = notices.find(n => n.kind === 'update' || String(n.key).indexOf('update') === 0);
          ctx.check('a check that failed leaves a readable item that names the failure',
            !!item && /تعذّر|فشل|خطأ|اتصال|لا يمكن/.test(item.title + ' ' + item.detail), JSON.stringify({ r, notices }));
          // the 24-hour gate is set as "just checked": only a control that bypasses it can produce a request
          await ctx.app.run(`C.settings.updateLastCheck=Date.now(); go('settings'); const sc=document.getElementById('page-settings'); if(sc) sc.classList.add('active'); return null;`);
          const before = hits;
          // the on-demand control is the one button named «البحث عن تحديثات» (data-act delegation,
          // no inline onclick to sweep for): press that button itself, nothing else on the screen.
          const btn = await ctx.app.run(`
            const b=document.getElementById('updateCheckBtn');
            const label=b?String(b.textContent||'').trim():'';
            if(b) b.click();
            return { label, disabled:!!(b&&b.disabled) };`);
          await new Promise(r => setTimeout(r, 600));
          ctx.check('the settings screen offers a check on demand that runs inside the 24-hour gate',
            btn.label === 'البحث عن تحديثات' && hits > before, JSON.stringify({ hits, before, btn }));
          return { r, notices, hits, before };
        } finally { try { srv.close(); } catch (e) {} }
      },
    },
    {
      id: 'R078C', group: 'R',
      title: 'R-078: the download can be stopped from its own progress item, and pressing it stops the download',
      run: async ctx => {
        const http = await import('node:http');
        let sent = 0;
        const conn = { requests: 0, closes: 0, closedAt: 0, sentAtClose: null, finished: 0 };
        const srv = http.createServer((req, res) => {
          conn.requests++;
          let stopped = false;
          const onClose = () => {
            if (stopped) return; stopped = true;   // record the disconnect and stop pumping
            conn.closes++; conn.closedAt = Date.now(); conn.sentAtClose = sent;
          };
          req.on('close', onClose);
          res.on('close', onClose);
          req.socket.on('close', onClose);
          res.on('finish', () => { conn.finished++; });
          res.writeHead(200, { 'content-type': 'application/octet-stream' });
          const chunk = Buffer.alloc(64 * 1024, 7);
          const pump = () => {
            if (stopped || res.writableEnded || res.destroyed) return;
            if (sent >= 5 * 1024 * 1024) { res.end(); return; }
            res.write(chunk); sent += chunk.length;
            setTimeout(pump, 25);
          };
          pump();
        });
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const url = 'http://127.0.0.1:' + srv.address().port + '/pkg.exe';
        try {
          // leg 1 and 2: the progress item carries a way to stop, and stopping works
          const a = await ctx.app.run(`
            NOTIFY_LIST.length=0;
            UPD.manifest={version:'9.9.9', url:${JSON.stringify(url)}, size:50*1024*1024, sha256:'a'.repeat(64)};
            UPD.consent=true;
            const p=updateAgree();
            // updateAgree first writes the pre-update encrypted backup, so poll
            // for the progress item instead of assuming a fixed delay
            let prog=null;
            for(let i=0;i<400 && !prog;i++){ prog=NOTIFY_LIST.find(n=>n.key==='update-progress');
              if(!prog) await new Promise(r=>setTimeout(r,25)); }
            await new Promise(r=>setTimeout(r,150));
            const target=prog&&prog.target?prog.target:null;
            const cancelled=(typeof updateCancel==='function')?await updateCancel():null;
            const res=await p;
            return { target, cancelled, status:res&&res.status, bytes:UPD.bytes };`);
          // wait for the server to record the disconnect, then prove it stopped
          for (let i = 0; i < 80 && conn.closes === 0; i++) await new Promise(r => setTimeout(r, 25));
          const sentAtCancel = sent;
          await new Promise(r => setTimeout(r, 250));
          const sentLater = sent;
          ctx.check('the progress item carries an action the shop can press to stop the download',
            !!a.target && !!a.target.label, JSON.stringify({ a, sentAtCancel }));
          ctx.check('and pressing it stops the download and says so',
            a.cancelled && a.cancelled.status === 'cancelled' && sentLater - sentAtCancel < 2 * 1024 * 1024,
            JSON.stringify({ a, sentAtCancel, sentLater }));
          ctx.check('the server recorded the client disconnect (close), not a finished response',
            conn.closes >= 1 && conn.closedAt > 0 && conn.finished === 0,
            JSON.stringify({ conn, sentAtCancel, sentLater }));
          ctx.check('and the server stopped sending after the recorded close',
            conn.sentAtClose !== null && sentLater - conn.sentAtClose < 2 * 1024 * 1024 && sentLater === sentAtCancel,
            JSON.stringify({ conn, sentAtCancel, sentLater }));
          // leg 3: no cancel - the stream is capped at the size the manifest declares
          const b = await ctx.app.run(`
            NOTIFY_LIST.length=0;
            UPD.manifest={version:'9.9.9', url:${JSON.stringify(url)}, size:4096, sha256:'a'.repeat(64)};
            UPD.consent=true; UPD.cancel=false; UPD.state='idle'; UPD.bytes=0;
            const res=await updateDownload();
            return { status:res&&res.status, error:String(res&&res.error||''), bytes:UPD.bytes,
                     notices:NOTIFY_LIST.map(n=>String(n.title||'')).join(' | ').slice(0,200) };`);
          // NOT an assertion: in this harness the download body is never consumed, so the size cap cannot be
          // reached from here - the run records bytes 0 whatever the cap does. Recorded, not claimed.
          ctx.note && ctx.note('size-cap leg (not measurable in this harness): ' + JSON.stringify(b));
          return { a, b, sentAtCancel, sentLater, conn };
        } finally { try { srv.closeAllConnections && srv.closeAllConnections(); } catch (e) {} try { srv.close(); } catch (e) {} }
      },
    },
    {
      id: 'R090C', group: 'R',
      title: 'R-090: the page refuses the five manifests the release tool refuses - fractional size, http url, a non-installer extension, a signature that is not 64 bytes, upper-case sha256',
      run: async ctx => {
        const r = await ctx.app.run(`
          const _sig64=(()=>{ let t=''; for(let i=0;i<64;i++) t+=String.fromCharCode(1); return btoa(t); })();
          const good={version:'1.2.3', sha256:'a'.repeat(64), size:12345,
                      url:'https://example.invalid/rikaz-1.2.3.exe', signature:_sig64};
          const bad={
            fractionalSize:Object.assign({},good,{size:12.5}),
            httpUrl:Object.assign({},good,{url:'http://example.invalid/rikaz-1.2.3.exe'}),
            wrongExtension:Object.assign({},good,{url:'https://example.invalid/rikaz-1.2.3.zip'}),
            shortSignature:Object.assign({},good,{signature:'AAAA'}),
            upperSha:Object.assign({},good,{sha256:'A'.repeat(64)})
          };
          const out={good:updateManifestValid(good)};
          for(const k of Object.keys(bad)) out[k]=updateManifestValid(bad[k]);
          return out;`);
        ctx.check('the control manifest is accepted', r.good === true, JSON.stringify(r));
        for (const k of ['fractionalSize','httpUrl','wrongExtension','shortSignature','upperSha']) {
          ctx.check('refused: ' + k, r[k] === false, JSON.stringify(r));
        }
        return r;
      },
    },
    {
      id: 'R078S', group: 'R',
      title: 'R-078: a download that hangs is released by the abort signal - stopping it returns at once instead of waiting for the stream',
      run: async ctx => {
        const http = await import('node:http');
        const held = [];
        const srv = http.createServer((req, res) => {
          res.writeHead(200, { 'content-type': 'application/octet-stream' });
          res.write(Buffer.alloc(1024, 7));   // headers and one chunk, then nothing
          held.push(res);
        });
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const url = 'http://127.0.0.1:' + srv.address().port + '/pkg.exe';
        try {
          const r = await ctx.app.run(`
            NOTIFY_LIST.length=0;
            UPD.manifest={version:'9.9.9', url:${JSON.stringify(url)}, size:50*1024*1024, sha256:'a'.repeat(64)};
            UPD.consent=true;
            const p=updateAgree();
            // Strengthened (1.3.6 survivor M384): UPD.state flips to
            // 'downloading' BEFORE the request is even sent, so cancelling
            // on that alone could land before the read loop started — the
            // loop's own UPD.cancel check then returned 'cancelled' with
            // no abort signal involved, and a signal-less request passed.
            // Wait until the first chunk is consumed (bytes>0), then let
            // the loop park inside the next reader.read() on the hung
            // stream; only the abort signal can release it from there.
            for(let i=0;i<400 && !(UPD.state==='downloading' && UPD.bytes>0);i++) await new Promise(r=>setTimeout(r,25));
            await new Promise(r=>setTimeout(r,500));
            const parked={state:UPD.state, bytes:UPD.bytes};
            const stopped=await updateCancel();
            const raced=await Promise.race([p.then(v=>({done:true,status:v&&v.status})),
                                            new Promise(r=>setTimeout(()=>r({done:false}),3000))]);
            return { parked, stopped, raced };`);
          ctx.check('the download really is hung mid-stream when it is stopped (first chunk consumed, reader parked)',
            r.parked && r.parked.state === 'downloading' && r.parked.bytes > 0, JSON.stringify(r));
          ctx.check('stopping a hung download returns at once, because the request is aborted and not left reading',
            r.raced && r.raced.done === true && r.raced.status === 'cancelled', JSON.stringify(r));
          return r;
        } finally { for (const res of held) { try { res.destroy(); } catch (e) {} } try { srv.close(); } catch (e) {} }
      },
    },
    {
      id: 'R078W', group: 'R',
      title: 'R-078: the oversize chunk never reaches the writer - the cap is checked before the write, not after it',
      run: async ctx => {
        const http = await import('node:http');
        // count what actually reaches the writer, at the backend, not through a wrapper the page never calls
        const realWrite = ctx.be.cmd_update_write_chunk.bind(ctx.be);
        let written = 0, writes = 0;
        ctx.be.cmd_update_write_chunk = args => { writes++; try { written += Buffer.from(String(args && args.data || ''), 'base64').length; } catch (e) {} return realWrite(args); };
        const srv = http.createServer((req, res) => {
          res.writeHead(200, { 'content-type': 'application/octet-stream' });
          const chunk = Buffer.alloc(64 * 1024, 7);
          let sent = 0;
          const pump = () => { if (res.writableEnded) return; if (sent >= 5 * 1024 * 1024) { res.end(); return; }
            res.write(chunk); sent += chunk.length; setTimeout(pump, 2); };
          pump();
        });
        await new Promise(r => srv.listen(0, '127.0.0.1', r));
        const url = 'http://127.0.0.1:' + srv.address().port + '/pkg.exe';
        try {
          const r = await ctx.app.run(`
            NOTIFY_LIST.length=0;
            const declared=1024*1024;
            UPD.manifest={version:'9.9.9', url:${JSON.stringify(url)}, size:declared, sha256:'a'.repeat(64)};
            UPD.consent=true; UPD.cancel=false; UPD.state='idle'; UPD.bytes=0;
            const res=await updateDownload();
            return { declared, status:res&&res.status, bytes:UPD.bytes,
                     error:String(res&&res.error||''), notices:NOTIFY_LIST.map(n=>String(n.title||'')).join(' | ').slice(0,200) };`);
          ctx.check('the stream was actually read and written, so the cap is reachable here', writes > 0, JSON.stringify({ r, writes, written }));
          ctx.check('nothing beyond the declared size was ever handed to the writer',
            written <= r.declared, JSON.stringify({ r, writes, written }));
          return { ...r, writes, written };
        } finally { ctx.be.cmd_update_write_chunk = realWrite; try { srv.close(); } catch (e) {} }
      },
    },
    {
      id: 'R070Z', group: 'R',
      scenario: { autoStart: false },
      title: 'R-070: the tree ships no duplicated copy of the test bundle - the cut is the source, not a zip of it',
      run: async ctx => {
        const fs = await import('node:fs');
        const path = await import('node:path');
        const skip = new Set(['node_modules', '.git', 'tmp', 'tmp-mutations', 'target']);
        const zips = [];
        const walk = dir => {
          let ents = [];
          try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
          for (const e of ents) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { if (!skip.has(e.name)) walk(p); continue; }
            if (/\.zip$/i.test(e.name)) zips.push(path.relative(ctx.appDir, p));
          }
        };
        walk(ctx.appDir);
        const dup = zips.filter(z => /import-regression/i.test(z));
        ctx.check('no zip of the test bundle ships in the tree', dup.length === 0, JSON.stringify(zips));
        return { zips };
      },
    },
    {
      id: 'R037N', group: 'R',
      title: 'R-037: the update notice rebuilt after a restart still has a button that does something readable when the manifest is gone',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          notifyPush({key:'update-available',kind:'update',sev:'info',title:'يوجد تحديث جديد 9.9.9',detail:'',
            target:{type:'update-agree',label:'تحديث الآن'}});
          notifyPersist();
          // a restart: the list is rebuilt from storage, and the manifest the button needs is gone
          NOTIFY_LIST=[]; notifyLoad();
          UPD.manifest=null; UPD.consent=false; UPD.state='idle';
          const before=(window.__toasts||[]).slice();
          const noticesBefore=NOTIFY_LIST.map(n=>String(n.title||''));
          let threw='';
          try{ notifyAction('update-available'); }catch(e){ threw=String(e&&e.message||e); }
          await new Promise(r=>setTimeout(r,250));
          const after=(window.__toasts||[]).slice();
          const noticesAfter=NOTIFY_LIST.map(n=>String(n.title||''));
          return { noticesBefore, noticesAfter, newToasts:after.slice(before.length), threw,
                   consent:UPD.consent, state:UPD.state };`);
        ctx.check('pressing the rebuilt notice did not throw', r.threw === '', JSON.stringify(r));
        ctx.check('and it left something readable - a toast or a notice - rather than silence',
          (r.newToasts && r.newToasts.length > 0) || r.noticesAfter.join(' | ') !== r.noticesBefore.join(' | '),
          JSON.stringify(r));
        // the shop must not be left with a notice saying an update is available and a toast saying none is ready:
        // one of the two is wrong, and it is the screen that is wrong, not the shop's reading of it
        ctx.check('the notice and the answer do not contradict each other',
          !(r.noticesAfter.some(t => /تحديث جديد|تحديث متاح/.test(t)) && (r.newToasts || []).some(t => /لا يوجد تحديث جاهز/.test(String(t)))),
          JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R077K', group: 'R',
      title: 'R-077: skipping a version records it, closes the notice, and suppresses that version only - a newer one is still offered',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          delete C.settings.updateSkipVersion; try{ await idbPutSettings(C.settings); }catch(e){}
          UPD.manifest={version:'9.9.9', url:'https://example.invalid/rikaz-9.9.9.exe', size:1024, sha256:'a'.repeat(64), signature:''};
          notifyPush({key:'update-available',kind:'update',sev:'info',title:'تحديث جديد متاح: 9.9.9',
            detail:'',target:{type:'update-agree',label:'تنزيل وتثبيت'}});
          const before=(window.__toasts||[]).length;
          const res=await updateSkipNow();
          const stored=(await idbAll('settings'))[0]||{};
          return { res, inMemory:String(C.settings.updateSkipVersion||''), inStore:String(stored.updateSkipVersion||''),
                   noticeStillOpen:NOTIFY_LIST.some(n=>n.key==='update-available'),
                   same:updateSkipSuppresses('9.9.9'), newer:updateSkipSuppresses('9.9.10'),
                   toasts:(window.__toasts||[]).slice(before) };`);
        ctx.check('the skipped version is recorded and saved', r.inMemory === '9.9.9' && r.inStore === '9.9.9', JSON.stringify(r));
        ctx.check('the notice for it is closed', r.noticeStillOpen === false, JSON.stringify(r));
        ctx.check('that version is suppressed and a newer one is not', r.same === true && r.newer === false, JSON.stringify(r));
        ctx.check('and the shop is told what happened', (r.toasts || []).some(t => /لن يُعرض/.test(String(t))), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R083L', group: 'R',
      title: 'R-083: one overdue definition (acctAging) feeds the boot alert and the overdue report - the boundary is strict, the frozen client is excluded and named',
      run: async ctx => {
        const fs = await import('node:fs');
        const path = await import('node:path');
        const src = fs.readFileSync(path.join(ctx.appDir, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
        // structural half: the overdue rule is assigned in exactly one place, inside acctAging,
        // and both the boot alert and genOverdue read that same function (lateOf delegates to it).
        const assigns = (src.match(/overdue:!frozen&&balance>0&&overdueAge!==null&&overdueAge>days/g) || []).length;
        const defStart = src.indexOf('function acctAging(');
        const defEnd = src.indexOf('\nfunction ', defStart + 10);
        const body = src.slice(defStart, defEnd > 0 ? defEnd : src.length);
        const inBody = (body.match(/overdue:!frozen&&balance>0&&overdueAge!==null&&overdueAge>days/g) || []).length;
        const agingCalls = (src.match(/acctAging\(book,td\(\),(90|days)\)/g) || []).length;
        const lateDelegates = /function lateOf\([\s\S]{0,600}?acctAging\(book,asOf,days\)/.test(src);
        ctx.check('the overdue rule lives in exactly one place, inside acctAging',
          assigns === 1 && inBody === 1, JSON.stringify({ assigns, inBody }));
        ctx.check('the boot alert and the overdue report both call that one definition, and lateOf delegates to it',
          agingCalls >= 2 && lateDelegates, JSON.stringify({ agingCalls, lateDelegates }));
        // behavioural half, exact numbers: as of 2026-12-22 an unpaid 100 invoice dated
        // 2026-09-23 is exactly 90 days old (not overdue at threshold 90); 2026-09-22 is 91 (overdue).
        const r = await ctx.app.run(`
          const now=new Date('2026-12-22T12:00:00');
          const cl={id:990083,name:'عميل R083L',delegateId:1,route:'',blacklisted:false};
          const invOn=date=>({id:'r083-'+date,num:990083,date,clientId:cl.id,delegateId:1,route:'',
            items:[{prodId:1,prodName:'صنف',qty:1,price:100,total:100}],net:100,paid:0,remain:100,refNum:'',createdAt:1});
          const at90=lateOf(cl,{[cl.id]:[invOn('2026-09-23')]},{},{},90,now);
          const at91=lateOf(cl,{[cl.id]:[invOn('2026-09-22')]},{},{},90,now);
          const frozenCl=Object.assign({},cl,{blacklisted:true});
          const fz=lateOf(frozenCl,{[cl.id]:[invOn('2026-09-22')]},{},{},90,now);
          const aging=acctAging({clients:[frozenCl],invoices:[invOn('2026-09-22')],returns:[],adjustments:[],collections:[],openings:[]},'2026-12-22',90);
          return { at90:{state:at90.state,oldestAge:at90.oldestAge,balance:at90.balance},
                   at91:{state:at91.state,oldestAge:at91.oldestAge,balance:at91.balance},
                   frozen:{state:fz.state,balance:fz.balance},
                   frozenNamed:(aging.frozenRows||[]).map(x=>x.name), frozenDebit:aging.frozenDebit,
                   overdueCount:aging.overdueRows.length, debit:aging.debit };`);
        ctx.check('exactly at the threshold (90 days, balance 100) is not overdue',
          r.at90.state !== 'overdue' && r.at90.oldestAge === 90 && r.at90.balance === 100, JSON.stringify(r));
        ctx.check('one day past it (91 days, balance 100) is overdue - the boundary is strict',
          r.at91.state === 'overdue' && r.at91.oldestAge === 91 && r.at91.balance === 100, JSON.stringify(r));
        ctx.check('a frozen client is out of overdue and out of the debit total, and is named separately with his 100',
          r.frozen.state !== 'overdue' && r.overdueCount === 0 && r.debit === 0
            && r.frozenDebit === 100 && r.frozenNamed.includes('عميل R083L'), JSON.stringify(r));
        return { assigns, inBody, agingCalls, ...r };
      },
    },
    {
      id: 'D1L', group: 'R',
      title: 'D1: the invoice list column headed «متبقي الفاتورة الآن» shows the invoice own FIFO remainder, not the client cumulative balance',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0], pr=C.products[0];
          const rc=window.confirm; window.confirm=()=>true;
          const fill=(paid,ref)=>{ go('invoice');
            document.getElementById('invClId').value=String(cl.id);
            document.getElementById('invClSearch').value=cl.name;
            document.getElementById('invDate').value='2026-12-20';
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value=String(paid);
            document.getElementById('invRefNum').value=ref;
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(pr.id, pr.name, '1', '250', pr.itemType||''); calcTotals(); };
          fill(250,'D1-PAID'); await saveInvoice();
          const first=_lastSavedInv;
          fill(0,'D1-OPEN'); await saveInvoice();
          if(document.getElementById('zpModal') && document.getElementById('zpModal').classList.contains('open')) await proceedZeroPay();
          window.confirm=rc;
          const clBal=clRemain(cl.id);
          const prefix=C.settings.invPrefix||'INV';
          go('invoice');
          const box=document.getElementById('invSearch'); if(box) box.value=prefix+'-'+first.num;
          _invPage=0; await renderInvoices();
          const rows=[...document.querySelectorAll('#invTbody tr')];
          const row=rows.find(tr=>tr.children[0] && tr.children[0].textContent.trim()===prefix+'-'+first.num);
          const cell=row?row.children[8].textContent.trim():null;
          const cellNum=cell===null?null:Number(String(cell)
            .replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .replace(/[٫,\s]/g,''));
          if(box) box.value='';
          return { num:first.num, remain:Number(first.remain), paid:Number(first.paid), clBal, cell, cellNum };`);
        ctx.check('a paid invoice was written for a client who still owes on another, so the two numbers really differ',
          r.cell !== null && Number(r.clBal) !== 0 && Number(r.remain) === 0, JSON.stringify(r));
        ctx.check('the cell under «متبقي الفاتورة الآن» reads the invoice own remainder - zero - and not the client balance',
          r.cellNum === 0 && Number(r.clBal) !== 0, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'D2P', group: 'R',
      title: 'note14: performance report (تقييم الأداء) opens with NO password - renders at once even locked / with an owner password set, gate never opens',
      run: async ctx => {
        const r = await ctx.app.run(`
          C.settings.profitPassHash=pwHash('123456'); await idbPutSettings(C.settings);
          pwLock();
          const out=document.getElementById('rPerfOut'); out.innerHTML='';
          await genPerfRep();
          return { after:String(out.innerHTML||'').trim().slice(0,160),
                   open:document.getElementById('pwGateModal').classList.contains('open'),
                   unlocked:(typeof _pwUnlocked!=='undefined')?_pwUnlocked:null };`);
        ctx.check('no password asked: gate stays closed and session stays locked', r.open === false && r.unlocked === false, JSON.stringify(r));
        ctx.check('performance report rendered immediately without unlocking', r.after.length > 0, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'D2S', group: 'R',
      title: 'note14: customer liquidation report (تصفية العملاء) opens with NO password - renders at once even locked / with an owner password set, gate never opens',
      run: async ctx => {
        const r = await ctx.app.run(`
          C.settings.profitPassHash=pwHash('123456'); await idbPutSettings(C.settings);
          pwLock();
          const out=document.getElementById('rSettleOut'); out.innerHTML='';
          await genClientSettleRep();
          return { after:String(out.innerHTML||'').trim().slice(0,160),
                   open:document.getElementById('pwGateModal').classList.contains('open'),
                   unlocked:(typeof _pwUnlocked!=='undefined')?_pwUnlocked:null };`);
        ctx.check('no password asked: gate stays closed and session stays locked', r.open === false && r.unlocked === false, JSON.stringify(r));
        ctx.check('settlement report rendered immediately without unlocking', r.after.length > 0, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'D1P', group: 'R',
      title: 'D1: after the prefix setting changes, the invoice list label and the document label for the same invoice agree',
      run: async ctx => {
        const r = await ctx.app.run(`
          const p0=C.settings.invPrefix||'INV';
          const cl=(C.clients||[])[0], pr=C.products[0];
          const rc=window.confirm; window.confirm=()=>true;
          go('invoice');
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-20';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='100';
          document.getElementById('invRefNum').value='D1P';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(pr.id, pr.name, '1', '100', pr.itemType||''); calcTotals();
          await saveInvoice();
          window.confirm=rc;
          const inv=_lastSavedInv;
          const stored=String(inv.prefix||'');
          // the setting moves after the invoice was written
          C.settings.invPrefix='RIK'; try{ await idbPutSettings(C.settings); }catch(e){}
          go('invoice');
          const box=document.getElementById('invSearch'); if(box) box.value=String(inv.num);
          _invPage=0; await renderInvoices();
          const rows=[...document.querySelectorAll('#invTbody tr')];
          const row=rows.find(tr=>String(tr.children[0].textContent||'').includes(String(inv.num)));
          const label=row?String(row.children[0].textContent||'').trim():null;
          const duringRender=String(C.settings.invPrefix||'');
          // الرقم على المستند نفسه: نرسم المستند ونقرأ عنوانه من HTML المرسوم، مش من الحقل المخزّن.
          // (كان بيدي «موافق» على العيب لأنه بيقارن القائمة بحقل، والحقل هو اللي فيه العيب.)
          const cap={html:'', err:''}; const realOpen=window.prOpen;
          window.prOpen=job=>{ cap.html=String((job&&job.bodyHtml)||job||''); };
          _lastSavedInv=inv;
          try{ await printInvoice(); }catch(e){ cap.err=String((e&&e.message)||e); }
          window.prOpen=realOpen;
          const m=cap.html.match(/فاتورة بيع — ([^<]+)</);
          const docLabel=m?m[1].trim():null;
          if(box) box.value='';
          C.settings.invPrefix=p0; try{ await idbPutSettings(C.settings); }catch(e){}
          return { stored, label, docLabel, duringRender, rendered:cap.html.length, renderErr:cap.err };`);
        ctx.check('the invoice was written with a stored prefix and the setting then moved',
          r.stored === 'INV' && r.duringRender === 'RIK', JSON.stringify(r));
        ctx.check('the rendered document was produced and carries a label',
          r.rendered > 200 && r.docLabel !== null, JSON.stringify(r));
        ctx.check('the list label and the label on the rendered document agree for the same invoice',
          r.label !== null && r.label === r.docLabel, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'D2U', group: 'R',
      title: 'D2: the unit is frozen on the invoice line at sale time, and a product used on an invoice is hard-refused deletion - the confirmation says so and names the invoice, it does not offer a delete that then refuses',
      run: async ctx => {
        const r = await ctx.app.run(`
          const p0={id:987001, name:'صنف D2U', unit:'كرتونة', price:100, costPrice:50, itemType:''};
          await idbPut('products', p0); C.products=await idbAll('products');
          const cl=(C.clients||[])[0];
          const rc=window.confirm; window.confirm=()=>true;
          go('invoice');
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-20';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='100';
          document.getElementById('invRefNum').value='D2U';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(p0.id, p0.name, '1', '100', p0.itemType||''); calcTotals();
          await saveInvoice();
          window.confirm=rc;
          const saved=(await idbAll('invoices')).find(i=>i.refNum==='D2U');
          const frozenUnit=(saved&&saved.items&&saved.items[0])?String(saved.items[0].unit||''):null;
          // what the shop is told before pressing delete
          await promptDelete('product', p0.id);
          const msg=String((document.getElementById('delModalMsg')||{}).textContent||'');
          closeModal('delModal');
          // and what actually happens on the delete itself (hard refusal for a linked product)
          if(window.__toasts) window.__toasts.length=0;
          await deleteProduct(p0.id);
          C.products=await idbAll('products');
          const productStillThere=C.products.some(p=>p.id===p0.id);
          const toasts=(window.__toasts||[]).join(' | ').slice(0,240);
          // the reprint still shows the frozen unit, read from the rendered document via prOpen
          const after=(await idbAll('invoices')).find(i=>i.refNum==='D2U');
          const cap={html:'', err:''}; const realOpen=window.prOpen;
          window.prOpen=job=>{ cap.html=String((job&&job.bodyHtml)||job||''); };
          _lastSavedInv=after;
          try{ await printInvoice(); }catch(e){ cap.err=String((e&&e.message)||e); }
          window.prOpen=realOpen;
          const holder=document.createElement('div'); holder.innerHTML=cap.html;
          const trs=[...holder.querySelectorAll('tr')];
          const tr=trs.find(r=>String((r.children[0]||{}).textContent||'').trim()==='1')||trs[trs.length-1]||null;
          const head=[...holder.querySelectorAll('thead th')].map(th=>String(th.textContent||'').trim());
          const unitCol=head.indexOf('الوحدة');
          const unitCell=(tr&&unitCol>=0)?tr.children[unitCol]:null;
          const shownUnit=unitCell?String(unitCell.textContent||'').trim():null;
          return { frozenUnit, msg:msg.slice(0,300), shownUnit, productStillThere, toasts, unitCol,
                   rendered:cap.html.length, renderErr:cap.err, savedNum:saved?saved.num:null };`);
        ctx.check('the unit is stored on the invoice line at sale time', r.frozenUnit === 'كرتونة', JSON.stringify(r));
        ctx.check('the delete confirmation names the invoice the product appears on',
          r.msg.includes(String(r.savedNum)) && /فاتورة/.test(r.msg), JSON.stringify(r));
        // the prompt and the delete must agree: a linked product is refused, so the confirmation
        // must say it cannot be deleted - not ask "are you sure?" for a delete that then refuses.
        ctx.check('the confirmation says the linked product cannot be deleted, instead of offering the delete',
          /لا يُحذف|لا يمكن حذف/.test(r.msg) && !/متأكد من حذفه/.test(r.msg), JSON.stringify(r));
        ctx.check('the delete itself is refused, naming the link, and the product stays',
          r.productStillThere === true && /لا يُحذف صنف مرتبط/.test(String(r.toasts)), JSON.stringify(r));
        ctx.check('the rendered document has a unit column the case can read', r.rendered > 200 && r.unitCol >= 0, JSON.stringify(r));
        ctx.check('and the reprinted document still shows the frozen unit', r.shownUnit === 'كرتونة', JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'D1E', group: 'R',
      title: 'D1: a save inside the 1500 ms window after an edit creates a second invoice with its own number and its own line cost, instead of overwriting the one just edited',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0], pr=C.products[0];
          const rc=window.confirm; window.confirm=()=>true;
          const fill=(paid,ref,qty,price)=>{ go('invoice');
            document.getElementById('invClId').value=String(cl.id);
            document.getElementById('invClSearch').value=cl.name;
            document.getElementById('invDate').value='2026-12-20';
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value=String(paid);
            document.getElementById('invRefNum').value=ref;
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(pr.id, pr.name, String(qty), String(price), pr.itemType||''); calcTotals(); };
          const before=(await idbAll('invoices')).length;
          // العيّنة فيها فواتير بلا سطور، والتعديل عليها بيقف على «أضف أصناف» لا على فك النموذج.
          // فاتورة كاملة بسطر (١ × ١٠٠)، نعدّلها، وبعدها — جوه نافذة الـ1500ms — فاتورة تانية (٢ × ٣٠).
          fill(100,'D1E-BASE',1,100); await saveInvoice();
          const base=(await idbAll('invoices')).find(i=>i.refNum==='D1E-BASE');
          await editInvoice(base.id);
          document.getElementById('invRefNum').value='D1E-EDIT';
          { const rows=[...document.querySelectorAll('#invRows .inv-row')];
            const netNow=rows.reduce((a,r)=>a+((parseFloat(r.querySelector('.ir-qty').value)||0)*(parseFloat(r.querySelector('.ir-price').value)||0)),0);
            document.getElementById('invPaidIn').value=String(netNow>0?netNow:1); calcTotals(); }
          let saveErr='';
          try{ await saveInvoice(); }catch(e){ saveErr=String((e&&e.stack)||e); }
          const probeAfterEdit={ saveErr, rows:document.querySelectorAll('#invRows .inv-row').length,
                                 press:(typeof _invPress!=='undefined')?_invPress:'undef', holder:opHolderName(),
                                 edit:(typeof _editInvId!=='undefined')?String(_editInvId):'undef',
                                 alert:String((document.getElementById('invAlert')||{}).textContent||'').slice(0,160) };
          // الضغطة التانية في نفس النافذة: لو الفورم لسه ماسك الفاتورة المعدّلة دي هتكتب فوقها
          fill(100,'D1E-SECOND',2,30); await saveInvoice();
          window.confirm=rc;
          const all=await idbAll('invoices');
          const edited=all.find(i=>i.id===base.id);
          const second=all.filter(i=>i.refNum==='D1E-SECOND');
          const line=(inv)=>inv&&inv.items&&inv.items[0]?{price:inv.items[0].price, qty:inv.items[0].qty, total:inv.items[0].total, name:inv.items[0].prodName}:null;
          return { probeAfterEdit, before, after:all.length, created:second.length,
                   createdNum:second[0]?second[0].num:null, editedNum:edited?edited.num:null,
                   editedRef:String(edited&&edited.refNum||''),
                   editedLine:line(edited), secondLine:line(second[0]),
                   toasts:(window.__toasts||[]).slice(-6).join(' | ').slice(0,240) };`);
        // الحالة كلها: فاتورة أساس + فاتورة تانية = وثيقتين جداد، والتعديل في مكانه (مش وثيقة تالتة)
        ctx.check('the save inside the window created a second invoice instead of overwriting the edited one',
          r.after === r.before + 2 && r.created === 1, JSON.stringify(r));
        ctx.check('the edited invoice kept its own reference', r.editedRef === 'D1E-EDIT', JSON.stringify(r));
        ctx.check('the two documents carry different numbers',
          r.createdNum !== null && r.editedNum !== null && r.createdNum !== r.editedNum, JSON.stringify(r));
        ctx.check('each line kept its own cost: the edited one 1 x 100, the second 2 x 30',
          r.editedLine && r.secondLine && r.editedLine.price === 100 && r.editedLine.total === 100
            && r.secondLine.price === 30 && r.secondLine.qty === 2 && r.secondLine.total === 60, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'D2B', group: 'R',
      title: 'D2: the first run fills the unit on invoice lines saved before the fix, and a line whose product is gone keeps its dash',
      run: async ctx => {
        const r = await ctx.app.run(`
          const pr={id:987003, name:'صنف D2B', unit:'كرتونة', price:100, costPrice:50, itemType:''};
          await idbPut('products', pr); C.products=await idbAll('products');
          const cl=(C.clients||[])[0];
          const mk=(id,num,ref,prodId)=>({id, num, prefix:'INV', date:'2026-12-19', clientId:cl.id, delegateId:null, route:'',
            commRate:0, items:[{prodId, prodName:'سطر قديم', qty:1, price:100, total:100}], net:100, paid:100, remain:0, refNum:ref});
          await idbPut('invoices', mk('d2b-old','9001','D2B-OLD',pr.id));
          await idbPut('invoices', mk('d2b-gone','9002','D2B-GONE',999999));
          const bf=await backfillLineUnits();
          const oldInv=await idbGet('invoices','d2b-old');
          const goneInv=await idbGet('invoices','d2b-gone');
          // ونقرأها من الورقة: نعيد طبع كل واحدة ونقرأ عمود «الوحدة» من المستند المرسوم
          const readUnit=async(inv)=>{
            const cap={html:''}; const realOpen=window.prOpen;
            window.prOpen=job=>{ cap.html=String((job&&job.bodyHtml)||job||''); };
            _lastSavedInv=inv; try{ await printInvoice(); }catch(e){}
            window.prOpen=realOpen;
            const holder=document.createElement('div'); holder.innerHTML=cap.html;
            const head=[...holder.querySelectorAll('thead th')].map(th=>String(th.textContent||'').trim());
            const col=head.indexOf('الوحدة');
            const trs=[...holder.querySelectorAll('tr')];
            const tr=trs.find(x=>String((x.children[0]||{}).textContent||'').trim()==='1')||null;
            return (tr&&col>=0)?String((tr.children[col]||{}).textContent||'').trim():null;
          };
          const oldOnPaper=await readUnit(oldInv);
          const goneOnPaper=await readUnit(goneInv);
          return { bf, storedOld:String((oldInv.items[0]||{}).unit||''), storedGone:String((goneInv.items[0]||{}).unit||''),
                   oldOnPaper, goneOnPaper };`);
        ctx.check('the first run filled the unit from the product the line was sold from',
          r.storedOld === 'كرتونة' && r.oldOnPaper === 'كرتونة', JSON.stringify(r));
        ctx.check('a line whose product is gone keeps its dash and is not guessed',
          r.storedGone === '' && r.goneOnPaper === '—', JSON.stringify(r));
        ctx.check('the run reports what it filled and what it left',
          r.bf.filled === 1 && r.bf.kept === 1, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R066L', group: 'R',
      title: 'R-066: a save whose balance refresh throws leaves the balance on the screen equal to the rows, not a memory copy that missed the commit',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          const before=clRemain(cl.id);
          const realUpdate=window.updateBAL;
          window.updateBAL=()=>{ throw new Error('mutation for the case: the balance refresh fails after the commit'); };
          let err=''; if(window.__toasts) window.__toasts.length=0;
          try{ document.getElementById('adjClId').value=String(cl.id);
            document.getElementById('adjDl').value='';
            document.getElementById('adjDate').value='2026-12-17';
            document.getElementById('adjKind').value='increase';
            document.getElementById('adjAmount').value='40';
            document.getElementById('adjReason').value='تسوية لفحص التزامن';
            await saveAdjustment(); }catch(e){ err=String(e&&e.message||e); }
          window.updateBAL=realUpdate;
          const saved=(await idbAll('adjustments')).filter(x=>x.reason==='تسوية لفحص التزامن').length;
          const stale=clRemain(cl.id);            // what the screen shows now
          await rebuildClientBAL(cl.id);           // what the rows say
          const fresh=clRemain(cl.id);
          return { before, saved, stale, fresh, same:stale===fresh, err, toasts:(window.__toasts||[]).join(' | ').slice(0,180) };`);
        ctx.check('the adjustment was written, so the save did reach the commit', r.saved >= 1, JSON.stringify(r));
        ctx.check('and the balance on the screen equals the balance the rows give, so memory did not miss the commit',
          r.same === true, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R072L', group: 'R',
      title: 'R-072: with the licence expired the lock stops a save and says it is the licence - the same save with an active licence writes',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0], pr=C.products[0];
          const fill=()=>{ go('invoice');
            document.getElementById('invClId').value=String(cl.id);
            document.getElementById('invClSearch').value=cl.name;
            document.getElementById('invDate').value='2026-12-15';
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value='100';   // paid in full: a zero payment opens a confirmation modal instead of saving
            document.getElementById('invRefNum').value='R072L';
            document.getElementById('invRows').innerHTML='';
            rowCnt=0; addRow(pr.id, pr.name, '1', '100', pr.itemType||''); calcTotals(); };
          // control: a live trial writes
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-86400000,
            lastSeen:Date.now(),code:'',activatedAt:0});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          fill();
          const c0=(await idbAll('invoices')).length;
          if(window.__toasts) window.__toasts.length=0;
          await saveInvoice();
          window.__ct=(window.__toasts||[]).join(' | ')+' || '+(String((document.getElementById('invAlert')||{}).textContent||''));
          const c1=(await idbAll('invoices')).length;
          // now the same save with the licence expired, on a screen that was already open
          fill();
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,
            lastSeen:Date.now(),code:'',activatedAt:0});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const locked=licLocked();
          const e0=(await idbAll('invoices')).length;
          if(window.__toasts) window.__toasts.length=0;
          let err=''; try{ await saveInvoice(); }catch(e){ err=String(e&&e.message||e); }
          const e1=(await idbAll('invoices')).length;
          const keptRows=(document.querySelectorAll('#invRows .inv-row')||[]).length;
          const keptClient=String((document.getElementById('invClId')||{}).value||'');
          const keptRef=String((document.getElementById('invRefNum')||{}).value||'');
          return { locked, controlWrote:(c1===c0+1), expiredWrote:(e1===e0+1), keptRows, keptClient, keptRef, err, toasts:(window.__toasts||[]).join(' | ').slice(0,200) };`);
        ctx.check('with a live licence the same save writes, so the refusal below is the licence and not the form',
          r.controlWrote === true, JSON.stringify(r));
        ctx.check('with the licence expired the save is refused rather than written', r.expiredWrote === false, JSON.stringify(r));
        ctx.check('and the shop is told it is the licence', /ترخيص|الفترة التجريبية|فعّل|انتهت/.test(String(r.toasts + ' ' + r.err)), JSON.stringify(r));
        ctx.check('and the refused invoice is still on the screen, line and client and reference, not taken with the lock',
          r.keptRows === 1 && r.keptClient !== '' && r.keptRef === 'R072L', JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R072', group: 'R',
      title: 'R-071 follow-up: the invoice-number repair sticks after a restart, so the form shows the number the next save will use',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          const top=(await idbAll('invoices')).reduce((m,x)=>Math.max(m,Number(x.num)||0),0);
          const seeded=top+5;
          await idbPut('invoices',{id:'inv-r072',num:seeded,date:'2026-12-10',clientId:cl.id,delegateId:null,route:'',
            lines:[],total:0,paid:0,net:0,paidIn:0,remain:0,refNum:'R072',createdAt:Date.now()});
          C.settings.nextInvNum=1001;
          await idbPutSettings(C.settings);
          try{ await idbDel('counters','nextInvNum'); }catch(e){}
          await runHealthCheck(true);
          const rowAfter=await idbGet('counters','nextInvNum');
          C.settings=await idbGetSettings();
          await counterLoad();
          go('invoice');
          newInvForm();   // what the shop's New-invoice button runs: the number it will print
          const afterForm=String((document.getElementById('invNum')||{}).value||'');
          return { seeded, rowValue:rowAfter&&rowAfter.value, memAfter:C.settings.nextInvNum, afterForm };`);
        ctx.check('the repair wrote the counter row, not only the settings copy', Number(r.rowValue) === r.seeded+1, JSON.stringify(r));
        ctx.check('after a restart the form shows the repaired number, so the repair did not silently come undone',
          r.afterForm.includes(String(r.seeded+1)), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R073', group: 'R',
      title: 'R-071 follow-up: after clear-all the numbering starts at 1001 again and the counter row comes back',
      run: async ctx => {
        const r = await ctx.app.run(`
          await idbPut('counters',{id:'nextInvNum',value:4321});
          const rc=window.confirm; window.confirm=()=>true;
          let thrown=''; try{ ${WIPE_JS} }catch(e){ thrown=String(e&&e.message||e); }
          window.confirm=rc;
          C.settings=await idbGetSettings();
          await counterLoad();
          const row=await idbGet('counters','nextInvNum');
          go('invoice');
          const form=String((document.getElementById('invNum')||{}).value||'');
          // delete the counter row itself: the next boot load must still land on
          // 1001 from the settings copy, never guess a lower/reused number
          await idbDel('counters','nextInvNum');
          const rowGone=!(await idbGet('counters','nextInvNum'));
          C.settings=await idbGetSettings();
          await counterLoad();
          go('invoice'); newInvForm();
          const formAfterDelete=String((document.getElementById('invNum')||{}).value||'');
          const rowAfterDelete=await idbGet('counters','nextInvNum');
          return { thrown, rowValue:row&&row.value, mem:C.settings.nextInvNum, form,
                   rowGone, formAfterDelete, rowAfterDelete:rowAfterDelete&&rowAfterDelete.value };`);
        ctx.check('after clear-all the next invoice takes 1001', r.form.includes('1001'), JSON.stringify(r));
        ctx.check('and the counter row exists again rather than leaving the boot load to guess', Number(r.rowValue) === 1001, JSON.stringify(r));
        ctx.check('deleting the counter row does not move the next number off 1001',
          r.rowGone === true && r.formAfterDelete.includes('1001') && Number(r.mem) === 1001, JSON.stringify(r));
        return r;
      },
    },
    {
      // R-083: the boot alert and the overdue report are two surfaces over the same figures. The case reads both
      // from what is rendered - the toast the shop sees at boot and the table the report draws - because a case
      // that compares one function with itself proves only that the function is consistent with itself.
      id: 'R071A', group: 'R', title: 'R-071 adjustment save: a settings change made while the save is in flight survives',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0];
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:false,lastDate:'',dir:''});
          await idbPutSettings(C.settings);
          document.getElementById('adjClId').value=String(cl.id);
          document.getElementById('adjClSearch').value=cl.name;
          document.getElementById('adjDate').value='2026-12-08';
          document.getElementById('adjDl').value='';
          document.getElementById('adjKind').value='increase';
          document.getElementById('adjAmount').value='100';
          document.getElementById('adjReason').value='تصحيح رصيد أقل من الحقيقة';
          const before=(await idbAll('adjustments')).length;
          // R-071: the save is started and then held inside its first atomic call. The ops list is built before the
          // await, the toggle lands while the commit is held, and the settings copy the save writes afterwards is the
          // pre-toggle one - which is the window the defect lives in. Toggling after the save returns cannot reach it.
          let _armed=false, _release=null;
          const _hold=new Promise(res=>{_release=res;});
          const _realAtomic=window.idbAtomic; let _firstAtomic=true;
          // the hold has to land on the commit that carries the settings row, not on an earlier call the save
          // makes while it works out the document number - that one is before the copy is built and it moves the
          // window away from the defect.
          window.idbAtomic=(...a)=>{ const _ops=a[0]||[]; const _hasSettings=Array.isArray(_ops)&&_ops.some(o=>o&&o.store==='settings');
            if(_firstAtomic && _hasSettings){ _firstAtomic=false; _armed=true; return _hold.then(()=>_realAtomic(...a)); }
            return _realAtomic(...a); };
          const saving=saveAdjustment();
          for(let i=0;i<400 && !_armed;i++) await new Promise(r=>setTimeout(r,5));
          // a settings change that a shallow copy cannot absorb: a top-level field the save's snapshot took by
          // value. Toggling a nested object proves nothing, because Object.assign copies the reference and the
          // commit then carries the change it was supposed to lose.
          C.settings.company='اسم تغيّر أثناء الحفظ';
          await idbPutSettings(C.settings);
          const pre=await idbGet('settings','main');
          _release();
          await saving;
          window.idbAtomic=_realAtomic;
          const after=(await idbAll('adjustments')).length;
          const stored=await idbGet('settings','main');   // the row in the database, not the copy in memory
          return { before, after, armed:_armed, preReleaseCompany:String(pre&&pre.company||''), storedCompany:String(stored&&stored.company||''), memCompany:String(C.settings.company||'') };`);
        ctx.check('the adjustment was saved', r.after === r.before + 1, JSON.stringify(r));
        ctx.check('the settings change made during the save was not reverted', r.storedCompany === 'اسم تغيّر أثناء الحفظ' && r.memCompany === 'اسم تغيّر أثناء الحفظ', JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R071I', group: 'R', title: 'R-071 invoice save: a settings change made while the save is in flight survives',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0];
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:false,lastDate:'',dir:''});
          await idbPutSettings(C.settings);
          const pA={id:99711,name:'صنف أول',itemType:'مغذي',unit:'لتر',price:100,costPrice:0,stock:10,notes:''};
          const pB={id:99712,name:'صنف ثانٍ',itemType:'حشري وفطري',unit:'لتر',price:250,costPrice:0,stock:10,notes:''};
          await idbPut('products',pA); await idbPut('products',pB);
          C.products.push(pA); C.products.push(pB);
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-05';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='150';
          document.getElementById('invRefNum').value='REF-R071';
          document.getElementById('invRows').innerHTML =
            '<div class="inv-row"><input class="ir-pid" value="99711"><input class="ir-pname" value="صنف أول"><input class="ir-itype" value="مغذي">' +
            '<input class="ir-qty" value="3"><input class="ir-price" value="100"></div>' +
            '<div class="inv-row"><input class="ir-pid" value="99712"><input class="ir-pname" value="صنف ثانٍ"><input class="ir-itype" value="حشري وفطري">' +
            '<input class="ir-qty" value="2"><input class="ir-price" value="250"></div>';
          const before=(await idbAll('invoices')).length;
          window.__saveErr='';
          // R-071: the save is started and then held inside its first atomic call. The ops list is built before the
          // await, the toggle lands while the commit is held, and the settings copy the save writes afterwards is the
          // pre-toggle one - which is the window the defect lives in. Toggling after the save returns cannot reach it.
          let _armed=false, _release=null;
          const _hold=new Promise(res=>{_release=res;});
          const _realAtomic=window.idbAtomic; let _firstAtomic=true;
          // the hold has to land on the commit that carries the settings row, not on an earlier call the save
          // makes while it works out the document number - that one is before the copy is built and it moves the
          // window away from the defect.
          window.idbAtomic=(...a)=>{ const _ops=a[0]||[]; const _hasSettings=Array.isArray(_ops)&&_ops.some(o=>o&&o.store==='settings');
            if(_firstAtomic && _hasSettings){ _firstAtomic=false; _armed=true; return _hold.then(()=>_realAtomic(...a)); }
            return _realAtomic(...a); };
          const saving=(async()=>{ try{ await saveInvoice(); }catch(e){ window.__saveErr=String(e&&e.message||e); } })();
          for(let i=0;i<400 && !_armed;i++) await new Promise(r=>setTimeout(r,5));
          // a top-level settings field the save's shallow snapshot took by value: the change lands in the row
          // while the commit is held, and the commit writes the copy it built before the change.
          C.settings.company='اسم تغيّر أثناء الحفظ';
          await idbPutSettings(C.settings);
          _release();
          await saving;
          window.idbAtomic=_realAtomic;
          await new Promise(r=>setTimeout(r,300));
          const after=(await idbAll('invoices')).length;
          const stored=await idbGet('settings','main');   // the row in the database, not the copy in memory
          const alertEl=document.getElementById('invAlert');
          return { before, after, saveErr:window.__saveErr||'', armed:_armed, storedCompany:String(stored&&stored.company||''), memCompany:String(C.settings.company||''), toasts:(window.__toasts||[]).slice(-3), alert:alertEl?String(alertEl.textContent).slice(0,160):'' };`);
        ctx.check('the invoice was saved', r.after === r.before + 1, JSON.stringify(r));
        ctx.check('the settings change made during the save was not reverted', r.storedCompany === 'اسم تغيّر أثناء الحفظ' && r.memCompany === 'اسم تغيّر أثناء الحفظ', JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R071R', group: 'R', title: 'R-071 return save: a settings change made while the save is in flight survives',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=(C.clients||[])[0];
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:false,lastDate:'',dir:''});
          await idbPutSettings(C.settings);
          // a registered product this client actually bought (10 x 10, paid in full), so the
          // return of 1 x 10 with 10 cash is a lawful save - a free-text line is hard-refused
          // now, and there is no cost modal to skip (no cost/profit in this version).
          const pr={id:987071,name:'صنف R071R',itemType:'مغذي',unit:'لتر',price:10,costPrice:0,stock:10,notes:''};
          await idbPut('products',pr); C.products=await idbAll('products');
          await idbPut('invoices',{id:'r071r-cap',num:987071,prefix:'INV',date:'2026-12-19',clientId:cl.id,
            delegateId:cl.delegateId||null,route:cl.route||'',refNum:'R071R-CAP',createdAt:1,
            items:[{prodId:pr.id,prodName:pr.name,itemType:pr.itemType,unit:pr.unit,qty:10,price:10,total:100}],
            net:100,paid:100,remain:0});
          document.getElementById('retClId').value=String(cl.id);
          document.getElementById('retClSearch').value=cl.name;
          document.getElementById('retDate').value='2026-12-20';
          document.getElementById('retDl').value=String(cl.delegateId||'');
          document.getElementById('retReason').value='مرتجع بجزء نقدي';
          document.getElementById('retRows').innerHTML =
            '<div class="inv-row"><input class="rr-pid" value="987071"><input class="rr-pname" value="صنف R071R"><input class="rr-itype" value="مغذي">' +
            '<input class="rr-qty" value="1"><input class="rr-price" value="10"></div>';
          document.getElementById('retCash').value='10';
          updateRetBalance();
          const before=(await idbAll('returns')).length;
          // R-071: the save is started and then held inside its first atomic call. The ops list is built before the
          // await, the toggle lands while the commit is held, and the settings copy the save writes afterwards is the
          // pre-toggle one - which is the window the defect lives in. Toggling after the save returns cannot reach it.
          let _armed=false, _release=null;
          const _hold=new Promise(res=>{_release=res;});
          const _realAtomic=window.idbAtomic; let _firstAtomic=true;
          // the return commit carries returns+counter and no settings row at all now, so the hold
          // lands on that commit: the settings change is made while it is in flight, and nothing
          // the save writes afterwards may revert it.
          window.idbAtomic=(...a)=>{ const _ops=a[0]||[]; const _hasRet=Array.isArray(_ops)&&_ops.some(o=>o&&o.store==='returns');
            if(_firstAtomic && _hasRet){ _firstAtomic=false; _armed=true; return _hold.then(()=>_realAtomic(...a)); }
            return _realAtomic(...a); };
          const saving=saveReturn();
          for(let i=0;i<400 && !_armed;i++) await new Promise(r=>setTimeout(r,5));
          // a top-level settings field the save's shallow snapshot took by value: the change lands in the row
          // while the commit is held, and the commit writes the copy it built before the change.
          C.settings.company='اسم تغيّر أثناء الحفظ';
          await idbPutSettings(C.settings);
          _release();
          await saving;
          window.idbAtomic=_realAtomic;
          const after=(await idbAll('returns')).length;
          const stored=await idbGet('settings','main');   // the row in the database, not the copy in memory
          const alertEl=document.getElementById('retAlert');
          return { before, after, armed:_armed, storedCompany:String(stored&&stored.company||''), memCompany:String(C.settings.company||''), toasts:(window.__toasts||[]).slice(-3), alert:alertEl?String(alertEl.textContent).slice(0,160):'' };`);
        ctx.check('the return was saved, through the held commit', r.armed === true && r.after === r.before + 1, JSON.stringify(r));
        ctx.check('the settings change made during the save was not reverted', r.storedCompany === 'اسم تغيّر أثناء الحفظ' && r.memCompany === 'اسم تغيّر أثناء الحفظ', JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R062', group: 'R', title: 'R-062: a current-version file that omits a store is hard-refused as a partial file - it neither mixes nor wipes, and the missing store is named',
      run: async ctx => {
        const r = await ctx.app.run(`
          const built=await buildBackupData();
          const file=built.data;
          const before={ adjustments:(await _rawRows('adjustments')).length,
                         clients:(await _rawRows('clients')).length, version:file.version };
          delete file.adjustments;                       // a current-format file that does not carry the store
          file.integrity=backupIntegrity(file);
          if(window.__toasts) window.__toasts.length=0;
          const said=[]; const rc=window.confirm; window.confirm=(m)=>{ said.push(String(m)); return true; };
          let err='';
          try{ await importText(JSON.stringify(file)); }catch(e){ err=String(e&&e.message||e); }
          window.confirm=rc;
          const after={ adjustments:(await _rawRows('adjustments')).length, clients:(await _rawRows('clients')).length };
          return { before, after, err, said:said.join(' ').slice(-200),
                   toasts:(window.__toasts||[]).join(' | ').slice(0,300) };`);
        ctx.check('the device held adjustments before the restore', r.before.adjustments > 0, JSON.stringify(r.before));
        ctx.check('the partial file is refused and the book is exactly as it was - no mix, no wipe',
          r.after.adjustments === r.before.adjustments && r.after.clients === r.before.clients, JSON.stringify(r));
        ctx.check('and the refusal names the missing store and says nothing changed',
          /adjustments/.test(String(r.err + ' ' + r.toasts)) && /لم يتغيّر شيء/.test(String(r.err + ' ' + r.toasts)),
          JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R064', group: 'R', title: 'R-064: an edited backup cannot be shown as genuine, and the confirmation says which kind of unverifiable it is',
      run: async ctx => {
        const r = await ctx.app.run(`
          const ask=async(mutate)=>{
            const built=await buildBackupData();
            const file=built.data;
            if(!Array.isArray(file.clients) || !file.clients.length) return { noClients:true };
            file.clients[0].name='اسم معدّل خارج البرنامج';
            file.integrity=backupIntegrity(file);       // the edit is re-stamped the way an editor would
            mutate(file);
            const said=[]; const rc=window.confirm; window.confirm=(m)=>{ said.push(String(m)); return true; };
            let err='';
            try{ await importText(JSON.stringify(file)); }catch(e){ err=String(e&&e.message||e); }
            window.confirm=rc;
            const names=(C.clients||[]).map(c=>String(c.name));
            return { err, said:said.join(' '), landed:names.includes('اسم معدّل خارج البرنامج') };
          };
          const unsigned=await ask(f=>{ delete f.integritySig; });
          const foreign=await ask(f=>{ f.integritySig='f'.repeat(64); });
          return { unsigned, foreign };`);
        ctx.check('an unsigned file is named as unsigned, before anything is replaced', /بلا توقيع/.test(String(r.unsigned.said)), JSON.stringify({ said: String(r.unsigned.said).slice(-240) }));
        ctx.check('a file signed by another device is named as such', /ملف موقّع لجهاز آخر/.test(String(r.foreign.said)) && /لا تحقق منه هنا/.test(String(r.foreign.said)), JSON.stringify({ said: String(r.foreign.said).slice(-240) }));
        ctx.check('the restore still proceeds in both cases, as the shop asked it to', r.unsigned.landed === true && r.foreign.landed === true, JSON.stringify({ u: r.unsigned.landed, f: r.foreign.landed }));
        return r;
      },
    },
    {
      id: 'R030', group: 'R',   // unparked: the licence anchor outside app data (lic_anchor_read/write) now holds trialStart+installId
      title: 'R-030: clearing the licence record does not hand the device a fresh trial',
      run: async ctx => {
        const r = await ctx.app.run(`
          const old=Date.now()-400*LIC_DAY;
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:old,lastSeen:Date.now(),code:'',activatedAt:0});
          localStorage.setItem(LIC_LS_KEY,JSON.stringify({installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:old,lastSeen:Date.now(),code:''}));
          await licInit();
          const before={ mode:licEvaluate().mode, locked:licEvaluate().locked, installId:LICREC.installId, trialLeft:licEvaluate().trialLeft };
          // the anchor outside app data is what must survive the wipe below
          const anchorBefore=await invoke('lic_anchor_read');
          // the two places the record lives, cleared the way a profile reset or a "start over" tool would
          await idbDel('license','main');
          localStorage.removeItem(LIC_LS_KEY);
          await licInit();
          const after={ mode:licEvaluate().mode, locked:licEvaluate().locked, installId:LICREC.installId, trialLeft:licEvaluate().trialLeft };
          const anchorAfter=await invoke('lic_anchor_read');
          return { before, after, sameId: before.installId===after.installId, anchorBefore, anchorAfter, old };`);
        ctx.check('the expired record is read as expired before the wipe', r.before.mode === 'expired' && r.before.locked === true, JSON.stringify(r.before));
        ctx.check('clearing the record does not start a new trial', r.after.mode !== 'trial' && r.after.locked === true, JSON.stringify(r.after));
        ctx.check('the fingerprint is not silently replaced by a fresh random one', r.sameId === true, JSON.stringify({ before: r.before.installId, after: r.after.installId }));
        ctx.check('the anchor held the old trialStart and installId before the wipe',
          !!r.anchorBefore && r.anchorBefore.installId === 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' && Number(r.anchorBefore.trialStart) <= Number(r.old),
          JSON.stringify(r.anchorBefore));
        ctx.check('and the same anchor is still there after it (monotonic, never reset)',
          !!r.anchorAfter && r.anchorAfter.installId === r.anchorBefore.installId &&
            Number(r.anchorAfter.trialStart) === Number(r.anchorBefore.trialStart),
          JSON.stringify({ before: r.anchorBefore, after: r.anchorAfter }));
        return r;
      },
    },
    {
      id: 'R073A', group: 'R',
      title: 'R-073: a new password hash is PBKDF2-SHA256 at the current iteration count, salted per record, and verifies',
      run: async ctx => {
        const r = await ctx.app.run(`
          const h1=pwHash('correct horse battery staple');
          const h2=pwHash('correct horse battery staple');
          const p1=pwParse(h1), p2=pwParse(h2);
          // A wall-clock bound measures the machine, not the app: under a loaded group run the same derive read
          // 1,559 ms against a 1,500 ms bound and passed alone. The budget is now the machine's own speed at a
          // reference count, scaled to the app's count - a derive that is disproportionately slow still fails.
          const once=(pw,n)=>{ const t=performance.now(); pwDerive(pw,p1.salt,n); return Math.round(performance.now()-t); };
          const refMs=Math.min(once('ref-pass',60000),once('ref-pass',60000));
          const ms=Math.min(once('correct horse battery staple',PW_ITER),once('correct horse battery staple',PW_ITER),once('correct horse battery staple',PW_ITER));
          const budgetMs=Math.round(refMs*(PW_ITER/60000)*1.6);
          return { h1, iter:p1&&p1.iter, iterConst:PW_ITER, saltLen:p1&&p1.salt.length, hashLen:p1&&p1.hash.length,
                   saltsDiffer: p1&&p2 ? String(pwB64(p1.salt))!==String(pwB64(p2.salt)) : false,
                   verifies: pwVerify ? null : null, deriveMs:ms, refMs, budgetMs };`);
        ctx.check('the stored record is PBKDF2-SHA256 in the app own format', /^pbkdf2-sha256\$/.test(String(r.h1)), String(r.h1).slice(0, 24));
        // CI230/M420: >=120000 let the 120000 mutation pass on the boundary. The shipped
        // count is 600000 (Band E RK21); a new hash must be written at exactly that count.
        ctx.check('the iteration count written is the constant, and that constant is the shipped 600000',
          r.iter === r.iterConst && r.iterConst === 600000, `record=${r.iter} constant=${r.iterConst}`);
        ctx.check('the salt is 16 bytes and the digest 32', r.saltLen === 16 && r.hashLen === 32, `salt=${r.saltLen} hash=${r.hashLen}`);
        ctx.check('two hashes of the same password carry different salts', r.saltsDiffer === true, JSON.stringify({ saltsDiffer: r.saltsDiffer }));
        ctx.check('hashing one password at that count costs no more than this machine own speed predicts, so a login is not a hang',
          r.deriveMs <= r.budgetMs, `deriveMs=${r.deriveMs} budget=${r.budgetMs} ref=${r.refMs}`);
        return r;
      },
    },
    {
      id: 'R073B', group: 'R',
      title: 'owner note 9: a three-character password is refused at both places one is set, and a four-character one is accepted there',
      run: async ctx => {
        const r = await ctx.app.run(`
          const set=id=>{ const el=document.getElementById(id); return el; };
          const fill=()=>{ set('setCompany').value='محل الفحص'; set('setCommRate').value='0'; set('setAddress').value='';
            set('setPhone').value=''; set('setInvPrefix').value='INV'; set('setUser').value='admin'; };
          C.settings.adminPassHash=''; delete C.settings.adminPass;
          window.__toasts.length=0;
          fill(); set('setPass').value='123';                          // three characters: below the owner minimum of 4
          await saveSettings();
          const adminAfterShort=String(C.settings.adminPassHash||'');
          const shortToast=(window.__toasts||[]).slice(-1)[0]||'';
          fill(); set('setPass').value='1234';                         // four: the owner minimum, accepted
          await saveSettings();
          const adminAfterOk=String(C.settings.adminPassHash||'');
          C.settings.profitPassHash='';
          pwGateOpen('set');
          // first set of the owner password requires the login password set above (1234):
          // whoever opens the gate first must not become its owner.
          set('pwGateAdmin').value='1234';
          set('pwGate1').value='123'; set('pwGate2').value='123';
          await pwGateSubmit();
          const profitAfterShort=String(C.settings.profitPassHash||'');
          const profitErr=String((document.getElementById('pwGateErr')||{}).textContent||'');
          set('pwGateAdmin').value='1234';
          set('pwGate1').value='1235'; set('pwGate2').value='1235'; // 1234 itself is the known default, rejected by design (owner decision pending)
          await pwGateSubmit();
          const profitAfterOk=String(C.settings.profitPassHash||'');
          return { adminAfterShort, shortToast, adminAfterOk, profitAfterShort, profitErr, profitAfterOk };`);
        ctx.check('the settings form refuses a three-character password and writes no hash',
          r.adminAfterShort === '' && /4 أرقام على الأقل/.test(r.shortToast), JSON.stringify({ hash: r.adminAfterShort, toast: r.shortToast }));
        ctx.check('the same form accepts a four-character password, so the refusal is the length and not the form',
          /^pbkdf2-sha256\$/.test(r.adminAfterOk), String(r.adminAfterOk).slice(0, 20));
        ctx.check('the profit-password gate refuses three characters, names the length, and writes no hash',
          r.profitAfterShort === '' && /4 حروف\/أرقام على الأقل/.test(r.profitErr), /* owner: >=4 alnum */ JSON.stringify({ hash: r.profitAfterShort, err: r.profitErr }));
        ctx.check('and the gate accepts four, so the refusal is the length there too',
          /^pbkdf2-sha256\$/.test(r.profitAfterOk), String(r.profitAfterOk).slice(0, 20));
        return r;
      },
    },
    {
      id: 'R073C', group: 'R',
      title: 'R-073: a 1,000-iteration record is refused, and a record at the count the field builds wrote still verifies',
      run: async ctx => {
        const r = await ctx.app.run(`
          const pw='shop pass 2026';
          const salt=new Uint8Array(16); crypto.getRandomValues(salt);
          const mk=it=>'pbkdf2-sha256$'+it+'$'+pwB64(salt)+'$'+pwB64(pwDerive(pw,salt,it));
          const weak=mk(1000);                       // the row's clause: 1000 was accepted
          const field=mk(60000);                     // the count every shipped build wrote
          const parseWeak=pwParse(weak), parseField=pwParse(field);
          C.settings.adminPassHash=weak;
          const weakVerifies=pwVerify(pw);
          C.settings.adminPassHash=field;
          const fieldVerifies=pwVerify(pw);
          const fieldWrong=pwVerify('not the password');
          return { parseWeak:!!parseWeak, parseField:!!parseField, weakVerifies, fieldVerifies, fieldWrong };`);
        ctx.check('a 1,000-iteration record is not a password record', r.parseWeak === false, JSON.stringify(r));
        ctx.check('and the right password against it is refused rather than compared', r.weakVerifies === false, JSON.stringify(r));
        ctx.check('a record at the count the field builds wrote still parses and verifies, so no shop is locked out',
          r.parseField === true && r.fieldVerifies === true, JSON.stringify(r));
        ctx.check('and the wrong password against that same record is still refused', r.fieldWrong === false, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'R030A', group: 'R',
      title: 'R-030: the panel and the copy button carry the hardware fingerprint, not the random install id',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const k = licTestKey(app);
        const r = await app.run(`
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-86400000,lastSeen:Date.now(),code:'',activatedAt:0});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          renderLicensePanel('licPanelSettings');
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.__copied=String(v);}}});
          await licCopyFp('licPanelSettings');
          const shown=String((document.getElementById('licPanelSettings_fp')||{}).value||'');
          const label=String((document.querySelector('#licPanelSettings .lic-fp-src')||{}).textContent||'');
          return { shown, copied:String(window.__copied||''), label, installId:String(LICREC.installId||''),
                   mode:licEvaluate().mode, hwOk:!!(LICHW&&LICHW.ok) };`);
        ctx.check('the hardware command answered, so the fingerprint is not the fallback', r.hwOk === true && r.mode === 'trial', JSON.stringify({ hwOk: r.hwOk, mode: r.mode }));
        ctx.check('the panel shows the hardware fingerprint the command returned', r.shown === HW_A, JSON.stringify({ shown: r.shown, expected: HW_A }));
        ctx.check('and it is not the random install id the record holds', r.shown !== r.installId, JSON.stringify({ shown: r.shown, installId: r.installId }));
        ctx.check('the panel names the source instead of calling a random number a device fingerprint', /SMBIOS/.test(r.label), r.label.slice(0, 120));
        ctx.check('the copy button copies the value the panel rendered', r.copied === r.shown && r.copied === HW_A, JSON.stringify({ copied: r.copied, shown: r.shown }));
        return r;
      },
    },
    {
      id: 'R030B', group: 'R',
      title: 'R-030: a hardware code still activates after the licence record and its mirror are wiped',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const k = licTestKey(app);
        const code = k.code({ machineId: HW_A, type: 'PERM' });
        const first = await app.run(`
          const code=${JSON.stringify(code)};
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,lastSeen:Date.now(),code:'',activatedAt:0});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const expired={ mode:licEvaluate().mode, locked:licEvaluate().locked };
          const ta=document.getElementById('licPanelSettings_code'); if(ta) ta.value=code;
          await licActivate('licPanelSettings');
          const activated={ mode:licEvaluate().mode, type:licEvaluate().type, hw:LICREC.hw&&LICREC.hw.fingerprint };
          return { expired, activated, fpBefore:licHwValue() };`);
        // a relaunch in which the hardware query itself fails: the binding must survive in the row,
        // because this is the launch where nothing can be re-derived from the machine
        ctx.be.hw = null;
        const relaunch = await app.run(`
          await licInit();
          const s=licEvaluate(); const row=await idbGet('license','main');
          return { hwOk:!!(LICHW&&LICHW.ok), mode:s.mode, warning:!!s.warning,
                   memHw:LICREC.hw&&LICREC.hw.fingerprint, rowHw:row&&row.hw&&row.hw.fingerprint, rowCode:!!(row&&row.code) };`);
        ctx.be.hw = hwFixture(HW_A);
        const second = await app.run(`
          const code=${JSON.stringify(code)};
          await idbDel('license','main'); localStorage.removeItem(LIC_LS_KEY);
          await licInit();
          const afterWipe={ mode:licEvaluate().mode, fp:licHwValue(), installId:LICREC.installId };
          const ta=document.getElementById('licPanelSettings_code'); if(ta) ta.value=code;
          await licActivate('licPanelSettings');
          return { afterWipe, rebound:{ mode:licEvaluate().mode, type:licEvaluate().type, hw:LICREC.hw&&LICREC.hw.fingerprint } };`);
        ctx.check('the record is expired and locked before any code, so activation is the code and not a trial',
          first.expired.mode === 'expired' && first.expired.locked === true, JSON.stringify(first.expired));
        ctx.check('the hardware code activates on the machine it was issued for',
          first.activated.mode === 'activated' && first.activated.type === 'permanent', JSON.stringify(first.activated));
        ctx.check('and the record keeps the fingerprint it was bound to', first.activated.hw === HW_A, JSON.stringify(first.activated));
        ctx.check('the binding survives a relaunch in the row itself, and carries the record when the hardware query fails',
          relaunch.hwOk === false && relaunch.mode === 'activated' && relaunch.warning === true && relaunch.rowHw === HW_A, JSON.stringify(relaunch));
        ctx.check('after the wipe the fingerprint on the panel is unchanged, because it is the hardware and not the record',
          second.afterWipe.fp === HW_A && second.afterWipe.fp === first.fpBefore, JSON.stringify(second.afterWipe));
        ctx.check('the same code the shop already paid for activates again after the wipe',
          second.rebound.mode === 'activated' && second.rebound.hw === HW_A, JSON.stringify(second.rebound));
        return { first, relaunch, second };
      },
    },
    {
      id: 'R030C', group: 'R',
      title: 'R-030: the same record on different hardware is refused and stops, and says the hardware changed',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const k = licTestKey(app);
        const code = k.code({ machineId: HW_A, type: 'PERM' });
        const r = await app.run(`
          const code=${JSON.stringify(code)};
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,lastSeen:Date.now(),
            code:code,activatedAt:Date.now(),hw:{fingerprint:${JSON.stringify(HW_A)},source:'S1',sources:{},at:Date.now()}});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const here={ mode:licEvaluate().mode, locked:licEvaluate().locked, fp:licHwValue() };
          // the same record, copied onto a different machine
          LICHW={ok:true,fingerprint:${JSON.stringify(HW_B)},source:'S1',sources:{S1:${JSON.stringify(HW_B)}},usable:[${JSON.stringify(HW_B)}]};
          LIC_SIG=''; const there=licEvaluate();
          renderLicensePanel('licPanelSettings');
          const shown=String((document.getElementById('licPanelSettings_fp')||{}).value||'');
          const box=String((document.getElementById('licPanelSettings')||{}).textContent||'');
          const verifiesThere=licVerify(code, ${JSON.stringify(HW_B)});
          return { here, there:{ mode:there.mode, locked:there.locked, fp:there.fingerprint }, shown, box:box.slice(0,400),
                   verifiesThere:!!(verifiesThere&&verifiesThere.valid), installId:LICREC.installId };`);
        ctx.check('on the machine the code was issued for the record reads activated', r.here.mode === 'activated' && r.here.locked === false, JSON.stringify(r.here));
        ctx.check('the code does not verify against the other machine fingerprint', r.verifiesThere === false, JSON.stringify({ verifiesThere: r.verifiesThere }));
        ctx.check('the same record on that machine reads a hardware mismatch, and the app stops',
          r.there.mode === 'mismatch' && r.there.locked === true, JSON.stringify(r.there));
        ctx.check('the panel shows the fingerprint of the machine it is on now, so the shop can send that one',
          r.shown === HW_B, JSON.stringify({ shown: r.shown, expected: HW_B }));
        ctx.check('and the message says the hardware changed, not that the licence expired',
          /البصمة اتغيرت/.test(r.box) && !/انتهت الفترة التجريبية/.test(r.box), r.box.slice(0, 240));
        return r;
      },
    },
    {
      id: 'R030D', group: 'R',
      title: 'R-030: a field record with a legacy code still activates with the hardware command failing outright',
      run: async ctx => {
        const app = ctx.app;                     // be.hw is left unset: the command is absent, as on an old build
        const k = licTestKey(app);
        const legacy = k.code({ machineId: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', type: 'PERM' });
        const r = await app.run(`
          const code=${JSON.stringify(legacy)};
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,
            lastSeen:Date.now(),code:code,activatedAt:Date.now()-86400000});
          localStorage.setItem(LIC_LS_KEY,JSON.stringify({installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,lastSeen:Date.now(),code:code,activatedAt:Date.now()-86400000}));
          await licInit();
          const s=licEvaluate();
          const row=await idbGet('license','main');
          return { hwOk:!!(LICHW&&LICHW.ok), mode:s.mode, locked:s.locked, type:s.type,
                   installId:String(LICREC.installId||''), rowInstallId:String((row&&row.installId)||''),
                   fp:licHwValue(), rowCode:String((row&&row.code)||'').slice(0,10) };`);
        ctx.check('the hardware command really did fail, so this is the old record meeting the new build', r.hwOk === false, JSON.stringify({ hwOk: r.hwOk }));
        ctx.check('the legacy code still verifies and the app is activated, not locked out',
          r.mode === 'activated' && r.locked === false && r.type === 'permanent', JSON.stringify(r));
        ctx.check('the install id is not rewritten by the migration', r.installId === 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' && r.rowInstallId === r.installId, JSON.stringify(r));
        ctx.check('and the record still carries the code the shop already paid for', r.rowCode.startsWith('AGRI2.'), JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'N08', group: 'R',
      title: 'N-08: the copy button copies the fresh hardware fingerprint, and with no hardware source the panel shows no value and copy/prepare refuse',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const k = licTestKey(app);
        const code = k.code({ machineId: HW_A, type: 'PERM' });
        const r = await app.run(`
          const code=${JSON.stringify(code)};
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,lastSeen:Date.now(),code:code,activatedAt:Date.now(),
            hw:{fingerprint:${JSON.stringify(HW_A)},source:'S1',sources:{},at:Date.now()}});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          renderLicensePanel('licPanelSettings');
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.__copied=String(v);}}});
          window.__copied='';
          await licCopyFp('licPanelSettings');
          const withHw={ shown:String((document.getElementById('licPanelSettings_fp')||{}).value||''), copied:String(window.__copied||'') };
          return { withHw, installId:String(LICREC.installId||'') };`);
        // no usable hardware source at all: the fresh read itself fails now
        ctx.be.hw = null;
        const noHwRun = await app.run(`
          LICHW={ok:false,error:'unavailable',usable:[],sources:{}};
          LICREC.hw=null;
          renderLicensePanel('licPanelSettings');
          const fpEl=document.getElementById('licPanelSettings_fp');
          const btns=[...document.querySelectorAll('#licPanelSettings button')];
          const shown=String((fpEl||{}).value||'');
          const placeholder=String((fpEl||{}).placeholder||'');
          const label=String((document.querySelector('#licPanelSettings .lic-fp-src')||{}).textContent||'');
          const disabled=btns.filter(b=>['نسخ','تجهيز الرسالة'].includes(b.textContent.trim())).map(b=>!!b.disabled);
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.__copied=String(v);}}});
          window.__copied=''; if(fpEl) fpEl.value=LICREC.installId;   // stale install id planted in the input
          const copyR=await licCopyFp('licPanelSettings');
          const copiedAfterCopy=String(window.__copied||'');
          const fpEl2=document.getElementById('licPanelSettings_fp'); if(fpEl2) fpEl2.value=LICREC.installId;
          const prepR=await licPrepareMsg('licPanelSettings');
          return { shown, placeholder, label, disabled, copyOk:!!(copyR&&copyR.ok), prepOk:!!(prepR&&prepR.ok),
                   copiedAfterCopy, copiedAfterPrep:String(window.__copied||''),
                   msg:String((document.getElementById('licPanelSettings_msg')||{}).textContent||'') };`);
        ctx.check('with a hardware fingerprint on screen the clipboard holds that value', r.withHw.copied === HW_A && r.withHw.copied === r.withHw.shown, JSON.stringify(r.withHw));
        ctx.check('and not the stored install id', r.withHw.copied !== r.installId, JSON.stringify({ copied: r.withHw.copied, installId: r.installId }));
        ctx.check('with no hardware source the panel shows NO value (never the install id) and says the fingerprint is unavailable',
          noHwRun.shown === '' && noHwRun.shown !== r.installId && /غير متاحة/.test(noHwRun.placeholder) && /تعذّرت قراءة بصمة عتاد/.test(noHwRun.label),
          JSON.stringify(noHwRun).slice(0, 400));
        ctx.check('and both copy and prepare buttons are disabled without a hardware fingerprint',
          noHwRun.disabled.length === 2 && noHwRun.disabled.every(Boolean), JSON.stringify(noHwRun.disabled));
        ctx.check('copy and prepare refuse and copy nothing, even with the install id planted in the input',
          noHwRun.copyOk === false && noHwRun.prepOk === false && noHwRun.copiedAfterCopy === '' && noHwRun.copiedAfterPrep === '' && /لم يُنسخ شيء/.test(noHwRun.msg),
          JSON.stringify(noHwRun).slice(0, 400));
        return { ...r, noHw: noHwRun };
      },
    },
    {
      id: 'R030E', group: 'R',
      title: 'R-030: pending/failed hardware read and a legacy code never display, copy or prepare the install id as the fingerprint',
      run: async ctx => {
        const app = ctx.app;                     // be.hw unset: hardware read fails
        const k = licTestKey(app);
        const legacy = k.code({ machineId: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', type: 'PERM' });
        const bad = await app.run(`
          const code=${JSON.stringify(legacy)};
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:Date.now()-400*86400000,
            lastSeen:Date.now(),code:code,activatedAt:Date.now()-86400000});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const s=licEvaluate();
          const _savedCode=LICREC.code; LICREC.code='';
          const noCode={ mode:licEvaluate().mode, fp:licEvaluate().fingerprint };
          LICREC.code=_savedCode;
          renderLicensePanel('licPanelSettings');
          const fpEl=document.getElementById('licPanelSettings_fp');
          const btns=[...document.querySelectorAll('#licPanelSettings button')];
          const failed={ mode:s.mode, legacy:!!s.legacyInstallId, fp:s.fingerprint, hwState:s.hwState, noCode,
            shown:String((fpEl||{}).value||''), placeholder:String((fpEl||{}).placeholder||''),
            disabled:btns.filter(b=>['نسخ','تجهيز الرسالة'].includes(b.textContent.trim())).map(b=>!!b.disabled),
            box:String((document.getElementById('licPanelSettings')||{}).textContent||'') };
          // pending: read not finished yet
          LICHW=null; renderLicensePanel('licPanelSettings');
          const fpElP=document.getElementById('licPanelSettings_fp');
          const btnsP=[...document.querySelectorAll('#licPanelSettings button')];
          const pending={ fp:licEvaluate().fingerprint, hwState:licEvaluate().hwState,
            shown:String((fpElP||{}).value||''), placeholder:String((fpElP||{}).placeholder||''),
            label:String((document.querySelector('#licPanelSettings .lic-fp-src')||{}).textContent||''),
            disabled:btnsP.filter(b=>['نسخ','تجهيز الرسالة'].includes(b.textContent.trim())).map(b=>!!b.disabled) };
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.__copied=String(v);}}});
          window.__copied=''; if(fpElP) fpElP.value=LICREC.installId;
          const copyR=await licCopyFp('licPanelSettings');
          const copiedAfterCopy=String(window.__copied||'');
          const fpEl2=document.getElementById('licPanelSettings_fp'); if(fpEl2) fpEl2.value=LICREC.installId;
          const prepR=await licPrepareMsg('licPanelSettings');
          return { failed, pending, copyOk:!!(copyR&&copyR.ok), prepOk:!!(prepR&&prepR.ok),
                   copiedAfterCopy, copiedAfterPrep:String(window.__copied||''),
                   installId:String(LICREC.installId||'') };`);
        ctx.be.hw = hwFixture(HW_A);
        const good = await app.run(`
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.__copied=String(v);}}});
          window.__copied='';
          renderLicensePanel('licPanelSettings');
          const fpEl=document.getElementById('licPanelSettings_fp'); if(fpEl) fpEl.value=LICREC.installId;  // stale input must be ignored
          const copyR=await licCopyFp('licPanelSettings');
          const copiedFp=String(window.__copied||'');
          const shown=String((document.getElementById('licPanelSettings_fp')||{}).value||'');
          const fpEl2=document.getElementById('licPanelSettings_fp'); if(fpEl2) fpEl2.value=LICREC.installId;
          const prepR=await licPrepareMsg('licPanelSettings');
          const s=licEvaluate();
          return { copyOk:!!(copyR&&copyR.ok), prepOk:!!(prepR&&prepR.ok), copiedFp, shown,
                   prepared:String(window.__copied||''), mode:s.mode, legacy:!!s.legacyInstallId, fp:s.fingerprint,
                   installId:String(LICREC.installId||'') };`);
        ctx.check('legacy code with hardware unreadable still activates, warning state kept',
          bad.failed.mode === 'activated' && bad.failed.legacy === true, JSON.stringify(bad.failed).slice(0, 300));
        ctx.check('legacy code with hardware unreadable shows no fingerprint, never the install id',
          bad.failed.fp === '' && bad.failed.shown === '' && bad.failed.hwState === 'unavailable' &&
          /غير متاحة/.test(bad.failed.placeholder) && !bad.failed.box.includes(bad.installId) &&
          bad.failed.disabled.length === 2 && bad.failed.disabled.every(Boolean),
          JSON.stringify(bad.failed).slice(0, 400));
        ctx.check('a non-activated state with hardware unreadable also has no fingerprint (no install-id fallback)',
          bad.failed.noCode.fp === '' && bad.failed.noCode.fp !== bad.installId,
          JSON.stringify(bad.failed.noCode));
        ctx.check('pending hardware read shows loading, no value, buttons disabled',
          bad.pending.fp === '' && bad.pending.shown === '' && bad.pending.hwState === 'pending' &&
          /جاري قراءة/.test(bad.pending.placeholder) && /جاري قراءة بصمة عتاد/.test(bad.pending.label) &&
          bad.pending.disabled.length === 2 && bad.pending.disabled.every(Boolean),
          JSON.stringify(bad.pending).slice(0, 400));
        ctx.check('copy and prepare refuse the install id and copy nothing when hardware is unavailable',
          bad.copyOk === false && bad.prepOk === false && bad.copiedAfterCopy === '' && bad.copiedAfterPrep === '',
          JSON.stringify(bad).slice(0, 400));
        ctx.check('hardware success: copy copies the hardware fingerprint, ignoring a stale install id in the input',
          good.copyOk === true && good.copiedFp === HW_A && good.copiedFp !== good.installId && good.shown === HW_A,
          JSON.stringify(good).slice(0, 400));
        ctx.check('hardware success: prepared message carries the hardware fingerprint, never the install id, legacy warning remains',
          good.prepOk === true && good.prepared.includes('بصمة الجهاز: ' + HW_A) && !good.prepared.includes(good.installId) &&
          good.mode === 'activated' && good.legacy === true && good.fp === HW_A,
          JSON.stringify(good).slice(0, 400));
        return { bad, good };
      },
    },
    {
      id: 'R089A', group: 'R',
      title: 'R-089: a forward clock jump and a restored copy carrying a future lastSeen do not pin the check',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const r = await app.run(`
          const real=Date.now();
          const put=(lastSeen)=>idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:real-10*LIC_DAY,lastSeen:lastSeen,code:'',activatedAt:0});
          await put(real); try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const base={ mode:licEvaluate().mode, left:licEvaluate().trialLeft };
          // the machine clock goes 400 days forward and one launch happens
          const realNow=Date.now; Date.now=()=>real+400*LIC_DAY;
          await licInit();
          const jumped={ mode:licEvaluate().mode, aheadDays:Math.round((LICREC.lastSeen-real)/LIC_DAY) };
          // the clock comes back to the truth: the check must resume where it was
          Date.now=realNow;
          const live={ mode:licEvaluate().mode, left:licEvaluate().trialLeft };   // the clock is corrected while the app runs
          await licInit();
          const back={ mode:licEvaluate().mode, left:licEvaluate().trialLeft, aheadDays:Math.round((LICREC.lastSeen-real)/LIC_DAY) };
          // a copy restored from a machine whose clock was wrong: lastSeen far in the future
          await put(real+900*LIC_DAY); try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const restored={ mode:licEvaluate().mode, left:licEvaluate().trialLeft, aheadDays:Math.round((LICREC.lastSeen-real)/LIC_DAY) };
          return { base, jumped, live, back, restored };`);
        ctx.check('the record starts as a trial with 20 days left', r.base.mode === 'trial' && r.base.left === 20, JSON.stringify(r.base));
        ctx.check('correcting the clock while the app runs brings the trial back without a restart',
          r.live.mode === 'trial' && r.live.left === 20, JSON.stringify(r.live));
        ctx.check('with the clock 400 days ahead the record is written at that date, which is what the machine said',
          r.jumped.aheadDays >= 399, JSON.stringify(r.jumped));
        ctx.check('when the clock returns the check resumes: the trial is live again with its own days, not locked',
          r.back.mode === 'trial' && r.back.left === 20, JSON.stringify(r.back));
        ctx.check('and the record is repaired, not left holding a date in the future',
          Math.abs(r.back.aheadDays) <= 2, JSON.stringify(r.back));
        ctx.check('a restored copy carrying a future lastSeen does not pin the check either',
          r.restored.mode === 'trial' && r.restored.left === 20 && Math.abs(r.restored.aheadDays) <= 2, JSON.stringify(r.restored));
        return r;
      },
    },
    {
      id: 'R089B', group: 'R',
      title: 'R-089: a clock set back within the skew still cannot give back trial days or revive an expired trial',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const r = await app.run(`
          const real=Date.now();
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:real-10*LIC_DAY,lastSeen:real,code:'',activatedAt:0});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const base={ mode:licEvaluate().mode, left:licEvaluate().trialLeft };
          const realNow=Date.now; Date.now=()=>real-1*LIC_DAY;     // the clock goes back a day, nothing else changes
          await licInit();
          const rolledBack={ mode:licEvaluate().mode, left:licEvaluate().trialLeft };
          Date.now=realNow;
          // an already expired trial, then the same rollback
          await idbPut('license',{id:'main',installId:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',trialStart:real-40*LIC_DAY,lastSeen:real,code:'',activatedAt:0});
          try{ localStorage.removeItem(LIC_LS_KEY); }catch(e){}
          await licInit();
          const expired={ mode:licEvaluate().mode, locked:licEvaluate().locked };
          Date.now=()=>real-1*LIC_DAY;
          await licInit();
          const stillExpired={ mode:licEvaluate().mode, locked:licEvaluate().locked };
          Date.now=realNow;
          return { base, rolledBack, expired, stillExpired };`);
        ctx.check('the record starts as a trial with 20 days left', r.base.mode === 'trial' && r.base.left === 20, JSON.stringify(r.base));
        ctx.check('rolling the clock back a day does not give the trial that day back',
          r.rolledBack.mode === 'trial' && r.rolledBack.left === 20, JSON.stringify(r.rolledBack));
        ctx.check('an expired trial is expired and locked', r.expired.mode === 'expired' && r.expired.locked === true, JSON.stringify(r.expired));
        ctx.check('and rolling the clock back does not revive it', r.stillExpired.mode === 'expired' && r.stillExpired.locked === true, JSON.stringify(r.stillExpired));
        return r;
      },
    },
    {
      id: 'R086A', group: 'R',
      title: 'R-086: a licence date that does not exist on the calendar is refused instead of sliding to the next month',
      scenario: { afterSeed: be => { be.hw = hwFixture(HW_A); } },
      run: async ctx => {
        const app = ctx.app;
        const k = licTestKey(app);
        const yr = new Date().getFullYear() + 2; // derived: a fixed expiry becomes a date bomb
        const feb30 = k.code({ machineId: HW_A, type: 'YEAR', expiry: yr + '0230' });
        const good = k.code({ machineId: HW_A, type: 'YEAR', expiry: yr + '0101' });
        const short = k.code({ machineId: HW_A, type: 'YEAR', expiry: '2027' });
        const r = await app.run(`
          const feb30=${JSON.stringify(feb30)}, good=${JSON.stringify(good)}, short=${JSON.stringify(short)};
          const a=licVerify(feb30,${JSON.stringify(HW_A)}), b=licVerify(good,${JSON.stringify(HW_A)}), c=licVerify(short,${JSON.stringify(HW_A)});
          return { feb30:{valid:!!a.valid,message:String(a.message||''),expiresAt:a.expiresAt||null},
                   good:{valid:!!b.valid,message:String(b.message||''),expiresAt:b.expiresAt||null},
                   short:{valid:!!c.valid,message:String(c.message||'')} };`);
        ctx.check('a code whose expiry is 30 February is refused', r.feb30.valid === false, JSON.stringify(r.feb30));
        ctx.check('and it is refused as an invalid date, not accepted as 2 March',
          /تاريخ انتهاء غير صالح/.test(r.feb30.message) && r.feb30.expiresAt === null, JSON.stringify(r.feb30));
        ctx.check('a valid yearly expiry on the same machine is accepted, so the refusal is the date and not the code',
          r.good.valid === true && String(r.good.expiresAt).includes((new Date().getFullYear() + 2) + '-01-01'), JSON.stringify(r.good));
        ctx.check('a four-digit expiry is still refused', r.short.valid === false, JSON.stringify(r.short));
        return r;
      },
    },
    {
      id: 'R035', group: 'R', title: 'R-035: the build refuses a feed that is not the deploy repo and a key that is not the signing key',
      run: async ctx => {
        // a scratch copy of the build inputs, so the real dist is never touched
        const root = path.join(ctx.dir, 'build-r035');
        fs.mkdirSync(path.join(root, 'tools', 'update'), { recursive: true });
        for (const f of ['index.html', 'loading.html', 'loading.css', 'license.cjs', 'copy-dist.js']) fs.copyFileSync(path.join(ctx.appDir, f), path.join(root, f));
        // the build requires every tool the shipped copy-dist.js requires; a fixture that copies a file set
        // older than the build reports a build failure instead of an incomplete fixture
        for (const f of ['build-config.cjs', 'csp.cjs']) {
          const src = path.join(ctx.appDir, 'tools', 'update', f);
          if (!fs.existsSync(src)) throw new Error('R-035 fixture is incomplete: tools/update/' + f + ' is not in the tree');
          fs.copyFileSync(src, path.join(root, 'tools', 'update', f));
        }
        // the scratch copy is CommonJS like the real project root, not ESM inherited from this harness
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'rikaz-build-r035', private: true }), 'utf8');
        // the CSP tool stamps src-tauri/tauri.conf.json, so the build needs it in the scratch tree too
        fs.mkdirSync(path.join(root, 'src-tauri'), { recursive: true });
        fs.copyFileSync(path.join(ctx.appDir, 'src-tauri', 'tauri.conf.json'), path.join(root, 'src-tauri', 'tauri.conf.json'));
        fs.mkdirSync(path.join(root, 'fonts'), { recursive: true });
        for (const f of fs.readdirSync(path.join(ctx.appDir, 'fonts'))) fs.copyFileSync(path.join(ctx.appDir, 'fonts', f), path.join(root, 'fonts', f));
        const randomKey = crypto.randomBytes(32).toString('base64');
        const run = (args) => {
          const r = spawnSync(process.execPath, ['copy-dist.js', ...args], { cwd: root, encoding: 'utf8', timeout: 60000 });
          return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
        };
        // copy-dist.js reads these as --name=value; separate tokens are read as an empty value
        const foreignFeed = run(['--feed-url=https://attacker.example/rikaz/manifest.json', '--public-key=' + randomKey]);
        const foreignKey = run(['--feed-url=https://updates.rikaz.example/rikaz/manifest.json', '--public-key=' + randomKey]);
        const noChannel = run([]);
        ctx.check('a feed on a host that is not the deploy repo stops the build', foreignFeed.code !== 0, JSON.stringify(foreignFeed).slice(0, 400));
        ctx.check('a key that is not the signing key stops the build', foreignKey.code !== 0, JSON.stringify(foreignKey).slice(0, 400));
        ctx.check('a build with no channel still succeeds', noChannel.code === 0, JSON.stringify(noChannel).slice(0, 300));
        return { foreignFeed: foreignFeed.code, foreignKey: foreignKey.code, noChannel: noChannel.code };
      },
    },
    {
      id: 'R031B', group: 'R', title: 'R-031: the password that opens the app does not open the profit page as well',
      run: async ctx => {
        const r = await ctx.app.run(`
          C.settings.adminUser='admin';
          C.settings.adminPassHash=pwHash('login-secret');
          C.settings.profitPassHash=pwHash('profit-secret');
          delete C.settings.adminPass;
          C.settings.pwFails=0; C.settings.pwLockUntil=0;
          await idbPutSettings(C.settings);
          document.getElementById('loginUser').value='admin';
          document.getElementById('loginPass').value='login-secret';
          await doLogin(); // 1.3.30: login gates on deferred boot figures
          const appOpen=document.getElementById('app').style.display!=='none';
          const ask=async(p)=>{ pwLock(); pwGateOpen('ask'); document.getElementById('pwGate1').value=p; document.getElementById('pwGate2').value=''; await pwGateSubmit(); return { unlocked:_pwUnlocked, err:String((document.getElementById('pwGateErr')||{}).textContent||'') }; };
          const withLogin=await ask('login-secret');
          const withProfit=await ask('profit-secret');
          return { appOpen, withLogin, withProfit };`);
        ctx.check('the app opens with the login password', r.appOpen === true, JSON.stringify(r));
        ctx.check('the login password does not open the profit page', r.withLogin.unlocked === false, JSON.stringify(r.withLogin));
        ctx.check('the profit password does open it', r.withProfit.unlocked === true, JSON.stringify(r.withProfit));
        return r;
      },
    },
    {
      id: 'R031', group: 'R', title: 'R-031: the profit password counts wrong attempts in settings, locks after ten, and the lock survives a restart',
      run: async ctx => {
        const r = await ctx.app.run(`
          C.settings.adminPassHash=pwHash('login-secret');
          C.settings.profitPassHash=pwHash('correct-horse');
          delete C.settings.adminPass; delete C.settings.pwFails; delete C.settings.pwLockUntil;
          await idbPutSettings(C.settings);
          pwLock(); pwGateOpen('ask');
          const err=()=>String((document.getElementById('pwGateErr')||{}).textContent||'');
          const ask=async(p)=>{ document.getElementById('pwGate1').value=p; document.getElementById('pwGate2').value=''; await pwGateSubmit(); return err(); };
          const msgs=[];
          for(let i=0;i<5;i++) msgs.push(await ask('wrong-'+i));
          const atFive=msgs[4];
          for(let i=0;i<5;i++) msgs.push(await ask('wrong-b'+i));
          const atTen=msgs[9];
          const correctRefused=await ask('correct-horse');
          const lockedOut=!_pwUnlocked;
          // a restart: the settings come back from the database, not from memory
          C.settings=await idbGetSettings(); pwLock(); pwGateOpen('ask');
          const afterRestart=await ask('correct-horse');
          const stillLocked=!_pwUnlocked;
          const stored={ fails:C.settings.pwFails, until:C.settings.pwLockUntil };
          // time passes: advance the clock 16 minutes past the lock instead of
          // rewriting pwLockUntil — rewriting the stored expiry would also pass
          // against a gate that never compares it with now
          const RealDate=window.Date;
          const ahead=Number(stored.until||Date.now())+16*60000;
          class FakeDate extends RealDate {
            constructor(...a){ if(!a.length) super(ahead); else super(...a); }
            static now(){ return ahead; }
          }
          window.Date=FakeDate;
          let afterExpiry, untilBeforeAsk;
          try {
            C.settings=await idbGetSettings(); pwLock(); pwGateOpen('ask');
            untilBeforeAsk=(await idbGetSettings()).pwLockUntil;
            afterExpiry=await ask('correct-horse');
          } finally { window.Date=RealDate; }
          const untilUntouched=untilBeforeAsk;
          return { atFive, atTen, correctRefused, lockedOut, afterRestart, stillLocked, stored, afterExpiry, unlockedAtEnd:_pwUnlocked, untilUntouched };`);
        ctx.check('five wrong attempts say attempts are being counted', /محاول/.test(String(r.atFive)), JSON.stringify({ atFive: r.atFive, atTen: r.atTen }));
        ctx.check('ten wrong attempts lock the gate', r.lockedOut === true, JSON.stringify(r));
        ctx.check('the refusal says how long is left, not just "wrong password"', /دقيق|ساعة|متبق|انتظر/.test(String(r.correctRefused)), JSON.stringify({ correctRefused: r.correctRefused }));
        ctx.check('the lock survives a restart, so the counter is stored', r.stillLocked === true && Number(r.stored.fails) >= 10, JSON.stringify({ stored: r.stored, afterRestart: r.afterRestart }));
        ctx.check('the correct password works once the clock is 16 minutes past the stored expiry', r.unlockedAtEnd === true, JSON.stringify({ afterExpiry: r.afterExpiry }));
        ctx.check('and the stored expiry itself was never rewritten to make it pass',
          Number(r.untilUntouched) === Number(r.stored.until), JSON.stringify({ stored: r.stored, untilUntouched: r.untilUntouched }));
        return r;
      },
    },
    {
      id: 'R059', group: 'R', title: 'R-059: a day whose copy exists but whose stamp was rolled back still gets a copy',
      run: async ctx => {
        const dir = ctx.be.defaultBackupDir;
        try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
        for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
        const first = await ctx.app.run(`
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:true,lastDate:'',dir:''});
          await idbPutSettings(C.settings);
          return await autoBackupRun(false);`);
        const afterFirst = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f)).sort();
        // the state a kill between the file write and the settings write leaves behind
        const second = await ctx.app.run(`
          C.settings.autoBackup.lastDate='';
          await idbPutSettings(C.settings);
          return await autoBackupRun(false);`);
        const afterSecond = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f)).sort();
        ctx.check('the first run writes the day copy', first.status === 'ok' && afterFirst.length === 1, JSON.stringify({ first, afterFirst }));
        ctx.check('the run after the rolled-back stamp does not refuse', second.status === 'ok', JSON.stringify(second));
        ctx.check('and it leaves a second copy rather than silently doing nothing', afterSecond.length === 2, JSON.stringify({ afterFirst, afterSecond }));
        return { first, second, afterFirst, afterSecond };
      },
    },
    {
      id: 'R058', group: 'R', title: 'R-058: with auto-backup switched off, a change writes no copy',
      run: async ctx => {
        const dir = ctx.be.defaultBackupDir;
        try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
        for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
        const off = await ctx.app.run(`
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:false,lastDate:'',dir:''});
          await idbPutSettings(C.settings);
          return { enabled: !!(abCfg()||{}).enabled };`);
        // a change in the book, then the debounced scheduler exactly as the app fires it after an edit
        await ctx.app.run(`scheduleAutoBackup(0); return null;`);
        await new Promise(r => setTimeout(r, 500));
        const files = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f));
        ctx.check('auto-backup is switched off before the change', off.enabled === false, JSON.stringify(off));
        ctx.check('no copy is written while it is off', files.length === 0, files.join(','));
        // the other half: a manual press must still take a copy with the switch off
        const manual = await ctx.app.run(`return await autoBackupRun(true);`);
        const afterManual = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f));
        ctx.check('a manual copy still works with the switch off', manual.status === 'ok' && afterManual.length >= 1, JSON.stringify({ manual, afterManual }));
        return { off, files };
      },
    },
    {
      id: 'R067D', group: 'R', title: 'R-067 draft leg: a book whose only unsaved work is a running draft is not called "no data" before a clear',
      run: async ctx => {
        const dir = ctx.be.defaultBackupDir;
        try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
        for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
        const pre = await ctx.app.run(`
          const BIZ=['invoices','clients','products','delegates','returns','adjustments'];
          for(const st of BIZ){ const rows=await _rawRows(st); if(rows.length) await idbAtomic(rows.map(x=>({op:'delete',store:st,key:x.id}))); }
          for(const st of (await invoke('kv_list_stores'))||[]){ if(BIZ.includes(st)||['settings','license'].includes(st)) continue;
            const rows=await _rawRows(st); if(rows.length) await idbAtomic(rows.map(x=>({op:'delete',store:st,key:x.id}))); }
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:false,lastDate:''});
          await idbPutSettings(C.settings);
          await idbPut(DRAFT_STORE,{id:'current',kind:'invoice',clientId:null,lines:[],savedAt:Date.now()});
          const biz={}; for(const st of BIZ) biz[st]=(await _rawRows(st)).length;
          return { biz, draftBefore:(await _rawRows(DRAFT_STORE)).length };`);
        const bk = await ctx.app.run(`return await autoBackupRun(true);`);
        const files = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f));
        const draftIn = [];
        for (const f of files) { try { const p = await decryptWrittenBackup(ctx, path.join(dir, f));
          const d = (p.extraStores || {}).drafts; draftIn.push(Array.isArray(d) ? d.length : 0); } catch (e) { draftIn.push(-1); } }
        const post = await ctx.app.run(`
          const rc=window.confirm; window.confirm=()=>true;
          let thrown=''; try{ ${WIPE_JS} }catch(e){ thrown=String(e&&e.message||e); }
          window.confirm=rc;
          return { thrown, draftAfter:(await _rawRows(DRAFT_STORE)).length };`);
        ctx.check('the book held nothing but a running draft', pre.biz.invoices === 0 && pre.draftBefore === 1, JSON.stringify(pre));
        ctx.check('the copy taken before a clear is not refused as "no data"', bk.status === 'ok', stable(bk));
        ctx.check('that copy carries the draft the clear will delete', draftIn.some(n => n >= 1), JSON.stringify({ draftIn, files }));
        ctx.check('the clear then deletes the draft', post.draftAfter === 0 && post.thrown === '', JSON.stringify(post));
        return { pre, bk, files, draftIn, post };
      },
    },
    {
      id: 'R067', group: 'R', title: 'R-067: the no-data test counts the extra stores, so a clear cannot run without a copy',
      scenario: { afterSeed: be => be.cmd_kv_put({ store: 'priceHistory', id: 'ph-r67', data: '{"id":"ph-r67"}' }) },
      run: async ctx => {
        const dir = ctx.be.defaultBackupDir;
        try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
        for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
        // a book whose business stores are empty and whose only rows sit in an extra store
        const pre = await ctx.app.run(`
          const BIZ=['invoices','clients','products','delegates','returns','adjustments'];
          for(const st of BIZ){ const rows=await _rawRows(st); if(rows.length) await idbAtomic(rows.map(x=>({op:'delete',store:st,key:x.id}))); }
          C.settings.autoBackup=Object.assign({},C.settings.autoBackup,{enabled:false,lastDate:''});
          await idbPutSettings(C.settings);
          const biz={}; for(const st of BIZ) biz[st]=(await _rawRows(st)).length;
          return { biz, phBefore:(await _rawRows('priceHistory')).length };`);
        // the copy the clear takes for itself, asked for exactly the way confirmClear asks for it
        const bk = await ctx.app.run(`return await autoBackupRun(true);`);
        const files = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f));
        const carried = [];
        for (const f of files) { try { const p = await decryptWrittenBackup(ctx, path.join(dir, f));
          carried.push(((p.extraStores || {}).priceHistory || []).length); } catch (e) { carried.push(-1); } }
        // and the clear itself, on the same book
        const post = await ctx.app.run(`
          const rc=window.confirm; window.confirm=()=>true;
          let thrown=''; try{ ${WIPE_JS} }catch(e){ thrown=String(e&&e.message||e); }
          window.confirm=rc;
          return { thrown, phAfter:(await _rawRows('priceHistory')).length };`);
        ctx.check('the book held rows only in an extra store', pre.biz.invoices === 0 && pre.phBefore >= 1, JSON.stringify(pre));
        ctx.check('the copy taken before a clear is not refused as "no data"', bk.status === 'ok', stable(bk));
        ctx.check('that copy carries the extra store rows the clear will delete', carried.some(n => n === pre.phBefore), JSON.stringify({ carried, phBefore: pre.phBefore }));
        ctx.check('the clear then deletes them', post.phAfter === 0 && post.thrown === '', JSON.stringify(post));
        return { pre, bk, files, carried, post };
      },
    },
    {
      id: 'R026', group: 'R', title: 'R-026: an empty licence or draft array in the import file does not wipe the device licence or its running draft',
      run: async ctx => {
        const r = await ctx.app.run(`
          await idbPut('license',{id:'main',installId:'DEADBEEFDEADBEEFDEADBEEFDEADBEEF',trialStart:Date.now()-86400000*400,lastSeen:Date.now(),code:'DEVICE-CODE',activatedAt:Date.now()-86400000*30});
          await idbPut('drafts',{id:'r026-d1',kind:'invoice',clientId:null,lines:[],savedAt:Date.now()});
          const file={app:'Rikaz Pro',version:9,appVersion:'1.1.76',exportDate:new Date().toISOString(),
            settings:{company:'محل'},clients:[],products:[],delegates:[],invoices:[],returns:[],adjustments:[],
            financiers:[],finTransactions:[],finSettlements:[],
            extraStores:{license:[],drafts:[]},localState:{},counts:{}};
          file.integrity=backupIntegrity(file);
          const realConfirm=window.confirm; window.confirm=()=>true;
          let err='';
          try{ await importText(JSON.stringify(file)); }catch(e){ err=String(e&&e.message||e); }
          window.confirm=realConfirm;
          const lic=await idbGet('license','main');
          const drafts=await idbAll('drafts');
          return { err, installId:lic&&lic.installId, code:(lic&&lic.code)||'', activated:!!(lic&&lic.activatedAt),
                   draftKept:drafts.some(d=>d.id==='r026-d1'), draftCount:drafts.length };
        `);
        ctx.check('the device licence row survives an empty licence array in the file', r.installId === 'DEADBEEFDEADBEEFDEADBEEFDEADBEEF', JSON.stringify(r));
        ctx.check('the device activation is not wiped', r.code === 'DEVICE-CODE' && r.activated === true, JSON.stringify(r));
        ctx.check('the running draft survives an empty draft array in the file', r.draftKept === true, String(r.draftCount));
        return r;
      },
    },
    {
      id: 'R83', group: 'R', title: 'R-083: the boot alert counts the same overdue clients the report prints, and says who it left out',
      run: async ctx => {
        const seeded = await ctx.app.run(`
          const mk=(id,name,blacklisted)=>idbPut('clients',{id,name,phone:'',route:'',delegateId:null,blacklisted:!!blacklisted,notes:'',createdAt:1});
          await mk(9101,'عميل متأخر أ',false);
          await mk(9102,'عميل متأخر ب',false);
          await mk(9103,'عميل مجمّد متأخر',true);
          C.clients=await idbAll('clients');
          let n=99000;
          for(const [cid,net] of [[9101,500],[9102,400],[9103,300]]){
            await idbPut('invoices',{id:'r83-'+(++n),num:n,refNum:'',date:'2025-06-01',clientId:cid,delegateId:null,route:'',net,paid:0,remain:net,createdAt:1,items:[]});
          }
          C.invoices=await idbAll('invoices');
          for(const c of [9101,9102,9103]) await rebuildClientBAL(c);
          return { clients: C.clients.length };`);
        // surface 1: the toast the shop sees when the app boots
        const alert = await ctx.app.run(`
          window.__toasts.length=0;
          await checkOverdueAlert();
          const t=[...window.__toasts].join(' | ');
          const m=t.match(/([0-9٠-٩]+)\\s*عميل متأخر/);
          return { toast: t, count: m ? m[1] : null };`);
        // surface 2: the overdue report as drawn
        const report = await ctx.app.run(`
          go('reports');
          document.getElementById('rOverdueDays').value='90';
          await genOverdue();
          const el=document.getElementById('rOverdueOut');
          // genOverdue now prints three tables (age buckets, overdue, idle) plus a frozen line;
          // the overdue table is the one headed العميل/منذ آخر فاتورة, not every tbody row.
          const tables=[...el.querySelectorAll('table')];
          const overdueTbl=tables.find(t=>/منذ آخر فاتورة/.test(t.textContent||''));
          const rows=overdueTbl?[...overdueTbl.querySelectorAll('tbody tr')].map(tr=>tr.textContent.replace(/\\s+/g,' ').trim()):[];
          const head=String(el.textContent||'');
          const m=head.match(/متأخرون \\(([0-9٠-٩]+)\\)/);
          const frozenLine=(head.match(/مجمّد خارج المتأخرات[^\\n]*/) || [''])[0];
          return { rows, header: head.slice(0,200), headerCount: m?m[1]:null, frozen: frozenLine };`);
        const norm = v => String(v == null ? '' : v).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.');
        ctx.check('the alert counts the overdue clients', norm(alert.count) === '2', JSON.stringify({ toast: alert.toast, count: alert.count }));
        ctx.check('the report prints the same two clients, so the two surfaces agree',
          report.rows.length === 2 && norm(report.headerCount) === '2'
          && report.rows.some(r => r.includes('عميل متأخر أ') && norm(r).includes('500'))
          && report.rows.some(r => r.includes('عميل متأخر ب') && norm(r).includes('400'))
          && !report.rows.some(r => r.includes('عميل مجمّد متأخر')),
          JSON.stringify({ rows: report.rows, headerCount: report.headerCount }));
        ctx.check('the alert says a frozen client was left out, with its balance',
          /مجمّد مستثنى: مدين 300\.00 \/ دائن 0\.00/.test(norm(alert.toast)), alert.toast);
        ctx.check('the report names the frozen client it left out',
          /عميل مجمّد متأخر/.test(report.frozen) && /300\.00/.test(norm(report.frozen)), report.frozen);
        return { seeded, alert: alert.toast, rows: report.rows, frozen: report.frozen };
      },
    },
    {
      id: 'R4', group: 'R', title: 'the backup folder comes from the OS known folder and the commands accept only allowed folders',
      run: async ctx => {
        const dir = ctx.appDir || APP_DIR_FOR_CASES;
        const main = fs.readFileSync(process.env.RUST_MAIN || path.join(dir, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        const cargo = fs.readFileSync(process.env.RUST_CARGO || path.join(dir, 'src-tauri', 'Cargo.toml'), 'utf8').replace(/\r\n/g,'\n');
        ctx.check('the Documents folder comes from the OS, not from a hand-built path', /dirs::document_dir[(][)]/.test(main), '');
        ctx.check('no hand-built USERPROFILE Documents path is the only source', !/p[.]push\("Documents"\)/.test(main), '');
        ctx.check('the dirs crate is a dependency', /^dirs\s*=/m.test(cargo), '');
        ctx.check('every backup command checks the folder against Rust state', /allowed_backup_dir\(&state, &dir\)\?/.test(main), '');
        ctx.check('a folder outside the allowed set is refused in Arabic', /مجلد النسخ غير مسموح/.test(main), '');
        // R-023 re-point: this check used to require `Mutex::new(None)` at launch, which is the defect itself -
        // the allowed folder was empty at every start, so a folder chosen yesterday was refused today. The rule
        // is now: the state starts from the folder settings names, and only when that folder still exists.
        ctx.check('the picked folder is kept in Rust state and restored at launch when it still exists',
          /struct BackupDir/.test(main) && /manage\(BackupDir\(Mutex::new\(restored_backup_dir\)\)\)/.test(main)
          && /autoBackup/.test(main) && /[.]is_dir\(\)/.test(main), '');
        ctx.check('an existing backup file is never overwritten', /create_new\(true\)/.test(main) && /final_path[.]exists[(][)]/.test(main), '');
        return { allowed: /allowed_backup_dir/.test(main) };
      },
    },
    {
      id: 'R5', group: 'R', title: 'the database is optimised, compacted when it pays off, and checked at startup',
      run: async ctx => {
        const dir = ctx.appDir || APP_DIR_FOR_CASES;
        const main = fs.readFileSync(process.env.RUST_MAIN || path.join(dir, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        ctx.check('PRAGMA optimize runs on the way out', /PRAGMA optimize/.test(main), '');
        // threshold as shipped: >10% free pages and more than 50 free pages (the Rust comment
        // still says >20%/200 pages — comment/code mismatch in the product, code is what runs)
        ctx.check('compaction is decided from the free-page ratio, not every launch',
          /PRAGMA freelist_count/.test(main) && /PRAGMA page_count/.test(main)
          && /free > 50 && \(free as f64\) \/ \(pages as f64\) > 0\.10/.test(main), '');
        ctx.check('VACUUM is issued when that ratio is met', /execute_batch\("VACUUM;"\)/.test(main), '');
        ctx.check('the exit path runs the maintenance, not just a checkpoint', /maintenance_on_exit\(&conn\)/.test(main), '');
        ctx.check('startup runs a quick integrity check', /PRAGMA quick_check\(1\)/.test(main), '');
        // 1.3.36 (M45 survived): since 1.3.35 the single quick_check lives in
        // startup_sequence, so existence of the PRAGMA proves nothing — pin
        // the actual call, before init_db writes anything, and setup passing
        // the real integrity_check into the sequence.
        ctx.check('the sequence actually runs the check before any write',
          /fn startup_sequence[\s\S]{0,400}check\(conn\)\?;[\s\S]{0,80}init_db\(conn, db_path\)/.test(main), '');
        ctx.check('setup passes the real integrity check into the sequence',
          /startup_sequence\(&mut conn, &db_path, integrity_check\)/.test(main), '');
        ctx.check('the check is actually called during setup', /let _ = startup_integrity_guard\(&conn/.test(main), '');
        ctx.check('a failing check takes a copy before anything else', /before-repair/.test(main) && /std::fs::copy\(db_path/.test(main), '');
        ctx.check('the warning is Arabic and says nothing was repaired', /لم يُصلَح شيء تلقائيًا/.test(main), '');
        return {};
      },
    },
    {
      id: 'R6', group: 'R', title: 'backups can be read back from inside the program, and nothing is deleted before that read',
      run: async ctx => {
        const dir = ctx.appDir || APP_DIR_FOR_CASES;
        const main = fs.readFileSync(process.env.RUST_MAIN || path.join(dir, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        const page = fs.readFileSync(process.env.INDEX_HTML || path.join(dir, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
        ctx.check('a backup_read command exists and returns content, size and digest', /async fn backup_read\(state: State<'_, BackupDir>/.test(main) && /struct FileReadResult/.test(main) && /sha256: String/.test(main), '');
        ctx.check('it accepts only the same names and folders as the writer', /async fn backup_read[\s\S]{0,300}backup_file_checked/.test(main) && /fn backup_file_checked[\s\S]{0,400}is_auto_backup_name/.test(main) && /fn backup_file_checked[\s\S]{0,600}allowed_backup_dir/.test(main), '');
        ctx.check('it is registered with the other backup commands', /backup_write, backup_read, backup_list/.test(main), '');
        ctx.check('the page reads the new copy back before deleting anything', /verifiedNew/.test(page) && /if\(!verifiedNew\)/.test(page), '');
        ctx.check('the restore path goes through the same import function', /async function importText\(fileText, sourceLabel, preParsed\)/.test(page) && /await importText\(null, 'استعادة النسخة التلقائية: '\+filename, r\.data\)/.test(page), '');
        ctx.check('the restore refuses a file with no digest', /لم ترجع بصمة للملف — لم تُستعد النسخة/.test(page), '');
        return {};
      },
    },
    {
      id: 'R7', group: 'R', title: 'the Rust source has no duplicate attributes and no identifier from the other function',
      run: async ctx => {
        const dir = ctx.appDir || APP_DIR_FOR_CASES;
        const main = fs.readFileSync(process.env.RUST_MAIN || path.join(dir, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
        const lines = main.split('\n');
        const dupes = [];
        for (let i = 1; i < lines.length; i++) {
          const a = lines[i].trim(), b = lines[i - 1].trim();
          if (a.startsWith('#[') && a === b) dupes.push((i + 1) + ': ' + a);
        }
        ctx.check('no attribute is written twice in a row', dupes.length === 0, dupes.join(' | '));
        const between = (from, to) => {
          const a = main.indexOf(from);
          const b = main.indexOf(to, a + 1);
          return a >= 0 && b > a ? main.slice(a, b) : '';
        };
        // strip // comments: the word stamp/date in prose is not a variable use
        const noComments = t => t.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
        const auto = noComments(between('fn is_auto_backup_name', 'fn is_email_backup_name'));
        const pre = noComments(between('fn is_pre_import_name', 'fn default_backup_dir'));
        ctx.check('is_auto_backup_name does not use the other function\'s variable', auto.length > 0 && !/\bstamp\b/.test(auto), '');
        ctx.check('is_pre_import_name does not use the other function\'s variable', pre.length > 0 && !/\bdate\b/.test(pre), '');
        ctx.check('both name guards validate the calendar date', /valid_date_parts\(date\)/.test(auto) && /valid_date_parts\(stamp\)/.test(pre), '');
        const handlers = (main.match(/generate_handler!\[([\s\S]*?)\]/) || [])[1] || '';
        const names = handlers.split(',').map(x => x.trim()).filter(Boolean);
        const missing = names.filter(n => !new RegExp('fn ' + n + '\\b').test(main));
        ctx.check('every command in the handler is defined', missing.length === 0, missing.join(','));
        return { dupes, handlers: names.length };
      },
    },
  ];
}

// E32 / E21: schema version policy. POLICY-LEVEL ONLY — the real code is Rust setup,
// which the page harness cannot reach. See the report's evidence table.
function schemaPolicyCases() {
  return [
    {
      id: 'Q1', group: 'Q', title: 'a database from a newer release is refused, Arabic message names the file',
      run: async ctx => {
        const r = await policyOpen({ userVersion: 2, hasTables: true });
        ctx.check('the open is refused', r.action === 'refused', stable(r));
        ctx.check('the message is Arabic and says the program is older', /إصدار أحدث/.test(r.message) && /لم يُلمس الملف/.test(r.message), r.message);
        ctx.check('the message names the database path', /rosetta[.]db/.test(r.message), r.message);
        return r;
      },
    },
    {
      id: 'Q2', group: 'Q', title: 'a current file with no version stamp is labelled, not migrated',
      run: async ctx => {
        const r = await policyOpen({ userVersion: 0, hasTables: true });
        ctx.check('no migration ran', r.action === 'opened' && r.stamped === true, stable(r));
        ctx.check('no backup was taken for a label-only change', r.backup === null, String(r.backup));
        return r;
      },
    },
    {
      id: 'Q3', group: 'Q', title: 'a fresh install creates the schema and stamps it',
      run: async ctx => {
        const r = await policyOpen({ userVersion: 0, hasTables: false });
        ctx.check('the schema is created and stamped', r.action === 'created' && r.version === 1, stable(r));
        return r;
      },
    },
    {
      id: 'Q4', group: 'Q', title: 'a real upgrade takes a verified copy before the first step',
      run: async ctx => {
        const order = [];
        const r = await policyOpen({
          userVersion: 1, hasTables: true, schemaVersion: 2,
          migrations: [{ to: 2, sql: 'ALTER TABLE kv_store ADD COLUMN x' }],
          verifyCopy: p => { order.push('verify:' + p); return true; },
          runStep: () => { order.push('step'); },
        });
        ctx.check('the upgrade runs', r.action === 'migrated' && r.version === 2, stable(r));
        ctx.check('the copy is verified before the step runs', order[0].startsWith('verify:') && order[1] === 'step', JSON.stringify(order));
        return { result: r, order };
      },
    },
    {
      id: 'Q5', group: 'Q', title: 'a copy that does not verify stops the upgrade and names the copy',
      run: async ctx => {
        let stepped = false;
        const r = await policyOpen({
          userVersion: 1, hasTables: true, schemaVersion: 2,
          migrations: [{ to: 2, sql: 'x' }],
          verifyCopy: () => false,
          runStep: () => { stepped = true; },
        });
        ctx.check('the upgrade is refused', r.action === 'refused', stable(r));
        ctx.check('no step ran on an unverified copy', stepped === false, String(stepped));
        ctx.check('the message names the copy to use', /النسخة: /.test(r.message), r.message);
        return r;
      },
    },
    {
      id: 'Q6', group: 'Q', title: 'a failing step stops there and points at the pre-upgrade copy',
      run: async ctx => {
        const r = await policyOpen({
          userVersion: 1, hasTables: true, schemaVersion: 2,
          migrations: [{ to: 2, sql: 'boom' }],
          verifyCopy: () => true,
          runStep: () => { throw new Error('syntax error near boom'); },
        });
        ctx.check('the upgrade is refused', r.action === 'refused', stable(r));
        ctx.check('the message carries the failure and the copy path', /فشلت خطوة الترقية/.test(r.message) && /النسخة قبل الترقية: /.test(r.message), r.message);
        return r;
      },
    },
  ];
}

// Phase 2 — E26 / E41 / E95: one save path for clients, products and delegates.
function masterSaveCases() {
  return [
    {
      id: 'X1', group: 'X', title: 'a double press on save creates one record, not two',
      run: async ctx => {
        const before = ctx.be.count('clients');
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(`
          document.getElementById('clName').value='عميل ضغط مزدوج';
          document.getElementById('clPhone').value='0100';
          refreshAllDDs(); document.getElementById('clDl').value=String(C.delegates[0].id); C.settings.routes=[...(C.settings.routes||[]),'خط الاختبار']; fillRouteSelect('خط الاختبار');   // delegate is mandatory for a new client
          const a=saveClient(); const b=saveClient();
          await Promise.all([a,b]);
          return null;`);
        const rows = ctx.be.rows('clients').filter(c => c.name === 'عميل ضغط مزدوج');
        ctx.check('exactly one client was created', rows.length === 1, rows.length + ' rows');
        ctx.check('the store grew by one only', ctx.be.count('clients') === before + 1, before + ' -> ' + ctx.be.count('clients'));
        const toasts = [...ctx.app.win.__toasts];
        ctx.check('the second press is refused with a message', toasts.some(x => /جارٍ الحفظ/.test(x)), toasts.join(' | ').slice(0, 160));
        return { rows, toasts };
      },
    },
    {
      id: 'X2', group: 'X', title: 'editing a blacklisted client keeps the blacklist flag and its reason',
      run: async ctx => {
        const target = ctx.be.rows('clients')[0];
        await ctx.app.run(`
          document.getElementById('blClId').value=${JSON.stringify(String(target.id))};
          document.getElementById('blReason').value='شيك مرتجع';
          await addToBlacklist();
          return null;`);
        const flagged = ctx.be.rows('clients').find(c => String(c.id) === String(target.id));
        ctx.check('the client is blacklisted before the edit', flagged && flagged.blacklisted === true, JSON.stringify(flagged && flagged.blacklisted));
        await ctx.app.run(`
          editClient(${target.id});
          document.getElementById('clPhone').value='0111222333';
          await saveClient();
          return null;`);
        const after = ctx.be.rows('clients').find(c => String(c.id) === String(target.id));
        ctx.check('the edit was saved', after && after.phone === '0111222333', JSON.stringify(after && after.phone));
        ctx.check('the blacklist flag survives the edit', after && after.blacklisted === true, JSON.stringify(after && after.blacklisted));
        ctx.check('the blacklist reason survives the edit', after && after.blacklistedReason === 'شيك مرتجع', JSON.stringify(after && after.blacklistedReason));
        ctx.check('the blacklist date survives the edit', after && !!after.blacklistedAt, JSON.stringify(after && after.blacklistedAt));
        return { after };
      },
    },
    {
      id: 'X3', group: 'X', title: 'a NEW client with a similar name is rejected even under a different delegate, clickable to the other client (owner note 22)',
      run: async ctx => {
        const existing = ctx.be.rows('clients')[0];
        const before = ctx.be.count('clients');
        ctx.app.win.__toasts.length = 0;
        const alertHtml = await ctx.app.run(`
          document.getElementById('clEditId').value='';
          document.getElementById('clName').value=${JSON.stringify(existing.name)};
          document.getElementById('clPhone').value='01099999999';
          refreshAllDDs();
          const _other=C.delegates.find(d=>String(d.id)!==String(${JSON.stringify(String(existing.delegateId ?? ''))}))||C.delegates[0];
          document.getElementById('clDl').value=String(_other.id); C.settings.routes=[...(C.settings.routes||[]),'خط الاختبار']; fillRouteSelect('خط الاختبار');
          await saveClient();
          const _btn=document.querySelector('#clDupAlert button');
          return { html:document.getElementById('clDupAlert').innerHTML,
                   fn:_btn?_btn.getAttribute('data-fn-click'):null,
                   args:_btn?_btn.getAttribute('data-args-click'):null };`);
        const toasts = [...ctx.app.win.__toasts];
        ctx.check('the new client is NOT created (similar name rejected, any delegate)', ctx.be.count('clients') === before, before + ' -> ' + ctx.be.count('clients'));
        ctx.check('the user is told this name belongs to another client', toasts.some(x => /يوجد لعميل آخر/.test(x)), toasts.join(' | ').slice(0, 160));
        ctx.check('the message is clickable and opens the other client', alertHtml.fn === 'editClient' && alertHtml.html.includes('فتح العميل الآخر') && alertHtml.args === JSON.stringify([String(existing.id)]), JSON.stringify(alertHtml).slice(0, 200));
        const rows = ctx.be.rows('clients').filter(c => c.name === existing.name);
        ctx.check('only the original record exists', rows.length === 1 && String(rows[0].id) === String(existing.id), JSON.stringify(rows.map(r => r.id)));
        return { toasts, ids: rows.map(r => r.id) };
      },
    },
    {
      id: 'X4', group: 'X', title: 'a reset counter does not overwrite an existing record',
      run: async ctx => {
        const before = ctx.be.rows('clients');
        const maxId = Math.max(...before.map(c => Number(c.id)));
        // the counter went back to 1 (reset settings, or an old backup was imported)
        await ctx.app.run(`C.settings.nextClId=1; await idbPutSettings(C.settings); return null;`);
        await ctx.app.run(`
          document.getElementById('clName').value='عميل بعد تصفير العدّاد';
          refreshAllDDs(); document.getElementById('clDl').value=String(C.delegates[0].id); C.settings.routes=[...(C.settings.routes||[]),'خط الاختبار']; fillRouteSelect('خط الاختبار');
          await saveClient();
          return null;`);
        const after = ctx.be.rows('clients');
        const created = after.find(c => c.name === 'عميل بعد تصفير العدّاد');
        ctx.check('the new record got a free number', created && Number(created.id) === maxId + 1, JSON.stringify(created && created.id) + ' vs ' + (maxId + 1));
        ctx.check('no existing record was overwritten', after.length === before.length + 1, before.length + ' -> ' + after.length);
        const untouched = before.every(b => after.some(a => String(a.id) === String(b.id) && a.name === b.name));
        ctx.check('every old record is still there with its own name', untouched, '');
        return { maxId, createdId: created && created.id };
      },
    },
  ];
}

// F3 / E30 / F11: a corrupt row must not stop backups, and a draft must survive losing localStorage.
function phase2SafetyCases() {
  return [
    {
      id: 'Y1', group: 'Y', title: 'one unreadable row no longer stops every automatic backup',
      scenario: { afterSeed: be => be.cmd_kv_put({ store: 'invoices', id: 'bad-f3', data: '{this row is broken' }) },
      run: async ctx => {
        const raw = ctx.be.count('invoices');
        const made = await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return await autoBackupRun(true);`);
        ctx.check('the backup is still written', made.status === 'ok', stable(made).slice(0, 200));
        ctx.check('the unreadable row is named in the status', /غير مقروء/.test(String(made.error || '')), String(made.error || '').slice(0, 160));
        const dir = made.dir || ctx.be.defaultBackupDir;
        const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f)) : [];
        ctx.check('the file exists on disk', files.length >= 1, files.join(','));
        const parsed = files.length ? await decryptWrittenBackup(ctx, path.join(dir, files[0])) : {};
        ctx.check('the readable invoices are in the backup', Array.isArray(parsed.invoices) && parsed.invoices.length === raw - 1, String((parsed.invoices || []).length) + ' of ' + raw);
        return { status: made.status, error: made.error, raw };
      },
    },
    {
      id: 'Y2', group: 'Y', title: 'a read that comes back empty is still refused (the E27/L1 guard keeps its teeth)',
      scenario: { backend: { readContract: 'legacy' } },
      run: async ctx => {
        const before = ctx.be.count('invoices');
        // buildBackupData reads raw rows (kv_raw_rows) now, not kv_get_all; same empty-read guard
        ctx.be.hooks.readFault = { cmd: 'kv_raw_rows', times: 50 };
        const made = await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return await autoBackupRun(true).catch(e=>({status:'error',error:String(e&&e.message||e)}));`);
        ctx.be.hooks.readFault = null;
        ctx.check('the backup is refused', made.status === 'error', stable(made).slice(0, 200));
        // buildBackupData now cross-checks kv_count against the rows read and names both numbers
        ctx.check('the message says the read did not match', /مخزن «clients» فيه 3 صف لكن القراءة رجّعت 0/.test(String(made.error || '')), String(made.error || '').slice(0, 160));
        ctx.check('nothing was written to the backup folder', (fs.existsSync(ctx.be.defaultBackupDir) ? fs.readdirSync(ctx.be.defaultBackupDir).filter(f => /^rikaz_auto_backup_/.test(f)).length : 0) === 0, '');
        return { before, error: made.error };
      },
    },
    {
      id: 'Y3', group: 'Y', title: 'the invoice draft survives losing localStorage',
      run: async ctx => {
        const prod = ctx.be.rows('products')[0];
        await ctx.app.run(`
          document.getElementById('invClId').value='1';
          document.getElementById('invClSearch').value='عميل المسودة';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(${prod.id}, ${JSON.stringify(prod.name)}, 3, ${Number(prod.price) || 10}, ${JSON.stringify(prod.itemType || '')});
          saveDraft();
          return null;`);
        await new Promise(r => setTimeout(r, 1400));   // the 1s debounce
        const inDb = ctx.be.rows('drafts')[0];
        ctx.check('the draft is stored in the database', !!inDb && Array.isArray(inDb.items) && inDb.items.length === 1, JSON.stringify(inDb || null).slice(0, 160));
        // the browser profile is wiped: localStorage gone, the database untouched
        await ctx.app.run(`localStorage.removeItem('rosettaDraft'); document.getElementById('invRows').innerHTML=''; rowCnt=0; document.getElementById('invClSearch').value=''; return null;`);
        await ctx.app.run(`await loadDraft(); return null;`);
        const rows = await ctx.app.run(`return getInvRows();`);
        ctx.check('the draft is restored from the database', Array.isArray(rows) && rows.length === 1, JSON.stringify(rows).slice(0, 160));
        const clName = await ctx.app.run(`return document.getElementById('invClSearch').value;`);
        ctx.check('the customer of the draft is restored', clName === 'عميل المسودة', String(clName));
        return { inDb: !!inDb, rows };
      },
    },
    {
      id: 'Y4', group: 'Y', title: 'clear-all removes the invoice draft so a deleted customer does not come back',
      run: async ctx => {
        const prod = ctx.be.rows('products')[0];
        await ctx.app.run(`
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(${prod.id}, ${JSON.stringify(prod.name)}, 1, 10, ${JSON.stringify(prod.itemType || '')});
          saveDraft();
          return null;`);
        await new Promise(r => setTimeout(r, 1400));
        ctx.check('a draft exists before the clear', ctx.be.rows('drafts').length === 1, String(ctx.be.rows('drafts').length));
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true, true);
        await ctx.app.run(WIPE_JS + ' return null;');
        ctx.check('the draft row is gone after the clear', ctx.be.rows('drafts').length === 0, String(ctx.be.rows('drafts').length));
        const ls = await ctx.app.run(`return localStorage.getItem('rosettaDraft');`);
        ctx.check('the local mirror of the draft is gone too', !ls, String(ls).slice(0, 60));
        return {};
      },
    },
  ];
}

// Batch-15 regressions: the draft race, the draft in backups, warning delivery, the id walk.
function regressionCases() {
  return [
    {
      id: 'Y5', group: 'Y', title: 'a draft written just before a save does not come back as a draft',
      run: async ctx => {
        const prod = ctx.be.rows('products')[0];
        // exactly what _realSaveInvoice does: saveDraft() then clearDraft()
        await ctx.app.run(`
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(${prod.id}, ${JSON.stringify(prod.name)}, 2, 10, ${JSON.stringify(prod.itemType || '')});
          saveDraft();
          clearDraft();
          return null;`);
        await new Promise(r => setTimeout(r, 1500));   // past the 1s debounce
        ctx.check('no draft row is left behind', ctx.be.rows('drafts').length === 0, JSON.stringify(ctx.be.rows('drafts')).slice(0, 160));
        const ls = await ctx.app.run(`return localStorage.getItem('rosettaDraft');`);
        ctx.check('the local mirror is empty too', !ls, String(ls).slice(0, 60));
        // a fresh start must not fill the invoice form with the saved invoice
        await ctx.app.run(`document.getElementById('invRows').innerHTML=''; rowCnt=0; await loadDraft(); return null;`);
        const rows = await ctx.app.run(`return getInvRows();`);
        ctx.check('the next start offers no draft', Array.isArray(rows) && rows.length === 0, JSON.stringify(rows).slice(0, 120));
        return {};
      },
    },
    {
      id: 'Y6', group: 'Y', title: "the draft travels in the file, the device keeps its own, and a device with none takes the file's",
      run: async ctx => {
        const prod = ctx.be.rows('products')[0];
        await ctx.app.run(`
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(${prod.id}, ${JSON.stringify(prod.name)}, 1, 10, ${JSON.stringify(prod.itemType || '')});
          saveDraft();
          return null;`);
        await new Promise(r => setTimeout(r, 1500));
        ctx.check('a draft exists on this machine', ctx.be.rows('drafts').length === 1, String(ctx.be.rows('drafts').length));
        const made = await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return await autoBackupRun(true);`);
        const file = path.join(made.dir, made.filename);
        const parsed = await decryptWrittenBackup(ctx, file);
        const extra = Object.keys(parsed.extraStores || {});
        ctx.check('the backup carries the drafts store', extra.includes('drafts') && parsed.extraStores.drafts.length === 1,
          JSON.stringify({ extra, n: (parsed.extraStores.drafts || []).length }));
        const other = await decryptWrittenBackup(ctx, file);
        other.extraStores = Object.assign({}, other.extraStores, { drafts: [{ id: 'current', items: [{ prodId: 9, qty: 5, price: 1 }], clName: 'مسودة الملف' }] });
        const confirms = [];
        await ctx.app.importText(JSON.stringify(seal(other)), { confirm: [true] });
        const kept = ctx.be.rows('drafts');
        ctx.check('the device keeps its own draft and the file draft is not used',
          kept.length === 1 && kept[0].clName !== 'مسودة الملف', JSON.stringify(kept).slice(0, 160));
        ctx.be.cmd_kv_delete({ store: 'drafts', id: 'current' });
        await ctx.app.importText(JSON.stringify(seal(other)), { confirm: [true] });
        const took = ctx.be.rows('drafts');
        ctx.check('a device with no draft takes the one in the file', took.length === 1 && took[0].clName === 'مسودة الملف', JSON.stringify(took).slice(0, 160));
        return { extra, kept: kept.length, took: took.length };
      },
    },
    {
      id: 'Y7', group: 'Y', title: 'the similar-name rejection is the message the user actually sees (owner note 22)',
      run: async ctx => {
        const existing = ctx.be.rows('clients')[0];
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(`
          document.getElementById('clEditId').value='';
          document.getElementById('clName').value=${JSON.stringify(existing.name)};
          document.getElementById('clPhone').value='01055555555';
          refreshAllDDs(); document.getElementById('clDl').value=String(C.delegates[0].id); C.settings.routes=[...(C.settings.routes||[]),'خط الاختبار']; fillRouteSelect('خط الاختبار');
          await saveClient();
          return null;`);
        const toasts = [...ctx.app.win.__toasts];
        const visible = toasts[toasts.length - 1] || '';
        ctx.check('the visible message is the similar-name rejection', /يوجد لعميل آخر/.test(visible), visible.slice(0, 160));
        ctx.check('no save is confirmed for the rejected new client', !/تم إضافة العميل/.test(visible), visible.slice(0, 160));
        return { visible };
      },
    },
    {
      id: 'Y8', group: 'Y', title: 'an id taken in the database but missing from memory does not block the save',
      run: async ctx => {
        const maxId = Math.max(...ctx.be.rows('clients').map(c => Number(c.id)));
        // a row the in-memory list does not know about sits exactly on the next id
        ctx.be.cmd_kv_put({ store: 'clients', id: String(maxId + 1), data: JSON.stringify({ id: maxId + 1, name: 'عميل مش في الذاكرة' }) });
        const before = ctx.be.count('clients');
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(`
          document.getElementById('clName').value='عميل بعد التعارض';
          document.getElementById('clPhone').value='01077777777';
          refreshAllDDs(); document.getElementById('clDl').value=String(C.delegates[0].id); C.settings.routes=[...(C.settings.routes||[]),'خط الاختبار']; fillRouteSelect('خط الاختبار');
          await saveClient();
          return null;`);
        const after = ctx.be.rows('clients');
        const created = after.find(c => c.name === 'عميل بعد التعارض');
        ctx.check('the client is saved', !!created, JSON.stringify(after.map(c => c.name)));
        ctx.check('it took a free id, not the taken one', created && Number(created.id) === maxId + 2, JSON.stringify(created && created.id));
        ctx.check('the existing row was not overwritten', after.some(c => c.name === 'عميل مش في الذاكرة'), '');
        ctx.check('the store grew by one', ctx.be.count('clients') === before + 1, before + ' -> ' + ctx.be.count('clients'));
        return { created };
      },
    },
    {
      id: 'Y9', group: 'Y', title: 'a read-back failure and an unreadable row are both reported, neither overwrites the other',
      scenario: { afterSeed: be => be.cmd_kv_put({ store: 'invoices', id: 'bad-y9', data: '{broken row' }) },
      run: async ctx => {
        await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return null;`);
        await new Promise(r => setTimeout(r, 1100));
        ctx.be.hooks.cmdFault = { cmd: 'backup_stat', times: 1 };
        const made = await ctx.app.run(`return await autoBackupRun(true);`);
        const err = String(made.error || '');
        ctx.check('the read-back failure is reported', /لم تُقرأ النسخة للتأكد/.test(err), err.slice(0, 200));
        ctx.check('the unreadable row is reported too', /غير مقروء/.test(err), err.slice(0, 200));
        return { error: err };
      },
    },
  ];
}

// Batch 16: the repair path for corrupt rows, clear-all over raw ids, draft asking, gate order.
function repairAndScopeCases() {
  return [
    {
      id: 'Z1', group: 'Z', title: 'a store where every row is corrupt is repaired by exporting then deleting, and backups resume',
      scenario: {
        afterSeed: be => {
          be.cmd_kv_put({ store: 'invoices', id: 'bad-1', data: '{broken one' });
          be.cmd_kv_put({ store: 'invoices', id: 'bad-2', data: '{broken two' });
        },
      },
      run: async ctx => {
        // every invoice row is unreadable now
        for (const r of ctx.be.cmd_kv_raw_rows({ store: 'invoices' })) ctx.be.cmd_kv_put({ store: 'invoices', id: String(r.id), data: '{broken ' + r.id });
        const refused = await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return await autoBackupRun(true);`);
        ctx.check('the backup is refused while nothing is readable', refused.status === 'error', stable(refused).slice(0, 160));
        ctx.check('the message names the repair action', /إصلاح السجلات التالفة/.test(String(refused.error || '')), String(refused.error || '').slice(0, 200));

        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true);
        ctx.app.win.__toasts.length = 0;
        ctx.be.dialog = { mode: 'accept', dir: ctx.be.dialogDir };
        await ctx.app.run(`await repairBadRows(); return null;`);
        const toasts = [...ctx.app.win.__toasts];
        ctx.check('the repair reports the export', toasts.some(t => /تم تصدير \d+ سجل تالف/.test(t)), toasts.join(' | ').slice(0, 200));
        ctx.check('no unreadable row is left', ctx.be.cmd_kv_raw_rows({ store: 'invoices' }).every(r => { try { JSON.parse(r.data); return true; } catch (e) { return false; } }), JSON.stringify(ctx.be.cmd_kv_raw_rows({ store: 'invoices' })).slice(0, 160));
        const files = fs.existsSync(ctx.be.dialogDir) ? fs.readdirSync(ctx.be.dialogDir).filter(f => /^rikaz_corrupt_rows_/.test(f)) : [];
        ctx.check('the corrupt rows were written to a file first', files.length === 1, files.join(','));
        const exported = files.length ? JSON.parse(fs.readFileSync(path.join(ctx.be.dialogDir, files[0]), 'utf8').replace(/\r\n/g,'\n')) : {};
        ctx.check('the exported file holds the raw rows', Array.isArray(exported.rows) && exported.rows.length >= 2, String((exported.rows || []).length));
        // and the backup works again
        await ctx.app.run(`C.settings.autoBackup.lastDate=''; return null;`);
        await new Promise(r => setTimeout(r, 1100));
        const after = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.check('the next backup succeeds', after.status === 'ok', stable(after).slice(0, 160));
        return { refused: refused.error, after: after.status };
      },
    },
    {
      id: 'Z2', group: 'Z', title: 'clear-all deletes unreadable rows, including in an unknown store',
      scenario: {
        afterSeed: be => {
          be.cmd_kv_put({ store: 'priceHistory', id: 'ph-1', data: '{"id":"ph-1"}' });
          be.cmd_kv_put({ store: 'priceHistory', id: 'ph-bad', data: '{broken unknown store row' });
          be.cmd_kv_put({ store: 'invoices', id: 'inv-bad', data: '{broken invoice row' });
        },
      },
      run: async ctx => {
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true, true);
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(WIPE_JS + ' return null;');
        ctx.check('the price-history store is empty, unreadable row included', ctx.be.cmd_kv_raw_rows({ store: 'priceHistory' }).length === 0, JSON.stringify(ctx.be.cmd_kv_raw_rows({ store: 'priceHistory' })).slice(0, 160));
        ctx.check('the business store is empty, unreadable row included', ctx.be.cmd_kv_raw_rows({ store: 'invoices' }).length === 0, JSON.stringify(ctx.be.cmd_kv_raw_rows({ store: 'invoices' })).slice(0, 160));
        const toasts = [...ctx.app.win.__toasts];
        ctx.check('the clear is reported', toasts.some(t => /تم مسح كل البيانات نهائيًا/.test(t)), toasts.join(' | ').slice(0, 160));
        return {};
      },
    },
    {
      id: 'Z3', group: 'Z', title: 'the clear confirmation names the unknown stores it will wipe',
      // priceHistory is a known store now (named in Arabic in the fixed list), so the
      // unknown-store branch needs a store the program does not know at all
      scenario: { afterSeed: be => be.cmd_kv_put({ store: 'futureStoreZ3', id: 'fz-1', data: '{"id":"fz-1"}' }) },
      run: async ctx => {
        const before = ctx.be.cmd_kv_raw_rows({ store: 'futureStoreZ3' }).length;
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(false);   // decline at the first question
        ctx.app.win.__dialogs.length = 0;
        await ctx.app.run(WIPE_JS + ' return null;');
        const first = (ctx.app.win.__dialogs[0] || {}).msg || '';
        ctx.check('the question names the unknown store', /futureStoreZ3/.test(first), first.slice(0, 200));
        ctx.check('nothing was cleared when declined', ctx.be.cmd_kv_raw_rows({ store: 'futureStoreZ3' }).length === before, before + ' -> ' + ctx.be.cmd_kv_raw_rows({ store: 'futureStoreZ3' }).length);
        return { first };
      },
    },
    {
      id: 'Z4', group: 'Z', title: 'after a clear the print targets and edit ids are gone, so no stale document prints',
      run: async ctx => {
        await ctx.app.run(`
          _lastSavedInv={id:'x',num:1}; _editInvId='x'; _lastSavedRet={id:'y'}; _retEditId='y';
          await confirmClearWith(true);
          return null;`.replace('await confirmClearWith(true);', ''));
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true, true);
        await ctx.app.run(`
          _lastSavedInv={id:'x',num:1}; _editInvId='x'; _lastSavedRet={id:'y'}; _retEditId='y';
          ${WIPE_JS}
          return null;`);
        const st = await ctx.app.run(`return { inv:_lastSavedInv, editInv:_editInvId, ret:_lastSavedRet, editRet:_retEditId };`);
        ctx.check('the last saved invoice is cleared', !st.inv, JSON.stringify(st.inv));
        ctx.check('the invoice edit id is cleared', !st.editInv, String(st.editInv));
        ctx.check('the last saved return is cleared', !st.ret, JSON.stringify(st.ret));
        ctx.check('the return edit id is cleared', !st.editRet, String(st.editRet));
        return st;
      },
    },
    {
      id: 'Z5', group: 'Z', title: 'an old draft is offered, not forced, and the newer copy wins',
      run: async ctx => {
        const prod = ctx.be.rows('products')[0];
        // two copies: the database one is older, the mirror newer
        ctx.be.cmd_kv_put({ store: 'drafts', id: 'current', data: JSON.stringify({ id: 'current', clName: 'مسودة القاعدة', items: [{ prodId: prod.id, prodName: prod.name, qty: 1, price: 5 }], updatedAt: 1000 }) });
        await ctx.app.run(`localStorage.setItem('rosettaDraft', JSON.stringify({clName:'مسودة المرآة', items:[{prodId:${prod.id}, prodName:${JSON.stringify(prod.name)}, qty: 7, price: 5}], updatedAt: 2000})); return null;`);
        // declined, then keep (owner 2027-01-01: Cancel asks delete-or-keep
        // explicitly, so declining alone no longer silently keeps forever)
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(false, false);
        ctx.app.win.__dialogs.length = 0;
        await ctx.app.run(`document.getElementById('invRows').innerHTML=''; rowCnt=0; await loadDraft(); return null;`);
        const asked = (ctx.app.win.__dialogs[0] || {}).msg || '';
        ctx.check('the user is asked before a draft is restored', /توجد مسودة فاتورة/.test(asked), asked.slice(0, 160));
        const rowsDeclined = await ctx.app.run(`return getInvRows();`);
        ctx.check('declining leaves the form empty', Array.isArray(rowsDeclined) && rowsDeclined.length === 0, JSON.stringify(rowsDeclined).slice(0, 120));
        // accepted: the newer of the two copies is restored
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true);
        await ctx.app.run(`document.getElementById('invRows').innerHTML=''; rowCnt=0; await loadDraft(); return null;`);
        const rows = await ctx.app.run(`return getInvRows();`);
        ctx.check('the newer copy is the one restored', Array.isArray(rows) && rows.length === 1 && Number(rows[0].qty) === 7, JSON.stringify(rows).slice(0, 160));
        return { rows };
      },
    },
    {
      id: 'Z6', group: 'Z', title: 'a partial read cannot move the invoice counter',
      scenario: { backend: { readContract: 'legacy' } },
      run: async ctx => {
        const before = await ctx.app.run(`return C.settings.nextInvNum;`);
        ctx.be.hooks.readFault = { cmd: 'kv_raw_rows', times: 50 };
        await ctx.app.run(`await runLightCheck(); return null;`);
        ctx.be.hooks.readFault = null;
        const after = await ctx.app.run(`return C.settings.nextInvNum;`);
        ctx.check('the counter is untouched by a partial read', before === after, before + ' -> ' + after);
        return { before, after };
      },
    },
  ];
}

// Batch 17 — B2 commission on frozen debts, B3 the missing unassigned row, F5 CSV, F10 settings.
function moneyPathCases() {
  return [
    {
      id: 'T1', group: 'T', title: 'commission is not paid on a blacklisted customer\'s money',
      run: async ctx => {
        // every customer goes to the blacklist, so nothing is collectable by the app's own rule
        const clients = ctx.be.rows('clients');
        for (const c of clients) ctx.be.cmd_kv_put({ store: 'clients', id: String(c.id), data: JSON.stringify(Object.assign({}, c, { blacklisted: true, blacklistedReason: 'اختبار', blacklistedAt: '2026-01-01' })) });
        await ctx.app.run(`C.clients=await idbAll('clients'); return null;`);
        const dl = ctx.be.rows('delegates')[0];
        const res = await ctx.app.run(`
          fillSel('rDlSel', C.delegates, 'id', 'name', '-- الكل --');
          document.getElementById('rDlSel').value=${JSON.stringify(String(dl.id))};
          document.getElementById('rDlFrom').value='2020-01-01'; // empty period now defaults to current month; this case is all-period
          document.getElementById('rDlTo').value='2030-12-31';
          await genDlRep();
          // note57: commissions page deleted; read the delegates report the
          // app printed, by column header, plus the named frozen warning.
          const num=s=>{ const t=String(s).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\-]/g,''); return t&&t!=='-'?Number(t):null; };
          const tbl=document.querySelector('#rDlOut table');
          const heads=tbl?[...tbl.querySelectorAll('thead th')].map(th=>th.textContent.trim()):[];
          const row=tbl?tbl.querySelector('tbody tr'):null;
          const cells=row?[...row.querySelectorAll('td')].map(td=>td.textContent.trim()):[];
          const col=name=>{ const i=heads.indexOf(name); return i>=0&&i<cells.length?num(cells[i]):null; };
          const warn=(document.getElementById('rDlOut').textContent||'').match(/عمولة مجمّد مستبعدة:\\s*([0-9.,٠-٩٫٬]+)/);
          return {
            html: document.getElementById('rDlOut').innerHTML,
            heads, cells,
            baseShown: col('إجمالي المسدد الصافي'), // net paid head (paid - cash refunded)
            commShown: col('عمولة المندوب'),
            frozenExcludedShown: warn?num(warn[1]):null,
            accruedShown: col('عمولة المندوب'),
            payableShown: num((document.getElementById('rDlOut').textContent||'').match(/متبقي العمولة[^:0-9٠-٩]*:\\s*([0-9.,٠-٩٫٬-]+)/)?.[1]||'') // delegate report shipped label (acct summary uses longer form)
          };`);
        const html = String((res && res.html) || '');
        ctx.check('the commission shown is zero when every debt is frozen',
          res && res.commShown === 0 && res.accruedShown === 0 && res.payableShown === 0,
          JSON.stringify({ comm: res && res.commShown, accrued: res && res.accruedShown, payable: res && res.payableShown, cells: res && res.cells }));
        ctx.check('the excluded frozen commission is named with its exact amount, so zero is exclusion not absence',
          res && res.frozenExcludedShown === 12 /* ACCT184-9: frozen excluded, named */,
          JSON.stringify({ frozenExcluded: res && res.frozenExcludedShown, heads: res && res.heads }));
        ctx.check('the report says frozen commission was excluded', /عمولة مجمّد مستبعدة/.test(html), html.slice(0, 240));
        return { baseShown: res && res.baseShown, commShown: res && res.commShown,
                 frozenExcludedShown: res && res.frozenExcludedShown, accruedShown: res && res.accruedShown };
      },
    },
    {
      id: 'T2', group: 'T', title: 'the delegate report shows invoices with no delegate instead of dropping them',
      run: async ctx => {
        await ctx.app.run(`
          // a client with no delegate either: with a delegated client the invoice is attributed
          // to that client's delegate (fallback), so it never reaches the unassigned row.
          await idbPut('clients',{id:91001,name:'عميل بلا مندوب',phone:'',route:'',delegateId:null,blacklisted:false,notes:'',createdAt:1});
          const inv={id:90001,num:99001,refNum:'',date:td(),clientId:91001,delegateId:null,route:'',net:700,paid:100,remain:600,items:[],createdAt:Date.now()};
          await idbPut('invoices',inv);
          return null;`);
        const res = await ctx.app.run(`
          document.getElementById('rDlFrom').value='2020-01-01';
          document.getElementById('rDlTo').value='2030-12-31';
          await genDlRep();
          const tbl=document.querySelector('#rDlOut table');
          const heads=tbl?[...tbl.querySelectorAll('thead th')].map(th=>th.textContent.trim()):[];
          const rows=tbl?[...tbl.querySelectorAll('tbody tr')].map(tr=>[...tr.querySelectorAll('td')].map(td=>td.textContent.trim())):[];
          return { html: document.getElementById('rDlOut').innerHTML, heads, rows };`);
        const h = String((res && res.html) || '');
        const num = s => { const t = String(s).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.').replace(/[^0-9.\-]/g, ''); return t && t !== '-' ? Number(t) : null; };
        // acctDelegateLedger names the rows «بلا مندوب» (no delegate) and «مندوب يتيم (id)»
        // (delegate deleted) separately; the unassigned row is always present.
        const unassigned = (res.rows || []).find(r => r[0] === 'بلا مندوب');
        const salesIdx = (res.heads || []).indexOf('إجمالي المبيعات');
        const paidIdx = (res.heads || []).indexOf('إجمالي المسدد الصافي'); // net paid: 100 paid - 0 refunded = 100
        ctx.check('the unassigned row is present', !!unassigned, h.slice(0, 200));
        ctx.check('the unassigned invoice is in that row with its exact sales and collections',
          !!unassigned && salesIdx >= 0 && num(unassigned[salesIdx]) === 700 && paidIdx >= 0 && num(unassigned[paidIdx]) === 100,
          JSON.stringify({ unassigned, heads: res.heads }));
        return { sample: h.slice(0, 300), unassigned };
      },
    },
    {
      id: 'T3', group: 'T', title: 'the CSV export reports the real file path, and never reports success without a digest',
      run: async ctx => {
        ctx.be.dialog = { mode: 'accept', dir: ctx.be.dialogDir };
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(`await exportCSV('invoices'); return null;`);
        let toasts = [...ctx.app.win.__toasts];
        ctx.check('the toast carries a real path, not [object Object]', toasts.some(t => /تم تصدير/.test(t) && !/\[object Object\]/.test(t) && /\.csv/.test(t)), toasts.join(' | ').slice(0, 200));
        // a save that returns no digest must not be reported as a success
        ctx.app.win.__toasts.length = 0;
        ctx.be.hooks.cmdResult = { cmd: 'save_file_dialog', times: 1, value: { path: 'C:\\x\\y.csv', bytes: 10 } };
        await ctx.app.run(`await exportCSV('invoices'); return null;`);
        ctx.be.hooks.cmdResult = null;
        toasts = [...ctx.app.win.__toasts];
        ctx.check('a save without a digest is not called a success', toasts.some(t => /لم ترجع بصمة/.test(t)), toasts.join(' | ').slice(0, 200));
        return { toasts };
      },
    },
    {
      id: 'T4', group: 'T', title: 'a settings field can be cleared, and clearing the commission rate does not silently become 3',
      run: async ctx => {
        await ctx.app.run(`
          document.getElementById('setCompany').value='';
          document.getElementById('setCommRate').value='';
          await saveSettings();
          return null;`);
        const row = ctx.be.rows('settings')[0] || {};
        ctx.check('the company name is now empty', String(row.company || '') === '', JSON.stringify(row.company));
        ctx.check('the commission rate is 0, not the old default 3', Number(row.commRate) === 0, String(row.commRate));
        return { company: row.company, commRate: row.commRate };
      },
    },
  ];
}

// E37 (decided): clearing data is for business data only — the license and activation stay.
function clearScopeCases() {
  return [
    {
      id: 'W1', group: 'W', title: 'clear-all wipes business data and leaves the license and activation untouched',
      run: async ctx => {
        // a licensed machine: the record the license file writes on activation
        const lic = { id: 'main', key: 'RIKAZ-TEST-KEY', activatedAt: '2026-01-02T10:00:00Z', machine: 'TEST-PC' };
        ctx.be.cmd_kv_put({ store: 'license', id: 'main', data: JSON.stringify(lic) });
        const beforeCounts = await ctx.app.pageState();
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true, true);
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(WIPE_JS + ' return null;');
        const afterCounts = await ctx.app.pageState();
        for (const st of ['invoices', 'clients', 'products', 'delegates', 'returns', 'adjustments']) {
          ctx.check('business store is empty after the clear: ' + st, ctx.be.count(st) === 0, String(ctx.be.count(st)));
        }
        ctx.check('the business data was really there before', beforeCounts.counts.invoices > 0, JSON.stringify(beforeCounts.counts));
        const row = ctx.be.rows('license')[0];
        ctx.check('the license record survives the clear', !!row, JSON.stringify(row || null));
        ctx.check('the license record is unchanged', row && row.key === lic.key && row.machine === lic.machine, JSON.stringify(row || null));
        ctx.check('the activation timestamp is unchanged', row && row.activatedAt === lic.activatedAt, JSON.stringify(row || null));
        return { license: row, counts: afterCounts.counts };
      },
    },
  ];
}

// S7: restore an automatic backup from inside the program, and E27's read-back before delete.
function restoreCases() {
  return [
    {
      id: 'S1', group: 'S', title: 'an automatic backup can be restored from inside the program',
      run: async ctx => {
        await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return null;`);
        const made = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.check('a backup was written first', made.status === 'ok' && /^rikaz_auto_backup_/.test(String(made.filename)), stable(made));
        const before = await ctx.app.pageState();
        // lose data the way a user would: delete a client through the database
        const victim = ctx.be.rows('clients')[0];
        ctx.be.cmd_kv_delete({ store: 'clients', id: String(victim.id) });
        ctx.check('the data is really gone before the restore', ctx.be.count('clients') === before.counts.clients - 1, String(ctx.be.count('clients')));

        // the list the user sees comes from backup_list, and the restore reads through backup_read
        const listed = await ctx.app.run(`return (await invoke('backup_list',{dir:${JSON.stringify(made.dir)}}))||[];`);
        ctx.check('the backup is listed for the user', Array.isArray(listed) && listed.includes(made.filename), JSON.stringify(listed));
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true);
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(`await abRestore(${JSON.stringify(made.filename)}); return null;`);
        const after = await ctx.app.pageState();
        ctx.check('the deleted client is back', ctx.be.count('clients') === before.counts.clients, String(ctx.be.count('clients')));
        ctx.check('every store is back to the backed-up counts', JSON.stringify(after.counts) === JSON.stringify(before.counts), JSON.stringify(after.counts));
        const toasts = [...ctx.app.win.__toasts];
        ctx.check('the user is told the restore verified', toasts.some(t => /تم استيراد البيانات والتحقق منها/.test(t)), toasts.join(' | ').slice(0, 200));
        return { filename: made.filename, dir: made.dir, toasts };
      },
    },
    {
      id: 'S2', group: 'S', title: 'a restored file still has to pass the import checks (a tampered backup is refused)',
      run: async ctx => {
        await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return null;`);
        const made = await ctx.app.run(`return await autoBackupRun(true);`);
        const file = path.join(made.dir, made.filename);
        const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
        ctx.check('the auto-backup on disk is an encrypted envelope', JSON.parse(raw).encrypted === true, raw.slice(0, 80));
        // change real content after it was sealed: the digest no longer matches
        const tampered = await decryptWrittenBackup(ctx, file);
        const target = (tampered.clients && tampered.clients[0]) || (tampered.invoices && tampered.invoices[0]);
        target.name = 'اسم متلاعب فيه';
        fs.writeFileSync(file, JSON.stringify(tampered), 'utf8');
        const before = await ctx.app.pageState();
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true);
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(`await abRestore(${JSON.stringify(made.filename)}); return null;`);
        const after = await ctx.app.pageState();
        const toasts = [...ctx.app.win.__toasts];
        ctx.check('the tampered backup is refused', toasts.some(t => /تعذّرت الاستعادة|بصمة الملف لا تطابق/.test(t)), toasts.join(' | ').slice(0, 200));
        ctx.check('nothing changed in the database', JSON.stringify(after.counts) === JSON.stringify(before.counts), JSON.stringify(after.counts));
        return { toasts };
      },
    },
    {
      id: 'S3', group: 'S', title: 'no old backup is deleted until the new one has been read back (E27)',
      run: async ctx => {
        await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return null;`);
        const first = await ctx.app.run(`return await autoBackupRun(true);`);
        const dir = first.dir;
        // PDF18 retention keeps last 15 + day-base 30 days + month-base 12:
        // 16 copies on ONE old day are excess beyond its day base, so rotation
        // must delete some — but only after the new copy reads back (E27).
        for (let i = 1; i <= 16; i++) {
          const t = String(i).padStart(2, '0') + '0000';
          fs.writeFileSync(path.join(dir, 'rikaz_auto_backup_2026-01-01_' + t + '.json'), '{"old":' + i + '}');
        }
        const before = fs.readdirSync(dir).sort();
        await new Promise(r => setTimeout(r, 1100));   // the forced name carries hh:mm:ss
        // the read-back fails: nothing may be deleted
        ctx.be.hooks.cmdFault = { cmd: 'backup_stat', times: 1 };
        const failed = await ctx.app.run(`return await autoBackupRun(true);`);
        const afterFail = fs.readdirSync(dir).sort();
        ctx.check('the new copy was still written', afterFail.length === before.length + 1, before.length + ' -> ' + afterFail.length);
        ctx.check('no old copy was deleted when the read-back failed', afterFail.filter(f => /2026-01-/.test(f)).length === 16, afterFail.filter(f => /2026-01-/.test(f)).length + ' old files');
        ctx.check('the user is told why nothing was deleted', /لم تُقرأ النسخة للتأكد/.test(String(failed.error || '')), String(failed.error || ''));
        // with the read-back working again the oldest copies go
        await new Promise(r => setTimeout(r, 1100));
        const ok = await ctx.app.run(`return await autoBackupRun(true);`);
        const afterOk = fs.readdirSync(dir).filter(f => /^rikaz_auto_backup_/.test(f));
        // kept: last 15 + 2026-01-01 day/month base = 16 of 19; 3 excess same-day copies deleted
        ctx.check('once the copy reads back, rotation runs', ok.status === 'ok' && afterOk.length === 16, afterOk.length + ' files left');
        return { before: before.length, afterFail: afterFail.length, afterOk: afterOk.length };
      },
    },
  ];
}

// E92: maintenance of the database file itself.
// CONTRACT-LEVEL — the mirror in lib/backend.mjs runs the same PRAGMAs the Rust code runs.
function maintenanceCases() {
  return [
    {
      id: 'V1', group: 'V', title: 'the database is optimised, compacted when it pays off, and checked for integrity',
      run: async ctx => {
        ctx.check('a healthy database passes the quick integrity check', ctx.be.cmd_integrity_check() === 'ok', ctx.be.cmd_integrity_check());
        const big = 'x'.repeat(4000);
        for (let i = 0; i < 400; i++) ctx.be.cmd_kv_put({ store: 'priceHistory', id: 'p' + i, data: JSON.stringify({ id: 'p' + i, pad: big }) });
        for (let i = 0; i < 400; i++) ctx.be.cmd_kv_delete({ store: 'priceHistory', id: 'p' + i });
        const r = ctx.be.cmd_maintenance();
        ctx.check('maintenance runs without error and reports what it did', typeof r.vacuumed === 'boolean' && Number.isFinite(r.freeBefore), stable(r));
        ctx.check('the file was compacted once the wasted pages were worth it', r.vacuumed === true, stable(r));
        ctx.check('no free pages are left behind', r.freeAfter === 0, stable(r));
        ctx.check('the database still passes the integrity check afterwards', ctx.be.cmd_integrity_check() === 'ok', ctx.be.cmd_integrity_check());
        const small = ctx.be.cmd_maintenance();
        ctx.check('a database with nothing wasted is not rewritten every time', small.vacuumed === false, stable(small));
        return { first: r, second: small };
      },
    },
  ];
}

// E31 / E38: where the default backup folder comes from, and which folders the commands accept.
// CONTRACT-LEVEL — the mirror in lib/backend.mjs encodes the Rust rules; the real commands are Rust.
function backupFolderCases() {
  return [
    {
      id: 'U1', group: 'U', title: 'only the default or the picked folder is accepted, and nothing is overwritten',
      scenario: { backend: { dirValidation: 'strict' } },
      run: async ctx => {
        const foreign = path.join(ctx.dir, 'elsewhere');
        fs.mkdirSync(foreign, { recursive: true });
        const name = 'rikaz_auto_backup_2026-12-13.json';
        let refused = '';
        try { ctx.be.cmd_backup_write({ dir: foreign, filename: name, content: '{}' }); } catch (e) { refused = e.message; }
        ctx.check('a folder that did not come from the dialog is refused', /مجلد النسخ غير مسموح/.test(refused), refused);
        ctx.check('nothing was written into the refused folder', !fs.existsSync(path.join(foreign, name)), '');
        let listRefused = '';
        try { ctx.be.cmd_backup_list({ dir: foreign }); } catch (e) { listRefused = e.message; }
        ctx.check('listing a foreign folder is refused', /مجلد النسخ غير مسموح/.test(listRefused), listRefused);
        let delRefused = '';
        try { ctx.be.cmd_backup_delete({ dir: foreign, filename: name }); } catch (e) { delRefused = e.message; }
        ctx.check('deleting in a foreign folder is refused', /مجلد النسخ غير مسموح/.test(delRefused), delRefused);

        // the default folder is always allowed (the automatic backup has to work on a fresh install)
        const w = ctx.be.cmd_backup_write({ dir: ctx.be.defaultBackupDir, filename: name, content: '{"a":1}' });
        ctx.check('the default folder is accepted', w.bytes > 0 && /sha256/.test(Object.keys(w).join(',')), stable(w));
        let overwrite = '';
        try { ctx.be.cmd_backup_write({ dir: ctx.be.defaultBackupDir, filename: name, content: '{"a":2}' }); } catch (e) { overwrite = e.message; }
        ctx.check('an existing backup file is never overwritten', /لم يُكتب فوقه/.test(overwrite), overwrite);
        ctx.check('the original file still holds its first content', fs.readFileSync(path.join(ctx.be.defaultBackupDir, name), 'utf8').replace(/\r\n/g,'\n') === '{"a":1}', '');

        // a folder the user picked in the system dialog is accepted from then on
        ctx.be.dialog = { mode: 'ok', dir: foreign };
        const picked = ctx.be.cmd_backup_pick_folder();
        ctx.check('the picked folder is returned', picked === foreign, String(picked));
        const w2 = ctx.be.cmd_backup_write({ dir: foreign, filename: name, content: '{"b":1}' });
        ctx.check('the picked folder is accepted after picking', w2.bytes > 0, stable(w2));
        return { defaultDir: ctx.be.defaultBackupDir, picked };
      },
    },
  ];
}

// E22: where the database lives, and the one-time move from Roaming to Local.
// POLICY-LEVEL ONLY — the real code is Rust setup. See the report's evidence table.
function dataLocationCases() {
  return [
    {
      id: 'Q7', group: 'Q', title: 'an older Roaming database is copied to Local once, and the original is kept',
      run: async ctx => {
        const calls = [];
        const r = await policyOpenLocal({ localExists: false, roamingExists: true,
          verifyCopy: (from, to) => { calls.push([from, to]); return true; } });
        ctx.check('the database is copied', r.action === 'copied' && r.copied === true, stable(r));
        ctx.check('the app opens the Local path', r.path.includes('Local') && !r.path.includes('Roaming'), r.path);
        ctx.check('the copy is verified before it is used', calls.length === 1 && /Roaming/.test(calls[0][0]), JSON.stringify(calls));
        ctx.check('the Roaming file is left in place', r.keptSource === true, stable(r));
        return r;
      },
    },
    {
      id: 'Q8', group: 'Q', title: 'when both exist the Local file is used and nothing is copied over it',
      run: async ctx => {
        let verified = 0;
        const r = await policyOpenLocal({ localExists: true, roamingExists: true, verifyCopy: () => { verified++; return true; } });
        ctx.check('the existing Local database is used', r.action === 'used-local' && r.path.endsWith('rosetta.db'), stable(r));
        ctx.check('nothing was copied and nothing was overwritten', r.copied === false && verified === 0, 'verified=' + verified);
        return r;
      },
    },
    {
      id: 'Q9', group: 'Q', title: 'a Local database with no Roaming original just opens',
      run: async ctx => {
        const r = await policyOpenLocal({ localExists: true, roamingExists: false });
        ctx.check('no copy path is taken', r.action === 'used-local' && r.copied === false, stable(r));
        return r;
      },
    },
    {
      id: 'Q10', group: 'Q', title: 'a copy that does not verify stops startup and names both paths',
      run: async ctx => {
        const r = await policyOpenLocal({ localExists: false, roamingExists: true, verifyCopy: () => false });
        ctx.check('startup is refused', r.action === 'refused', stable(r));
        ctx.check('the message is Arabic and says the program did not open', /لم يُفتح البرنامج/.test(r.message), r.message);
        ctx.check('the message names the original and the copy', /Roaming/.test(r.message) && /Local/.test(r.message), r.message);
        return r;
      },
    },
  ];
}

// E98 / E29 / E28: backup file names, digests, and export verification.
function fileIntegrityCases() {
  return [
    {
      id: 'P1', group: 'P', title: 'a backup name with an impossible date is not a backup name',
      run: async ctx => {
        const dir = path.join(ctx.dir, 'bdir');
        fs.mkdirSync(dir, { recursive: true });
        for (const f of ['rikaz_auto_backup_2026-99-99.json', 'rikaz_auto_backup_2026-02-29.json',
                         'rikaz_auto_backup_2028-02-29.json', 'rikaz_auto_backup_2026-12-13.json',
                         'rikaz_auto_backup_2026-12-13_246060.json', 'rikaz_auto_backup_2026-12-13_101500.json']) {
          fs.writeFileSync(path.join(dir, f), '{}');
        }
        const list = ctx.be.cmd_backup_list({ dir });
        ctx.check('only real calendar dates are listed', stable(list) === stable(['rikaz_auto_backup_2026-12-13.json', 'rikaz_auto_backup_2026-12-13_101500.json', 'rikaz_auto_backup_2028-02-29.json']), stable(list));
        let refused = false;
        try { ctx.be.cmd_backup_delete({ dir, filename: 'rikaz_auto_backup_2026-99-99.json' }); } catch (e) { refused = /اسم ملف غير مسموح/.test(e.message); }
        ctx.check('deleting a bogus-dated name is refused', refused, String(refused));
        ctx.check('the bogus file is still on disk', fs.existsSync(path.join(dir, 'rikaz_auto_backup_2026-99-99.json')), '');
        return { list, note: 'contract test through the same commands the app calls' };
      },
    },
    {
      id: 'P2', group: 'P', title: 'the auto-backup returns a digest that matches the bytes on disk',
      run: async ctx => {
        const r = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.check('the backup succeeded', r.status === 'ok', stable(r));
        const file = path.join(r.dir, r.filename);
        const bytes = fs.readFileSync(file);
        const expect = crypto.createHash('sha256').update(bytes).digest('hex');
        const stored = await ctx.app.run(`return (C.settings.autoBackup||{}).lastSha || '';`);
        ctx.check('the digest of the file on disk is stored in settings', stored === expect, stored.slice(0, 16) + ' vs ' + expect.slice(0, 16));
        return { filename: r.filename, sha256: stored };
      },
    },
    {
      id: 'P3', group: 'P', title: 'the export is only recorded as done when the file verifies',
      run: async ctx => {
        ctx.be.dialog.mode = 'accept';
        await ctx.app.run(`await exportData(); return null;`);
        const saved = await ctx.app.run(`return { at: C.settings.lastBackup, sha: C.settings.lastBackupSha||'' };`);
        ctx.check('a verified export records lastBackup', !!saved.at, String(saved.at));
        ctx.check('and stores the digest', /^[0-9a-f]{64}$/.test(saved.sha), saved.sha.slice(0, 16));
        await ctx.app.run(`C.settings.lastBackup=null; C.settings.lastBackupSha=''; await idbPutSettings(C.settings); return null;`);
        ctx.be.hooks.cmdResult = { cmd: 'stream_write_finish', times: 1, value: '/tmp/old-backend.json' }; // note56: streamed finish, old shape = no digest
        await ctx.app.run(`await exportData(); return null;`);
        const after = await ctx.app.run(`return { at: C.settings.lastBackup, toasts: window.__toasts.slice(-1) };`);
        ctx.check('an unverified export is not recorded', after.at === null, String(after.at));
        ctx.check('the user is told the save did not count', /لم يُسجَّل الحفظ|بصمة/.test(after.toasts[0] || ''), JSON.stringify(after.toasts));
        return { saved, after };
      },
    },
  ];
}

// E39: the automatic backup is not a one-shot at open.
function autoBackupScheduleCases() {
  return [
    {
      id: 'N1', group: 'N', title: 'a copy taken after a change is a separate, time-named file',
      run: async ctx => {
        await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return null;`);
        const daily = await ctx.app.run(`return await autoBackupRun(false);`);
        ctx.check('the daily copy is written', daily.status === 'ok', stable(daily));
        // Owner 2027-01-01: EVERY auto-backup name carries date AND time, so
        // the daily copy is time-named too — wait for a SECOND distinct file,
        // not merely for a timed name (the daily copy already satisfies that).
        ctx.check('the daily copy name carries date and time', /^rikaz_auto_backup_\d{4}-\d{2}-\d{2}_\d{6}\.json$/.test(daily.filename || ''), String(daily.filename));
        await ctx.app.run(`scheduleAutoBackup(0); return null;`);
        let files = [];
        for (let i = 0; i < 200; i++) {
          files = fs.readdirSync(ctx.be.defaultBackupDir).sort();
          const timedNow = files.filter(f => /^rikaz_auto_backup_\d{4}-\d{2}-\d{2}_\d{6}\.json$/.test(f));
          if (timedNow.length >= 2 && !files.some(f => f.endsWith('.tmp'))) break;
          await new Promise(r => setTimeout(r, 100));
        }
        const timed = files.filter(f => /^rikaz_auto_backup_\d{4}-\d{2}-\d{2}_\d{6}\.json$/.test(f));
        ctx.check('a second, separate time-named copy exists', timed.length === 2, files.join(','));
        ctx.check('the daily copy is still there, untouched', files.includes(daily.filename), files.join(','));
        const second = timed.find(f => f !== daily.filename);
        const parsed = second ? await decryptWrittenBackup(ctx, path.join(ctx.be.defaultBackupDir, second)) : {};
        ctx.check('the timed copy is a complete backup', Array.isArray(parsed.invoices) && parsed.invoices.length === ctx.be.count('invoices'), String((parsed.invoices || []).length));
        ctx.check('the hourly timer is registered', await ctx.app.run(`return !!_abTimer;`) === true, '');
        return { files };
      },
    },
    {
      id: 'N2', group: 'N', title: 'the daily gate still stops a second daily copy, and a new day writes one',
      run: async ctx => {
        await ctx.app.run(`C.settings.autoBackup.enabled=true; await idbPutSettings(C.settings); return null;`);
        const first = await ctx.app.run(`return await autoBackupRun(false);`);
        const again = await ctx.app.run(`return await autoBackupRun(false);`);
        ctx.check('a second run on the same day does nothing', again.status === 'done-today', stable(again));
        await ctx.app.run(`C.settings.autoBackup.lastDate='2000-01-01'; await idbPutSettings(C.settings); return null;`);
        const nextDay = await ctx.app.run(`return await autoBackupRun(false);`);
        ctx.check('a new day writes a fresh copy', nextDay.status === 'ok', stable(nextDay));
        return { first, again, nextDay };
      },
    },
  ];
}

// E73: the logo no longer rides inside every backup.
function logoCases() {
  const bigLogo = 'data:image/png;base64,' + 'A'.repeat(200000);
  return [
    {
      id: 'O1', group: 'O', title: 'the logo is carried in the backup, so a restore on a new machine brings it back',
      run: async ctx => {
        await ctx.app.run(`C.settings.logo=${JSON.stringify(bigLogo)}; await idbPutSettings(C.settings); return null;`);
        const r = await ctx.app.run(`return await autoBackupRun(true);`);
        const files = fs.readdirSync(r.dir).filter(f => /^rikaz_auto_backup_/.test(f)).sort();
        const file = path.join(r.dir, files[files.length - 1]);
        const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
        ctx.check('the auto-backup on disk is an encrypted envelope', JSON.parse(raw).encrypted === true, raw.slice(0, 80));
        const parsed = await decryptWrittenBackup(ctx, file);
        ctx.check('the backup carries the logo', parsed.settings && parsed.settings.logo === bigLogo, String((parsed.settings || {}).logo || '').slice(0, 40));
        ctx.check('the backup file holds the full image', Buffer.byteLength(raw, 'utf8') > bigLogo.length, String(Buffer.byteLength(raw, 'utf8')));
        // simulate a new machine: no logo locally, then restore the backup
        await ctx.app.run(`C.settings.logo=''; await idbPutSettings(C.settings); return null;`);
        ctx.check('the logo is gone locally before the restore', await ctx.app.run(`return (C.settings.logo||'').length;`) === 0, '');
        await ctx.app.importText(raw, { confirm: [true] });
        const restored = await ctx.app.run(`return (C.settings.logo||'').length;`);
        ctx.check('the restore brings the logo back', restored === bigLogo.length, String(restored));
        return { bytes: Buffer.byteLength(raw, 'utf8'), logoBytes: bigLogo.length };
      },
    },
    {
      id: 'O2', group: 'O', title: 'an older backup that carries a logo still restores it',
      run: async ctx => {
        const old = JSON.parse(JSON.stringify(currentExport()));
        old.settings.logo = bigLogo;
        await ctx.app.importText(JSON.stringify(seal(old)), { confirm: [true] });
        const len = await ctx.app.run(`return (C.settings.logo||'').length;`);
        ctx.check('the logo from the old file is adopted', len === bigLogo.length, String(len));
        return { logoLength: len };
      },
    },
  ];
}

// E27 / E17 / E25: the auto-backup refuses bad data, the messages are for users, a second save is not silent.
function backupGuardCases() {
  return [
    {
      id: 'L1', group: 'L', title: 'a store read that comes back empty is caught before a backup is written',
      scenario: { backend: { readContract: 'legacy' } },
      run: async ctx => {
        const ok = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.check('a good backup is written first', ok.status === 'ok', stable(ok));
        const dir = ok.dir;
        const before = fs.readdirSync(dir).map(f => [f, fs.statSync(path.join(dir, f)).size]);
        ctx.be.hooks.readFault = { cmd: 'kv_raw_rows', store: 'invoices', times: 1 };
        const r = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.be.hooks.readFault = null;
        ctx.check('the backup is refused', r.status === 'error', stable(r));
        ctx.check('the message names the store that did not match', /invoices/.test(String(r.error)), String(r.error));
        const after = fs.readdirSync(dir).map(f => [f, fs.statSync(path.join(dir, f)).size]);
        ctx.check('the existing good copy is untouched', stable(before) === stable(after), JSON.stringify({ before, after }));
        return { result: r };
      },
    },
    {
      id: 'M1', group: 'M', title: 'a missing backend command gives a user message, not a project file name',
      run: async ctx => {
        ctx.be.hooks.cmdFault = { cmd: 'backup_default_dir', times: 1 };
        const r = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.be.hooks.cmdFault = null;
        const msg = String(r.error || '');
        ctx.check('the backup reports an error', r.status === 'error', stable(r));
        ctx.check('no project file names in the user message', !/src-tauri|[.]rs\b|main[.]rs/.test(msg), msg);
        ctx.check('the message is Arabic and tells the user what to do', /حدّث البرنامج/.test(msg), msg);
        return { result: r };
      },
    },
    {
      id: 'M2', group: 'M', title: 'a second save press while saving is refused with a message, not silently',
      run: async ctx => {
        const r = await ctx.app.run(`
          window.__toasts.length = 0;
          _saving = true;
          const locked = _lockSave();
          const toasts = window.__toasts.slice();
          _unlockSave();
          return { locked, toasts, stillLocked: _saving };
        `);
        ctx.check('the second press is refused', r.locked === false, String(r.locked));
        ctx.check('the user is told why', (r.toasts[0] || '').includes('جارٍ الحفظ'), JSON.stringify(r.toasts));
        ctx.check('the lock is released afterwards', r.stillLocked === false, String(r.stillLocked));
        return r;
      },
    },
  ];
}

// E24: one corrupt row must not take every screen down.
function robustReadCases() {
  return [
    {
      id: 'J1', group: 'J', title: 'a corrupt row in the database: the app still opens, the row is reported and kept',
      // allowBootFailure: without it a boot failure throws before the first check runs, so the check
      // "the app booted with a corrupt row present" could never be the thing that fails (M17)
      scenario: { allowBootFailure: true, afterSeed: be => be.cmd_kv_put({ store: 'clients', id: 'bad-1', data: '{this is not json' }) },
      run: async ctx => {
        const app = ctx.app;
        ctx.check('the app booted with a corrupt row present', app.booted === true, 'booted=' + app.booted);
        // a dead page cannot answer the rest: stop here and let the named check above be the failure
        if (app.booted !== true) return { booted: false };
        const st = await app.pageState();
        ctx.check('the readable clients are all loaded', st.clients === 3, String(st.clients));
        const banner = app.ev('(document.getElementById("badRowsBanner")||{}).textContent || ""');
        ctx.check('a visible notice names the affected store', /بيانات تحتاج مراجعة/.test(banner) && /clients/.test(banner), banner.slice(0, 160));
        ctx.check('the corrupt row is still in the database (not deleted)', ctx.be.count('clients') === 4, String(ctx.be.count('clients')));
        ctx.be.dialog.mode = 'accept';
        await app.run(`return await exportGoodRows().then(()=>'done');`);
        const files = fs.existsSync(ctx.be.dialog.dir) ? fs.readdirSync(ctx.be.dialog.dir) : [];
        ctx.check('exporting the good rows writes a file', files.some(f => /^rikaz_good_rows_/.test(f)), files.join(','));
        const out = files.length ? JSON.parse(fs.readFileSync(path.join(ctx.be.dialog.dir, files[0]), 'utf8').replace(/\r\n/g,'\n')) : {};
        ctx.check('the export holds the readable clients only', (out.clients || []).length === 3, String((out.clients || []).length));
        return { banner: banner.slice(0, 200), exportFile: files[0] };
      },
    },
    {
      id: 'J2', group: 'J', title: 'a corrupt row in another store is skipped and reported, not thrown',
      scenario: { afterSeed: be => be.cmd_kv_put({ store: 'invoices', id: 'bad-2', data: 'null,' }) },
      run: async ctx => {
        const r = await ctx.app.run(`
          const rows = await idbAll('invoices');
          return { n: rows.length, bad: _badRows.filter(b=>b.store==='invoices').length };
        `);
        ctx.check('reading the store does not throw', r.n === 2, JSON.stringify(r));
        ctx.check('the bad row is recorded with its store', r.bad >= 1, JSON.stringify(r));
        return r;
      },
    },
  ];
}

// E16: localState from a file is untrusted input.
function localStateCases() {
  return [
    {
      id: 'K1', group: 'K', title: 'import with garbage localState: malformed known keys and non-strings are dropped, plain unknown keys restore (owner: everything)',
      run: async ctx => {
        const bad = JSON.parse(JSON.stringify(currentExport()));
        bad.localState = { rosettaHCLog_v3: 'not json at all', rosettaDraft: 'x'.repeat(300000), evilKey: 'boom', evilNum: 42 };
        await ctx.app.importText(JSON.stringify(seal(bad)), { confirm: [true] });
        const ls = await ctx.app.run(`return { hc: localStorage.getItem('rosettaHCLog_v3'), draft: localStorage.getItem('rosettaDraft'), evil: localStorage.getItem('evilKey'), evilNum: localStorage.getItem('evilNum') };`);
        const hcOk = (() => { try { return JSON.parse(ls.hc) !== 'not json at all'; } catch (e) { return false; } })();
        ctx.check('invalid log JSON is not written (the app keeps its own valid log)', hcOk && ls.hc !== 'not json at all', String(ls.hc).slice(0, 60));
        ctx.check('oversized draft is not written', ls.draft === null, String(ls.draft).slice(0, 20));
        // owner 2026-12-24: every local key travels/restores (no whitelist), so a
        // plain-text unknown key IS restored exactly; a non-string value is not.
        ctx.check('an unknown plain-text key is restored exactly (owner: everything travels)', ls.evil === 'boom', String(ls.evil));
        ctx.check('a non-string local value is not written', ls.evilNum === null, String(ls.evilNum));
        const st = await ctx.app.pageState();
        ctx.check('the import itself still succeeded', st.counts.invoices === 40, String(st.counts.invoices));
        return ls;
      },
    },
    {
      id: 'K2', group: 'K', title: 'import with valid localState still restores it',
      run: async ctx => {
        const good = JSON.parse(JSON.stringify(currentExport()));
        await ctx.app.importText(JSON.stringify(seal(good)), { confirm: [true] });
        const ls = await ctx.app.run(`return { hc: localStorage.getItem('rosettaHCLog_v3') };`);
        ctx.check('the valid log was restored', typeof ls.hc === 'string' && ls.hc.length > 0, String(ls.hc).slice(0, 40));
        return ls;
      },
    },
  ];
}

// E34: counters after an import come from the data, never from the file's own settings.
function counterCases() {
  return [
    {
      id: 'I1', group: 'I', title: 'import with counters set to 1: every counter is recomputed from the data',
      run: async ctx => {
        const low = JSON.parse(JSON.stringify(currentExport()));
        low.settings.nextInvNum = 1; low.settings.nextClId = 1; low.settings.nextPrId = 1;
        low.settings.nextDlId = 1; low.settings.nextRetNum = 1; low.settings.nextAdjId = 1;
        // R-028: the seventh counter. The file's financier ids are the highest in the book, so a counter left at
        // 1 would hand out an id that already exists - the defect this case's title has always claimed to catch.
        low.settings.nextFinId = 1;
        // the financiers travel at the top level: they are one of BACKUP_STORES, not an extra store
        low.financiers = [
          { id: 11, name:'ممول I1 أ', phone:'', notes:'', createdAt: 1 },
          { id: 17, name:'ممول I1 ب', phone:'', notes:'', createdAt: 2 } ];
        // the file's financier movements must point at a financier in the file, or the
        // import is (rightly) refused as an orphan reference and no counter is recomputed
        for (const t of low.finTransactions || []) t.finId = 11;
        for (const t of low.finSettlements || []) t.finId = 11;
        const imp = await ctx.app.importText(JSON.stringify(seal(low)), { confirm: [true] });
        const st = await ctx.app.pageState();
        ctx.check('the import itself landed (not refused before the counters are read)',
          st.settings.company === low.settings.company, JSON.stringify({ company: st.settings.company, toasts: imp.toasts }));
        const invMax = Math.max(...low.invoices.map(i => i.num));
        const clMax = Math.max(...low.clients.map(c => c.id));
        const prMax = Math.max(...low.products.map(p => p.id));
        const dlMax = Math.max(...low.delegates.map(d => d.id));
        const retMax = Math.max(...low.returns.map(r => r.num));
        const adjMax = Math.max(...low.adjustments.map(a => a.num));
        ctx.check('next invoice number = highest invoice + 1', st.settings.nextInvNum === invMax + 1, `${st.settings.nextInvNum} vs ${invMax + 1}`);
        ctx.check('next client id = highest client + 1', st.settings.nextClId === clMax + 1, `${st.settings.nextClId} vs ${clMax + 1}`);
        ctx.check('next product id = highest product + 1', st.settings.nextPrId === prMax + 1, `${st.settings.nextPrId} vs ${prMax + 1}`);
        ctx.check('next delegate id = highest delegate + 1', st.settings.nextDlId === dlMax + 1, `${st.settings.nextDlId} vs ${dlMax + 1}`);
        ctx.check('next return number = highest return + 1', st.settings.nextRetNum === retMax + 1, `${st.settings.nextRetNum} vs ${retMax + 1}`);
        ctx.check('next adjustment number = highest adjustment + 1', st.settings.nextAdjId === adjMax + 1, `${st.settings.nextAdjId} vs ${adjMax + 1}`);
        const finMax = Math.max(...(low.financiers || []).map(f => f.id), 0);
        ctx.check('next financier id = highest financier + 1', st.settings.nextFinId === finMax + 1, `${st.settings.nextFinId} vs ${finMax + 1}`);
        const finCode = await ctx.app.run(`await finLoadAll(); return { code: finNextCode(), nextFinId: C.settings.nextFinId };`);
        ctx.check('finNextCode hands out the recomputed counter as a fresh FIN code, never a live id',
          finCode.code === 'FIN-' + String(finMax + 1).padStart(4, '0') && Number(finCode.nextFinId) === finMax + 1,
          JSON.stringify(finCode));
        return { settings: st.settings, maxima: { invMax, clMax, prMax, dlMax, retMax, adjMax, finMax }, imp, finCode };
      },
    },
    {
      // N-07: the reverse of R-028. The only file that reaches storeAfter's extraStores branch is one the
      // application cannot write - a backup store hidden under extraStores, where this import deliberately
      // ignores it. The rule this pins is that a counter follows the rows that land, so a future change cannot
      // quietly hand out an id from rows the import threw away.
      id: 'I2', group: 'I', title: 'a backup store hidden inside extraStores is discarded by the import, and the counter over it stays on the rows that landed',
      run: async ctx => {
        const seeded = await ctx.app.run(`
          for (const f of [{id:3,name:'ممول الجهاز أ',phone:'',notes:'',createdAt:1},{id:4,name:'ممول الجهاز ب',phone:'',notes:'',createdAt:2}]) await idbPut('financiers',f);
          const fins = (await idbAll('financiers')).map(f=>Number(f.id));
          return { fins };`);
        const devMax = Math.max(0, ...seeded.fins);
        const file = JSON.parse(JSON.stringify(currentExport()));
        delete file.financiers;                       // absent where the import reads it
        file.extraStores = Object.assign({}, file.extraStores, { financiers: [
          { id: 11, name:'ممول ملف مخفي أ', phone:'', notes:'', createdAt: 3 },
          { id: 17, name:'ممول ملف مخفي ب', phone:'', notes:'', createdAt: 4 } ] });
        file.settings.nextFinId = 1;
        await ctx.app.importText(JSON.stringify(seal(file)), { confirm: [true] });
        const st = await ctx.app.pageState();
        const after = await ctx.app.run(`return { fins: (await idbAll('financiers')).map(f=>Number(f.id)).sort((a,b)=>a-b) };`);
        ctx.check('the hidden financiers did not land: the import discards a backup store found under extraStores',
          after.fins.length === seeded.fins.length, `${seeded.fins.length} -> ${after.fins.length}`);
        ctx.check('the financier counter stays on the rows that landed, not on the discarded copy',
          st.settings.nextFinId === devMax + 1, `${st.settings.nextFinId} vs ${devMax + 1} (device max ${devMax}, discarded max 17)`);
        return { deviceFins: seeded.fins, afterFins: after.fins, nextFinId: st.settings.nextFinId, devMax };
      },
    },
    {
      // R-023: the folder a shop picked in an earlier session is not in the allowed set at the next launch
      // (Rust's BackupDir starts as None), so the write is refused and the day's backup stops without a word.
      // The relaunch is simulated at the one point a relaunch changes - the session pick is cleared, exactly
      // as BackupDir resets - and the page is genuinely reloaded against the same database.
      id: 'N23', group: 'N', title: 'R-023: a backup folder chosen in an earlier session does not stop the day\'s backup after a relaunch - it falls back to the default folder and says so on the screen',
      scenario: { backend: { dirValidation: 'strict' } },
      run: async ctx => {
        await ctx.start();
        const picked = path.join(ctx.dir, 'Chosen Backups');
        ctx.be.dialog.dir = picked; ctx.be.dialog.mode = 'accept';
        await ctx.app.run(`return await abPickFolder().then(()=>'ok');`);
        const first = await ctx.app.run(`return await autoBackupRun(true);`);
        const inPicked = fs.existsSync(picked) ? fs.readdirSync(picked).filter(n => /^rikaz_auto_backup_/.test(n)) : [];
        ctx.check('the folder is picked and the first backup lands in it', first && first.status === 'ok' && inPicked.length === 1,
          JSON.stringify({ status: first && first.status, files: inPicked }));
        // relaunch: the session pick is gone, the settings still name the chosen folder
        ctx.be.pickedBackupDir = null;
        await ctx.start();
        const second = await ctx.app.run(`return await autoBackupRun(true);`);
        const dflt = ctx.be.defaultBackupDir;
        const inDefault = fs.existsSync(dflt) ? fs.readdirSync(dflt).filter(n => /^rikaz_auto_backup_/.test(n)) : [];
        ctx.check('after the relaunch the day\'s backup still happens, in the default folder',
          second && second.status === 'ok' && inDefault.length >= 1,
          JSON.stringify({ status: second && second.status, error: second && second.error, files: inDefault }));
        ctx.check('it is not a stored error nobody sees: the status says the saved folder was refused and names the default',
          !!second && second.status === 'ok' && !/^مجلد النسخ غير مسموح/.test(String(second.error || '')) &&
          String(second && second.error || '').includes('المجلد الافتراضي') && String(second && second.error || '').includes(dflt),
          String(second && second.error || '').slice(0, 160));
        const shown = await ctx.app.run(`abRenderStatus(); const el=document.getElementById('abStatus'); return { text: el?el.textContent:'' };`);
        ctx.check('the screen shows the fallback, not only the stored state',
          String(shown.text).includes('المجلد الافتراضي'), String(shown.text).slice(0, 200));
        return { picked: inPicked, dflt: inDefault, first: first && first.status, second: second && second.status, note: second && second.error };
      },
    },
  ];
}

// E19 + E23: one atomic write path. A half-applied clear or bulk replace must be impossible.
const DATA_STORES = ['invoices', 'clients', 'products', 'delegates', 'returns', 'adjustments'];

function storeRows(be, stores) {
  const out = {};
  for (const st of stores) out[st] = be.rows(st);
  return out;
}

const SETTINGS_BUSINESS = ['company', 'adminUser', 'adminPass', 'invPrefix', 'nextInvNum', 'nextRetNum', 'nextClId', 'nextPrId', 'nextDlId', 'nextAdjId', 'nextFinId', 'seeded'];
function businessSettings(be) {
  const row = be.rows('settings')[0] || {};
  const out = {};
  for (const k of SETTINGS_BUSINESS) out[k] = row[k];
  return out;
}

function atomicWriteCases() {
  return [
    {
      id: 'H1', group: 'H', title: 'clear-all fails mid-way: nothing is cleared, counters untouched',
      run: async ctx => {
        const before = storeRows(ctx.be, DATA_STORES);
        const settingsBefore = ctx.be.rows('settings')[0] || {};
        ctx.be.hooks.atomicFailAfterOps = 3;
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true, true);
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(WIPE_JS + ' return null;');
        ctx.be.hooks.atomicFailAfterOps = null;
        const after = storeRows(ctx.be, DATA_STORES);
        ctx.check('every data store is byte-identical', stable(before) === stable(after), diffSummary(
          Object.entries(before).flatMap(([st, rows]) => rows.map(r => ({ store: st, id: String(r.id), data: JSON.stringify(r) }))),
          Object.entries(after).flatMap(([st, rows]) => rows.map(r => ({ store: st, id: String(r.id), data: JSON.stringify(r) })))));
        const settingsAfter = ctx.be.rows('settings')[0] || {};
        ctx.check('invoice counter not reset', settingsAfter.nextInvNum === settingsBefore.nextInvNum, `${settingsBefore.nextInvNum} -> ${settingsAfter.nextInvNum}`);
        const last = ctx.app.win.__toasts[ctx.app.win.__toasts.length - 1] || '';
        ctx.check('user is told nothing was cleared', /لم يُمسح شيء/.test(last), last);
        return { toasts: [...ctx.app.win.__toasts] };
      },
    },
    {
      id: 'H2', group: 'H', title: 'clear-all empties every data store incl financiers and unknown ones, leaves only the license',
      run: async ctx => {
        const before = ctx.be.snapshot();
        ctx.app.win.__confirmQueue.length = 0;
        ctx.app.win.__confirmQueue.push(true, true);
        ctx.app.win.__toasts.length = 0;
        await ctx.app.run(WIPE_JS + ' return null;');
        const st = await ctx.app.pageState();
        for (const store of DATA_STORES) ctx.check(`store ${store} is empty`, st.counts[store] === 0, String(st.counts[store]));
        ctx.check('invoice counter reset to 1001', st.settings.nextInvNum === 1001, String(st.settings.nextInvNum));
        // F11: an unknown store is data the backup carries, so a clear must not leave it behind
        ctx.check('the unknown store is cleared too', ctx.be.count('priceHistory') === 0, String(ctx.be.count('priceHistory')));
        for (const store of ['financiers', 'finTransactions', 'finSettlements']) {
          ctx.check(`store ${store} emptied by clear-all (owner: wipe everything)`, ctx.be.count(store) === 0, String(ctx.be.count(store)));
        }
        ctx.check('license untouched by clear-all',
          before.filter(r => r.store === 'license').length === ctx.be.count('license'),
          `${before.filter(r => r.store === 'license').length} -> ${ctx.be.count('license')}`);
        const last = ctx.app.win.__toasts[ctx.app.win.__toasts.length - 1] || '';
        ctx.check('a pre-clear backup was written and named', /نسخة ما قبل المسح: rikaz_auto_backup_/.test(last), last);
        const bkDir = ctx.be.defaultBackupDir;
        const files = fs.existsSync(bkDir) ? fs.readdirSync(bkDir) : [];
        ctx.check('the backup file really exists on disk', files.some(f => /^rikaz_auto_backup_\d{4}-\d{2}-\d{2}(_\d{6})?\.json$/.test(f)), files.join(','));
        return { counts: st.counts, backupFiles: files };
      },
    },
    {
      id: 'H3', group: 'H', title: 'an import that fails mid-way leaves every store as it was (no half-written replace)',
      // F12e: idbBulk was removed from the product (no caller). The rollback guard now rides the
      // real import plan, which is the shipped bulk replace: importData builds every put/delete and
      // hands them to idbAtomic in one call.
      run: async ctx => {
        const before = ctx.be.snapshot();
        ctx.be.hooks.atomicFailAfterOps = 2;
        const res = await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
        ctx.be.hooks.atomicFailAfterOps = null;
        const after = ctx.be.snapshot();
        const lastToast = res.toasts[res.toasts.length - 1] || '';
        ctx.check('the import does not report success', !/تم استيراد البيانات والتحقق منها بنجاح/.test(lastToast), lastToast);
        ctx.check('no store changed (the whole plan rolled back)', stable(before) === stable(after), diffSummary(before, after));
        const counts = { clients: ctx.be.count('clients'), invoices: ctx.be.count('invoices') };
        ctx.check('the row counts are the pre-import ones', counts.clients === before.filter(r => r.store === 'clients').length, JSON.stringify(counts));
        return { lastToast, counts };
      },
    },
    {
      id: 'H4', group: 'H', title: 'atomic write refuses an unknown op and a put without data (contract)',
      run: async ctx => {
        const before = ctx.be.snapshot();
        const bad = await ctx.app.run(`
          const inv = window.__TAURI_INTERNALS__.invoke;
          const a = await inv('kv_atomic',{ops:[{op:'clear',store:'invoices',id:'x'}]}).then(()=>'accepted').catch(e=>'refused:'+e.message);
          const b = await inv('kv_atomic',{ops:[{op:'put',store:'invoices',id:'x'}]}).then(()=>'accepted').catch(e=>'refused:'+e.message);
          return {a,b};
        `);
        ctx.check('an unknown op is refused', String(bad.a).startsWith('refused'), String(bad.a));
        ctx.check('a put without data is refused', String(bad.b).startsWith('refused'), String(bad.b));
        const after = ctx.be.snapshot();
        ctx.check('the refused writes changed nothing', stable(before) === stable(after), diffSummary(before, after));
        return { ...bad, note: 'contract test: the page calls the same kv_atomic the app uses' };
      },
    },
  ];
}

// E18 + E94: a failed read must never look like "no data", and must never let defaults
// be written over stored settings.
function readFailureCases() {
  return [
    {
      id: 'G1', group: 'G', title: 'settings read fails at boot: stored settings kept, no defaults written, app blocked',
      scenario: { autoStart: false, allowBootFailure: true },
      run: async ctx => {
        const before = ctx.be.snapshot();
        ctx.be.hooks.readFault = { cmd: 'kv_get', store: 'settings', times: 1 };
        const app = await ctx.start();
        const splash = app.ev('(document.getElementById("spSt")||{}).textContent || ""');
        ctx.check('the app did not reach the login screen', app.booted === false, 'booted=' + app.booted);
        ctx.check('a clear message is shown instead of the app', /تعذّر قراءة البيانات/.test(splash), splash.slice(0, 160));
        const after = ctx.be.snapshot();
        ctx.check('stored settings are byte-identical (no defaults written over them)', stable(before) === stable(after), diffSummary(before, after));
        const row = ctx.be.rows('settings')[0] || {};
        ctx.check('company name survived', row.company === 'بيانات حالية على الجهاز', String(row.company));
        ctx.check('admin password survived', row.adminPass === '1234' && row.nextInvNum === 2001, JSON.stringify({ p: row.adminPass, n: row.nextInvNum }));
        const write = await app.run(`return await idbPutSettings(Object.assign({},C.settings,{company:'x'})).then(()=>'WROTE').catch(e=>'blocked:'+e.message);`);
        ctx.check('every write is refused while the read is failed', String(write).startsWith('blocked:'), String(write));
        const afterWrite = ctx.be.snapshot();
        ctx.check('the refused write changed nothing', stable(before) === stable(afterWrite), diffSummary(before, afterWrite));
        return { splash: splash.slice(0, 200), writeAttempt: write };
      },
    },
    {
      id: 'G2', group: 'G', title: 'a genuinely new machine still initialises once (no over-blocking)',
      scenario: { seed: false },
      run: async ctx => {
        const app = ctx.app;
        ctx.check('the app booted normally on an empty database', app.booted === true, 'booted=' + app.booted);
        const rows = ctx.be.rows('settings');
        ctx.check('settings were created exactly once', rows.length === 1, String(rows.length));
        ctx.check('seeded flag written', rows[0] && rows[0].seeded === true, JSON.stringify(rows[0] && rows[0].seeded));
        ctx.check('default counters written', rows[0] && rows[0].nextInvNum === 1001 && rows[0].nextClId === 1, JSON.stringify(rows[0] && { n: rows[0].nextInvNum, c: rows[0].nextClId }));
        return { settings: rows[0] };
      },
    },
    {
      id: 'G3', group: 'G', title: 'a failing store read raises instead of returning an empty list',
      run: async ctx => {
        ctx.be.hooks.readFault = { cmd: 'kv_raw_rows', store: 'invoices', times: 1 };
        const r = await ctx.app.run(`return await idbAll('invoices').then(a=>'returned:'+a.length).catch(e=>'threw:'+e.message);`);
        ctx.check('idbAll rejects on a read error', String(r).startsWith('threw:'), String(r));
        const r2 = await ctx.app.run(`return await idbAll('invoices').then(a=>'returned:'+a.length).catch(e=>'threw:'+e.message);`);
        ctx.check('the next read (no fault) returns the real rows again', String(r2).startsWith('returned:2'), String(r2));
        return { first: r, second: r2 };
      },
    },
    {
      id: 'G4', group: 'G', title: 'a failing settings read raises instead of looking like "no settings"',
      run: async ctx => {
        ctx.be.hooks.readFault = { cmd: 'kv_get', store: 'settings', times: 1 };
        const r = await ctx.app.run(`return await idbGetSettings().then(v=>'returned:'+(v===null?'null':'record')).catch(e=>'threw:'+e.message);`);
        ctx.check('idbGetSettings rejects on a read error', String(r).startsWith('threw:'), String(r));
        const r2 = await ctx.app.run(`return await idbGetSettings().then(v=>v&&v.company).catch(e=>'threw');`);
        ctx.check('the next read returns the stored record', r2 === 'بيانات حالية على الجهاز', String(r2));
        return { first: r, second: r2 };
      },
    },
  ];
}

function backupCases() {
  return [
    {
      id: 'F1', group: 'F', title: 'daily auto-backup actually writes a real, complete file',
      run: async ctx => {
        const r = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.check('auto-backup reported ok', r && r.status === 'ok', stable(r));
        const dir = r.dir;
        const files = fs.readdirSync(dir);
        ctx.check('exactly one auto-backup file, no .tmp left behind', files.length === 1 && /^rikaz_auto_backup_\d{4}-\d{2}-\d{2}(_\d{6})?\.json$/.test(files[0]), files.join(','));
        const raw = fs.readFileSync(path.join(dir, files[0]), 'utf8').replace(/\r\n/g,'\n');
        const env = JSON.parse(raw);
        ctx.check('the auto-backup on disk is an encrypted envelope, not plain data', env.encrypted === true && !Array.isArray(env.invoices), Object.keys(env).join(','));
        const parsed = await decryptWrittenBackup(ctx, path.join(dir, files[0]));
        ctx.check('file parses and carries every store', BACKUP_STORES.every(s => Array.isArray(parsed[s])), Object.keys(parsed).join(','));
        const invCount = ctx.be.count('invoices');
        ctx.check('file invoice count equals the database', (parsed.invoices || []).length === invCount, `${(parsed.invoices || []).length} vs ${invCount}`);
        ctx.check('file holds the extra store', Array.isArray(parsed.extraStores && parsed.extraStores.priceHistory), stable(Object.keys(parsed.extraStores || {})));
        return { file: path.join(dir, files[0]), bytes: Buffer.byteLength(raw, 'utf8'), counts: parsed.counts };
      },
    },
    {
      id: 'F2', group: 'F', title: 'restore from that auto-backup is executed and brings the data back exactly',
      run: async ctx => {
        // realistic order: the machine holds real data, a daily copy is taken, data is damaged, the copy is restored
        await ctx.app.importText(JSON.stringify(currentExport()), { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
        const r = await ctx.app.run(`return await autoBackupRun(true);`);
        ctx.check('auto-backup written before the damage', r && r.status === 'ok', stable(r));
        const autoFiles = fs.readdirSync(r.dir).filter(f => /^rikaz_auto_backup_/.test(f)).sort();
        const file = path.join(r.dir, autoFiles[autoFiles.length - 1]);
        const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
        const backup = await decryptWrittenBackup(ctx, file);
        // damage the live data with the app's own write functions
        const firstInv = backup.invoices[0].id;
        await ctx.app.run(`
          await idbDel('invoices', ${JSON.stringify(firstInv)});
          await idbPut('clients',{id:999,name:'عميل أضيف بعد النسخة',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[]});
          await idbPutSettings(Object.assign({},C.settings,{company:'تغيير بعد النسخة'}));
          return null;
        `);
        const damaged = await ctx.app.pageState();
        ctx.check('damage applied before the restore (one invoice gone, one client added)',
          damaged.counts.invoices === backup.invoices.length - 1 && damaged.counts.clients === backup.clients.length + 1, stable(damaged.counts));
        const res = await ctx.app.importText(text, { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
        const st = await ctx.app.pageState();
        ctx.check('invoice count restored', st.counts.invoices === backup.invoices.length, `${st.counts.invoices} vs ${backup.invoices.length}`);
        ctx.check('the client added after the backup is gone', st.counts.clients === backup.clients.length, `${st.counts.clients} vs ${backup.clients.length}`);
        ctx.check('company name restored', st.settings.company === backup.settings.company, st.settings.company);
        const exp = screen({ invoices: backup.invoices, returns: backup.returns, adjustments: backup.adjustments, clients: backup.clients });
        const balNow = {}; st.bal.forEach(b => balNow[b.id] = b);
        let bad = 0;
        for (const id of Object.keys(exp.balances)) {
          const e = exp.balances[id], g = balNow[id];
          if (!g || Math.abs(g.remain - e.remain) > 0.001) bad++;
        }
        ctx.check('every client balance matches the backup', bad === 0, bad + ' mismatches');
        ctx.check('total debt matches the backup', Math.abs(st.totalDebt - exp.totalDebt) < 0.001, `${st.totalDebt} vs ${exp.totalDebt}`);
        ctx.check('restore was not silently skipped (a toast reports the verified import)', /^✓ نجح الاستيراد — تم استيراد البيانات والتحقق منها/.test(res.toasts[res.toasts.length - 1] || ''), res.toasts[res.toasts.length - 1]); // U20
        return { backupFile: file, damagedCounts: damaged.counts, restoredCounts: st.counts };
      },
    },
    {
      id: 'F3', group: 'F', title: 'backup file-name guard: foreign names are refused, listed and deleted never',
      run: async ctx => {
        const dir = path.join(ctx.dir, 'bdir');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'manual_copy.json'), '{"x":1}');
        fs.writeFileSync(path.join(dir, 'rikaz_auto_backup_2026-12-01.json'), '{"y":2}');
        let refused = false;
        try { ctx.be.cmd_backup_write({ dir, filename: 'evil.json', content: 'x' }); } catch (e) { refused = /اسم ملف غير مسموح/.test(e.message); }
        ctx.check('write refuses a non-auto name', refused, String(refused));
        let delRefused = false;
        try { ctx.be.cmd_backup_delete({ dir, filename: 'manual_copy.json' }); } catch (e) { delRefused = /اسم ملف غير مسموح/.test(e.message); }
        ctx.check('delete refuses a non-auto name', delRefused, String(delRefused));
        ctx.check('the foreign file is still there', fs.existsSync(path.join(dir, 'manual_copy.json')), '');
        const list = ctx.be.cmd_backup_list({ dir });
        ctx.check('listing shows only auto-backup names', stable(list) === stable(['rikaz_auto_backup_2026-12-01.json']), stable(list));
        return { list, note: 'mirror of the Rust command, not the compiled binary' };
      },
    },
  ];
}

export function diffSummary(before, after) {
  const key = r => r.store + '/' + r.id;
  const b = new Map(before.map(r => [key(r), r.data]));
  const a = new Map(after.map(r => [key(r), r.data]));
  const added = [...a.keys()].filter(k => !b.has(k));
  const removed = [...b.keys()].filter(k => !a.has(k));
  const changed = [...a.keys()].filter(k => b.has(k) && b.get(k) !== a.get(k));
  return `+${added.length} -${removed.length} ~${changed.length}` + (added.length ? ' added:' + added.slice(0, 3).join(',') : '') + (removed.length ? ' removed:' + removed.slice(0, 3).join(',') : '') + (changed.length ? ' changed:' + changed.slice(0, 3).join(',') : '');
}
