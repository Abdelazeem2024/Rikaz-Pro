// rikaz318 held: dirty string amount, stale print stamp, remain comment.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
function fnSrc(name){let st=html.indexOf('async function '+name+'(');
 if(st<0)st=html.indexOf('function '+name+'(');assert.ok(st>=0,name);
 let i=html.indexOf('{',st),d=0,inS=null,esc=false;
 for(;i<html.length;i++){const ch=html[i];
  if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
  if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
  if(ch==='{')d++;else if(ch==='}'&&--d===0)return html.slice(st,i+1);}throw new Error(name);}
const B=new Function(html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0]
 +';return{b1NormalizeLegacy};')();
test('import converts string amounts to numbers, named',()=>{
 const data={invoices:[{id:1,net:'1,234.56',paid:'٣٠٠',items:[{qty:'2',price:'10.5',total:'21'}]}],
   collections:[{id:2,amount:'1.234,56'}],returns:[{id:3,total:'abc'}]};
 const w=B.b1NormalizeLegacy(data);
 assert.equal(data.invoices[0].net,1234.56);
 assert.equal(data.invoices[0].paid,300);
 assert.equal(data.invoices[0].items[0].total,21);
 assert.equal(data.collections[0].amount,1234.56);
 assert.equal(data.returns[0].total,'abc'); // unreadable stays for refusal
 assert.ok(w.some(m=>/مبالغ نصية حُوّلت/.test(m)),w.join('|'));
});
test('remain comment includes opening everywhere',()=>{
 assert.ok(!/remain = sales/.test(html));
 assert.match(html,/remain = opening \+ sales/);
});
test('print/wa/batch recompute prev balance, never trust stamp',()=>{
 for(const fn of ['printInvoiceById','waShareInvoiceById','printFilteredInvoices']){
   const src=fnSrc(fn);
   assert.match(src,/acctClientBalanceAsOf/,fn);
   assert.doesNotMatch(src,/_validPrevStamp\(inv\.clientBalanceBefore\)\?null/,fn);
 }
 assert.match(fnSrc('printInvoiceById'),/rikaz318/);
});
test('trash docs and allocations converted too; printInvoice recomputes',()=>{
 const data={extraStores:{trashInvoices:[{id:'t1',doc:{net:'777',items:[{total:'7'}]}}]},
   collections:[{id:1,amount:'5',allocations:[{amount:'5'}]}],
   products:[{id:9,stock:'77'}],finSettlements:[{id:3,accruedTotal:'900'}]};
 B.b1NormalizeLegacy(data);
 assert.equal(data.extraStores.trashInvoices[0].doc.net,777);
 assert.equal(data.collections[0].allocations[0].amount,5);
 assert.equal(data.products[0].stock,77);
 assert.equal(data.finSettlements[0].accruedTotal,900);
 assert.match(fnSrc('printInvoice'),/printInvoiceById\(inv\.id\)/);
});
