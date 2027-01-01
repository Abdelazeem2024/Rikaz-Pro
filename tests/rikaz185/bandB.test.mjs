// Rikaz 1.1.85 Band B (accounting core) — ACCT184-1..5,8,9,10, NEW184-A15/A14/A4.
// Hand-checked numbers in every test; surfaces rendered, not only core math.
import test from 'node:test'; import assert from 'node:assert/strict';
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
const adjNet=a=>{const v=n2(a&&a.amount);
  if(a&&a.kind==='reversal')return a.reversalOrigKind==='increase'?n2(-v):v;
  return a&&a.kind==='increase'?n2(-v):v;};
const esc=v=>String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;')
  .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const fmt=n=>n2(n).toFixed(2);
const jsStr=v=>esc(JSON.stringify(String(v==null?'':v)));
const jsNum=v=>{const n=Number(v);return Number.isFinite(n)?String(n):'0';};
const dTxt=v=>esc(String(v||'—'));
const periodTxt=(f,t)=>f&&t?`من ${f} إلى ${t}`:'كل الفترات';
const core=seg('/*B25-CORE-START*/','/*B25-CORE-END*/');
const C=new Function('n2','isoDate','retNet','adjNet',core+
  ';return{acctValidateDoc,acctCommission,acctPeriodLedger,acctCashLedger,acctDelegateLedger,'+
  'acctClientLedger,acctBookProblems,acctEditGuardProblems,acctReversalDoc,acctLastSale,'+
  'acctSumLedgerRows,acctExpensesReport,acctQuarantine};')(n2,isoDate,retNet,adjNet);
const line=(prodId,qty,price,x={})=>({prodId,prodName:'P'+prodId,qty,price,total:n2(qty*price),...x});
const empty=()=>({clients:[{id:1,name:'عميل أ',delegateId:7},{id:2,name:'عميل مجمّد',delegateId:7,blacklisted:true},
    {id:3,name:'عميل ب',delegateId:8}],
  delegates:[{id:7,name:'مندوب أ',phone:'010',commRate:5},{id:8,name:'مندوب ب',phone:'011',commRate:5}],
  products:[{id:100,name:'صنف'}],suppliers:[{id:9,name:'مورد'}],invoices:[],returns:[],adjustments:[],
  collections:[],purchases:[],purchaseReturns:[],supplierPayments:[],commissionPayments:[],
  expenses:[],expenseItems:[],openings:[],financiers:[],finTransactions:[],finSettlements:[],
  settings:{company:'شركة',invPrefix:'INV'}});

// ---- rendered-surface harness (rikaz183 style) ----
let book=empty();
const els=new Map();
const mkEl=id=>({id,value:'',innerHTML:'',textContent:'',style:{},dataset:{},
  classList:{add(){},remove(){},contains:()=>false},setAttribute(){},querySelectorAll:()=>[]});
const documentStub={getElementById(id){if(!els.has(id))els.set(id,mkEl(id));return els.get(id);},
  querySelector:()=>null,querySelectorAll:()=>[],createElement:()=>mkEl('div')};
const prints=[],toasts=[],waSnaps={};let deleted=[];
const BAL=new Map();
const uiSrc=[
  seg('async function rebuildAllBalances()','function ensureBAL'),
  seg('function sumLedger(','/*B25-CORE-START*/'),
  seg('function _balTotals()','// إجمالي المرتجعات لعميل'),
  seg('async function printDelegates()','// ═══════════════════════════════════════════════════════════\n//  PRODUCTS'),
  seg('function renderDelegates()','async function genDaily()'),
  seg('async function genDlRep()','function printDlRep()'),
  seg('async function genOverdue()','function printOverdueRep()'),
  seg('async function acctRenderSummary()','// EXT-180: native .xlsx'),
  seg('const _TRASH_KINDS','async function _freeDocNum'),
  seg('async function deleteInvoice(id)','// ── مسودة الفاتورة'),
].join('\n');
const app=new Function('n2','isoDate','retNet','adjNet','esc','fmt','fmtQty','jsStr','jsNum','dTxt','periodTxt',
  'document','C','BAL','acctLoadBook','idbAll','idbGet','idbDel','idb','prOpen','openPrintWin',
  'showToast','appConfirm','td','defaultPeriod','_rangeRefusal','coName','coHeadSubHtml','waSnapSet','waLedgerLines',
  'waPeriodLabel','_repVal','_repPeriod','remLabel','remCls','rebuildClientBAL','renderInvoices',
  'refreshDash','acctRefreshStockDerived','editDl','promptDelete','clRemain','_orphanNamed','window','scheduleAutoBackup','_repCols','idbAtomicSingle','localDayStr',
  'let _lastSavedInv=null;\n'+core+'\n'+uiSrc+
  ';return{rebuildAllBalances,sumLedger,groupLedgerBy,totalDebt,totalCredit,printDelegates,'+
  'renderDelegates,loadDlStats,genDlRep,genOverdue,acctRenderSummary,deleteInvoice};')(
  n2,isoDate,retNet,adjNet,esc,fmt,v=>String(v),jsStr,jsNum,dTxt,periodTxt,
  documentStub,{get clients(){return book.clients;},get delegates(){return book.delegates;},
    get products(){return book.products;},settings:{company:'شركة',invPrefix:'INV'}},
  BAL,async()=>book,async st=>book[st]||[],
  async(st,id)=>(book[st]||[]).find(r=>String(r.id)===String(id))||null,
  async(st,id)=>{deleted.push([st,id]);},
  {objectStoreNames:{contains:()=>true}},
  job=>prints.push(String(job.bodyHtml||'')),body=>prints.push(String(body||'')),
  m=>toasts.push(m),()=>true,()=>'2026-02-15',
  ()=>({from:'2026-02-01',to:'2026-02-15',month:'2026-02'}),()=>false,()=>'شركة',()=>'',
  (id,snap)=>{waSnaps[id]=snap;},
  t=>[{label:'مبيعات',value:t.sales},{label:'الرصيد الختامي',value:t.closing,balance:true}],
  (f,t)=>f&&t?`من ${f} إلى ${t}`:'كل الفترات',
  id=>documentStub.getElementById(id).value,
  (f,t)=>({from:documentStub.getElementById(f).value||null,to:documentStub.getElementById(t).value||null}),
  v=>v>0?'مدين':v<0?'دائن (له)':'مسدد',()=>'red',
  async()=>{},()=>{},()=>{},async()=>{},()=>{},()=>{},
  cid=>{const b=BAL.get(cid==null?cid:Number(cid));return b?n2((b.opening||0)+b.sales-b.paid-(b.returns||0)-(b.adjustments||0)):0;},
  ()=> '',{},()=>{},()=>new Set(['route','lastActivity']),
  async ops=>{for(const o of ops) if(o.op==='delete') deleted.push([o.store,o.key]);}, // Band E trash move
  ()=>'2026-12-31');
const setVal=(id,v)=>{documentStub.getElementById(id).value=v;};

test('ACCT184-1 standalone other income is treasury, never a receivable (210, not 600)',async()=>{
  book=empty();
  book.invoices=[{id:1,num:1,clientId:1,delegateId:7,date:'2026-01-05',net:210,paid:0,commRate:5,
    items:[line(100,1,210)]}];
  book.adjustments=[{id:2,clientId:null,kind:'increase',category:'otherIncome',amount:390,
    date:'2026-01-06',method:'cash',reason:'دخل'}];
  const per=C.acctPeriodLedger(book,'2026-01-01','2026-01-31');
  assert.equal(per.closing,210); assert.equal(per.adjustments,0);
  assert.equal(per.otherIncome,390,'named separately');
  assert.equal(app.sumLedger(book.invoices,[],book.adjustments,[],[]).remain,210);
  assert.equal(app.groupLedgerBy([],[],book.adjustments,r=>r.clientId,[],[]).size,0);
  await app.rebuildAllBalances();
  assert.equal(BAL.has(null),false,'no null-client balance row');
  assert.equal(app.totalDebt(),210); assert.equal(app.totalCredit(),0);
  // client-linked other income IS a receivable until collected
  book.adjustments.push({id:3,clientId:1,kind:'increase',category:'otherIncome',amount:40,
    date:'2026-01-07',reason:'على ذمة العميل'});
  assert.equal(C.acctPeriodLedger(book,'2026-01-01','2026-01-31').closing,250);
  assert.equal(C.acctCashLedger(book,null,null).closing,390,'only the standalone 390 is in the drawer');
});

test('ACCT184-2/3/5 delegates list+print: collections in commission (65, not 35), print foots, frozen excluded+named',async()=>{
  book=empty();
  // delegate 7: sale 2000, paid on invoice 700 + collection 600 = 1300 retained, 5% = 65
  book.invoices=[
    {id:1,num:1,clientId:1,delegateId:7,date:'2026-01-05',net:2000,paid:700,commRate:5,items:[line(100,2,1000)]},
    {id:2,num:2,clientId:2,delegateId:7,date:'2026-01-05',net:3000,paid:3000,commRate:5,items:[line(100,3,1000)]},
    {id:3,num:3,clientId:3,delegateId:8,date:'2026-01-05',net:1000,paid:1000,commRate:5,items:[line(100,1,1000)]}];
  book.collections=[{id:1,clientId:1,delegateId:7,date:'2026-01-10',amount:600,method:'cash'}];
  app.renderDelegates(); await new Promise(r=>setTimeout(r,10));
  const cell=id=>documentStub.getElementById(id).innerHTML;
  assert.ok(cell('dlcm-7').includes('65.00'),'list commission incl. collection: '+cell('dlcm-7'));
  assert.equal(cell('dls-7'),'2000.00','list sales exclude frozen 3000');
  assert.equal(cell('dln-7'),'2000.00');
  assert.ok(cell('dlfz-7').includes('مجمّد مستثنى'),'frozen named on list: '+cell('dlfz-7'));
  prints.length=0; await app.printDelegates();
  const body=prints[0];
  assert.ok(body.includes('65.00')&&body.includes('50.00'),'both commissions printed');
  assert.ok(body.includes('<tfoot>'),'print has a total footer');
  // footer: sales 2000+1000=3000, comm 65+50=115, payable 115
  assert.ok(body.includes('3000.00')&&body.includes('115.00'),'footer sums shown rows: '+body);
  assert.ok(body.includes('مجمّد مستثنى'),'frozen named on print');
  assert.ok(!/<button/.test(body));
});

test('ACCT184-4/5 filtered delegates report footer+WhatsApp sum shown rows; frozen inside total is labelled',async()=>{
  book=empty();
  book.invoices=[
    {id:1,num:1,clientId:1,delegateId:7,date:'2026-01-05',net:1000,paid:0,commRate:5,items:[line(100,1,1000)]},
    {id:2,num:2,clientId:2,delegateId:7,date:'2026-01-05',net:400,paid:0,commRate:5,items:[line(100,1,400)]},
    {id:3,num:3,clientId:3,delegateId:8,date:'2026-01-05',net:9000,paid:0,commRate:5,items:[line(100,9,1000)]}];
  setVal('rDlFrom','2026-01-01');setVal('rDlTo','2026-01-31');setVal('rDlSel','7');
  await app.genDlRep();
  const out=documentStub.getElementById('rDlOut').innerHTML;
  const foot=out.slice(out.indexOf('<tfoot>'));
  assert.ok(foot.includes('1400.00'),'footer = shown delegate only (1000+400 frozen), not 10400: '+foot);
  assert.ok(!foot.includes('10400.00'));
  assert.equal(waSnaps.rDlOut.closing,0,'WhatsApp closing is commission on collected only (nothing collected)');
  assert.equal(waSnaps.rDlOut.lines.find(l=>l.label==='إجمالي المبيعات').value,1400);
});

test('ACCT184-4 filtered overdue buckets/footer sum shown delegate only',async()=>{
  book=empty();
  book.invoices=[
    {id:1,num:1,clientId:1,delegateId:7,date:'2025-01-05',net:1000,paid:0,items:[line(100,1,1000)]},
    {id:3,num:3,clientId:3,delegateId:8,date:'2025-01-05',net:9000,paid:0,items:[line(100,9,1000)]}];
  setVal('rOverdueDays','30');setVal('rOverdueDl','7');
  await app.genOverdue();
  const out=documentStub.getElementById('rOverdueOut').innerHTML;
  assert.ok(out.includes('1000.00')&&!out.includes('10000.00'),'buckets filtered: '+out);
  assert.equal(waSnaps.rOverdueOut.lines.find(l=>l.label==='مدين').value,1000);
});

test('ACCT184-8 commission on invoice reversal claws back (50 -> 0; reversal month -50)',()=>{
  const inv={id:1,num:1,clientId:1,delegateId:7,date:'2026-01-05',net:1000,paid:1000,commRate:5,
    items:[line(100,1,1000)]};
  const rev=C.acctReversalDoc('invoice',inv,'2026-02-10',2);
  const all=C.acctCommission([inv,rev],[],[],{id:7,commRate:5},null,null,[]);
  assert.equal(all.base,0); assert.equal(all.comm,0); assert.equal(all.payable,0);
  const feb=C.acctCommission([inv,rev],[],[],{id:7,commRate:5},'2026-02-01','2026-02-28',[]);
  assert.equal(feb.comm,-50,'clawback lands in the reversal period');
  assert.equal(feb.accrued,0);
  const jan=C.acctCommission([inv,rev],[],[],{id:7,commRate:5},'2026-01-01','2026-01-31',[]);
  assert.equal(jan.comm,50,'January history unchanged');
});

test('ACCT184-9 commission base excludes frozen (base 1000/comm 50, frozen base 2000 named)',async()=>{
  book=empty();
  book.invoices=[
    {id:1,num:1,clientId:1,delegateId:7,date:'2026-01-05',net:1000,paid:1000,commRate:5,items:[line(100,1,1000)]},
    {id:2,num:2,clientId:2,delegateId:7,date:'2026-01-05',net:2000,paid:2000,commRate:5,items:[line(100,2,1000)]}];
  const row=C.acctDelegateLedger(book,null,null).rows.find(r=>r.delegateId===7);
  assert.equal(row.commBase,1000); assert.equal(row.commCollected,1000);
  assert.equal(row.comm,50); assert.equal(row.commFrozenExcluded,100);
  assert.equal(row.commFrozenBase,2000);
  setVal('rDlSel','');setVal('rDlFrom','2026-01-01');setVal('rDlTo','2026-01-31');
  await app.genDlRep();
  const out=documentStub.getElementById('rDlOut').innerHTML;
  assert.ok(out.includes('50.00'),'delegate report comm agrees: '+out);
  assert.ok(out.includes('عمولة مجمّد مستبعدة')&&out.includes('100.00')&&out.includes('2000.00'),'frozen excluded+base named: '+out);
  // paying commission beyond the ex-frozen accrued is a named breakage
  book.commissionPayments=[{id:1,delegateId:7,date:'2026-01-20',amount:80,method:'cash'}];
  assert.ok(C.acctBookProblems(book,{}).some(m=>m.includes('عمولة مصروفة')),
    'cap judged ex-frozen (80 > 50), not incl. frozen (80 < 150)');
});

test('ACCT184-10 deleting a frozen client invoice is refused until unfreeze',async()=>{
  book=empty();
  book.invoices=[{id:5,num:5,clientId:2,delegateId:7,date:'2026-01-05',net:400,paid:0,items:[line(100,1,400)]}];
  deleted=[];toasts.length=0;
  await app.deleteInvoice('5');
  assert.deepEqual(deleted,[],'nothing deleted');
  assert.ok(toasts.some(t=>t.includes('مجمّد')),'refusal names frozen: '+toasts.join('|'));
  // a live client invoice still deletes (confirm stubbed true)
  book.invoices=[{id:6,num:6,clientId:1,delegateId:7,date:'2026-01-05',net:400,paid:0,items:[line(100,1,400)]}];
  await app.deleteInvoice('6');
  assert.deepEqual(deleted,[['invoices','6']],'live invoice moves to trash (atomic delete op)');
});

test('NEW184-A15 treasury is cash only; bank/non-cash separate and named',async()=>{
  book=empty();
  book.collections=[
    {id:1,clientId:1,date:'2026-01-05',amount:100,method:'cash'},
    {id:2,clientId:1,date:'2026-01-05',amount:200,method:'bank'},
    {id:3,clientId:1,date:'2026-01-05',amount:500,method:'noncash'}];
  const cash=C.acctCashLedger(book,null,null);
  assert.equal(cash.closing,100,'drawer = cash only, not 800');
  assert.equal(cash.balance,100);
  assert.equal(cash.byMethod.bank.closing,200);
  assert.equal(cash.byMethod.noncash.closing,500);
  assert.equal(cash.allMethods.closing,800,'all-methods total kept, labelled as such');
  assert.equal(cash.rows.find(r=>r.method==='cash').running,100);
  setVal('acctFrom','2026-01-01');setVal('acctTo','2026-01-31');
  documentStub.getElementById('acctQuarantine');
  await app.acctRenderSummary();
  const out=documentStub.getElementById('acctSummary').innerHTML;
  assert.ok(out.includes('الخزينة النقدية')&&out.includes('100.00'),'headline is cash: '+out);
  assert.ok(out.includes('غير نقدي')&&out.includes('500.00'),'non-cash named separately');
  assert.ok(!/الخزينة \([^)]*\): افتتاحي <b>0\.00<\/b> \+ حركة <b>800/.test(out));
});

test('NEW184-A14 rounding before validation: drift and >2-dec raw values refused',()=>{
  const ctx={today:'2026-12-22',products:[{id:100,name:'P'}],clients:[{id:1}],delegates:[{id:7}]};
  // line total 100.01 vs qty*price 100.00 used to pass inside a 0.011 tolerance
  let e=C.acctValidateDoc('invoice',{date:'2026-01-05',clientId:1,net:100.01,paid:0,
    items:[{prodId:100,qty:1,price:100,total:100.01}]},ctx);
  assert.ok(e.length,'1-cent line drift refused: '+JSON.stringify(e));
  e=C.acctValidateDoc('invoice',{date:'2026-01-05',clientId:1,net:100,paid:0,
    items:[{prodId:100,qty:1,price:100,total:100}]},ctx);
  assert.deepEqual(e,[]);
  // fractional-cent product still foots: 0.33 x 33.33 = 10.9989 -> 11.00
  e=C.acctValidateDoc('invoice',{date:'2026-01-05',clientId:1,net:11,paid:0,
    items:[{prodId:100,qty:0.33,price:33.33,total:11}]},ctx);
  assert.deepEqual(e,[],JSON.stringify(e));
  // every money save path checks the RAW field before n2() rounds it away
  for(const [fn,next] of [['async function acctSavePurchase()','async function acctSavePurchaseReturn()'],
      ['async function acctSavePurchaseReturn()','async function acctSaveSupplierPayment()'],
      ['async function acctSaveSupplierPayment()','async function acctAddExpenseItem()'],
      ['async function acctSaveExpense()','async function acctSaveCollection()'],
      ['async function acctSaveCommissionPayment()','async function acctSaveOpening()'],
      ['async function acctSaveOtherIncome()','const _ACCT_KIND'],
      ['async function saveAdjustment()','async function printClientSettlements()'],
      ['async function saveReturn()','// ── تعديل مرتجع'],
      ['async function saveDl()','function clearDl()'],
      ['async function saveSettings()','// ═══════════════════════════════════════════════════════════\n//  EXPORT / IMPORT']]){
    const body=seg(fn,next);
    assert.ok(/acctOver2Dec\(parseFloat\(/.test(body),fn+' checks raw >2-dec before rounding');
  }
});

test('NEW184-A4 purchase-return cap: over-purchased refused; worsening an imported excess blocked, improving allowed',()=>{
  book=empty();
  book.openings=[{id:1,openingType:'inventory',prodId:100,qty:100,amount:0,date:'2025-12-31'}];
  book.purchases=[{id:1,num:1,supplierId:9,date:'2026-01-01',net:1000,paid:0,
    items:[line(100,10,100)]}];
  const over={id:1,num:1,supplierId:9,date:'2026-01-02',total:1500,cashRefunded:0,
    items:[line(100,15,100)]};
  const withOver={...book,purchaseReturns:[over]};
  assert.ok(C.acctBookProblems(withOver,{}).some(m=>m.includes('مرتجع مشتريات')),
    'return 15 > purchased 10 named');
  assert.ok(C.acctEditGuardProblems(book,withOver,{}).length,'creating it is refused');
  // imported excess 20: editing it UP to 25 must not slip through as "pre-existing"
  const worse={...book,purchaseReturns:[{...over,total:2500,items:[line(100,25,100)]}]};
  const imported={...book,purchaseReturns:[{...over,total:2000,items:[line(100,20,100)]}]};
  assert.ok(C.acctEditGuardProblems(imported,worse,{}).length,'worsening excess blocked');
  // editing it DOWN toward the cap (20 -> 15, still over) is a correction: allowed
  assert.deepEqual(C.acctEditGuardProblems(imported,withOver,{}),[],'improving correction allowed');
  // value cap too: qty within, price above purchase price
  const pricey={...book,purchaseReturns:[{id:1,num:1,supplierId:9,date:'2026-01-02',total:2000,
    cashRefunded:0,items:[line(100,10,200)]}]};
  assert.ok(C.acctBookProblems(pricey,{}).some(m=>m.includes('مرتجع مشتريات')),
    'value 2000 > purchased value 1000 named');
});

test('standing rules: no cost/profit surface; unlinked return price from last sale',()=>{
  assert.ok(!/function genProfitRep|function showProfitRep/.test(html));
  const invs=[{id:1,clientId:1,date:'2026-01-01',num:1,items:[line(100,5,300)]},
    {id:2,clientId:1,date:'2026-01-10',num:2,items:[line(100,5,320)]}];
  assert.equal(C.acctLastSale(invs,1,100,'2026-01-15').price,320);
  assert.equal(C.acctLastSale(invs,3,100,'2026-01-15'),null,'no previous invoice -> manual value required');
});
