// Dedicated verifier (1.1.90): every defect item re-checked from a different
// angle than fix188.test.mjs; fixing one must not break another.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import { assertChannelState } from '../channel-state.mjs';
import assert from 'node:assert/strict';
import { C, B1, B67, CUST, WA, html, readTree } from './lib.mjs';
const base=(o={})=>Object.assign({app:'Rikaz Pro',version:10,settings:{company:'x'},clients:[],products:[],delegates:[],invoices:[],returns:[],adjustments:[],financiers:[],finTransactions:[],finSettlements:[],suppliers:[],purchases:[],purchaseReturns:[],expenses:[],expenseItems:[],collections:[],supplierPayments:[],commissionPayments:[],openings:[],custodyMoves:[]},o);

test('VERIFIER settings fuzz: no type bricks, sanitize always strings',()=>{
  const vals=[0,1,-1,1.5,true,false,null,[],{},['x'],{a:1},'نص','',12345678901234567890];
  for(const v of vals){
    const s=B1.b1SanitizeSettings({company:v,adminUser:v,invPrefix:v,address:v,phone:v,closedThrough:v,commRate:v,logo:v,nextInvNum:v,seeded:v},{company:'جهاز',nextInvNum:7},false);
    for(const k of ['company','adminUser','invPrefix','address','phone'])
      assert.ok(s.settings[k]===undefined||s.settings[k]===null||typeof s.settings[k]==='string',k+' '+JSON.stringify(v));
    assert.ok(s.settings.nextInvNum===undefined||Number.isSafeInteger(s.settings.nextInvNum));
  }
  assert.match(html,/b1CoerceSettings\(settings\)/,'boot coerce wired');
  assert.match(html,/b1CoerceSettings\(next\)/,'settings write coerce wired');
});
test('VERIFIER numeric fuzz: validators agree with ledger reader',()=>{
  const vals=['0x10','1e3','+100',' 100 ','100.50','1,050','1,5','-5','',null,true,false,[100],{},NaN,Infinity,'١٠٠','100.005'];
  for(const v of vals){
    const errs=C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:v,method:'cash'},{today:'2026-12-31'});
    const strict=C.acctNumStrict(v);
    if(strict===null||strict<=0) assert.ok(errs.length,'reject '+JSON.stringify(v));
    else if(Math.abs(strict)<=999999999.99&&Math.abs(strict*100-Math.round(strict*100))<1e-9) assert.equal(errs.length,0,'accept '+JSON.stringify(v)+' '+JSON.stringify(errs));
  }
});
test('VERIFIER depth/id/cap boundaries',()=>{
  const nest=n=>{let d={},c=d;for(let i=0;i<n;i++){c.a={};c=c.a;}return d;};
  assert.equal(B1.b1DepthExceeded(nest(50)),false);
  assert.equal(B1.b1DepthExceeded(nest(500)),true);
  assert.doesNotThrow(()=>B1.b1Diff(nest(500),nest(500)));
  for(const [id,ok] of [[1,true],[9007199254740991,true],[9007199254740992,false],['FIN-0050',true],['ret-seed',true],['01',false],['1',true],['a/b',false],['',false],[null,false]])
    assert.equal(B1.b1IdOk(id),ok,'id '+JSON.stringify(id));
  assert.equal(C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:999999999.99,method:'cash'},{today:'2026-12-31'}).length,0);
  assert.ok(C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:1000000000,method:'cash'},{today:'2026-12-31'}).length);
});
test('VERIFIER clock scenarios',()=>{
  const day=86400000,t0=Date.UTC(2026,0,1);
  // normal advance
  assert.equal(B67.licClockPlan({trialStart:t0,lastSeen:t0+5*day,maxSeen:t0+5*day},t0+6*day).now,t0+6*day);
  // rollback 1d within trial: no day back
  assert.equal(B67.licClockPlan({trialStart:t0,lastSeen:t0+10*day,maxSeen:t0+10*day},t0+9*day).now,t0+10*day);
  // maxSeen never decreases in any scenario
  for(const sys of [t0-100*day,t0,t0+10*day,t0+500*day]){
    const p=B67.licClockPlan({trialStart:t0,lastSeen:t0+40*day,maxSeen:t0+40*day},sys);
    assert.ok(p.maxSeen>=t0+40*day);
  }
  assert.match(html,/maxSeen/); assert.match(html,/installSeen/);
});
test('VERIFIER custody/wa/stale/draft/notify wiring',()=>{
  assert.ok(CUST.custodyValidateMove({kind:'load',delegateId:7,prodId:1,qty:'0x10',date:'2026-01-01'},{today:'2026-01-02'}).length);
  assert.equal(CUST.custodyValidateMove({kind:'load',delegateId:7,prodId:1,qty:2,date:'2026-01-01'},{today:'2026-01-02'}).length,0);
  const r=WA.waBuildUrl('','\uDC00\uD800x'); assert.ok(r.ok);
  assert.equal(C.acctEditStale(null,{id:1}),true);
  assert.equal(C.acctEditStale({id:1},{id:1}),false);
  assert.match(html,/_invEditStamp/); assert.match(html,/acctEditStale\(_invEditStamp,oldInv\)/);
  assert.match(html,/_draftUpdatedOk/); assert.match(html,/_notifyPersistFailed/);
  assert.match(html,/تعذّر قراءة مخزن/); assert.match(html,/لم يُصدر معرّف/);
  assert.ok(!/idbAll\('collections'\)\.catch/.test(html));
});
test('VERIFIER build/channel/scope guards',()=>{
  const conf=JSON.parse(readTree('src-tauri/tauri.conf.json'));
  assert.equal(conf.version,APP_VERSION);
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.ok(!/cargo[^\n]*--locked|tauri build[^\n]*--locked/.test(readTree('.github/workflows/tests.yml')),'no --locked first build');
  const lock=readTree('src-tauri/Cargo.lock');
  // Lock may lack ed25519-dalek before first CI build (cargo resolves, no --locked)
  // and must be accepted after owner commits regenerated lock — never trap either state.
  assert.ok(typeof lock==='string' && lock.includes('name = "rosetta-erp"'),'Cargo.lock present');
  const target=JSON.parse(readTree('tools/update/deploy-target.json'));
  assertChannelState(assert,target); // 1.1.97: empty OR correctly registered
  const build=readTree('.github/workflows/tests.yml');
  for(const v of ['RIKAZ_UPDATE_FEED_URL','RIKAZ_UPDATE_PUBLIC_KEY','RIKAZ_ANNOUNCE_URL','RIKAZ_ANNOUNCE_PUBLIC_KEY'])
    assert.ok(build.includes('vars.'+v),v);
  assert.match(readTree('license.cjs'),/PROD-003/); assert.match(readTree('license.cjs'),/PROD-009/);
});
