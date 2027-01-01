/**
 * Rikaz pro — نظام التفعيل بالتوقيع الرقمي (Ed25519 Digital Signature)
 * ==========================================================================
 * هذا الملف يحتوي على منطق "التحقق فقط" — يُشحن داخل برنامج العميل الخاص
 * بهذا المنتج فقط. لا يحتوي هذا الملف على أي مفتاح خاص (Private Key) أو أي
 * سرّ يمكن استخدامه لتوليد أكواد تفعيل جديدة. المفتاح الخاص يبقى فقط على
 * جهاز البائع (مجلد مفاتيح مولّد التفعيل الخاص بمنتج ريكاز).
 *
 * هذا الملف مولَّد تلقائياً من أداة تفعيل Agri Plus (قالب موحّد لكل البرامج)
 * بتاريخ 2026-10-23. كل برنامج معزول تماماً عن غيره عبر PRODUCT_ID
 * ومفتاح عام مختلفين: كود هذا البرنامج لن يعمل إطلاقاً على أي برنامج آخر.
 * ريكاز يقبل معرّفَي المنتج PROD-003 وPROD-009 معًا تحت مفتاح المالك العام
 * نفسه (واجهة المولّد تُظهر الاسم فقط لا المعرّف) ويرفض أي معرّف آخر.
 *
 * صيغة كود التفعيل:
 *   AGRI2.<payload بترميز base64url>.<التوقيع بترميز base64url>
 *
 * حقول الـ payload (مفصولة بـ |):
 *   productId | machineId | type | expiry | firstActivation | reissueCount | issuedAt
 */
'use strict';
const crypto = require('crypto');

// ─────────────────────────────────────────────────────────────────────────
const PRODUCT_ID = 'PROD-009';
// Owner generator shows name only, product ID not visible; Rikaz is his 3rd program
// (likely PROD-003). Accept both IDs under the owner's public key; reject all others.
const ACCEPTED_PRODUCT_IDS = ['PROD-003', 'PROD-009'];

const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA9XsHMTSvWUOTKMqmBcJ08CCErfWaglKke9m9rpYij/U=
-----END PUBLIC KEY-----`;

const CODE_PREFIX = 'AGRI2';
// ─────────────────────────────────────────────────────────────────────────

// B6/N-38: getMachineId (hostname/cpu/mem) deleted — it was dead, differed from the
// hardware fingerprint the app shows, and would have been one value for every device
// inside the app shim. The only machine id is hw_fingerprint (Rust, hashed hardware).

function encodePayload(fields) {
  const { productId, machineId, type, expiry, firstActivation, reissueCount, issuedAt } = fields;
  return [productId, machineId, type, expiry, firstActivation, String(reissueCount), issuedAt].join('|');
}

function decodePayload(payloadStr) {
  const parts = payloadStr.split('|');
  if (parts.length !== 7) return null;
  const [productId, machineId, type, expiry, firstActivation, reissueCount, issuedAt] = parts;
  return { productId, machineId, type, expiry, firstActivation, reissueCount: Number(reissueCount), issuedAt };
}

function parseExpiry(yyyymmdd) {
  // R-086: a date that does not exist on the calendar must be refused, not slid forward.
  // new Date('2027-02-30T23:59:59') is March 2, so the old check accepted an impossible date.
  if (!/^\d{8}$/.test(String(yyyymmdd))) return null;
  const y = Number(yyyymmdd.slice(0, 4)), m = Number(yyyymmdd.slice(4, 6)), d = Number(yyyymmdd.slice(6, 8));
  if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  const expStr = `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  const dt = new Date(expStr + 'T23:59:59');
  if (isNaN(dt.getTime())) return null;
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

// B6: core verifier. `nowMs` is injectable so the app evaluates against licNow()
// (clock-rollback guarded) instead of raw Date.now() (NEW-L15), and tests can use a
// throwaway keypair. The shipped entry point below always uses the embedded key.
function verifyLicenseCodeWithKey(code, currentMachineId, publicKeyPem, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!code || typeof code !== 'string') {
    return { valid: false, message: 'كود التفعيل فارغ' };
  }

  // نزيل أي مسافات أو فواصل أسطر في أي مكان (وليس فقط الأطراف) — أكواد
  // التفعيل الصحيحة لا تحتوي أي مسافات إطلاقاً، وهذه حماية ضد تلف النسخ
  // واللصق عبر برامج المحادثة التي قد تُدرج فاصل سطر داخل نص طويل
  const trimmed = code.replace(/\s+/g, '');
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== CODE_PREFIX) {
    return { valid: false, message: 'صيغة كود التفعيل غير صحيحة' };
  }

  let payloadStr, signature;
  try {
    // Band E RK24: strict canonical base64url — Node's decoder silently
    // ignores foreign characters, so validate + re-encode before trusting.
    for (const part of [parts[1], parts[2]]) {
      if (!/^[A-Za-z0-9_-]+$/.test(part) || part.length % 4 === 1
          || Buffer.from(part, 'base64url').toString('base64url') !== part) {
        return { valid: false, message: 'صيغة كود التفعيل غير صحيحة' };
      }
    }
    payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
    signature = Buffer.from(parts[2], 'base64url');
  } catch {
    return { valid: false, message: 'تعذّر قراءة كود التفعيل' };
  }

  let sigOk = false;
  try {
    sigOk = signature.length === 64 && crypto.verify(null, Buffer.from(payloadStr, 'utf8'), publicKeyPem || PUBLIC_KEY_PEM, signature);
  } catch {
    sigOk = false;
  }
  if (!sigOk) {
    return { valid: false, message: 'التوقيع غير صالح — كود مزوّر أو تالف' };
  }

  const payload = decodePayload(payloadStr);
  if (!payload) {
    return { valid: false, message: 'بيانات الكود غير مكتملة' };
  }

  if (!ACCEPTED_PRODUCT_IDS.includes(payload.productId)) {
    return { valid: false, message: 'هذا الكود لا يخص هذا البرنامج' };
  }

  if (!/^[0-9A-F]{32}$/.test(String(payload.machineId || '')) ||
      !/^[0-9A-F]{32}$/.test(String(currentMachineId || ''))) {
    return { valid: false, message: 'بصمة الجهاز في الكود غير صالحة الشكل' };
  }
  // R-086: reissueCount must be a sane counter; a signed-but-absurd field is refused.
  if (!Number.isInteger(payload.reissueCount) || payload.reissueCount < 0 || payload.reissueCount > 9999) {
    return { valid: false, message: 'بيانات الكود غير صالحة (عدد إعادة الإصدار)' };
  }
  // R-086 shape-only: firstActivation/issuedAt, when present, must be real
  // YYYYMMDD calendar dates. No ordering semantics are invented here — the
  // generator's exact meaning is still to be confirmed with one real code
  // (NEW-L15), and a guessed rule could refuse a real paid code.
  for (const [field, value] of [['firstActivation', payload.firstActivation], ['issuedAt', payload.issuedAt]]) {
    if (value && !parseExpiry(value)) {
      return { valid: false, message: 'بيانات الكود غير صالحة (تاريخ ' + field + ' ليس تاريخًا حقيقيًا: ' + value + ')' };
    }
  }
  if (payload.machineId !== currentMachineId) {
    return { valid: false, message: 'هذا الكود مخصص لجهاز آخر. تأكد من إرسال بصمة الجهاز الصحيحة.' };
  }

  if (payload.type === 'PERM') {
    // R-086: a PERM expiry field, when present, must at least be a real date —
    // it never expires the licence, but garbage in a signed field is refused.
    if (payload.expiry && payload.expiry !== '00000000' && payload.expiry !== 'PERM' && !parseExpiry(payload.expiry)) { // 'PERM'/'00000000' = generator PERM placeholder, no expiry (owner 2026-12-28)
      return { valid: false, message: 'تاريخ انتهاء غير صالح' };
    }
    return { valid: true, type: 'permanent', message: 'ترخيص دائم صالح', payload };
  }

  if (payload.type === 'YEAR') {
    const expDate = parseExpiry(payload.expiry);
    if (!expDate) {
      return { valid: false, message: 'تاريخ انتهاء غير صالح' };
    }
    const expStr = `${payload.expiry.slice(0, 4)}-${payload.expiry.slice(4, 6)}-${payload.expiry.slice(6, 8)}`;
    if (expDate.getTime() < now) {
      return { valid: false, expired: true, expiresAt: expDate.toISOString(), message: 'انتهت صلاحية هذا الترخيص بتاريخ ' + expStr, payload };
    }
    return {
      valid: true,
      type: 'yearly',
      expiresAt: expDate.toISOString(),
      message: 'ترخيص سنوي صالح حتى ' + expStr,
      payload
    };
  }

  if (payload.type === 'TRIAL7') {
    const expDate = parseExpiry(payload.expiry);
    if (!expDate) {
      return { valid: false, message: 'تاريخ انتهاء غير صالح' };
    }
    const expStr = `${payload.expiry.slice(0, 4)}-${payload.expiry.slice(4, 6)}-${payload.expiry.slice(6, 8)}`;
    if (expDate.getTime() < now) {
      return { valid: false, expired: true, expiresAt: expDate.toISOString(), message: 'انتهت صلاحية هذا الترخيص التجريبي بتاريخ ' + expStr, payload };
    }
    return {
      valid: true,
      type: 'trial',
      expiresAt: expDate.toISOString(),
      message: 'ترخيص تجريبي (7 أيام) صالح حتى ' + expStr,
      payload
    };
  }

  // B6/N-31 + NEW-L15: DAYS<n> from the canonical generator. ASSUMED semantics,
  // documented until one real generator DAYS code confirms them: expiry is the
  // real end date and counts from issuedAt (expiry ~= issuedAt + n, tolerance
  // 2 days for issue-time conventions). If the generator instead counts from
  // first activation or writes a placeholder expiry, this agreement check must
  // change before the first DAYS sale — see docs/updates-release-checklist.md.
  // n is bounded and expiry is required; when issuedAt is empty the agreement
  // check is skipped and expiry alone governs (safe direction).
  const daysMatch = /^DAYS([1-9][0-9]{0,3})$/.exec(String(payload.type || ''));
  if (daysMatch) {
    const n = Number(daysMatch[1]);
    if (!(n >= 1 && n <= 3660)) return { valid: false, message: 'عدد أيام الترخيص غير صالح' };
    const expDate = parseExpiry(payload.expiry);
    if (!expDate) return { valid: false, message: 'تاريخ انتهاء غير صالح' };
    const issued = parseExpiry(payload.issuedAt);
    if (issued) {
      const spanDays = Math.round((expDate.getTime() - issued.getTime()) / 86400000);
      if (Math.abs(spanDays - n) > 2) {
        // NEW-L15: name the conflict (n, issuedAt, expiry) so the seller sees
        // exactly which fields disagree instead of a generic refusal.
        return { valid: false, message: 'تاريخ انتهاء الكود لا يطابق عدد أيامه: DAYS' + n
          + ' وتاريخ الإصدار ' + payload.issuedAt + ' وتاريخ الانتهاء ' + payload.expiry
          + ' (الفرق ' + spanDays + ' يوم) — راجع إعداد الكود في المولّد' };
      }
    }
    const expStr = `${payload.expiry.slice(0, 4)}-${payload.expiry.slice(4, 6)}-${payload.expiry.slice(6, 8)}`;
    if (expDate.getTime() < now) {
      return { valid: false, expired: true, expiresAt: expDate.toISOString(), message: 'انتهت صلاحية هذا الترخيص بتاريخ ' + expStr, payload };
    }
    return { valid: true, type: 'days', days: n, expiresAt: expDate.toISOString(),
             message: 'ترخيص ' + n + ' يوم صالح حتى ' + expStr, payload };
  }

  return { valid: false, message: 'نوع ترخيص غير معروف' };
}

function verifyLicenseCode(code, currentMachineId, nowMs) {
  return verifyLicenseCodeWithKey(code, currentMachineId, PUBLIC_KEY_PEM, nowMs);
}
function isStoredLicenseValid(storedCode, currentMachineId, nowMs) {
  if (!storedCode) return { valid: false, message: 'لا يوجد ترخيص مخزَّن' };
  return verifyLicenseCode(storedCode, currentMachineId, nowMs);
}

module.exports = {
  PRODUCT_ID,
  ACCEPTED_PRODUCT_IDS,
  CODE_PREFIX,
  verifyLicenseCodeWithKey,
  encodePayload,
  decodePayload,
  verifyLicenseCode,
  isStoredLicenseValid
};
