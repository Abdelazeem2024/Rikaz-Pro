// Band A accounting (held 1.3.48, no version bump) — behavioral guards.
// وكيل اليقين: worked numbers end-to-end through the shipped ledgers.
// Negative controls at the end reintroduce defects and must change results.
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
  +';return{isoDate,numStrict,n2,retNet,retCash,adjNet};')();
const {isoDate,numStrict,n2,retNet,retCash,adjNet}=H;
function core(src){return new Function('n2','isoDate','retNet','retCash','adjNet','acctToday',src
  +';return{acctNumStrict,acctClientLedger,acctDelegateLedger,acctPerfLedger,acctProductLedger,'
  +'acctProfitLedger,acctInventory,acctCustodyBalances,custodyCompute:undefined,acctAging,acctBookProblems,'
  +'acctInvoiceLiveRemain,acctReturnAllocations,acctSplitExact,acctCommission,acctClientBalanceAsOf,'
  +'acctReversalDoc,acctSameId,acctKey,acctDocDelegate};')
  (n2,isoDate,retNet,retCash,adjNet,()=>'2026-01-31');}
const C=core(seg('/*B25-CORE-START*/','/*B25-CORE-END*/'));
const CUST=new Function('acctSameId','acctKey','acctDocDelegate',
  seg('/*CUSTODY-CORE-START*/','/*CUSTODY-CORE-END*/')+';return{custodyCompute};')
  (C.acctSameId,C.acctKey,C.acctDocDelegate);
const book=o=>Object.assign({clients:[{id:1,name:'عميل',delegateId:7,route:'خط أ'}],
  delegates:[{id:7,name:'أ',commRate:10},{id:8,name:'ب',commRate:10}],
  products:[{id:10,name:'كالسيوم',itemType:'مغذي',costPrice:60}],
  invoices:[],returns:[],collections:[],adjustments:[],openings:[],expenses:[],
  commissionPayments:[],custodyMoves:[],purchases:[],purchaseReturns:[]},o);
const inv=(id,over={})=>Object.assign({id,num:id,date:'2026-01-05',clientId:1,delegateId:7,route:'خط أ',
  net:1000,paid:0,items:[{lineId:'L'+id,prodId:10,prodName:'كالسيوم',itemType:'مغذي',qty:10,price:100,total:1000,cost:60}]},over);
const ret=(id,over={})=>Object.assign({id,num:id,date:'2026-01-10',clientId:1,delegateId:8,total:200,cashRefunded:0,
  items:[{prodId:10,prodName:'كالسيوم',itemType:'مغذي',qty:2,price:100,total:200}]},over);

test('RK10/RK15/RK14 numbers and dates',()=>{
  assert.equal(numStrict('12.345'),12.345); assert.equal(numStrict('0.005'),0.005);
  assert.equal(numStrict('1.234'),1.234); assert.equal(C.acctNumStrict('12.345'),12.345);
  assert.equal(numStrict('1,234.56'),1234.56); assert.equal(numStrict('1.050,5'),1050.5);
  assert.equal(isoDate('٢٠٢٦-٠١-٠٥'),'2026-01-05'); assert.equal(isoDate('٠٥-٠١-٢٠٢٦'),'2026-01-05');
  assert.equal(isoDate('2026-02-31'),null);
  assert.ok(html.includes("isoDate(a.date)||'9999-12-31'"),'date sorts compare ISO');
});

test('RK-01 linked return cost only from its invoice line; Muse29 unlinked unknown, null net',()=>{
  // invoice line has NO cost; another sale has cost 60 — must not be borrowed
  const b=book({invoices:[inv(1,{items:[{lineId:'L1',prodId:10,prodName:'كالسيوم',qty:10,price:100,total:1000}]}),
      inv(2,{date:'2026-01-06',net:100,items:[{lineId:'L2',prodId:10,prodName:'كالسيوم',qty:1,price:100,total:100,cost:60}]})],
    returns:[ret(1,{invoiceId:1,items:[{prodId:10,prodName:'كالسيوم',qty:2,price:100,total:200,invoiceId:1,invoiceLineId:'L1'}]})]});
  const led=C.acctProfitLedger(b,'2026-01-01','2026-01-31',{});
  assert.equal(led.total.missingReturns,200); assert.equal(led.total.profitComplete,false);
  assert.equal(led.total.netProfit,null);
  // unlinked return with stamped estimated cost: unknown, not estimated-complete
  const b2=book({invoices:[inv(1)],returns:[ret(1,{items:[{prodId:10,prodName:'كالسيوم',qty:2,price:100,total:200,cost:60,costEstimated:true}]})]});
  const l2=C.acctProfitLedger(b2,'2026-01-01','2026-01-31',{});
  assert.equal(l2.total.missingReturns,200); assert.equal(l2.total.netProfit,null); assert.equal(l2.total.estimatedLines,0);
  // linked with stamped cost 60: sales 1000 ret 200 cost 480 gross 320
  const b3=book({invoices:[inv(1)],returns:[ret(1,{invoiceId:1,items:[{prodId:10,prodName:'كالسيوم',qty:2,price:100,total:200,invoiceId:1,invoiceLineId:'L1'}]})]});
  const l3=C.acctProfitLedger(b3,'2026-01-01','2026-01-31',{});
  assert.equal(l3.total.netSales,800); assert.equal(l3.total.cost,480); assert.equal(l3.total.grossProfit,320);
});

test('PDF16 explicit zero gift known vs absent unknown; PDF15 return coverage',()=>{
  const gift=book({invoices:[inv(1,{net:1000,items:[{lineId:'L1',prodId:10,prodName:'هدية',qty:10,price:100,total:1000,cost:0}]})]});
  const g=C.acctProfitLedger(gift,'2026-01-01','2026-01-31',{});
  assert.equal(g.total.profitComplete,true); assert.equal(g.total.grossProfit,1000);
  const absent=book({invoices:[inv(1,{items:[{lineId:'L1',prodId:10,prodName:'x',qty:10,price:100,total:1000}]})],
    returns:[ret(1,{total:50,items:[{prodId:10,prodName:'x',qty:1,price:50,total:50}]})]});
  const a=C.acctProfitLedger(absent,'2026-01-01','2026-01-31',{});
  assert.equal(a.total.salesCoverage,0); assert.equal(a.total.returnsCoverage,0);
  assert.ok(a.total.coverage<100); assert.equal(a.total.netProfit,null);
  const knownSaleUnknownRet=book({invoices:[inv(1)],returns:[ret(1,{total:50,items:[{prodId:10,prodName:'x',qty:1,price:50,total:50}]})]});
  const k=C.acctProfitLedger(knownSaleUnknownRet,'2026-01-01','2026-01-31',{});
  assert.equal(k.total.salesCoverage,100); assert.equal(k.total.returnsCoverage,0);
  assert.ok(k.total.coverage<100,'combined coverage never reads 100 with unknown return');
});

test('PDF12 header discount not per-line, item ranks; PDF13 estimated ranks labelled',()=>{
  const items=[1,2,3].map(i=>({lineId:'L'+i,prodId:10+i,prodName:'صنف'+i,qty:1,price:330,total:330,cost:100}));
  const b=book({products:items.map((it,i)=>({id:10+i+1,name:it.prodName,costPrice:100})),
    invoices:[inv(1,{net:950,items})]});
  const led=C.acctProfitLedger(b,'2026-01-01','2026-01-31',{});
  assert.equal(led.headerDiff,-40);
  for(const r of led.items.filter(r=>r.sales)) assert.equal(r.headerDiff,0);
  assert.equal(led.mostProfitable.length,3);
  const est=book({invoices:[inv(1,{items:[{lineId:'L1',prodId:10,prodName:'كالسيوم',qty:10,price:100,total:1000}]})]});
  const e=C.acctProfitLedger(est,'2026-01-01','2026-01-31',{estimateLegacyCost:true});
  assert.equal(e.mostProfitable.length,1); assert.equal(e.mostProfitable[0].estimatedLines,1);
  assert.ok(html.includes("r.estimatedLines?' ⚠️ تقديري'"));
});

test('PDF3 return attribution one rule: client/delegate/perf/product ledgers',()=>{
  const b=book({invoices:[inv(1)],returns:[ret(1,{invoiceId:1,items:[{prodId:10,prodName:'كالسيوم',qty:2,price:100,total:200,invoiceId:1}]})]});
  const cl7=C.acctClientLedger(b,{from:'2026-01-01',to:'2026-01-31',delegateId:7});
  const cl8=C.acctClientLedger(b,{from:'2026-01-01',to:'2026-01-31',delegateId:8});
  assert.equal(cl7.total.returnsGross,200); assert.equal(cl8.total.returnsGross,0);
  const dl=C.acctDelegateLedger(b,'2026-01-01','2026-01-31');
  assert.equal(dl.rows.find(r=>r.delegateId===7).returnsGross,200);
  assert.equal(dl.rows.find(r=>r.delegateId===8).returnsGross,0);
  const pf=C.acctPerfLedger(b,'2026-01-01','2026-01-31');
  assert.equal(pf.rows.find(r=>r.delegateId===7).returnsGross,200);
  assert.equal(C.acctProductLedger(b,'2026-01-01','2026-01-31',7).returnsGross,200);
  assert.equal(C.acctProductLedger(b,'2026-01-01','2026-01-31',8).returnsGross,0);
  assert.ok(html.includes('acctReturnAllocations(r,_invById)'),'returns report rows allocated');
});

test('PDF4 paid net unified delegate vs perf; RK11 cash cap',()=>{
  assert.equal(retCash({total:200,cashRefunded:201}),200);
  assert.equal(retNet({total:200,cashRefunded:201}),0);
  const b=book({invoices:[inv(1,{paid:1000})],
    returns:[ret(1,{invoiceId:1,total:300,cashRefunded:300,items:[{prodId:10,prodName:'x',qty:3,price:100,total:300,invoiceId:1}]})]});
  const dl=C.acctDelegateLedger(b,'2026-01-01','2026-01-31').rows.find(r=>r.delegateId===7);
  const pf=C.acctPerfLedger(b,'2026-01-01','2026-01-31').rows.find(r=>r.delegateId===7);
  assert.equal(dl.paidNet,700); assert.equal(pf.paid,700); assert.equal(pf.remaining,0);
  assert.ok(html.includes('إجمالي المسدد الصافي'));
  const alloc=C.acctReturnAllocations({total:200,cashRefunded:201,items:[]},new Map());
  assert.equal(alloc[0].cash,200); assert.equal(alloc[0].net,0);
});

test('PDF5 prev balance as-of invoice incl same day; PDF6/7 live remain + reversal',()=>{
  const b=book({invoices:[inv(1,{net:300,paid:0,items:[]}),inv(2,{net:1000,paid:0,items:[]})]});
  assert.equal(C.acctClientBalanceAsOf(b,1,'2026-01-05','invoices',2),300);
  assert.ok(!html.includes('_dayBefore(inv.date)'));
  const b2=book({invoices:[inv(1,{remain:1000})],
    collections:[{id:1,num:1,date:'2026-01-20',clientId:1,delegateId:7,amount:1000}]});
  assert.equal(C.acctInvoiceLiveRemain(b2,'2026-01-31').get('1').remain,0);
  const rev=C.acctReversalDoc('invoices',{id:1,num:1,net:1000,paid:0,remain:1000,items:[]},'2026-01-20',99);
  assert.equal(rev.remain,-1000);
  const b3=book({invoices:[inv(1),Object.assign(rev,{clientId:1,delegateId:7,items:[]})]});
  const live=C.acctInvoiceLiveRemain(b3,'2026-01-31');
  assert.equal(live.get('1').remain,0); assert.equal(live.get('1').reversed,true);
  assert.equal(live.get('99').remain,0); assert.equal(live.get('99').reversal,true);
  assert.ok(html.includes('مستند عكسي — إلغاء'));
});

test('PDF10 unreadable date named in book problems',()=>{
  const b=book({invoices:[inv(1,{date:'2026-02-31',net:700,items:[]})]});
  const probs=C.acctBookProblems(b,{today:'2026-01-31'});
  assert.ok(probs.some(m=>m.includes('تاريخها غير مقروء')&&m.includes('700')),probs.join('|'));
});

test('custody owner rule: no load = warehouse, custody 0, never negative; with load return to custody',()=>{
  const noLoad=book({openings:[{id:1,openingType:'inventory',prodId:10,qty:100,date:'2026-01-01'}],
    invoices:[inv(1,{items:[{prodId:10,prodName:'كالسيوم',qty:8,price:100,total:800}]})],
    returns:[ret(1,{delegateId:7,total:300,items:[{prodId:10,prodName:'كالسيوم',qty:3,price:100,total:300}]})]});
  assert.equal(C.acctInventory(noLoad,null).byProduct.get('10').qty,95); // 100-8+3 warehouse
  const bal=C.acctCustodyBalances(noLoad,null);
  for(const r of bal.values()) assert.ok(r.sound>=0&&r.damaged>=0);
  assert.equal([...bal.values()].reduce((s,r)=>s+r.sound,0),0);
  const comp=CUST.custodyCompute({moves:[],invoices:noLoad.invoices,returns:noLoad.returns,
    products:noLoad.products,clients:noLoad.clients,delegateId:7,cutoff:'2026-01-31',today:'2026-01-31'});
  assert.equal(comp.rows.reduce((s,r)=>s+r.qty,0),0);
  assert.ok(!comp.warnings.some(w=>w.includes('عهدة سالبة')));
  const withLoad=book({openings:[{id:1,openingType:'inventory',prodId:10,qty:100,date:'2026-01-01'}],
    custodyMoves:[{id:1,kind:'load',delegateId:7,prodId:10,qty:5,date:'2026-01-02'}],
    invoices:[inv(1,{items:[{prodId:10,prodName:'كالسيوم',qty:8,price:100,total:800}]})],
    returns:[ret(1,{delegateId:7,total:300,items:[{prodId:10,prodName:'كالسيوم',qty:3,price:100,total:300}]})]});
  // warehouse 100-5load-3excess sale=92; custody 5-5+3return=3
  assert.equal(C.acctInventory(withLoad,null).byProduct.get('10').qty,92);
  assert.equal([...C.acctCustodyBalances(withLoad,null).values()][0].sound,3);
  const comp2=CUST.custodyCompute({moves:withLoad.custodyMoves,invoices:withLoad.invoices,returns:withLoad.returns,
    products:withLoad.products,clients:withLoad.clients,delegateId:7,cutoff:'2026-01-31',today:'2026-01-31'});
  assert.equal(comp2.rows.find(r=>r.prodId===10).sound,3,'engines agree RK17');
});

test('Muse12 aging buckets = debit, future named; Muse13/14/15 frozen + attributed labels',()=>{
  const b=book({invoices:[inv(1)],
    collections:[{id:1,num:1,date:'2026-02-15',clientId:1,delegateId:7,amount:400}]});
  const ag=C.acctAging(b,'2026-01-31',90);
  const bucketSum=Object.values(ag.buckets).reduce((s,v)=>s+v,0);
  assert.equal(bucketSum,1000); assert.equal(ag.debit,1000); assert.equal(ag.futureExcluded,-400);
  const frozenBook=book({clients:[{id:1,name:'مجمّد',delegateId:7,route:'خط أ',blacklisted:true,blacklistedAt:'2026-01-01'}],
    invoices:[inv(1,{paid:1000})]});
  const led=C.acctClientLedger(frozenBook,{from:'2026-01-01',to:'2026-01-31',bl:'history'});
  assert.equal(led.total.sales,1000); assert.equal(led.total.frozenSales,1000);
  assert.equal(led.nonFrozen.closing,0); assert.equal(led.nonFrozen.debit,0);
  const prof=C.acctProfitLedger(frozenBook,'2026-01-01','2026-01-31',{});
  assert.equal(prof.total.frozenNetSales,1000); assert.equal(prof.total.frozenGrossProfit,400);
  assert.ok(html.includes('منها مجمّد')); assert.ok(html.includes('ختامي منسوب للمندوب'));
  assert.ok(html.includes('عمولة مجمّد مستبعدة'));
});

test('RK13 period commission from own base, no carried piastre repeat; RK19 split exact signed',()=>{
  // base 0.05 at 10% in Jan (raw .005) and Feb: each period raw .005 -> .01
  // end-start rounded would give Jan .01 Feb .00 (repeat/loss); own-base gives both .01
  const mk=(id,date)=>({id,num:id,date,clientId:1,delegateId:7,amount:0.05,commRate:10});
  const b=book({invoices:[inv(1,{net:0.1,paid:0,items:[]})],collections:[mk(1,'2026-01-10'),mk(2,'2026-02-10')]});
  const jan=C.acctCommission(b.invoices,b.returns,b.collections,{id:7,commRate:10},'2026-01-01','2026-01-31',[],b.clients,{});
  const feb=C.acctCommission(b.invoices,b.returns,b.collections,{id:7,commRate:10},'2026-02-01','2026-02-28',[],b.clients,{});
  assert.equal(jan.comm,0.01); assert.equal(feb.comm,0.01);
  assert.deepEqual(C.acctSplitExact(100,[1,1,1]).reduce((s,v)=>n2(s+v),0),100);
  assert.deepEqual(C.acctSplitExact(-100,[-1,-1,-1]).reduce((s,v)=>n2(s+v),0),-100);
  assert.deepEqual(C.acctSplitExact(10,[0,0]),[5,5]); // RN-20: zero weights equal-split, foots to total (was [0,0] losing 10)
});

test('U1/U7/U10/U11 present',()=>{
  assert.ok(html.includes('🚫 قائمة سوداء')); assert.ok(html.includes('منها مرتجعات عملاء مجمّدين'));
  assert.ok(html.includes('إجمالي المديونيات')); assert.ok(html.includes('cl.blacklisted'));
  assert.ok(html.includes('settlementMonths')); assert.ok(html.includes('شهر التصفية'));
  assert.ok(html.includes('كشف حساب بالأصناف')); assert.ok(html.includes('الإجمالي النهائي'));
  assert.ok(!html.includes('صافي بعد خصم افتراضي'),'PDF11 one total only');
});

test('negative controls: reintroducing defects changes results',()=>{
  const src=seg('/*B25-CORE-START*/','/*B25-CORE-END*/');
  // RK-01 mutation: linked unknown cost borrowed as 60
  const mut1=src.replace('return costs[0]!==null?{cost:costs[0],estimated:false}:(own()||estimate());', // RN-04 anchor
    'return {cost:costs[0]!==null?costs[0]:60,estimated:false};');
  assert.notEqual(mut1,src);
  const b=book({invoices:[inv(1,{items:[{lineId:'L1',prodId:10,prodName:'x',qty:10,price:100,total:1000}]})],
    returns:[ret(1,{invoiceId:1,items:[{prodId:10,prodName:'x',qty:2,price:100,total:200,invoiceId:1,invoiceLineId:'L1'}]})]});
  assert.equal(core(mut1).acctProfitLedger(b,'2026-01-01','2026-01-31',{}).total.missingReturns,0,
    'mutant hides missing return cost — guard would fail');
  assert.equal(C.acctProfitLedger(b,'2026-01-01','2026-01-31',{}).total.missingReturns,200);
  // custody mutation: sale deducts custody without source
  const mut2=src.replace("if(!custSrc.has(srcKey(dl,it.prodId))) return;\n      const r=get(dl,it.prodId); const q=n2(it.qty);",
    "const r=get(dl,it.prodId); const q=n2(it.qty); r.sound=n2(r.sound-q); return;");
  assert.notEqual(mut2,src);
  const nb=book({invoices:[inv(1,{items:[{prodId:10,prodName:'x',qty:8,price:100,total:800}]})]});
  const mutBal=[...core(mut2).acctCustodyBalances(nb,null).values()];
  assert.ok(mutBal.some(r=>r.sound<0),'mutant creates negative custody — guard would fail');
});
