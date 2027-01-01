// نسخ ملف الواجهة إلى dist مع BOM لضمان ظهور العربية صح في WebView2
// + دمج ملف الترخيص license.cjs داخل الواجهة كما هو بدون أي تعديل عليه
const fs = require('fs');
const path = require('path');
const { applyUpdateConfig, validateUpdateConfig } = require('./tools/update/build-config.cjs');

// ── قناة التحديث: تُحقن هنا فقط، ولا تُكتب باليد في index.html ────────────────
// --release          : قيم التحديث فقط مطلوبة من متغيّرات البناء؛ أي نقص يوقف البناء،
//                      وأي RIKAZ_ANNOUNCE_* حاضرة توقفه باسمها (updates-only، قرار المالك 2027-01-02).
// --feed-url= --public-key= : قناة صريحة لبناء محلي (اختياري، وبإرادة المطوّر).
// بدون أي منهما     : لا حقن، والنسخة تبقى unconfigured (لا فحص ولا تنزيل).
function readUpdateConfig(argv, env) {
  const flag = (name) => {
    const hit = argv.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
    if (!hit) return undefined;
    const eq = hit.indexOf('=');
    return eq < 0 ? true : hit.slice(eq + 1);
  };
  const unknown = argv.filter((a) => a.startsWith('--') && !/^--(release|feed-url|public-key)(=|$)/.test(a));
  if (unknown.length) throw new Error('أعلام غير معروفة: ' + unknown.join(' '));
  if (flag('release') !== undefined) {
    return {
      configured: true,
      cfg: validateUpdateConfig(
        { feedUrl: env.RIKAZ_UPDATE_FEED_URL || '', publicKey: env.RIKAZ_UPDATE_PUBLIC_KEY || '',
          announceUrl: env.RIKAZ_ANNOUNCE_URL || '', announcePublicKey: env.RIKAZ_ANNOUNCE_PUBLIC_KEY || '' },
        { required: true, source: 'بيئة البناء', release: true }
      ),
    };
  }
  const feedUrl = flag('feed-url');
  const publicKey = flag('public-key');
  if (feedUrl === undefined && publicKey === undefined) return { configured: false, cfg: { feedUrl: '', publicKey: '', announceUrl: '', announcePublicKey: '' } };
  return {
    configured: true,
    cfg: validateUpdateConfig(
      { feedUrl: feedUrl === true ? '' : String(feedUrl || ''), publicKey: publicKey === true ? '' : String(publicKey || '') },
      { required: true, source: 'أعلام سطر الأوامر', release: false }
    ),
  };
}

// ── Stage 1: the page's inline script becomes a file, and the licence module stops needing eval ──
// Each replacement is anchored on an exact string and refuses to run if the anchor is not there exactly
// once. A silent no-op here would ship a page that looks fine and dies under the policy.
const APP_SCRIPT_OPEN_RE = /<script>\r?\n/; // CRLF-safe: GitHub web upload may convert line endings
const LICENCE_CALL =
  "    new Function('require','module','exports','Buffer',source)(requireShim,module,module.exports,Buf);";
const LICENCE_CALL_REPLACEMENT =
  "    const f=window.__RIKAZ_LIC_FACTORY;\n" +
  "    if(!f) throw new Error('ملف الترخيص غير محمّل في هذه النسخة');\n" +
  '    f(requireShim,module,module.exports,Buf);';

function externalizeScripts(html, licenceSource) {
  const matches = [...html.matchAll(new RegExp(APP_SCRIPT_OPEN_RE.source, 'g'))];
  const last = matches[matches.length - 1];
  if (!last) throw new Error('لم أجد كتلة السكربت الرئيسية في index.html');
  const openAt = last.index;
  const bodyStart = openAt + last[0].length;
  const closeAt = html.indexOf('</script>', bodyStart);
  if (closeAt < 0) throw new Error('كتلة السكربت الرئيسية بلا إغلاق');
  const body = html.slice(bodyStart, closeAt);
  if (matches.some((m) => m.index > openAt)) {
    throw new Error('أكثر من كتلة سكربت واحدة بعد نقطة القطع — التحويل يرفض التخمين');
  }
  const hits = body.split(LICENCE_CALL).length - 1;
  if (hits !== 1) {
    throw new Error(
      'موضع new Function في محمّل الترخيص تغيّر (وجدته ' + hits + ' مرة). حدِّث LICENCE_CALL في copy-dist.js.'
    );
  }
  const app = body.replace(LICENCE_CALL, LICENCE_CALL_REPLACEMENT);
  const htmlOut =
    html.slice(0, openAt) +
    '<script src="license-module.js"></script>\n<script src="app.js"></script>' +
    html.slice(closeAt + '</script>'.length);
  const license =
    '// تُولَّد من license.cjs وقت البناء: وحدة تُبنى بدالة عادية، بلا new Function وبلا eval.\n' +
    'window.__RIKAZ_LIC_FACTORY=function(require,module,exports,Buffer){\n' +
    licenceSource +
    '\n};\n';
  return { html: htmlOut, app, license };
}

const distDir = path.join(__dirname, 'dist');
if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });

// BOM = Byte Order Mark — يُجبر WebView2 على قراءة الملف كـ UTF-8
const BOM = '\uFEFF';
let content = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/\r\n/g,'\n');

// ── دمج ملف الترخيص (license.cjs) ─────────────────────────────
// لو الملف ناقص نوقف البناء فوراً برسالة واضحة، بدل ما نُخرج برنامجاً لا يمكن تفعيله
const licPath = path.join(__dirname, 'license.cjs');
if (!fs.existsSync(licPath)) {
  console.error('❌ ملف license.cjs غير موجود بجانب index.html — ضعه في جذر المشروع ثم أعد البناء.');
  process.exit(1);
}
const licSource = fs.readFileSync(licPath, 'utf8').replace(/\r\n/g,'\n');
if (/<\/script/i.test(licSource) || licSource.includes('<!--')) {
  console.error('❌ ملف license.cjs يحتوي على نص غير مسموح داخل الصفحة (</script أو <!--).');
  process.exit(1);
}
const MARK = '/*__LICENSE_FILE__*/';
if (content.split(MARK).length !== 2) {
  console.error('❌ علامة دمج الترخيص غير موجودة (أو مكررة) في index.html.');
  process.exit(1);
}
content = content.replace(MARK, () => licSource); // دالة بدل نص: حتى لا تُفسَّر رموز $ داخل الملف

// حقن قناة التحديث في نسخة dist فقط — index.html المصدر يبقى بلا قيم دائمًا
let upd = { configured: false, cfg: { feedUrl: '', publicKey: '', announceUrl: '', announcePublicKey: '' } };
try {
  upd = readUpdateConfig(process.argv.slice(2), process.env);
  content = applyUpdateConfig(content, upd.cfg);
} catch (e) {
  console.error('❌ إعداد التحديث: ' + String(e && e.message || e));
  console.error('   البناء موقوف — لا تُنتَج نسخة بقناة تحديث ناقصة أو غير صالحة.');
  process.exit(1);
}

// ── R-074 Stage 1: no inline script, no code built from a string ─────────────────────────────
// The page ships one large inline <script> and loads the licence module with new Function. Neither can
// survive a policy without 'unsafe-inline' and 'unsafe-eval', and neither can be fixed in tauri.conf.json
// alone. Both are moved here, at build time, so index.html itself is untouched:
//   * the app script becomes dist/app.js, loaded with <script src>
//   * license.cjs becomes dist/license-module.js, a real script that defines a factory function, and the
//     shim's one new Function call is replaced by a call to that factory - same requireShim, same Buf,
//     no eval
// Stage 2 landed in the page itself: zero inline handler attributes (delegated listeners), so the
// policy carries script-src-attr 'none'. style-src still needs 'unsafe-inline' for inline styles —
// that split remainder is named in tools/update/csp.cjs.
let staged;
try {
  staged = externalizeScripts(content, licSource);
} catch (e) {
  console.error('❌ تحضير السكربت: ' + String(e && e.message || e));
  console.error('   البناء موقوف — لا تُنتَج نسخة بمحرك قديم أو بسكربت مضمَّن.');
  process.exit(1);
}
content = staged.html;
// R-074: style blocks become dist/app.css so style-src-elem 'self' holds.
const _cssBlocks=[];
content=content.replace(/<style>([\s\S]*?)<\/style>/g,(m,css)=>{_cssBlocks.push(css);return '';});
if(!_cssBlocks.length) throw new Error('لم أجد كتل أنماط لاستخراجها');
content=content.replace('</head>','<link rel="stylesheet" href="app.css"></head>');
const _appCss=_cssBlocks.join('\n');

// NEW184-B5: loading window under the same CSP — no inline style/script.
const _loadingHtml=fs.readFileSync(path.join(__dirname,'loading.html'),'utf8').replace(/\r\n/g,'\n');
const _loadingCss=fs.readFileSync(path.join(__dirname,'loading.css'),'utf8').replace(/\r\n/g,'\n');
if(/<style|<script|\sstyle=/i.test(_loadingHtml)){
  console.error('❌ loading.html فيه style/script مضمّن — سياسة CSP تمنعه. استخدم loading.css.');
  process.exit(1);
}
fs.writeFileSync(path.join(distDir, 'index.html'), BOM + content, 'utf8');
fs.writeFileSync(path.join(distDir, 'app.js'), staged.app, 'utf8');
fs.writeFileSync(path.join(distDir, 'app.css'), _appCss, 'utf8');
fs.writeFileSync(path.join(distDir, 'license-module.js'), staged.license, 'utf8');
fs.writeFileSync(path.join(distDir, 'loading.html'), _loadingHtml, 'utf8');
fs.writeFileSync(path.join(distDir, 'loading.css'), _loadingCss, 'utf8');
// R-091 + NEW184-B2 build seal: build.rs verifies EVERY shipped dist file
// against these hashes plus the version, so a stale/tampered dist cannot ship.
{
  const crypto=require('crypto');
  const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
  const mode=process.argv.slice(2).indexOf('--release')>=0?'release':(upd.configured?'local':'test');
  fs.writeFileSync(path.join(distDir,'.rikaz-build.json'),JSON.stringify({
    mode, version:(staged.app.match(/APP_VERSION\s*=\s*'([^']+)'/)||[])[1]||'',
    appJsSha256:sha(staged.app), indexSha256:sha(content),
    licenseSha256:sha(staged.license), cssSha256:sha(_appCss),
    loadingSha256:sha(_loadingHtml), loadingCssSha256:sha(_loadingCss),
    feedHost:(()=>{try{return new URL(upd.cfg.feedUrl).host;}catch(e){return '';}})()
  },null,2),'utf8');
}

// ── سياسة الأمان تُبنى من قناة هذا البناء، لا تُكتب بيد ──────────────────────────────────────
// connect-src لازم يسمّي المضيف الذي يجلب منه التحديث. مضيف الإصدار في deploy-target.json، ومضيف البناء
// المحلي هو loopback. لو تعذّر تسمية المضيف يتوقف البناء بدل أن يُنتج سياسة تمنع التحديث نفسه.
try {
  const cspMod = require('./tools/update/csp.cjs');
  const policy = cspMod.buildCsp({
    feedUrl: upd.cfg.feedUrl,
    announceUrl: upd.cfg.announceUrl,
    release: process.argv.slice(2).indexOf('--release') >= 0,
    target: cspMod.deployTarget(),
  });
  cspMod.stamp(path.join(__dirname, 'src-tauri', 'tauri.conf.json'), policy);
  console.log('✅ سياسة الأمان: ' + policy);
} catch (e) {
  console.error('❌ سياسة الأمان: ' + String(e && e.message || e));
  console.error('   البناء موقوف — لا تُنتَج نسخة بقناة تحديث لا تسمح بها سياستها.');
  process.exit(1);
}

// F9: الخطوط المحلية تُنسخ مع الواجهة، وإلا فتح dist/index.html بلا خط عربي
const fontsSrc = path.join(__dirname, 'fonts');
const fontsDst = path.join(distDir, 'fonts');
if (fs.existsSync(fontsSrc)) {
  fs.mkdirSync(fontsDst, { recursive: true });
  for (const f of fs.readdirSync(fontsSrc)) {
    fs.copyFileSync(path.join(fontsSrc, f), path.join(fontsDst, f));
  }
  console.log('✅ تم نسخ الخطوط المحلية إلى dist/fonts');
} else {
  console.error('❌ مجلد fonts/ غير موجود — الخط العربي لن يظهر في الطباعة.');
  process.exit(1);
}

console.log('✅ تم نسخ index.html إلى dist/ مع UTF-8 BOM');
if (upd.configured) {
  console.log('✅ قناة التحديث محقونة في هذه النسخة: ' + upd.cfg.feedUrl);
  if (process.argv.slice(2).indexOf('--release') < 0) {
    console.log('⚠️  نسخة محلية موصولة بقناة تحديث (أعلام صريحة) — ليست نسخة إصدار.');
  }
} else {
  console.log('ℹ️  لا قناة تحديث في هذه النسخة: UPDATE_CONFIG فاضي، وupdateTick سيرجع unconfigured (لا فحص ولا تنزيل).');
}
console.log('✅ تم دمج ملف الترخيص license.cjs داخل الواجهة (' + licSource.length + ' حرف)');
