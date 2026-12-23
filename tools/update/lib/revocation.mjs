// tools/update/lib/revocation.mjs — شكل قائمة إلغاء التراخيص الموقّعة (R-086).
//
// القائمة تُوقَّع بمفتاح التحديثات (سياسة لا محتوى) وتُرفع بجانب manifest.json
// باسم revocations.json على نفس المضيف. البرنامج يجلبها مع فحص الإعلانات
// ويرسلها خامًا إلى Rust (revocation_apply) الذي يتحقق من التوقيع بنفسه
// ويفرض issuedAt متزايدًا (منع الرجوع لقائمة أقدم) ثم يخزّنها ويقفل.
//
// النص القانوني الموقّع — مطابق حرفيًا في index.html وsrc-tauri/src/main.rs:
//   rikaz-revoke-v1\n<issuedAt>\n<سطور مرتبة>
// سطر كل مدخل: codeSha256:<64 hex صغير>  أو  machine:<32 HEX كبير>:<maxReissueCount>
//   • codeSha256 يلغي كودًا واحدًا بعينه (إعادة الإصدار بكود جديد تعمل).
//   • machine+maxReissueCount يلغي جهازًا حتى إعادة إصدار معينة (النقل:
//     كود جديد للجهاز الجديد بـ reissueCount أعلى من الحد يعمل).
// حدّ صريح: جهاز PERM بلا إنترنت لا تصله القائمة أبدًا ولا يمكن إلغاؤه عن
// بُعد — الإلغاء يعمل عند أول فحص متصل. القفل فوري عند وصول القائمة
// (توصية مسجلة؛ فترة سماح قرار مالك لاحق إن أراد).
import crypto from 'node:crypto';

export const REVOCATION_PREFIX = 'rikaz-revoke-v1';

export function revocationEntryLine(entry) {
  if (!entry || typeof entry !== 'object') return '';
  if (entry.codeSha256) return 'codeSha256:' + String(entry.codeSha256).toLowerCase();
  if (entry.machineId) return 'machine:' + String(entry.machineId).toUpperCase() + ':' + String(Number(entry.maxReissueCount) || 0);
  return '';
}

export function revocationCanonical(issuedAt, entries) {
  const lines = (entries || []).map(revocationEntryLine).filter(Boolean).sort();
  return REVOCATION_PREFIX + '\n' + String(issuedAt || '') + '\n' + lines.join('\n');
}

export function validateRevocationShape(obj) {
  const problems = [];
  if (!obj || typeof obj !== 'object') return ['القائمة ليست كائنًا'];
  if (obj.version !== 1) problems.push('version لازم 1');
  if (!Number.isFinite(Date.parse(String(obj.issuedAt || '')))) problems.push('issuedAt ليس تاريخًا صالحًا');
  if (!Array.isArray(obj.entries)) problems.push('entries ليست قائمة');
  else {
    if (obj.entries.length > 10000) problems.push('entries أكثر من 10000');
    const seen = new Set();
    for (const e of obj.entries) {
      const hasCode = !!(e && e.codeSha256), hasMachine = !!(e && e.machineId);
      if (hasCode === hasMachine) { problems.push('كل مدخل: codeSha256 أو machineId واحد فقط'); continue; }
      if (hasCode && !/^[0-9a-f]{64}$/.test(String(e.codeSha256))) problems.push('codeSha256 لازم 64 hex صغير');
      if (hasMachine) {
        if (!/^[0-9A-F]{32}$/.test(String(e.machineId))) problems.push('machineId لازم 32 HEX كبير');
        if (!Number.isInteger(e.maxReissueCount) || e.maxReissueCount < 0 || e.maxReissueCount > 9999)
          problems.push('maxReissueCount بين 0 و9999');
      }
      const line = revocationEntryLine(e);
      if (seen.has(line)) problems.push('مدخل مكرر: ' + line);
      seen.add(line);
    }
  }
  const sig = String(obj.signature || '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(sig) || Buffer.from(sig, 'base64').length !== 64)
    problems.push('signature لازم توقيع Ed25519 ‏64 بايت base64');
  return problems;
}

export function signRevocation(issuedAt, entries, privateKey) {
  const sig = crypto.sign(null, Buffer.from(revocationCanonical(issuedAt, entries), 'utf8'), privateKey);
  if (sig.length !== 64) throw new Error('توقيع Ed25519 بطول غير متوقّع: ' + sig.length);
  return sig.toString('base64');
}

export function codeSha256(code) {
  return crypto.createHash('sha256').update(String(code || '').replace(/\s+/g, ''), 'utf8').digest('hex');
}
