// Dedicated accounting-logic reader (1.1.90): different angle/experiments —
// brute-force recomputation vs the indexed cores, linked pages must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { C, story, snapshot, n2 } from './lib.mjs';
let seed=188; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
const pick=a=>a[Math.floor(rnd()*a.length)];

test('ACCT-reader: random book — client ledger = brute force, aging = ledger, dash = ledger/day',()=>{
  for(let trial=0;trial<30;trial++){
    const book={clients:[],delegates:[{id:7,name:'م',commRate:10}],products:[{id:100,name:'ص',price:50}],
      suppliers:[],expenseItems:[],openings:[],purchases:[],purchaseReturns:[],expenses:[],
      supplierPayments:[],commissionPayments:[],custodyMoves:[],financiers:[],finTransactions:[],
      finSettlements:[],invoices:[],returns:[],collections:[],adjustments:[]};
    for(let c=1;c<=6;c++)book.clients.push({id:c,name:'عميل'+c,delegateId:7});
    let id=1;
    for(let i=0;i<120;i++){
      const cid=1+Math.floor(rnd()*6), day=String(1+Math.floor(rnd()*28)).padStart(2,'0');
      const date='2026-01-'+day, amt=Math.round(rnd()*50000)/100;
      const kind=pick(['inv','inv','col','ret','adj','open']);
      if(kind==='inv')book.invoices.push({id:id,num:id,clientId:cid,delegateId:7,date,commRate:10,net:amt,paid:Math.round(amt*rnd()*100)/100,createdAt:id++,items:[{prodId:100,prodName:'ص',qty:1,price:amt,total:amt}]});
      else if(kind==='col')book.collections.push({id:id,num:id,clientId:cid,delegateId:7,date,amount:amt,method:'cash',allocations:[],createdAt:id++});
      else if(kind==='ret')book.returns.push({id:id,num:id,clientId:cid,delegateId:7,date,total:amt,cashRefunded:Math.round(amt*rnd()*100)/100,createdAt:id++,items:[{prodId:100,prodName:'ص',qty:1,price:amt,total:amt}]});
      else if(kind==='adj')book.adjustments.push({id:id,num:id,clientId:cid,delegateId:7,date,kind:pick(['discount','increase']),amount:amt,reason:'r',createdAt:id++});
      else book.openings.push({id:id++,openingType:'client',clientId:cid,date:'2025-12-31',amount:amt,createdAt:id});
    }
    const led=C.acctClientLedger(book,{from:'2026-01-01',to:'2026-01-31',bl:'history'});
    for(const row of led.rows){
      // brute closing: opening + net-paid - retNet - collections - adjNet
      let bal=0; const cid=row.clientId;
      for(const o of book.openings)if(o.clientId===cid)bal+=o.amount;
      for(const i of book.invoices)if(i.clientId===cid)bal+=i.net-i.paid;
      for(const r of book.returns)if(r.clientId===cid)bal-=(r.total-r.cashRefunded);
      for(const c of book.collections)if(c.clientId===cid)bal-=c.amount;
      for(const a of book.adjustments)if(a.clientId===cid)bal+=a.kind==='increase'?a.amount:-a.amount;
      assert.ok(Math.abs(row.closing-Math.round(bal*100)/100)<0.011,`trial ${trial} client ${cid} ${row.closing} vs brute ${bal}`);
    }
    const aging=C.acctAging(book,'2026-01-31',30);
    for(const a of aging.rows){
      const row=led.rows.find(r=>String(r.clientId)===String(a.clientId));
      if(row)assert.ok(Math.abs(a.balance-row.closing)<0.011,'aging=ledger '+a.clientId);
    }
    const days=['2026-01-05','2026-01-15','2026-01-28'];
    const series=C.acctDashSeries(book,days);
    days.forEach((d,i)=>{
      const dayLed=C.acctClientLedger(book,{from:d,to:d,bl:'history'});
      assert.equal(series[i].netSales,dayLed.total.netSales,'dash day '+d);
    });
    // period ledger closing = client total closing
    const pe=C.acctPeriodLedger(book,'2026-01-01','2026-01-31');
    assert.ok(Math.abs(pe.closing-led.total.closing)<0.011,'period=client total');
  }
});
test('ACCT-reader: hand-checked baseline + edit guard reuse equivalence',()=>{
  const s=snapshot(story());
  assert.equal(s.clients['1'].closing,750);
  // 1.1.90 policy: collection700 covers opening400 first -> base700
  assert.equal(s.delegates['7'].comm,70);
  assert.equal(s.delegates['7'].payable,30);
  assert.equal(s.expenses.total,1250.5);
  const book=story();
  const before=C.acctBookProblems(book,{today:'2026-01-31'});
  const afterBook={...book,invoices:book.invoices.map(i=>i.id===1?{...i,net:9999}:i)};
  const probs=C.acctEditGuardProblems(book,afterBook,{today:'2026-01-31'});
  assert.ok(Array.isArray(probs));
  // unchanged book: guard must report nothing new (reuse path identical)
  assert.deepEqual(C.acctEditGuardProblems(book,{...book},{today:'2026-01-31'}),[]);
  assert.ok(Array.isArray(before));
});
test('ACCT-reader: n2 fast-path equivalence fuzz',()=>{
  const oldN2=v=>{ const x=Number(v)||0; if(!Number.isFinite(x))return 0;
    const scaled=Number((Math.abs(x)*100).toPrecision(12));
    const out=Math.round(scaled)/100; return x<0?-out:out; };
  let s2=99; const r2=()=>{s2=(s2*1103515245+12345)%2147483648;return s2/2147483648;};
  for(let i=0;i<20000;i++){
    const v=(r2()-0.5)*200000 + (r2()<0.5?Math.round(r2()*100)/100:r2()/1000);
    assert.equal(n2(v),oldN2(v),'n2 '+v);
  }
  for(const v of [1.005,-1.005,2.675,0.125,999999999.99,0.004,0.005]) assert.equal(n2(v),oldN2(v));
});
