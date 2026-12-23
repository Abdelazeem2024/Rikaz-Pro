// EXT-15 owner decision 2026-12-22: Rikaz is for companies/distributors; the delegate
// is that company/distributor's own sales rep, NOT a supplier rep (Agri Plus meaning).
import test from 'node:test'; import assert from 'node:assert/strict';
import { APP_VERSION } from '../app-version.mjs';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;return Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;};
const retNet=r=>{const t=n2(r&&r.total);return n2(t-Math.min(Math.max(n2(r&&r.cashRefunded),0),t));};
const adjNet=a=>{const v=n2(a&&a.amount);if(!a)return 0;return a.kind==='increase'?n2(-v):v;};
const core=html.split('/*B25-CORE-START*/')[1].split('/*B25-CORE-END*/')[0];
const C=new Function('n2','isoDate','retNet','adjNet',core+';return{acctDelegateLedger,acctSupplierLedger};')(n2,isoDate,retNet,adjNet);
const b8=html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0];
const A=new Function(b8+';return{asstAnswer};')();

test('EXT-15 labels: company/distributor delegate, supplier separate, no shop leakage',()=>{
  assert.match(html,/إدارة مندوبي الشركة\/الموزّع/);
  assert.match(html,/عمولات مندوبي الشركة\/الموزّع/);
  assert.match(html,/تقرير مندوبي الشركة\/الموزّع/);
  assert.match(html,/المندوب: مندوب الشركة\/الموزّع، مبيعات بعمولة — المورد منفصل/);
  assert.match(html,/المحاسبة والموردون/);
  assert.ok(!html.includes('دين على المحل'),'no Agri Plus shop debt label');
  assert.ok(!html.includes('مساعد المحل')&&!html.includes('بيانات المحل'),'assistant speaks company/distributor');
  assert.match(html,/EXT-15 CLOSED by OWNER DECISION 2026-12-22/);
  assert.ok(!html.includes('N-08 OPEN'),'open-decision comment gone');
});
test('EXT-15 assistant explains delegate vs supplier',()=>{
  const d=A.asstAnswer('مين المندوب هنا؟',{});
  assert.match(d,/مندوب هذه الشركة أو هذا الموزّع/); assert.match(d,/المورد كيان منفصل/);
  const s=A.asstAnswer('والمورد؟',{});
  assert.match(s,/منفصل عن المندوب/); assert.match(s,/المحاسبة والموردون/);
  assert.match(A.asstAnswer('السلام عليكم',{}),/وعليكم السلام/);
});
test('EXT-15 delegate account simulation: sales/collections/returns/commission/balance',()=>{
  // Hand numbers: sale 1500, paid on invoice 500, collection 600, return 300 (no cash back).
  // Client closing attributed: 1500-500-600-300=100. Commission 10% on collected-retained:
  // collected 1100 capped at net-return=1200 => base 1100 => comm 110. Paid commission 40 => payable 70.
  const book={clients:[{id:1,name:'C',delegateId:7,route:'R1'}],
    delegates:[{id:7,name:'مندوب الشركة',commRate:10}],
    invoices:[{id:1,num:1,clientId:1,delegateId:7,date:'2026-01-01',route:'R1',commRate:10,
      items:[{prodId:100,qty:5,price:300,total:1500}],net:1500,paid:500}],
    returns:[{id:1,num:1,clientId:1,delegateId:7,date:'2026-01-03',total:300,cashRefunded:0,
      items:[{prodId:100,qty:1,price:300,total:300,invoiceId:1,itemIndex:0}]}],
    collections:[{id:1,num:1,clientId:1,delegateId:7,date:'2026-01-02',amount:600,method:'cash'}],
    commissionPayments:[{id:1,delegateId:7,date:'2026-01-04',amount:40,method:'cash'}],
    adjustments:[],openings:[],suppliers:[{id:9,name:'مورد'}],
    purchases:[{id:1,supplierId:9,date:'2026-01-01',net:2000,paid:500,items:[{prodId:100,qty:10,price:200,total:2000}]}],
    purchaseReturns:[],supplierPayments:[{id:1,supplierId:9,date:'2026-01-02',amount:300}]};
  const led=C.acctDelegateLedger(book,'2026-01-01','2026-01-31');
  const r=led.rows.find(x=>x.delegateId===7);
  assert.equal(r.sales,1500); assert.equal(r.collections,600);
  assert.equal(r.returnsGross,300); assert.equal(r.closing,100);
  assert.equal(r.commBase,1100); assert.equal(r.comm,110);
  assert.equal(r.paidCommissionAll,40); assert.equal(r.payable,70);
  // supplier is a separate payable account, untouched by delegate commission
  const sup=C.acctSupplierLedger(9,book,null,null);
  assert.equal(sup.balance,1200); // 2000-500-300 owed TO supplier
});
test('version consistent',()=>{ assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'")); });
