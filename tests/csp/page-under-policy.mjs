#!/usr/bin/env node
// tests/csp/page-under-policy.mjs — the page, loaded in a real browser, under the policy the installer will
// ship.
//
// Why this exists and why it is not a case in the jsdom harness: jsdom does not implement CSP. A case that
// reads the policy text can prove the text changed; it cannot prove the page still runs under it. This runs
// the built dist in Chromium with the shipped policy as a real header, presses a button, and asks the page's
// own licence loader for its module.
//
//   node tests/csp/page-under-policy.mjs [--dist dist] [--chrome google-chrome] [--keep]
//
// Exit 0 only when all of these hold:
//   * the page boots and renders its shell
//   * pressing a real button changes the page (the handlers are alive under the policy)
//   * the page's own licLoadMod() returns a module with verifyLicenseCode and PRODUCT_ID (no eval needed)
//   * the licence chip does not say the licence is unavailable
//   * eval is still refused, which is the control: it proves this browser is applying the policy at all
//
// Stage 2 of R-074 landed: zero inline handlers (delegated listeners), script-src-attr 'none'.
// An event handler injected through innerHTML must now be REFUSED — asserted below.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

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
const DIST = path.resolve(String(args.dist || path.join(ROOT, 'dist')));
const CONF = path.join(ROOT, 'src-tauri', 'tauri.conf.json');
const CHROME = String(args.chrome || process.env.CHROME || 'google-chrome');

function fail(msg) {
  console.error('FAIL ' + msg);
  process.exitCode = 1;
}

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('no dist at ' + DIST + ' — run copy-dist.js first (npm run build)');
  process.exit(2);
}

// The shipped policy, or the control preset. A case that cannot be made to fail is not a case, and the leg
// that would fail silently here is the press: a policy with no script-src-attr leaves every button dead
// while the licence still loads. That is exactly what the control runs.

let csp = JSON.parse(fs.readFileSync(CONF, 'utf8').replace(/\r\n/g,'\n')).app.security.csp;
if (!csp) {
  console.error('no app.security.csp in ' + CONF);
  process.exit(2);
}
const preset = String(args.preset || 'shipped');
if (preset === 'no-attr') csp = csp.split(';').map((d) => d.trim()).filter((d) => d && !d.startsWith('script-src-attr')).join('; ');
else if (preset === 'no-delegation') { /* control: app.js served with only _installDelegation() withheld below; boot and licence still run, press must do nothing */ }
else if (preset !== 'shipped') {
  console.error('unknown preset: ' + preset);
  process.exit(2);
}
const expect = String(args.expect || 'pass');

// The page needs the Tauri bridge, which a browser cannot provide. This stub is the same surface the jsdom
// harness replaces, nothing more: an in-memory kv store and the two backup commands the shell touches.
const STUB = `
window.__TAURI__ = { core: { invoke: async (cmd, a) => {
  a = a || {};
  const k = (s, i) => s + '|' + i;
  const mem = window.__mem || (window.__mem = new Map());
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
    case 'startup_status': return { ready: true, timings: [['heavyStartup', 0]] };
    case 'hw_fingerprint': return null;
    case 'assistant_pack_status': return { installed: false, partBytes: 0 };
    case 'clipboard_write_text': return null;
    default: return null;
  }
} } };
`;

// Runs after the app script. Everything it reports is read from the page itself, not from the source text.
const PROBE = `
(async function () {
  const out = { errors: [] };
  window.addEventListener('error', (e) => out.errors.push(String(e.message).slice(0, 120)));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // 1. eval, the control: if this browser is not applying the policy, every other result is worthless.
  try { new Function('return 1')(); out.evalRan = true; } catch (e) { out.evalRan = false; out.evalError = e.name; }

  // 2. the licence module, through the page's own loader
  try {
    const mod = typeof window.licLoadMod === 'function' ? window.licLoadMod() : null;
    out.licLoaded = !!(mod && typeof mod.verifyLicenseCode === 'function' && mod.PRODUCT_ID);
    out.licProduct = mod && mod.PRODUCT_ID ? String(mod.PRODUCT_ID) : null;
  } catch (e) { out.licLoaded = false; out.licError = String(e && e.message || e).slice(0, 120); }
  const chip = document.getElementById('licChip');
  out.licChip = chip ? String(chip.textContent || '').trim() : null;
  out.licChipUnavailable = !!(chip && /غير متاح|غير متوفر/.test(out.licChip || ''));

  // 3. a real button, pressed, with the page watched for any change it causes.
  // The shell boots behind a splash and a login gate, so the press waits for a button that is actually on
  // screen rather than pressing whatever happens to be in the document first.
  let target = null;
  for (let i = 0; i < 150 && !target; i++) {
    const splash=document.getElementById('splash'); const booted=!splash || splash.style.display==='none'; target = booted ? [...document.querySelectorAll('[data-act-click],[data-fn-click]')].find((e) => e.offsetParent !== null) : null;
    if (!target) await wait(100);
  }
  if (target) await wait(800); // let boot timers settle so the press is the only variable
  out.onclickTotal = document.querySelectorAll('[onclick]').length;
  out.delegatedTotal = document.querySelectorAll('[data-act-click],[data-fn-click]').length;
  out.onclickVisible = [...document.querySelectorAll('[data-act-click],[data-fn-click]')].filter((e) => e.offsetParent !== null).length;
  out.buttonsFound = target ? 1 : 0;
  out.splashVisible = (()=>{const e=document.getElementById('splash'); return !!(e && e.style.display !== 'none' && e.offsetParent !== null);})();
  out.loginVisible = (()=>{const e=document.getElementById('loginScreen'); return !!(e && e.style.display !== 'none' && e.offsetParent !== null);})();
  out.bodyText = String(document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 160);
  out.pressChangedPage = false; out.mutations = 0; out.htmlGrew = false;
  out.pressed = target ? (target.tagName + '#' + (target.id || '') + ' ' + (target.getAttribute('data-act-click')||target.getAttribute('data-fn-click')||'')).slice(0, 80) : null;
  if (target) {
    const before = document.body.innerHTML.length;
    const seen = [];
    const mo = new MutationObserver((muts) => { for (const m of muts) seen.push(m.type); });
    mo.observe(document.body, { subtree: true, attributes: true, childList: true, characterData: true });
    try { target.click(); } catch (e) { out.clickError = String(e).slice(0, 120); }
    await wait(400);
    mo.disconnect();
    out.mutations = seen.length;
    out.htmlGrew = document.body.innerHTML.length !== before;
    out.pressChangedPage = seen.length > 0 || document.body.innerHTML.length !== before;
  }

  // 4. the known hole, printed and not asserted: markup injected through innerHTML still carries a handler
  const d = document.createElement('div');
  d.innerHTML = '<img src="x" onerror="window.__injectedRan=1">';
  document.body.appendChild(d);
  await wait(300);
  out.injectedHandlerRan = !!window.__injectedRan;

  // 5. the shell rendered at all
  out.appShellVisible = !!document.querySelector('#app, .app, #sidebar, .sidebar, nav') || document.body.innerHTML.length > 5000;

  const pre = document.createElement('pre');
  pre.id = 'csp-out';
  pre.textContent = JSON.stringify(out);
  document.body.appendChild(pre);
})();
`;

// The licence leg, proved without a browser trick: the artifact must contain no code built from a string,
// and the policy must refuse eval (asserted in the browser below). Together those say the module can only
// have loaded the way Stage 1 intends. A re-introduced new Function fails here, not in production.
const appJs = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8').replace(/\r\n/g,'\n');
const licJs = fs.readFileSync(path.join(DIST, 'license-module.js'), 'utf8').replace(/\r\n/g,'\n');
const distHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const executableInline = [...distHtml.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].filter(
  (m) => !/type\s*=\s*["']text\/plain["']/.test(m[1])
);
if (/new Function\s*\(/.test(appJs)) fail('dist/app.js still builds code from a string (new Function)');
if (!/__RIKAZ_LIC_FACTORY/.test(licJs)) fail('dist/license-module.js does not define the licence factory');
if (executableInline.length) fail('dist/index.html still carries ' + executableInline.length + ' executable inline <script> block(s)');
if (!/new Function\s*\(/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g,'\n'))) {
  console.log('note: index.html no longer carries new Function, so the build transform is not what removes it');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(String(req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
  // The two injected scripts are served before the file check, or they would 404 and the parser would wait
  // on them for nothing.
  if (rel === '__stub.js' || rel === '__probe.js') {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.end(rel === '__stub.js' ? STUB : PROBE);
    return;
  }
  if (preset === 'no-delegation' && rel === 'app.js') {
    const src = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
    const marker = '\n_installDelegation();\n';
    const hits = src.split(marker).length - 1;
    if (hits !== 1) { res.statusCode = 500; res.end('control marker hits=' + hits); return; }
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.end(src.replace(marker, '\n/* control: delegation withheld; boot + licence unchanged */\n'));
    return;
  }
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  if (rel === 'index.html') {
    let html = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
    // The bridge stub goes before the first app script; the probe goes after it.
    html = html.replace('<script src="license-module.js">', '<script src="__stub.js"></script>\n<script src="license-module.js">');
    html = html.replace('</body>', '<script src="__probe.js"></script>\n</body>');
    res.end(html);
    return;
  }
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/index.html`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-csp-'));
// The server lives in this process, so the browser must be a child process that runs while the event loop
// is free: spawnSync would block the very loop that has to answer the page's requests.
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    '--user-data-dir=' + profile,
    '--virtual-time-budget=20000',
    '--dump-dom',
    url,
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);
let stdout = '';
let stderr = '';
chrome.stdout.on('data', (d) => { stdout += d; });
chrome.stderr.on('data', (d) => { stderr += d; });
const timer = setTimeout(() => { try { chrome.kill('SIGKILL'); } catch (e) {} }, 60000);
await new Promise((resolve) => chrome.on('close', resolve));
clearTimeout(timer);
server.close();

const dom = String(stdout || '');
const m = dom.match(/<pre id="csp-out">([\s\S]*?)<\/pre>/);
if (!m) {
  console.error('dom length: ' + dom.length + ' | has csp-out: ' + dom.includes('csp-out') + ' | has app.js: ' + dom.includes('app.js') + ' | has __probe.js: ' + dom.includes('__probe.js') + ' | has __stub.js: ' + dom.includes('__stub.js'));
  console.error('tail: ' + dom.slice(-600));
  console.error('the probe never reported. Browser stderr follows:');
  console.error(String(stderr || '').slice(0, 2000));
  process.exit(1);
}
const raw = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const r = JSON.parse(raw);

console.log(JSON.stringify(r, null, 2));
console.log('');
console.log('policy: ' + csp);
console.log('');

if (expect === 'pass') {
  if (r.evalRan !== false) fail('eval is allowed in this browser, so the policy is not being applied and nothing below it means anything');
  if (!r.appShellVisible) fail('the page did not render its shell under this policy');
  if (!r.buttonsFound) fail('no delegated button was on screen, so the press proves nothing');
  if (r.onclickTotal) fail('inline onclick attributes are back: ' + r.onclickTotal);
  if (r.injectedHandlerRan) fail('an injected inline handler ran — script-src-attr is not refusing');
  if (!r.pressChangedPage) fail('pressing a button changed nothing: the handlers are dead under this policy');
  if (!r.licLoaded) fail('the licence module did not load: ' + (r.licError || 'licLoadMod returned nothing'));
  if (r.licChipUnavailable) fail('the licence chip says the licence is unavailable: ' + r.licChip);
  if (r.errors.length) fail('the page raised errors while loading: ' + r.errors.join(' | '));
} else if (expect === 'press-blocked') {
  if (r.evalRan !== false) fail('eval is allowed in this browser, so the policy is not being applied');
  if (!r.buttonsFound) fail('no delegated button was on screen, so the blocked press proves nothing');
  if (r.pressChangedPage !== false) fail('expected the button press to do nothing with delegation withheld, but the page changed');
  if (r.licLoaded !== true) fail('expected the licence module to load with delegation withheld, so the press is the only variable');
  if (!process.exitCode) console.log('CONTROL KILLED: boot and licence loaded, a visible button was pressed, and nothing changed — the case can catch a dead page');
} else {
  console.error('unknown expectation: ' + expect);
  process.exit(2);
}

if (expect === 'pass' && !process.exitCode) {
  console.log('PASS the page boots, a button press changes it, and the licence module loads — under the policy in ' + CONF);
}
if (expect === 'pass' && !r.injectedHandlerRan && !process.exitCode) {
  console.log('PASS an injected inline handler was refused (script-src-attr none, delegated listeners).');
}
process.exit(process.exitCode || 0);
