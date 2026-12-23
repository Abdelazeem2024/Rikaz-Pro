#!/usr/bin/env node
// tests/real-bytes/download-cap.mjs — R-078's size cap, measured on real bytes over a real connection.
//
// Why it cannot live in the jsdom harness: there the response body is never consumed, so the page's loop
// writes nothing and the cap is never reached. A case there reports the same zero bytes with the cap and
// without it, which means the mutation that removes the cap survives. This runs the built page in Chromium
// against a TLS server on the port its policy allows, streams far more than the manifest declares, and counts
// what the server actually had to write.
//
//   node tests/real-bytes/download-cap.mjs --key <signing.pem> [--dist dist]
//   node tests/real-bytes/download-cap.mjs --key <signing.pem> --mutate=cap     # remove the cap, expect red
//   node tests/real-bytes/download-cap.mjs --selftest                            # both directions, reference cap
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

// The reference cap, used by --selftest and as the anchor the mutation removes. It is inserted into a
// scratch copy of the artifact, never into the tree: it stands in for the save-path lane's fix so the case
// and its mutation can both be shown to work before that fix lands.
const CAP_ANCHOR = "      await invoke('update_write_chunk',{path:tmp,seq:seq++,data:RikazLicShim.Buf.from(chunk).toString('base64')});";
const CAP_LINE =
  "      if(total&&UPD.bytes+chunk.length>total){ return await fail('الملف المنزَّل أكبر من الحجم المعلن — أُوقف التنزيل',(UPD.bytes+chunk.length)+' > '+total); }\n";

// The guard in the streaming loop of updateDownload. The mutation disables the condition rather than
// deleting lines: the return sits on the next line, so removing the `if` alone would leave a dangling
// return and a file that does not parse, which would fail the case for the wrong reason. (As landed at
// index.html 15c35335; still present here. If the guard is reworded, re-anchor MERGED_GUARD, do not
// delete the case.)
const MERGED_GUARD = '      if(total && (UPD.bytes+chunk.length)>total){';
const MERGED_GUARD_OFF = '      if(false){';
// A stand-in for the merged guard, used by --simulate-merged to check this anchor before the merged tree is
// in hand. It is inserted into a scratch copy only.
const MERGED_GUARD_LINE =
  "      if(total && (UPD.bytes+chunk.length)>total){\n        return await fail('الملف المنزَّل أكبر من الحجم المعلن — أُوقف التنزيل','تجاوز الحجم المعلن '+total);\n      }\n";

function die(msg) {
  console.error(msg);
  process.exit(2);
}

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

  if (mode === 'reference' || mode === 'reference-mutated') {
    const hits = app.split(CAP_ANCHOR).length - 1;
    if (hits !== 1) die('the download loop anchor appears ' + hits + ' times in dist/app.js, expected once');
    app = app.replace(CAP_ANCHOR, CAP_LINE + CAP_ANCHOR);
  }
  if (mode === 'merged' || mode === 'merged-mutated') {
    const hits = app.split(CAP_ANCHOR).length - 1;
    if (hits !== 1) die('the download loop anchor appears ' + hits + ' times in dist/app.js, expected once');
    app = app.replace(CAP_ANCHOR, MERGED_GUARD_LINE + CAP_ANCHOR);
  }
  if (mode === 'merged-mutated') {
    const before = app;
    app = app.replace(MERGED_GUARD, MERGED_GUARD_OFF);
    if (app === before) die('the mutation removed nothing from the merged-guard artifact');
  }
  if (mode === 'reference-mutated') {
    const before = app;
    app = app.replace(CAP_LINE, '');
    if (app === before) die('the mutation removed nothing from the reference artifact');
  }
  if (mode === 'mutated') {
    // The mutation: the artifact's own cap stops firing. It never inserts a cap of its own, or the run would
    // measure the harness instead of the tree. Anchored on the merged guard first, then on the reference form;
    // if neither is there it says so instead of passing quietly.
    const before = app;
    if (app.includes(MERGED_GUARD)) app = app.replace(MERGED_GUARD, MERGED_GUARD_OFF);
    else if (app.includes(CAP_LINE)) app = app.replace(CAP_LINE, '');
    if (app === before) die('the mutation removed nothing: no cap guard found in this artifact, so it cannot be aimed');
  }
  fs.writeFileSync(appPath, app, 'utf8');
  return copy;
}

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
  ], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) die('make-manifest failed: ' + String(r.stderr || r.stdout).slice(0, 400));
  return { manifest: fs.readFileSync(path.join(out, 'manifest.json')), installer: fs.readFileSync(installer) };
}


// The Tauri bridge, replaced the same way the jsdom harness replaces it: an in-memory kv store plus the
// update commands. The bytes are real (they come off the socket); only the OS surfaces are stubbed.
const STUB = `
window.__TAURI__ = { core: { invoke: async (cmd, a) => {
  a = a || {};
  const k = (s, i) => s + '|' + i;
  const mem = window.__mem || (window.__mem = new Map());
  const files = window.__files || (window.__files = new Map());
  switch (cmd) {
    case 'kv_get_all': return [...mem.entries()].filter(([x]) => x.startsWith(a.store + '|')).map(([, v]) => v);
    case 'kv_get': return mem.has(k(a.store, a.id)) ? mem.get(k(a.store, a.id)) : null;
    case 'kv_put': mem.set(k(a.store, a.id), a.data); return null;
    case 'kv_delete': mem.delete(k(a.store, a.id)); return null;
    case 'kv_count': return [...mem.keys()].filter((x) => x.startsWith(a.store + '|')).length;
    case 'kv_clear': [...mem.keys()].filter((x) => x.startsWith(a.store + '|')).forEach((x) => mem.delete(x)); return null;
    case 'kv_atomic': (a.ops || []).forEach((o) => { if (o.op === 'put') mem.set(k(o.store, o.id), o.data); else if (o.op === 'delete') mem.delete(k(o.store, o.id)); }); return null;
    case 'kv_list_stores': return [];
    case 'kv_raw_rows': return [];
    case 'backup_default_dir': return 'C:\\\\Users\\\\probe\\\\Documents\\\\Rikaz Pro Backups';
    case 'backup_list': return [];
    case 'backup_write': return { path: 'x', bytes: 0, sha256: '' };
    case 'backup_read': return { content: '{}', bytes: 2, sha256: '' };
    case 'save_file_dialog': return null;
    case 'startup_status': return { ready: true };
    case 'hw_fingerprint': return '';
    case 'assistant_pack_status': return { installed: false };
    case 'clipboard_write_text': return null;
    case 'update_temp_file': return 'C:\\\\updates\\\\' + String(a.filename || 'rikaz-update.msi');
    case 'update_write_chunk': { const cur = files.get(a.path) || 0; files.set(a.path, cur + (a.data ? String(a.data).length : 0)); window.__written = (window.__written || 0) + 1; return files.get(a.path); }
    case 'update_abort': files.delete(a.path); return null;
    case 'update_cleanup': return 0;
    case 'update_verify_sha256': return '';
    case 'update_apply': return null;
    default: return null;
  }
} } };
`;

const PROBE = `
(async function () {
  const out = { errors: [] };
  window.addEventListener('error', (e) => out.errors.push(String(e.message).slice(0, 140)));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  try { out.check = (await updateCheck('probe')).status; } catch (e) { out.check = 'threw:' + e.message; }
  if (out.check !== 'available') { out.fatal = 'the page did not accept the manifest: ' + out.check; }
  else {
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
  const failed = items.find((n) => n && n.key === 'update-failed');
  out.noticeTitle = failed ? String(failed.title || '') : null;
  out.noticeDetail = failed ? String(failed.detail || '') : null;

  const pre = document.createElement('pre');
  pre.id = 'cap-out';
  pre.textContent = JSON.stringify(out);
  document.body.appendChild(pre);
})();
`;

async function run(mode) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-cap-' + mode + '-'));
  const dist = prepareDist(mode, workDir);
  const keyPath = String(args.key || '');
  if (!keyPath || !fs.existsSync(keyPath)) die('--key <signing.pem> is required (the build injected its public half)');
  const { manifest, installer } = signManifest(workDir, keyPath);
  const { key, cert } = makeCert(workDir);

  let served = 0;
  let offered = 0;

  const server = https.createServer({ key, cert }, (req, res) => {
    const url = String(req.url || '/');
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
        setTimeout(tick, 5);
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

  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-cap-profile-'));
  const chrome = spawn(String(args.chrome || process.env.CHROME || 'google-chrome'), [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--ignore-certificate-errors', '--user-data-dir=' + profile,
    '--virtual-time-budget=25000', '--dump-dom',
    'https://127.0.0.1:' + PORT + '/index.html',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  chrome.stdout.on('data', (d) => { stdout += d; });
  chrome.stderr.on('data', (d) => { stderr += d; });
  const timer = setTimeout(() => { try { chrome.kill('SIGKILL'); } catch (e) {} }, 90000);
  await new Promise((resolve) => chrome.on('close', resolve));
  clearTimeout(timer);
  server.close();

  const m = String(stdout).match(/<pre id="cap-out">([\s\S]*?)<\/pre>/);
  if (!m) {
    console.error('the page never reported. Chrome stderr:');
    console.error(String(stderr).slice(0, 1500));
    return { ok: false, mode, fatal: 'no report' };
  }
  const r = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  const result = { mode, served, offered, declared: DECLARED, ...r };
  // The page's own counter is the ground truth: the socket buffer can swallow megabytes after the client has
  // already stopped reading, so what the server pushed says nothing about what the download consumed.
  result.stoppedEarly = typeof r.bytesInPage === 'number' && r.bytesInPage <= CAP_CEILING;
  result.named = /(حجم|أكبر|يتجاوز|أكثر)/.test(String(r.noticeTitle || '') + ' ' + String(r.noticeDetail || ''));
  return result;
}

function report(r, expect) {
  console.log(JSON.stringify(r, null, 2));
  const problems = [];
  // A run that never reported, or that the page refused before the download, is a harness failure. It must
  // never be read as "the defect was reproduced": that is the shape of a case that passes for no reason.
  const harnessOk = !r.fatal && r.check === 'available' && typeof r.bytesInPage === 'number';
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

if (args['simulate-merged']) {
  console.log('— the merged guard as described, inserted into a scratch copy: the case must pass');
  const a = await run('merged');
  const aCode = report(a, 'pass');
  console.log('');
  console.log('— the same artifact with that guard disabled: the case must go red');
  const b = await run('merged-mutated');
  const bCode = report(b, 'red');
  if (aCode !== 0) { console.error('SIMULATION FAILED: the case did not pass with the merged guard'); process.exit(1); }
  if (bCode !== 0) { console.error('SIMULATION FAILED: the case did not go red with the merged guard disabled'); process.exit(1); }
  console.log('');
  console.log('SIMULATION OK: the merged anchor is found, the case passes with it, and the mutation kills it');
  process.exit(0);
}

if (args.selftest) {
  console.log('— reference cap: the case must pass');
  const a = await run('reference');
  const aCode = report(a, 'pass');
  console.log('');
  console.log('— same artifact with the cap removed: the case must go red');
  const b = await run('reference-mutated');
  const bCode = report(b, 'red');
  if (aCode !== 0) { console.error('SELFTEST FAILED: the case did not pass with the reference cap in place'); process.exit(1); }
  if (bCode !== 0) { console.error('SELFTEST FAILED: the case did not go red with the cap removed'); process.exit(1); }
  console.log('');
  console.log('SELFTEST OK: the case passes with the cap and fails without it');
  process.exit(0);
}

const mode = String(args.mutate || '') === 'cap' ? 'mutated' : 'plain';
const r = await run(mode);
process.exit(report(r, mode === 'mutated' ? 'red' : 'pass'));
