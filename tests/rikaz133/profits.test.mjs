import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import vm from 'node:vm';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const n2=v=>{const x=Number(v);return Number.isFinite(x)?Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100:0;};
const isoDate=v=>{const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[0]:null;};
const retNet=r=>n2(r&&r.total);
const adjNet=a=>a&&a.kind==='increase'?n2(-a.amount):n2(a&&a.amount);
const core=html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C=new Function('n2','isoDate','retNet','adjNet',core+';return{acctProfitLedger,acctValidateDoc};')(n2,isoDate,retNet,adjNet);
const book=()=>({clients:[{id:1,name:'عميل أ',delegateId:10,route:'خط١'}],
 delegates:[{id:10,name:'مندوب أ',commRate:5}],
 products:[{id:100,name:'يوريا',costPrice:120},{id:101,name:'سماد',costPrice:null}],
 invoices:[{id:1,date:'2026-12-01',clientId:1,delegateId:10,net:1500,paid:0,
   items:[{prodId:100,prodName:'يوريا',qty:10,price:150,total:1500,cost:100,lineId:'L1'}]}],
 returns:[],expenses:[{id:1,date:'2026-12-05',amount:200,itemName:'نقل'}],
 adjustments:[],collections:[],openings:[]});
test('snapshot: cost edit after sale does not change old profit',()=>{
 const b=book(); let led=C.acctProfitLedger(b,'2026-12-01','2026-12-31');
 assert.equal(led.total.grossProfit,500); assert.equal(led.total.netProfit,300);
 b.products[0].costPrice=999;
 led=C.acctProfitLedger(b,'2026-12-01','2026-12-31');
 assert.equal(led.total.grossProfit,500);
});
test('missing cost excluded + warning data, zero cost is real',()=>{
 const b=book(); b.invoices[0].items.push({prodId:101,prodName:'سماد',qty:2,price:100,total:200,cost:null});
 b.invoices[0].net=1700;
 let led=C.acctProfitLedger(b,null,null);
 assert.equal(led.total.missingLines,1); assert.equal(led.total.grossProfit,500);
 assert.equal(led.missingItems.length,1);
 b.invoices[0].items[1].cost=0; led=C.acctProfitLedger(b,null,null);
 assert.equal(led.total.missingLines,0); assert.equal(led.total.grossProfit,700);
});
test('sound return reverses cost, damaged does not',()=>{
 const b=book(); b.returns=[{id:2,date:'2026-12-03',clientId:1,invoiceId:1,total:300,
  items:[{prodId:100,qty:2,price:150,total:300,cost:100,condition:'sound'}]}];
 assert.equal(C.acctProfitLedger(b,null,null).total.grossProfit,400);
 b.returns[0].items[0].condition='damaged';
 assert.equal(C.acctProfitLedger(b,null,null).total.grossProfit,200);
});
test('commission on collection only, expenses company only',()=>{
 const b=book(); b.collections=[{id:3,date:'2026-12-10',clientId:1,delegateId:10,amount:1000}];
 const led=C.acctProfitLedger(b,'2026-12-01','2026-12-31');
 assert.equal(led.total.commission,50); assert.equal(led.total.netProfit,250);
 assert.equal(led.delegates[0].netProfit,450); // before general expenses
 assert.equal(led.clients[0].netProfit,500);
});
test('legacy estimate toggle only',()=>{
 const b=book(); delete b.invoices[0].items[0].cost;
 assert.equal(C.acctProfitLedger(b,null,null).total.missingLines,1);
 const led=C.acctProfitLedger(b,null,null,{estimateLegacyCost:true});
 assert.equal(led.total.cost,1200); assert.equal(led.total.estimatedLines,1);
});
test('page locked, tabs, customer button, assistant no number',()=>{
 assert.match(html,/id="sb-profits"[^>]*data-fn-click="profitsGo"/);
 assert.match(html,/id="page-profits"/); assert.match(html,/الربح من كل عميل/);
 assert.match(html,/profitsTab/); assert.match(html,/profClSearch/);
 assert.match(html,/تكلفة الأصناف/); assert.ok(!html.includes('id="prCost"'));
 assert.match(html,/غير مصرح لي أن أتكلم فيها/);
 assert.ok(!html.includes('rpanel-profitrep'));
});
test('screenshot: all cost missing is unknown profit, never net -500',()=>{
 const b=book(); b.invoices[0].net=400; b.invoices[0].items=[{prodId:101,prodName:'سماد',qty:4,price:100,total:400,cost:null}];
 b.expenses=[{id:1,date:'2026-12-05',amount:500,itemName:'نقل'}];
 const led=C.acctProfitLedger(b,'2026-12-01','2026-12-31');
 assert.equal(led.total.netSales,400); assert.equal(led.total.knownNetSales,0);
 assert.equal(led.total.uncountedNetSales,400); assert.equal(led.total.cost,0);
 assert.equal(led.total.grossProfit,0); assert.equal(led.total.expenses,500);
 assert.equal(led.total.profitComplete,false);
 assert.match(html,/الربح غير معروف:/);
 assert.match(html,/صافي ربح الشركة/); assert.match(html,/knownOrUnknown\(t,t\.netProfit\)/);
 assert.match(html,/إجمالي ربح المبيعات المحسوبة فقط/);
 assert.ok(!html.includes("card('صافي الربح',t.netProfit"));
});
test('partial missing: counted and uncounted separate, complete only after cost',()=>{
 const b=book(); b.invoices[0].items.push({prodId:101,prodName:'سماد',qty:2,price:100,total:200,cost:null});
 b.invoices[0].net=1700;
 let led=C.acctProfitLedger(b,null,null);
 assert.equal(led.total.knownNetSales,1500); assert.equal(led.total.uncountedNetSales,200);
 assert.equal(led.total.profitComplete,false); assert.equal(led.delegates.find(r=>r.sales).profitComplete,false);
 assert.equal(led.clients.find(r=>r.sales).profitComplete,false);
 b.invoices[0].items[1].cost=0; led=C.acctProfitLedger(b,null,null);
 assert.equal(led.total.uncountedNetSales,0); assert.equal(led.total.profitComplete,true);
});
test('missing return: coverage not 100, unknown, unranked',()=>{
 const b=book(); b.returns=[{id:2,date:'2026-12-03',clientId:1,invoiceId:1,total:200,
  items:[{prodId:101,qty:2,price:100,total:200,cost:null,condition:'sound'}]}];
 const led=C.acctProfitLedger(b,null,null);
 assert.equal(led.total.missingReturns,200); assert.equal(led.total.returnsCoverage,0);
 assert.equal(led.total.salesCoverage,100); assert.equal(led.total.profitComplete,false);
 assert.ok(led.incompleteItems.some(r=>r.prodId===101));
 assert.ok(!led.leastProfitable.some(r=>r.prodId===101));
});

test('verifier: header discount known, damaged missing known, coverage absolute, estimated ranked labelled (PDF12/13)',()=>{
 const b=book(); b.invoices[0].net=1400; let led=C.acctProfitLedger(b,null,null);
 assert.equal(led.total.profitComplete,true); assert.equal(led.total.grossProfit,400);
 assert.equal(led.mostProfitable.length,1); assert.equal(led.incompleteItems.length,0); // PDF12 header diff not per-line
 const b2=book(); b2.returns=[{id:2,date:'2026-12-03',clientId:1,invoiceId:1,total:300,items:[{prodId:100,qty:2,price:150,total:300,cost:null,condition:'damaged'}]}];
 led=C.acctProfitLedger(b2,null,null); assert.equal(led.total.profitComplete,true); assert.equal(led.total.grossProfit,200);
 const b3=book(); b3.invoices.push({id:9,date:'2026-12-04',clientId:1,delegateId:10,net:-400,items:[{prodId:100,qty:-4,price:100,total:-400,cost:null}]});
 led=C.acctProfitLedger(b3,null,null); assert.equal(led.total.salesCoverage,78.95);
 const b4=book(); delete b4.invoices[0].items[0].cost; b4.products[0].costPrice=100;
 led=C.acctProfitLedger(b4,null,null,{estimateLegacyCost:true});
 assert.equal(led.total.estimatedLines,1); assert.equal(led.mostProfitable.length,1); assert.equal(led.incompleteItems.length,0); // PDF12 header diff not per-line
});
