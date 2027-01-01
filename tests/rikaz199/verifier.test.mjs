// وكيل اليقين verifier (held 1.3.48, NO version) — gaps found auditing
// bands A-E against every source item. Behavioral + negative controls.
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
  +';return{acctOver2Dec,acctLastPurchasePrice,acctBookProblems,acctEditGuardProblems,acctCollectionAllocationProblems};')
  (H.n2,H.isoDate,H.retNet,H.retCash,H.adjNet,()=>'2026-01-31');
const book=o=>Object.assign({clients:[{id:1,name:'عميل',delegateId:7}],delegates:[{id:7,name:'أ',commRate:10}],
  products:[{id:10,name:'كالسيوم',stock:0,costPrice:60}],invoices:[],returns:[],collections:[],
  adjustments:[],openings:[],expenses:[],commissionPayments:[],custodyMoves:[],purchases:[],
  purchaseReturns:[],suppliers:[],supplierPayments:[],financiers:[],finTransactions:[],finSettlements:[]},o);
const inv=(id,qty,over={})=>Object.assign({id,num:id,date:'2026-01-05',clientId:1,delegateId:7,
  net:qty*100,paid:0,items:[{lineId:'L'+id,prodId:10,prodName:'كالسيوم',qty,price:100,total:qty*100,cost:60}]},over);

test('RK20 acctOver2Dec: 1.2300000001 named, legit 2-dec pass',()=>{
  assert.equal(C.acctOver2Dec(1.2300000001),true);
  assert.equal(C.acctOver2Dec(1.23),false); assert.equal(C.acctOver2Dec(0.29),false);
  assert.equal(C.acctOver2Dec(123456789.12),false); assert.equal(C.acctOver2Dec(1.005),true);
  // negative control: old 1e-7 tolerance accepted the defect value
  const old=v=>Math.abs(v-H.n2(v))>0.0000001;
  assert.equal(old(1.2300000001),false,'old tolerance hid it');
});

test('RK12 edit into negative stock allowed like creation, named in book check; other breakage blocks',()=>{
  const before=book({invoices:[inv(1,5)]}), after=book({invoices:[inv(1,50)]});
  assert.ok(C.acctBookProblems(after,{}).some(m=>m.includes('مخزون سالب')&&m.includes('-50')));
  assert.deepEqual(C.acctEditGuardProblems(before,after,{}),[]);
  // negative control: commission overpaid worsening still blocks
  const comm=paid=>book({invoices:[inv(1,10,{paid:1000})],
    commissionPayments:[{id:1,delegateId:7,date:'2026-01-06',amount:paid,method:'cash'}]});
  assert.ok(C.acctEditGuardProblems(comm(110),comm(1100),{}).length,'overpaid worsening blocked');
});

test('RK09 last purchase price shown in profits, never auto-applies, reversal excluded',()=>{
  const purchases=[
    {id:1,num:1,date:'2026-01-02',supplierId:9,items:[{prodId:10,qty:5,price:55,total:275}]},
    {id:2,num:2,date:'2026-01-20',supplierId:9,items:[{prodId:10,qty:5,price:70,total:350}]},
    {id:3,num:3,date:'2026-01-25',kind:'reversal',supplierId:9,items:[{prodId:10,qty:5,price:999,total:4995}]}];
  const last=C.acctLastPurchasePrice(purchases,10);
  assert.equal(last.price,70); assert.equal(last.date,'2026-01-20');
  assert.equal(C.acctLastPurchasePrice(purchases,99),null);
  assert.ok(html.includes('آخر سعر شراء')&&html.includes('يختلف عن التكلفة'),'profits list names it');
  // negative control: including reversal would read 999
  assert.notEqual(last.price,999);
});

test('Muse23 allocation excess: each named with amount, import total named',()=>{
  // invoice net 1000 paid 529.72 => remain 470.28; allocation 828.65 excess 358.37
  const b=book({invoices:[inv(1,10,{paid:529.72})],
    collections:[{id:1,num:1,date:'2026-01-06',clientId:1,delegateId:7,amount:828.65,method:'cash',
      allocations:[{invoiceId:1,amount:828.65}]}]});
  const probs=C.acctCollectionAllocationProblems(b);
  assert.ok(probs.some(m=>m.includes('828.65')&&m.includes('470.28')&&m.includes('358.37')),probs.join('|'));
  assert.ok(html.includes('إجمالي المشاكل')&&html.includes('توزيع تحصيل يتجاوز متبقي فاتورته'),
    'import confirmation names total + allocation count, not only first 10');
  // negative control: allocation within remain is clean
  const ok=book({invoices:[inv(1,10,{paid:529.72})],
    collections:[{id:1,num:1,date:'2026-01-06',clientId:1,delegateId:7,amount:470.28,method:'cash',
      allocations:[{invoiceId:1,amount:470.28}]}]});
  assert.deepEqual(C.acctCollectionAllocationProblems(ok),[]);
});

test('Muse28 literal exceptions named; Muse30 build.yml gone',()=>{
  for(const phrase of ['استثناءات التطبيق بالاسم','قائمة إلغاء الترخيص الموقّعة تبقى قائمة هذا الجهاز',
    'لا يخفض تفعيلًا أعلى','مسودة الجهاز الجارية لا تُدهس','لا تُطبَّق في الدفاتر',
    'كلمة مرور صريحة قديمة تُسقَط إن وُجدت بصمتها','حزمة المساعد (~237MB) خارج الملف'])
    assert.ok(html.includes(phrase),phrase);
  assert.ok(!fs.existsSync(path.join(root,'.github/workflows/build.yml')),'build.yml deleted from tree');
  assert.ok(fs.existsSync(path.join(root,'.github/workflows/tests.yml')),'one Tests+Build run remains');
});
