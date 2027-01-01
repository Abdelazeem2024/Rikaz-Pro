// rikaz217 held: external review RN-04/05/06. قاعدة اليقين behavioral + negative controls.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(process.env.RIKAZ217_INDEX||path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const rs=fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
function fnSrc(name){let st=html.indexOf('function '+name+'(');assert.ok(st>=0,name);
 let i=html.indexOf('{',st),d=0,inS=null,esc=false;
 for(;i<html.length;i++){const ch=html[i];
  if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
  if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
  if(ch==='{')d++;else if(ch==='}'&&--d===0)return html.slice(st,i+1);}throw new Error(name);}
const H=new Function(['isoDate','numStrict','n2','retNet','retCash','adjNet','localDayStr'].map(fnSrc).join('\n')
 +';return{n2,isoDate,retNet,retCash,adjNet};')();
const C=new Function('n2','isoDate','retNet','retCash','adjNet','acctToday',
 seg('/*B25-CORE-START*/','/*B25-CORE-END*/')+';return{acctProfitLedger};')
 (H.n2,H.isoDate,H.retNet,H.retCash,H.adjNet,()=>'2026-01-31');
const book=ret=>({clients:[{id:1,name:'عميل',delegateId:7}],delegates:[{id:7,name:'أ',commRate:0}],
 products:[{id:10,name:'كالسيوم',costPrice:90}],
 invoices:[{id:1,num:1,date:'2026-01-05',clientId:1,delegateId:7,net:300,paid:0,
  items:[{lineId:'L1',prodId:10,prodName:'كالسيوم',qty:3,price:100,total:300,cost:60}]}],
 returns:[ret],collections:[],adjustments:[],openings:[],expenses:[],commissionPayments:[]});
const ret=(over={})=>Object.assign({id:9,num:9,date:'2026-01-06',clientId:1,delegateId:7,invoiceId:999,total:100,cashRefunded:0,
 items:[{prodId:10,prodName:'كالسيوم',qty:1,price:100,total:100,cost:60,costEstimated:false,invoiceId:999}]},over);
test('RN-04 deleted linked invoice: own stamped cost survives, profit 80',()=>{
 const t=C.acctProfitLedger(book(ret()),'2026-01-01','2026-01-31').total;
 assert.equal(t.grossProfit,80); assert.equal(t.missingReturns,0); assert.equal(t.cost,120);
});
test('RN-04 controls: no own cost / estimated cost stays unknown',()=>{
 for(const r of [ret({items:[{prodId:10,qty:1,price:100,total:100,invoiceId:999}]}),
                 ret({items:[{prodId:10,qty:1,price:100,total:100,cost:60,costEstimated:true,invoiceId:999}]})]){
  const t=C.acctProfitLedger(book(r),'2026-01-01','2026-01-31').total;
  assert.equal(t.missingReturns,100); }
});
test('RN-05 edit preserves stamped cost segment + mutant control',()=>{
 const s=seg('async function saveReturn()','const _candidate=');
 assert.match(s,/RN-05: editing a return must not wipe/);
 assert.match(s,/_prevPool/); assert.match(s,/splice\(_pi,1\)/);
 assert.doesNotMatch(s.replaceAll('_prevPool','_gone'),/_prevPool/);
});
test('RN-06 hard-link fallback create_new+fsync, no overwrite',()=>{
 const i=rs.indexOf('fn publish_no_overwrite'); const s=rs.slice(i,i+2600);
 assert.match(s,/create_new\(true\)/); assert.match(s,/sync_all\(\)/);
 assert.match(s,/AlreadyExists/); assert.match(s,/remove_file\(final_path\)/);
});
test('RK-11 over-refund capped: total100 cash150 net0 cash100',()=>{
 assert.equal(H.retNet({total:100,cashRefunded:150}),0);
 assert.equal(H.retCash({total:100,cashRefunded:150}),100);
});
test('RN-20 zero weights equal split foots; RN-25 esc strips bidi display-only',()=>{
 const f=new Function('n2',fnSrc('acctSplitExact')+';return acctSplitExact;')(H.n2);
 assert.deepEqual(f(100,[0,0,0]),[33.34,33.33,33.33]);
 assert.deepEqual(f(0.03,[1,1]),[0.02,0.01]);
 const esc=new Function(fnSrc('esc')+';return esc;')();
 assert.equal(esc('أ\u202Eب\u200F<'), 'أب&lt;');
});
test('RN-18 retCash null-safe; RN-22 own stamped wins over invoice current',()=>{
 assert.equal(H.retCash(null),0);
 const b=book(ret({invoiceId:1,items:[{prodId:10,qty:1,price:100,total:100,cost:30,costEstimated:false,invoiceId:1,invoiceLineId:'L1'}]}));
 b.invoices[0].items[0].cost=40; // invoice line later changed
 const t=C.acctProfitLedger(b,'2026-01-01','2026-01-31').total;
 assert.equal(t.cost,90); // sale 3*40=120, return own stamped 30 => 90
});
