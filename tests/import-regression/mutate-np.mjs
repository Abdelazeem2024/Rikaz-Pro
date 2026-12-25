// mutate-np.mjs — prove the guards of this slice have teeth.
// For each entry: break one thing on purpose in the page (a temp copy, never the product file),
// run the case that is supposed to catch it, and require that it FAILS; then run the same case
// on the untouched page and require that it PASSES.
//   node --no-warnings mutate-np.mjs            all of them
//   node --no-warnings mutate-np.mjs --only=MN1
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCtx, CASES } from './lib/cases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const APP_DIR = args.app || process.env.APP_DIR || path.resolve(HERE, '..', '..');
const OUT = args.out || path.join(HERE, 'results-np');
const WORK = path.join(OUT, 'tmp-mutations-np');
fs.mkdirSync(WORK, { recursive: true });

const indexText = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const APP_VERSION_OF_TREE = (indexText.match(/const APP_VERSION = '([0-9.]+)';/) || [])[1] || '';
const TREE = path.basename(APP_DIR) + '@' + APP_VERSION_OF_TREE + '#' +
  crypto.createHash('sha256').update(indexText).digest('hex').slice(0, 8);
const licenseText = fs.readFileSync(path.join(APP_DIR, 'license.cjs'), 'utf8').replace(/\r\n/g,'\n');
const MARK = '/*__LICENSE_FILE__*/';
function htmlWith(transform) {
  const src = transform ? transform(indexText) : indexText;
  if (src.split(MARK).length !== 2) throw new Error('license marker damaged by mutation');
  return src.replace(MARK, () => licenseText);
}
function replaceOnce(from, to) {
  return text => {
    const n = text.split(from).length - 1;
    if (n !== 1) throw new Error(`mutation anchor found ${n} times, expected 1: ${from.slice(0, 70)}`);
    return text.replace(from, () => to);
  };
}
async function runCase(caseId, html) {
  const c = CASES.find(x => x.id === caseId);
  if (!c) throw new Error('no such case: ' + caseId);
  const sc = c.scenario || {};
  const ctx = makeCtx({ appDir: APP_DIR, workRoot: WORK, html });
  try {
    const r = await ctx.scenario('mut-' + caseId + '-' + Math.random().toString(36).slice(2, 7),
      { html, ...sc, backend: { ...(sc.backend || {}) } },
      async sctx => ({ checks: sctx.checks, extra: await c.run(sctx) || {} }));
    const failed = r.checks.filter(x => !x.ok);
    return { status: failed.length ? 'FAIL' : 'PASS', failed: failed.map(f => f.name + ' [' + f.detail + ']'), checks: r.checks.length };
  } catch (e) {
    return { status: 'ERROR', failed: [String(e && e.message || e)], checks: 0 };
  }
}

const MUTATIONS = [
  {
    id: 'MN1', name: 'the strip shows every item at once (no collapse)', target: 'NS3',
    guard: 'a few items at a time, the rest collapse into a count',
    transform: replaceOnce('const shown=NOTIFY_EXPANDED?live:live.slice(0,NOTIFY_STRIP_MAX);', 'const shown=live;'),
  },
  {
    id: 'MN2', name: 'the badge stays on screen showing zero', target: 'NS5',
    guard: 'no zero on the bell',
    transform: replaceOnce("badge.style.display=n>0?'flex':'none';", "badge.style.display='flex';"),
  },
  {
    id: 'MN3', name: 'the same cause stacks a second item', target: 'NS12',
    guard: 'five runs of one discrepancy make one item',
    transform: replaceOnce('const ex=notifyFind(rec.key);', 'const ex=null;'),
  },
  {
    id: 'MN4', name: 'item text is written into the strip as markup', target: 'NS11',
    guard: 'file text cannot inject markup',
    transform: replaceOnce("function nEsc(s){ return String(s===undefined||s===null?'':s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c])); }",
      "function nEsc(s){ return String(s===undefined||s===null?'':s); }"),
  },
  {
    id: 'MN5', name: 'items are not persisted across a restart', target: 'NS10',
    guard: 'items survive a restart inside their window',
    transform: replaceOnce('localStorage.setItem(NOTIFY_LS_KEY,JSON.stringify(keep));', "localStorage.setItem(NOTIFY_LS_KEY,'[]');"),
  },
  {
    id: 'MN6', name: 'the migrated password is stored in clear', target: 'PW1',
    guard: 'no clear password, a salted hash, same login',
    // re-anchored 2026-12-14: the owner removed the factory password, so the migration now hashes
    // whatever plaintext is stored and has no fallback value to fall back to
    transform: replaceOnce('C.settings.adminPassHash=pwHash(clear);', 'C.settings.adminPassHash=String(clear);'),
  },
  {
    id: 'MN7', name: 'the backup carries the password in clear text as well as the hash', target: 'PW3',
    guard: 'and no clear password is in it',
    // الهاش يبقى في النسخة بقرار المالك، فالدفعة الآن تُدخل النص الصريح نفسه — عيب يُرى في الملف
    transform: replaceOnce('delete settingsForBackup.adminPass;', "delete settingsForBackup.adminPass; settingsForBackup.adminPass='1234';"),
  },
  // MN8 («الملف يحل محل كلمة الجهاز») صار هو نفسه MN14 بعد قاعدة الاستيراد الجديدة — عيب واحد، صف واحد.
  {
    id: 'MN9', name: 'the download starts at the check, before any press', target: 'UP3',
    guard: 'nothing is downloaded before the agree press',
    transform: replaceOnce('UPD.manifest=m; UPD.consent=false;\n    notifyClose(\'update-unverified\');', "UPD.manifest=m; UPD.consent=false; await updateDownload();\n    notifyClose('update-unverified');"),
  },
  {
    id: 'MN10', name: 'the digest check is skipped, so a tampered package installs', target: 'UP4',
    guard: 'a package that does not match the signed digest is refused',
    transform: replaceOnce('if(digest!==String(m.sha256).toLowerCase()){', 'if(false){'),
  },
  {
    id: 'MN12', name: 'the login compares the user name only, so any password opens the program', target: 'PW8',
    guard: 'the login gate refuses a wrong, an empty and the stored-hash password',
    // re-anchored 2026-12-14: the login now asks "is a password set?" before it compares anything
    transform: replaceOnce("const okPass = pwIsSet()\n    ? (pwParse(C.settings.adminPassHash) ? pwVerify(p) : p===C.settings.adminPass)\n    : true;", 'const okPass = true;'),
  },
  {
    id: 'MN13', name: 'the migration never runs, so the clear password stays in the database', target: 'PW9',
    guard: 'after migration the clear password is gone from what was written',
    transform: replaceOnce('async function pwMigrate(){', 'async function pwMigrate(){ if(true) return {migrated:false};'),
  },
  {
    id: 'MN11', name: 'a failed check is recorded as a successful one', target: 'UP7',
    guard: 'an offline failure is not a check',
    transform: replaceOnce("if(typeof navigator!=='undefined'&&navigator&&navigator.onLine===false) return {status:'offline'};",
      "C.settings.updateLastCheck=Date.now(); if(typeof navigator!=='undefined'&&navigator&&navigator.onLine===false) return {status:'offline'};"),
  },
  {
    id: 'MN14', name: 'a LEGACY plain restore adopts the file password too (only complete files may, owner 2026-12-24)',
    target: 'PW4', guard: 'a legacy plain file does not plant its password',
    transform: replaceOnce(
      "    const _san=b1SanitizeSettings(data.settings||{},C.settings,_completeFile,{applySecrets:_applySecrets,applyDeviceSettings:_applySecrets});\n    const newSettings=_san.settings;",
      "    const _san=b1SanitizeSettings(data.settings||{},C.settings,_completeFile,{applySecrets:_applySecrets,applyDeviceSettings:_applySecrets});\n    const newSettings=_san.settings;\n    if(_fileHash) newSettings.adminPassHash=_fileHash; /* mutation: legacy file hash adopted */"),
  },
];

const ONLY = args.only ? String(args.only).split(',').map(x => x.trim().toUpperCase()) : null;
const list = ONLY ? MUTATIONS.filter(m => ONLY.includes(m.id)) : MUTATIONS;
const rows = [];
for (const m of list) {
  const mutated = await runCase(m.target, htmlWith(m.transform));
  const control = await runCase(m.target, htmlWith(null));
  // a kill requires a NAMED failing check with the defect in, and a control that really ran and passed
  const killed = mutated.status === 'FAIL' && mutated.failed.length > 0;
  const controlClean = control.status === 'PASS' && Number(control.checks) > 0;
  const ok = killed && controlClean;
  const why = ok ? '' : (mutated.status === 'ERROR' ? 'mutated run errored, no named check failed'
    : !killed ? 'no named check failed with the defect in'
    : 'the control did not pass with checks');
  rows.push({ ...m, tree: TREE, mutated, control, ok, why });
  console.log(`${ok ? 'KILL' : 'MISS'} ${m.id} tree=${TREE} guard=${m.target} mutated=${mutated.status}(${mutated.failed.length} named) control=${control.status}(${control.checks} checks)  ${m.name}`);
  if (!ok) {
    console.log('     why: ' + why);
    console.log('     mutated: ' + (mutated.failed.join(' ; ') || '(no failing check)').slice(0, 300));
    console.log('     control: ' + (control.failed.join(' ; ') || '(passed)').slice(0, 300));
  }
}
const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
const complete = rows.length === MUTATIONS.length && rows.every(r => r.ok);
const header = 'mutation,tree,what_was_broken,guard_case,guard_meaning,with_defect,without_defect,control_checks,named_failures,verdict';
const csv = [header].concat(rows.map(r => [r.id, esc(r.tree), esc(r.name), r.target, esc(r.guard), r.mutated.status,
  r.control.status + '/' + r.control.checks, r.control.checks, r.mutated.failed.length,
  r.ok ? 'killed by a named check' : 'NOT KILLED: ' + esc(r.why)].join(',')));
if (!complete) csv.push('# INCOMPLETE: this record must not be merged');
fs.writeFileSync(path.join(OUT, 'mutations-np.csv'), '\ufeff' + csv.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'mutations-np.json'), JSON.stringify({
  tree: TREE, ran_at: new Date().toISOString(), declared: MUTATIONS.length, ran: rows.length,
  killed: rows.filter(r => r.ok).length, complete,
  rows: rows.map(r => ({ id: r.id, name: r.name, tree: r.tree, target: r.target, guard: r.guard,
    mutated: r.mutated.status, named_failures: r.mutated.failed.length, control: r.control.status,
    control_checks: r.control.checks, ok: r.ok, why: r.why,
    mutated_failures: r.mutated.failed, control_failures: r.control.failed })),
}, null, 2));
console.log('\n' + rows.filter(r => r.ok).length + '/' + rows.length + ' guards killed by a named check on ' + TREE
  + (complete ? '  — record complete' : '  — RECORD INCOMPLETE, not mergeable'));
process.exitCode = complete ? 0 : 1;
