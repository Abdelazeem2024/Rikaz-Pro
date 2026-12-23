import test from 'node:test';
import assert from 'node:assert/strict';
import { C, B1, B67, CUST, WA, story, snapshot, html, readTree } from './lib.mjs';

const baseBackup=(over={})=>Object.assign({app:'Rikaz Pro',version:10,settings:{company:'شركة'},clients:[],products:[],delegates:[],invoices:[],returns:[],adjustments:[],financiers:[],finTransactions:[],finSettlements:[],suppliers:[],purchases:[],purchaseReturns:[],expenses:[],expenseItems:[],collections:[],supplierPayments:[],commissionPayments:[],openings:[],custodyMoves:[]},over);

test('H1 settings type schema never bricks',()=>{
  for(const bad of [123,{},[],true]) {
    const v=B1.b1ValidateBackup(baseBackup({settings:{company:bad}}));
    assert.ok(v.errors.length,'company='+JSON.stringify(bad));
  }
  for(const [k,val] of [['closedThrough','2026-02-31'],['closedThrough',123],['adminUser',{}],['commRate','0x10'],['commRate',101],['invPrefix',123],['address',[]],['logo','data:image/png;base64,'+'A'.repeat(3000000)],['phone',{}],['nextInvNum',-5],['nextInvNum',1.5],['salawatEnabled','yes']]){
    const v=B1.b1ValidateBackup(baseBackup({settings:{[k]:val}}));
    assert.ok(v.errors.length,k+'='+String(val).slice(0,30)+' -> '+JSON.stringify(v));
  }
  const s=B1.b1SanitizeSettings({company:123,closedThrough:{},commRate:'x',invPrefix:9,address:[]},{company:'قديمة'},false);
  assert.equal(typeof s.settings.company,'string');
  assert.ok(!s.settings.closedThrough || typeof s.settings.closedThrough==='string');
  assert.match(html,/function coName\(\)\{[^}]*typeof[^}]*company/);
});
test('H2 single numeric reader in both validators',()=>{
  const kinds=[['expense',{date:'2026-01-01',itemName:'x',method:'cash'}],['collection',{date:'2026-01-01',clientId:1,method:'cash'}],['adjustment',{date:'2026-01-01',clientId:1,kind:'discount',reason:'r'}],['opening',{date:'2026-01-01',openingType:'client',clientId:1}],['supplierPayment',{date:'2026-01-01',supplierId:9,method:'cash'}],['commissionPayment',{date:'2026-01-01',delegateId:7,method:'cash'}],['finTx',{date:'2026-01-01',type:'deposit',method:'cash'}]];
  for(const bad of ['0x10','1e3','+100',true,[100],{},'100abc']){
    for(const [kind,rec] of kinds)
      assert.ok(C.acctValidateDoc(kind,{...rec,amount:bad},{today:'2026-12-31'}).length,kind+' '+JSON.stringify(bad));
    const v=B1.b1ValidateBackup(baseBackup({expenses:[{id:1,date:'2026-01-01',itemName:'x',amount:bad,method:'cash'}]}));
    assert.ok(v.errors.length,'b1 expense '+JSON.stringify(bad));
  }
  // rates/prices/opening qty/finSettlement
  assert.ok(C.acctValidateDoc('delegate',{name:'م',commRate:'0x10'}).length);
  assert.ok(C.acctValidateDoc('product',{name:'ص',price:true}).length);
  assert.ok(C.acctValidateDoc('opening',{date:'2026-01-01',openingType:'inventory',prodId:1,qty:'1e3'}).length);
  assert.ok(C.acctValidateDoc('finSettlement',{periodFrom:'2026-01-01',periodTo:'2026-01-31',profitDue:[5]}).length);
  assert.ok(B1.b1ValidateBackup(baseBackup({delegates:[{id:7,name:'م',commRate:'+5'}]})).errors.length);
  assert.ok(B1.b1ValidateBackup(baseBackup({products:[{id:1,name:'ص',price:'0x10'}]})).errors.length);
  // valid still passes
  assert.equal(C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:100.5,method:'cash'},{today:'2026-12-31'}).length,0);
});
test('M1 caps ids/docnums/amounts/qty*price',()=>{
  for(const id of [0,-1,1.5,'​1','1​','a b','x'.repeat(65),9007199254740993])
    assert.ok(B1.b1ValidateBackup(baseBackup({clients:[{id,name:'عميل'}]})).errors.length,'id '+JSON.stringify(id));
  assert.ok(B1.b1ValidateBackup(baseBackup({invoices:[{id:1,num:0,clientId:1,date:'2026-01-01',net:0,paid:0,items:[]}]})).errors.length);
  assert.ok(B1.b1ValidateBackup(baseBackup({invoices:[{id:1,num:-2,clientId:1,date:'2026-01-01',net:0,paid:0,items:[]}]})).errors.length);
  assert.ok(C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:1000000000,method:'cash'},{today:'2026-12-31'}).some(e=>/999,999,999|الحد/.test(e.msg)));
  assert.equal(C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:999999999.99,method:'cash'},{today:'2026-12-31'}).length,0);
  assert.ok(C.acctValidateDoc('invoice',{date:'2026-01-01',clientId:1,net:999999999.99,paid:0,items:[{prodId:1,prodName:'ص',qty:100000,price:100000,total:10000000000}]},{today:'2026-12-31'}).length);
  const c=B1.b1Counters({clients:[{id:5}],invoices:[{num:9}],settings:{nextClId:3,nextInvNum:2}});
  assert.ok(c.nextClId>5&&c.nextInvNum>9,'counters never reuse');
});
test('M2 depth cap iterative',()=>{
  let deep={}; let cur=deep; for(let i=0;i<500;i++){cur.a={};cur=cur.a;} cur['__proto__x']=1;
  const v=B1.b1ValidateBackup(baseBackup({settings:{company:'x',nested:deep}}));
  assert.ok(v.errors.some(e=>/عمق|depth/i.test(e)),JSON.stringify(v.errors));
  assert.throws(()=>B1.b1Stable(deep),/عمق|depth/i);
  assert.doesNotThrow(()=>B1.b1Diff(deep,deep));
  const out=[]; B1.b1FindDangerKeys(deep,'$',out); assert.ok(out.length<=60);
});
test('M3 validation completeness',()=>{
  assert.ok(B1.b1ValidateBackup(baseBackup({clients:[{id:1,name:'  '}]})).errors.length);
  assert.ok(B1.b1ValidateBackup(baseBackup({custodyMoves:[{id:1,kind:'load',delegateId:7,prodId:1,qty:1,date:'2026-02-31'}]})).errors.length);
  assert.ok(B1.b1ValidateBackup(baseBackup({finTransactions:[{id:1,finId:1,type:'deposit',amount:5,date:'2026-02-31'}],financiers:[{id:1,name:'م'}]})).errors.length);
  assert.ok(C.acctValidateDoc('finTx',{date:'2026-02-31',type:'deposit',amount:5,method:'cash'},{today:'2026-12-31'}).length);
  assert.ok(C.acctValidateDoc('custody',{kind:'load',delegateId:7,prodId:1,qty:1,date:'2026-02-31'},{today:'2026-12-31'}).length);
  // extraStores shapes
  const v=B1.b1ValidateBackup(baseBackup({version:10,extraStores:{drafts:[{id:'current',items:'nope',updatedAt:'x'}],priceHistory:[{id:1,prodId:1,price:'0x10',date:'bad'}],license:[{id:'main',trialStart:'x',code:123}]}}));
  assert.ok(v.errors.length>=3,JSON.stringify(v.errors));
  assert.ok(B1.b1ValidateBackup(baseBackup({clients:[{id:1,name:'x'.repeat(501)}]})).errors.length);
  // unknown top-level field policy: named warning, not silent
  const u=B1.b1ValidateBackup(baseBackup({mysteryField:1}));
  assert.ok(u.warnings.some(w=>/mysteryField|غير معروف/.test(w)),JSON.stringify(u));
});
test('L1 bidi strip + wa surrogate',()=>{
  const s=B1.b1SanitizeSettings({company:'شركة‮abc⁦'},{},true);
  assert.ok(!/[‪-‮⁦-⁩]/.test(s.settings.company));
  assert.ok(C.acctValidateDoc('client',{name:'‮'}).length,'name only bidi = empty');
  const r=WA.waBuildUrl('201012345678','سلام \uD800 عالم');
  assert.ok(r.ok); assert.ok(!decodeURIComponent(r.url.split('text=')[1]).includes('\uD800'));
});
test('L2 normalizeLegacy no phantom fin warning + indexed',()=>{
  const data={adjustments:[{kind:'deduct',reason:''}],finTransactions:[{type:'deposit',reason:''}],finSettlements:[],returns:[],invoices:[]};
  const w=B1.b1NormalizeLegacy(data);
  assert.ok(!w.some(x=>/حركات ممول قديمة بلا سبب/.test(x)),JSON.stringify(w));
});
test('L3/L4 warning cap + BOM',()=>{
  const many=baseBackup({clients:Array.from({length:500},(_,i)=>({id:i+1,name:''}))});
  const v=B1.b1ValidateBackup(many);
  assert.ok(v.errors.length<=61&&v.warnings.length<=61, v.errors.length+'/'+v.warnings.length);
  assert.match(html,/\\uFEFF|charCodeAt\(0\)===0xFEFF|replace\(\/\^/);
  assert.ok(typeof B1.b1ParseBackupText==='function');
  assert.deepEqual(B1.b1ParseBackupText('\uFEFF{"a":1}'),{a:1});
});
test('Chaos2 clock monotonic',()=>{
  assert.ok(B67.licClockPlan,'licClockPlan exists');
  const day=86400000, t0=Date.UTC(2026,0,1);
  // expired trial, clock rolled back 60d: effective now stays at lastSeen
  let p=B67.licClockPlan({trialStart:t0,lastSeen:t0+40*day},t0-20*day);
  assert.ok(p.now>=t0+40*day&&p.lastSeen>=t0+40*day&&p.rollback);
  // YEAR licence expiry judged at monotonic now
  p=B67.licClockPlan({trialStart:t0,lastSeen:t0+400*day,verifiedExpiresAt:new Date(t0+365*day).toISOString()},t0+10*day);
  assert.ok(p.now>=t0+400*day);
  // honest huge forward jump corrected: lastSeen absurdly future, sys in trial
  p=B67.licClockPlan({trialStart:t0,lastSeen:t0+410*day,maxSeen:t0+410*day},t0+10*day);
  assert.equal(p.now,t0+10*day); assert.ok(p.forwardJump); assert.ok(p.maxSeen>=t0+410*day,'maxSeen never erased');
  // small forward jump / rollback just past expiry: monotonic wins (seller code resets)
  p=B67.licClockPlan({trialStart:t0,lastSeen:t0+40*day,maxSeen:t0+40*day},t0+10*day);
  assert.ok(p.now>=t0+40*day);
  // first install clock back then corrected: trialStart in past relative install evidence clamped
  p=B67.licClockPlan({trialStart:t0-365*day,lastSeen:t0-365*day,installSeen:t0},t0);
  assert.ok(p.trialStart>=t0-2*day,'trialStart clamped '+new Date(p.trialStart));
  assert.match(html,/installSeen/);
});
test('Chaos4/5/6/7/8 static guards',()=>{
  assert.match(html,/acctLoadBook[\s\S]{0,600}throw new Error\([^)]*تعذّر قراءة/);
  assert.match(html,/acctNextId[\s\S]{0,400}throw/);
  assert.ok(!/idbAll\('collections'\)\.catch\(\(\)=>\[\]\)/.test(html),'collections catch blind');
  const cv=CUST.custodyValidateMove({kind:'load',delegateId:7,prodId:1,qty:1,date:'2999-01-01'},{today:'2026-01-01'});
  assert.ok(cv.some(m=>/مستقبل/.test(m)),JSON.stringify(cv));
  const comp=CUST.custodyCompute({moves:[],invoices:[],returns:[],products:[],clients:[],delegateId:7,cutoff:'2999-01-01',today:'2026-01-01'});
  assert.ok(comp.warnings.some(m=>/مستقبل|cutoff|تاريخ التقرير/.test(m)),JSON.stringify(comp.warnings));
  assert.match(html,/function saveDraft\(\) \{[\s\S]{0,900}_draftToDb\(draft\)/);
  assert.ok(!/localStorage\.setItem\('rosettaDraft'[^;]*;\s*_draftToDb/.test(html.replace(/\n/g,' ')) || /try\{ localStorage\.setItem\('rosettaDraft'/.test(html),'draft LS separate try');
  assert.match(html,/notifyPersist[\s\S]{0,500}notify.*fail|_notifyPersistFailed|تعذّر حفظ التنبيهات/);
  // backdating floor + future named in bookProblems
  const book=story(); book.invoices[0].date='2999-01-01';
  assert.ok(C.acctBookProblems(book,{today:'2026-01-31'}).some(m=>/مستقبل/.test(m)));
  assert.ok(C.acctValidateDoc('invoice',{date:'1900-01-01',clientId:1,net:0,paid:0,items:[]},{today:'2026-01-31'}).length,'backdate floor');
  assert.match(html,/pwLockUntil[\s\S]{0,200}Math\.max|_pwMono|lock.*monotonic|أقصى وقت شوهد/);
  assert.match(html,/notifyLoad[\s\S]{0,600}Math\.min\(.*at|at>now/);
  assert.match(html,/draft.*updatedAt.*future|updatedAt.*Date\.now\(\)\+|_draftUpdatedOk/);
  assert.match(html,/_invEditStamp|editStamp|stale.*edit|تغيّرت.*أثناء التعديل|DATA_VER/);
  assert.ok(C.acctEditStale,'acctEditStale pure');
  assert.equal(C.acctEditStale({id:1,net:100,updatedAt:5},{id:1,net:200,updatedAt:9}),true);
  assert.equal(C.acctEditStale({id:1,net:100},{id:1,net:100}),false);
});
test('baseline numbers unchanged',()=>{
  const s=snapshot(story());
  assert.equal(s.clients['1'].closing,750);
  // 1.1.90 policy: collection700 covers opening400 first -> base700
  assert.equal(s.delegates['7'].comm,70);
  assert.equal(s.delegates['7'].payable,30);
  assert.equal(s.expenses.total,1250.5);
});
test('H3 perf 20k invoices',()=>{
  const book={clients:[],delegates:[{id:7,name:'م',commRate:10}],products:[{id:100,name:'سماد',price:10}],suppliers:[],expenseItems:[],openings:[],purchases:[],purchaseReturns:[],expenses:[],supplierPayments:[],commissionPayments:[],custodyMoves:[],financiers:[],finTransactions:[],finSettlements:[],invoices:[],returns:[],collections:[],adjustments:[]};
  for(let c=1;c<=500;c++)book.clients.push({id:c,name:'عميل '+c,delegateId:7});
  for(let i=1;i<=20000;i++){const cid=(i%500)+1;book.invoices.push({id:i,num:i,clientId:cid,delegateId:7,date:'2026-01-'+String((i%28)+1).padStart(2,'0'),commRate:10,net:100,paid:0,createdAt:i,items:[{prodId:100,prodName:'سماد',qty:10,price:10,total:100}]});
    if(i%4===0)book.collections.push({id:i/4,num:i/4,clientId:cid,delegateId:7,date:'2026-02-01',amount:50,method:'cash',allocations:[],createdAt:i});
    if(i%10===0)book.returns.push({id:i/10,num:i/10,clientId:cid,delegateId:7,date:'2026-02-02',total:10,cashRefunded:0,createdAt:i,items:[{prodId:100,prodName:'سماد',qty:1,price:10,total:10}]});
  }
  const runOnce=()=>({
    probs:C.acctConsumptionProblems(book.invoices,book.returns,book.collections,{today:'2026-12-31'}),
    comm:C.acctCommission(book.invoices,book.returns,book.collections,book.delegates[0],null,'2026-12-31',[],book.clients),
    aging:C.acctAging(book,'2026-12-31',30),
  });
  // A single cold wall-clock sample under `node --test` (files run in
  // parallel) measures scheduler contention + JIT, not this code: isolated
  // it is ~700-900ms, in the full gate the same sample ranged 1583-4135ms
  // and crossed the limit on a loaded runner. Warm up once, then take the
  // best of three timed runs against the SAME 2500ms limit — an algorithmic
  // regression (the O(returns x invoices) this guards) is slow in every
  // sample, contention is not. Correctness is asserted on the result too,
  // so a fast-but-wrong shortcut cannot pass either.
  runOnce();
  let ms=Infinity,out=null;
  for(let i=0;i<3;i++){ const t0=Date.now(); out=runOnce(); ms=Math.min(ms,Date.now()-t0); }
  console.log('perf20k ms',ms,'probs',out.probs.length,'comm',out.comm.accrued,'agingRows',out.aging.rows.length);
  assert.equal(out.probs.length,0);
  assert.equal(out.comm.accrued,25000);
  assert.equal(out.aging.rows.length,500);
  assert.ok(ms<2500,'perf '+ms+'ms');
});
test('build preflight static',()=>{
  const tests=readTree('.github/workflows/tests.yml');
  assert.ok((tests.match(/copy-dist/g)||[]).length>=4);
  // copy-dist before cargo in both jobs: first copy-dist occurrence before first cargo check, and windows section too
  assert.ok(tests.indexOf('copy-dist')<tests.indexOf('run: cargo check'));
  const win=tests.slice(tests.indexOf('money-tree-windows'));
  assert.ok(win.indexOf('copy-dist')>=0&&win.indexOf('copy-dist')<win.indexOf('run: cargo check'));
  const neg=readTree('.github/ci/rust-negative-controls.py');
  assert.match(neg,/32 \* 1024 \* 1024/); assert.match(neg,/256 \* 1024 \* 1024/);
  const kill=readTree('.github/ci/kill-mid-copy.ps1');
  assert.match(kill,/\.migrating-/);
  assert.ok(!/red by design on 1\.1\.76/.test(readTree('.github/workflows/acceptance.yml')));
});
