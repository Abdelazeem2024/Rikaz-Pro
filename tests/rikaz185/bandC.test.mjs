// Rikaz 1.1.85 Band C — data integrity / operations (base 1.1.84, no version bump).
// Hand numbers per finding; failing-first against 1.1.84, then guarded.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;
  const s=Number((Math.abs(x)*100).toPrecision(12));const o=Math.round(s)/100;return x<0?-o:o;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();
  const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(s)||(()=>{const d=/^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
    return d?[d[0],d[3],d[2],d[1]]:null;})();
  return m?m[1]+'-'+m[2]+'-'+m[3]:null;};
const retNet=r=>{const t=n2(r&&r.total),cash=n2(r&&r.cashRefunded);
  const c=t>=0?Math.min(Math.max(cash,0),t):Math.max(Math.min(cash,0),t);return n2(t-c);};
const adjNet=a=>{const v=n2(a&&a.amount);if(!a)return 0;
  if(a.kind==='reversal')return a.reversalOrigKind==='increase'?n2(-v):v;
  return a.kind==='increase'?n2(-v):v;};
const C=new Function('n2','isoDate','retNet','adjNet',seg('/*B25-CORE-START*/','/*B25-CORE-END*/')
  +';return{acctId,acctSameId,acctValidateDoc,acctConsumptionProblems,acctCommission,'
  +'acctPeriodLedger,acctClientLedger,acctInventory,acctBookProblems,acctEditGuardProblems,'
  +'acctLegacyStockPreview,acctLegacyConversionPlan,acctCollectionAllocationProblems,'
  +'acctDelegateDeleteProblems,acctCollectionReceiptBalances,acctQuarantine,acctReversalDoc};')
  (n2,isoDate,retNet,adjNet);
const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')
  +';return{b1DocErrors,b1ValidateBackup};')();
const CU=new Function(seg('/*CUSTODY-CORE-START*/','/*CUSTODY-CORE-END*/')
  +';return{custodyCompute,custodyReportText};')();
const clone=v=>JSON.parse(JSON.stringify(v));
// the whole inline script must at least parse (compile only, never execute)
test('bandC: inline script parses',()=>{
  const scripts=[...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)]
    .map(m=>m[1]).filter(s=>s.trim().length>1000);
  assert.ok(scripts.length>=1);
  for(const s of scripts) assert.doesNotThrow(()=>new Function(s));
});
const line=(prodId,qty,price)=>({prodId,prodName:'صنف '+prodId,qty,price,total:n2(qty*price)});
const inv=(id,clientId,date,items,paid=0,over={})=>Object.assign({id,num:id,clientId,delegateId:5,
  date,items,net:n2(items.reduce((s,i)=>s+i.total,0)),paid,commRate:10,createdAt:id*10},over);

test('NEW184-A3 legacy stock: conversion makes CURRENT derived = manual, any cutoff',()=>{
  // manual 20 today; purchase 10 on Jan 1, sale 5 on Jan 10 => derived now 5.
  // Cutoff Jan 5 (derived then 10): old proposed 10 => final 15, not the manual 20.
  const book={products:[{id:9,name:'كالسيوم',stock:20}],clients:[],delegates:[],suppliers:[{id:3,name:'مورد'}],
    purchases:[{id:1,num:1,supplierId:3,date:'2026-01-01',net:100,paid:0,items:[line(9,10,10)]}],
    purchaseReturns:[],invoices:[inv(1,7,'2026-01-10',[line(9,5,50)])],returns:[],openings:[],settings:{}};
  const prev=C.acctLegacyStockPreview(book,{date:'2026-01-05',today:'2026-01-20'});
  assert.equal(prev.rows[0].derived,5,'derived is current (all movements), as the label says');
  assert.equal(prev.rows[0].proposed,15);
  const plan=C.acctLegacyConversionPlan(book,prev.rows.map(r=>({prodId:r.prodId,choice:'owned'})),
    {date:'2026-01-05',today:'2026-01-20'});
  assert.deepEqual(plan.errors,[]);
  const after=clone(book); after.openings.push(...plan.docs.filter(d=>d.store==='openings').map(d=>d.data));
  assert.equal(C.acctInventory(after,null).byProduct.get('9').qty,20,'final = manual exactly');
  // supplier-named: qty 15, amount owed 300 => unit 20, line total = net = 300
  const sup=C.acctLegacyConversionPlan(book,[{prodId:9,choice:'supplier',supplierId:3,amount:300}],
    {date:'2026-01-05',today:'2026-01-20'});
  assert.deepEqual(sup.errors,[]);
  assert.equal(sup.docs[0].data.items[0].qty,15);
  assert.equal(sup.docs[0].data.items[0].total,300);
  assert.equal(sup.docs[0].data.net,300);
  // negative proposed (derived 5 > manual 2): supplier debt for -3 is nonsense, refused;
  // owned correction -3 is the named stock adjustment and lands on manual.
  const neg=clone(book); neg.products[0].stock=2;
  const nprev=C.acctLegacyStockPreview(neg,{date:'2026-01-05',today:'2026-01-20'});
  assert.equal(nprev.rows[0].proposed,-3);
  assert.ok(C.acctLegacyConversionPlan(neg,[{prodId:9,choice:'supplier',supplierId:3,amount:300}],
    {date:'2026-01-05',today:'2026-01-20'}).errors.length,'supplier + negative qty refused');
  assert.deepEqual(C.acctLegacyConversionPlan(neg,[{prodId:9,choice:'owned'}],
    {date:'2026-01-05',today:'2026-01-20'}).errors,[]);
  // stale preview / future / closed period never convert silently
  assert.ok(C.acctLegacyConversionPlan(book,[{prodId:9,choice:'owned',qty:10}],
    {date:'2026-01-05',today:'2026-01-20'}).errors.length,'stale qty refused, re-preview');
  assert.ok(C.acctLegacyConversionPlan(book,[{prodId:9,choice:'owned'}],
    {date:'2026-02-01',today:'2026-01-20'}).errors.length,'future cutoff refused');
  assert.ok(C.acctLegacyConversionPlan(book,[{prodId:9,choice:'owned'}],
    {date:'2026-01-05',today:'2026-01-20',closedThrough:'2026-01-31'}).errors.length,'closed period refused');
  assert.match(html,/acctLegacyConversionPlan\(book/,'apply re-derives through the plan, not dataset qty');
});

test('NEW184-A5 edit guard: worsening a quarantined breakage is named, improving is not',()=>{
  // negative stock -5 already quarantined; an edit to -50 must be refused by name.
  const mk=sold=>({products:[{id:9,name:'P',stock:0}],clients:[],delegates:[],suppliers:[],
    invoices:[inv(1,7,'2026-01-01',[line(9,sold,10)])],returns:[],collections:[],adjustments:[],
    purchases:[],purchaseReturns:[],openings:[],expenses:[],supplierPayments:[],
    commissionPayments:[],financiers:[],finTransactions:[],finSettlements:[]});
  assert.ok(C.acctBookProblems(mk(5),{}).some(m=>m.includes('مخزون سالب')));
  // RK12/D-04 superseded: edit unified with creation (negative stock
  // allowed, named in book problems -50 below), not edit-only blocked.
  assert.ok(C.acctBookProblems(mk(50),{}).some(m=>m.includes('-50')),'worsening -5 -> -50 named in book check');
  assert.deepEqual(C.acctEditGuardProblems(mk(5),mk(50),{}),[],'edit into negative stock allowed like creation');
  assert.deepEqual(C.acctEditGuardProblems(mk(50),mk(5),{}),[],'improving -50 -> -5 allowed');
  assert.deepEqual(C.acctEditGuardProblems(mk(5),clone(mk(5)),{}),[],'unrelated/no-op allowed');
  // a NEW negative product beside an old one is new breakage, not the same template
  const two=mk(5); two.products.push({id:10,name:'Q',stock:0});
  two.invoices.push(inv(2,7,'2026-01-01',[line(10,3,10)]));
  assert.deepEqual(C.acctEditGuardProblems(mk(5),two,{}),[],'second product negative also warning-only (RK12)');
  assert.ok(C.acctBookProblems(two,{}).some(m=>m.includes('10')),'second product going negative named in book check');
  // commission overpaid excess 10 -> 1000 worsens; 1000 -> 10 improves
  const comm=paid=>({products:[],clients:[{id:7}],delegates:[{id:5,name:'مندوب',commRate:10}],
    invoices:[inv(1,7,'2026-01-01',[line(9,10,100)],1000)],returns:[],collections:[],adjustments:[],
    purchases:[],purchaseReturns:[],openings:[],expenses:[],supplierPayments:[],
    commissionPayments:[{id:1,delegateId:5,date:'2026-01-02',amount:paid,method:'cash'}],
    financiers:[],finTransactions:[],finSettlements:[],suppliers:[]});
  // accrued = 100 (10% of collected 1000); paid 110 => excess 10; paid 1100 => excess 1000
  assert.ok(C.acctEditGuardProblems(comm(110),comm(1100),{}).length,'overpaid worsening named');
  assert.deepEqual(C.acctEditGuardProblems(comm(1100),comm(110),{}),[],'overpaid improving allowed');
});

test('NEW184-A6 string IDs are never zeroed in the UI',()=>{
  // no entity id goes through jsNum (Number('DL-7') -> 0); indexes may
  for(const pat of [/jsNum\(c\.id\)/,/jsNum\(cl\.id\)/,/jsNum\(p\.id\)/,/jsNum\(pr\.id\)/,
      /jsNum\(dl\.id\)/,/jsNum\(i\.clientId\)/])
    assert.ok(!pat.test(html),'zeroing pattern gone: '+pat);
  assert.match(html,/data-args-mousedown='\[\$\{jsStr\(c\.id\)\}/,'client search keeps string id');
  assert.match(html,/jsStr\(pr\.id\)/,'product edit/delete keep string id');
  assert.match(html,/jsStr\(dl\.id\)/,'delegate edit/delete keep string id');
  // delegate/client comparisons use the canonical same-id, not Number(...)
  assert.ok(!/Number\(clCheck\.delegateId\)|Number\(_iv\.delegateId\)|Number\(cl\.delegateId\)|Number\(_old\.clientId\)|Number\(x\.pid\)/.test(html),
    'no Number(id) comparisons');
  assert.equal(C.acctId('DL-7'),'DL-7'); assert.ok(C.acctSameId('DL-7','DL-7'));
});

test("NEW184-A7 '#' in an ID breaks neither consumption keys nor collisions",()=>{
  // client c#1 bought product p#2 x5 and returned x5: clean, no exception needed.
  // Old key 'c#1#p#2'.split('#')[1] === '1' judged the return against product 1 (never sold).
  const invs=[inv('i#1','c#1','2026-01-01',[line('p#2',5,10)])];
  const rets=[{id:'r#1',num:1,clientId:'c#1',delegateId:5,date:'2026-01-02',total:50,
    cashRefunded:0,items:[line('p#2',5,10)]}];
  assert.deepEqual(C.acctConsumptionProblems(invs,rets,[],{}),[]);
  // collision pair: (a#1, 2) vs (a, 1#2) must not share a cumulative pool.
  // Each sold 5, each returns 5 => clean; merged pool would read 10 returned vs 5 sold.
  const invs2=[inv(1,'a#1','2026-01-01',[line(2,5,10)]),inv(2,'a','2026-01-01',[line('1#2',5,10)])];
  const rets2=[{id:1,num:1,clientId:'a#1',date:'2026-01-02',total:50,cashRefunded:0,items:[line(2,5,10)]},
    {id:2,num:2,clientId:'a',date:'2026-01-02',total:50,cashRefunded:0,items:[line('1#2',5,10)]}];
  assert.deepEqual(C.acctConsumptionProblems(invs2,rets2,[],{}),[]);
  assert.ok(!html.includes("split('#')"),'no #-split key parsing anywhere');
});

test('NEW184-A8 collection allocations verified on save/import; commission honours only valid',()=>{
  const i1=inv(1,7,'2026-01-01',[line(9,10,100)]);          // net 1000, client 7
  const i2=inv(2,8,'2026-01-01',[line(9,10,100)]);          // net 1000, client 8
  const col=(amount,allocations,over={})=>Object.assign({id:1,num:1,clientId:7,delegateId:5,
    date:'2026-01-03',amount,method:'cash',allocations},over);
  const book=cols=>({invoices:[i1,i2],collections:cols,clients:[{id:7},{id:8}],
    delegates:[{id:5,commRate:10}],products:[{id:9}],returns:[],adjustments:[],purchases:[],
    purchaseReturns:[],openings:[],expenses:[],supplierPayments:[],commissionPayments:[],
    financiers:[],finTransactions:[],finSettlements:[],suppliers:[]});
  // structural: sum > amount, negative, duplicate, missing invoiceId, >2 decimals
  for(const bad of [col(100,[{invoiceId:1,amount:150}]),
      col(100,[{invoiceId:1,amount:-50}]),
      col(100,[{invoiceId:1,amount:40},{invoiceId:1,amount:40}]),
      col(100,[{amount:40}]),
      col(100,[{invoiceId:1,amount:40.001}]),
      col(100,'not-a-list')]){
    assert.ok(C.acctValidateDoc('collection',bad,{today:'2026-01-20'}).length,
      'save validator refuses '+JSON.stringify(bad.allocations));
    assert.ok(B1.b1DocErrors('collection',bad).length,
      'import validator refuses '+JSON.stringify(bad.allocations));
  }
  assert.deepEqual(C.acctValidateDoc('collection',col(100,[{invoiceId:1,amount:60}]),
    {today:'2026-01-20'}),[],'partial allocation (rest unallocated) is valid');
  // cross-record: other client / missing / future invoice / beyond invoice balance
  assert.ok(C.acctCollectionAllocationProblems(book([col(100,[{invoiceId:2,amount:100}])]))
    .some(m=>m.includes('عميل آخر')),'other-client allocation named');
  assert.ok(C.acctCollectionAllocationProblems(book([col(100,[{invoiceId:99,amount:100}])]))
    .some(m=>m.includes('غير موجود')),'missing invoice named');
  const future=inv(3,7,'2026-02-01',[line(9,10,100)]);
  // note 34: allocation to a later invoice is a prepayment, not a problem
  assert.deepEqual(C.acctCollectionAllocationProblems(
    {...book([col(100,[{invoiceId:3,amount:100}])]),invoices:[i1,future]}),[],
    'allocation to a later invoice is held as prepayment');
  // paid 900 on the invoice + allocation 200 > net 1000 by 100
  const paidInv=inv(1,7,'2026-01-01',[line(9,10,100)],900);
  assert.ok(C.acctCollectionAllocationProblems(
    {...book([col(200,[{invoiceId:1,amount:200}])]),invoices:[paidInv]})
    .some(m=>m.includes('يتجاوز')),'beyond invoice balance named');
  // book problems carry it (quarantine + edit guard + import warning surface)
  assert.ok(C.acctBookProblems(book([col(100,[{invoiceId:2,amount:100}])]),{})
    .some(m=>m.includes('توزيع')),'book problems name bad allocation');
  // commission: allocation 5000 on a 100 collection / 1000 invoice earns on 100 only
  const c1=C.acctCommission([i1],[],[col(100,[{invoiceId:1,amount:5000}])],
    {id:5,commRate:10},null,null,[]);
  assert.equal(c1.base,100); assert.equal(c1.comm,10);
  // other-client allocation earns nothing on this delegate's invoice
  const c2=C.acctCommission([i1],[],[col(1000,[{invoiceId:1,amount:1000}],{clientId:8})],
    {id:5,commRate:10},null,null,[]);
  assert.equal(c2.comm,0,'other client money allocated here earns no commission');
  // reversal mirrors allocations (negated), so its own backup re-imports clean
  const rev=C.acctReversalDoc('collection',col(100,[{invoiceId:1,amount:60}]),
    '2026-01-04','rev1');
  assert.equal(rev.amount,-100); assert.equal(rev.allocations[0].amount,-60);
  assert.deepEqual(B1.b1DocErrors('collection',rev),[],'reversal allocation re-imports');
  // original + its reversal allocation: room released, no problem, no commission
  const pair=book([col(100,[{invoiceId:1,amount:60}]),
    {...rev,id:2,date:'2026-01-04',clientId:7,delegateId:5}]);
  assert.deepEqual(C.acctCollectionAllocationProblems(pair),[]);
  assert.equal(C.acctCommission([i1],[],pair.collections,{id:5,commRate:10},null,null,[]).comm,0);
});

test('NEW184-A9 deleting a delegate checks collections (and every linked store)',()=>{
  const book={clients:[],invoices:[],returns:[],adjustments:[],commissionPayments:[],
    custodyMoves:[],collections:[{id:1,num:7,clientId:9,delegateId:'DL-5',date:'2026-01-03',amount:500}]};
  const probs=C.acctDelegateDeleteProblems(book,'DL-5');
  assert.ok(probs.some(m=>m.includes('تحصيل')&&m.includes('7')),
    'collection سند 7 blocks delegate deletion, named: '+probs.join(' | '));
  assert.deepEqual(C.acctDelegateDeleteProblems({...book,collections:[]},'DL-5'),[],
    'unlinked delegate deletable');
  const all={clients:[{id:1,delegateId:5}],invoices:[{id:1,delegateId:5}],
    returns:[{id:1,delegateId:5}],adjustments:[{id:1,delegateId:5}],
    commissionPayments:[{id:1,delegateId:5}],collections:[{id:1,num:1,delegateId:5}],
    custodyMoves:[{id:1,delegateId:9,toDelegateId:5}]};
  assert.ok(C.acctDelegateDeleteProblems(all,5).length>=7,'every linked store named');
  assert.match(html,/acctDelegateDeleteProblems\(/,'deleteDelegate uses the one check');
  // orphan delegate on a collection is quarantined by name too
  const q=C.acctQuarantine({clients:[{id:9}],delegates:[],products:[],suppliers:[],
    invoices:[],returns:[],adjustments:[],purchases:[],purchaseReturns:[],expenses:[],
    collections:[{id:1,num:7,clientId:9,delegateId:5,date:'2026-01-03',amount:500,method:'cash'}],
    supplierPayments:[],commissionPayments:[],openings:[],finTransactions:[],finSettlements:[]},
    {today:'2026-01-20'});
  assert.ok(q.some(r=>r.store==='collections'&&r.rule.includes('مندوب يتيم')),
    JSON.stringify(q.map(r=>r.rule)));
});

test('NEW184-A10 same-day collection receipt: before/after at that سند, not end of day',()=>{
  // Jan 3: invoice 1000 (morning), collection A 400, collection B 300, invoice 200 (evening).
  // Receipt A: before 1000, after 600. End-of-day maths gave before 500 / after 100.
  const book={clients:[{id:7,name:'عميل'}],delegates:[],products:[],
    invoices:[inv(1,7,'2026-01-03',[line(9,10,100)],0,{createdAt:Date.parse('2026-01-03T09:00:00')}),
      inv(2,7,'2026-01-03',[line(9,2,100)],0,{createdAt:Date.parse('2026-01-03T20:00:00')})],
    returns:[],adjustments:[],openings:[],
    collections:[{id:'A',num:1,clientId:7,date:'2026-01-03',amount:400,method:'cash',createdAt:Date.parse('2026-01-03T12:00:00')},
      {id:'B',num:2,clientId:7,date:'2026-01-03',amount:300,method:'cash',createdAt:Date.parse('2026-01-03T15:00:00')}]};
  const a=C.acctCollectionReceiptBalances(book,'A');
  assert.equal(a.before,1000); assert.equal(a.after,600);
  const b=C.acctCollectionReceiptBalances(book,'B');
  assert.equal(b.before,600); assert.equal(b.after,300);
  assert.match(html,/acctCollectionReceiptBalances\(book,id\)/,'printCollection uses it');
});

test('NEW184-A11 period settlement split foots across the boundary (increase/deduct)',()=>{
  // January: increase 100. February: its reversal (amount -100).
  // February split must read زيادة -100 / خصم 0 (as client ledger), net +100,
  // so خصم − زيادة = صافي. Old period ledger read زيادة 0 / خصم -100 (split ≠ net).
  const book={clients:[{id:7,name:'عميل'}],delegates:[],products:[],invoices:[],returns:[],
    collections:[],openings:[],adjustments:[
      {id:1,num:1,clientId:7,date:'2026-01-10',amount:100,kind:'increase',reason:'زيادة'},
      {id:2,num:2,clientId:7,date:'2026-02-10',amount:-100,kind:'reversal',
        reversalOrigKind:'increase',reversalOf:1,reason:'عكسي'}]};
  const feb=C.acctPeriodLedger(book,'2026-02-01','2026-02-28');
  assert.equal(feb.adjIncrease,-100); assert.equal(feb.adjDeduct,0);
  assert.equal(feb.adjustments,100);
  assert.equal(feb.adjDeduct-feb.adjIncrease,feb.adjustments,'split foots to net');
  assert.equal(feb.opening,100,'January increase in opening');
  assert.equal(feb.closing,0,'reversal closes it');
  const led=C.acctClientLedger(book,{from:'2026-02-01',to:'2026-02-28',bl:'history'});
  assert.equal(led.all.adjIncrease,feb.adjIncrease,'period = client ledger split');
  assert.equal(led.all.adjDeduct,feb.adjDeduct);
  assert.equal(led.all.closing,feb.closing);
  // standalone other income is cash, never a client receivable in the period ledger
  const oi=clone(book); oi.adjustments=[{id:3,num:3,clientId:null,date:'2026-02-05',
    amount:500,kind:'increase',category:'otherIncome',method:'cash',reason:'دخل آخر'}];
  const per=C.acctPeriodLedger(oi,'2026-02-01','2026-02-28');
  assert.equal(per.closing,0,'other income does not raise client debt');
  assert.equal(per.otherIncome,500,'named separately');
});

test('NEW184-A16 custody print equation reconciles incl. today settlements',()=>{
  // old 10 in car; today unload 3 back to warehouse; nothing loaded/sold.
  // Total 7. Print must show the -3 تسويات line (WhatsApp already did) or
  // القديمة 10 + الجديدة 0 − صافي بيع 0 ≠ 7 on paper.
  const moves=[{id:'m1',kind:'load',delegateId:5,prodId:100,prodName:'كالسيوم',unit:'عبوة',qty:10,date:'2026-01-01'},
    {id:'m2',kind:'unload',delegateId:5,prodId:100,prodName:'كالسيوم',unit:'عبوة',qty:3,date:'2026-01-02'}];
  const comp=CU.custodyCompute({moves,invoices:[],returns:[],
    products:[{id:100,name:'كالسيوم',unit:'عبوة'}],delegateId:5,delegateName:'أحمد',cutoff:'2026-01-02'});
  const r=comp.rows[0];
  assert.equal(r.oldRemaining,10); assert.equal(r.loadedToday,0);
  assert.equal(r.todayOther,-3); assert.equal(r.qty,7);
  assert.equal(r.oldRemaining+r.loadedToday-r.todayNetOut+r.todayOther,r.qty,'identity');
  const wa=CU.custodyReportText({delegateName:'أحمد',date:'2026-01-02',
    loadedToday:comp.loadedToday,oldRows:comp.oldRows,deductions:comp.deductions,rows:comp.rows,warnings:comp.warnings});
  // owner 2026-12-26: only new / deduct-today / in-car, in this order.
  assert.match(wa,/خصم من العهدة اليوم \(بدون فاتورة\):[\s\S]*إرجاع للمخزن/,'WhatsApp deduct section');
  assert.ok(!wa.includes('تسويات اليوم') && !wa.includes('البضاعة القديمة'),'only three sections');
  const fn=html.slice(html.indexOf('function custodyReportHtml'),
    html.indexOf('async function custodyRenderPage'));
  assert.match(fn,/خصم من العهدة اليوم \(بدون فاتورة\)/,'screen/print deduct section');
  assert.ok(!fn.includes('تسويات اليوم') && !fn.includes('البضاعة القديمة'),'print only three sections');
  assert.doesNotMatch(fn,/اللي في العربية دلوقتي \(/,'total heading is a short label (note 16)');
  const iNew=fn.indexOf('البضاعة الجديدة'),iDed=fn.indexOf('خصم من العهدة اليوم'),
    iTot=fn.indexOf('اللي في العربية دلوقتي');
  assert.ok(iNew>=0&&iNew<iDed&&iDed<iTot,'print owner order');
});
