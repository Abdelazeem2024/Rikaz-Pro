// Band C performance (held 1.3.48, no version bump) — behavioral guards.
// قاعدة اليقين أو التأكد: worked numbers end-to-end through the shipped
// ledgers; negative controls reintroduce defects and must change results.
// وكيل اليقين: differential fuzz vs the pre-Band-C tree was run during the
// band (delegate/profits/perf/client/product/aging/problems identical).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const rust=fs.readFileSync(path.join(root,'src-tauri','src','main.rs'),'utf8');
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
  +';return{acctDelegateLedger,acctProfitLedger,acctPerfLedger,acctBookNorm};')
  (H.n2,H.isoDate,H.retNet,H.retCash,H.adjNet,()=>'2026-12-31');
const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')
  +';return{b1StoreChecksum,b1StoreChecksumFromHashes,b1RecordChecksum,b1Diff};')();
const base=o=>Object.assign({clients:[{id:1,name:'C',delegateId:1,route:'R'}],
  delegates:[{id:1,name:'D1',commRate:10},{id:2,name:'D2',commRate:10}],
  products:[{id:10,name:'P',costPrice:60}],invoices:[],returns:[],collections:[],
  adjustments:[],openings:[],expenses:[],commissionPayments:[],custodyMoves:[],
  purchases:[],purchaseReturns:[]},o);
const inv=(id,over={})=>Object.assign({id,num:id,date:'2026-02-01',clientId:1,delegateId:1,
  route:'R',net:1000,paid:0,commRate:10,
  items:[{lineId:'L'+id,prodId:10,prodName:'P',qty:10,price:100,total:1000,cost:60}]},over);
const row=(led,id)=>led.rows.find(r=>r.delegateId===id);

test('Muse1 advance flush: prepayment, opening bucket, targeted, reversal — exact numbers',()=>{
  // D2 collects 500 before the invoice exists: advance fills it, D2 earns.
  let led=C.acctDelegateLedger(base({invoices:[inv(1)],
    collections:[{id:1,num:1,date:'2026-01-01',clientId:1,delegateId:2,amount:500,commRate:10}]}),null,null);
  assert.equal(row(led,2).commBase,500); assert.equal(row(led,2).comm,50);
  assert.equal(row(led,1).commBase,0);
  // Opening debt 300 covered first (unallocated), remaining 200 is base.
  led=C.acctDelegateLedger(base({invoices:[inv(1)],
    openings:[{id:'o1',num:1,date:'2026-01-01',clientId:1,delegateId:1,openingType:'client',amount:300}],
    collections:[{id:1,num:1,date:'2026-01-02',clientId:1,delegateId:2,amount:500,commRate:10}]}),null,null);
  assert.equal(row(led,2).commBase,200); assert.equal(row(led,2).comm,20);
  assert.equal(row(led,2).commUnallocated,300);
  // Targeted allocation 400 to a future 300 invoice: base 300, excess named.
  led=C.acctDelegateLedger(base({
    invoices:[inv(1,{net:300,items:[{lineId:'L1',prodId:10,prodName:'P',qty:3,price:100,total:300,cost:60}]})],
    collections:[{id:1,num:1,date:'2026-01-01',clientId:1,delegateId:2,amount:400,commRate:10,
      allocations:[{invoiceId:1,amount:400}]}]}),null,null);
  assert.equal(row(led,2).commBase,300); assert.equal(row(led,2).commUnallocated,100);
  // Reversal collection reopens room; D2 recollects 400 and earns on it.
  led=C.acctDelegateLedger(base({invoices:[inv(1,{date:'2026-01-01'})],collections:[
    {id:1,num:1,date:'2026-01-02',clientId:1,delegateId:1,amount:1000,commRate:10},
    {id:2,num:2,date:'2026-01-03',clientId:1,delegateId:1,amount:-400,commRate:10},
    {id:3,num:3,date:'2026-01-04',clientId:1,delegateId:2,amount:400,commRate:10}]}),null,null);
  assert.equal(row(led,1).commBase,600); assert.equal(row(led,1).comm,60);
  assert.equal(row(led,2).commBase,400); assert.equal(row(led,2).comm,40);
  // Perf ledger reversal: paid 1000-400=600, remaining 400.
  const perf=C.acctPerfLedger(base({invoices:[inv(1,{date:'2026-01-01'})],collections:[
    {id:1,num:1,date:'2026-01-02',clientId:1,delegateId:1,amount:1000},
    {id:2,num:2,date:'2026-01-03',clientId:1,delegateId:1,amount:-400}]}),null,null);
  assert.equal(perf.rows[0].paid,600); assert.equal(perf.rows[0].remaining,400);
});

test('Muse2 profits unknown return stays unknown; linked known cost exact',()=>{
  const unknown=C.acctProfitLedger(base({invoices:[inv(1,{date:'2026-01-01'})],
    returns:[{id:1,num:1,date:'2026-01-05',clientId:1,delegateId:1,total:200,cashRefunded:0,
      items:[{prodId:10,prodName:'P',qty:2,price:100,total:200}]}]}),null,null,{}).total;
  assert.equal(unknown.missingReturns,200);
  assert.equal(unknown.netProfit,null); // never a partial figure
  assert.equal(unknown.returnsCoverage,0);
  const known=C.acctProfitLedger(base({invoices:[inv(1,{date:'2026-01-01'})],
    returns:[{id:1,num:1,date:'2026-01-05',clientId:1,delegateId:1,total:200,cashRefunded:0,invoiceId:1,
      items:[{prodId:10,prodName:'P',qty:2,price:100,total:200,invoiceId:1,invoiceLineId:'L1'}]}]}),null,null,{}).total;
  assert.equal(known.cost,480); assert.equal(known.grossProfit,320);
  assert.equal(known.netProfit,320); assert.equal(known.profitComplete,true);
});

test('PDF26 per-store checksum: order-independent, ignores derived, catches change',()=>{
  const a=[{id:1,net:100,items:[{qty:2,total:100}]},{id:2,net:50}];
  const b=[{id:2,net:50},{id:1,net:100,items:[{qty:2,total:100}],accruedTotal:999}];
  assert.equal(B1.b1StoreChecksum(a),B1.b1StoreChecksum(b));
  // negative controls: a changed field, a missing record, a duplicate record
  assert.notEqual(B1.b1StoreChecksum(a),
    B1.b1StoreChecksum([{id:1,net:101,items:[{qty:2,total:100}]},{id:2,net:50}]));
  assert.notEqual(B1.b1StoreChecksum(a),B1.b1StoreChecksum([a[0]]));
  assert.notEqual(B1.b1StoreChecksum(a),B1.b1StoreChecksum([...a,a[0]]));
  assert.equal(B1.b1StoreChecksum([]),B1.b1StoreChecksumFromHashes([]));
});

test('acctBookNorm passes a normed book through (no re-copy, cache-safe)',()=>{
  const book=base({invoices:[inv(1)]});
  const normed=C.acctBookNorm(book);
  assert.equal(C.acctBookNorm(normed),normed);
  assert.deepEqual(Object.keys(normed).sort(),Object.keys(book).sort());
  assert.equal(JSON.parse(JSON.stringify(normed)).invoices[0].net,1000);
});

function gen(nInv,nClients){
  const clients=[],delegates=[],invoices=[],returns=[],collections=[];
  for(let d=1;d<=10;d++)delegates.push({id:d,name:'D'+d,commRate:5});
  for(let c=1;c<=nClients;c++)clients.push({id:c,name:'C'+c,delegateId:(c%10)+1,route:'R'+(c%5)});
  for(let i=1;i<=nInv;i++){const cid=(i%nClients)+1;
    const date='2026-'+String(1+(i%12)).padStart(2,'0')+'-'+String(1+(i%28)).padStart(2,'0');
    invoices.push({id:i,num:i,date,clientId:cid,delegateId:(cid%10)+1,route:'R'+(cid%5),
      net:1000,paid:i%3?200:0,commRate:5,
      items:[{lineId:'L'+i,prodId:10,prodName:'P',qty:10,price:100,total:1000,cost:60}]});
    if(i%2===0)collections.push({id:i,num:i,date,clientId:cid,delegateId:(cid%10)+1,amount:300,commRate:5});
    if(i%5===0)returns.push({id:i,num:i,date,clientId:cid,delegateId:(cid%10)+1,total:200,cashRefunded:0,
      items:[{prodId:10,prodName:'P',qty:2,price:100,total:200}]});
  }
  return {clients,delegates,products:[{id:10,name:'P',costPrice:60}],invoices,returns,collections,
    adjustments:[],openings:[],expenses:[],commissionPayments:[],custodyMoves:[],purchases:[],purchaseReturns:[]};
}
test('Muse1 scaling: 20k invoices / 20 clients is near-linear, totals exact',()=>{
  const time=b=>{const t0=performance.now();const r=C.acctDelegateLedger(b,null,null);
    return [performance.now()-t0,r];};
  const [ms5]=time(gen(5000,20));
  const [ms20,led]=time(gen(20000,20));
  assert.equal(led.total.sales,20000000);
  assert.equal(led.total.comm,279340);
  assert.equal(led.total.commBase,5586800);
  assert.equal(led.total.closing,13533200);
  // quadratic was ~15x for 4x data; near-linear is ~4x. Generous bound.
  assert.ok(ms20<Math.max(8*ms5,ms5+2500),
    `delegate ledger scaling: 5k=${ms5.toFixed(0)}ms 20k=${ms20.toFixed(0)}ms`);
});

test('RK02/RK03/RK26/RK30/PDF28 Rust guards + negative controls',()=>{
  const backupRead=rust.slice(rust.indexOf('fn backup_read('),rust.indexOf('fn is_listable_backup'));
  const predicates={
    rk02SingleRead:src=>src.includes('read_file_once_hash(&p, MAX_BACKUP_BYTES)')
      &&!src.includes('read_to_string')&&!src.includes('sha256_file(&p)'),
    rk30EmptyHash:src=>src.includes('check_expected_sha256(&expected_sha256, &sha)')
      &&!src.includes('!expected_sha256.is_empty()'),
    rk26Atomic:src=>(src.match(/publish_no_overwrite\(/g)||[]).length>=3
      &&src.includes('std::fs::hard_link'),
    rk03Paged:src=>src.includes('fn kv_get_all_page_conn')&&src.includes('kv_get_all_page,'),
    pdf28Exists:src=>(src.match(/SELECT EXISTS/g)||[]).length>=6,
  };
  assert.ok(predicates.rk02SingleRead(backupRead),'RK02');
  assert.ok(predicates.rk30EmptyHash(rust),'RK30');
  assert.ok(predicates.rk26Atomic(rust),'RK26');
  assert.ok(predicates.rk03Paged(rust),'RK03');
  assert.ok(predicates.pdf28Exists(rust),'PDF28');
  // negative controls: reintroducing each defect breaks its predicate
  assert.ok(!predicates.rk02SingleRead(backupRead.replace('read_file_once_hash(&p, MAX_BACKUP_BYTES)',
    'std::fs::read_to_string(&p).map(|c|(c,sha256_file(&p).unwrap()))')));
  assert.ok(!predicates.rk30EmptyHash(rust.replace('check_expected_sha256(&expected_sha256, &sha)',
    'if !expected_sha256.is_empty() { check_expected_sha256(&expected_sha256, &sha)?; }')));
  assert.ok(!predicates.rk26Atomic(rust.replaceAll('publish_no_overwrite(','rename_publish(')));
  assert.ok(!predicates.rk03Paged(rust.replace('kv_get_all_page,','')));
});
