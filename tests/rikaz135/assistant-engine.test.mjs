// Rikaz 1.3.5 note 40 — llama.cpp engine integrated for real: the pack
// downloads AND runs. Reviewer defect: infer returned an explicit
// "engine not bundled" error, so the 237MB model never answered.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const rust = read('src-tauri/src/main.rs');
const seg = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
  + ';return{asstPackAccept,asstPackSanitize,ASST_PACK_MANIFEST};')();

test('infer runs the bundled llama-cli sidecar, never the old refusal', () => {
  assert.ok(!rust.includes('غير مدمج في هذه النسخة بعد'), 'old refusal gone from Rust');
  assert.ok(!html.includes('not bundled yet'), 'old runtime claim gone from page');
  assert.ok(!read('docs/assistant-pack.md').includes('غير مدمج بعد'), 'old claim gone from docs');
  assert.ok(!read('tools/update/assistant-pack.json').includes('not bundled'), 'old claim gone from manifest');
  for (const s of ['llama_engine_path', 'llama_run', 'llama_parse_output',
                   '"--simple-io"', '"-st"', '"--temp", "0"', 'from_secs(120)',
                   'spawn_blocking', 'CREATE_NO_WINDOW', 'RIKAZ_LLAMA_CLI'])
    assert.ok(rust.includes(s), 'rust ' + s);
  assert.match(rust, /async fn assistant_pack_infer/, 'infer off the UI thread');
  // engine beside the app exe first (installer layout), model from pack dir
  assert.ok(rust.indexOf('current_exe') < rust.indexOf('pack_dir.join(exe_name)'),
    'bundled engine wins over pack-dir copy');
});

test('light MSI packs engine + every DLL flat beside the exe; fetch is pinned', () => {
  const light = JSON.parse(read('src-tauri/tauri.light.conf.json'));
  assert.deepEqual(light.bundle.externalBin, ['binaries/llama-cli', 'binaries/espeak-ng']); // 1.3.15 Cairene voice engine
  const res = light.bundle.resources;
  const fetchPs = read('tools/fetch-llama-engine.ps1');
  for (const [src, dst] of Object.entries(res)) {
    assert.equal(path.basename(src), dst, 'flat resource target: ' + src);
    if (dst.endsWith('.dll')) assert.ok(fetchPs.includes(`'${dst}'`), 'fetch stages ' + dst);
  }
  for (const dll of ['llama.dll', 'llama-common.dll', 'llama-cli-impl.dll', 'llama-server-impl.dll', 'mtmd.dll',
                     'ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'ggml-cpu-sse42.dll',
                     'ggml-cpu-haswell.dll', 'ggml-cpu-zen4.dll', 'libomp.dll'])
    assert.equal(res[`binaries/llama/${dll}`], dll, 'resource ' + dll);
  assert.match(fetchPs, /releases\/download\/\$LlamaBuild\/llama-\$LlamaBuild-bin-win-cpu-x64\.zip/);
  assert.match(fetchPs, /\$LlamaBuild = 'b12977'/);
  assert.match(fetchPs, /\$LlamaSha256 = '1c61e1b217253870cd32b1f8b066c8d9873776b30a3f26720f33468361dd78f8'/);
  assert.ok(fetchPs.includes('Get-FileHash') && fetchPs.includes('refusing to bundle'),
    'SHA-256 verified before bundling');
  assert.ok(fetchPs.includes('llama-cli-x86_64-pc-windows-msvc.exe'), 'tauri triple name staged');
  assert.ok(fetchPs.includes('--version'), 'staged engine smoke-tested in CI fetch');
  assert.ok(read('.gitignore').includes('src-tauri/binaries/'), 'binaries never committed');
  const wf = read('.github/workflows/tests.yml');
  assert.ok(wf.includes('fetch-llama-engine.ps1'), 'build fetches the engine');
  assert.ok(wf.indexOf('fetch-llama-engine.ps1') < wf.indexOf('Build Tauri App'),
    'engine staged before the MSI build');
  assert.ok(wf.includes("llama-cli.exe (assistant engine) missing"), 'installer gate checks engine landed');
  // default config stays sidecar-free so Linux/acceptance cargo checks never
  // demand a Windows binary that only the light build fetches
  assert.ok(!read('src-tauri/tauri.conf.json').includes('externalBin'));
});

test('model reply accepted only faithful: all program numbers, none invented', () => {
  const facts = 'مبيعات اليوم: 1,500.00 جنيه (3 فاتورة).';
  assert.equal(A.asstPackAccept('مبيعات النهارده: 1,500.00 جنيه (3 فاتورة).', facts),
    'مبيعات النهارده: 1,500.00 جنيه (3 فاتورة).');
  // measured 350M failures on the real model: dropped count, dropped all
  assert.equal(A.asstPackAccept('تم توزيع المبيعات اليوم: 1,500.00 جنيه.', facts), '');
  assert.equal(A.asstPackAccept('أنت مساعدة توزيع.', 'عدد العملاء: 48 عميل.'), '');
  assert.equal(A.asstPackAccept('مبيد س 4 كرتونة.',
    'عهدة محمد — الجديد المحمّل النهارده: مبيد س 10 كرتونة | اللي في العربية: مبيد س 4 كرتونة.'), '');
  // invented number -> sanitized to … -> rejected, program text shows
  assert.equal(A.asstPackAccept('مبيعات اليوم: 1,500.00 جنيه (3 فاتورة) وربح 900 جنيه.', facts), '');
  assert.equal(A.asstPackAccept('', facts), '');
  // rephrase path sends the program text itself; Rust owns the system prompt
  const rp = html.slice(html.indexOf('async function asstPackRephrase'), html.indexOf('async function asstPackRephrase') + 600);
  assert.ok(rp.includes('prompt:programText'), 'prompt is the program text');
  assert.ok(rp.includes('asstPackAccept'), 'accept guard on the reply');
  assert.match(A.ASST_PACK_MANIFEST.runtime, /b12977 bundled/);
});
