import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../../'+p,import.meta.url),'utf8');
// 1.3.30 owner decision: voice deleted (device reader spoke English
// numbers only, incl. .00). Assistant is text-only; notification
// sounds are a different feature and stay.
test('no voice UI, download, or read-aloud anywhere shipped',()=>{
  const html=read('index.html'), rust=read('src-tauri/src/main.rs');
  for(const bad of ['asstVoiceBtn','asstQuickVoiceBtn','asstVoiceToggle','asstSpeak','speechSynthesis','تنزيل الصوت المصري','قراءة صوتية'])
    assert.ok(!html.includes(bad),'index.html must not contain '+bad);
  for(const bad of ['voice_pack_status','voice_file_download','voice_pack_prepare','voice_speak'])
    assert.ok(!rust.toLowerCase().includes(bad),'main.rs must not contain '+bad);
  const light=read('src-tauri/tauri.light.conf.json');
  assert.ok(!light.includes('espeak'),'light installer ships no voice engine');
  const wf=read('.github/workflows/tests.yml');
  assert.ok(!wf.includes('fetch-espeak-engine'),'CI builds no voice engine');
  const csp=read('tools/update/csp.cjs')+read('src-tauri/tauri.conf.json');
  assert.ok(!csp.includes('python.org')&&!csp.includes('pythonhosted'),'no voice download hosts in CSP');
});
test('orphaned voice pack cleaned by exact name',()=>{
  assert.match(read('src-tauri/src/main.rs'),/remove_dir_all\(voice_app_dir\.join\("voice-pack"\)\)/);
  assert.match(read('index.html'),/removeItem\('rikazAsstVoice'\)/);
});
test('assistant answers are program text directly, data cached per DATA_VER',()=>{
  const html=read('index.html');
  assert.ok(!html.includes('await asstPackRephrase'),'no per-answer llama rephrase spawn');
  assert.match(html,/let _asstDataCache=null,_asstDataCacheKey='',_asstDataFlight=null/);
  assert.match(html,/DATA_VER[^\n]*td\(\)/,'cache keyed by data version + day');
});

test('health + light checks share one fresh-balance aggregation (collections/openings/cash)', () => {
  const html = read('index.html');
  const rust = read('src-tauri/src/main.rs');
  // invoice 1000 + collection 400 must stay 600 owed after boot health
  assert.match(html, /idbCursorAggregate\('collections'/);
  assert.match(html, /idbCursorAggregate\('openings'/);
  assert.match(html, /b\.cashRefunded=n2\(b\.cashRefunded\+n2\(ret\.cashRefunded\|\|0\)\)/);
  assert.match(html, /cashRefunded:fb\.cashRefunded\|\|0,opening:fb\.opening\|\|0/);
  // 1.3.31: one shared path — light check cannot drift from health again,
  // both queued single-flight and stale-snapshot guarded by DATA_VER.
  assert.equal((html.match(/idbCursorAggregate\('collections'/g)||[]).length,1);
  assert.match(html,/function runLightCheck\(\)\{ return _balCheckQueued\(_runLightCheckInner\); \}/);
  assert.match(html,/function runHealthCheck\(silent=false\)\{ return _balCheckQueued/);
  assert.match(html,/DATA_VER!==verAtStart/);
  // hardware fingerprint: early start + single-flight, no double WMI
  assert.match(rust, /static READ_LOCK/);
  assert.match(rust, /std::thread::spawn\(\|\| \{ let _ = hw_read_blocking\(\); \}\);/);
});
