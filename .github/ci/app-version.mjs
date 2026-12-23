// .github/ci/app-version.mjs — prints APP_VERSION from index.html, or exits 1.
// The version is read from the page, never from the environment: version.mjs stamps the three manifests
// from this one value, so a build that read the number from anywhere else could stamp a number the page
// does not carry.
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8').replace(/\r\n/g,'\n');
const m = html.match(/const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)';/);
if (!m) {
  console.error('APP_VERSION غير موجود في index.html');
  process.exit(1);
}
process.stdout.write(m[1]);
