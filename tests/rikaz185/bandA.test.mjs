// Rikaz 1.1.85 Band A — NEW184-A1/A12/A13, B2..B12 remainder.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
const html=read('index.html');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const core=new Function(seg('/*B67-CORE-START*/','/*B67-CORE-END*/')
  +';return{licRestorePlan,pruneKeepLastTwo,updateManualText,licTrialDaysLeft};')();
const DAY=86400000, NOW=Date.UTC(2026,11,23);
const HW='A'.repeat(32), OTHER='B'.repeat(32);

test('A1 hand-edited import cannot transfer licence or reset trial',()=>{
  // attacker: copies activated row from other machine, edits hw.fingerprint to
  // this machine (shown in Settings), sets trialStart=now, forged verified*.
  const device={installId:'C'.repeat(32),trialStart:NOW-40*DAY,lastSeen:NOW-DAY,code:'',activatedAt:0};
  const file={id:'main',installId:OTHER,trialStart:NOW,lastSeen:NOW,code:'AGRI2.other.code',
    activatedAt:NOW,verifiedAt:NOW,verifiedExpiresAt:null,verifiedType:'permanent',
    hw:{fingerprint:HW,source:'S1',sources:{},at:NOW}};
  const p=core.licRestorePlan(device,file,{now:NOW,hwList:[HW],codeOkHw:false,matchedHw:''});
  assert.equal(p.row.code,'','code not verified against hw is dropped');
  assert.equal(p.row.installId,device.installId,'installId never travels');
  assert.equal(p.row.trialStart,device.trialStart,'trialStart never moves forward');
  assert.equal(core.licTrialDaysLeft(p.row.trialStart,NOW,30),0,'expired trial stays expired');
  assert.equal(p.row.verifiedAt,0); assert.equal(p.row.verifiedType,'');
  assert.equal(p.codeApplied,false);
  // import wiring uses the plan, not the raw file row / self-asserted hw
  assert.match(html,/licRestorePlan\(/);
  assert.ok(!html.includes('_licSameDevice'),'self-asserted file hw no longer gates applying the row');
});

test('A1 legitimate same-device restore: hw-verified code applies, trial only earlier',()=>{
  const device={installId:'C'.repeat(32),trialStart:NOW-5*DAY,lastSeen:NOW,code:'',activatedAt:0};
  const file={installId:OTHER,trialStart:NOW-20*DAY,lastSeen:NOW-DAY,code:'AGRI2.good.code',
    activatedAt:NOW-10*DAY,hw:{fingerprint:HW}};
  const p=core.licRestorePlan(device,file,{now:NOW,hwList:[HW],codeOkHw:true,matchedHw:HW,
    codeType:'permanent',codeExpiresAt:null});
  assert.equal(p.codeApplied,true); assert.equal(p.row.code,file.code);
  assert.equal(p.row.trialStart,NOW-20*DAY,'earlier file trialStart kept (restore after format)');
  assert.equal(p.row.installId,device.installId);
  assert.equal(p.row.hw.fingerprint,HW); assert.equal(p.row.verifiedAt,NOW);
  // device already activated + file code unverified: device activation kept
  const dev2={...device,code:'AGRI2.device.code',activatedAt:NOW-3*DAY,verifiedAt:NOW-3*DAY,
    verifiedExpiresAt:null,verifiedType:'permanent',hw:{fingerprint:HW}};
  const p2=core.licRestorePlan(dev2,file,{now:NOW,hwList:[HW],codeOkHw:false,matchedHw:''});
  assert.equal(p2.row.code,'AGRI2.device.code'); assert.equal(p2.codeApplied,false);
});

test('A12 edits schedule auto backup centrally (all business stores)',()=>{
  assert.match(html,/function _bumpData\(stores\)/);
  assert.match(html,/AB_EDIT_STORES=\[[^\]]*'clients'[^\]]*'financiers'[^\]]*'custodyMoves'[^\]]*'priceHistory'/);
  assert.match(html,/scheduleAutoBackup\(\)/);
  // idbPut/idbDel/idbAtomic all route through it with store names
  assert.match(html,/async function idbPut\(store, rec\) \{[\s\S]{0,200}?_bumpData\(\[store\]\)/);
  assert.match(html,/async function idbDel\(store, id\) \{[\s\S]{0,200}?_bumpData\(\[store\]\)/);
  assert.match(html,/await invoke\('kv_atomic', \{ ops: rustOps \}\);\s*_bumpData\(ops\.map\(o=>o\.store\)\)/);
  // licence/counters/settings writes never self-trigger the backup loop
  const list=html.match(/AB_EDIT_STORES=\[([^\]]*)\]/)[1];
  for(const s of ['license','counters','settings','drafts','revocations'])
    assert.ok(!list.includes("'"+s+"'"),s+' excluded');
});

test('A13 settings writes bump DATA_VER (report/WhatsApp stamps invalidate)',()=>{
  assert.match(html,/_bumpData\(\);[^\n]*\n\s*_settingsSyncMemory\(next\);/);
});

test('B2 dist seal: stamp hashes every shipped file, build.rs verifies them + version',()=>{
  const cd=read('copy-dist.js'), br=read('src-tauri/build.rs');
  for(const f of ['appJsSha256','indexSha256','licenseSha256','cssSha256','loadingSha256','loadingCssSha256'])
    assert.ok(cd.includes(f),'copy-dist stamps '+f);
  for(const f of ['app.js','index.html','license-module.js','app.css','loading.html','loading.css'])
    assert.ok(br.includes(f),'build.rs verifies dist/'+f);
  assert.match(br,/CARGO_PKG_VERSION/);
  assert.match(br,/sha2::/);
  assert.match(read('src-tauri/Cargo.toml'),/\[build-dependencies\][\s\S]*sha2/);
});

test('B3 Cargo.lock consistent + version.mjs stamps/checks it; prune pinned to light',()=>{
  const toml=read('src-tauri/Cargo.toml'), lock=read('src-tauri/Cargo.lock');
  const tv=toml.match(/^version = "([^"]*)"$/m)[1];
  const lv=lock.match(/name = "rosetta-erp"\nversion = "([^"]*)"/)[1];
  assert.equal(lv,tv,'Cargo.lock rosetta-erp version == Cargo.toml');
  const vm=read('version.mjs');
  assert.match(vm,/Cargo\.lock/);
  // light-only cleanup: full/exe never evict the light rollback, never deleted
  const names=['RikazPro-1.1.85-x64-light.msi','RikazPro-1.1.84-x64-full.msi',
    'RikazPro-1.1.84-x64-light.msi','RikazPro-1.1.83-x64-light.msi','RikazPro-1.1.82-x64.exe'];
  const r=core.pruneKeepLastTwo(names);
  assert.deepEqual(r.remove,['RikazPro-1.1.83-x64-light.msi']);
  assert.ok(r.keep.includes('RikazPro-1.1.84-x64-light.msi'),'light rollback kept');
  assert.match(read('tools/update/prune.mjs'),/-x64-light\\\.msi/);
  assert.ok(!read('tools/update/prune.mjs').includes('(-light|-full)'),'prune.mjs not mixed-edition');
});

test('B4 CI signing proof step verifies artifact channel before upload',()=>{
  const y=read('.github/workflows/tests.yml');
  assert.match(y,/verify-ci-artifact\.mjs/);
  assert.ok(y.indexOf('verify-ci-artifact')<y.indexOf('Upload MSI artifact'),'proof before MSI upload');
  const tool=read('tools/update/verify-ci-artifact.mjs');
  assert.match(tool,/PRIVATE KEY/); assert.match(tool,/\.rikaz-build\.json/);
  assert.match(tool,/readInjected|UPDATE_CONFIG/);
});

test('B5 loading window CSP: no inline style/script, external css copied+sealed',()=>{
  const l=read('loading.html');
  assert.ok(!/<style/i.test(l)&&!/<script/i.test(l)&&!/style=/i.test(l),'no inline style/script');
  assert.match(l,/loading\.css/);
  assert.ok(fs.existsSync(path.join(root,'loading.css')));
  assert.match(read('copy-dist.js'),/loading\.css/);
});

test('B6 announcement limits in app + tool (title/body/image/date/count)',()=>{
  assert.match(html,/imageUrl\.length>2048/);
  assert.match(html,/publishedAt[\s\S]{0,120}2\*86400000|future/);
  const tool=read('tools/update/make-announcement.mjs');
  assert.match(tool,/title\.length > 200/); assert.match(tool,/body\.length > 5000/);
  assert.match(tool,/imageUrl\.length > 2048/);
  assert.match(tool,/validateAnnItem|annItemProblems/,'existing items validated too');
});

test('B7 floating overlays do not block clicks / overflow',()=>{
  assert.match(html,/salawatNote[\s\S]{0,300}pointer-events:none/);
  assert.match(html,/badRowsBanner[\s\S]{0,400}max-height:40vh;overflow:auto/);
});

test('B8 small-edition docs say light only, no both-editions claim',()=>{
  const d=read('docs/webview2-editions.md'), c=read('docs/updates-release-checklist.md');
  assert.ok(!/يبني النسختين|يخرج المثبّتان/.test(d+c));
  assert.match(d,/downloadBootstrapper/); assert.match(d,/النسخة الصغيرة فقط|light فقط/);
  assert.ok(!c.includes('RikazPro-<version>-x64-full.msi'),'checklist no full artifact');
});

test('B9-B12 update skip/later: manual re-offers, later survives restart, close defers',()=>{
  // manual check bypasses skip/later suppression; auto still suppressed
  assert.match(html,/reason!=='manual'&&updateSkipSuppresses\(m\.version\)/);
  assert.equal(core.updateManualText('skipped'),'تخطيت هذا الإصدار — اضغط «البحث عن تحديثات» لعرضه');
  assert.equal(core.updateManualText('later'),'سيُذكَّر بالتحديث لاحقًا');
  // version travels in the notice target so لاحقًا works after restart
  assert.match(html,/target:\{type:'update-agree',label:UPDATE_MSG\.agree,version:m\.version\}/);
  assert.match(html,/notifyFind\('update-available'\)/);
  // closing the update notice defers instead of re-nagging next check
  assert.match(html,/act==='close'[\s\S]{0,200}updateLater/);
  // newer version still offered after skip (suppression is exact-version only)
  assert.match(html,/String\(version\|\|''\)===skipped/);
});
