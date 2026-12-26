#!/usr/bin/env node
// tools/check-identity.mjs — packaging gate (N-30): ARCHIVE-IDENTITY.txt is generated
// from the shipped bytes at cut time and never hand-edited. This gate fails the cut if
// the identity is stale (version or index.html sha256 disagree with the tree), so an
// archive can never ship describing an older tree. Run after regenerating identity,
// before zipping:  node tools/check-identity.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const version = (indexHtml.match(/APP_VERSION\s*=\s*'([^']+)'/) || [])[1];
const sha = crypto.createHash('sha256').update(indexHtml).digest('hex');
const identity = fs.readFileSync(path.join(ROOT, 'ARCHIVE-IDENTITY.txt'), 'utf8').replace(/\r\n/g,'\n');

const problems = [];
if (!version) problems.push('APP_VERSION not found in index.html');
if (!new RegExp('^version:\\s*' + String(version).replace(/\./g, '\\.') + '\\s*$', 'm').test(identity))
  problems.push(`identity version is stale (tree is ${version}) — regenerate at cut, do not hand-edit`);
if (!identity.includes('index.html sha256:') || !identity.includes(sha))
  problems.push('identity index.html sha256 is stale — regenerate at cut, do not hand-edit');
// EXT-180: verify EVERY hash line, not only index.html
for (const rel of ['license.cjs','src-tauri/src/main.rs','src-tauri/tauri.conf.json']) {
  const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g,'\n')).digest('hex');
  if (!identity.includes(h)) problems.push(`identity ${rel} sha256 is stale — regenerate at cut, do not hand-edit`);
}

const gateLine = (identity.match(/^Gate:.*$/m) || [''])[0];
if (!/cases [0-9]/.test(gateLine) || !/anchors \d+\/\d+/.test(gateLine))
  problems.push('identity Gate line must record cases + anchors results, not npm alone — regenerate with --cases/--anchors');
if (problems.length) {
  console.error('IDENTITY GATE FAILED:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log(`identity ok: version ${version}, index.html sha256 ${sha.slice(0, 12)}…`);
