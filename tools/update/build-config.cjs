// tools/update/build-config.cjs — حقن قناة التحديث (feedUrl + publicKey) وقت البناء.
//
// لماذا وُجد هذا الملف: كان العنوان والمفتاح العام يُكتبان باليد داخل index.html،
// فكان أمام كل إصدار حالتان سيّئتان: يُشحن بقناة فاضية فلا يتحدّث أبدًا، أو تُوصَل
// نسخة مطوّر بالإنتاج بالغلط. الآن المصدر يبقى فاضيًا دائمًا، وcopy-dist.js يحقن
// القيم في dist/index.html فقط:
//   • --release : القيم مطلوبة من متغيّرات البناء، وأي نقص أو خطأ يفشل البناء.
//   • بدون علم : لا حقن ولا قراءة من البيئة. النسخة المحلية تبقى في حالة
//                 unconfigured التي يعرفها التشغيل (updateTick → {status:'unconfigured'}).
//                 لو المطوّر عايز قناة محليًا، يمرّرها بأعلام صريحة --feed-url/--public-key.
'use strict';

const MARKER = '/*__UPDATE_CONFIG__*/';
// الصيغة الحرفية التي يعرفها الملف المصدر. لو تغيّرت في index.html يفشل البناء بصوت عالٍ
// بدل ما يمرّ الحقن بصمت ولا يصل شيء إلى النسخة النهائية.
const EMPTY_LITERAL = "{feedUrl:'',publicKey:'',announceUrl:'',announcePublicKey:''}";

class BuildConfigError extends Error {
  constructor(message, hint) {
    super(hint ? message + '\n   ← ' + hint : message);
    this.name = 'BuildConfigError';
  }
}

function requireText(value, label) {
  const t = typeof value === 'string' ? value.trim() : '';
  if (!t) throw new BuildConfigError(label + ' فاضي');
  if (/[\s\u0000]/.test(t)) throw new BuildConfigError(label + ' فيه مسافة أو سطر جديد داخل القيمة');
  return t;
}

// R-035: a build used to accept any https host as the update feed and any 32-byte key as the signing key.
// Two rules now, and they are different on purpose:
//   - a release build (--release / the env path) may only point at the hosts and the key recorded in
//     tools/update/deploy-target.json, and that file is empty until someone fills it in with review;
//   - a build with explicit flags is a local or test build, so it may only point at loopback.
const fs = require('fs');
const path = require('path');
function deployTarget() {
  const p = path.join(__dirname, 'deploy-target.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { feedHosts: [], publicKey: '' }; }
}
function assertAnnounceAllowed(url, opts) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch (e) { host = ''; }
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (opts && opts.release) {
    // Owner 2027-01-02: Rikaz is updates-only. An announcement channel in a
    // release build is not "optional" — it is a named invalid state, so a
    // stale RIKAZ_ANNOUNCE_* variable can never silently re-enable fetching.
    throw new BuildConfigError('بناء الإصدار موقوف (updates-only): ريكاز تحديثات فقط بلا إعلانات — احذف RIKAZ_ANNOUNCE_URL و RIKAZ_ANNOUNCE_PUBLIC_KEY من متغيرات GitHub');
  }
  if (!loopback) throw new BuildConfigError('بناء محلي موقوف: عنوان الإعلانات «' + host + '» ليس مضيفًا محليًا');
  return '';
}
function assertFeedAllowed(url, opts) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch (e) { host = ''; }
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (opts && opts.release) {
    const t = deployTarget();
    if ((Array.isArray(t.announceHosts) && t.announceHosts.length)
        || String(t.announcePublicKey || '').trim()) {
      throw new BuildConfigError('بناء الإصدار موقوف (updates-only): tools/update/deploy-target.json يحمل announceHosts/announcePublicKey — ريكاز تحديثات فقط، احذف حقلي الإعلانات من الملف');
    }
    const hosts = (t.feedHosts || []).map(h => String(h).toLowerCase());
    if (!hosts.length) throw new BuildConfigError('بناء الإصدار موقوف: tools/update/deploy-target.json لا يحدد أي مضيف للتحديث — يُملأ بمراجعة قبل أي إصدار');
    if (!hosts.includes(host)) throw new BuildConfigError('بناء الإصدار موقوف: مضيف قناة التحديث «' + host + '» ليس مضيف النشر المسجّل (' + hosts.join('، ') + ')');
    const want = String(t.publicKey || '').trim();
    if (!want) throw new BuildConfigError('بناء الإصدار موقوف: tools/update/deploy-target.json لا يحدد المفتاح العام للتوقيع');
    return want;
  }
  if (!loopback) throw new BuildConfigError('بناء محلي موقوف: عنوان التحديث «' + host + '» ليس مضيفًا محليًا — البناء بالأعلام للاختبار المحلي فقط');
  return '';
}

function validateFeedUrl(raw) {
  const url = requireText(raw, 'RIKAZ_UPDATE_FEED_URL');
  let u;
  try { u = new URL(url); } catch (e) { throw new BuildConfigError('RIKAZ_UPDATE_FEED_URL ليس رابطًا صالحًا: ' + url); }
  if (u.protocol !== 'https:') {
    // R-035: https everywhere except loopback, which is how a local test feed is served. The installed app's
    // CSP still blocks plain http, so a loopback http feed is only reachable from the test harness.
    const _h = (u && u.hostname || '').toLowerCase();
    const _loop = (_h === '127.0.0.1' || _h === 'localhost' || _h === '::1');
    if (!_loop) throw new BuildConfigError('RIKAZ_UPDATE_FEED_URL لازم يكون https — سياسة CSP في التطبيق تمنع غير https، فالفحص سيفشل دائمًا. القيمة: ' + url);
  }
  if (u.hash) throw new BuildConfigError('RIKAZ_UPDATE_FEED_URL فيه #fragment — fetch لا يرسله، فلا تضع قيمًا بعده');
  if (u.username || u.password) throw new BuildConfigError('رابط القناة فيه بيانات دخول — مرفوض');
  if (u.search) throw new BuildConfigError('رابط القناة فيه query — مرفوض');
  const _lh=['127.0.0.1','localhost','::1'].includes(u.hostname.toLowerCase());
  if (u.port && !_lh) throw new BuildConfigError('رابط القناة بمنفذ غير قياسي — CSP لا يسمح به');
  if (u.hostname.includes('*')) throw new BuildConfigError('مضيف القناة فيه wildcard — مرفوض');
  return u.href;
}

function validatePublicKey(raw) {
  const t = requireText(raw, 'RIKAZ_UPDATE_PUBLIC_KEY');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(t) || t.length % 4 !== 0) {
    throw new BuildConfigError('RIKAZ_UPDATE_PUBLIC_KEY ليس base64 قياسيًا (التطبيق يفكّه بـ base64 قياسي فقط)');
  }
  const bytes = Buffer.from(t, 'base64');
  if (bytes.length !== 32) {
    throw new BuildConfigError('RIKAZ_UPDATE_PUBLIC_KEY لازم يفك إلى 32 بايت (مفتاح Ed25519 خام) — فك إلى ' + bytes.length);
  }
  if (bytes.toString('base64') !== t) {
    throw new BuildConfigError('RIKAZ_UPDATE_PUBLIC_KEY base64 غير قانوني (لا يعود لنفس النص عند إعادة الترميز)');
  }
  return t;
}

// input: {feedUrl, publicKey} كنصوص خام. opts.required = بناء إصدار.
function validateUpdateConfig(input, opts) {
  const o = opts || {};
  const feedUrl = typeof (input && input.feedUrl) === 'string' ? input.feedUrl.trim() : '';
  const publicKey = typeof (input && input.publicKey) === 'string' ? input.publicKey.trim() : '';
  const announceUrl = typeof (input && input.announceUrl) === 'string' ? input.announceUrl.trim() : '';
  const announcePublicKey = typeof (input && input.announcePublicKey) === 'string' ? input.announcePublicKey.trim() : '';
  if (o.release && (announceUrl || announcePublicKey)) {
    throw new BuildConfigError(
      'بناء الإصدار موقوف (updates-only): ريكاز تحديثات فقط بلا إعلانات — RIKAZ_ANNOUNCE_URL/RIKAZ_ANNOUNCE_PUBLIC_KEY موجودة ويجب حذفها',
      'راجع docs/updates-release-checklist.md — متغيرا التحديث فقط في GitHub Variables (ليست Secrets) ويطابقان deploy-target.json');
  }
  if (!!announceUrl !== !!announcePublicKey) {
    throw new BuildConfigError('قناة الإعلانات ناقصة: العنوان والمفتاح العام لازم يكونا معًا أو لا شيء');
  }
  // Owner 2027-01-02 (supersedes R-006 both-channels): Rikaz is UPDATES ONLY
  // («لا اريد نسخه للاعلانات فقط التحديثات»). A release build requires the
  // update pair ONLY; announcement values present in a release build are a
  // named invalid state (below), never silently injected or silently dropped.
  // The announce pair remains valid only on the explicit local/test path
  // (loopback), where the dormant runtime code stays testable.
  const any = !!feedUrl || !!publicKey;
  if (!any && announceUrl) throw new BuildConfigError('قناة إعلانات وحدها بلا قناة تحديث — مرفوضة');
  if (!any) {
    if (o.required) {
      throw new BuildConfigError(
        'بناء الإصدار بلا قناة تحديث: ' + (o.source || 'البناء') + ' لا تحتوي RIKAZ_UPDATE_FEED_URL و RIKAZ_UPDATE_PUBLIC_KEY',
        'شغّل tools/update/keygen.mjs مرة واحدة، ثم ضع المفتاح العام وعنوان manifest.json في متغيّرات المستودع (راجع docs/updates-release-checklist.md)'
      );
    }
    return { feedUrl: '', publicKey: '', announceUrl: '', announcePublicKey: '' };
  }
  if (!feedUrl || !publicKey) {
    throw new BuildConfigError('قناة التحديث ناقصة: العنوان والمفتاح لازم يكونا معًا (المتوفر: ' + (feedUrl ? 'العنوان فقط' : 'المفتاح فقط') + ')');
  }
  const cleanUrl = validateFeedUrl(feedUrl);
  const cleanKey = validatePublicKey(publicKey);
  // R-035: the host and the key are checked against what this build is allowed to carry.
  const wantedKey = assertFeedAllowed(cleanUrl, { release: !!(opts && opts.release) });
  if (wantedKey && String(wantedKey) !== String(cleanKey)) {
    throw new BuildConfigError('بناء الإصدار موقوف: المفتاح العام المحقون ليس مفتاح التوقيع المسجّل في tools/update/deploy-target.json');
  }
  let cleanAnnUrl = '', cleanAnnKey = '';
  if (announceUrl) {
    cleanAnnUrl = validateFeedUrl(announceUrl);
    cleanAnnKey = validatePublicKey(announcePublicKey);
    const wantedAnnKey = assertAnnounceAllowed(cleanAnnUrl, { release: !!(opts && opts.release) });
    if (wantedAnnKey && String(wantedAnnKey) !== String(cleanAnnKey)) {
      throw new BuildConfigError('بناء الإصدار موقوف: مفتاح الإعلانات المحقون ليس المسجّل في deploy-target.json');
    }
  }
  if (cleanAnnKey && cleanAnnKey === cleanKey) throw new BuildConfigError('مفتاحا التحديث والإعلانات متطابقان — لازم مفتاحان مختلفان');
  return { feedUrl: cleanUrl, publicKey: cleanKey, announceUrl: cleanAnnUrl, announcePublicKey: cleanAnnKey };
}

// يقرأ ما حقنه البناء فعلًا، للتأكد أن الناتج يحمل القيم المطلوبة.
function readInjected(html) {
  const src = String(html);
  const i = src.indexOf(MARKER);
  if (i < 0) return null;
  const rest = src.slice(i + MARKER.length);
  const m = /^\{feedUrl:("(?:[^"\\]|\\.)*"),publicKey:("(?:[^"\\]|\\.)*"),announceUrl:("(?:[^"\\]|\\.)*"),announcePublicKey:("(?:[^"\\]|\\.)*")\}/.exec(rest);
  if (!m) return null;
  try { return { feedUrl: JSON.parse(m[1]), publicKey: JSON.parse(m[2]),
                 announceUrl: JSON.parse(m[3]), announcePublicKey: JSON.parse(m[4]) }; } catch (e) { return null; }
}

function applyUpdateConfig(html, cfg) {
  const src = String(html);
  const value = cfg || { feedUrl: '', publicKey: '' };
  const feedUrl = String(value.feedUrl || '');
  const publicKey = String(value.publicKey || '');
  const announceUrl = String(value.announceUrl || '');
  const announcePublicKey = String(value.announcePublicKey || '');
  if (!!feedUrl !== !!publicKey) throw new BuildConfigError('applyUpdateConfig: قيمتان معًا أو لا شيء');
  if (!!announceUrl !== !!announcePublicKey) throw new BuildConfigError('applyUpdateConfig: قناة الإعلانات قيمتان معًا أو لا شيء');

  const marks = src.split(MARKER).length - 1;
  if (marks !== 1) {
    throw new BuildConfigError('علامة حقن إعداد التحديث ' + MARKER + ' موجودة ' + marks + ' مرة في index.html — لازم مرة واحدة بالضبط');
  }
  const before = MARKER + EMPTY_LITERAL;
  if (src.indexOf(before) < 0) {
    throw new BuildConfigError('الصيغة الفارغة المتوقّعة بعد العلامة غير موجودة في index.html: ' + before,
      'لو تغيّر شكل UPDATE_CONFIG في index.html، حدِّث EMPTY_LITERAL هنا حتى يبقى الحقن مقروءًا ومُتحقَّقًا منه');
  }
  // بلا قيم: لا نعيد كتابة النص أصلًا — نسخة المطوّر تبقى كما هي حرفيًا
  if (!feedUrl && !publicKey) return src;

  const literal = '{feedUrl:' + JSON.stringify(feedUrl) + ',publicKey:' + JSON.stringify(publicKey)
    + ',announceUrl:' + JSON.stringify(announceUrl) + ',announcePublicKey:' + JSON.stringify(announcePublicKey) + '}';
  const out = src.replace(before, MARKER + literal);

  const back = readInjected(out);
  if (!back || back.feedUrl !== feedUrl || back.publicKey !== publicKey
      || back.announceUrl !== announceUrl || back.announcePublicKey !== announcePublicKey) {
    throw new BuildConfigError('حقن إعداد التحديث لم يُقرأ من الناتج كما كُتب — البناء موقوف');
  }
  return out;
}

module.exports = {
  MARKER,
  EMPTY_LITERAL,
  BuildConfigError,
  validateUpdateConfig,
  validateFeedUrl,
  validatePublicKey,
  applyUpdateConfig,
  readInjected,
};
