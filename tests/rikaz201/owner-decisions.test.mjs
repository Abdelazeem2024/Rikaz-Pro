// Owner decisions 2027-01-01 (held 1.3.48, no version) — behavioral guards.
// قاعدة اليقين: worked numbers through shipped cores + negative controls.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const rust=fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
function fnSrc(name){const st=html.indexOf('function '+name+'(');assert.ok(st>=0,name);
  let i=html.indexOf('{',st),d=0,inS=null,esc=false;
  for(;i<html.length;i++){const ch=html[i];
    if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
    if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
    if(ch==='{')d++;else if(ch==='}'&&--d===0)return html.slice(st,i+1);}
  throw new Error(name);}
const H=new Function([fnSrc('isoDate'),fnSrc('numStrict'),fnSrc('n2'),fnSrc('retNet'),fnSrc('retCash'),fnSrc('adjNet')].join('\n')
  +';return{isoDate,numStrict,n2,retNet,retCash,adjNet};')();
const {isoDate,n2,retNet,retCash,adjNet}=H;
const C=new Function('n2','isoDate','retNet','retCash','adjNet','acctToday',
  seg('/*B25-CORE-START*/','/*B25-CORE-END*/')
  +';return{acctCommission,acctSameId,acctKey,acctDocDelegate};')
  (n2,isoDate,retNet,retCash,adjNet,()=>'2026-01-31');
const CUST=new Function('acctSameId','acctKey','acctDocDelegate',
  seg('/*CUSTODY-CORE-START*/','/*CUSTODY-CORE-END*/')+';return{custodyCompute,custodyReportText};')
  (C.acctSameId,C.acctKey,C.acctDocDelegate);

test('1234 accepted as profits password; 123 still refused',()=>{
  const core=seg('/*BANDE-RECOVERY-START*/','/*BANDE-RECOVERY-END*/');
  const {pwProfitPasswordOk}=new Function(core+';return{pwProfitPasswordOk};')();
  assert.equal(pwProfitPasswordOk('1234'),true);
  assert.equal(pwProfitPasswordOk('123'),false);
  assert.ok(!html.includes('1234 كلمة معروفة ومرفوضة'));
  // negative control: reintroducing rejection breaks it
  const mut=new Function(core.replace("return /^[A-Za-z0-9","if(t==='1234') return false; return /^[A-Za-z0-9")
    +';return{pwProfitPasswordOk};')();
  assert.equal(mut.pwProfitPasswordOk('1234'),false,'negative control');
});

test('export/backup filename = date + time everywhere',()=>{
  const {localDateTimeStr}=new Function(seg('const localDateStr','// يجمع كل بيانات')
    +';return{localDateTimeStr};')();
  assert.equal(localDateTimeStr(new Date(2027,0,1,7,44,26)),'2027-01-01_074426');
  assert.ok(html.includes("const filename=((encrypted&&!_plainNoPw)?'rikaz_encrypted_backup_':'rikaz_backup_')+localDateTimeStr()+(_plainNoPw?'_plain':'')+'.json'"));
  assert.ok(html.includes("let filename='rikaz_auto_backup_'+localDateTimeStr()+(_plan.mode==='plain-complete'?'_plain':'')+'.json'"),'auto name date+time, plain copy named _plain');
  assert.ok(html.includes("'rikaz_corrupt_rows_'+localDateTimeStr()"));
  assert.ok(html.includes("'rikaz_good_rows_'+localDateTimeStr()"));
  assert.ok(!html.includes("rikaz_backup_'+localDateStr()"),'no date-only export name remains');
});

test('no program password: message, then save/export proceed normally plain',()=>{
  const exp=seg('async function _exportData(encrypted)','function preImportBackupName');
  assert.ok(exp.includes('_plainNoPw=true'),'plain fallback set');
  assert.ok(exp.includes('لا كلمة مرور للبرنامج — التصدير المشفّر يحتاج كلمة مرور'),'message shown');
  assert.ok(exp.includes("saveDialogMetaStreamed(filename,meta,(encrypted&&!_plainNoPw)?_pwRecord:null)"),'file written (B9 streamed)');
  assert.ok(exp.includes('JSON كامل غير مشفّر — لا كلمة مرور للبرنامج'),'success names plain honestly');
  assert.ok(!exp.includes("showToast('❌ '+NO_PROGRAM_PW_MSG)"),'no hard refusal remains');
  // daily backup + import already normal without password
  assert.ok(html.includes('b1NoPwBackupPlan'),'daily plain-complete plan');
});

test('sound return -> rep custody, shown as return on first day only',()=>{
  const input={delegateId:7,products:[{id:10,name:'كالسيوم',unit:'عبوة'}],clients:[{id:1,delegateId:7}],
    moves:[{id:1,kind:'load',delegateId:7,prodId:10,prodName:'كالسيوم',qty:10,date:'2026-01-01'}],
    invoices:[{id:1,date:'2026-01-02',clientId:1,delegateId:7,items:[{prodId:10,prodName:'كالسيوم',qty:10}]}],
    returns:[{id:1,date:'2026-01-03',clientId:1,delegateId:7,items:[{prodId:10,prodName:'كالسيوم',qty:2}]}]};
  const day1=CUST.custodyCompute({...input,cutoff:'2026-01-03',today:'2026-01-03'});
  assert.equal(day1.rows[0].qty,2,'return is in rep custody (car), not warehouse');
  assert.deepEqual(day1.returnsToday.map(r=>[r.name,r.qty]),[['كالسيوم',2]]);
  const txt1=CUST.custodyReportText({delegateName:'أ',date:'2026-01-03',
    loadedToday:day1.loadedToday,returnsToday:day1.returnsToday,deductions:day1.deductions,rows:day1.rows});
  assert.ok(txt1.includes('مرتجع اليوم — رجع لعهدة المندوب'),'first day shows return');
  const day2=CUST.custodyCompute({...input,cutoff:'2026-01-04',today:'2026-01-04'});
  assert.equal(day2.rows[0].qty,2,'still in car next day');
  assert.deepEqual(day2.returnsToday,[],'not labelled return after first day');
  const txt2=CUST.custodyReportText({delegateName:'أ',date:'2026-01-04',
    loadedToday:day2.loadedToday,returnsToday:day2.returnsToday,deductions:day2.deductions,rows:day2.rows});
  assert.ok(!txt2.includes('مرتجع اليوم'),'no filler next day');
  // no loading source: warehouse return, custody stays 0, never negative
  const noLoad=CUST.custodyCompute({delegateId:7,products:[{id:10,name:'كالسيوم'}],
    clients:[{id:1,delegateId:7}],moves:[],invoices:[],returns:input.returns,
    cutoff:'2026-01-03',today:'2026-01-03'});
  assert.deepEqual(noLoad.rows,[]); assert.deepEqual(noLoad.returnsToday,[]);
  // corrupt negative return qty neither eats custody nor shows (وكيل اليقين r2)
  const neg=CUST.custodyCompute({...input,returns:[...input.returns,
    {id:2,date:'2026-01-03',clientId:1,delegateId:7,items:[{prodId:10,prodName:'كالسيوم',qty:-1}]}],
    cutoff:'2026-01-03',today:'2026-01-03'});
  assert.equal(neg.rows[0].qty,2,'negative return does not eat custody');
  assert.deepEqual(neg.returnsToday.map(r=>r.qty),[2]);
});

test('commission: return 200 after collecting 1000 deducts commission (100 -> 80)',()=>{
  const clients=[{id:1,name:'عميل',delegateId:7}];
  const inv={id:1,num:1,date:'2026-01-05',clientId:1,delegateId:7,net:1000,paid:0,
    items:[{lineId:'L1',prodId:10,prodName:'كالسيوم',qty:10,price:100,total:1000,cost:60}]};
  const col={id:1,date:'2026-01-06',clientId:1,delegateId:7,amount:1000};
  const ret={id:1,num:1,date:'2026-01-10',clientId:1,delegateId:7,invoiceId:1,total:200,cashRefunded:0,
    items:[{prodId:10,prodName:'كالسيوم',qty:2,price:100,total:200,invoiceId:1}]};
  const comm=(rets,from,to)=>C.acctCommission([inv],rets,[col],{id:7,commRate:10},from,to,[],clients,{});
  assert.equal(comm([],'2026-01-01','2026-01-31').comm,100);
  assert.equal(comm([ret],'2026-01-01','2026-01-31').comm,80,'no-cash return deducts');
  assert.equal(comm([{...ret,cashRefunded:200}],'2026-01-01','2026-01-31').comm,80,'cash return deducts');
  const febRet={...ret,date:'2026-02-10'};
  assert.equal(comm([febRet],'2026-01-01','2026-01-31').comm,100,'January untouched');
  assert.equal(comm([febRet],'2026-02-01','2026-02-28').comm,-20,'February clawback -20');
  assert.equal(comm([febRet],'2026-01-01','2026-02-28').comm,80);
});

test('WhatsApp invoice ON: buttons, stored record, PNG+PDF, stale refused, no cost',()=>{
  assert.ok(html.includes('data-fn-click="waShareLastInvoice">💬 واتساب'));
  assert.ok(html.includes('data-fn-click="waShareInvoiceById"'));
  assert.ok(html.includes('id="waPreview"')&&html.includes('id="waChatBtn"')&&html.includes('id="waImgBtn"'));
  const share=seg('async function waShareInvoice(','async function printFilteredInvoices');
  assert.ok(share.includes("idbGet('invoices'"),'stored record only');
  assert.ok(share.includes('إجمالي الفاتورة')&&share.includes('المسدَّد')&&share.includes('رصيد العميل بعد الفاتورة')&&share.includes('صافي − مدفوع عليها'));
  assert.ok(!/cost|profit|تكلفة|ربح/i.test(share),'never cost/profit');
  assert.ok(html.includes('الفاتورة تغيّرت — أغلق وأعد فتح واتساب'),'stale invoice refused');
  assert.ok(html.includes('لا رقم صالح للعميل — أرسل الصورة واختر المستلم'));
  assert.ok(html.includes("cv.toBlob(b=>b?res(b)"),'clear PNG pages');
  assert.ok(rust.includes('ends_with(".png")'),'Rust accepts PNG by magic');
  for(const fn of ['waChatNow','waImgNow','waShareLastInvoice','waShareInvoiceById'])
    assert.ok(html.includes("'"+fn+"'"),fn+' allowlisted');
});

test('update channel code ON updates-only; registration update-pair or honest refusal',()=>{
  assert.ok(html.includes("const UPDATE_CONFIG=/*__UPDATE_CONFIG__*/{feedUrl:'',publicKey:'',announceUrl:'',announcePublicKey:''}"),
    'config injected at release build, never hand-edited');
  assert.ok(html.includes('updateCheckNow')||html.includes('function updateCheck'));
  const target=JSON.parse(fs.readFileSync(path.join(root,'tools/update/deploy-target.json'),'utf8'));
  const announcePresent=(target.announceHosts&&target.announceHosts.length)||target.announcePublicKey;
  assert.ok(!announcePresent,'updates-only: no announcement fields in deploy-target');
  const empty=!target.feedHosts.length&&!target.publicKey;
  const registered=target.feedHosts.length>0&&!!target.publicKey;
  assert.ok(empty||registered,'never half-filled');
  const checklist=fs.readFileSync(path.join(root,'docs/auto-update-activation-checklist.md'),'utf8');
  assert.ok(checklist.includes('Rikaz-Updates'),'channel host named in checklist');
});

test('chunked memory: incremental parser equals JSON.parse at every slice size',async()=>{
  const core=seg('/*CHUNKED-IMPORT-START*/','/*CHUNKED-IMPORT-END*/');
  const {b1ChunkedJsonParser,b1ParseBackupChunked}=new Function(core+';return{b1ChunkedJsonParser,b1ParseBackupChunked};')();
  const parseChunks=(text,size)=>{const p=b1ChunkedJsonParser({});
    for(let i=0;i<text.length;i+=size)p.feed(text.slice(i,i+size));return p.finish();};
  const samples=['{"a":1,"b":[1,2,{"c":"x\\u0041\\n\\"q\\""}],"d":null,"e":true,"f":-1.5e3,"g":{},"h":[]}',
    '{"invoices":[{"id":1,"name":"كالسيوم ٠٠١٢","items":[{"qty":2,"price":100.50}]}],"settings":{"company":"روزيتا"}}',
    '[1,"two",false,null,{"x":[]}]','{"a":"\\ud83d\\ude00"}','\ufeff{"bom":1}',
    String.raw`{"a":"\\"}`,String.raw`{"a":"\\\\","b":"x\\y\\","c":"\\\"q"}`,
    '{"n":'+'1'.repeat(100)+'}'];
  for(const s of samples)for(const size of [1,2,3,7,64,10000])
    assert.equal(JSON.stringify(parseChunks(s,size)),JSON.stringify(JSON.parse(s.replace(/^\ufeff/,''))));
  // وكيل اليقين break 2027-01-01: a \\ pair split between slices (incl. the
  // exact 4MB boundary) must not refuse a valid file — every split point:
  for(const s of samples)for(let cut=0;cut<=s.length;cut++){
    const p=b1ChunkedJsonParser({}); p.feed(s.slice(0,cut)); p.feed(s.slice(cut));
    assert.equal(JSON.stringify(p.finish()),JSON.stringify(JSON.parse(s.replace(/^\ufeff/,''))),'split at '+cut+' of '+s.slice(0,24));
  }
  const edge='{"a":"'+'x'.repeat(4*1024*1024-9)+'\\\\","b":2}';
  const ep=b1ChunkedJsonParser({}); ep.feed(edge.slice(0,4*1024*1024)); ep.feed(edge.slice(4*1024*1024));
  assert.equal(ep.finish().b,2,'backslash pair straddling the 4MB slice boundary');
  for(const bad of ['{"a":1,"a":2}','{"__proto__":1}','{"a":1','{"a":}','[1,]','{"a":01}','{"a":1} extra',''])
    assert.throws(()=>parseChunks(bad,3),undefined,'reject '+bad);
  // 50k invoices: chunked parse, exact records, bounded slices
  const invs=[];for(let i=0;i<50000;i++)invs.push({id:i+1,num:i+1,date:'2026-01-05',clientId:(i%200)+1,net:1000,paid:600,
    items:[{prodId:10,qty:10,price:100,total:1000,cost:60}]});
  const big=JSON.stringify({app:'rikaz',version:11,invoices:invs});
  async function* slices(){for(let i=0;i<big.length;i+=4*1024*1024)yield big.slice(i,i+4*1024*1024);}
  const data=await b1ParseBackupChunked(slices());
  assert.equal(data.invoices.length,50000);
  assert.equal(data.invoices[49999].id,50000);
  assert.equal(JSON.stringify(data.invoices[12345]),JSON.stringify(invs[12345]));
  // wiring: file import + restore + read-back all chunked; whole text never assembled
  assert.ok(html.includes('b1ParseBackupChunked(_slices()'),'file import chunked');
  assert.ok(html.includes('readBackupChunked(dir,filename,true)'),'restore/read-back chunked');
  assert.ok(!seg('async function importData(event)','let _importInput').includes('text+='),'import path never assembles whole text (encrypted decrypt remains whole-plaintext, named partial)');
  assert.ok(html.includes('await _rawRowsPaged(store, rows =>'),'book loads page-parsed');
});
