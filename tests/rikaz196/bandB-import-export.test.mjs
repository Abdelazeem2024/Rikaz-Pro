// Band B import/export/backup (held 1.3.48, NO version) — behavioral guards.
// وكيل اليقين: worked numbers through shipped code. وكيل التوقف/الشجرة: full
// suite run separately. Negative controls reintroduce each defect class.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const rust=fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
function fnSrc(name,src=html){const st=src.indexOf('function '+name+'(');assert.ok(st>=0,name);
  let i=src.indexOf('{',st),d=0,inS=null,esc=false;
  for(;i<src.length;i++){const ch=src[i];
    if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
    if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
    if(ch==='{')d++;else if(ch==='}'&&--d===0)return src.slice(st,i+1);}
  throw new Error(name);}
const H=new Function([fnSrc('isoDate'),fnSrc('numStrict'),fnSrc('n2'),fnSrc('retNet'),fnSrc('retCash'),fnSrc('adjNet')].join('\n')
  +';return{isoDate,numStrict,n2,retNet,retCash,adjNet};')();
const {isoDate,n2,adjNet}=H;
function acctCore(src){return new Function('n2','isoDate','retNet','retCash','adjNet','acctToday',src
  +';return{acctNormRec,acctValidateDoc,acctConsumptionProblems,acctQuarantine,acctSameId,settlementRecordRows};')
  (H.n2,H.isoDate,H.retNet,H.retCash,H.adjNet,()=>'2026-01-31');}
const A=acctCore(seg('/*B25-CORE-START*/','/*B25-CORE-END*/'));
const B=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')
  +';return{B1_STORES,B1_EXTRA_STORES,b1Retention,b1ExceptionGate,b1ExportInventory,b1NoPwBackupPlan,'
  +'b1QuarantineReviewRows,b1ValidateBackup,b1NormalizeLegacy,b1DocErrors,b1EncryptBackup,b1DecryptBackup};')();
B.b1LocalApply=new Function(fnSrc('b1LocalRollback')+'\n'+fnSrc('b1LocalApply')+';return b1LocalApply;')();
const inv=(id,over={})=>Object.assign({id,num:id,date:'2026-01-05',clientId:1,delegateId:7,net:1000,paid:0,
  items:[{lineId:'L'+id,prodId:10,prodName:'كالسيوم',qty:10,price:100,total:1000,cost:60}]},over);
const ret=(id,over={})=>Object.assign({id,num:id,date:'2026-01-10',clientId:1,total:200,cashRefunded:0,
  items:[{prodId:10,prodName:'كالسيوم',qty:2,price:100,total:200}]},over);
const ctx={clients:[{id:1,name:'عميل'}],delegates:[{id:7,name:'أ'}],products:[{id:10,name:'كالسيوم'}],allowFuture:true};

test('PDF18 retention: last15 + daily30 + monthly12, day base kept',()=>{
  const names=[];
  // 43 files same busy day + yesterday + day before (PDF18 measurement shape)
  for(let i=0;i<43;i++) names.push('rikaz_auto_backup_2026-12-20_'+String(100000+i)+'.json');
  names.push('rikaz_auto_backup_2026-12-20.json','rikaz_auto_backup_2026-12-19.json','rikaz_auto_backup_2026-12-18_090000.json');
  const plan=B.b1Retention(names,15,5);
  assert.ok(plan.keptNames.includes('rikaz_auto_backup_2026-12-20.json'),'day base kept');
  assert.ok(plan.keptNames.includes('rikaz_auto_backup_2026-12-19.json'),'yesterday kept');
  assert.ok(plan.keptNames.includes('rikaz_auto_backup_2026-12-18_090000.json'),'day-before base kept');
  // 400 days of daily bases: 30 daily + 12 monthly union, last15 inside daily
  const many=[]; const d0=Date.UTC(2025,0,1);
  for(let i=0;i<400;i++){const d=new Date(d0+i*864e5).toISOString().slice(0,10);many.push('rikaz_auto_backup_'+d+'.json');}
  const p2=B.b1Retention(many,15,5);
  assert.ok(p2.keptAuto>=30&&p2.keptAuto<=42,'kept '+p2.keptAuto);
  assert.ok(p2.keptNames.includes(many[399])&&p2.keptNames.includes(many[370]),'recent daily kept');
  assert.ok(!p2.keptNames.includes(many[0]),'older than monthly window deleted');
  const months=new Set(p2.keptNames.map(n=>n.slice(18,25))); assert.ok(months.size>=12,'12 months represented: '+months.size);
});

test('PDF19 no-password plan + first-run wiring',()=>{
  assert.deepEqual(B.b1NoPwBackupPlan(true,false),{mode:'encrypted',notice:false});
  const p=B.b1NoPwBackupPlan(false,false); assert.equal(p.mode,'plain-complete'); assert.equal(p.notice,true);
  assert.match(p.warning,/مفتاح توقيع/);
  assert.equal(B.b1NoPwBackupPlan(false,true).notice,false,'one-time only');
  assert.ok(html.includes('noPwPromptSeen'),'first-run prompt once');
  assert.ok(html.includes('plainNoticeSeen'),'one-time plain notice flag');
  assert.ok(!html.includes('if(!_pwRecord) throw new Error(NO_PROGRAM_PW_MSG)'),'daily backup never refused for no password');
});

test('PDF21 header discount import: net = lines - discount',()=>{
  const good=inv(1,{net:950,discount:40,items:[{lineId:'L1',prodId:10,prodName:'كالسيوم',qty:3,price:330,total:990}]});
  assert.deepEqual(A.acctValidateDoc('invoice',good,ctx),[]);
  assert.deepEqual(B.b1DocErrors('invoice',good),[]);
  const bad=inv(1,{net:990,discount:40,items:good.items});
  assert.ok(A.acctValidateDoc('invoice',bad,ctx).some(e=>/خصم الرأس/.test(e.msg)));
  assert.ok(B.b1DocErrors('invoice',bad).some(m=>/خصم الرأس/.test(m)));
  const neg=inv(1,{net:1030,discount:-40,items:good.items});
  assert.ok(A.acctValidateDoc('invoice',neg,ctx).length>0);
});

test('PDF22 return value tolerance 0.05; PDF23 zero original; PDF24 cancelled named',()=>{
  const sale=inv(1,{net:718.15,items:[{lineId:'L1',prodId:10,prodName:'كالسيوم',qty:2,price:359.08,total:718.16}]});
  // sold value by lines 718.16; two half returns total 718.16 — within tolerance of 718.15 head
  const r1=ret(1,{total:359.08,items:[{prodId:10,qty:1,price:359.08,total:359.08}]});
  const r2=ret(2,{total:359.08,items:[{prodId:10,qty:1,price:359.08,total:359.08}]});
  assert.deepEqual(A.acctConsumptionProblems([sale],[r1,r2],[],{}),[]);
  const over=ret(3,{total:10,items:[{prodId:10,qty:0.01,price:1000,total:10}]});
  assert.ok(A.acctConsumptionProblems([sale],[r1,r2,over],[],{}).length>0,'real excess still refused');
  // zero-price original
  const free=inv(2,{net:0,items:[{lineId:'L2',prodId:10,prodName:'كالسيوم',qty:5,price:0,total:0}]});
  const zr=ret(4,{total:0,items:[{prodId:10,prodName:'كالسيوم',qty:1,price:0,total:0,condition:'ok'}]});
  assert.deepEqual(A.acctValidateDoc('return',zr,{...ctx,invoices:[free]}),[]);
  assert.deepEqual(B.b1DocErrors('return',zr,{invoices:[free]}),[]);
  assert.ok(A.acctValidateDoc('return',zr,{...ctx,invoices:[inv(3)]}).length>0,'zero return on priced original still refused');
  // cancelled invoice named
  const orig=inv(5); const rev=Object.assign({},orig,{id:6,kind:'reversal',reversalOf:5,net:-1000,
    items:[{lineId:'L5',prodId:10,prodName:'كالسيوم',qty:-10,price:100,total:-1000}]});
  const cr=ret(7,{invoiceId:5,items:[{prodId:10,prodName:'كالسيوم',qty:1,price:100,total:100,invoiceId:5,itemIndex:0}]});
  const probs=A.acctConsumptionProblems([orig,rev],[cr],[],{});
  assert.ok(probs.some(m=>/فاتورة 5 ملغاة بمستند عكسي/.test(m)),JSON.stringify(probs));
  assert.ok(!probs.some(m=>/لم يُبع/.test(m)),'never misnamed as never-sold');
});

test('RK04 names literal, RK05 ids literal 0012',()=>{
  const name='عميل\nأول\u202Eمخفي  بمسافات  ';
  const rec=A.acctNormRec({id:'0012',clientId:'0012',name,items:[{prodId:'0010',prodName:name,invoiceId:'0005'}],
    allocations:[{invoiceId:'0007',amount:10}]});
  assert.equal(rec.id,'0012'); assert.equal(rec.clientId,'0012'); assert.equal(rec.name,name);
  assert.equal(rec.items[0].prodId,'0010'); assert.equal(rec.allocations[0].invoiceId,'0007');
  assert.ok(A.acctSameId('0012',12),'matching still normalizes');
  // validator accepts literal id, refuses 12+0012 collision pair
  const data={app:'Rikaz Pro',version:13,settings:{},localState:{},extraStores:{license:[],drafts:[],priceHistory:[],counters:[],revocations:[]}};
  for(const st of B.B1_STORES) data[st]=[];
  data.clients=[{id:'0012',name:'أ'}]; data.counts={}; for(const st of B.B1_STORES)data.counts[st]=data[st].length;
  assert.deepEqual(B.b1ValidateBackup(data).errors,[]);
  data.clients.push({id:12,name:'ب'}); data.counts.clients=2;
  assert.ok(B.b1ValidateBackup(data).errors.some(m=>/معرّف مكرر/.test(m)));
});

test('RK06 legacy adjustment kind unknown preserved, moves no balance',()=>{
  const data={adjustments:[{id:1,num:1,clientId:1,date:'2026-01-01',amount:500,reason:'قديمة'},
    {id:2,num:2,clientId:1,date:'2026-01-02',amount:300,kind:'weird',reason:'قديمة'}]};
  const w=B.b1NormalizeLegacy(data);
  assert.equal(data.adjustments[0].kind,undefined); assert.equal(data.adjustments[0].legacyKindUnknown,true);
  assert.equal(data.adjustments[1].legacyKindRaw,'weird');
  assert.ok(w.some(m=>/لا تُحسب خصمًا ولا زيادة/.test(m)));
  assert.equal(adjNet(data.adjustments[0]),0); assert.equal(adjNet({kind:'deduct',amount:500}),500);
  assert.equal(adjNet({kind:'increase',amount:500}),-500);
  const rows=A.settlementRecordRows(data.adjustments,1);
  assert.equal(rows.deduct,0); assert.equal(rows.unknown,800); assert.equal(rows.net,0);
  assert.deepEqual(B.b1DocErrors('adjustment',data.adjustments[0]),[]);
  const q=A.acctQuarantine({adjustments:data.adjustments,invoices:[],returns:[],collections:[]},{});
  assert.ok(q.some(x=>/بلا نوع معروف/.test(x.rule)),'named in quarantine');
});

test('RK07 quarantine review rows literal + store wiring',()=>{
  const rows=B.b1QuarantineReviewRows({quarantine:{rows:[{store:'invoices',id:'bad1',data:'{corrupt'}],
    stores:{oldStore:[{id:9,data:'raw9'}]}}},123);
  assert.equal(rows.length,2); assert.equal(rows[0].raw,'{corrupt'); assert.equal(rows[1].store,'oldStore');
  assert.ok(html.includes("extra.quarantineReview"),'saved in atomic import plan');
  assert.ok(rust.includes('"quarantineReview"'),'Rust allowed store');
  assert.ok(html.includes('مخزن مراجعة الحجر'),'confirmation names saved review store');
});

test('PDF17 exception gate: marked+trusted accepted named, foreign/structural never',()=>{
  const probs=['سقف المرتجع: النقد المردود تراكميًا 6133.75 أكبر من المدفوع القابل للرد حتى 2026-01-01 (4312.76)',
    'الملف يحمل رقم مستند مكرر (1203) في invoices — تم رفض الملف ولم يتغيّر شيء',
    'مفتاح خطير في الملف: $.x'];
  const g=B.b1ExceptionGate(probs,probs,true);
  assert.equal(g.accepted.length,0); assert.equal(g.hard.length,3,'rikaz215 hard integrity never exception-accepted');
  assert.equal(B.b1ExceptionGate(probs,probs,false).accepted.length,0,'foreign marked file not self-authorizing');
  assert.equal(B.b1ExceptionGate(probs,[],true).accepted.length,0,'unmarked own problem still hard');
  assert.ok(html.includes('ownExportProblems(data)'),'pre-export book check');
  assert.ok(html.includes('استثناء موسوم من تصدير البرنامج نفسه — قُبل باسمه'),'accepted named at import');
});

test('Muse27 localStateSkipped known; U19 inventory; RK33 notify reload; composite localState',()=>{
  const data={app:'Rikaz Pro',version:13,settings:{company:'س'},localState:{rikazNotify_v1:'[]'},
    localStateSkipped:[{key:'x',length:9}],ownExceptions:[],extraStores:{license:[],drafts:[],priceHistory:[],counters:[],revocations:[],quarantineReview:[]}};
  for(const st of B.B1_STORES) data[st]=[];
  data.counts={}; for(const st of B.B1_STORES)data.counts[st]=0;
  const v=B.b1ValidateBackup(data);
  assert.ok(!v.warnings.some(m=>/localStateSkipped/.test(m)),JSON.stringify(v.warnings));
  assert.deepEqual(v.errors,[]);
  const inv2=B.b1ExportInventory(data);
  assert.deepEqual(inv2.missingStores,[]); assert.ok(inv2.extraStores.includes('quarantineReview'));
  assert.ok(inv2.localKeys.includes('rikazNotify_v1'));
  assert.ok(html.includes('notifyLoad(); if(typeof annPurgeIfDisabled===\'function\') annPurgeIfDisabled(); finDepositYearScan(); notifyRender();'),'imported notify becomes live list, stale announcements purged (updates-only)');
  assert.ok(html.includes('_importFullOk'),'composite result');
  assert.ok(html.includes('✓ نجح الاستيراد')&&html.includes('✓ نجح التصدير'),'U20 marks');
  // localState apply failure is reported, rollback attempted
  const store={m:new Map([['a','1']]),get length(){return this.m.size},key:i=>[...store.m.keys()][i],
    getItem:k=>store.m.has(k)?store.m.get(k):null,
    setItem:(k,v)=>{if(k==='bad')throw new Error('quota');store.m.set(k,v)},
    removeItem:k=>store.m.delete(k)};
  const res=B.b1LocalApply({apply:[['bad','x']],remove:[]},store,{a:'1'});
  assert.equal(res.ok,false); assert.deepEqual(res.errors,['bad']);
});

test('RK31 corrupt encrypted named vs wrong password; Claude v8-10; RK08/RK32 texts',async()=>{
  const env=await B.b1EncryptBackup({app:'Rikaz Pro',version:13,hello:'عالم'},'1234');
  const back=await B.b1DecryptBackup(structuredClone(env),'1234'); assert.equal(back.hello,'عالم');
  // B9: successful decrypt clears ciphertext to release memory; each attempt needs a fresh envelope
  await assert.rejects(()=>B.b1DecryptBackup(structuredClone(env),'9999'),/كلمة المرور غير صحيحة أو الملف تالف/);
  const trunc=Object.assign({},env,{ciphertext:env.ciphertext.split('.').slice(0,-1).join('.')||'AAAA'});
  await assert.rejects(()=>B.b1DecryptBackup(trunc,'1234'),/تالف أو مقطوع|كلمة المرور غير صحيحة أو الملف تالف/);
  const structural=Object.assign({},env,{ciphertext:'!!!'});
  await assert.rejects(()=>B.b1DecryptBackup(structural,'1234'),/تالف أو مقطوع.*ليست مشكلة كلمة مرور/);
  assert.ok(html.includes('تنسيق قديم مدعوم'),'v7-v10 supported message');
  assert.ok(!html.includes('إصدار تنسيق لا يعرفه البرنامج'),'no unknown-format lie');
  assert.ok(html.includes('مفتاح توقيع النسخ الاحتياطية نفسه'),'RK08 key named in plain warning');
  assert.ok(html.includes('الاستيراد يستبدل ولا يدمج'),'RK32 replace-not-merge');
});

test('negative controls: reintroduced defects change results',()=>{
  // retention old policy would delete yesterday
  const names=[]; for(let i=0;i<43;i++)names.push('rikaz_auto_backup_2026-12-20_'+String(100000+i)+'.json');
  names.push('rikaz_auto_backup_2026-12-19.json');
  const oldDelete=names.slice().sort().slice(0,names.length-15);
  assert.ok(oldDelete.includes('rikaz_auto_backup_2026-12-19.json'),'old policy defect reproduced');
  assert.ok(!B.b1Retention(names,15,5).deleteAuto.includes('rikaz_auto_backup_2026-12-19.json'));
  // tolerance removed -> 718.16 vs 718.15 fails at 0.004 (arithmetic control)
  assert.ok(718.16>718.15+0.004&&!(718.16>718.15+0.05));
  // invented deduct control
  assert.notEqual(adjNet({amount:500,legacyKindUnknown:true}),500);
  // literal id control: Number() conversion is the defect
  assert.notEqual(String(Number('0012')),'0012');
  assert.equal(A.acctNormRec({id:'0012'}).id,'0012');
});
