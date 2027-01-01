import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const n2=v=>{const x=Number(v);return Number.isFinite(x)?Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100:0;};
const isoDate=v=>{const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[0]:null;};
const retNet=r=>n2(r&&r.total)-n2(r&&r.cashRefunded||0);
const adjNet=a=>a&&a.kind==='increase'?n2(-a.amount):n2(a&&a.amount);
const core=html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C=new Function('n2','isoDate','retNet','adjNet',core+';return{acctProfitLedger};')(n2,isoDate,retNet,adjNet);
const base=()=>({clients:[{id:1,name:'عميل',delegateId:10,route:'خط'}],
 delegates:[{id:10,name:'أحمد',commRate:3},{id:11,name:'محمود',commRate:3}],
 products:[{id:100,name:'أ',costPrice:60},{id:101,name:'بذور',costPrice:null}],
 invoices:[],returns:[],expenses:[],adjustments:[],collections:[],openings:[]});
const inv=(items,net,extra={})=>({id:extra.id||1,num:1001,date:'2026-12-10',clientId:1,delegateId:10,net,paid:0,items,...extra});
const line=(prodId,qty,price,cost,extra={})=>({prodId,prodName:prodId===100?'أ':'بذور',qty,price,total:n2(qty*price),...(cost===undefined?{}:{cost}),...extra});
const led=(b,opts)=>C.acctProfitLedger(b,'2026-12-01','2026-12-31',opts);

test('external#1 unknown-cost return not deducted from known profit: 500 known sales, 200 unknown return => gross 200 not 0',()=>{
 const b=base();
 b.invoices=[inv([line(100,5,100,60),line(101,10,100,null)],1500)];
 b.returns=[{id:2,date:'2026-12-12',clientId:1,total:200,items:[line(101,2,100,null)]}];
 const t=led(b).total;
 assert.equal(t.knownSales,500); assert.equal(t.knownReturns,0);
 assert.equal(t.missingReturns,200); assert.equal(t.grossProfit,200);
 assert.equal(t.profitComplete,false);});

test('external#2 cost:null line is estimable like legacy when estimate on, excluded when off',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,null)],1000)];
 assert.equal(led(b).total.profitComplete,false);
 const e=led(b,{estimateLegacyCost:true}).total;
 assert.equal(e.cost,600); assert.equal(e.estimatedLines,1); assert.equal(e.grossProfit,400);});

test('external#3/item14 unstamped follows client delegate; frozen-none stays بلا مندوب after move',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000,{delegateId:null})];
 let l=led(b);
 assert.equal(l.delegates.find(r=>r.delegateId===10).grossProfit,400,'unstamped in-memory: one attribution = client delegate');
 b.clients[0].delegateId=11; l=led(b);
 assert.equal(l.delegates.find(r=>r.delegateId===11).grossProfit,400,'unstamped follows current client delegate until import stamps it');
 const f=base(); f.invoices=[inv([line(100,10,100,60)],1000,{delegateId:null,delegateFrozenNone:true})];
 l=led(f);
 assert.equal(l.delegates.find(r=>r.name==='بلا مندوب').grossProfit,400);
 f.clients[0].delegateId=11; l=led(f);
 assert.equal(l.delegates.find(r=>r.name==='بلا مندوب').grossProfit,400,'frozen-none never moves');
 assert.equal(l.delegates.find(r=>r.delegateId===11).grossProfit,0);});

test('external#5 cash refunded carried separately for net-sales label',()=>{
 const b=base(); b.invoices=[inv([line(100,10,100,60)],1000)];
 b.returns=[{id:2,date:'2026-12-12',clientId:1,total:200,cashRefunded:50,items:[line(100,2,100,60)]}];
 const t=led(b).total; assert.equal(t.netSales,800); assert.equal(t.cashRefunded,50);});

test('external#6/#8/#10 closed banner, no-sales, sg grid, no -0.00 in source',()=>{
 assert.match(html,/أيام مقفلة حتى/);
 assert.match(html,/لا مبيعات في هذه الفترة/);
 assert.match(html,/\.sg\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(200px,1fr\)\);gap:10px\}/);
 assert.match(html,/never -0\.00/);});

test('startup: watchdog 3s not 20s, hw read parallel awaited only when decision needs it, activation fresh read',()=>{
 const rs=fs.readFileSync(new URL('../../src-tauri/src/main.rs',import.meta.url),'utf8');
 assert.match(rs,/from_secs\(3\)/); assert.doesNotMatch(rs,/sleep\(std::time::Duration::from_secs\(20\)\)/);
 assert.match(html,/const _hwP=licHwRead\(\)/); assert.match(html,/if\(_needHw\) await _hwP;/); // 1.3.40 R030B: parallel, decision-dependent await
 assert.match(html,/activation always on a fresh hardware read/);});

test('profits password lock clears ledger memory',()=>{
 assert.match(html,/function pwLock\(\)\{ _pwUnlocked=false; try\{profitsClear\(\);\}catch\(e\)\{\} \}/);});

test('external#13 counters expected built full; wipe clears profits; fmtQty no -0',()=>{
 assert.match(html,/DOC_COUNTERS\.map\(id=>\(\{id,value:Number\(newSettings\[id\]\)\}\)\)/);
 assert.match(html,/_pwUnlocked=false; try\{profitsClear\(\);\}catch\(e\)\{\} _pwProfitVerifiedForSet=false/);
 assert.match(html,/const fmtQty = n => \{[^}]*v===0\?0:v/);});
