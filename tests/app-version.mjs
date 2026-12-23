// tests/app-version.mjs — single source for version-relative tests.
// APP_VERSION is read from index.html (the one place it is edited); NEXT/PREV
// are derived, so a version bump can never strand a test offering an update
// that is no longer newer than the app (the 1.1.97 download-cap failure:
// manifest hardcoded 1.1.77 <= app 1.1.97, page said «current»).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const m = html.match(/const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)';/);
if (!m) throw new Error('app-version: APP_VERSION not found in index.html');
export const APP_VERSION = m[1];
export function bumpVersion(v, delta) {
  const p = v.split('.').map(Number);
  p[2] += delta;
  if (p[2] < 0) { p[1] -= 1; p[2] = 99; }
  return p.join('.');
}
export const NEXT_VERSION = bumpVersion(APP_VERSION, 1);
export const PREV_VERSION = bumpVersion(APP_VERSION, -1);
