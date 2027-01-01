// Dedicated verifier (1.1.90): every defect item re-checked from a different
// angle than fix188.test.mjs; fixing one must not break another.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import { assertChannelState } from '../channel-state.mjs';
import assert from 'node:assert/strict';
import { C, B1, B67, CUST, WA, html, readTree } from './lib.mjs';
const base=(o={})=>Object.assign({app:'Rikaz Pro',version:10,settings:{company:'x'},clients:[],products:[],delegates:[],invoices:[],returns:[],adjustments:[],financiers:[],finTransactions:[],finSettlements:[],suppliers:[],purchases:[],purchaseReturns:[],expenses:[],expenseItems:[],collections:[],supplierPayments:[],commissionPayments:[],openings:[],custodyMoves:[]},o);

// Draft verifier harness (2027-01-01, وكيل اليقين): the old guard only
// demanded the _draftUpdatedOk name exist; the root fix replaced it with
// _draftMeaningful/clearDraft/seq, so this runs the real extracted slice
// from a different angle than fix188, with negative controls.
const _DRAFT_SRC=(()=>{ const a=html.indexOf("const DRAFT_STORE='drafts';");
  const b=html.indexOf('//  ↩️ RETURNS SYSTEM',a);
  assert.ok(a>0&&b>a,'draft slice anchors found');
  return html.slice(a,html.lastIndexOf('// ═',b)); })();
function draftHarness({src=_DRAFT_SRC,db=null,lsDraft=null,seedSeq=null}={}){
  const els={}; const state={db,ls:new Map(),puts:[],dels:0,dialogs:0,rows:[],timers:[]};
  if(lsDraft) state.ls.set('rosettaDraft',JSON.stringify(lsDraft));
  if(seedSeq!==null) state.ls.set('rosettaDraftSeq',String(seedSeq));
  const el=id=>els[id]||(els[id]={value:'',textContent:'',innerHTML:'',dataset:{}});
  const fn=new Function('document','localStorage','idbGet','idbPut','idbDel','getInvRows','appConfirm','showToast','licLocked','go','editInvoice','C','acctSameId','addRow','calcTotals','setTimeout','clearTimeout','console','_editInvId','_invEditBase','_invEditStamp','_opHolder',
    'let rowCnt=0;\n'+src+';return {saveDraft,clearDraft,loadDraft,_draftMeaningful,_pickDraft};');
  const api=fn({getElementById:el,querySelector:()=>el('__q')},
    {getItem:k=>state.ls.has(k)?state.ls.get(k):null,
     setItem:(k,v)=>state.ls.set(k,String(v)),
     removeItem:k=>state.ls.delete(k)},
    async()=>state.db,
    async(store,row)=>{ state.puts.push(row); state.db=row; },
    async()=>{ state.dels++; state.db=null; },
    ()=>state.rows,
    async()=>{ state.dialogs++; return false; }, // Cancel, then keep
    ()=>{},()=>false,()=>{},async()=>{},
    {clients:[],settings:{invPrefix:'INV',nextInvNum:1001}},(a,b)=>String(a)===String(b),
    ()=>{},()=>{},
    // clearTimeout no-op: flush() runs already-queued callbacks too, so
    // only the generation guard can stop a cleared draft resurrecting.
    cb=>{ state.timers.push(cb); return state.timers.length; },()=>{},
    {warn:()=>{},log:()=>{}},null,null,null,null);
  const flush=async()=>{ for(const cb of state.timers.splice(0)) await cb(); };
  return {state,el,api,flush};
}
const setRows=(h,rows,paid='')=>{ h.state.rows=rows; h.el('invPaidIn').value=paid; };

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
  for(const [id,ok] of [[1,true],[9007199254740991,true],[9007199254740992,false],['FIN-0050',true],['ret-seed',true],['01',true] /* RK05 literal id */,['1',true],['a/b',false],['',false],[null,false]])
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
test('VERIFIER custody/wa/stale/draft/notify wiring',async ()=>{
  assert.ok(CUST.custodyValidateMove({kind:'load',delegateId:7,prodId:1,qty:'0x10',date:'2026-01-01'},{today:'2026-01-02'}).length);
  assert.equal(CUST.custodyValidateMove({kind:'load',delegateId:7,prodId:1,qty:2,date:'2026-01-01'},{today:'2026-01-02'}).length,0);
  const r=WA.waBuildUrl('','\uDC00\uD800x'); assert.ok(r.ok);
  assert.equal(C.acctEditStale(null,{id:1}),true);
  assert.equal(C.acctEditStale({id:1},{id:1}),false);
  assert.match(html,/_invEditStamp/); assert.match(html,/acctEditStale\(_invEditStamp,oldInv\)/);
  assert.match(html,/_notifyPersistFailed/);
  // Draft behaviourally, verifier angle: meaningful matrix, ghost cleaned
  // silently at startup, seq monotonic across saves and restarts.
  {
    const {api}=draftHarness();
    for(const d of [{items:[{prodId:7}]},{items:[{prodName:' مبيد '}]},{items:[{qty:3}]},
      {items:[{price:500}]},{items:[],paid:'250'},{items:[{qty:'2',price:'500'}],paid:''}])
      assert.equal(api._draftMeaningful(d),true,'meaningful '+JSON.stringify(d));
    for(const d of [null,undefined,{},{items:[]},{items:[null]},
      {items:[{prodId:null,prodName:'  ',qty:'',price:''}],paid:''},
      {clId:1,clName:'عميل',dlId:2,refNum:'A-5',date:'2027-01-01',editInvId:'inv9',items:[],paid:'0'},
      {items:'nope',paid:'0.00'}])
      assert.equal(api._draftMeaningful(d),false,'ghost '+JSON.stringify(d));
    // Ghost in both stores: startup cleans silently, never a dialog.
    const ghost={clId:1,dlId:2,refNum:'A-5',items:[{prodId:null,prodName:'',qty:'',price:''}],paid:'',seq:5};
    const g=draftHarness({db:{id:'current',...ghost},lsDraft:ghost});
    await g.api.loadDraft();
    assert.equal(g.state.dialogs,0,'ghost draft: no startup dialog');
    assert.equal(g.state.db,null,'ghost db draft deleted');
    assert.ok(!g.state.ls.has('rosettaDraft'),'ghost mirror deleted');
    // Meaningful (paid-only) is still offered; Cancel+keep leaves it intact.
    const paidOnly={clId:1,items:[],paid:'250',seq:6,updatedAt:Date.now()-1000};
    const m=draftHarness({db:{id:'current',...paidOnly},lsDraft:paidOnly});
    await m.api.loadDraft();
    assert.equal(m.state.dialogs,2,'meaningful draft offered, delete explicitly asked');
    assert.ok(m.state.db&&m.state.ls.has('rosettaDraft'),'kept draft untouched');
    // Seq: restored from storage, increments per save, latest write only.
    const s=draftHarness({seedSeq:41});
    setRows(s,[{prodId:7,prodName:'مبيد',qty:2,price:500}],'600');
    s.api.saveDraft();
    assert.equal(JSON.parse(s.state.ls.get('rosettaDraft')).seq,42,'seq resumes at 41+1');
    assert.equal(s.state.ls.get('rosettaDraftSeq'),'42','seq persisted for restart');
    setRows(s,[{prodId:7,prodName:'مبيد',qty:3,price:500}],'600');
    s.api.saveDraft(); await s.flush();
    assert.equal(s.state.puts.length,1,'superseded queued write never lands');
    assert.equal(s.state.puts[0].seq,43);
    assert.equal(s.state.puts[0].items[0].qty*s.state.puts[0].items[0].price,1500,'3 x 500 = 1500');
    // Restart where the mirror draft seq (50) is ahead of the seq key (41):
    // the next save must still be 51, never reuse an older seq.
    const r=draftHarness({seedSeq:41,lsDraft:{items:[{prodId:7,qty:1,price:500}],paid:'',seq:50}});
    setRows(r,[{prodId:7,prodName:'مبيد',qty:1,price:500}]);
    r.api.saveDraft();
    assert.equal(JSON.parse(r.state.ls.get('rosettaDraft')).seq,51,'seq never goes backwards across restart');
    // clearDraft cancels a queued write even if its timer already fired queue-side.
    const c=draftHarness();
    setRows(c,[{prodId:7,prodName:'مبيد',qty:2,price:500}],'600');
    c.api.saveDraft(); c.api.clearDraft(); await c.flush();
    assert.equal(c.state.puts.length,0,'cleared draft never resurrects');
    assert.equal(c.state.db,null); assert.ok(!c.state.ls.has('rosettaDraft'));
    // Negative control 1: old predicate counting customer/delegate revives
    // the phantom startup dialog for an empty invoice.
    const oldPred=_DRAFT_SRC.replace('||Number(x.paid)>0','||Number(x.paid)>0||x.dlId||x.clId');
    assert.notEqual(oldPred,_DRAFT_SRC,'old-predicate mutation anchor present');
    const bad1=draftHarness({src:oldPred,db:{id:'current',...ghost},lsDraft:ghost});
    await bad1.api.loadDraft();
    assert.ok(bad1.state.dialogs>=1,'negative control: header-only ghost dialogs again — guard catches it');
    // Negative control 2: picking without the meaningful filter lets a
    // newer ghost swallow a real draft.
    const noFilter=_DRAFT_SRC.replace('.filter(o=>_draftMeaningful(o.x))','');
    assert.notEqual(noFilter,_DRAFT_SRC,'no-filter mutation anchor present');
    const real={items:[{prodId:7,qty:2,price:500}],paid:'',seq:1,updatedAt:Date.now()-5000};
    assert.equal(api._pickDraft(real,{...ghost,seq:99},null),real,'meaningful wins over newer ghost');
    assert.notEqual(draftHarness({src:noFilter}).api._pickDraft(real,{...ghost,seq:99},null),real,
      'negative control: unfiltered pick swallows real draft — guard catches it');
    // Negative control 3: clearDraft without the generation bump resurrects.
    const noGen=_DRAFT_SRC.replace('function clearDraft(){\n  _draftPending=null;\n  _draftGen++;',
      'function clearDraft(){\n  _draftPending=null;');
    assert.notEqual(noGen,_DRAFT_SRC,'no-gen mutation anchor present');
    const bad3=draftHarness({src:noGen});
    setRows(bad3,[{prodId:7,prodName:'مبيد',qty:2,price:500}],'600');
    bad3.api.saveDraft(); bad3.api.clearDraft(); await bad3.flush();
    assert.equal(bad3.state.puts.length,1,'negative control: cleared draft resurrects — guard catches it');
  }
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
