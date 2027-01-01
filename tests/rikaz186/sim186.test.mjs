// Rikaz 1.1.86 — final-simulation defects SIM186-1..8 (base 1.1.85 cancelled).
// Every number hand-checked; failing-first against 1.1.85.
import test from 'node:test'; import assert from 'node:assert/strict';
import { APP_VERSION } from '../app-version.mjs';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;
  return Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;};
const retNet=r=>{const t=n2(r&&r.total),cash=n2(r&&r.cashRefunded);
  const c=t>=0?Math.min(Math.max(cash,0),t):Math.max(Math.min(cash,0),t);return n2(t-c);};
const adjNet=a=>{const v=n2(a&&a.amount);if(!a)return 0;
  if(a.kind==='reversal')return a.reversalOrigKind==='increase'?n2(-v):v;
  return a.kind==='increase'?n2(-v):v;};
const C=new Function('n2','isoDate','retNet','adjNet',seg('/*B25-CORE-START*/','/*B25-CORE-END*/')+
  ';return{acctCommission,acctDelegateLedger,acctCashLedger,acctExpensesReport,'+
  'acctFinSettlementProblems,acctCollectionAllocationProblems,acctNormRec,acctBookProblems};')
  (n2,isoDate,retNet,adjNet);
const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')+
  ';return{b1FindDangerKeys,b1ValidateBackup};')();
const book=(x={})=>Object.assign({clients:[{id:1,name:'عميل أ',delegateId:7}],
  delegates:[{id:7,name:'مندوب أ',commRate:10}],products:[{id:100,name:'صنف'}],
  invoices:[],returns:[],adjustments:[],collections:[],commissionPayments:[],
  expenses:[],expenseItems:[],openings:[],purchases:[],purchaseReturns:[],
  supplierPayments:[],suppliers:[],financiers:[],finTransactions:[],finSettlements:[]},x);
const inv=(id,x={})=>Object.assign({id,num:id,date:'2026-01-05',clientId:1,delegateId:7,
  net:1000,paid:1000,commRate:10,items:[{prodId:100,prodName:'صنف',qty:1,price:1000,total:1000}]},x);

test('SIM186-1 commission follows customer-delegate fallback like the ledger + stamp on save',()=>{
  // hand: inv1 1000 collected, no delegateId, legacy commRate 0 snapshot of nobody;
  // inv2 500 collected delegate 7 @10%. Ledger sales for 7 = 1500, commission = 100+50 = 150.
  const b=book({invoices:[inv(1,{delegateId:null,commRate:0}),
    inv(2,{net:500,paid:500,items:[{prodId:100,prodName:'صنف',qty:1,price:500,total:500}]})]});
  const row=C.acctDelegateLedger(b,null,null).rows.find(r=>r.delegateId===7);
  assert.equal(row.sales,1500,'ledger attributes fallback sales to delegate 7');
  assert.equal(row.comm,150,'commission uses same fallback attribution (was 50, unnamed exclusion)');
  assert.equal(row.commBase,1500);
  // collection-voucher path: fallback invoice collected by untagged voucher with allocation
  const b2=book({invoices:[inv(1,{delegateId:null,commRate:0,paid:0})],
    collections:[{id:9,num:9,date:'2026-01-06',clientId:1,delegateId:null,amount:1000,
      allocations:[{invoiceId:1,amount:1000}]}]});
  assert.equal(C.acctDelegateLedger(b2,null,null).rows.find(r=>r.delegateId===7).comm,100);
  // unlinked return without delegateId, client fallback: base 1000-200=800, comm 80
  const b3=book({invoices:[inv(1,{delegateId:null,commRate:0})],
    returns:[{id:5,num:5,date:'2026-01-07',clientId:1,delegateId:null,total:200,cashRefunded:0,items:[]}]});
  assert.equal(C.acctDelegateLedger(b3,null,null).rows.find(r=>r.delegateId===7).comm,80);
  // no double count: delegate 8 (not the fallback) earns nothing from inv1
  const b4=book({delegates:[{id:7,name:'أ',commRate:10},{id:8,name:'ب',commRate:10}],
    invoices:[inv(1,{delegateId:null,commRate:0})]});
  const rows=C.acctDelegateLedger(b4,null,null).rows;
  assert.equal(rows.find(r=>r.delegateId===7).comm,100);
  assert.equal(rows.find(r=>r.delegateId===8).comm,0);
  // attribution named on the commission surface, not silent
  const calc=seg('async function genDlRep()','function printDlRep()');
  assert.match(calc,/fallbackCount/); assert.match(calc,/بلا مندوب محفوظ:/);
  // stamp on save: new + edited invoice freeze the fallback delegate explicitly
  assert.match(html,/const dlId=acctId\(document\.getElementById\('invDl'\)\.value\)\|\|\(cl\?acctId\(cl\.delegateId\):null\)/);
});

test('SIM186-2 single-day financier settlement at approved period edge is overlap (999 duplicate)',()=>{
  const approved=[{id:1,finId:3,periodFrom:'2026-01-01',periodTo:'2026-01-31',profitDue:999}];
  for(const d of ['2026-01-01','2026-01-31','2026-01-15']){
    const p=C.acctFinSettlementProblems(approved,
      {finId:3,periodFrom:d,periodTo:d,profitDue:999},'2026-12-31');
    assert.ok(p.some(m=>m.includes('تتداخل')),'single day '+d+' inside approved period refused: '+p);
  }
  // legitimate continuation / preceding period touching the boundary still passes
  assert.deepEqual(C.acctFinSettlementProblems(approved,
    {finId:3,periodFrom:'2026-01-31',periodTo:'2026-02-28',profitDue:10},'2026-12-31'),[]);
  assert.deepEqual(C.acctFinSettlementProblems(approved,
    {finId:3,periodFrom:'2025-12-01',periodTo:'2026-01-01',profitDue:10},'2026-12-31'),[]);
  // confirm + preview both read the one guard
  const confirm=seg('async function confirmFinSettle()','// ── كشف حساب الممول');
  assert.match(confirm,/acctFinSettlementProblems\(FIN\.settlements/);
  const preview=seg('function calcFinSettlePreview()','async function confirmFinSettle()');
  assert.match(preview,/acctFinSettlementProblems\(FIN\.settlements/,'preview names edge overlap too');
});

test('SIM186-3 collection allocation exceeding open-after-return is capped and named (600)',()=>{
  // hand: invoice 1000, linked return 600 (no cash), allocation 1000 -> open 400, excess 600.
  const b=book({invoices:[inv(1,{paid:0})],
    returns:[{id:5,num:5,date:'2026-01-06',clientId:1,delegateId:7,invoiceId:1,total:600,
      cashRefunded:0,items:[{prodId:100,prodName:'صنف',qty:1,price:600,total:600,invoiceId:1}]}],
    collections:[{id:9,num:9,date:'2026-01-07',clientId:1,delegateId:7,amount:1000,
      allocations:[{invoiceId:1,amount:1000}]}]});
  const probs=C.acctCollectionAllocationProblems(b);
  assert.ok(probs.some(m=>m.includes('600')&&m.includes('400')),
    'excess 600 over open 400 named: '+probs.join(' | '));
  assert.ok(C.acctBookProblems(b,{}).some(m=>m.includes('600')),'book problems name it (edit guard/import)');
  const comm=C.acctCommission(b.invoices,b.returns,b.collections,{id:7,commRate:10},null,null,[],b.clients);
  assert.equal(comm.base,1000); assert.equal(comm.comm,100); // owner: excess overpayment earns
  assert.equal(comm.unallocated,0,'overpayment commissioned, not unallocated');
  // FIFO (no explicit allocation) caps the same way
  const b2=book({invoices:b.invoices,returns:b.returns,
    collections:[{id:9,num:9,date:'2026-01-07',clientId:1,delegateId:7,amount:1000}]});
  const comm2=C.acctCommission(b2.invoices,b2.returns,b2.collections,{id:7,commRate:10},null,null,[],b2.clients);
  assert.equal(comm2.comm,100); assert.equal(comm2.unallocated,0);
  // cash-refunded return does not shrink collection room twice: return 600 all cash,
  // invoice paid 1000 at sale, refund 600 out; a later 600 collection allocation is open.
  const b3=book({invoices:[inv(1,{paid:400})],
    returns:[{id:5,num:5,date:'2026-01-06',clientId:1,delegateId:7,invoiceId:1,total:600,
      cashRefunded:600,items:[{prodId:100,prodName:'صنف',qty:1,price:600,total:600,invoiceId:1}]}],
    collections:[{id:9,num:9,date:'2026-01-07',clientId:1,delegateId:7,amount:600,
      allocations:[{invoiceId:1,amount:600}]}]});
  assert.deepEqual(C.acctCollectionAllocationProblems(b3),[],'retNet=0 leaves room 600');
  // excess named on the commission surface too
  const calc=seg('async function genDlRep()','function printDlRep()');
  assert.match(calc,/commUnallocated/); assert.match(calc,/غير موزّع/);
});

test('SIM186-4 treasury commission line labels period vs cumulative',()=>{
  const s=seg('async function acctRenderSummary()','// EXT-180: native .xlsx');
  assert.match(s,/عمولة الفترة المستحقة/);
  assert.match(s,/مصروف عمولة داخل الفترة/);
  assert.match(s,/متبقي العمولة المتراكم حتى نهاية الفترة/);
  assert.ok(!s.includes("' | مصروف: '"),'bare مصروف label gone');
  const calc=seg('async function genDlRep()','function printDlRep()');
  // rikaz213 (ب3): same cumulative-to-period-end label as treasury line.
  assert.match(calc,/متبقي العمولة المتراكم حتى نهاية الفترة: /,'delegate report remaining labelled cumulative'); assert.ok(!html.includes('page-commissions'));
});

test('SIM186-5 assumed-cash expense before period named; expenses report names assumed cash',()=>{
  // hand: legacy expense 300 on 2025-12-15, no method. January treasury opening = -300
  // and the assumed-cash component of that opening is named, not only in-period docs.
  const b=book({expenses:[{id:1,date:'2025-12-15',itemName:'إيجار',amount:300},
    {id:2,date:'2026-01-10',itemName:'نقل',amount:50}]});
  const cash=C.acctCashLedger(b,'2026-01-01','2026-01-31');
  assert.equal(cash.opening,-300); assert.equal(cash.movement,-50); assert.equal(cash.closing,-350);
  assert.equal(cash.assumedCash.count,1,'in-period assumed still counted');
  assert.equal(cash.assumedCashOpening.count,1,'before-period assumed named');
  assert.equal(cash.assumedCashOpening.amount,-300);
  const s=seg('async function acctRenderSummary()','// EXT-180: native .xlsx');
  assert.match(s,/assumedCashOpening/,'treasury surface shows opening assumed cash');
  assert.match(s,/قبل الفترة/);
  // expenses report: no-method expense is «مفترض نقدي», never plain «نقدي»
  const rep=C.acctExpensesReport(b,'2025-12-01','2026-01-31',null);
  assert.equal(rep.rows[0].assumed,true);
  assert.equal(rep.rows[0].method,null);
  const gen=seg('async function genExpensesRep()','function printExpensesRep()');
  assert.match(gen,/مفترض نقدي/);
  assert.ok(!gen.includes("r.method]||'مفترض نقدي'")||rep.rows[0].method===null,
    'fallback reachable because method is null, not cash');
});

test('SIM186-6 __proto__ in business records rejected before normalization',()=>{
  const evil=JSON.parse('{"app":"x","invoices":[{"id":1,"num":1,"__proto__":{"polluted":1},'
    +'"items":[{"prodId":100,"__proto__":{"polluted":2}}]}]}');
  assert.ok(B1.b1FindDangerKeys(evil,'$',[]).length>=2,'deep scan finds both');
  // importText validates danger keys BEFORE b1NormalizeLegacy / acctNormRec copies
  const imp=seg('async function importText(fileText, sourceLabel, preParsed){','async function abDefaultDir');
  const dangerAt=imp.search(/b1FindDangerKeys\(data/);
  assert.ok(dangerAt>=0,'importText scans parsed data');
  assert.ok(dangerAt<imp.indexOf('b1NormalizeLegacy(data)'),'scan before legacy normalize');
  assert.ok(dangerAt<imp.indexOf('acctNormRecInPlace(r)'),'scan before record normalization');
  assert.match(imp.slice(dangerAt,dangerAt+400),/throw new Error/,'rejected, zero writes');
  // defense in depth: normalization itself never carries/pollutes dangerous keys
  const rec=JSON.parse('{"id":1,"__proto__":{"polluted":3},"constructor":{"x":1},"items":[{"prodId":100,"__proto__":{"polluted":4}}]}');
  const norm=C.acctNormRec(rec);
  assert.equal({}.polluted,undefined,'Object.prototype untouched');
  assert.ok(!Object.prototype.hasOwnProperty.call(norm,'__proto__'),'danger key not carried');
  assert.ok(!Object.prototype.hasOwnProperty.call(norm.items[0],'__proto__'));
});

test('SIM186-7 importText reschedules pending draft save on fail/cancel',()=>{
  assert.match(html,/let _draftPending=null/,'pending draft object retained');
  assert.match(html,/_draftPending=draft/);
  const imp=seg('async function importText(fileText, sourceLabel, preParsed){','async function abDefaultDir');
  assert.match(imp,/cancelDraftTimer\(\)/,'still cancels before restore');
  assert.match(imp,/finally \{[^}]*_draftPending[^}]*_draftToDb\(_draftPending\)/,
    'finally reschedules when import did not commit');
  assert.match(imp,/!_importCommitted/,'only on fail/cancel, never over a committed restore');
});

test('SIM186-8 abRestore/importText refuse writes during trial lock',()=>{
  const imp=seg('async function importText(fileText, sourceLabel, preParsed){','async function abDefaultDir');
  const head=imp.slice(0,600);
  assert.match(head,/if\(!licGuardWrite\(\)\) return false;/,'importText guarded at entry');
  const ab=seg('async function abRestore(filename){','async function abPickFolder()');
  assert.match(ab.slice(0,400),/if\(!licGuardWrite\(\)\) return false;/,'abRestore guarded at entry');
});

test('SIM186-9 version consistent everywhere, small edition, PROD-003/009',()=>{
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8').replace(/\r\n/g,'\n')).version,APP_VERSION);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'src-tauri/tauri.conf.json'),'utf8').replace(/\r\n/g,'\n')).version,APP_VERSION);
  assert.match(fs.readFileSync(path.join(root,'src-tauri/Cargo.toml'),'utf8').replace(/\r\n/g,'\n'),new RegExp('^version = "'+APP_VERSION.replace(/\./g,'\\.')+'"$','m'));
  const lock=fs.readFileSync(path.join(root,'src-tauri/Cargo.lock'),'utf8').replace(/\r\n/g,'\n');
  assert.equal(lock.match(/name = "rosetta-erp"\nversion = "([^"]*)"/)[1],APP_VERSION);
  const lic=fs.readFileSync(path.join(root,'license.cjs'),'utf8').replace(/\r\n/g,'\n');
  assert.match(lic,/PROD-003/); assert.match(lic,/PROD-009/);
});
