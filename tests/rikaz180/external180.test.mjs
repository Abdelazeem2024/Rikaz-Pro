// External sheets 1+2 adjudication fixes (1.1.84): each item own guard.
import test from 'node:test'; import assert from 'node:assert/strict';
import { APP_VERSION } from '../app-version.mjs';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const rust=fs.readFileSync(path.join(root,'src-tauri','src','main.rs'),'utf8').replace(/\r\n/g,'\n');
const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;return Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;};
const retNet=r=>{const t=n2(r&&r.total);return n2(t-Math.min(Math.max(n2(r&&r.cashRefunded),0),t));};
const adjNet=a=>{const v=n2(a&&a.amount);if(!a)return 0;return a.kind==='increase'?n2(-v):v;};
const core=html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C=new Function('n2','isoDate','retNet','adjNet',core+';return{acctValidateDoc,acctConsumptionProblems,acctInventory,acctClientLedger,acctOver2Dec};')(n2,isoDate,retNet,adjNet);
const b1=html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const B1=new Function(b1+';return{b1ValidateBackup,b1DocErrors};')();
const xlsxSrc=html.split('/*XLSX-CORE-START*/')[1].split('/*XLSX-CORE-END*/')[0];
const X=new Function(xlsxSrc+';return{acctXlsxBase64};')();
const inv=(id,paid=1500)=>({id,num:id,clientId:1,date:'2026-01-01',items:[{prodId:100,prodName:'P',qty:5,price:300,total:1500}],net:1500,paid});
test('S2-2 invoice save passes clientId to validator',()=>{
  assert.match(html,/validateDoc\('invoice',\{date,items,net,paid:totalPaid,clientId:clId/);
  assert.deepEqual(C.acctValidateDoc('invoice',{date:'2026-01-01',clientId:1,items:inv(1).items,net:1500,paid:0},{today:'2026-12-22'}),[]);
});
test('S2-4 empty invoice releases gate',()=>{
  assert.match(html,/items\.length===0&&paid<=0\)\{ _invPressEnd\(\);/);
});
test('S1-1/S1-4 >2 decimals rejected clearly form+validator+import, no silent rounding',()=>{
  const e=C.acctValidateDoc('invoice',{date:'2026-01-01',clientId:1,items:[{prodId:100,qty:0.333,price:100,total:33.3}],net:33.3,paid:0},{today:'2026-12-22'});
  assert.ok(e.some(x=>/خانتين عشريتين/.test(x.msg)),JSON.stringify(e));
  assert.ok(B1.b1DocErrors('purchase',{supplierId:1,net:0.999,paid:0,items:[{prodId:100,qty:0.333,price:1,total:0.33}]}).some(m=>/خانتين/.test(m)));
  assert.match(html,/qtyRaw/); assert.match(html,/total:n2\(n2\(parseFloat\(row\.querySelector\('\.ir-qty'\)/);
  assert.equal(C.acctOver2Dec(0.33),false); assert.equal(C.acctOver2Dec(0.333),true);
});
test('S1-7 linked return capped per invoice line even if other invoice covers',()=>{
  const ret={id:9,num:9,clientId:1,date:'2026-01-02',items:[{prodId:100,prodName:'P',qty:6,price:300,total:1800,invoiceId:1,itemIndex:0,condition:'ok'}],total:1800,cashRefunded:0};
  assert.ok(C.acctConsumptionProblems([inv(1),inv(2)],[ret],[],{}).some(m=>/سطر فاتورة كميته 5/.test(m)));
  const r3a={...ret,id:10,num:10,items:[{...ret.items[0],qty:3,total:900}],total:900};
  const r3b={...ret,id:11,num:11,date:'2026-01-03',items:[{...ret.items[0],qty:3,total:900}],total:900};
  assert.ok(C.acctConsumptionProblems([inv(1),inv(2)],[r3a,r3b],[],{}).length>0);
  const ok={...ret,items:[{...ret.items[0],qty:5,total:1500}],total:1500};
  assert.deepEqual(C.acctConsumptionProblems([inv(1),inv(2)],[ok],[],{}),[]);
});
test('S2-1 boot has no _draftPlan reference',()=>{
  const boot=html.slice(html.indexOf('async function boot()'));
  assert.ok(!boot.slice(0,4000).includes('_draftPlan'));
});
test('S2-3 collections in client ledger closing 900',()=>{
  const book={clients:[{id:1,name:'C'}],delegates:[],invoices:[inv(1,0)],returns:[],adjustments:[],
    collections:[{id:1,num:1,clientId:1,date:'2026-01-02',amount:600,method:'cash'}],openings:[]};
  const led=C.acctClientLedger(book,{from:'2026-01-01',to:'2026-01-31'});
  assert.equal(led.total.collections,600); assert.equal(led.total.closing,900);
});
test('S2-5 deleteProduct guarded; S2-6 renderProds exists derived stock',()=>{
  assert.match(html,/async function deleteProduct[\s\S]{0,1500}لا يُحذف صنف مرتبط/);
  assert.match(html,/async function renderProds\(\)/);
  assert.match(html,/let _stockDerived=null/);
});
test('S2-7 other-device licence import does not lock this device',()=>{
  // NEW184-A1 supersedes other-device: sanitized plan, code only if hw-verified
  assert.match(html,/licRestorePlan\(_dev,_f/);
  assert.match(html,/كود الملف لجهاز آخر — لن يُطبَّق/);
});
test('S2-9 no stock requirement on invoice; S2-10 collection overpay warning',()=>{
  assert.doesNotMatch(html,/الكمية أكبر من المخزون المتاح/);
  assert.match(html,/مبلغ التحصيل[\s\S]{0,200}أكبر من المستحق/);
});
test('S2-12 printCollection; S2-13 deleteInvoice names return',()=>{
  assert.match(html,/async function printCollection\(id\)/);
  assert.match(html,/لا يمكن حذف الفاتورة — عليها مرتجع RET-/);
});
test('S1-6 native xlsx bytes are a real zip with typed numbers',()=>{
  const b64=X.acctXlsxBase64(['الاسم','المبلغ'],[['عميل',1500],['=HYPERLINK(x)',-5]]);
  const buf=Buffer.from(b64,'base64');
  assert.equal(buf.subarray(0,2).toString(),'PK');
  assert.ok(buf.includes(Buffer.from('xl/worksheets/sheet1.xml')));
  assert.ok(buf.includes(Buffer.from('<v>1500</v>')));
  assert.ok(buf.includes(Buffer.from('rightToLeft="1"')));
  assert.match(rust,/fn save_file_dialog_base64/);
  assert.match(html,/exportXLSX/); assert.match(html,/xlsxExpensesRep/);
});
test('profits page only, password locked (owner 2026-12-26)',()=>{
  assert.ok(html.includes('function acctProfitLedger'));
  assert.ok(html.includes('id="page-profits"') && html.includes('profitsGo'));
  assert.ok(!html.includes('rpanel-profitrep'));
});
test('version consistent',()=>{ assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'")); });
test('adversarial: licence mirror gated on plan, all rows proven same device',()=>{
  assert.ok(!html.includes('_licSameDevice'),'self-asserted file hw no longer trusted');
  assert.match(html,/if\(_licPlan!=='applied'\)\{ const i=apply\.findIndex\(\(\[k\]\)=>k==='rikazLic_v1'\)/);
  assert.match(html,/!\(k in ls\)&&!\(_draftPlan==='kept'&&k==='rosettaDraft'\)&&!\(_licPlan!=='applied'&&k==='rikazLic_v1'\)/);
});
test('adversarial: linked return without itemIndex / head-only link capped',()=>{
  const base={id:9,num:9,clientId:1,date:'2026-01-02',total:1800,cashRefunded:0};
  const noIdx={...base,items:[{prodId:100,prodName:'P',qty:6,price:300,total:1800,invoiceId:1,condition:'ok'}]};
  assert.ok(C.acctConsumptionProblems([inv(1),inv(2)],[noIdx],[],{}).some(m=>/بلا رقم سطر صالح/.test(m)));
  const head={...base,invoiceId:1,items:[{prodId:100,prodName:'P',qty:6,price:300,total:1800,condition:'ok'}]};
  assert.ok(C.acctConsumptionProblems([inv(1),inv(2)],[head],[],{}).some(m=>/كمية الصنف فيها 5/.test(m)));
  const headOk={...head,items:[{...head.items[0],qty:5,total:1500}],total:1500};
  assert.deepEqual(C.acctConsumptionProblems([inv(1),inv(2)],[headOk],[],{}),[]);
  assert.match(html,/pretAsRet=[\s\S]{0,300}invoiceId:it\.purchaseId\|\|it\.invoiceId/);
});
test('adversarial: money amounts >2 decimals rejected validator+import+forms',()=>{
  const ctx={today:'2026-12-22'};
  assert.ok(C.acctValidateDoc('collection',{date:'2026-01-01',clientId:1,amount:100.999,method:'cash'},ctx).some(x=>/خانتين/.test(x.msg)));
  assert.ok(C.acctValidateDoc('invoice',{date:'2026-01-01',clientId:1,items:inv(1).items,net:1500,paid:50.999},ctx).some(x=>/خانتين/.test(x.msg)));
  assert.ok(C.acctValidateDoc('expense',{date:'2026-01-01',itemName:'x',amount:10.999,method:'cash'},ctx).some(x=>/خانتين/.test(x.msg)));
  assert.ok(C.acctValidateDoc('product',{name:'P',price:10,stock:1,minStock:0.333},ctx).some(x=>/خانتين/.test(x.msg)));
  assert.ok(B1.b1DocErrors('collection',{clientId:1,amount:100.999}).some(m=>/خانتين/.test(m)));
  assert.ok(B1.b1DocErrors('product',{price:10,stock:1,minStock:0.333}).some(m=>/خانتين/.test(m)));
  assert.match(html,/سعر\/مخزون\/حد أدنى بأكثر من خانتين/);
  assert.match(html,/مبلغ\/كمية الافتتاحي بأكثر من خانتين/);
});
test('adversarial: xlsx strips XML-invalid control chars',()=>{
  const buf=Buffer.from(X.acctXlsxBase64(['a'],[['x\u0001y']]),'base64');
  assert.ok(!buf.includes(Buffer.from('x\u0001y')));
  assert.ok(buf.includes(Buffer.from('>xy<')));
});
