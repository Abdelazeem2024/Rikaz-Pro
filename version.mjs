// version.mjs — النسخة تُعدَّل في مكان واحد فقط: APP_VERSION داخل index.html.
// هذا الملف ينسخها إلى:
//   src-tauri/tauri.conf.json  (رقم النسخة الذي يقرأه المثبّت وبوابة التحديث)
//   src-tauri/Cargo.toml       (نسخة الحزمة في Rust)
//   package.json               (نسخة الواجهة)
// السبب التقني: Windows Installer لا يرقّي فوق نسخة مثبَّتة إلا لو كان ProductVersion أعلى.
// رقم ثابت = الترقية في المكان تفشل بلا رسالة، أو تُثبِّت نسختين جنبًا إلى جنب.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexHtml = fs.readFileSync(path.join(here, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const m = indexHtml.match(/const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)';/);
if (!m) {
  console.error('❌ APP_VERSION غير موجود في index.html — لا يمكن توليد رقم النسخة.');
  process.exit(1);
}
const version = m[1];
if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
  console.error('❌ رقم النسخة ليس Major.Minor.Build: ' + version);
  process.exit(1);
}
// R-06: MSI ProductVersion field bounds (Windows Installer): major and minor
// are 8-bit (<=255), build is 16-bit (<=65535). A version outside them is
// silently truncated by the installer, so the upgrade comparison breaks.
// Checked before stamping and in --check alike: never stamp an unshippable number.
{
  const [maj, min, bld] = version.split('.').map(Number);
  if (maj > 255 || min > 255 || bld > 65535) {
    console.error('❌ رقم النسخة ' + version + ' خارج حدود MSI ProductVersion (major/minor ≤ 255، build ≤ 65535) — البناء يتوقف.');
    process.exit(1);
  }
}

function stampJson(rel, keyPath) {
  const f = path.join(here, rel);
  const raw = fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n');
  const obj = JSON.parse(raw);
  let o = obj;
  for (const k of keyPath.slice(0, -1)) o = o[k];
  o[keyPath[keyPath.length - 1]] = version;
  fs.writeFileSync(f, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  console.log('✅ ' + rel + ' -> ' + version);
}

function stampCargo(rel) {
  const f = path.join(here, rel);
  const raw = fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n');
  const re = /^version = "([^"]*)"$/m;
  const m = raw.match(re);
  if (!m) {
    console.error('❌ لم أجد سطر version في ' + rel);
    process.exit(1);
  }
  // R-076: السكربت كان بيعتبر «مفيش تغيير» = «مفيش سطر» — والنسخة لو مطابقة أصلاً
  // (Cargo.toml:3 = APP_VERSION) السطر موجود والتغيير صفر، فكان بيطلع خطأ على شجرة سليمة.
  const found = m[1];
  if (found === version) {
    console.log('✅ ' + rel + ' -> ' + version + ' (already ' + found + ')');
  } else {
    fs.writeFileSync(f, raw.replace(re, 'version = "' + version + '"'), 'utf8');
    console.log('✅ ' + rel + ' -> ' + version + ' (was ' + found + ')');
  }
}

// R-034: --check is the gate, not the stamp. The release workflow stamps and then checks, so a build
// cannot ship an installer whose ProductVersion disagrees with APP_VERSION in the page. In check mode
// nothing is written: it only reports and exits non-zero on the first disagreement.
const CHECK = process.argv.includes('--check');
if (CHECK) {
  const read = (rel, get) => {
    try { return get(fs.readFileSync(path.join(here, rel), 'utf8').replace(/\r\n/g,'\n')); }
    catch (e) { return '⚠️ unreadable'; }
  };
  const found = [
    ['src-tauri/tauri.conf.json', read('src-tauri/tauri.conf.json', t => JSON.parse(t).version)],
    ['package.json', read('package.json', t => JSON.parse(t).version)],
    ['package-lock.json', read('package-lock.json', t => JSON.parse(t).version)],
    ['package-lock.json packages[""]', read('package-lock.json', t => (JSON.parse(t).packages['']||{}).version)],
    ['src-tauri/Cargo.toml', read('src-tauri/Cargo.toml', t => (t.match(/^version = "([^"]*)"/m) || [])[1])],
    // NEW184-B3: the lock's own-package version must agree with Cargo.toml
    ['src-tauri/Cargo.lock', read('src-tauri/Cargo.lock', t => (t.match(/name = "rosetta-erp"\nversion = "([^"]*)"/) || [])[1])],
    // 1.3.26: legacy-family UpgradeVersion Maximum is the current version
    // (excluded); a bump that forgets the fragment ships a stale range.
    ['src-tauri/windows/fragments/legacy-upgrade.wxs Maximum', read('src-tauri/windows/fragments/legacy-upgrade.wxs', t => (t.match(/Maximum="([^"]*)"/) || [])[1])],
  ];
  const bad = found.filter(([, v]) => v !== version);
  for (const [rel, v] of found) console.log((v === version ? '✅ ' : '❌ ') + rel + ': ' + v + (v === version ? '' : ' ≠ ' + version));
  if (bad.length) {
    console.error('❌ النسخة في ' + bad.map(b => b[0]).join('، ') + ' لا تطابق APP_VERSION (' + version + ') — البناء يتوقف.');
    process.exit(1);
  }
  console.log('✅ كل الملفات تحمل ' + version);
  process.exit(0);
}

stampJson('src-tauri/tauri.conf.json', ['version']);
stampJson('package.json', ['version']);
stampJson('package-lock.json', ['version']);
stampJson('package-lock.json', ['packages', '', 'version']);
stampCargo('src-tauri/Cargo.toml');
// NEW184-B3: keep Cargo.lock's rosetta-erp entry in step (no cargo needed for a bump)
{
  const f = path.join(here, 'src-tauri/Cargo.lock');
  const raw = fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n');
  const re = /(name = "rosetta-erp"\nversion = ")[^"]*(")/;
  if (!re.test(raw)) { console.error('❌ لم أجد rosetta-erp في Cargo.lock'); process.exit(1); }
  fs.writeFileSync(f, raw.replace(re, '$1' + version + '$2'), 'utf8');
  console.log('✅ src-tauri/Cargo.lock -> ' + version);
}
// 1.3.26: stamp the legacy-family fragment Maximum with the same version.
{
  const f = path.join(here, 'src-tauri/windows/fragments/legacy-upgrade.wxs');
  const raw = fs.readFileSync(f, 'utf8').replace(/\r\n/g,'\n');
  const re = /(Maximum=")[^"]*(")/;
  if (!re.test(raw)) { console.error('❌ لم أجد Maximum في legacy-upgrade.wxs'); process.exit(1); }
  fs.writeFileSync(f, raw.replace(re, '$1' + version + '$2'), 'utf8');
  console.log('✅ src-tauri/windows/fragments/legacy-upgrade.wxs Maximum -> ' + version);
}
console.log('الإصدار المستخدم في كل مكان: ' + version);
