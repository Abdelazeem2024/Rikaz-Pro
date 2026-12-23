// tests/updater/e2e-runtime.mjs — يشغّل كود التحديث من نسخة dist المحقونة فعلًا،
// بمانيفست أنتجته الأداة، ويتحقق من النتيجة التي يراها المستخدم.
//   node tests/updater/e2e-runtime.mjs <dist-dir> <manifest.json> <installer>
// يطبع JSON بسطر واحد ويخرج بالكود 1 لو النتيجة غير المتوقّعة.
import fs from 'node:fs';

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

const u = createUpdater({ fetchImpl });
feedUrl = u.api.UPDATE_CONFIG.feedUrl;

const tick = await u.api.updateTick('e2e');
const agree = tick.status === 'available' ? await u.api.updateAgree() : { status: 'not-offered' };
const out = {
  feedUrl,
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
