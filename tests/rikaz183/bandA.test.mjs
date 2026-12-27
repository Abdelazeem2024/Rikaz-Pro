// Rikaz 1.1.84 Band A — items 1,2,4,5,6,7,8,10 (base 1.1.84, no version bump here).
import test from 'node:test'; import assert from 'node:assert/strict';
import { APP_VERSION } from '../app-version.mjs';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;return Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;};
const retNet=r=>{const t=n2(r&&r.total);return n2(t-Math.min(Math.max(n2(r&&r.cashRefunded),0),t));};
const adjNet=a=>{const v=n2(a&&a.amount);if(!a)return 0;return a.kind==='increase'?n2(-v):v;};
const A=new Function(seg('/*BAND183A-CORE-START*/','/*BAND183A-CORE-END*/')
  +';return{arNormName,arNameMatch,manualRefNorm,manualRefDuplicates,clientDelegateRequirement,'
  +'registeredItemProblems,legacyUnregisteredItemWarnings,settlementRecordRows};')();
const C=new Function('n2','isoDate','retNet','adjNet',seg('/*B25-CORE-START*/','/*B25-CORE-END*/')
  +';return{acctValidateDoc,acctQuarantine};')(n2,isoDate,retNet,adjNet);
const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')
  +';return{b1DocErrors,b1ValidateBackup,B1_STORES};')();

test('183A-1 print return per row, by id, opens print preview',()=>{
  assert.match(html,/async function printReturnById\(id\)\{\s*\n(?:.*\n)*?\s*const ret=await idbGet\('returns',String\(id\)\);/);
  assert.match(html,/data-fn-click="printReturnById" data-args-click='\[\$\{jsStr\(r\.id\)\}\]'/);
  assert.match(html,/function printReturn\(retArg\) \{/);
  assert.match(html,/prOpen\(\{kind:'return',header:'none',title:'إشعار مرتجع RET-'/);
  assert.ok(html.includes("'printReturnById','printClientSettlements'"),'CSP allowlist');
  assert.ok(!/onclick="printReturn/.test(html),'no inline handler');
});

test('183A-2 return manual invoice number: text ref, duplicate warns not blocks, report+statement',()=>{
  assert.match(html,/id="retManualRef"/);
  assert.match(html,/manualInvoiceRef=String\(\(document\.getElementById\('retManualRef'\)\|\|\{\}\)\.value\|\|''\)\.trim\(\)/);
  assert.match(html,/invoiceId:\(document\.getElementById\('retInvPick'\)\|\|\{\}\)\.value\|\|'', manualInvoiceRef,/);
  // duplicate = confirm() the owner can accept — no hard refusal on the ref itself
  assert.match(html,/const _dupRefs=manualRefDuplicates\(_allRet,manualInvoiceRef,_retEditId\);/);
  assert.match(html,/رقم الفاتورة اليدوي «'\+manualInvoiceRef\+'» مستخدم في مرتجع آخر/);
  assert.deepEqual(A.manualRefDuplicates(
    [{id:1,manualInvoiceRef:'١٢٣٤'},{id:2,manualInvoiceRef:'A-55'},{id:3,manualInvoiceRef:'1234'}],
    ' 1234 ',3).map(r=>r.id),[1],'Arabic digits + spaces normalize, self excluded');
  assert.deepEqual(A.manualRefDuplicates([{id:1,manualInvoiceRef:'X'}],'',null),[]);
  // shown: returns report column, statement label, printed return, list, CSV
  assert.match(html,/_tc\.has\('manualRef'\)\?'<th>رقم الفاتورة اليدوي<\/th>':''/); // note 50: optional column, checkbox on the left
  // 1.3.43b sheet rule: statement doc number = manual number only (doc
  // column), return بيان is exactly «فاتورة مرتجع» with nothing appended.
  assert.ok((html.match(/_manualNo\(d\.manualInvoiceRef\)/g)||[]).length>=2,'statement return+adjustment manual doc number');
  assert.match(html,/<b>رقم الفاتورة اليدوي:<\/b> \$\{esc\(ret\.manualInvoiceRef\)\}/);
  assert.match(html,/headers=\['رقم المرتجع','رقم الفاتورة اليدوي'/);
  assert.match(html,/extraKeys\(rets,\['id','num','manualInvoiceRef'/);
});

test('183A-4 settlement manual invoice ref shown in statement + linked surfaces',()=>{
  assert.match(html,/id="adjManualRef"/);
  assert.match(html,/date, amount, kind, category, reason, manualInvoiceRef,/);
  assert.match(html,/esc\(a\.manualInvoiceRef\|\|'—'\)/,'history + print');
  assert.match(html,/headers=\['رقم التسوية','رقم الفاتورة اليدوي'/);
  assert.match(html,/extraKeys\(adjs,\['id','num','manualInvoiceRef'/);
  // type judged on validate/import; a string ref is fine, a number is corrupt
  const adj={date:'2026-01-05',clientId:1,amount:50,kind:'deduct',reason:'خصم',manualInvoiceRef:'A-55'};
  assert.deepEqual(C.acctValidateDoc('adjustment',adj,{today:'2026-12-22'}),[]);
  assert.ok(C.acctValidateDoc('adjustment',{...adj,manualInvoiceRef:55},{today:'2026-12-22'})
    .some(e=>e.field==='رقم الفاتورة اليدوي'));
  assert.deepEqual(B1.b1DocErrors('adjustment',{...adj}),[]);
  assert.ok(B1.b1DocErrors('return',{total:10,manualInvoiceRef:55}).length);
});

test('183A-5/7 smart Arabic-normalized search (settlement + blacklist drops)',()=>{
  assert.ok(A.arNameMatch('أحمد الشاذلي','احمد'));
  assert.ok(A.arNameMatch('فاطمة الزهراء','فاطمه'));
  assert.ok(A.arNameMatch('مصطفى كامل','مصطفي'));
  assert.ok(A.arNameMatch('إبراهيم علي','ابراهيم على'));
  assert.ok(A.arNameMatch('محمّد سامي','محمد'));
  assert.ok(A.arNameMatch('الشركة المتحدة','متحده'));
  assert.ok(A.arNameMatch('حسن ١٢٣','حسن 123'));
  assert.ok(!A.arNameMatch('أحمد الشاذلي','خالد'));
  assert.ok(A.arNameMatch('أي اسم',''),'empty query lists all');
  // both pages go through the one smart drop renderer
  assert.match(html,/pool\.filter\(c=>arNameMatch\(c\.name,q\)\)/);
  assert.match(html,/function renderAdjClDrop\(q\)\{ ssRender\('adjClDrop'/);
  assert.match(html,/function renderBlClDrop\(q\)\{ ssRender\('blClDrop'/);
});

test('183A-6 print customer settlements: full record per customer',()=>{
  const adjs=Array.from({length:14},(_,i)=>({id:i+1,num:i+1,clientId:7,
    date:'2026-01-'+String(i+1).padStart(2,'0'),amount:10,kind:i===13?'increase':'deduct',
    manualInvoiceRef:'F-'+(i+1),reason:'سبب '+(i+1),createdAt:i}));
  adjs.push({id:99,num:99,clientId:8,date:'2026-01-01',amount:500,kind:'deduct'});
  const rec=A.settlementRecordRows(adjs,7);
  assert.equal(rec.count,14,'no last-10 slice');
  assert.equal(rec.deduct,130); assert.equal(rec.increase,10); assert.equal(rec.net,120);
  assert.equal(rec.rows[0].manualInvoiceRef,'F-1');
  assert.match(html,/async function printClientSettlements\(\)\{/);
  assert.match(html,/const rec=settlementRecordRows\(all,clId\);/);
  assert.match(html,/تسويات العميل — /);
  assert.match(html,/data-fn-click="printClientSettlements">🖨️ طباعة كل تسويات العميل/);
  assert.ok(!/printClientSettlements[\s\S]{0,2000}\.slice\(0,10\)/.test(html),'print is not the history slice');
});

test('183A-8 new customer delegate mandatory; legacy warning only, no reassign',()=>{
  const dls=[{id:3,name:'مندوب الشركة'}];
  assert.match(A.clientDelegateRequirement(true,null,dls).error,/إلزامي للعميل الجديد/);
  const legacy=A.clientDelegateRequirement(false,null,dls);
  assert.equal(legacy.error,''); assert.match(legacy.warning,/بلا مندوب.*بلا إسناد تلقائي/);
  assert.deepEqual(A.clientDelegateRequirement(true,3,dls),{error:'',warning:''});
  assert.match(A.clientDelegateRequirement(true,99,dls).error,/غير موجود/);
  assert.match(html,/const _dlReq=clientDelegateRequirement\(!editId,acctId\(document\.getElementById\('clDl'\)\.value\)\|\|null,C\.delegates\);/);
  assert.match(html,/if\(_dlReq\.error\) return showToast/);
  assert.match(html,/⚠️ بلا مندوب \(قديم\)/,'clients list warns');
  assert.match(html,/عملاء قدامى بلا مندوب: '\+_noDl\+' — يُستعادون كما هم بلا إسناد تلقائي/,'import warns, restores');
  assert.match(html,/المندوب المسؤول ✱/);
});

test('183A-10 invoice item must be registered: validator closes the gaps',()=>{
  const products=[{id:100,name:'سماد ورقي'}];
  const inv=items=>({date:'2026-01-05',clientId:1,items,
    net:items.reduce((s,i)=>s+i.total,0),paid:0});
  const ctx={today:'2026-12-22',products};
  // free-text line (no prodId) on a NEW invoice is refused — was the gap
  let e=C.acctValidateDoc('invoice',inv([{prodName:'حر',qty:1,price:50,total:50}]),ctx);
  assert.ok(e.some(x=>x.field==='صنف غير مسجّل'),JSON.stringify(e));
  // orphan prodId refused; registered passes; purchase lines too
  e=C.acctValidateDoc('invoice',inv([{prodId:999,prodName:'يتيم',qty:1,price:50,total:50}]),ctx);
  assert.ok(e.some(x=>x.field==='صنف غير مسجّل'));
  assert.deepEqual(C.acctValidateDoc('invoice',
    inv([{prodId:100,prodName:'سماد ورقي',qty:2,price:50,total:100}]),ctx),[]);
  e=C.acctValidateDoc('purchase',{date:'2026-01-05',supplierId:9,net:50,paid:0,
    items:[{prodName:'حر',qty:1,price:50,total:50}]},ctx);
  assert.ok(e.some(x=>x.field==='صنف غير مسجّل'),'purchase gap closed');
  // legacy kept lines: quarantined by name, edit/restore not trapped
  assert.deepEqual(C.acctValidateDoc('invoice',
    inv([{prodName:'قديم',qty:1,price:50,total:50}]),{...ctx,legacyItems:[{prodName:'قديم'}]}),[]);
  const probs=A.registeredItemProblems(
    [{prodName:'قديم',qty:1},{prodId:999,prodName:'يتيم'},{prodId:100,prodName:'سماد ورقي'}],
    products,{legacyIndexes:new Set([0])});
  assert.equal(probs.length,2); assert.equal(probs[0].legacy,true); assert.equal(probs[1].legacy,false);
  // helper is returns/custody-ready: same call shape, name check on demand
  assert.equal(A.registeredItemProblems([{prodId:100,prodName:'اسم مختلف'}],products,{checkName:true}).length,1);
  assert.equal(A.registeredItemProblems([{prodId:100,prodName:'اسم مختلف'}],products,{}).length,0,
    'snapshot name after a product rename is not a breakage by default');
  const warns=A.legacyUnregisteredItemWarnings({products,
    invoices:[{num:5,items:[{prodName:'قديم',qty:1,price:10,total:10}]}],
    returns:[{num:2,items:[{prodId:999,prodName:'يتيم',qty:1,price:10,total:10}]}]});
  assert.equal(warns.length,2); assert.ok(warns.every(w=>w.startsWith('حجر صنف غير مسجّل:')));
  const q=C.acctQuarantine({clients:[],delegates:[],products,suppliers:[],
    invoices:[{id:1,num:5,date:'2026-01-01',clientId:1,net:10,paid:0,
      items:[{prodName:'قديم',qty:1,price:10,total:10}]}],
    returns:[],adjustments:[],purchases:[],purchaseReturns:[],expenses:[],collections:[],
    supplierPayments:[],commissionPayments:[],openings:[],finTransactions:[],finSettlements:[]},
    {today:'2026-12-22'});
  assert.ok(q.some(r=>/حجر صنف غير مسجّل/.test(r.rule)),JSON.stringify(q.map(r=>r.rule)));
  // import demotes legacy unregistered lines to quarantine warnings
  assert.match(html,/if\(e\.field==='صنف غير مسجّل'\) _acctWarn\.push\('حجر صنف غير مسجّل: '/);
  // typing after selecting really clears the hidden pid (the .value gap)
  assert.match(html,/function filterInvProd\(input,idx\)\{ const _row=[^}]*_pid\.value=''/);
  assert.match(html,/function filterRetProd\(input,idx\)\{ const _pid=[^}]*_pid\.value=''/);
});

test('183A-10 invoice item search: registered items only, unregistered refused (owner 2026-12-24)',()=>{
  const drop=html.slice(html.indexOf('function renderInvProdDrop'),html.indexOf('function filterInvProd'));
  assert.match(drop,/C\.products\.filter\(p=>arNameMatch\(p\.name,q\)\)/,'first letters filter registered items');
  assert.doesNotMatch(drop,/quickAddInvProd|كصنف جديد/,'no quick-add entry in the dropdown');
  assert.match(drop,/لا يوجد صنف مسجّل بهذا الاسم/);
  assert.ok(!html.includes('quickAddInvProd'),'quick-add removed entirely');
  const close=html.slice(html.indexOf('function closeInvProdDrop'),html.indexOf('function selectInvProd'));
  assert.match(close,/الصنف غير مسجّل — اختر صنفًا من القائمة/);
  assert.match(close,/nameEl\.value=''/,'unregistered typed name is cleared');
  assert.match(close,/ssExactUnique\(C\.products,typed,p=>p\.name\)/,'exact unique registered name auto-selects, duplicates never guessed');
});

test('183A export/import carries the new fields; version untouched by this band',()=>{
  assert.ok(B1.B1_STORES.includes('returns')&&B1.B1_STORES.includes('adjustments'),
    'whole records travel in the complete export');
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.ok(!/function genProfitRep|function showProfitRep/.test(html),'no profit page');
});
