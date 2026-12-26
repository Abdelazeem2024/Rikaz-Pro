// Rikaz 1.3.22 — voice download stopped deterministically at 71%:
// python.org / files.pythonhosted.org send no Access-Control-Allow-Origin,
// so WebView fetch() is CORS-blocked at runtime/python-embed.zip (71.4%).
// Download now runs in Rust via curl.exe (no CORS/CSP), resumes the .part,
// and JS polls on-disk bytes for progress. Never fetch voice files again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const rust = fs.readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8');

test('voice files download via Rust curl, never WebView fetch', () => {
  assert.match(html, /invoke\('voice_file_download',\{path:f\.path,sha256:f\.sha256,size:f\.size,url:f\.url\}\)/);
  assert.doesNotMatch(html, /fetch\(f\.url/, 'CORS-blocked fetch must not return');
  assert.match(html, /'إعادة محاولة '\+failures/, 'retry is visible, not a frozen %');
  assert.match(rust, /fn voice_url_ok/);
  for (const host of ['huggingface.co', 'www.python.org', 'files.pythonhosted.org'])
    assert.ok(rust.includes(`"${host}"`), host + ' allowlisted in Rust');
  assert.match(rust, /"--speed-limit", "1024", "--speed-time", "45"/, 'stall cut in curl');
  assert.match(rust, /cmd\.args\(\["-C", "-"\]\)/, 'resume from saved part');
  assert.match(rust, /voice_file_download, voice_pack_prepare/, 'command registered');
});

test('download resumes after failure and completes past the 71% file', async () => {
  const start = html.indexOf('async function asstVoiceDownload(){');
  const end = html.indexOf('function asstVoiceToggle(){');
  const src = html.slice(start, end);
  const files = [
    { path: 'espeak-ng-arz.tar.gz', size: 714, sha256: 'a'.repeat(64), url: 'https://huggingface.co/x' },
    { path: 'runtime/python-embed.zip', size: 286, sha256: 'b'.repeat(64), url: 'https://www.python.org/x.zip' },
  ];
  const part = { 'espeak-ng-arz.tar.gz': 714, 'runtime/python-embed.zip': 0 };
  const done = new Set();
  let pyAttempts = 0;
  const invoke = async (cmd, a) => {
    if (cmd === 'voice_file_begin')
      return done.has(a.path) ? { installed: true, partBytes: 0 }
        : { installed: false, partBytes: part[a.path] };
    if (cmd === 'voice_pack_status') {
      const downloaded = files.reduce((s, f) => s + (done.has(f.path) ? f.size : part[f.path]), 0);
      return { downloadedBytes: downloaded, totalBytes: 1000 };
    }
    if (cmd === 'voice_file_download') {
      if (a.path === 'runtime/python-embed.zip' && ++pyAttempts === 1) {
        part[a.path] = 100;
        throw new Error('curl failed');
      }
      part[a.path] = a.size; return a.size;
    }
    if (cmd === 'voice_file_finalize') { assert.equal(part[a.path], a.size); done.add(a.path); return { installed: true }; }
    if (cmd === 'voice_pack_prepare') return null;
    throw new Error(cmd);
  };
  const run = new Function('invoke', 'ASST_VOICE_FILES', 'ASST_VOICE_TOTAL',
    'asstVoiceUi', 'showToast', 'asstSpeak', 'localStorage',
    'let _asstVoiceBusy=false,_asstVoiceReady=false,_asstVoiceOn=false;\n' + src +
    '\nreturn asstVoiceDownload();');
  const out = await run(invoke, files, 1000, () => {}, () => {}, () => {}, { setItem: () => {} });
  assert.equal(out.status, 'ready');
  assert.equal(pyAttempts, 2, 'python file retried and completed, not stuck at 71%');
  assert.equal(done.size, 2);
});
