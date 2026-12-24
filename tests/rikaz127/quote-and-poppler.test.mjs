// Rikaz 1.2.7 — CI root causes from the 1.2.6 run:
//  1. main.rs update-helper PowerShell script embedded ('"'+...+'"') with
//     UNESCAPED double quotes inside a Rust string literal: rustc read a
//     character literal and cargo check died on Linux and Windows alike.
//     The quotes must stay escaped ('\"') forever.
//  2. Windows lane resolved Git-for-Windows' xpdf pdftotext from PATH; it
//     lacks poppler's -bbox-layout and exits 99 on -v, killing the lane in
//     seconds. The resolver must skip Git's copy and the workflow probe
//     must demand poppler by output text, installing it via Chocolatey.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

test('update-helper script quotes stay escaped in the Rust string', () => {
  const main = read('src-tauri/src/main.rs');
  assert.ok(main.includes(`('\\"'+$env:RIKAZ_INSTALLER+'\\"')`),
    'escaped-quote form missing from main.rs');
  assert.ok(!main.includes(`('"'+$env:RIKAZ_INSTALLER+'"')`),
    'unescaped quote bug is back in main.rs');
  // No Rust file may carry the ('"' + concatenation shape unescaped.
  for (const f of ['src-tauri/src/main.rs', 'src-tauri/build.rs']) {
    assert.ok(!read(f).includes(`('"'+`), f + ': unescaped (\'"\'+ shape found');
  }
});

test('pdftotext resolver skips Git xpdf and workflow demands poppler', () => {
  const resolver = read('tests/chrome-bin.mjs');
  assert.match(resolver, /Git xpdf pdftotext, not poppler - skipped/);
  assert.match(resolver, /tool === 'pdftotext'/);
  const wf = read('.github/workflows/tests.yml');
  assert.match(wf, /\$ver -notmatch 'poppler'/);
  assert.match(wf, /choco install poppler/);
  assert.ok(!wf.includes('does not run (exit $LASTEXITCODE)'),
    'exit-code-only pdftotext probe must not return (xpdf -v exits 99)');
});
