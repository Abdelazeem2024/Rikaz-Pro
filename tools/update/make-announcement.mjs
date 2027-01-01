#!/usr/bin/env node
// tools/update/make-announcement.mjs — يبني ملف الإعلانات الموقّع محليًا.
// Owner 2027-01-02: Rikaz is UPDATES ONLY. With the real deploy-target.json
// (no announceHosts/announcePublicKey) this tool refuses by name and writes
// nothing — the shipped app would never fetch announcements.json. It only
// runs against a target that fully registers an announcement channel.
//   node tools/update/make-announcement.mjs --key-file C:\keys\rikaz-announce-key.pem \
//     --id new-product-1 --title "منتج جديد" --body "النص الكامل" \
//     --image-url https://HOST/ann-new-product-1.png --out announcements.json
// يضيف الإعلان إلى الملف القائم (إن وجد) ويحتفظ بآخر إعلانين فقط، ثم يوقّع.
// التوقيع محلي على جهاز المالك فقط؛ المفتاح الخاص لا يدخل GitHub أبدًا.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPrivateKey, publicKeyRawB64 } from './lib/manifest.mjs';

function die(msg) { console.error('❌ ' + msg); process.exit(1); }
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!m) die('وسيط غير معروف: ' + argv[i]);
    if (m[2] !== undefined) { out[m[1]] = m[2]; continue; }
    const next = argv[i + 1];
    if (next !== undefined && String(next).slice(0, 2) !== '--') { out[m[1]] = next; i += 1; }
    else out[m[1]] = true;
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
for (const r of ['key-file', 'id', 'title', 'body', 'out']) {
  if (!args[r] || args[r] === true) die('الوسيط --' + r + ' مطلوب');
}
const item = {
  id: String(args.id),
  title: String(args.title),
  body: String(args.body),
  imageUrl: args['image-url'] && args['image-url'] !== true ? String(args['image-url']) : '',
  publishedAt: new Date().toISOString(),
};
// NEW184-B6: same limits the app enforces (annParseFeed) — over-limit here
// would make the app reject the whole signed feed.
function annItemProblems(it) {
  const p = [];
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(it.id || ''))) p.push('id');
  if (!String(it.title || '').trim() || String(it.title).length > 200) p.push('title>200');
  if (String(it.body || '').length > 5000) p.push('body>5000');
  if (String(it.imageUrl || '').length > 2048) p.push('imageUrl>2048');
  if (it.publishedAt && (!Number.isFinite(Date.parse(it.publishedAt))
      || Date.parse(it.publishedAt) > Date.now() + 2 * 86400000)) p.push('publishedAt');
  if (it.imageUrl) { try { if (new URL(it.imageUrl).protocol !== 'https:') p.push('imageUrl-https'); }
    catch (e) { p.push('imageUrl'); } }
  return p;
}
if (item.title.length > 200) die('عنوان الإعلان أطول من 200 حرف — البرنامج سيرفض الملف كله');
if (item.body.length > 5000) die('نص الإعلان أطول من 5000 حرف — البرنامج سيرفض الملف كله');
if (item.imageUrl.length > 2048) die('رابط صورة الإعلان أطول من 2048 حرف');
{ const p = annItemProblems(item); if (p.length) die('إعلان غير صالح: ' + p.join('، ')); }
if (item.imageUrl) {
  let u; try { u = new URL(item.imageUrl); } catch (e) { die('--image-url ليس رابطًا صالحًا'); }
  if (u.protocol !== 'https:') die('--image-url لازم https');
}
let items = [];
if (fs.existsSync(String(args.out))) {
  try {
    const old = JSON.parse(fs.readFileSync(String(args.out), 'utf8').replace(/\r\n/g,'\n'));
    if (Array.isArray(old.items)) items = old.items.filter((x) => x && x.id !== item.id);
  } catch (e) { die('الملف القائم غير مقروء — لم يُكتب شيء: ' + e.message); }
  for (const x of items) { const p = annItemProblems(x);
    if (p.length) die('الملف القائم يحمل إعلانًا غير صالح (' + String(x.id) + ': ' + p.join('، ')
      + ') — صحّحه أو احذفه قبل التوقيع، لم يُكتب شيء'); }
}
items = [item, ...items].slice(0, 2);   // آخر إعلانين فقط
// R-006: mirror make-manifest — derived public key must equal the registered
// announcePublicKey, and the image must sit on a registered announce host.
// The app only allows image hosts equal to the announce/feed URL hosts, so
// the image belongs on the announcements host itself.
{
  let registered = '', hosts = [], annHosts = [];
  try {
    const _dtPath = (args['deploy-target'] && args['deploy-target'] !== true)
      ? String(args['deploy-target'])
      : path.join(path.dirname(fileURLToPath(import.meta.url)), 'deploy-target.json');
    const t = JSON.parse(fs.readFileSync(_dtPath, 'utf8').replace(/\r\n/g,'\n'));
    registered = String(t.announcePublicKey || '');
    // note47: same rule as the program (annAllowedHosts): image host must
    // be the announce/feed host. Registered hosts + any announce/feed URL
    // hosts in the target all count; nothing registered = no image allowed.
    annHosts = (t.announceHosts || []).map((h) => String(h).toLowerCase()).filter(Boolean);
    hosts = [...(t.announceHosts || []), ...(t.feedHosts || [])]
      .map((h) => String(h).toLowerCase()).filter(Boolean);
    for (const u of [t.announceUrl, t.feedUrl]) {
      try { const h = new URL(String(u || '')).hostname.toLowerCase();
        if (h && !hosts.includes(h)) hosts.push(h); } catch (e) {}
    }
  } catch (e) {}
  if (!registered || !annHosts.length) {
    die('updates-only: لا قناة إعلانات مسجّلة في deploy-target.json (announceHosts + announcePublicKey) — ريكاز تحديثات فقط بقرار المالك 2027-01-02، والبرنامج لن يجلب announcements.json. لم يُكتب أي ملف');
  }
  const { key: _k } = loadPrivateKey({ keyFile: String(args['key-file']) });
  if (registered && registered !== publicKeyRawB64(_k)) {
    die('المفتاح العام المشتق من مفتاح الإعلانات لا يطابق المسجّل في deploy-target.json — لم يُكتب أي ملف');
  }
  for (const it of items) {
    if (!it.imageUrl) continue;
    const host = new URL(it.imageUrl).hostname.toLowerCase();
    if (!hosts.length) die('إعلان «' + it.id + '» له صورة على «' + host + '» ولا مضيف إعلانات مسجّل في deploy-target.json — سجّل announceHosts أولًا، البرنامج سيرفض صورة على مضيف غير مضيف الإعلانات. لم يُكتب أي ملف');
    if (!hosts.includes(host)) die('مضيف صورة الإعلان «' + host + '» ليس من مضيفي الإعلانات المسجّلين — الصورة على مضيف announcements.json نفسه. لم يُكتب أي ملف');
  }
}
const canonical = 'rikaz-announce-v1\n' + items.map((it) => [
  String(it.id || ''), String(it.title || ''), String(it.body || ''),
  String(it.imageUrl || ''), String(it.publishedAt || '')].join('|')).join('\n');
const { key } = loadPrivateKey({ keyFile: String(args['key-file']) });
const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), key).toString('base64');
fs.mkdirSync(path.dirname(path.resolve(String(args.out))), { recursive: true });
fs.writeFileSync(String(args.out), JSON.stringify({ version: 1, items, signature }, null, 2) + '\n', 'utf8');
console.log('✅ ملف إعلانات موقّع: ' + args.out + ' (' + items.length + ' إعلان)');
console.log('   المفتاح العام المستخدم: ' + publicKeyRawB64(key));
console.log('   ارفع الملف وصورة الإعلان إلى مستودع الإعلانات، واحذف الأقدم من آخر إعلانين بعد التأكد.');
