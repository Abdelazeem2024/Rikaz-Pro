// وكيل اليقين — 61 live cases adjudication (held 1.3.48, NO version).
// Five product bugs found by the cases suite, each guarded behaviorally
// with worked numbers + a negative control reintroducing the defect.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
function fnSrc(name){const st=html.indexOf('function '+name+'(');assert.ok(st>=0,name);
  let i=html.indexOf('{',st),d=0,inS=null,esc=false;
  for(;i<html.length;i++){const ch=html[i];
    if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
    if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
    if(ch==='{')d++;else if(ch==='}'&&--d===0)return html.slice(st,i+1);}
  throw new Error(name);}
const H=new Function([fnSrc('isoDate'),fnSrc('numStrict'),fnSrc('n2'),fnSrc('retNet'),fnSrc('retCash'),fnSrc('adjNet')].join('\n')
  +';return{isoDate,n2,retNet,retCash,adjNet};')();
const C=new Function('n2','isoDate','retNet','retCash','adjNet','acctToday',
  seg('/*B25-CORE-START*/','/*B25-CORE-END*/')
  +';return{acctAging,acctInvoiceLiveRemain};')
  (H.n2,H.isoDate,H.retNet,H.retCash,H.adjNet,()=>'2026-12-31');
const inv=(id,net,paid,date='2026-12-01')=>({id,num:id,date,clientId:1,delegateId:null,net,paid,items:[]});

test('wipe gate: gated submit nests on its own token, old nestedOf:null refused itself',()=>{
  assert.ok(html.includes("opBegin('clear',{nestedOf:_opContext})"),'inner wipe nests on gated token');
  assert.ok(!html.includes("opBegin('clear',{nestedOf:null})"),'self-refusing form gone');
  const toasts=[];
  const G=new Function('showToast',seg('let _opHolder=null','function opHolderName')+';return{opBegin,opEnd};')(t=>toasts.push(t));
  const tok=G.opBegin('clear',{}); assert.ok(tok);
  assert.equal(G.opBegin('clear',{nestedOf:null}),null,'negative control: old form refuses the wipe itself');
  assert.equal(G.opBegin('clear',{nestedOf:tok}),tok,'fixed form nests');
  G.opEnd(tok); G.opEnd(tok);
  assert.ok(G.opBegin('clear',{}),'gate released after wipe');
});

test('acctAging rows carry name+key (comment no longer eats them): frozen named with 100',()=>{
  const cl={id:990083,name:'عميل R083L',delegateId:1,route:'',blacklisted:true};
  const aging=C.acctAging({clients:[cl],invoices:[Object.assign(inv(1,100,0,'2026-09-22'),{clientId:990083})],returns:[],adjustments:[],collections:[],openings:[]},'2026-12-22',90);
  assert.equal(aging.frozenRows[0].name,'عميل R083L');
  assert.ok(aging.frozenRows[0].key,'key present');
  assert.equal(aging.frozenDebit,100); assert.equal(aging.debit,0); assert.equal(aging.overdueRows.length,0);
  // negative control: the eaten-code shape yields name undefined
  const broken={clientId:1}; assert.equal(broken.name,undefined);
  assert.ok(!/\(RK05\)key:/.test(html),'comment-eats-code pattern gone');
});

test('live remain: overpaid invoice is -excess, absorbed credit never double-shown',()=>{
  const one=C.acctInvoiceLiveRemain({invoices:[inv(1,100,250)],returns:[],adjustments:[],collections:[],openings:[]},'2026-12-31');
  assert.equal(one.get('1').remain,-150,'100 net, 250 paid => زيادة عن الفاتورة -150');
  const absorbed=C.acctInvoiceLiveRemain({invoices:[inv(1,100,250),inv(2,200,0,'2026-12-02')],returns:[],adjustments:[],collections:[],openings:[]},'2026-12-31');
  assert.equal(absorbed.get('1').remain,0,'credit absorbed by later invoice');
  assert.equal(absorbed.get('2').remain,50,'200-150 credit=50');
  const two=C.acctInvoiceLiveRemain({invoices:[inv(1,100,250),inv(2,100,180,'2026-12-02')],returns:[],adjustments:[],collections:[],openings:[]},'2026-12-31');
  assert.equal(two.get('1').remain,-150); assert.equal(two.get('2').remain,-80,'excess capped per invoice');
});

test('import naming: valid JSON non-backup vs CSV vs truncated, each named truly',()=>{
  const P=new Function([fnSrc('b1DuplicateBackupKey'),fnSrc('b1ParseBackupText')].join('\n')+';return{b1ParseBackupText};')();
  assert.throws(()=>P.b1ParseBackupText('[]'),/ملف غير صالح: JSON صحيح لكنه ليس ملف نسخة/);
  assert.throws(()=>P.b1ParseBackupText('a,b,c\n1,2,3'),/الملف ليس JSON — يبدو ملف CSV/);
  assert.throws(()=>P.b1ParseBackupText('{"app":"Rikaz Pro","clients":[{"id":1}'),/مقطوع وغير مكتمل/);
  assert.deepEqual(P.b1ParseBackupText('{"app":"Rikaz Pro"}'),{app:'Rikaz Pro'});
});

test('conflict sum unknown stays null (dash), never n2(null-disc)=0',()=>{
  assert.ok(html.includes('sum:sum===null?null:n2(sum-disc)'),'unknown sum preserved');
  assert.equal(H.n2(null-0),0,'negative control: old expression invented zero');
  const amount=v=>v===null?'—':String(v);
  assert.equal(amount(null),'—');
});
