// run.mjs — run the import regression cases and write the evidence files.
//   node --no-warnings run.mjs                 all cases
//   node --no-warnings run.mjs --group=A       one group
//   node --no-warnings run.mjs --only=A1,C6    named cases
//   node --no-warnings run.mjs --app=/path/to/rosetta_desktop-main
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHtml } from './lib/app.mjs';

// Teardown noise: a page promise that was still in flight when its database closed is not a test result.
process.on('unhandledRejection', e => {
  const m = String((e && e.message) || e);
  if (m.includes('database is not open') || m.includes('backend closed')) return;
  console.error('UNHANDLED REJECTION:', m);
});
import { CASES, makeCtx } from './lib/cases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));

const APP_DIR = args.app || process.env.APP_DIR || path.resolve(HERE, '..', '..');
const OUT = args.out || path.join(HERE, 'results');
// A summary file is only ever the product of a finished run. The path is cleared before the first case
// runs and written once at the end through a temp file, so a run that is killed - a chunk that hits the
// shell's time limit - leaves nothing at that path instead of leaving the previous chunk's summary
// sitting under this chunk's name. A merge that trusts a copied file is how a wrong number reaches a header.
const SUMMARY_OUT = args['summary-out'] ? path.resolve(String(args['summary-out'])) : path.join(OUT, 'summary.json');
fs.rmSync(SUMMARY_OUT, { force: true });
const WORK = path.join(OUT, 'tmp');
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(path.join(OUT, 'evidence'), { recursive: true });

const htmlPath = path.join(APP_DIR, 'index.html');
const index_sha256=crypto.createHash('sha256').update(fs.readFileSync(htmlPath)).digest('hex');
const started_at=new Date().toISOString();
const html = buildHtml(htmlPath, path.join(APP_DIR, 'license.cjs'));
const BACKEND = args.backend ? { readContract: String(args.backend), opValidation: String(args.backend) } : {};
const ctx = makeCtx({ appDir: APP_DIR, workRoot: WORK, html });

let cases = CASES;
// 1.3.31 pin (CI 1.3.30 lesson): a full run is exactly 424 defined =
// 377 live + 48 parked (1.3.48: +R030E fingerprint hw-only). A silently parked/dropped/added case fails here,
// in the lane that actually runs them, before any case executes.
if (!args.group && !args.only) {
  const parked = CASES.filter(c => c.parkedSkip).length;
  if (CASES.length!==425 || parked!==48 || CASES.length-parked!==377) {
    console.error('CASE COUNT PIN BROKEN: defined=' + CASES.length +
      ' parked=' + parked + ' live=' + (CASES.length-parked) +
      ' (expected 425/48/377) — update the pin consciously, never silently');
    process.exit(2);
  }
}
if (args.group) cases = cases.filter(c => c.group === String(args.group));
if (args.only) {
  const want = String(args.only).split(',').map(s => s.trim().toUpperCase());
  cases = CASES.filter(c => want.includes(c.id));
}

const rows = [];
// 1.3.36 time budget (CI 1.3.35 lesson): a fixed 20s sleep inside
// _bootHealth made every case ~21.4s; the job burned 56m and was
// cancelled with no named failure. Fail fast, named, instead: on a full
// run, once 12 live cases have run, an average above 5s/case (healthy
// is ~1.5s) aborts the lane immediately.
let liveMs = 0, liveN = 0;
for (const c of cases) {
  const t0 = Date.now();
  let rec = { id: c.id, group: c.group, title: c.title, status: 'ERROR', checks: [], evidence: null, ms: 0, error: '' };
  try {
    if (c.parkedSkip) { rec.status='PARKED'; rec.parked_reason=c.parkedReason; rows.push(rec);
      console.log(`PARKED ${rec.id.padEnd(3)} ${rec.title}`); console.log('        PARKED: '+rec.parked_reason); continue; }
    const sc = c.scenario || {};
    const r = await ctx.scenario(c.id, { html, ...sc, backend: { ...BACKEND, ...(sc.backend || {}) } }, async sctx => {
      const extra = await c.run(sctx) || {};
      return { extra, checks: sctx.checks };
    });
    rec.checks = r.checks;
    rec.evidence = r.extra;
    const failed = r.checks.filter(x => !x.ok);
    // A parked case is a known defect the tree still carries. It is printed as PARKED with its reason, counted
    // separately, and named in the summary - visible, never silent, and never a pass.
    if (failed.length && c.parked) {
      rec.status = 'PARKED';
      rec.parked_reason = c.parkedReason || 'known defect, reason not recorded on the case';
    } else {
      rec.status = failed.length === 0 ? 'PASS' : 'FAIL';
    }
    if (failed.length) rec.error = failed.map(f => f.name + ' [' + f.detail + ']').join(' ; ');
  } catch (e) {
    rec.error = String(e && e.stack || e);
  }
  rec.ms = Date.now() - t0;
  rec.index_sha256=index_sha256;
  rec.ran_at=new Date().toISOString();
  rows.push(rec);
  const mark = rec.status === 'PASS' ? 'PASS' : rec.status;
  console.log(`${mark.padEnd(6)} ${rec.id.padEnd(3)} ${rec.title}  (${rec.ms}ms)`);
  if (rec.status === 'PARKED') console.log('        PARKED: ' + String(rec.parked_reason));
  if (rec.status !== 'PASS') console.log('        ' + rec.error.replace(/\n/g, '\n        ').slice(0, 1200));
  fs.writeFileSync(path.join(OUT, 'evidence', rec.id + '.json'), JSON.stringify(rec, null, 2));
  if (rec.status !== 'PARKED') { liveMs += rec.ms; liveN++; }
  if (!args.group && !args.only && liveN >= 12 && liveMs / liveN > 5000) {
    console.error('CASE TIME BUDGET BROKEN: first ' + liveN + ' live cases averaged ' +
      Math.round(liveMs / liveN) + 'ms (healthy ~1500ms, budget 5000ms) — a fixed ' +
      'sleep has probably crept into a boot promise the harness awaits ' +
      '(_bootDeferred/_bootHealth). Aborting now instead of burning the job timeout.');
    process.exit(2);
  }
}

// ── CSV ────────────────────────────────────────────────────────────────
// A check detail can quote a deliberately invalid JSON fixture that contains a NUL byte. Written
// raw it makes a strict CSV parser reject the whole file, so it is escaped to the two characters
// \0 - visible, reversible, and no longer a control character in the file.
const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/\u0000/g, '\\0') + '"';
const csv = ['case_id,group,title,status,checks_passed,checks_failed,failure,ms']
  .concat(rows.map(r => [r.id, r.group, esc(r.title), r.status,
    r.checks.filter(c => c.ok).length, r.checks.filter(c => !c.ok).length,
    esc(r.error.replace(/\s+/g, ' ').slice(0, 600)), r.ms].join(',')));
fs.writeFileSync(path.join(OUT, 'cases.csv'), csv.join('\n') + '\n');

// ── checks detail CSV (one row per assertion) ───────────────────────────
const det = ['case_id,check,result,detail'];
for (const r of rows) for (const ch of r.checks) det.push([r.id, esc(ch.name), ch.ok ? 'PASS' : 'FAIL', esc(String(ch.detail==null?'':ch.detail).replace(/[\r\n]+/g,' '))].join(','));
fs.writeFileSync(path.join(OUT, 'checks.csv'), det.join('\n') + '\n');

// ── summary ────────────────────────────────────────────────────────────
const pass = rows.filter(r => r.status === 'PASS').length;
const fail = rows.filter(r => r.status === 'FAIL').length;
const err = rows.filter(r => r.status === 'ERROR').length;
const parked = rows.filter(r => r.status === 'PARKED').length;
const totalChecks = rows.reduce((s, r) => s + r.checks.length, 0);
const failedChecks = rows.reduce((s, r) => s + r.checks.filter(c => !c.ok).length, 0);
const summary = { index_sha256, started_at, ran_at: new Date().toISOString(), app_dir: APP_DIR, cases: rows.length, pass, fail, error: err, parked, checks: totalChecks, failed_checks: failedChecks };
fs.mkdirSync(path.dirname(SUMMARY_OUT), { recursive: true });
fs.writeFileSync(SUMMARY_OUT + '.part', JSON.stringify(summary, null, 2));
fs.renameSync(SUMMARY_OUT + '.part', SUMMARY_OUT);
console.log('\n' + JSON.stringify(summary));
process.exitCode = fail + err === 0 ? 0 : 1;
// 1.3.1: exit explicitly. On Windows CI every case finished and the summary
// was written, yet the step held the job until the 90-minute timeout —
// lingering app timers/servers from jsdom windows keep the event loop alive.
process.exit(process.exitCode);
