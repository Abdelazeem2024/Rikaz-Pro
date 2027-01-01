#!/usr/bin/env node
// tools/update/make-manifest.mjs — يبني مانيفست التحديث ويوقّعه بمفتاح Ed25519.
//
//   node tools/update/make-manifest.mjs \
//     --installer update-out/RikazPro-1.1.71-x64.msi \
//     --version 1.1.75 \
//     --feed-url https://example.com/rikaz/manifest.json \
//     --out-dir update-out --key-file C:\keys\rikaz-update-signing-key.pem
// التوقيع محلي على جهاز المالك فقط؛ المفتاح الخاص لا يدخل GitHub أبدًا.
//
// يكتب manifest.json (خمسة حقول: version, sha256, size, url, signature) و
// manifest.json.sig (نفس التوقيع base64، ملف منفصل للأرشيف).
// لا يطبع المفتاح الخاص، ولا يتصل بالشبكة، ولا ينشر شيئًا.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assembleManifest,
  canonicalText,
  loadPrivateKey,
  publicKeyRawB64,
  signManifest,
  validateManifestShape,
  verifyManifest,
} from './lib/manifest.mjs';

function die(msg, hint) {
  console.error('❌ ' + msg + (hint ? '\n   ← ' + hint : ''));
  process.exit(1);
}

// يقبل الصيغتين: --name=value و --name value
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(a);
    if (!m) die('وسيط غير معروف: ' + a);
    if (m[2] !== undefined) { out[m[1]] = m[2]; continue; }
    const next = argv[i + 1];
    if (next !== undefined && String(next).slice(0, 2) !== '--') { out[m[1]] = next; i += 1; }
    else out[m[1]] = true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  console.log('node tools/update/make-manifest.mjs --installer PATH --version X.Y.Z --feed-url https://... [--out-dir DIR] [--key-file PATH] [--artifact-url URL]');
  process.exit(0);
}

for (const required of ['installer', 'version', 'feed-url']) {
  if (!args[required] || args[required] === true) die('الوسيط --' + required + ' مطلوب');
}

const installerPath = String(args.installer);
const version = String(args.version);
const feedUrl = String(args['feed-url']);
const outDir = String(args['out-dir'] || path.dirname(path.resolve(installerPath)));

let manifest;
try {
  manifest = assembleManifest({
    installerPath,
    version,
    feedUrl,
    artifactUrl: args['artifact-url'] && args['artifact-url'] !== true ? String(args['artifact-url']) : '',
  });
} catch (e) {
  die(String(e && e.message || e));
}

let keyInfo;
try {
  keyInfo = loadPrivateKey({ keyFile: args['key-file'] && args['key-file'] !== true ? String(args['key-file']) : '' });
} catch (e) {
  die(String(e && e.message || e));
}

// R-035: the derived public key must equal the registered one (deploy-target.json
// or --expect-public-key), and the feed host must be a registered host when recorded.
{
  let registered = String(args['expect-public-key'] && args['expect-public-key'] !== true ? args['expect-public-key'] : '');
  let hosts = [];
  try {
    const _dtPath = (args['deploy-target'] && args['deploy-target'] !== true)
      ? String(args['deploy-target'])
      : path.join(path.dirname(fileURLToPath(import.meta.url)), 'deploy-target.json');
    const t = JSON.parse(fs.readFileSync(_dtPath, 'utf8').replace(/\r\n/g,'\n'));
    // Owner 2027-01-02 updates-only: a target carrying announcement fields is
    // a named invalid state; signing against it would bless half-config.
    if ((Array.isArray(t.announceHosts) && t.announceHosts.length)
        || String(t.announcePublicKey || '').trim())
      die('updates-only: deploy-target.json يحمل حقول إعلانات (announceHosts/announcePublicKey) — احذفها، ريكاز تحديثات فقط. لم يُكتب أي ملف');
    if (!registered) registered = String(t.publicKey || '');
    hosts = (t.feedHosts || []).map(h => String(h).toLowerCase());
  } catch (e) {}
  const derived = publicKeyRawB64(keyInfo.key);
  if (registered && registered !== derived) {
    die('المفتاح العام المشتق من مفتاح التوقيع لا يطابق المسجّل — لم يُكتب أي ملف');
  }
  if (hosts.length) {
    const host = new URL(feedUrl).hostname.toLowerCase();
    if (!hosts.includes(host)) die('مضيف الـfeed «' + host + '» ليس من المضيفين المسجّلين — لم يُكتب أي ملف');
    // R-006: the installer URL itself must sit on a registered feed host. CSP
    // connect-src only allows feed hosts (updates-only), so an installer behind a
    // redirect to another host (e.g. release-asset CDN) is blocked at download
    // inside the app even though the manifest verifies.
    const artHost = new URL(manifest.url).hostname.toLowerCase();
    if (!hosts.includes(artHost)) {
      die('مضيف ملف المثبّت «' + artHost + '» ليس من مضيفي الـfeed المسجّلين — البرنامج سيحجبه بـCSP عند التنزيل. ارفع المثبّت على نفس مضيف manifest.json. لم يُكتب أي ملف');
    }
  } else {
    // Honest when the registered checks cannot run (deploy-target still empty).
    console.error('⚠️ deploy-target.json فارغ: لم تُفحص مطابقة المفتاح/المضيف المسجّلين — املأه قبل أول إصدار حقيقي');
  }
}
manifest.signature = signManifest(manifest, keyInfo.key);

// فحص ذاتي قبل الكتابة: الشكل، ثم التوقيع نفسه بمفتاحه العام.
const problems = validateManifestShape(manifest);
if (problems.length) die('المانيفست المولَّد لا يطابق الشكل المطلوب:\n   - ' + problems.join('\n   - '));
const pubB64 = publicKeyRawB64(keyInfo.key);
if (!verifyManifest(manifest, pubB64)) die('فحص ذاتي فشل: التوقيع لا يتحقق بمفتاحه العام — لم يُكتب أي ملف');

fs.mkdirSync(outDir, { recursive: true });
const manifestPath = path.join(outDir, 'manifest.json');
const sigPath = path.join(outDir, 'manifest.json.sig');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
fs.writeFileSync(sigPath, manifest.signature + '\n', 'utf8');

console.log('✅ مانيفست موقّع: ' + manifestPath);
console.log('   version : ' + manifest.version);
console.log('   size    : ' + manifest.size);
console.log('   sha256  : ' + manifest.sha256);
console.log('   url     : ' + manifest.url);
console.log('   signature (base64, 64 بايت) في المانيفست وفي ' + sigPath);
console.log('   المفتاح العام المستخدم: ' + pubB64);
console.log('   المفتاح الخاص: من ' + keyInfo.from + ' — لم يُطبع ولن يُطبع');
console.log('   النص الموقّع (canonical) أول سطر منه: ' + JSON.stringify(canonicalText(manifest).split('\n')[0]));
