// Rikaz 1.1.83 — adjudication of two external 1.1.81 review sheets, each error separately.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const n2=v=>{const x=Number(v);if(!Number.isFinite(x))return 0;return Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100;};
const isoDate=v=>{if(!v)return null;const s=String(v).trim();return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):null;};
const retNet=r=>{const t=n2(r&&r.total);return n2(t-Math.min(Math.max(n2(r&&r.cashRefunded),0),t));};
const adjNet=a=>{const v=n2(a&&a.amount);if(!a)return 0;return a.kind==='increase'?n2(-v):v;};
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const C=new Function('n2','isoDate','retNet','adjNet',seg('/*B25-CORE-START*/','/*B25-CORE-END*/')+
 ';return{acctConsumptionProblems,acctBookProblems,acctInventory,acctValidateDoc};')(n2,isoDate,retNet,adjNet);
const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')+';return{b1ValidateBackup,b1DocErrors,b1NormalizeLegacy};')();
const A=new Function(seg('/*B8-CORE-START*/','/*B8-CORE-END*/')+';return{asstAnswer};')();
const X=new Function(seg('/*XLSX-CORE-START*/','/*XLSX-CORE-END*/')+';return{acctXlsxBase64};')();
const inv=(items,over={})=>Object.assign({id:1,num:1,clientId:1,date:'2026-01-05',items,net:items.reduce((s,i)=>s+i.total,0),paid:0},over);
const ret=(items,over={})=>Object.assign({id:9,num:9,clientId:1,date:'2026-01-06',items,total:items.reduce((s,i)=>s+i.total,0),cashRefunded:0},over);

test('EXT182 line cap follows invoiceLineId across reorder (same product, diff prices)',()=>{
  const lines=[{lineId:'L-a',prodId:100,qty:3,price:10,total:30},{lineId:'L-b',prodId:100,qty:2,price:100,total:200}];
  const r=ret([{prodId:100,qty:3,price:10,total:30,invoiceId:1,itemIndex:1,invoiceLineId:'L-b'}]);
  assert.ok(C.acctConsumptionProblems([inv(lines)],[r],[],{}).length>0,'before reorder refused');
  assert.ok(C.acctConsumptionProblems([inv([lines[1],lines[0]])],[r],[],{}).length>0,'after reorder still refused');
  const ok=ret([{prodId:100,qty:2,price:100,total:200,invoiceId:1,itemIndex:0,invoiceLineId:'L-b'}]);
  assert.deepEqual(C.acctConsumptionProblems([inv([lines[1],lines[0]])],[ok],[],{}),[]);
});
test('EXT182 one excess return = one message',()=>{
  const p=C.acctConsumptionProblems([inv([{lineId:'L-a',prodId:100,qty:5,price:10,total:50}])],
    [ret([{prodId:100,qty:6,price:10,total:60,invoiceId:1,itemIndex:0,invoiceLineId:'L-a'}])],[],{});
  assert.equal(p.length,1,p.join(' | '));
});
test('EXT182 legacy decimals named in book problems',()=>{
  const book={clients:[],delegates:[],products:[{id:100,name:'P',price:10,stock:0.333}],invoices:[],returns:[],collections:[],
    purchases:[{id:1,num:1,supplierId:9,date:'2026-01-01',net:33.3,paid:0,items:[{prodId:100,qty:0.333,price:100,total:33.3}]}],
    purchaseReturns:[],openings:[],adjustments:[],expenses:[],expenseItems:[],suppliers:[],supplierPayments:[],commissionPayments:[],financiers:[],finTransactions:[],finSettlements:[]};
  const p=C.acctBookProblems(book,{});
  assert.ok(p.some(m=>m.includes('0.333')),p.join(' | '));
});
test('EXT182 legacy import shapes normalize with warnings, caps still judge',()=>{
  const data={version:10,settings:{},clients:[{id:1,name:'عميل'}],products:[{id:100,name:'P'}],delegates:[],financiers:[{id:'F1',name:'ممول'}],
    invoices:[inv([{lineId:'L-a',prodId:100,qty:5,price:10,total:50}])],
    returns:[ret([{prodId:200,qty:1,price:60,total:60}])],
    adjustments:[{id:1,num:1,clientId:1,date:'2026-01-06',amount:100}],
    finTransactions:[{id:1,finId:'F1',date:'2026-01-01',type:'in',amount:10000},{id:2,finId:'F1',date:'2026-01-02',type:'out',amount:2500},{id:3,finId:'F1',date:'2026-01-03',type:'profit',amount:750.25}],
    finSettlements:[{id:1,finId:'F1',amount:1000}]};
  const w=B1.b1NormalizeLegacy(data);
  assert.equal(data.adjustments[0].kind,undefined); assert.equal(data.adjustments[0].legacyKindUnknown,true); // RK06 unknown preserved, never invented deduct
  assert.deepEqual(data.finTransactions.map(t=>t.type),['deposit','withdraw','profit_paid']);
  assert.equal(data.finSettlements[0].profitDue,1000);
  assert.equal(data.returns[0].legacyReturn,true);
  assert.ok(w.length>=3,w.join(' | '));
  assert.deepEqual(B1.b1DocErrors('adjustment',data.adjustments[0]),[]);
  assert.deepEqual(B1.b1DocErrors('finTx',data.finTransactions[0]),[]);
  const cap=C.acctConsumptionProblems(data.invoices,data.returns,[],{});
  assert.ok(cap.every(m=>m.startsWith('حجر مرتجع قديم:')),cap.join(' | ')); // 60>50: quarantine warning, import not refused
});
test('EXT182 legacy exception over cap is quarantine-named, not silent',()=>{
  const data={invoices:[inv([{lineId:'L-a',prodId:100,qty:5,price:10,total:50}])],
    returns:[ret([{prodId:200,qty:1,price:2000,total:2000}])]};
  B1.b1NormalizeLegacy(data);
  const cap=C.acctConsumptionProblems(data.invoices,data.returns,[],{});
  assert.ok(cap.some(m=>m.startsWith('حجر مرتجع قديم:')),cap.join(' | '));
});
test('EXT182 assistant derived stock + partial/definite names',()=>{
  const data={clients:[],delegates:[],products:[{name:'سماد ورقي',price:80,stockDerived:40,minStock:5},{name:'مبيد حشري A',price:50,stockDerived:3,minStock:5}]};
  assert.match(A.asstAnswer('سعر السماد الورقي',data),/80/);
  assert.match(A.asstAnswer('مخزون مبيد حشري',data),/المخزون 3/);
  assert.match(A.asstAnswer('أصناف قربت تخلص',data),/مبيد حشري A \(3\)/);
  assert.match(A.asstAnswer('السلام عليكم',data),/وعليكم السلام/);
});
test('EXT182 xlsx carries styles.xml part',()=>{
  const buf=Buffer.from(X.acctXlsxBase64(['أ'],[[1]]),'base64');
  assert.ok(buf.includes(Buffer.from('xl/styles.xml')));
  assert.ok(buf.includes(Buffer.from('spreadsheetml.styles')));
});
test('EXT182 no profit page, delegate is company/distributor rep, stale alert cleared',()=>{
  assert.ok(!/function genProfitRep|function showProfitRep/.test(html));
  assert.match(html,/مندوب الشركة\/الموزّع/);
  assert.match(html,/async function saveInvoice\(\) \{\s*\n\s*hideA\('invAlert'\)/);
});
