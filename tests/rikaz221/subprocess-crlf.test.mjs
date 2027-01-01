// rikaz221 — CI #234 root class: Python text stdout is CRLF on Windows.
// قاعدة اليقين أو التأكد: a real child process emits explicit CRLF here on
// every platform, the shipped helper must return exact lines, and the old
// split('\n') form is the negative control that must keep the '\r'.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeSubprocessText, splitSubprocessLines } from '../subprocess-lines.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('CRLF subprocess lines are exact, old split is the negative control', () => {
  // Binary write: exact CRLF bytes on every platform (text mode would
  // translate the LF again on Windows and emit '\r\r\n' — CI #236).
  const raw = execFileSync('python3', ['-c',
    "import sys; sys.stdout.buffer.write(b'300.0 0 75.0\\r\\nbadid [1, 0, 1]\\r\\nscan-clean 0\\r\\n')"],
    { encoding: 'utf8' });
  assert.deepEqual(splitSubprocessLines(raw),
    ['300.0 0 75.0', 'badid [1, 0, 1]', 'scan-clean 0']);
  // Negative control: the pre-#234 form really does keep the carriage return.
  assert.equal(raw.trim().split('\n')[0], '300.0 0 75.0\r');
  assert.notEqual(raw.trim().split('\n')[1], 'badid [1, 0, 1]');
  // Text-mode explicit CRLF: '\r\n' on Linux, '\r\r\n' on Windows; both exact.
  const textRaw = execFileSync('python3', ['-c',
    "import sys; sys.stdout.write('300.0 0 75.0\\r\\nbadid [1, 0, 1]\\r\\nscan-clean 0\\r\\n')"],
    { encoding: 'utf8' });
  assert.deepEqual(splitSubprocessLines(textRaw),
    ['300.0 0 75.0', 'badid [1, 0, 1]', 'scan-clean 0']);
  // Double/triple CR before LF is one ending, never blank lines (#236).
  assert.equal(normalizeSubprocessText('a\r\r\nb\r\r\r\nc'), 'a\nb\nc');
  assert.deepEqual(splitSubprocessLines('a\r\r\n\r\nb'), ['a', '', 'b']);
  // Mixed endings and a lone CR normalize the same way; content is untouched.
  assert.equal(normalizeSubprocessText('a\r\nb\nc\rd'), 'a\nb\nc\nd');
});

test('class scan: no subprocess stdout is split on bare LF anywhere', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['results', 'node_modules', 'dist'].includes(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(mjs|js|cjs)$/.test(e.name)) {
        const src = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
        // The guard's own negative control above is the one allowed literal.
        if (p.endsWith(path.join('rikaz221', 'subprocess-crlf.test.mjs'))) continue;
        for (const [i, line] of src.split('\n').entries()) {
          if (/(stdout|stderr|execFileSync|spawnSync|execSync)/.test(line)
              && /split\(\s*(['"]\\n['"]|\/\\n\/)/.test(line))
            offenders.push(path.relative(root, p) + ':' + (i + 1));
        }
      }
    }
  };
  walk(path.join(root, 'tests'));
  walk(path.join(root, 'tools'));
  assert.deepEqual(offenders, [],
    'route subprocess lines through tests/subprocess-lines.mjs: ' + offenders.join(', '));
});

test('the two #234 sites route through the central helper', () => {
  for (const rel of ['tests/rikaz207/rust-custody-balance.test.mjs',
                     'tests/rikaz212/band-b-verifier.test.mjs']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /splitSubprocessLines\(execFileSync\('python3'/, rel);
  }
});
