#!/usr/bin/env node
// tools/regen-identity.mjs — regenerate ARCHIVE-IDENTITY.txt hash/gate
// lines from the shipped bytes (never hand-edit hashes). Owner-note
// history is preserved; superseded lines are corrected here, by name.
// Usage: node tools/regen-identity.mjs --gate=458/458 --cases=376/376 --anchors=421/421
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gateArg = (process.argv.find(a => a.startsWith('--gate=')) || '').slice(7);
const casesArg = (process.argv.find(a => a.startsWith('--cases=')) || '').slice(8);
const anchorsArg = (process.argv.find(a => a.startsWith('--anchors=')) || '').slice(10);
// 1.3.31: npm gate alone once shipped red cases (CI 1.3.30). The Gate line
// must record every suite actually run; a cut cannot claim what it skipped.
if (!/^\d+\/\d+$/.test(gateArg) || !/^[0-9+\-a-z\/]+$/i.test(casesArg) || !/^\d+\/\d+$/.test(anchorsArg)) {
  console.error('usage: node tools/regen-identity.mjs --gate=<pass>/<total> --cases=<result> --anchors=<pass>/<total>');
  process.exit(1);
}
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const sha = rel => crypto.createHash('sha256').update(read(rel)).digest('hex');
const version = (read('index.html').match(/APP_VERSION\s*=\s*'([^']+)'/) || [])[1];

let id = read('ARCHIVE-IDENTITY.txt');
id = id.replace(/^version:.*$/m, 'version: ' + version);
id = id.replace(/^Gate:.*$/m, 'Gate: node --test ' + gateArg + ' LF + CRLF; cases ' + casesArg + '; anchors ' + anchorsArg + '.');
for (const rel of ['index.html', 'license.cjs', 'src-tauri/src/main.rs',
                   'src-tauri/tauri.conf.json']) {
  const re = new RegExp('^' + rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
    ' sha256: [0-9a-f]{64}$', 'm');
  if (!re.test(id)) { console.error('identity hash line missing: ' + rel); process.exit(1); }
  id = id.replace(re, rel + ' sha256: ' + sha(rel));
}
// superseded owner-note lines, corrected by name
id = id.replace('Password minimum 4 digits/characters everywhere a password is set',
  'Password: at least 4 DIGITS only everywhere a password is set (verify\npaths unchanged, existing passwords still open)');
id = id.replace(/«لماذا هذا الرقم؟» is a small pill[\s\S]*?owner note 13\./,
  '«لماذا هذا الرقم؟» pill removed entirely (superseded by owner note 23);\nstatement period label is plain text, no raw <span> leak — note 13.');
const notes3439 =
  'Notes 34-39 (2026-12-25): prepayment before invoice earns commission\n' +
  'when the invoice appears (collector, stamped rate, invoice period);\n' +
  'delegate report selected-only, orphan/null paid included in all,\n' +
  'stamped rate shown; performance paid follows the sale it settles,\n' +
  'net of cash refunded, zero rows hidden; custody load deducts\n' +
  'warehouse, unload adds, damage never, legacy transfer fallback,\n' +
  'closed-period guard; last invoice respects delegate/route, reversal\n' +
  'never picked, same-day tie by createdAt; statement later-diff uses\n' +
  'the same delegate filter, all-clients table foots total without\n' +
  'frozen (frozen named below). WhatsApp PDF: center-large bottom line,\n' +
  'hidden blocks excluded, no duplicate title, column widths foot.\n' +
  'Route mandatory for new client in _masterSave too.\n';
if (!id.includes('Notes 34-39')) id = id.replace(/^Gate:/m, notes3439 + 'Gate:');
fs.writeFileSync(path.join(ROOT, 'ARCHIVE-IDENTITY.txt'), id, 'utf8');
console.log('identity regenerated: version ' + version + ', gate ' + gateArg +
  ', index.html sha256 ' + sha('index.html').slice(0, 12) + '…');
