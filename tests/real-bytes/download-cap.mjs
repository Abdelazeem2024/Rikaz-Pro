#!/usr/bin/env node
// tests/real-bytes/download-cap.mjs — R-078's size cap, measured on real bytes over a real connection.
//
// Why it cannot live in the jsdom harness: there the response body is never consumed, so the page's loop
// writes nothing and the cap is never reached. A case there reports the same zero bytes with the cap and
// without it, which means the mutation that removes the cap survives. This runs the built page in Chromium
// against a TLS server on the port its policy allows, streams far more than the manifest declares, and counts
// what the server actually had to write.
//
//   node tests/real-bytes/download-cap.mjs --key <signing.pem> [--dist dist] [--chrome <path>]
//   node tests/real-bytes/download-cap.mjs --key <signing.pem> --mutate=cap     # remove the cap, expect red
//
// Chrome is resolved by tests/chrome-bin.mjs (--chrome > CHROME_BIN > CHROME >
// known paths > PATH); a missing browser is a named failure in seconds, not a
// spawn ENOENT after the server is already up. The old --selftest and
// --simulate-merged modes are deleted: they measured a reference cap this
// harness injected itself, and the tree's own cap has long since landed —
// the plain run and --mutate=cap are the two directions that mean anything.
//
// What it asserts:
//   * the download stops near the declared size: the server writes far less than it offered
//   * the page says so: a failure notice that names the size
// On a tree without the cap the first assertion fails, which is the defect, not a harness problem.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { NEXT_VERSION } from '../app-version.mjs';
import { BRIDGE_STUB } from '../browser-bridge-stub.mjs';
import { resolveChrome } from '../chrome-bin.mjs';

const args = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!m) continue;
    if (m[2] !== undefined) { args[m[1]] = m[2]; continue; }
    const next = argv[i + 1];
    if (next !== undefined && String(next).slice(0, 2) !== '--') { args[m[1]] = next; i += 1; }
    else args[m[1]] = true;
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PORT = 8123; // the port the build injects into the page, and the only one its connect-src allows
const DECLARED = 1024 * 1024; // bigger than one chunk, so a working cap engages mid-stream rather than on the first read
const OFFERED = 5 * 1024 * 1024;
const CHUNK = 64 * 1024;
// A stop is "at the declared size" if the page took no more than one chunk past it. The chunk that discovers
// the oversize is allowed; anything more means the loop kept going.
const CAP_CEILING = DECLARED + CHUNK;
const CHUNK_INTERVAL_MS = 5; // server pacing: 64KiB / 5ms ≈ 12.5MiB/s offered
const REPORT_TIMEOUT_MS = 60000; // real-time wait for the page's POST /__report

// The guard in the streaming loop of updateDownload. The mutation disables the condition rather than
// deleting lines: the return sits on the next line, so removing the `if` alone would leave a dangling
// return and a file that does not parse, which would fail the case for the wrong reason. (As landed at
// index.html 15c35335; still present here. If the guard is reworded, re-anchor MERGED_GUARD, do not
// delete the case.)
const MERGED_GUARD = '      if(total && (UPD.bytes+chunk.length)>total){';
const MERGED_GUARD_OFF = '      if(false){';

function die(msg) {
  console.error(msg);
  process.exit(2);
}

if (args.selftest || args['simulate-merged']) {
  die('the --selftest / --simulate-merged modes were deleted: they measured a harness-injected reference cap. ' +
      'Run the plain case and --mutate=cap against the tree\'s own cap instead.');
}
let CHROME;
try { CHROME = resolveChrome(args.chrome); } catch (e) { die(e.message); }

function makeCert(dir) {
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  const r = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', cert, '-subj', '/CN=127.0.0.1',
  ], { encoding: 'utf8' });
  if (r.status !== 0) die('openssl could not make a test certificate: ' + String(r.stderr || r.error || '').slice(0, 200));
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

function prepareDist(mode, workDir) {
  const base = path.resolve(String(args.dist || path.join(ROOT, 'dist')));
  if (!fs.existsSync(path.join(base, 'index.html'))) die('no dist at ' + base + ' — run copy-dist.js first');
  if (mode === 'plain') return base;

  const copy = path.join(workDir, 'dist-' + mode);
  fs.cpSync(base, copy, { recursive: true });
  const appPath = path.join(copy, 'app.js');
  let app = fs.readFileSync(appPath, 'utf8').replace(/\r\n/g,'\n');

  if (mode === 'mutated') {
    // The mutation: the artifact's own cap stops firing. It never inserts a cap of its own, or the run would
    // measure the harness instead of the tree. If the guard is not there it says so instead of passing quietly.
    const before = app;
    if (app.includes(MERGED_GUARD)) app = app.replace(MERGED_GUARD, MERGED_GUARD_OFF);
    if (app === before) die('the mutation removed nothing: no cap guard found in this artifact, so it cannot be aimed');
  }
  fs.writeFileSync(appPath, app, 'utf8');
  return copy;
}

function emptyDeployTarget(workDir) { const f = path.join(workDir, 'deploy-target-empty.json'); fs.writeFileSync(f, JSON.stringify({ feedHosts: [], publicKey: '', announceHosts: [], announcePublicKey: '' })); return f; }
function signManifest(workDir, keyPath) {
  const installer = path.join(workDir, 'pkg.msi');
  fs.writeFileSync(installer, Buffer.alloc(DECLARED, 7));
  const out = path.join(workDir, 'feed');
  const r = spawnSync(process.execPath, [
    path.join(ROOT, 'tools', 'update', 'make-manifest.mjs'),
    '--installer', installer,
    '--version', NEXT_VERSION, // always newer than APP_VERSION, derived — never hardcode
    '--feed-url', 'https://127.0.0.1:' + PORT + '/manifest.json',
    '--out-dir', out,
    '--key-file', keyPath,
    '--deploy-target', emptyDeployTarget(workDir),
  ], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) die('make-manifest failed: ' + String(r.stderr || r.stdout).slice(0, 400));
  return { manifest: fs.readFileSync(path.join(out, 'manifest.json')), installer: fs.readFileSync(installer) };
}


// The Tauri bridge, replaced the same way the jsdom harness replaces it: an in-memory kv store plus the
// update commands. The bytes are real (they come off the socket); only the OS surfaces are stubbed.
const STUB = BRIDGE_STUB;

const PROBE = `
(async function () {
  const out = { errors: [] };
  window.addEventListener('error', (e) => out.errors.push(String(e.message).slice(0, 140)));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const stage = (n) => { try { fetch('/__stage', { method: 'POST', body: n, keepalive: true }).catch(() => {}); } catch (e) {} };
  stage('probe-started');
  try { if (typeof C !== 'undefined' && C.settings) C.settings.autoUpdate = false; } catch (e) {}

  // Pre-update backup (R-079) is encrypted with the program password and
  // rightly refuses when none is set (owner 2026-12-24) — a fresh profile
  // has none, so updateAgree returned 'backup-failed' and the download
  // never started (CI 1.3.8: served 0, no size notice). Seed one the same
  // way Settings does, so the real backup runs and the cap is measured.
  try { await settingsPatch({ adminPassHash: pwHash('1234'), adminPass: undefined }); } catch (e) { out.errors.push('seed-pw:' + e.message); }

  stage('update-check');
  try { out.check = (await updateCheck('probe')).status; } catch (e) { out.check = 'threw:' + e.message; }
  if (out.check !== 'available') { out.fatal = 'the page did not accept the manifest: ' + out.check; }
  else {
    stage('update-agree');
    try { out.agree = (await updateAgree()).status; } catch (e) { out.agree = 'threw:' + e.message; }
  }
  await wait(200);
  out.bytesInPage = typeof UPD !== 'undefined' ? UPD.bytes : null;
  out.declared = typeof UPD !== 'undefined' && UPD.total ? UPD.total : null;
  out.state = typeof UPD !== 'undefined' ? UPD.state : null;

  // What the shop would read: the failure notice the download pushed. NOTIFY_LIST is a top-level binding in
  // the app script, so a later classic script in the same realm can read it by name.
  let items = [];
  try { items = typeof NOTIFY_LIST !== 'undefined' ? NOTIFY_LIST : []; } catch (e) { items = []; }
  const bkFailed = items.find((n) => n && n.key === 'backup-failed');
  out.backupNotice = bkFailed ? String(bkFailed.detail || bkFailed.title || '') : null;
  const failed = items.find((n) => n && n.key === 'update-failed');
  out.noticeTitle = failed ? String(failed.title || '') : null;
  out.noticeDetail = failed ? String(failed.detail || '') : null;

  const pre = document.createElement('pre');
  pre.id = 'cap-out';
  pre.textContent = JSON.stringify(out);
  document.body.appendChild(pre);
  // Real-time report: virtual-time + dump-dom raced the real network stream and
  // dumped the DOM before this probe finished (CI: "the page never reported").
  try { await fetch('/__report', { method: 'POST', body: JSON.stringify(out), keepalive: true }); } catch (e) {}
})();
`;

async function runOnce(mode) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-cap-' + mode + '-'));
  const dist = prepareDist(mode, workDir);
  const keyPath = String(args.key || '');
  if (!keyPath || !fs.existsSync(keyPath)) die('--key <signing.pem> is required (the build injected its public half)');
  const { manifest, installer } = signManifest(workDir, keyPath);
  const { key, cert } = makeCert(workDir);

  let served = 0;
  let offered = 0;
  let lastStage = 'no-stage';
  let reportResolve;
  const reportPromise = new Promise((r) => { reportResolve = r; });

  const server = https.createServer({ key, cert }, (req, res) => {
    const url = String(req.url || '/');
    if (url === '/__stage' || url === '/__report') {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        res.end('ok');
        if (url === '/__stage') lastStage = body.slice(0, 60);
        else { try { reportResolve(JSON.parse(body)); } catch (e) { reportResolve(null); } }
      });
      return;
    }
    res.setHeader('Content-Security-Policy', cspFor(dist));
    if (url === '/manifest.json') {
      res.setHeader('Content-Type', 'application/json');
      res.end(manifest);
      return;
    }
    if (url === '/pkg.msi') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(OFFERED) });
      // The stream is paced and stops the moment the client goes away. Without the pacing, the kernel's socket
      // buffer swallows megabytes before the abort lands and the server's count would say nothing about what
      // the page actually read.
      const tick = () => {
        if (res.destroyed || res.writableEnded) { offered = OFFERED; return; }
        if (offered >= OFFERED) { try { res.end(); } catch (e) {} return; }
        const n = Math.min(CHUNK, OFFERED - offered);
        offered += n;
        served += n;
        try { res.write(Buffer.alloc(n, 7)); } catch (e) { return; }
        setTimeout(tick, CHUNK_INTERVAL_MS);
      };
      req.on('close', () => { offered = OFFERED; });
      res.on('close', () => { offered = OFFERED; });
      tick();
      return;
    }
    if (url === '/installer.bin') { res.end(installer); return; }
    // everything else: the built page
    serveStatic(dist, url, res, req);
  });

  function serveStatic(dir, url, res, req) {
    const rel = decodeURIComponent(url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    if (rel === '__probe.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(PROBE); return; }
    if (rel === '__stub.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(STUB); return; }
    const file = path.join(dir, rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.statusCode = 404; res.end('nf'); return; }
    const ext = path.extname(file);
    const mime = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'text/javascript; charset=utf-8' : ext === '.woff2' ? 'font/woff2' : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    if (rel === 'index.html') {
      let html = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
      html = html.replace('<script src="license-module.js">', '<script src="__stub.js"></script>\n<script src="license-module.js">');
      html = html.replace('</body>', '<script src="__probe.js"></script>\n</body>');
      res.end(html);
      return;
    }
    fs.createReadStream(file).pipe(res);
  }

  function cspFor(dir) {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8').replace(/\r\n/g,'\n')).app.security.csp;
  }

  await new Promise((resolve, reject) => {
    server.once('error', (e) => {
      if (e && e.code === 'EADDRINUSE') {
        reject(new Error('EADDRINUSE: port ' + PORT + ' on 127.0.0.1 is already in use — a leftover ' +
          'download-cap/CSP run (or another local server) is holding the one port the page policy allows. ' +
          'Stop that process and re-run; this run measured nothing.'));
      } else reject(e);
    });
    server.listen(PORT, '127.0.0.1', resolve);
  });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-cap-profile-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--no-proxy-server', // loopback only: a proxy env must never reroute 127.0.0.1
    '--ignore-certificate-errors', '--user-data-dir=' + profile,
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    'https://127.0.0.1:' + PORT + '/index.html',
  ], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } });
  let stdout = '';
  let stderr = '';
  chrome.stdout.on('data', (d) => { stdout += d; });
  chrome.stderr.on('data', (d) => { stderr += d; });
  const r = await Promise.race([
    reportPromise,
    new Promise((resolve) => setTimeout(() => resolve(null), REPORT_TIMEOUT_MS)),
    new Promise((resolve) => chrome.on('close', () => resolve(null))),
  ]);
  try { chrome.kill('SIGKILL'); } catch (e) {}
  try { server.closeAllConnections(); } catch (e) {}
  await new Promise((r) => server.close(() => r()));
  if (!r) {
    console.error('the page never reported (last stage: ' + lastStage + ', server wrote ' + served + '). Chrome stderr:');
    console.error(String(stderr).slice(0, 1500));
    return { ok: false, mode, fatal: 'no report (last stage: ' + lastStage + ')' };
  }
  const result = { mode, served, offered, declared: DECLARED, ...r };
  // The page's own counter is the ground truth: the socket buffer can swallow megabytes after the client has
  // already stopped reading, so what the server pushed says nothing about what the download consumed.
  result.stoppedEarly = typeof r.bytesInPage === 'number' && r.bytesInPage <= CAP_CEILING;
  result.named = /(حجم|أكبر|يتجاوز|أكثر)/.test(String(r.noticeTitle || '') + ' ' + String(r.noticeDetail || ''));
  return result;
}

async function run(mode) {
  let r = await runOnce(mode);
  if (r && r.fatal && String(r.fatal).startsWith('no report')) {
    console.error('harness no-report; retrying once with a fresh profile');
    r = await runOnce(mode);
  }
  return r;
}

function report(r, expect) {
  console.log(JSON.stringify(r, null, 2));
  const problems = [];
  // A run that never reported, or that the page refused before the download, is a harness failure. It must
  // never be read as "the defect was reproduced": that is the shape of a case that passes for no reason.
  const harnessOk = !r.fatal && r.check === 'available' && typeof r.bytesInPage === 'number' && r.agree !== 'backup-failed';
  if (r.agree === 'backup-failed') problems.push('pre-update backup refused, download never started: ' + (r.backupNotice || 'no backup notice'));
  if (!harnessOk) {
    problems.push('the run did not measure a download: ' + JSON.stringify({ fatal: r.fatal || null, check: r.check || null, bytesInPage: r.bytesInPage === undefined ? null : r.bytesInPage }));
  }
  if (r.fatal) problems.push(r.fatal);
  if (r.check !== 'available') problems.push('the page did not accept the manifest: ' + r.check);
  if (!r.stoppedEarly) problems.push('the download did not stop at the declared size: the page read ' + r.bytesInPage + ' bytes for a manifest that declared ' + DECLARED + ' (server wrote ' + r.served + ')');
  if (!r.named) problems.push('no failure notice named the size: ' + JSON.stringify(r.noticeTitle || '') + ' / ' + JSON.stringify(r.noticeDetail || ''));
  if (r.errors && r.errors.length) problems.push('page errors: ' + r.errors.join(' | '));

  if (expect === 'pass') {
    if (problems.length) { problems.forEach((p) => console.error('FAIL ' + p)); return 1; }
    console.log('PASS the download stopped at the declared size and said so (page read ' + r.bytesInPage + ', server wrote ' + r.served + ')');
    return 0;
  }
  // expect red: the defect must show up as the byte assertion on a run that actually measured a download,
  // not as a harness accident
  const redForTheRightReason = harnessOk && problems.some((p) => p.includes('did not stop at the declared size'));
  if (!redForTheRightReason) {
    console.error('FAIL expected the cap to be missing, but the run did not fail on the size');
    problems.forEach((p) => console.error('  ' + p));
    return 1;
  }
  console.log('RED as expected: the download read past the declared size (page read ' + r.bytesInPage + ', server wrote ' + r.served + ')');
  return 0;
}

const mode = String(args.mutate || '') === 'cap' ? 'mutated' : 'plain';
let r;
try { r = await run(mode); } catch (e) { die('FAIL ' + String(e && e.message || e)); }
process.exit(report(r, mode === 'mutated' ? 'red' : 'pass'));
