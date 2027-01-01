// tests/updater/build-config.test.mjs — حقن قناة التحديث وقت البناء.
// الهدف: إصدار لا يمكن أن يُشحن بقناة فاضية، ونسخة مطوّر لا تُوصَل بالإنتاج بالغلط.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createRequire } from 'node:module';
import { APP, newSigningKey } from './harness.mjs';

const require = createRequire(import.meta.url);
const cfg = require('../../tools/update/build-config.cjs');

const FEED = 'https://updates.example.test/rikaz/manifest.json';

// Hermetic env for every copy-dist spawn: the CI build job exports all four
// channel Variables into this gate's environment, so a spawn that inherits
// process.env is not testing "variables missing" at all — it leaked the
// announce pair (only the update pair was deleted) and the release-refusal
// assertion failed on a correctly configured runner. Scrub all four, then
// add back exactly what each case declares.
const CHANNEL_VARS = ['RIKAZ_UPDATE_FEED_URL', 'RIKAZ_UPDATE_PUBLIC_KEY',
  'RIKAZ_ANNOUNCE_URL', 'RIKAZ_ANNOUNCE_PUBLIC_KEY'];
const cleanEnv = (over = {}) => {
  const env = { ...process.env };
  for (const v of CHANNEL_VARS) delete env[v];
  return { ...env, ...over };
};

test('الحقن يكتب القيم داخل الصيغة التي يقرأها التشغيل', () => {
  const src = 'const UPDATE_CONFIG=' + cfg.MARKER + cfg.EMPTY_LITERAL + ';';
  const out = cfg.applyUpdateConfig(src, { feedUrl: FEED, publicKey: newSigningKey().publicKeyB64 });
  const back = cfg.readInjected(out);
  assert.equal(back.feedUrl, FEED);
  assert.equal(back.publicKey.length, 44);
  assert.ok(out.indexOf('const UPDATE_CONFIG=' + cfg.MARKER + '{feedUrl:"') === 0);
});

test('بلا قيم: المصدر يبقى فاضيًا (حالة unconfigured الصادقة)', () => {
  const src = 'const UPDATE_CONFIG=' + cfg.MARKER + cfg.EMPTY_LITERAL + ';';
  assert.equal(cfg.applyUpdateConfig(src, { feedUrl: '', publicKey: '' }), src);
});

test('علامة الحقن مفقودة أو مكرّرة: فشل صريح لا حقن صامت', () => {
  assert.throws(() => cfg.applyUpdateConfig('const UPDATE_CONFIG={feedUrl:"",publicKey:""};', { feedUrl: '', publicKey: '' }), /موجودة 0 مرة/);
  const twice = 'const UPDATE_CONFIG=' + cfg.MARKER + cfg.EMPTY_LITERAL + ';' + 'const X=' + cfg.MARKER + cfg.EMPTY_LITERAL + ';';
  assert.throws(() => cfg.applyUpdateConfig(twice, { feedUrl: '', publicKey: '' }), /موجودة 2 مرة/);
});

test('قيمة ناقصة أو غير صالحة: البناء موقوف', () => {
  const key = newSigningKey().publicKeyB64;
  assert.throws(() => cfg.validateUpdateConfig({ feedUrl: '', publicKey: key }, { required: true }), /قناة التحديث ناقصة/);
  assert.throws(() => cfg.validateUpdateConfig({ feedUrl: FEED, publicKey: '' }, { required: true }), /قناة التحديث ناقصة/);
  assert.throws(() => cfg.validateUpdateConfig({ feedUrl: 'http://updates.example.test/m.json', publicKey: key }, { required: true }), /https/);
  assert.throws(() => cfg.validateUpdateConfig({ feedUrl: FEED, publicKey: key.slice(0, 40) }, { required: true }), /32 بايت/);
  assert.throws(() => cfg.validateUpdateConfig({ feedUrl: FEED, publicKey: 'not_base64!!' }, { required: true }), /base64/);
  assert.throws(() => cfg.validateUpdateConfig({}, { required: true, source: 'بيئة البناء' }), /بيئة البناء/, 'رسالة الفشل تسمّي المصدر');
});

test('بناء الإصدار يفشل عند غياب المتغيّرات، وينجح عند وجودها', () => {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-build-'));
  // copy-dist.js --release بيقرأ src-tauri/tauri.conf.json (ProductVersion، R-034) — والقائمة دي
  // كانت بتنسخ الواجهة بس، فالبناء في الشجرة المؤقتة كان بيقف على ENOENT قبل ما يفحص القناة أصلاً.
  for (const item of ['index.html', 'loading.html', 'loading.css', 'license.cjs', 'fonts', 'tools', 'copy-dist.js', 'src-tauri/tauri.conf.json']) {
    const dst = path.join(tree, item);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(path.join(APP, item), dst, { recursive: true });
  }
  const env = cleanEnv();

  const missing = spawnSync(process.execPath, ['copy-dist.js', '--release'], { cwd: tree, env, encoding: 'utf8' });
  assert.notEqual(missing.status, 0, 'بناء إصدار بلا قناة تحديث لازم يفشل');
  assert.match(String(missing.stderr), /بناء الإصدار بلا قناة تحديث/);
  assert.equal(fs.existsSync(path.join(tree, 'dist', 'index.html')), false, 'لا نسخة نهائية من بناء فاشل');

  const key = newSigningKey().publicKeyB64;
  // Hermetic: the tree target is REGISTERED since 2027-01-02; this case is
  // about an UNDECLARED target, so empty it explicitly in the temp tree.
  fs.writeFileSync(path.join(tree, 'tools', 'update', 'deploy-target.json'),
    JSON.stringify({ feedHosts: [], publicKey: '' }), 'utf8');
  // R-035: a release build now also needs a declared deploy target - the host and the key it may carry.
  const undeclared = spawnSync(process.execPath, ['copy-dist.js', '--release'], {
    cwd: tree,
    env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: key }),
    encoding: 'utf8',
  });
  assert.notEqual(undeclared.status, 0, 'بناء إصدار بلا هدف نشر معلن لازم يفشل');
  // Owner 2027-01-02 updates-only: feed pair alone is the whole requirement;
  // the refusal here is the undeclared deploy target, NOT missing announcements.
  assert.doesNotMatch(String(undeclared.stderr), /RIKAZ_ANNOUNCE/, 'لا مطالبة بإعلانات في الإصدار');
  assert.match(String(undeclared.stderr), /deploy-target/, 'رسالة الفشل تسمّي هدف النشر الناقص');
  fs.writeFileSync(path.join(tree, 'tools', 'update', 'deploy-target.json'),
    JSON.stringify({ feedHosts: ['updates.example.test'], publicKey: key }), 'utf8');
  const ok = spawnSync(process.execPath, ['copy-dist.js', '--release'], {
    cwd: tree,
    env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: key }),
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, String(ok.stderr));
  // R-074 Stage 1: البناء بيفصل سكربت التطبيق إلى dist/app.js، وقناة التحديث بتتحقن في السكربت
  // نفسه — فقراءة dist/index.html كانت بتقرأ القشرة اللي مالهاش UPDATE_CONFIG خالص.
  const dist = fs.readFileSync(path.join(tree, 'dist', 'app.js'), 'utf8').replace(/\r\n/g,'\n');
  const injected = cfg.readInjected(dist);
  assert.equal(injected.feedUrl, FEED, 'النسخة النهائية تحمل عنوان القناة');
  assert.equal(injected.publicKey, key, 'النسخة النهائية تحمل المفتاح العام');
  assert.equal(injected.announceUrl, '', 'updates-only: لا عنوان إعلانات محقون');
  assert.equal(injected.announcePublicKey, '', 'updates-only: لا مفتاح إعلانات محقون');
  // Stale announcement variables are a named invalid state, never injected.
  const annKey = newSigningKey().publicKeyB64;
  const withAnn = spawnSync(process.execPath, ['copy-dist.js', '--release'], {
    cwd: tree,
    env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: key,
      RIKAZ_ANNOUNCE_URL: 'https://ann.example.test/rikaz/announcements.json',
      RIKAZ_ANNOUNCE_PUBLIC_KEY: annKey }),
    encoding: 'utf8',
  });
  assert.notEqual(withAnn.status, 0, 'إعداد إعلانات في الإصدار لازم يفشل');
  assert.match(String(withAnn.stderr), /updates-only/, 'الفشل مسمّى updates-only');
  const source = fs.readFileSync(path.join(tree, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(source.indexOf(cfg.MARKER + cfg.EMPTY_LITERAL) > 0, 'الملف المصدر بقي بلا قيم');
});

test('نسخة مطوّر: متغيّرات البيئة وحدها لا تُوصِلها بالإنتاج', () => {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-dev-'));
  // copy-dist.js --release بيقرأ src-tauri/tauri.conf.json (ProductVersion، R-034) — والقائمة دي
  // كانت بتنسخ الواجهة بس، فالبناء في الشجرة المؤقتة كان بيقف على ENOENT قبل ما يفحص القناة أصلاً.
  for (const item of ['index.html', 'loading.html', 'loading.css', 'license.cjs', 'fonts', 'tools', 'copy-dist.js', 'src-tauri/tauri.conf.json']) {
    const dst = path.join(tree, item);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(path.join(APP, item), dst, { recursive: true });
  }
  const key = newSigningKey().publicKeyB64;
  const dev = spawnSync(process.execPath, ['copy-dist.js'], {
    cwd: tree,
    env: cleanEnv({ RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: key }),
    encoding: 'utf8',
  });
  assert.equal(dev.status, 0, String(dev.stderr));
  const dist = fs.readFileSync(path.join(tree, 'dist', 'app.js'), 'utf8').replace(/\r\n/g,'\n');
  assert.ok(dist.indexOf(cfg.MARKER + cfg.EMPTY_LITERAL) > 0, 'نسخة المطوّر لا تُوصَل بقناة من البيئة وحدها');
  assert.match(String(dev.stdout), /unconfigured/);

  // R-035: explicit flags are the local/test path, so a foreign host is refused and loopback is allowed.
  const foreign = spawnSync(process.execPath, ['copy-dist.js', '--feed-url=' + FEED, '--public-key=' + key], {
    cwd: tree, env: cleanEnv(), encoding: 'utf8',
  });
  assert.notEqual(foreign.status, 0, 'بناء بالأعلام على مضيف خارجي لازم يفشل');
  assert.match(String(foreign.stderr), /ليس مضيفًا محليًا/, 'رسالة الفشل تقول إن البناء المحلي للاختبار فقط');
  const local = spawnSync(process.execPath, ['copy-dist.js', '--feed-url=http://127.0.0.1:8123/manifest.json', '--public-key=' + key], {
    cwd: tree, env: cleanEnv(), encoding: 'utf8',
  });
  assert.equal(local.status, 0, String(local.stderr));
  const dist2 = fs.readFileSync(path.join(tree, 'dist', 'app.js'), 'utf8').replace(/\r\n/g,'\n');
  assert.equal(cfg.readInjected(dist2).feedUrl, 'http://127.0.0.1:8123/manifest.json', 'القناة المحلية تحتاج أعلامًا صريحة');
});
