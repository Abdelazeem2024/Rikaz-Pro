// tests/updater/e2e-runtime.mjs — يشغّل كود التحديث من نسخة dist المحقونة فعلًا،
// بمانيفست أنتجته الأداة، ويتحقق من النتيجة التي يراها المستخدم.
//   node tests/updater/e2e-runtime.mjs <dist-dir> <manifest.json> <installer>
// يطبع JSON بسطر واحد ويخرج بالكود 1 لو النتيجة غير المتوقّعة.
import fs from 'node:fs';
import path from 'node:path';

const [distDir, manifestPath, installerPath] = process.argv.slice(2);
if (!distDir || !manifestPath || !installerPath) {
  console.error('الاستخدام: e2e-runtime.mjs <dist-dir> <manifest.json> <installer>');
  process.exit(2);
}
process.env.RIKAZ_APP = distDir;

const { createUpdater } = await import('./harness.mjs');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/\r\n/g,'\n'));
const bytes = fs.readFileSync(installerPath);
let feedUrl = '';

const fetchImpl = async (url) => {
  const key = String(url);
  if (key === feedUrl) return { ok: true, status: 200, text: async () => JSON.stringify(manifest), body: null };
  if (key === manifest.url) {
    return {
      ok: true,
      status: 200,
      text: async () => '',
      body: {
        getReader() {
          let off = 0;
          return {
            read: async () => {
              if (off >= bytes.length) return { done: true, value: undefined };
              const end = Math.min(off + 4096, bytes.length);
              const value = new Uint8Array(bytes.subarray(off, end));
              off = end;
              return { done: false, value };
            },
          };
        },
      },
    };
  }
  return { ok: false, status: 404, text: async () => '', body: null };
};

// The running version is the dist's own APP_VERSION, never the tree's: the
// Windows job bumps the tree to the newer version before this step, so the
// harness default (tree index.html) equalled the manifest and tick said
// 'current' (CI 1.2.0). Read it from the artifact under test.
let distVersion = null;
for (const f of ['app.js', 'index.html']) {
  const fp = path.join(distDir, f);
  if (!fs.existsSync(fp)) continue;
  const m = fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n').match(/^const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)';$/m);
  if (m) { distVersion = m[1]; break; }
}
if (!distVersion) { console.error('e2e-runtime: APP_VERSION not found in dist'); process.exit(2); }
if (!(distVersion.split('.').map(Number).join('.') !== manifest.version)) { console.error('e2e-runtime: dist version equals manifest'); process.exit(2); }
const u = createUpdater({ fetchImpl, appVersion: distVersion });
feedUrl = u.api.UPDATE_CONFIG.feedUrl;

const tick = await u.api.updateTick('e2e');
const agree = tick.status === 'available' ? await u.api.updateAgree() : { status: 'not-offered' };
const out = {
  feedUrl,
  appVersion: distVersion,
  manifestVersion: manifest.version,
  publicKeyBytes: Buffer.from(u.api.UPDATE_CONFIG.publicKey, 'base64').length,
  tick: tick.status,
  agree: agree.status,
  offeredVersion: u.view().offeredVersion,
  installed: u.view().installed,
};

console.log(JSON.stringify(out));

const ok = out.feedUrl && out.publicKeyBytes === 32 && out.tick === 'available'
  && out.agree === 'applied' && out.offeredVersion === manifest.version && out.installed === true;
if (!ok) {
  console.error('❌ السلسلة لم تكتمل كما يتوقعها المستخدم');
  process.exit(1);
}
