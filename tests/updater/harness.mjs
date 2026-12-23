// tests/updater/harness.mjs — يحمّل كود التحديث الفعلي من index.html داخل سياق vm.
//
// لماذا لا نستورد نسخة من الكود: اختبار نسخة مستنسخة يثبت أن النسخة تعمل، لا أن
// البرنامج يعمل. هنا يُقتطع نص كتلة التحديث وRikazLicShim من index.html كما هو
// ويُنفَّذ، فيصير أي تغيير في الملف المنشور داخل الاختبار تلقائيًا. لو تغيّرت
// علامات الاقتطاع يفشل التحميل بصوت عالٍ بدل ما يمرّ اختبار على كود قديم.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../app-version.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP = process.env.RIKAZ_APP || path.resolve(HERE, '..', '..');

function slice(src, from, to, label) {
  const a = src.indexOf(from);
  if (a < 0) throw new Error('harness: لم أجد بداية «' + label + '» في index.html');
  const b = src.indexOf(to, a + from.length);
  if (b < 0) throw new Error('harness: لم أجد نهاية «' + label + '» في index.html');
  return src.slice(a, b);
}

// R-076: المرساة كانت على القيمة نفسها (const PW_MIN_LEN=6;) — أول ما R-073 رفعها لـ8
// الاقتطاع بقى بيدوّر على نص مش موجود ويقف. المرساة بقت على الاسم، والسطر بيتقري زي ما هو.
function sliceTo(src, from, to, label) {
  const a = src.indexOf(from);
  if (a < 0) throw new Error('harness: لم أجد بداية «' + label + '» في index.html');
  const b = src.indexOf(to, a + from.length);
  if (b < 0) throw new Error('harness: لم أجد نهاية «' + label + '» في index.html — المرساة «' + to + '» مش موجودة');
  if (b <= a) throw new Error('harness: نهاية «' + label + '» قبل بدايتها');
  return src.slice(a, b);
}

export function sources() {
  let html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
  // R-074 Stage 1: في نسخة dist القشرة بتستدعي app.js والسكربت كله (والشيم جواه) في app.js،
  // فقراءة index.html لوحدها كانت بتدوّر على شيم مش موجود فيها. نقرأ السكربت نفسه.
  if (html.indexOf('const RikazLicShim = (function(){') < 0) {
    const appJs = path.join(APP, 'app.js');
    if (fs.existsSync(appJs)) html = fs.readFileSync(appJs, 'utf8').replace(/\r\n/g,'\n');
  }
  // الاقتطاع يتوقف قبل سطر إغلاق الـIIFE، فنعيده هنا (بدونه يصير النص ناقص الأقواس)
  const shim = slice(html, 'const RikazLicShim = (function(){', '\n})();\n', 'RikazLicShim') + '\n})();';
  const block = sliceTo(html, '//  ⬆️ التحديث داخل البرنامج', 'const PW_MIN_LEN=', 'كتلة التحديث');
  const core = slice(html, '/*B67-CORE-START*/', '/*B67-CORE-END*/', 'B67 core');
  for (const need of ['const UPDATE_CONFIG', 'function updateSignedText', 'async function updateTick', 'async function updateDownload']) {
    if (block.indexOf(need) < 0) throw new Error('harness: كتلة التحديث المقتطعة لا تحتوي ' + need);
  }
  for (const need of ['ed25519Verify', 'class Buf']) {
    if (shim.indexOf(need) < 0) throw new Error('harness: نسخة RikazLicShim المقتطعة لا تحتوي ' + need);
  }
  return { shim, block, core, html };
}

// ما يراه المستخدم، مشروعًا من سجل التنبيهات وأوامر Rust التي نُودِيت.
export function view(records) {
  const pushed = records.notifications.filter((n) => n.type === 'push').map((n) => n.item || {});
  const find = (k) => pushed.find((x) => x.key === k) || null;
  const offered = find('update-available');
  const unverified = find('update-unverified');
  const failed = find('update-failed');
  const ver = (t) => (String(t || '').match(/([0-9]+\.[0-9]+\.[0-9]+)/) || [])[1] || null;
  return {
    offeredVersion: offered ? ver(String(offered.title) + ' ' + String(offered.detail || '')) : null,
    offeredTitle: offered ? String(offered.title) : null,
    unverifiedTitle: unverified ? String(unverified.title) : null,
    unverifiedVersion: unverified ? ver(unverified.title) : null,
    failedTitle: failed ? String(failed.title) : null,
    failedDetail: failed ? String(failed.detail) : null,
    installed: !!records.applied,
    notifications: pushed.map((x) => x.key),
  };
}

export function createUpdater(opts) {
  const o = opts || {};
  const { shim, block, core } = sources();
  const records = { notifications: [], toasts: [], invokes: [], settingsWrites: 0, applied: null };
  const files = new Map();
  const state = { settings: { updateLastCheck: 0 } };
  const feed = o.fetchImpl || (async () => ({ ok: false, status: 599, text: async () => '', body: null }));

  const invoke = async (cmd, args) => {
    records.invokes.push({ cmd, args });
    switch (cmd) {
      case 'update_temp_file':
        return 'C:\\updates\\' + String(args.filename);
      case 'update_write_chunk': {
        const cur = files.get(args.path) || Buffer.alloc(0);
        files.set(args.path, Buffer.concat([cur, Buffer.from(String(args.data), 'base64')]));
        return files.get(args.path).length;
      }
      case 'update_abort':
        files.delete(args.path);
        return null;
      case 'update_verify_sha256': {
        const b = files.get(args.path);
        if (!b) throw new Error('ملف التحديث غير موجود');
        return crypto.createHash('sha256').update(b).digest('hex');
      }
      case 'update_apply':
        if (!files.has(args.path)) throw new Error('ملف التحديث غير موجود — لم يُثبَّت شيء');
        records.applied = args.path;
        return null;
      case 'update_cleanup':
        return 0;
      default:
        throw new Error('أمر غير متوقّع في الاختبار: ' + cmd);
    }
  };

  const ctx = vm.createContext({
    console,
    TextEncoder,
    TextDecoder,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    navigator: { onLine: o.onLine !== false },
    C: state,
    APP_VERSION: o.appVersion || APP_VERSION,
    idbPutSettings: async () => { records.settingsWrites += 1; },
    settingsPatch: async (patch) => { Object.assign(state.settings, patch); records.settingsWrites += 1; },
    notifyPush: (item) => { records.notifications.push({ type: 'push', item }); return item && item.key; },
    notifyClose: (key) => { records.notifications.push({ type: 'close', key }); },
    notifyUpdate: (key, patch) => { records.notifications.push({ type: 'update', key, patch }); },
    notifyRead: () => {},
    showToast: (msg) => { records.toasts.push(msg); },
    invoke,
    fetch: (url, init) => feed(url, init),
  });

  const api = vm.runInContext(
    shim + '\n' + core + '\n' + block + '\n;({UPDATE_CONFIG,updateSignedText,updateManifestValid,updateVerify,updateCompare,'
      + 'updateTick,updateCheck,updateAgree,updateDownload,UPD})',
    ctx,
    { filename: 'index.html#updater' }
  );

  if (o.feedUrl !== undefined) api.UPDATE_CONFIG.feedUrl = o.feedUrl;
  if (o.publicKey !== undefined) api.UPDATE_CONFIG.publicKey = o.publicKey;

  return {
    api,
    records,
    files,
    state,
    view: () => view(records),
    resetClock: () => { state.settings.updateLastCheck = 0; },
  };
}

// شبكة مزيفة: نص للـmanifest، أو بايتات تُقرأ على شكل أجزاء للملف.
export function makeFetch(routes) {
  return async (url) => {
    const route = routes[String(url)];
    if (!route) return { ok: false, status: 404, text: async () => '', body: null };
    if (route.error) throw new Error(route.error);
    if (route.bytes) {
      const bytes = Buffer.from(route.bytes);
      const chunk = route.chunkSize || 4096;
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
                const end = Math.min(off + chunk, bytes.length);
                const value = new Uint8Array(bytes.subarray(off, end));
                off = end;
                return { done: false, value };
              },
            };
          },
        },
      };
    }
    return {
      ok: route.ok !== false,
      status: route.status || 200,
      text: async () => String(route.text || ''),
      body: null,
    };
  };
}

export function newSigningKey() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const der = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return { privateKey, publicKeyB64: der.subarray(12).toString('base64') };
}

export function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'rikaz-upd-'));
}
