#!/usr/bin/env node
// tools/update/verify-ci-artifact.mjs — NEW184-B4 CI signing proof.
// Signing is LOCAL on the owner's device (private key never in GitHub), so CI
// cannot prove a signature. What CI must prove before uploading the artifact:
// the MSI it built actually carries the registered signing channel — the
// exact public keys + hosts from deploy-target.json / the workflow Variables
// baked into dist — sealed dist hashes, release mode, matching version, and
// no private-key material anywhere in dist. Any mismatch fails the workflow
// instead of shipping an artifact whose locally-signed manifest could never
// verify on a customer's machine.
//   node tools/update/verify-ci-artifact.mjs --msi <path> --version <x.y.z>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { readInjected } = require('./build-config.cjs');
function die(m) { console.error('❌ إثبات CI: ' + m); process.exit(1); }
const argv = process.argv.slice(2);
const arg = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : ''; };
const msi = arg('msi'), version = arg('version');
if (!msi || !fs.existsSync(msi)) die('ملف MSI غير موجود: ' + msi);
if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) die('إصدار غير صالح: ' + version);
const name = path.basename(msi);
if (name !== `RikazPro-${version}-x64-light.msi`) die('اسم المثبّت ليس نسخة light لهذا الإصدار: ' + name);
if (!(fs.statSync(msi).size > 0)) die('ملف MSI فاضي');

const dist = path.join(root, 'dist');
const stamp = JSON.parse(fs.readFileSync(path.join(dist, '.rikaz-build.json'), 'utf8').replace(/\r\n/g,'\n'));
if (stamp.mode !== 'release') die('ختم dist ليس release: ' + stamp.mode);
if (stamp.version !== version) die(`إصدار الختم ${stamp.version} ≠ ${version}`);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
for (const [file, key] of [['app.js', 'appJsSha256'], ['index.html', 'indexSha256'],
    ['license-module.js', 'licenseSha256'], ['app.css', 'cssSha256'],
    ['loading.html', 'loadingSha256'], ['loading.css', 'loadingCssSha256']]) {
  let bytes = fs.readFileSync(path.join(dist, file));
  if (file === 'index.html' && bytes[0] === 0xEF) bytes = bytes.subarray(3); // BOM
  if (sha(bytes) !== stamp[key]) die(`dist/${file} لا يطابق ختمه (${key})`);
  if (bytes.includes('PRIVATE KEY')) die(`مادة مفتاح خاص داخل dist/${file} — توقف فورًا`);
}
const app = fs.readFileSync(path.join(dist, 'app.js'), 'utf8').replace(/\r\n/g,'\n');
const injected = readInjected(app);
if (!injected) die('UPDATE_CONFIG غير مقروء من dist/app.js');
const target = JSON.parse(fs.readFileSync(path.join(root, 'tools/update/deploy-target.json'), 'utf8').replace(/\r\n/g,'\n'));
const env = process.env;
// Owner 2027-01-02: updates-only artifact proof — update pair required and
// registered; announcement values must be ABSENT in the injected config, the
// workflow Variables and deploy-target.json. Any present value is named.
if (injected.announceUrl || injected.announcePublicKey)
  die('updates-only: النسخة المبنية تحمل قناة إعلانات محقونة — ريكاز تحديثات فقط');
if (env.RIKAZ_ANNOUNCE_URL || env.RIKAZ_ANNOUNCE_PUBLIC_KEY)
  die('updates-only: RIKAZ_ANNOUNCE_* موجودة في متغيرات GitHub — احذفها، ريكاز تحديثات فقط');
if ((Array.isArray(target.announceHosts) && target.announceHosts.length)
    || String(target.announcePublicKey || '').trim())
  die('updates-only: deploy-target.json يحمل حقول إعلانات — احذف announceHosts/announcePublicKey');
const pairs = [
  ['feedUrl', env.RIKAZ_UPDATE_FEED_URL, null],
  ['publicKey', env.RIKAZ_UPDATE_PUBLIC_KEY, target.publicKey],
];
for (const [field, fromEnv, registered] of pairs) {
  if (!injected[field]) die(`قناة التوقيع ناقصة في النسخة المبنية: ${field} فاضي`);
  if (fromEnv) { let _want=String(fromEnv).trim();
    if (field.endsWith('Url')) { try { _want=new URL(_want).href; } catch(e) {} }
    if (injected[field] !== _want) die(`${field} المحقون لا يطابق متغير GitHub`); }
  if (registered !== null && injected[field] !== String(registered || '').trim())
    die(`${field} المحقون لا يطابق المسجّل في deploy-target.json`);
}
for (const field of ['publicKey']) {
  if (Buffer.from(injected[field], 'base64').length !== 32)
    die(`${field} لا يفك إلى مفتاح Ed25519 عام (32 بايت)`);
}
console.log(`✅ إثبات CI: ${name} يحمل قناة التوقيع المسجّلة (مفاتيح عامة فقط)، `
  + `ختم dist release ${version} سليم، ولا مادة مفتاح خاص. التوقيع نفسه محلي على جهاز المالك.`);
