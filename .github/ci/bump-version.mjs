// .github/ci/bump-version.mjs <x.y.z> — rewrites APP_VERSION in index.html on the runner's working copy.
//
// It exists for one job only: the acceptance job builds the tree at its own version, installs it, then needs a
// *second, higher* MSI to install over it. That second number must move the page, because version.mjs stamps the
// installer manifest from APP_VERSION. Nothing here is ever committed: the runner's checkout is thrown away.
import fs from 'node:fs';

const next = String(process.argv[2] || '');
if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(next)) {
  console.error('usage: bump-version.mjs <major.minor.build>');
  process.exit(2);
}

const path = 'index.html';
const html = fs.readFileSync(path, 'utf8').replace(/\r\n/g,'\n');
const re = /const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)';/;
const m = html.match(re);
if (!m) {
  console.error('APP_VERSION غير موجود في index.html');
  process.exit(1);
}
const current = m[1];
if (current === next) {
  console.error('النسخة الحالية هي نفسها المطلوبة: ' + next);
  process.exit(1);
}
const parts = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};
if (parts(next, current) <= 0) {
  console.error('النسخة المطلوبة ليست أعلى من الحالية (' + current + ' → ' + next + ')');
  process.exit(1);
}
fs.writeFileSync(path, html.replace(re, "const APP_VERSION = '" + next + "';"), 'utf8');
console.log(current + ' → ' + next);
