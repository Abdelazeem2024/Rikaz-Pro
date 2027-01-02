// rikaz317 held: external review 2027-01-02 — 50k speed + trash completeness.
// قاعدة اليقين: behavioral + negative controls.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
function fnSrc(name){let st=html.indexOf('function '+name+'(');assert.ok(st>=0,name);
 let i=html.indexOf('{',st),d=0,inS=null,esc=false;
 for(;i<html.length;i++){const ch=html[i];
  if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
  if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
  if(ch==='{')d++;else if(ch==='}'&&--d===0)return html.slice(st,i+1);}throw new Error(name);}
const H=new Function(['isoDate','numStrict','n2','retNet','retCash','adjNet','localDayStr'].map(fnSrc).join('\n')
 +';return{n2,isoDate,retNet,retCash,adjNet};')();
const C=new Function('n2','isoDate','retNet','retCash','adjNet','acctToday',
 seg('/*B25-CORE-START*/','/*B25-CORE-END*/')+';return{acctValidateDoc,acctRefIndex};')
 (H.n2,H.isoDate,H.retNet,H.retCash,H.adjNet,()=>'2027-01-02');
test('validateDoc indexed refs: known passes, unknown named, 0012 identity',()=>{
 const ctx={clients:[{id:'0012'}],delegates:[{id:7}],suppliers:[{id:3}],
   products:[{id:10},{id:11}],allowFuture:true}; ctx.idx=C.acctRefIndex(ctx);
 const inv={date:'2026-06-15',clientId:12,delegateId:7,net:300,paid:0,
   items:[{prodId:10,qty:1,price:100,total:100},{prodId:11,qty:2,price:100,total:200}]};
 assert.equal(C.acctValidateDoc('invoice',inv,ctx).filter(e=>/غير موجود|غير مسجّل/.test(e.msg)).length,0);
 const bad={...inv,clientId:99,items:[{prodId:77,qty:1,price:100,total:100}]};
 const msgs=C.acctValidateDoc('invoice',bad,ctx).map(e=>e.msg).join(' ');
 assert.match(msgs,/عميل غير موجود \(99\)/); assert.match(msgs,/صنف غير مسجّل \(77\)/);
 // second call reuses index, same verdict
 assert.equal(C.acctValidateDoc('invoice',inv,ctx).filter(e=>/غير موجود|غير مسجّل/.test(e.msg)).length,0);
});
test('validateDoc 50k docs x 5k masters is indexed, not quadratic',()=>{
 const clients=Array.from({length:5000},(_,i)=>({id:i+1}));
 const products=Array.from({length:5000},(_,i)=>({id:i+1}));
 const ctx={clients,delegates:[{id:1}],suppliers:[],products,allowFuture:true}; ctx.idx=C.acctRefIndex(ctx);
 const t=Date.now(); let errs=0;
 for(let i=1;i<=50000;i++) errs+=C.acctValidateDoc('invoice',
   {date:'2026-06-15',clientId:5000,delegateId:1,net:300,paid:0,
    items:[0,1,2].map(k=>({prodId:4998+k,qty:1,price:100,total:100}))},ctx)
   .filter(e=>/غير موجود|غير مسجّل/.test(e.msg)).length;
 const ms=Date.now()-t;
 assert.equal(errs,0); assert.ok(ms<10000,'indexed validation took '+ms+'ms');
});
test('trash kinds include financier and B1 mirror agrees',()=>{
 const kinds=seg('const _TRASH_KINDS=','function _trashDocOf');
 assert.match(kinds,/financier:\{store:'financiers'/);
 const b1=seg('const B1_TRASH_STORES=','const B1_TRASH_NUMFIELD');
 assert.match(b1,/financier:'financiers'/);
 // negative control: removing the kind breaks the mirror check
 assert.doesNotMatch(kinds.replace("financier:{store:'financiers'","gone:{store:'x'"),/financier:\{store:'financiers'/);
});
test('deleteFinancier trashes financier+movements+settlements atomically',()=>{
 const s=seg('async function deleteFinancier','let _finCurrentId');
 assert.match(s,/_trashPutOp\('financier',fin,_now\)/);
 assert.match(s,/_trashPutOp\('finTx',t,_now\)/);
 assert.match(s,/_trashPutOp\('finSettlement',s,_now\)/);
 assert.match(s,/idbAtomicSingle\(ops/);
 assert.doesNotMatch(s,/نهائياً ولا يمكن التراجع/);
});
test('master deletes check every trash kind',()=>{
 for(const fn of ['async function deleteClient','async function deleteProduct',
     'async function deleteDelegate','async function acctDeleteSupplier']){
   const i=html.indexOf(fn); assert.ok(i>=0,fn);
   assert.match(html.slice(i,i+1600),/_trashLinkedLabels/,fn); }
 const helper=seg('async function _trashLinkedLabels','async function _trashStuck');
 assert.match(helper,/_TRASH_KINDS\[k\]\.label/); // all kinds, no fixed list
});
test('no idx: just-added client/product never rejected by stale set',()=>{
 const ctx={clients:[{id:1}],delegates:[{id:7}],suppliers:[],products:[{id:10}],allowFuture:true};
 const inv={date:'2026-06-15',clientId:1,delegateId:7,net:100,paid:0,
   items:[{prodId:10,qty:1,price:100,total:100}]};
 assert.equal(C.acctValidateDoc('invoice',inv,ctx).filter(e=>/غير موجود|غير مسجّل/.test(e.msg)).length,0);
 ctx.clients.push({id:2}); ctx.products.push({id:11});
 const inv2={...inv,clientId:2,items:[{prodId:11,qty:1,price:100,total:100}]};
 assert.equal(C.acctValidateDoc('invoice',inv2,ctx).filter(e=>/غير موجود|غير مسجّل/.test(e.msg)).length,0);
});
