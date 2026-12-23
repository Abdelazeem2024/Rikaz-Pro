#!/usr/bin/env node
// tools/update/make-revocation.mjs — يبني قائمة إلغاء التراخيص الموقّعة محليًا (R-086).
//
//   إلغاء كود بعينه (تسرّب/استبدال):
//     node tools/update/make-revocation.mjs --key-file C:\keys\rikaz-update-signing-key.pem ^
//       --code "AGRI2...." --out revocations.json
//   إلغاء جهاز حتى إعادة إصدار (نقل لجهاز جديد):
//     node tools/update/make-revocation.mjs --key-file C:\keys\rikaz-update-signing-key.pem ^
//       --machine <32 HEX> --max-reissue 0 --out revocations.json
//   يجمع مع القائمة القائمة في --out إن وجدت (لا يحذف إلغاءً سابقًا بصمت)،
//   وissuedAt جديد الآن دائمًا حتى لا تُرفض القائمة كرجوع لقائمة أقدم.
//   التوقيع بمفتاح التحديثات محليًا على جهاز المالك فقط؛ المفتاح الخاص لا
//   يدخل GitHub أبدًا. ارفع revocations.json بجانب manifest.json على نفس
//   المضيف في commit واحد. جهاز بلا إنترنت لا تصله القائمة ولا يُلغى عن بُعد.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPrivateKey, publicKeyRawB64 } from './lib/manifest.mjs';
import { codeSha256, revocationEntryLine, signRevocation, validateRevocationShape } from './lib/revocation.mjs';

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
if (args.help) {
  console.log('node tools/update/make-revocation.mjs --key-file PATH --out revocations.json (--code CODE | --machine HEX32 --max-reissue N)');
  process.exit(0);
}
for (const r of ['key-file', 'out']) {
  if (!args[r] || args[r] === true) die('الوسيط --' + r + ' مطلوب');
}
const newEntries = [];
if (args.code && args.code !== true) newEntries.push({ codeSha256: codeSha256(String(args.code)) });
if (args.machine && args.machine !== true) {
  const machineId = String(args.machine).trim().toUpperCase();
  if (!/^[0-9A-F]{32}$/.test(machineId)) die('--machine لازم بصمة جهاز 32 HEX');
  const maxReissueCount = Number(args['max-reissue']);
  if (!Number.isInteger(maxReissueCount) || maxReissueCount < 0 || maxReissueCount > 9999)
    die('--max-reissue لازم عدد بين 0 و9999 (آخر إعادة إصدار ملغاة)');
  newEntries.push({ machineId, maxReissueCount });
}
if (!newEntries.length) die('حدّد --code أو --machine مع --max-reissue');

let entries = [];
if (fs.existsSync(String(args.out))) {
  try {
    const old = JSON.parse(fs.readFileSync(String(args.out), 'utf8').replace(/\r\n/g,'\n'));
    if (Array.isArray(old.entries)) entries = old.entries;
  } catch (e) { die('الملف القائم غير مقروء — لم يُكتب شيء: ' + e.message); }
}
const seen = new Set(entries.map(revocationEntryLine));
for (const e of newEntries) if (!seen.has(revocationEntryLine(e))) entries.push(e);

const { key } = loadPrivateKey({ keyFile: String(args['key-file']) });
// R-006/R-086: derived public key must equal the registered update key.
{
  let registered = '';
  try {
    const _dtPath = (args['deploy-target'] && args['deploy-target'] !== true)
      ? String(args['deploy-target'])
      : path.join(path.dirname(fileURLToPath(import.meta.url)), 'deploy-target.json');
    const t = JSON.parse(fs.readFileSync(_dtPath, 'utf8').replace(/\r\n/g,'\n'));
    registered = String(t.publicKey || '');
  } catch (e) {}
  if (registered && registered !== publicKeyRawB64(key)) {
    die('المفتاح العام المشتق لا يطابق مفتاح التحديثات المسجّل في deploy-target.json — لم يُكتب أي ملف');
  }
  if (!registered) console.error('⚠️ deploy-target.json فارغ: لم تُفحص مطابقة مفتاح التحديثات المسجّل — املأه قبل أول إصدار حقيقي');
}
const issuedAt = new Date().toISOString();
const obj = { version: 1, issuedAt, entries, signature: signRevocation(issuedAt, entries, key) };
const problems = validateRevocationShape(obj);
if (problems.length) die('القائمة المولَّدة لا تطابق الشكل:\n   - ' + problems.join('\n   - '));
fs.mkdirSync(path.dirname(path.resolve(String(args.out))), { recursive: true });
fs.writeFileSync(String(args.out), JSON.stringify(obj, null, 2) + '\n', 'utf8');
console.log('✅ قائمة إلغاء موقّعة: ' + args.out + ' (' + entries.length + ' مدخل، issuedAt ' + issuedAt + ')');
console.log('   ارفعها بجانب manifest.json على نفس المضيف. القفل فوري عند أول فحص متصل؛ جهاز بلا إنترنت لا يُلغى عن بُعد.');
