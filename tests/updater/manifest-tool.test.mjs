// tests/updater/manifest-tool.test.mjs — أداتا المفتاح والمانيفست، والجسر بينهما وبين التشغيل:
// ما تنتجه الأداة يجب أن يقبله كود التحديث المنشور نفسه.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { APP, createUpdater, makeFetch } from './harness.mjs';
import { canonicalText, validateManifestShape } from '../../tools/update/lib/manifest.mjs';
import { NEXT_VERSION } from '../app-version.mjs';
import { normalizeSubprocessText } from '../subprocess-lines.mjs';

const FEED = 'https://updates.example.test/rikaz/manifest.json';

function node(args, opts) {
  return spawnSync(process.execPath, args, { cwd: APP, encoding: 'utf8', ...(opts || {}) });
}

function workspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-tool-'));
  const msi = path.join(dir, 'RikazPro-' + NEXT_VERSION + '-x64.msi');
  fs.writeFileSync(msi, crypto.randomBytes(12000));
  return { dir, msi };
}

test('keygen: يكتب المفتاح الخاص ويطبع المفتاح العام فقط', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-key-'));
  const keyPath = path.join(dir, 'signing.pem');
  const r = node(['tools/update/keygen.mjs', '--out', keyPath]);
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(fs.existsSync(keyPath), true, 'ملف المفتاح الخاص أُنشئ');
  assert.doesNotMatch(String(r.stdout), /PRIVATE/, 'المفتاح الخاص لم يُطبع');
  assert.doesNotMatch(String(r.stderr), /PRIVATE/);
  const b64 = (normalizeSubprocessText(r.stdout).match(/^[A-Za-z0-9+/]{43}=$/m) || [])[0];
  assert.ok(b64, 'المفتاح العام مطبوع كـ base64 بطول 44');
  assert.equal(Buffer.from(b64, 'base64').length, 32);
  const pem = fs.readFileSync(keyPath, 'utf8').replace(/\r\n/g,'\n');
  assert.match(pem, /BEGIN PRIVATE KEY/);
  assert.equal(crypto.createPrivateKey(pem).asymmetricKeyType, 'ed25519');
  // لا يُستبدل ملف موجود بلا --force: استبداله يعني فقدان ثقة كل نسخة مثبَّتة
  const again = node(['tools/update/keygen.mjs', '--out', keyPath]);
  assert.notEqual(again.status, 0);
  assert.match(String(again.stderr), /موجود بالفعل/);
});

test('make-manifest: يكتب مانيفست بالشكل المطلوب وتوقيعًا منفصلًا، ويقبله التشغيل', async () => {
  const { dir, msi } = workspace();
  const keyPath = path.join(dir, 'signing.pem');
  const gen = node(['tools/update/keygen.mjs', '--out', keyPath]);
  assert.equal(gen.status, 0, String(gen.stderr));
  // المفتاح العام من نفس زوج المفاتيح الذي سيوقّع — لا زوج آخر
  const pub = (normalizeSubprocessText(gen.stdout).match(/^[A-Za-z0-9+/]{43}=$/m) || [])[0];
  assert.ok(pub, 'المفتاح العام مطبوع');

  // 1.1.97: isolate from the real registration — gate must pass empty AND registered
  const dt = path.join(dir, 'deploy-target.json');
  fs.writeFileSync(dt, JSON.stringify({ feedHosts: ['updates.example.test'], publicKey: pub,
    announceHosts: ['updates.example.test'], announcePublicKey: pub }), 'utf8');
  const r = node(['tools/update/make-manifest.mjs', '--installer', msi, '--version', NEXT_VERSION, '--feed-url', FEED, '--out-dir', dir, '--key-file', keyPath, '--deploy-target', dt]);
  assert.equal(r.status, 0, String(r.stderr));
  assert.doesNotMatch(String(r.stdout), /PRIVATE/, 'المفتاح الخاص لم يُطبع');

  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/\r\n/g,'\n'));
  const sig = fs.readFileSync(path.join(dir, 'manifest.json.sig'), 'utf8').replace(/\r\n/g,'\n').trim();

  assert.deepEqual(Object.keys(manifest).sort(), ['issuedAt', 'sha256', 'signature', 'size', 'url', 'version']);
  assert.equal(manifest.version, NEXT_VERSION);
  assert.equal(manifest.sha256, crypto.createHash('sha256').update(fs.readFileSync(msi)).digest('hex'), 'البصمة على البايتات الحقيقية');
  assert.equal(manifest.size, fs.statSync(msi).size, 'الحجم هو عدد البايتات الحقيقي');
  assert.equal(manifest.url, 'https://updates.example.test/rikaz/RikazPro-' + NEXT_VERSION + '-x64.msi');
  assert.equal(Buffer.from(manifest.signature, 'base64').length, 64);
  assert.equal(sig, manifest.signature, 'الملف المنفصل هو نفس التوقيع');
  assert.deepEqual(validateManifestShape(manifest), []);

  // الجسر: نفس الدالة المنشورة في index.html يجب أن تتحقق من هذا المانيفست
  const u = createUpdater({ feedUrl: FEED, publicKey: pub });
  const ver = u.api.updateVerify(manifest);
  assert.equal(ver.ok, true, 'كود التحديث المنشور يقبل توقيع الأداة: ' + JSON.stringify(ver));
  assert.equal(u.api.updateSignedText(manifest), canonicalText(manifest), 'النص الموقّع مطابق حرفيًا لدالة التشغيل');

  // والنهاية إلى النهاية: مانيفست الأداة يُعرض للمستخدم كتحديث
  const fetchImpl = makeFetch({ [FEED]: { text: JSON.stringify(manifest) }, [manifest.url]: { bytes: fs.readFileSync(msi) } });
  const live = createUpdater({ feedUrl: FEED, publicKey: pub, fetchImpl });
  const tick = await live.api.updateTick('test');
  assert.equal(tick.status, 'available');
  assert.equal(live.view().offeredVersion, NEXT_VERSION);
  const agreed = await live.api.updateAgree();
  assert.equal(agreed.status, 'applied');
  assert.equal(live.view().installed, true);
});

test('make-manifest يرفض المدخلات الخطأ بدل إنتاج مانيفست معطوب', () => {
  const { dir, msi } = workspace();
  const keyPath = path.join(dir, 'signing.pem');
  assert.equal(node(['tools/update/keygen.mjs', '--out', keyPath]).status, 0);
  const base = ['tools/update/make-manifest.mjs', '--installer', msi, '--feed-url', FEED, '--out-dir', dir, '--key-file', keyPath];

  const badVersion = node([...base, '--version', '1.1']);
  assert.notEqual(badVersion.status, 0);
  assert.match(String(badVersion.stderr), /ثلاثة أجزاء/);

  const httpFeed = node(['tools/update/make-manifest.mjs', '--installer', msi, '--version', NEXT_VERSION, '--feed-url', 'http://updates.example.test/manifest.json', '--out-dir', dir, '--key-file', keyPath]);
  assert.notEqual(httpFeed.status, 0);
  assert.match(String(httpFeed.stderr), /https/);

  const zip = path.join(dir, 'RikazPro-' + NEXT_VERSION + '-x64.zip');
  fs.writeFileSync(zip, crypto.randomBytes(100));
  const badExt = node(['tools/update/make-manifest.mjs', '--installer', zip, '--version', NEXT_VERSION, '--feed-url', FEED, '--out-dir', dir, '--key-file', keyPath]);
  assert.notEqual(badExt.status, 0);
  assert.match(String(badExt.stderr), /\.msi|\.exe/);

  const noInstaller = node(['tools/update/make-manifest.mjs', '--installer', path.join(dir, 'nope.msi'), '--version', NEXT_VERSION, '--feed-url', FEED, '--out-dir', dir, '--key-file', keyPath]);
  assert.notEqual(noInstaller.status, 0);
  assert.match(String(noInstaller.stderr), /غير موجود/);

  const env = { ...process.env };
  delete env.RIKAZ_UPDATE_PRIVATE_KEY;
  const noKey = spawnSync(process.execPath, ['tools/update/make-manifest.mjs', '--installer', msi, '--version', NEXT_VERSION, '--feed-url', FEED, '--out-dir', dir], { cwd: APP, env, encoding: 'utf8' });
  assert.notEqual(noKey.status, 0);
  assert.match(String(noKey.stderr), /لا مفتاح خاص/);
  assert.equal(fs.existsSync(path.join(dir, 'manifest.json')), false, 'لا مانيفست ناتج من محاولة فاشلة');
});

test('make-manifest يرفض المفتاح من متغيّر بيئة: التوقيع محلي بملف فقط', () => {
  const { dir, msi } = workspace();
  const keyPath = path.join(dir, 'signing.pem');
  assert.equal(node(['tools/update/keygen.mjs', '--out', keyPath]).status, 0);
  const pem = fs.readFileSync(keyPath, 'utf8').replace(/\r\n/g,'\n');
  const r = spawnSync(process.execPath, ['tools/update/make-manifest.mjs', '--installer', msi, '--version', NEXT_VERSION, '--feed-url', FEED, '--out-dir', path.join(dir, 'out')], {
    cwd: APP,
    env: { ...process.env, RIKAZ_UPDATE_PRIVATE_KEY: Buffer.from(pem, 'utf8').toString('base64') },
    encoding: 'utf8',
  });
  assert.notEqual(r.status, 0, 'مفتاح البيئة مرفوض ولو كان صحيحًا');
  assert.match(String(r.stderr), /التوقيع محلي فقط/);
  assert.equal(fs.existsSync(path.join(dir, 'out', 'manifest.json')), false);
  const body = pem.split('\n').filter((l) => l && l.indexOf('-----') !== 0).join('');
  assert.equal((String(r.stdout) + String(r.stderr)).indexOf(body.slice(0, 40)), -1);
});
