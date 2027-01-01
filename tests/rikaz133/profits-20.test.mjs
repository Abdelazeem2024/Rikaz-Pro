import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const n2=v=>{const x=Number(v);return Number.isFinite(x)?Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100:0;};
const isoDate=v=>{const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[0]:null;};
const retNet=r=>n2(r&&r.total);
const adjNet=a=>a&&a.kind==='increase'?n2(-a.amount):n2(a&&a.amount);
const core=html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C=new Function('n2','isoDate','retNet','adjNet',core+';return{acctProfitLedger};')(n2,isoDate,retNet,adjNet);
const base=()=>({clients:[{id:1,name:'عميل',delegateId:10,route:'خط'}],
 delegates:[{id:10,name:'مندوب',commRate:5}],
 products:[{id:100,name:'أ',costPrice:60},{id:101,name:'ب',costPrice:null}],
 invoices:[],returns:[],expenses:[],adjustments:[],collections:[],openings:[]});
const inv=(items,net,extra={})=>({id:extra.id||1,num:1001,date:'2026-12-10',clientId:1,delegateId:10,net,paid:0,items,...extra});
const line=(prodId,qty,price,cost,extra={})=>({prodId,prodName:prodId===100?'أ':'ب',qty,price,total:n2(qty*price),...(cost===undefined?{}:{cost}),...extra});
const led=b=>C.acctProfitLedger(b,'2026-12-01','2026-12-31').total;

test('01 complete sale: 400-240=160, expenses500 => net -340 known',()=>{
 const b=base(); b.invoices=[inv([line(100,4,100,60)],400)]; b.expenses=[{date:'2026-12-11',amount:500}];
 const t=led(b); assert.equal(t.grossProfit,160); assert.equal(t.netProfit,-340); assert.equal(t.profitComplete,true);});
test('02 screenshot no cost: sales400 expenses500 => unknown, not -500',()=>{
 const b=base(); b.invoices=[inv([line(101,4,100,null)],400)]; b.expenses=[{date:'2026-12-11',amount:500}];
 const t=led(b); assert.equal(t.missingSales,400); assert.equal(t.profitComplete,false); assert.equal(t.salesCoverage,0);});
test('03 explicit zero cost is known: gross400 net-100 after expenses500',()=>{
 const b=base(); b.invoices=[inv([line(101,4,100,0)],400)]; b.expenses=[{date:'2026-12-11',amount:500}];
 const t=led(b); assert.equal(t.grossProfit,400); assert.equal(t.netProfit,-100); assert.equal(t.profitComplete,true);});
test('04 partial: known1000/600 + missing400 => partial gross400 unknown company',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60),line(101,4,100,null)],1400)];
 const t=led(b); assert.equal(t.knownCostSales,1000); assert.equal(t.missingSales,400); assert.equal(t.grossProfit,400); assert.equal(t.profitComplete,false);});
test('05 loss sale complete: 400-600=-200',()=>{
 const b=base(); b.invoices=[inv([line(100,4,100,150)],400)]; const t=led(b);
 assert.equal(t.grossProfit,-200); assert.equal(t.profitComplete,true);});
test('06 sound return known reverses revenue and cost',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)];
 b.returns=[{id:2,date:'2026-12-12',clientId:1,invoiceId:1,total:200,items:[line(100,2,100,60,{condition:'sound'})]}];
 const t=led(b); assert.equal(t.netSales,800); assert.equal(t.cost,480); assert.equal(t.grossProfit,320);});
test('07 damaged return known keeps cost loss',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)];
 b.returns=[{id:2,date:'2026-12-12',clientId:1,invoiceId:1,total:200,items:[line(100,2,100,60,{condition:'damaged'})]}];
 const t=led(b); assert.equal(t.cost,600); assert.equal(t.grossProfit,200);});
test('08 missing-cost return separate, coverage returns 0, unknown',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)];
 b.returns=[{id:2,date:'2026-12-12',clientId:1,invoiceId:1,total:200,items:[line(101,2,100,null,{condition:'sound'})]}];
 const t=led(b); assert.equal(t.missingReturns,200); assert.equal(t.returnsCoverage,0); assert.equal(t.profitComplete,false);});
test('09 all missing sale+return: missing both, unknown',()=>{
 const b=base(); b.invoices=[inv([line(101,4,100,null)],400)];
 b.returns=[{id:2,date:'2026-12-12',clientId:1,invoiceId:1,total:100,items:[line(101,1,100,null)]}];
 const t=led(b); assert.equal(t.missingSales,400); assert.equal(t.missingReturns,100); assert.equal(t.profitComplete,false);});
test('10 commission collected only deducts company, not client',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)];
 b.collections=[{date:'2026-12-15',clientId:1,delegateId:10,amount:1000}]; b.expenses=[{date:'2026-12-11',amount:50}];
 const l=C.acctProfitLedger(b,'2026-12-01','2026-12-31');
 assert.equal(l.total.commission,50); assert.equal(l.total.netProfit,300);
 assert.equal(l.delegates[0].netProfit,350); assert.equal(l.clients[0].netProfit,400);});
test('11 no collection => no commission despite sale',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)]; const t=led(b);
 assert.equal(t.commission,0); assert.equal(t.netProfit,400);});
test('12 discount adjustment deducts, increase adds',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)];
 b.adjustments=[{date:'2026-12-12',clientId:1,amount:30,category:'discount'},{date:'2026-12-13',clientId:1,amount:10,kind:'increase',category:'correction'}];
 assert.equal(led(b).netProfit,380);});
test('13 header difference without cost is missing, never profit',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1100)]; const t=led(b);
 assert.equal(t.missingSales,100); assert.equal(t.grossProfit,400); assert.equal(t.profitComplete,false);});
test('14 legacy no cost field unknown unless estimate explicitly on',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,undefined)],1000)];
 assert.equal(led(b).profitComplete,false);
 const e=C.acctProfitLedger(b,null,null,{estimateLegacyCost:true}).total;
 assert.equal(e.cost,600); assert.equal(e.estimatedLines,1);});
test('15 cost snapshot: product cost edit does not move old profit',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)]; b.products[0].costPrice=999;
 assert.equal(led(b).grossProfit,400);});
test('16 rankings complete only, incomplete unranked',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60),line(101,4,100,null)],1400)];
 const l=C.acctProfitLedger(b,null,null);
 assert.ok(l.mostProfitable.some(r=>r.prodId===100));
 assert.ok(!l.mostProfitable.some(r=>r.prodId===101));
 assert.ok(l.incompleteItems.some(r=>r.prodId===101));});
test('17 delegate/client partial state carried',()=>{
 const b=base(); b.invoices=[inv([line(101,4,100,null)],400)];
 const l=C.acctProfitLedger(b,null,null);
 assert.equal(l.delegates.find(r=>r.sales).profitComplete,false); assert.equal(l.clients.find(r=>r.sales).profitComplete,false);
 assert.equal(l.delegates.find(r=>r.sales).netProfit,null);}); // Muse29 null net
test('18 period excludes outside sale and expense',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000,{date:'2026-11-30'})];
 b.expenses=[{date:'2026-11-30',amount:500}]; const t=led(b);
 assert.equal(t.netSales,0); assert.equal(t.expenses,0); assert.equal(t.profitComplete,true);});
test('19 decimal quantities/costs exact to piastre',()=>{
 const b=base(); b.invoices=[inv([line(100,2.5,33.33,10.11)],83.32)]; const t=led(b);
 assert.equal(t.cost,25.28); assert.equal(t.grossProfit,58.04);});
test('20 presentation never labels partial net as company net',()=>{
 assert.match(html,/الربح غير معروف:/);
 assert.match(html,/knownOrUnknown\(t,t\.netProfit\)/);
 assert.match(html,/أصناف غير مكتملة/);
 assert.ok(!html.includes("card('صافي الربح',t.netProfit"));});
