import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const n2=v=>{const x=Number(v);return Number.isFinite(x)?Math.round(x*100)/100:0;};
const isoDate=v=>v?String(v).slice(0,10):null;
const A=new Function('n2','isoDate',seg('/*BAND183A-CORE-START*/','/*BAND183A-CORE-END*/')+';return{settlementRecordRows,arNameMatch};')(n2,isoDate);
const C=new Function(seg('/*CUSTODY-CORE-START*/','/*CUSTODY-CORE-END*/')+';return{custodyCompute,custodyReportText};')();
test('settlement reversal totals',()=>{
 const rows=[{clientId:'07',kind:'deduct',amount:20,date:'2026-01-01'},{clientId:7,kind:'increase',amount:50,date:'2026-01-02'},
 {clientId:7,kind:'deduct',amount:30,date:'2026-01-03'},{clientId:7,kind:'reversal',reversalOrigKind:'increase',amount:-50,date:'2026-01-04'},
 {clientId:7,kind:'reversal',reversalOrigKind:'deduct',amount:-30,date:'2026-01-05'}];
 const r=A.settlementRecordRows(rows,7);
 assert.equal(r.deduct,20); assert.equal(r.increase,0); assert.equal(r.net,20); assert.equal(r.count,5);
});
test('search ال alone matches nobody',()=>{ assert.equal(A.arNameMatch('أحمد','ال'),false); assert.equal(A.arNameMatch('أحمد','احمد'),true); });
test('custody today damage not negative old; id types unify',()=>{
 const c=C.custodyCompute({delegateId:1,cutoff:'2026-01-02',products:[{id:100,name:'كالسيوم',unit:'عبوة'}],
  moves:[{delegateId:1,prodId:100,kind:'load',qty:20,date:'2026-01-02'},{delegateId:1,prodId:'0100',kind:'damage',qty:3,date:'2026-01-02',note:'كسر'}],
  invoices:[],returns:[]});
 assert.equal(c.rows.length,1); assert.equal(c.rows[0].qty,17); assert.equal(c.rows[0].oldRemaining,0);
 assert.ok(C.custodyReportText({delegateName:'أحمد',date:'2026-01-02',loadedToday:c.loadedToday,deductions:c.deductions,rows:c.rows}).includes('خصم من العهدة اليوم (بدون فاتورة):'));
});
test('wipe alias + DOM clear wired',()=>{
 assert.ok(html.includes('normDir(dir)===normDir(keepDir)'));
 assert.ok(html.includes('[id$="Out"],#stmContent,#custRepOut'));
 assert.ok(html.includes("kind==='transferIn'&&(!r.pairId"));
});
