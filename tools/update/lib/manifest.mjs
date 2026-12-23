// tools/update/lib/manifest.mjs — شكل مانيفست التحديث والنص القانوني الموقّع.
//
// النص القانوني هنا مطابق حرفيًا لدالة updateSignedText في index.html. أي فرق حرف واحد
// (سطر جديد زائد، حالة أحرف، صيغة الرقم) يجعل كل توقيع يفشل على جهاز المستخدم،
// فالتطابق مُثبَت في tests/updater/manifest-tool.test.mjs بمقارنة الدالتين نصًا بنص.
import crypto from 'node:crypto';
import fs from 'node:fs';

// SPKI DER prefix لمفتاح Ed25519 عام: 12 بايت ثم 32 بايت المفتاح الخام.
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export const CANONICAL_PREFIX = 'rikaz-update-v1';

// النص الموقّع: "rikaz-update-v1\n" + version + "\n" + sha256(صغير) + "\n" + size + "\n" + url
// لا سطر جديد بعد الرابط — التوقيع ينتهي عند آخر حرف من url.
export function canonicalText(m) {
  const base = CANONICAL_PREFIX + '\n'
    + String(m && m.version || '') + '\n'
    + String(m && m.sha256 || '').toLowerCase() + '\n'
    + String(Number(m && m.size) || 0) + '\n'
    + String(m && m.url || '');
  return (m && m.issuedAt) ? base + '\n' + String(m.issuedAt) : base;
}

export function sha256File(filePath) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1 << 20);
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

// فحص شكل المانيفست الموقّع — نفس قواعد التشغيل، مع تشديدين مقصودين:
// size عدد صحيح (التشغيل يقبل أي رقم موجب)، والامتداد .msi/.exe مطلوب صراحة
// (التشغيل لا يرفض غيره، لكنه يشتق امتداد الملف المؤقت من الرابط فيسمّي أي شيء .exe).
export function validateManifestShape(m) {
  const problems = [];
  if (!m || typeof m !== 'object') return ['المانيفست ليس كائنًا'];
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(String(m.version || ''))) problems.push('version ليس ثلاثة أجزاء رقمية');
  if (!/^[0-9a-f]{64}$/.test(String(m.sha256 || ''))) problems.push('sha256 ليس 64 حرفًا hex صغيرًا');
  if (!Number.isInteger(m.size) || m.size <= 0) problems.push('size ليس عددًا صحيحًا موجبًا');
  let u = null;
  try { u = new URL(String(m.url || '')); } catch (e) { u = null; }
  if (!u || u.protocol !== 'https:') {
    problems.push('url ليس https');
  } else {
    const p = u.pathname.toLowerCase();
    if (!p.endsWith('.msi') && !p.endsWith('.exe')) problems.push('امتداد الملف في الرابط ليس .msi/.exe');
  }
  if (m.issuedAt !== undefined && !Number.isFinite(Date.parse(String(m.issuedAt)))) problems.push('issuedAt ليس تاريخًا صالحًا');
  const sig = String(m.signature || '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(sig)) problems.push('signature ليس base64 قياسيًا');
  else if (Buffer.from(sig, 'base64').length !== 64) problems.push('signature لا يفك إلى 64 بايت');
  return problems;
}

// يبني المانيفست بلا توقيع. الرابط يُشتق من عنوان الـfeed + اسم الملف،
// فيبقى الملف والمانيفست في نفس المجلد مهما كان المضيف.
export function assembleManifest(opts) {
  const installerPath = String(opts && opts.installerPath || '');
  const version = String(opts && opts.version || '');
  const feedUrl = String(opts && opts.feedUrl || '');
  if (!installerPath) throw new Error('لا مسار للمثبّت');
  if (!fs.existsSync(installerPath)) throw new Error('المثبّت غير موجود: ' + installerPath);
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) throw new Error('رقم النسخة لازم ثلاثة أجزاء رقمية Major.Minor.Build: ' + JSON.stringify(version));

  let feed;
  try { feed = new URL(feedUrl); } catch (e) { throw new Error('عنوان الـfeed ليس رابطًا صالحًا: ' + feedUrl); }
  if (feed.protocol !== 'https:') throw new Error('عنوان الـfeed لازم https — التطبيق يمنع غيره عبر CSP');

  const size = fs.statSync(installerPath).size;
  if (!(size > 0)) throw new Error('المثبّت فاضي (0 بايت)');
  const sha256 = sha256File(installerPath);

  let url;
  if (opts && opts.artifactUrl) {
    try { url = new URL(String(opts.artifactUrl)).href; } catch (e) { throw new Error('--artifact-url ليس رابطًا صالحًا'); }
  } else {
    const name = String(installerPath).split(/[\\/]/).pop();
    if (/[#?%\\]/.test(name)) throw new Error('اسم الملف فيه محرف يفسد الرابط: ' + name);
    url = new URL(name, feedUrl).href;
  }
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('رابط الملف لازم https: ' + url);
  const pathname = u.pathname.toLowerCase();
  if (!pathname.endsWith('.msi') && !pathname.endsWith('.exe')) {
    throw new Error('رابط الملف لازم ينتهي .msi أو .exe — التطبيق يشتق امتداد الملف المؤقت من الرابط: ' + url);
  }

  return { version, sha256, size, url, issuedAt: new Date().toISOString() };
}

export function loadPrivateKey(opts) {
  // B7/N-32: signing is LOCAL ONLY. The private key is read from a file on the
  // owner's device (--key-file) and from nowhere else — never an environment
  // variable, never GitHub Secrets.
  const o = opts || {};
  if (!o.keyFile) throw new Error('لا مفتاح خاص: التوقيع محلي فقط — مرّر --key-file لمسار المفتاح على جهازك');
  if (!fs.existsSync(o.keyFile)) throw new Error('ملف المفتاح غير موجود: ' + o.keyFile);
  const pem = fs.readFileSync(o.keyFile, 'utf8').replace(/\r\n/g,'\n');
  let key;
  try { key = crypto.createPrivateKey(pem); } catch (e) { throw new Error('المفتاح الخاص غير مقروء (الملف ' + o.keyFile + '): ' + String(e && e.message || e)); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('المفتاح الخاص ليس Ed25519 (وجد: ' + key.asymmetricKeyType + ')');
  return { key, from: 'الملف ' + o.keyFile };
}

export function publicKeyRawB64(privateKey) {
  const der = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  if (der.length !== 44) throw new Error('طول المفتاح العام غير متوقّع: ' + der.length);
  return der.subarray(12).toString('base64');
}

export function signManifest(manifest, privateKey) {
  const sig = crypto.sign(null, Buffer.from(canonicalText(manifest), 'utf8'), privateKey);
  if (sig.length !== 64) throw new Error('توقيع Ed25519 بطول غير متوقّع: ' + sig.length);
  return sig.toString('base64');
}

export function verifyManifest(manifest, publicKeyB64) {
  const raw = Buffer.from(String(publicKeyB64 || ''), 'base64');
  if (raw.length !== 32) return false;
  const pub = crypto.createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
  return crypto.verify(null, Buffer.from(canonicalText(manifest), 'utf8'), pub, Buffer.from(String(manifest.signature || ''), 'base64'));
}
