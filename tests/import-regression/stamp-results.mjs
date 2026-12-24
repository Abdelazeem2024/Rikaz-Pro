// stamp-results.mjs — the always() CI stamp step, safe when an earlier step
// already failed before the money-tree cases ever ran.
//
// Why this exists: the stamp step runs with if: always() so a red case run
// still gets its evidence rebuilt and stamped. But when an EARLIER step fails
// first (cargo check, CSP lane, npm ci, ...), results/evidence/ was never
// created, and calling rebuild-results.mjs directly added a second, misleading
// failure ("no evidence directory") on top of the real one — on both Linux
// and Windows. That noise hid the root cause in the 1.2.5 CI run.
//
// Contract:
//   - No evidence directory, or an empty one: nothing ran, nothing to stamp.
//     Print a named warning and exit 0. The job is already red from the step
//     that actually failed; this step must not invent a second failure, and
//     exiting 0 here can never turn a red job green.
//   - Evidence present: rebuild summary/cases/checks from it and verify the
//     stamped index hash matches this tree and no case failed/errored.
//     Any disagreement exits non-zero, exactly as the old inline step did.
//
//   node --no-warnings stamp-results.mjs [--out=results] [--app=<tree root>]
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const OUT = path.resolve(HERE, args.out || 'results');
const APP = args.app ? path.resolve(args.app) : path.resolve(HERE, '..', '..');
const evidenceDir = path.join(OUT, 'evidence');

const evidenceFiles = fs.existsSync(evidenceDir)
  ? fs.readdirSync(evidenceDir).filter(f => f.endsWith('.json'))
  : [];
if (!evidenceFiles.length) {
  console.log('::warning::stamp skipped: no evidence at ' + evidenceDir +
    ' — the money-tree cases never ran (an earlier step failed first). ' +
    'Nothing to stamp; the earlier failure is the one to fix.');
  process.exit(0);
}

const rebuild = spawnSync(process.execPath,
  ['--no-warnings', path.join(HERE, 'rebuild-results.mjs'),
   '--out=' + OUT, '--app=' + APP],
  { stdio: 'inherit' });
if (rebuild.status !== 0) process.exit(rebuild.status ?? 1);

const summary = JSON.parse(
  fs.readFileSync(path.join(OUT, 'summary.json'), 'utf8').replace(/\r\n/g, '\n'));
const hash = crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(APP, 'index.html'))).digest('hex');
console.log('tree rosetta_desktop_176#' + hash.slice(0, 8));
console.log('cases ' + summary.cases + ', pass ' + summary.pass +
  ', fail ' + summary.fail + ', error ' + summary.error +
  ', checks ' + summary.checks + ' (' + summary.failed_checks + ' failed)');
if (hash !== summary.index_sha256) {
  console.error('the stamped hash is not the tree this run read');
  process.exit(1);
}
if (summary.fail || summary.error) process.exit(1);
