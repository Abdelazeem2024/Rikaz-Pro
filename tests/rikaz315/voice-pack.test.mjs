import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const main=fs.readFileSync(new URL('../../src-tauri/src/main.rs',import.meta.url),'utf8');
const bridge=fs.readFileSync(new URL('../../src-tauri/voice_bridge.py',import.meta.url),'utf8');
const conf=fs.readFileSync(new URL('../../src-tauri/tauri.conf.json',import.meta.url),'utf8');
const light=fs.readFileSync(new URL('../../src-tauri/tauri.light.conf.json',import.meta.url),'utf8');
const workflow=fs.readFileSync(new URL('../../.github/workflows/tests.yml',import.meta.url),'utf8');

test('glowing medium download button beside assistant text input',()=>{
  const row=html.match(/id="asstInput"[\s\S]{0,400}id="asstVoiceBtn"/);
  assert.ok(row,'voice button beside input');
  assert.match(html,/#asstVoiceBtn\{[^}]*animation:lastinvGlow/);
  assert.match(html,/تنزيل الصوت المصري/);
});
test('click starts download when pack not ready',()=>{
  assert.match(html,/function asstVoiceToggle\(\)\{\s*if\(!_asstVoiceReady&&!_asstVoiceBusy\)\{ asstVoiceDownload\(\); return; \}/);
  assert.match(html,/invoke\('voice_pack_prepare'\)/);
  assert.match(html,/invoke\('voice_speak'/);
});
test('voice manifest pinned, hashed, female model, not in installer',()=>{
  const files=[...html.matchAll(/\{path:'([^']+)',size:(\d+),sha256:'([0-9a-f]{64})',url:'(https:[^']+)'\}/g)];
  assert.equal(files.length,52);
  const total=files.reduce((a,f)=>a+Number(f[2]),0);
  assert.ok(total>115000000&&total<130000000,'total '+total);
  assert.ok(files.some(f=>f[1]==='tiny-voca-neural-egyptian-fp32.onnx'));
  assert.ok(files.every(f=>f[4].includes('608ae27657690b44f18559a44f68b743e7c5604e')
    ||f[4].startsWith('https://www.python.org/')
    ||f[4].startsWith('https://files.pythonhosted.org/')));
  assert.doesNotMatch(light,/tiny-voca|onnx|python-embed/);
  assert.match(light,/binaries\/espeak-ng/);
});
test('rust voice commands registered and bridge speaks female offline',()=>{
  for(const c of ['voice_pack_status','voice_file_begin','voice_file_write_chunk',
    'voice_file_finalize','voice_file_truncate','voice_pack_prepare','voice_speak'])
    assert.ok(main.includes(c),c);
  assert.match(bridge,/FEMALE_VOICE_ID = 1/);
  assert.match(bridge,/arzcs_female/);
  assert.match(bridge,/--compile=arz/);
});
test('csp allows exact download hosts and blob audio only',()=>{
  assert.match(conf,/media-src 'self' blob:/);
  assert.match(conf,/https:\/\/www\.python\.org/);
  assert.match(conf,/https:\/\/files\.pythonhosted\.org/);
  assert.doesNotMatch(conf,/connect-src[^;]*https:;/);
});
test('ci builds espeak engine and installer gate proves it',()=>{
  assert.match(workflow,/fetch-espeak-engine\.ps1/);
  assert.match(workflow,/espeak-ng\.exe \(Cairene voice engine\) missing/);
});
