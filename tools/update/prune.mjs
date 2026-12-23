#!/usr/bin/env node
// tools/update/prune.mjs — تنظيف آخر تحديثين وآخر إعلانين في مجلد النشر المحلي.
//   node tools/update/prune.mjs --dir C:\rikaz-updates          (عرض فقط)
//   node tools/update/prune.mjs --dir C:\rikaz-updates --apply  (حذف فعلي)
// لا يحذف manifest.json ولا announcements.json أبدًا. شغّله فقط بعد نشر الجديد
// واختباره — لا تحذف الحالي/الاحتياطي قبل أن يعمل الجديد.
import fs from 'node:fs';
import path from 'node:path';

function die(msg) { console.error('❌ ' + msg); process.exit(1); }
const argv = process.argv.slice(2);
const dirIdx = argv.indexOf('--dir');
if (dirIdx < 0 || !argv[dirIdx + 1]) die('الوسيط --dir مطلوب');
const dir = path.resolve(argv[dirIdx + 1]);
const apply = argv.includes('--apply');
if (!fs.existsSync(dir)) die('المجلد غير موجود: ' + dir);

export function pruneKeepLastTwo(names) {
  const list = (names || []).map(String);
  const ver = (n) => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(n); return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0]; };
  const cmp = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return b.localeCompare(a); };
  // NEW184-B3: pinned to the shipped edition (light MSI); full/exe never
  // evict the light rollback and are never deleted by this rule.
  const installers = list.filter((n) => /^RikazPro-\d+\.\d+\.\d+-x64-light\.msi$/i.test(n)).sort(cmp);
  const anns = list.filter((n) => /^ann-.+\.(json|png|jpg|jpeg|webp)$/i.test(n)).sort((a, b) => b.localeCompare(a));
  const annJson = anns.filter((n) => /\.json$/i.test(n));
  const keepStems = new Set(annJson.slice(0, 2).map((n) => n.replace(/\.json$/i, '')));
  const remove = [...installers.slice(2),
    ...anns.filter((n) => !keepStems.has(n.replace(/\.(json|png|jpg|jpeg|webp)$/i, '')))];
  return { keep: list.filter((n) => !remove.includes(n)), remove };
}

const names = fs.readdirSync(dir);
const { keep, remove } = pruneKeepLastTwo(names);
console.log('يبقى: ' + (keep.join('، ') || 'لا شيء'));
console.log('يُحذف: ' + (remove.join('، ') || 'لا شيء'));
if (!apply) { console.log('عرض فقط — أضف --apply للحذف الفعلي بعد اختبار الجديد.'); process.exit(0); }
for (const n of remove) fs.rmSync(path.join(dir, n));
console.log('✅ حُذف ' + remove.length + ' ملفًا قديمًا؛ بقي آخر تحديثين وآخر إعلانين.');
