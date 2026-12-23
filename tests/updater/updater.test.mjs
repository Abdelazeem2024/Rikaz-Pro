// tests/updater/updater.test.mjs — كود التحديث كما يُنشر، على الحالات التي تهم المستخدم.
// كل حالة تتحقق من النتيجة التي يراها المستخدم: هل عُرض تحديث؟ هل ظهر تحذير؟ هل ثُبّت شيء؟
// ولا تتحقق من متغيّر داخلي تغيّر مع التعديل.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createUpdater, makeFetch, newSigningKey } from './harness.mjs';
import { assembleManifest, signManifest } from '../../tools/update/lib/manifest.mjs';
import { APP_VERSION, NEXT_VERSION, bumpVersion } from '../app-version.mjs';

const FEED = 'https://updates.example.test/rikaz/manifest.json';
const ART = 'https://updates.example.test/rikaz/RikazPro-' + NEXT_VERSION + '-x64.msi';

function workdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-upd-'));
}

function installerBytes(n) {
  return crypto.randomBytes(n || 9000);
}

// مانيفست سليم مبني بالأداة الحقيقية، موقّع بمفتاح الاختبار.
function goodManifest(dir, opts) {
  const o = opts || {};
  const bytes = o.bytes || installerBytes();
  const name = o.name || 'RikazPro-' + NEXT_VERSION + '-x64.msi';
  const installer = path.join(dir, name);
  fs.writeFileSync(installer, bytes);
  const key = o.key || newSigningKey();
  const m = assembleManifest({ installerPath: installer, version: o.version || NEXT_VERSION, feedUrl: FEED });
  m.signature = signManifest(m, key.privateKey);
  return { manifest: m, bytes, key, installer };
}

async function runOffer(mutate, opts) {
  const o = opts || {};
  const dir = workdir();
  const built = goodManifest(dir);
  const manifest = { ...built.manifest };
  if (mutate) mutate(manifest, built);
  const fetchImpl = makeFetch({
    [FEED]: { text: JSON.stringify(manifest) },
    [manifest.url || ART]: { bytes: o.serveBytes || built.bytes },
  });
  const u = createUpdater({
    feedUrl: o.feedUrl === undefined ? FEED : o.feedUrl,
    publicKey: o.publicKey === undefined ? built.key.publicKeyB64 : o.publicKey,
    fetchImpl,
    appVersion: o.appVersion || APP_VERSION,
  });
  const result = await u.api.updateTick('test');
  return { u, result, built, manifest };
}

test('مانيفست سليم: يُعرض التحديث على المستخدم ولا يبدأ أي تنزيل', async () => {
  const { u, result } = await runOffer();
  assert.equal(result.status, 'available');
  assert.equal(u.view().offeredVersion, NEXT_VERSION, 'المستخدم يشوف «تحديث جديد متاح»');
  assert.equal(u.view().installed, false, 'لا تثبيت قبل ضغط المستخدم');
  assert.equal(u.records.invokes.filter((i) => i.cmd === 'update_temp_file').length, 0, 'لا ملف مؤقت قبل الإذن');
});

test('مانيفست سليم ثم ضغط «تنزيل وتثبيت»: يُنزَّل ويتحقق ويُثبَّت', async () => {
  const { u } = await runOffer();
  const res = await u.api.updateAgree();
  assert.equal(res.status, 'applied');
  assert.equal(u.view().installed, true, 'المثبّت الذي تحقّق منه البرنامج هو الذي شُغّل');
  assert.equal(u.view().failedTitle, null);
});

test('نسخة مُعدَّلة في المانيفست: يُرفض ويُعرض تحذير ولا تنزيل', async () => {
  const { u, result } = await runOffer((m) => { m.version = bumpVersion(NEXT_VERSION, 1); });
  assert.equal(result.status, 'unverified');
  assert.equal(u.view().unverifiedVersion, bumpVersion(NEXT_VERSION, 1));
  assert.equal(u.view().offeredVersion, null, 'لا عرض تحديث موثوق');
  assert.equal(u.view().installed, false);
  assert.equal(u.records.invokes.filter((i) => i.cmd === 'update_temp_file').length, 0, 'لا تنزيل قبل التحقق');
});

test('sha256 مُعدَّل في المانيفست: يُرفض ولا تنزيل', async () => {
  const { u, result } = await runOffer((m) => { m.sha256 = 'f'.repeat(64); });
  assert.equal(result.status, 'unverified');
  assert.ok(u.view().unverifiedTitle, 'تحذير التوقيع ظاهر للمستخدم');
  assert.equal(u.view().installed, false);
});

test('size مُعدَّل في المانيفست: يُرفض ولا تنزيل', async () => {
  const { u, result } = await runOffer((m) => { m.size = m.size + 1; });
  assert.equal(result.status, 'unverified');
  assert.ok(u.view().unverifiedTitle);
  assert.equal(u.view().installed, false);
});

test('url مُعدَّل في المانيفست: يُرفض ولا تنزيل', async () => {
  const { u, result } = await runOffer((m) => { m.url = 'https://evil.example.test/rikaz/RikazPro-' + NEXT_VERSION + '-x64.msi'; });
  assert.equal(result.status, 'unverified');
  assert.ok(u.view().unverifiedTitle);
  assert.equal(u.view().installed, false);
  assert.equal(u.records.invokes.filter((i) => i.cmd === 'update_temp_file').length, 0);
});

test('توقيع بمفتاح آخر (نفس الشكل، 64 بايت): يُرفض', async () => {
  const dir = workdir();
  const built = goodManifest(dir);
  const other = newSigningKey();
  const manifest = { ...built.manifest };
  // إعادة توقيع نفس المحتوى بمفتاح لا يملك البرنامج مفتاحه العام
  manifest.signature = signManifest(manifest, other.privateKey);
  assert.equal(Buffer.from(manifest.signature, 'base64').length, 64, 'التوقيع نفسه سليم الشكل');
  const u = createUpdater({
    feedUrl: FEED,
    publicKey: built.key.publicKeyB64,
    fetchImpl: makeFetch({ [FEED]: { text: JSON.stringify(manifest) } }),
  });
  const result = await u.api.updateTick('test');
  assert.equal(result.status, 'unverified');
  assert.ok(u.view().unverifiedTitle, 'المستخدم يشوف تحذير أن التوقيع لا يطابق المفتاح العام');
  assert.equal(u.view().installed, false);
});

test('مانيفست ناقص حقلًا: نتيجة offline بلا انهيار', async () => {
  for (const field of ['url', 'sha256', 'size', 'signature', 'version']) {
    const { u, result } = await runOffer((m) => { delete m[field]; });
    assert.equal(result.status, 'offline', 'حقل ' + field + ' ناقص ⇒ offline');
    assert.equal(u.view().installed, false);
    assert.equal(u.view().offeredVersion, null, 'لا عرض تحديث من مانيفست ناقص (' + field + ')');
    assert.equal(u.view().failedTitle, null, 'لا رسالة فشل مضلّلة (' + field + ')');
  }
});

test('رقم نسخة ليس ثلاثة أجزاء رقمية: نتيجة offline بلا انهيار', async () => {
  for (const bad of [NEXT_VERSION + '.2', '1.1', 'v' + NEXT_VERSION, '1.1.x']) {
    const { u, result } = await runOffer((m) => { m.version = bad; });
    assert.equal(result.status, 'offline', 'نسخة ' + bad + ' ⇒ offline');
    assert.equal(u.view().installed, false);
    assert.equal(u.view().offeredVersion, null);
  }
});

test('بايتات الملف تخالف المانيفست (نفس الحجم): لا تثبيت ويُنظَّف الملف', async () => {
  const dir = workdir();
  const built = goodManifest(dir);
  const tampered = Buffer.from(built.bytes);
  tampered[100] = tampered[100] ^ 0xff;
  assert.equal(tampered.length, built.bytes.length, 'الحجم نفسه: الفحص الوحيد الباقي هو البصمة');
  const u = createUpdater({
    feedUrl: FEED,
    publicKey: built.key.publicKeyB64,
    fetchImpl: makeFetch({
      [FEED]: { text: JSON.stringify(built.manifest) },
      [built.manifest.url]: { bytes: tampered },
    }),
  });
  await u.api.updateTick('test');
  const res = await u.api.updateAgree();
  assert.equal(res.status, 'failed');
  assert.equal(u.view().installed, false, 'لم يُشغَّل أي مثبّت');
  assert.ok(u.view().failedTitle, 'المستخدم يشوف «فشل تنزيل التحديث — النسخة الحالية تعمل كما هي»');
  assert.equal(u.records.invokes.filter((i) => i.cmd === 'update_apply').length, 0);
  assert.equal(u.records.invokes.filter((i) => i.cmd === 'update_abort').length, 1, 'الملف المؤقت أُزيل');
});

test('ملف أقصر من الحجم المعلن: لا تثبيت', async () => {
  const dir = workdir();
  const built = goodManifest(dir);
  const u = createUpdater({
    feedUrl: FEED,
    publicKey: built.key.publicKeyB64,
    fetchImpl: makeFetch({
      [FEED]: { text: JSON.stringify(built.manifest) },
      [built.manifest.url]: { bytes: built.bytes.subarray(0, built.bytes.length - 10) },
    }),
  });
  await u.api.updateTick('test');
  const res = await u.api.updateAgree();
  assert.equal(res.status, 'failed');
  assert.equal(u.view().installed, false);
  assert.equal(u.records.invokes.filter((i) => i.cmd === 'update_apply').length, 0);
});

test('بناء بلا قناة تحديث: unconfigured، لا طلب ولا رسالة', async () => {
  const { u, result } = await runOffer(null, { feedUrl: '' });
  assert.equal(result.status, 'unconfigured');
  assert.equal(u.records.invokes.length, 0, 'لا لمس لأي أمر Rust');
  assert.deepEqual(u.view().notifications, [], 'لا تنبيه ولا تحذير في نسخة بلا قناة');
});

test('لا يوجد مفتاح عام في النسخة: التحديث يُعرض كغير موثّق ولا يُنزَّل', async () => {
  const { u, result } = await runOffer(null, { publicKey: '' });
  assert.equal(result.status, 'unverified');
  assert.ok(u.view().unverifiedTitle, 'المستخدم يشوف أن المفتاح العام غير مضبوط');
  assert.equal(u.view().installed, false);
});

test('توقيع فاشل ثم مانيفست سليم في الفحص التالي: يُعرض التحديث ولا يُحجَب 24 ساعة', async () => {
  const dir = workdir();
  const built = goodManifest(dir);
  // نفس المحتوى، موقّع بمفتاح لا يملك البرنامج مفتاحه العام: شكل سليم وتوقيع مرفوض
  const bad = { ...built.manifest, signature: signManifest(built.manifest, newSigningKey().privateKey) };
  let served = bad;
  const fetchImpl = async (url) => {
    if (String(url) === FEED) return { ok: true, status: 200, text: async () => JSON.stringify(served), body: null };
    return { ok: false, status: 404, text: async () => '', body: null };
  };
  const u = createUpdater({ feedUrl: FEED, publicKey: built.key.publicKeyB64, fetchImpl });

  const first = await u.api.updateTick('boot');
  assert.equal(first.status, 'unverified');
  assert.ok(u.view().unverifiedTitle, 'المستخدم يشوف تحذير التوقيع');

  served = built.manifest;
  const second = await u.api.updateTick('timer');
  assert.equal(second.status, 'available', 'الفحص التالي لم يُحجَب: التوقيع الفاشل لم يُحسَب فحصًا مكتملًا');
  assert.equal(u.view().offeredVersion, NEXT_VERSION, 'التحديث السليم معروض بعد الإصلاح');

  const third = await u.api.updateTick('timer');
  assert.equal(third.status, 'not-due', 'الفحص الناجح وحده يسجّل وقته ويحجب التالي 24 ساعة');
});

test('مانيفست مرفوض الشكل ثم سليم: يُعاد الفحص ولا يُحجَب', async () => {
  const dir = workdir();
  const built = goodManifest(dir);
  let served = JSON.stringify({ version: NEXT_VERSION });
  const fetchImpl = async (url) => {
    if (String(url) === FEED) return { ok: true, status: 200, text: async () => served, body: null };
    return { ok: false, status: 404, text: async () => '', body: null };
  };
  const u = createUpdater({ feedUrl: FEED, publicKey: built.key.publicKeyB64, fetchImpl });
  assert.equal((await u.api.updateTick('boot')).status, 'offline');
  served = JSON.stringify(built.manifest);
  assert.equal((await u.api.updateTick('timer')).status, 'available');
  assert.equal(u.view().offeredVersion, NEXT_VERSION);
});

test('البوابة: فحص واحد كل 24 ساعة من آخر فحص ناجح', async () => {
  const { u } = await runOffer();
  u.resetClock();
  u.state.settings.updateLastCheck = Date.now() - 1000;
  const again = await u.api.updateTick('timer');
  assert.equal(again.status, 'not-due');
});
