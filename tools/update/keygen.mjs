#!/usr/bin/env node
// tools/update/keygen.mjs — يولّد زوج مفاتيح Ed25519 لتوقيع التحديثات، مرة واحدة فقط.
//
//   node tools/update/keygen.mjs --out C:\keys\rikaz-update-signing-key.pem
//
// يكتب المفتاح الخاص إلى المسار المطلوب (بصلاحيات 600 على الأنظمة التي تدعمها)
// ويطبع المفتاح العام فقط — القيمة التي تُوضع في متغيّر المستودع RIKAZ_UPDATE_PUBLIC_KEY.
// لا يطبع المفتاح الخاص أبدًا، ولا يرفع شيئًا إلى أي مكان.
//
// تحذير مقصود: لو ضاع المفتاح الخاص أو تسرّب، الحل ليس توليد زوج جديد للنسخ
// المثبَّتة — كل نسخة عند المستخدم تحمل المفتاح العام القديم، فترفض توقيعات
// المفتاح الجديد. تغيير المفتاح يحتاج إصدارًا يُثبَّت يدويًا.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function die(msg) { console.error('❌ ' + msg); process.exit(1); }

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
  console.log('node tools/update/keygen.mjs [--out PATH] [--force] [--label update|announce]');
  process.exit(0);
}

// 1.1.99 validate label BEFORE writing any private key
const label = String(args.label && args.label !== true ? args.label : '').toLowerCase();
if (label && label !== 'update' && label !== 'announce') die('--label لازم update أو announce');
if (label === 'announce') console.error('⚠️ updates-only: ريكاز تحديثات فقط بلا إعلانات (قرار المالك 2027-01-02) — مفتاح إعلانات لن يُستخدم في أي إصدار، وبناء الإصدار يرفض RIKAZ_ANNOUNCE_*');
const outPath = path.resolve(String(args.out && args.out !== true ? args.out : 'rikaz-update-signing-key.pem'));
if (fs.existsSync(outPath) && !args.force) {
  die('الملف موجود بالفعل: ' + outPath + '\n   لو أردت استبداله صراحةً أضف --force، وتذكّر أن المفتاح القديم يصبح غير صالح للنسخ المثبَّتة.');
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
const der = publicKey.export({ format: 'der', type: 'spki' });
if (der.length !== 44) die('طول المفتاح العام غير متوقّع: ' + der.length);
const publicKeyB64 = der.subarray(12).toString('base64');

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, pem, { encoding: 'utf8', mode: 0o600 });
try { fs.chmodSync(outPath, 0o600); } catch (e) { /* ويندوز لا يدعم chmod بنفس المعنى */ }

// R-006: name the exact GitHub Variable for THIS key. The tool used to print
// RIKAZ_UPDATE_PUBLIC_KEY even for the announce key, inviting a swapped pair.
const varName = label === 'announce' ? 'RIKAZ_ANNOUNCE_PUBLIC_KEY'
  : label === 'update' ? 'RIKAZ_UPDATE_PUBLIC_KEY' : null;
console.log(varName
  ? 'المفتاح العام (base64، 32 بايت) — هذه القيمة فقط توضع في ' + varName + ' وفي deploy-target.json:'
  : 'المفتاح العام (base64، 32 بايت) — ضعه في متغير GitHub المناسب لهذا المفتاح (RIKAZ_UPDATE_PUBLIC_KEY للتحديثات أو RIKAZ_ANNOUNCE_PUBLIC_KEY للإعلانات) وفي deploy-target.json:');
console.log(publicKeyB64);
console.log('');
console.log('المفتاح الخاص كُتب في: ' + outPath);
console.log('خزّنه على جهازك فقط في مكانين آمنين. التوقيع محلي: المفتاح الخاص لا يوضع في GitHub Secrets ولا يغادر جهازك أبدًا.');
console.log('لا ترفعه إلى أي مستودع، ولا ترسله في محادثة، ولا تولّد زوجًا بديلًا بعد أن تُشحن نسخة للمستخدمين.');
