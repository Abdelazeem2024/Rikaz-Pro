// tests/updater/e2e-build.test.mjs — السلسلة كاملة على نسخة dist حقيقية:
// keygen ← copy-dist --release (حقن) ← make-manifest (توقيع) ← كود التحديث المحقون
// يقبل المانيفست ويعرض التحديث ويثبّته. أي حلقة ناقصة تُسقِط هذا الاختبار.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { APP } from './harness.mjs';
import { normalizeSubprocessText, splitSubprocessLines } from '../subprocess-lines.mjs';

const FEED = 'https://updates.example.test/rikaz/manifest.json';

function node(args, opts) {
  return spawnSync(process.execPath, args, { cwd: APP, encoding: 'utf8', ...(opts || {}) });
}

test('السلسلة كاملة: حقن البناء ⇒ مانيفست الأداة ⇒ تشغيل يقبل ويعرض ويثبّت', () => {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-e2e-'));
  // copy-dist.js --release بيقرأ src-tauri/tauri.conf.json (ProductVersion، R-034) — من غيره البناء
  // في الشجرة المؤقتة بيقف على ENOENT قبل ما يوصل لسلسلة الحقن اللي الاختبار بيقيسها.
  for (const item of ['index.html', 'loading.html', 'loading.css', 'license.cjs', 'fonts', 'tools', 'copy-dist.js', 'src-tauri/tauri.conf.json']) {
    const dst = path.join(tree, item);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(path.join(APP, item), dst, { recursive: true });
  }

  const keyPath = path.join(tree, 'keys', 'signing.pem');
  const gen = node(['tools/update/keygen.mjs', '--out', keyPath]);
  assert.equal(gen.status, 0, String(gen.stderr));
  const pub = (normalizeSubprocessText(gen.stdout).match(/^[A-Za-z0-9+/]{43}=$/m) || [])[0];
  assert.ok(pub, 'المفتاح العام مطبوع');
  // R-035: a release build must match tools/update/deploy-target.json, and the project's own file is empty on
  // purpose until the owner fills it in with review. This test is about the chain - build, manifest, update code -
  // not about the gate, which has its own tests. So it seeds the deploy target it is building for: the same host
  // and the same key it passes on the command line. Without this the test asserts the pre-R-035 behaviour, a
  // release build succeeding with any https host.
  // R-006: release requires the announce pair too; seed a throwaway announce key.
  const annKeyPath = path.join(tree, 'keys', 'announce.pem');
  const annGen = node(['tools/update/keygen.mjs', '--out', annKeyPath, '--label', 'announce']);
  assert.equal(annGen.status, 0, String(annGen.stderr));
  assert.match(String(annGen.stdout), /RIKAZ_ANNOUNCE_PUBLIC_KEY/);
  const annPub = (normalizeSubprocessText(annGen.stdout).match(/^[A-Za-z0-9+/]{43}=$/m) || [])[0];
  fs.writeFileSync(path.join(tree, 'tools', 'update', 'deploy-target.json'),
    JSON.stringify({ feedHosts: ['updates.example.test'], publicKey: pub,
      announceHosts: ['ann.example.test'], announcePublicKey: annPub }, null, 2), 'utf8');

  const built = spawnSync(process.execPath, ['copy-dist.js', '--release'], {
    cwd: tree,
    env: { ...process.env, RIKAZ_UPDATE_FEED_URL: FEED, RIKAZ_UPDATE_PUBLIC_KEY: pub,
      RIKAZ_ANNOUNCE_URL: 'https://ann.example.test/rikaz/announcements.json',
      RIKAZ_ANNOUNCE_PUBLIC_KEY: annPub },
    encoding: 'utf8',
  });
  assert.equal(built.status, 0, String(built.stderr));

  const current = fs.readFileSync(path.join(tree, 'index.html'),'utf8').replace(/\r\n/g,'\n').match(/const APP_VERSION = '([0-9.]+)';/)[1];
  const parts=current.split('.').map(Number); parts[2]++;
  const offered=parts.join('.');
  const outDir = path.join(tree, 'update-out');
  fs.mkdirSync(outDir, { recursive: true });
  const msi = path.join(outDir, `RikazPro-${offered}-x64.msi`);
  fs.writeFileSync(msi, crypto.randomBytes(15000));

  const signed = node(['tools/update/make-manifest.mjs', '--installer', msi, '--version', offered, '--feed-url', FEED, '--out-dir', outDir, '--key-file', keyPath,
    '--deploy-target', path.join(tree, 'tools', 'update', 'deploy-target.json')]); // 1.1.97 isolation
  assert.equal(signed.status, 0, String(signed.stderr));

  const run = node(['tests/updater/e2e-runtime.mjs', path.join(tree, 'dist'), path.join(outDir, 'manifest.json'), msi]);
  assert.equal(run.status, 0, String(run.stdout) + String(run.stderr));
  const result = JSON.parse(splitSubprocessLines(run.stdout).pop());
  assert.equal(result.feedUrl, FEED, 'النسخة المبنية تحمل قناة التحديث من البناء');
  assert.equal(result.publicKeyBytes, 32);
  assert.equal(result.tick, 'available');
  assert.equal(result.offeredVersion, offered);
  assert.equal(result.agree, 'applied');
  assert.equal(result.installed, true);
});
