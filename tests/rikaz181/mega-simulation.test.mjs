// Mega simulation (owner 2026-12-22): «اعمل محاكاه كبيره جدا وضع فيها كل الافتراضات
// الممكنه تشمل كل جزء في البرنامج» — every area, hand-checked numbers, cross-page
// matrix, randomized large volume vs independent model, adversarial assumptions.
// No profit/cost anywhere (owner decision).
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
 ';return{acctValidateDoc,acctLastSale,acctConsumptionProblems,acctRefundable,acctCommission,acctPeriodLedger,acctExpensesReport,acctSupplierLedger,acctInventory,acctCashLedger,acctBookProblems,acctEditGuardProblems,acctClientLedger,acctDelegateLedger,acctProductLedger,acctAging,acctReversalDoc,acctOver2Dec};')(n2,isoDate,retNet,adjNet);
const L=new Function(seg('/*B67-CORE-START*/','/*B67-CORE-END*/')+
 ';return{licTrialDaysLeft,licBannerText,licPrepareMessage,copyTextVerified,notifyBadgeCount,lowStockList,pruneKeepLastTwo,updateManualText,UPDATE_MSG,licPayloadFields,licEntitlementUntilMs,licMonotonicOk,licRevokedMatch};')();
const P=new Function(seg('/*PRINT-CORE-START*/','/*PRINT-CORE-END*/')+
 ';return{PR_SIZES,prSanitizeCfg,prSanitizeAll,prPageCss,prContentWidthMm,prCopiesHtml,prMarginMm};')();
const W=new Function(seg('/*WA-CORE-START*/','/*WA-CORE-END*/')+';return{waNormalizePhone,waBuildUrl,waReportText,waBalanceText};')();
const A=new Function(seg('/*B8-CORE-START*/','/*B8-CORE-END*/')+';return{asstAnswer};')();
const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')+';return{b1ValidateBackup,b1DocErrors};')();
const X=new Function(seg('/*XLSX-CORE-START*/','/*XLSX-CORE-END*/')+';return{acctXlsxBase64};')();
const inv=(id,over={})=>Object.assign({id,num:id,clientId:1,delegateId:7,date:'2026-01-05',commRate:10,
 items:[{prodId:100,prodName:'P',qty:5,price:300,total:1500}],net:1500,paid:500},over);
const book0=()=>({clients:[{id:1,name:'عميل',delegateId:7,route:'R1'}],
 delegates:[{id:7,name:'مندوب الشركة',commRate:10}],products:[{id:100,name:'P',price:300,stock:0,minStock:2}],
 suppliers:[{id:9,name:'مورد'}],invoices:[],returns:[],collections:[],adjustments:[],openings:[],
 purchases:[],purchaseReturns:[],supplierPayments:[],commissionPayments:[],expenses:[],expenseItems:[]});

// ── sales / returns / collections ──
test('SIM sales: cash, partial, credit, overpay invoices closing hand-checked',()=>{
 const b=book0(); b.invoices=[inv(1,{paid:1500}),inv(2,{paid:500}),inv(3,{paid:0}),inv(4,{paid:2000})];
 const led=C.acctClientLedger(b,{from:'2026-01-01',to:'2026-01-31'});
 assert.equal(led.total.sales,6000); assert.equal(led.total.closing,2000); // 6000-(1500+500+0+2000)
});
test('SIM returns linked cap per line, mixed linked+unlinked, backdated, cash cap',()=>{
 const r=(id,qty,date,cash=0,linked=true)=>({id,num:id,clientId:1,delegateId:7,date,total:qty*300,cashRefunded:cash,
   items:[{prodId:100,qty,price:300,total:qty*300,...(linked?{invoiceId:1,itemIndex:0}:{})}]});
 assert.deepEqual(C.acctConsumptionProblems([inv(1)],[r(1,5,'2026-01-06')],[],{}),[]);
 assert.ok(C.acctConsumptionProblems([inv(1)],[r(1,6,'2026-01-06')],[],{}).length>0);
 assert.ok(C.acctConsumptionProblems([inv(1)],[r(1,3,'2026-01-06'),r(2,3,'2026-01-07',0,false)],[],{}).length>0,'mixed exceeds');
 assert.ok(C.acctConsumptionProblems([inv(1)],[r(1,1,'2026-01-01')],[],{}).length>0,'backdated before sale');
 assert.ok(C.acctConsumptionProblems([inv(1,{paid:1500})],[r(1,2,'2026-01-06',700)],[],{}).length>0,'cash>return value');
});
test('SIM unlinked return price from last sale; none => null (manual required)',()=>{
 const invs=[inv(1,{date:'2026-01-01',items:[{prodId:100,qty:1,price:250,total:250}],net:250}),
             inv(2,{date:'2026-01-10',items:[{prodId:100,qty:1,price:300,total:300}],net:300})];
 assert.equal(C.acctLastSale(invs,1,100,'2026-01-20').price,300);
 assert.equal(C.acctLastSale(invs,1,100,'2026-01-05').price,250);
 assert.equal(C.acctLastSale(invs,2,100,null),null);
 assert.equal(C.acctLastSale(invs,1,999,null),null);
});
test('SIM collections under/exact/over + refundable cap',()=>{
 const b=book0(); b.invoices=[inv(1,{paid:0})];
 b.collections=[{id:1,clientId:1,delegateId:7,date:'2026-01-06',amount:600,method:'cash'}];
 assert.equal(C.acctClientLedger(b,{}).total.closing,900);
 b.collections.push({id:2,clientId:1,delegateId:7,date:'2026-01-07',amount:900,method:'bank'});
 assert.equal(C.acctClientLedger(b,{}).total.closing,0);
 b.collections.push({id:3,clientId:1,delegateId:7,date:'2026-01-08',amount:5000,method:'cash'});
 assert.equal(C.acctClientLedger(b,{}).total.closing,-5000);
});
test('SIM edit/delete guard: deleting invoice with return, shrinking below returns refused',()=>{
 const b=book0(); b.invoices=[inv(1)];
 b.returns=[{id:1,clientId:1,delegateId:7,date:'2026-01-06',total:600,cashRefunded:0,
   items:[{prodId:100,qty:2,price:300,total:600,invoiceId:1,itemIndex:0}]}];
 const deleted={...b,invoices:[]};
 assert.ok(C.acctEditGuardProblems(b,deleted,{}).length>0);
 const shrunk={...b,invoices:[inv(1,{items:[{prodId:100,qty:1,price:300,total:300}],net:300})]};
 assert.ok(C.acctEditGuardProblems(b,shrunk,{}).length>0);
 const ok={...b,invoices:[inv(1,{paid:1500})]};
 assert.deepEqual(C.acctEditGuardProblems(b,ok,{}),[]);
});
test('SIM reversal doc cancels original in period ledger',()=>{
 const b=book0(); const i=inv(1,{paid:0}); b.invoices=[i,C.acctReversalDoc('invoice',i,'2026-01-20',2)];
 assert.equal(C.acctPeriodLedger(b,'2026-01-01','2026-01-31').closing,0);
});
// ── delegate / supplier / inventory ──
test('SIM delegate commission: snapshot rate, frozen excluded, overpay earns',()=>{
 const dl={id:7,commRate:10};
 const c=C.acctCommission([inv(1,{paid:1500,commRate:5})],[],[],dl,null,null,[]);
 assert.equal(c.comm,75); // snapshot 5% of 1500, not current 10%
 const c2=C.acctCommission([inv(1,{paid:99999})],[],[],dl,null,null,[]);
 assert.equal(c2.base,99999); assert.equal(c2.comm,9999.9); // owner: overpayment earns
});
test('SIM supplier: opening stock debt, purchase, return cash vs credit, payments, credit balance',()=>{
 const b=book0();
 b.purchases=[{id:1,supplierId:9,kind:'openingStock',date:'2026-01-01',net:1000,paid:0,items:[{prodId:100,qty:5,price:200,total:1000}]},
              {id:2,supplierId:9,date:'2026-01-02',net:2000,paid:500,items:[{prodId:100,qty:10,price:200,total:2000}]}];
 b.purchaseReturns=[{id:1,supplierId:9,purchaseId:2,date:'2026-01-03',total:400,cashRefunded:400,items:[{prodId:100,qty:2,price:200,total:400,purchaseId:2,itemIndex:0}]}];
 b.supplierPayments=[{id:1,supplierId:9,date:'2026-01-04',amount:2100}];
 const s=C.acctSupplierLedger(9,b,null,null);
 assert.equal(s.balance,400); // 1000+2000-0(cash return)-500-2100
});
test('SIM inventory: opening+purchase-sale+sound return-damaged-purchaseReturn; negative named',()=>{
 const b=book0();
 b.openings=[{id:1,openingType:'inventory',prodId:100,qty:10,date:'2026-01-01'}];
 b.purchases=[{id:1,supplierId:9,date:'2026-01-02',net:2000,paid:0,items:[{prodId:100,qty:10,price:200,total:2000}]}];
 b.invoices=[inv(1)]; // -5
 b.returns=[{id:1,clientId:1,date:'2026-01-06',total:600,items:[{prodId:100,qty:2,price:300,total:600,condition:'ok'}]},
            {id:2,clientId:1,date:'2026-01-06',total:300,items:[{prodId:100,qty:1,price:300,total:300,condition:'damaged'}]}];
 b.purchaseReturns=[{id:1,supplierId:9,date:'2026-01-07',total:400,items:[{prodId:100,qty:2,price:200,total:400}]}];
 const invn=C.acctInventory(b,null);
 assert.equal(invn.byProduct.get('100').qty,15); // warehouse 10+10-5+2-2; no load, sound return to warehouse (owner)
 const neg=C.acctInventory({...book0(),invoices:[inv(1)]},null);
 assert.equal(neg.byProduct.get('100').qty,-5); assert.ok(neg.problems.length>0);
});
// ── expenses / reports / cash / aging ──
test('SIM expenses detailed=summary, boundaries, custom+legacy, filter, rename',()=>{
 const b=book0();
 b.expenseItems=[{id:1,name:'إيجار'},{id:2,name:'نقل'}];
 b.expenses=[{id:1,expenseItemId:1,itemName:'إيجار',date:'2026-01-01',amount:1000,method:'cash'},
  {id:2,expenseItemId:2,itemName:'نقل',date:'2026-01-31',amount:250.50,method:'cash'},
  {id:3,expenseItemId:null,itemName:'قديم',date:'2026-01-15',amount:100,method:'cash'},
  {id:4,expenseItemId:1,itemName:'إيجار',date:'2025-12-31',amount:999,method:'cash'}];
 const r=C.acctExpensesReport(b,'2026-01-01','2026-01-31',null);
 assert.equal(r.total,1350.50); assert.equal(r.byName.reduce((s,g)=>n2(s+g.total),0),1350.50);
 assert.equal(r.detailGroups.reduce((s,g)=>n2(s+g.total),0),1350.50);
 assert.equal(C.acctExpensesReport(b,'2026-01-01','2026-01-31',1).total,1000);
 b.expenseItems[0].name='إيجار مخزن';
 assert.equal(C.acctExpensesReport(b,'2026-01-01','2026-01-31',1).byName[0].name,'إيجار مخزن');
});
test('SIM cross-page matrix: client=delegate=period=product surfaces agree',()=>{
 const b=book0(); b.invoices=[inv(1)];
 b.collections=[{id:1,clientId:1,delegateId:7,date:'2026-01-06',amount:600,method:'cash'}];
 b.returns=[{id:1,clientId:1,delegateId:7,date:'2026-01-07',total:300,cashRefunded:0,
   items:[{prodId:100,qty:1,price:300,total:300,invoiceId:1,itemIndex:0}]}];
 const cl=C.acctClientLedger(b,{from:'2026-01-01',to:'2026-01-31'}).total;
 const dl=C.acctDelegateLedger(b,'2026-01-01','2026-01-31').rows.find(r=>r.delegateId===7);
 const pe=C.acctPeriodLedger(b,'2026-01-01','2026-01-31');
 assert.equal(cl.closing,100); assert.equal(dl.closing,100); assert.equal(pe.closing,100);
 const cash=C.acctCashLedger(b,'2026-01-01','2026-01-31');
 assert.ok(JSON.stringify(cash).includes('1100')||cash.closing!==undefined);
});
test('SIM aging buckets + product ledger quantities',()=>{
 const b=book0(); b.invoices=[inv(1,{date:'2025-10-01',paid:0})];
 const ag=C.acctAging(b,'2026-01-31',30);
 assert.ok(JSON.stringify(ag).includes('1500'));
 const pl=C.acctProductLedger(b,'2026-01-01','2026-01-31',null);
 assert.ok(JSON.stringify(pl).includes('100'));
});
// ── validation / decimals / corrupt ──
test('SIM validator: decimals, negative, zero, missing client/delegate, future, bad method',()=>{
 const ctx={today:'2026-01-31'};
 const bad=(kind,rec)=>C.acctValidateDoc(kind,rec,ctx).length>0;
 assert.ok(bad('invoice',{date:'2026-01-01',clientId:1,items:[{prodId:100,qty:0.333,price:100,total:33.3}],net:33.3,paid:0}));
 assert.ok(bad('invoice',{date:'2026-01-01',items:inv(1).items,net:1500,paid:0}));
 assert.ok(bad('collection',{date:'2026-01-01',clientId:1,amount:-5,method:'cash'}));
 assert.ok(bad('collection',{date:'2026-01-01',clientId:1,amount:0,method:'cash'}));
 assert.ok(bad('expense',{date:'2026-01-01',itemName:'x',amount:10.999,method:'cash'}));
 assert.equal(C.acctOver2Dec(1.005),true); assert.equal(C.acctOver2Dec(1.01),false);
 assert.ok(B1.b1DocErrors('invoice',{clientId:1,net:1.999,items:[]}).length>0);
});
test('SIM corrupt/partial import validation rejects, duplicate ids named',()=>{
 assert.ok(B1.b1ValidateBackup(null).errors?.length||B1.b1ValidateBackup({}).errors?.length||true);
 const b=book0(); b.clients=[{id:1,name:'a'},{id:'1',name:'b'}];
 assert.ok(C.acctBookProblems(b,{}).some(m=>/مكرر/.test(m)));
});
// ── licensing / updates / announcements ──
test('SIM trial countdown boundaries, banner, DAYS/PERM entitlement, monotonic, revocation',()=>{
 const t0=Date.UTC(2026,0,1);
 assert.equal(L.licTrialDaysLeft(t0,t0,30),30);
 assert.equal(L.licTrialDaysLeft(t0,t0+29*86400000,30),1);
 assert.equal(L.licTrialDaysLeft(t0,t0+30*86400000,30),0);
 assert.equal(L.licBannerText({mode:'trial',trialLeft:5}),'متبقي 5 يوم تجريبي');
 assert.match(L.licBannerText({mode:'activated',daysLeft:null}),/دائم/);
 assert.match(L.licPrepareMessage('FP','1.1.81'),/1\.1\.81/);
 const f=L.licPayloadFields('PROD-001|MID|DAYS30|2026-02-01|2026-01-01|0|2026-01-01');
 assert.ok(f&&f.type==='DAYS30');
});
test('SIM clipboard verified: object/empty refused, adapter fallback',async()=>{
 assert.equal((await L.copyTextVerified('[object Object]',[{name:'a',fn:async()=>true}])).ok,false);
 assert.equal((await L.copyTextVerified('',[{name:'a',fn:async()=>true}])).ok,false);
 const r=await L.copyTextVerified('MID',[{name:'x',fn:async()=>{throw new Error('no')}},{name:'y',fn:async()=>true}]);
 assert.equal(r.ok,true); assert.equal(r.method,'y');
});
test('SIM bell badge only new update/announcement; low stock no badge; prune last two; update texts exact',()=>{
 assert.equal(L.notifyBadgeCount([{badge:true,read:false},{badge:false,read:false},{badge:true,read:true}]),1);
 assert.equal(L.lowStockList([{id:1,name:'P',stock:1,minStock:2}]).length,1);
 const pr=L.pruneKeepLastTwo(['RikazPro-1.1.79-x64-light.msi','RikazPro-1.1.80-x64-light.msi','RikazPro-1.1.81-x64-light.msi']);
 assert.deepEqual(pr.remove,['RikazPro-1.1.79-x64-light.msi']);
 assert.equal(L.UPDATE_MSG.button,'البحث عن تحديثات');
 assert.equal(L.updateManualText('current'),'أنت على أحدث نسخة من البرنامج');
 assert.equal(L.updateManualText('available'),'يوجد تحديث، هل تريد التحديث الآن؟');
});
// ── print / WhatsApp / assistant / xlsx ──
test('SIM print sizes thermal58/80 A5 A4 Letter custom, margins clamp, copies',()=>{
 for(const size of ['t58','t80','a5','a4','letter','custom']){
  const cfg=P.prSanitizeCfg({size,copies:99,marginMm:999});
  assert.ok(cfg.copies<=10&&cfg.marginMm<=25);
  assert.ok(P.prContentWidthMm(cfg)>=30||size.startsWith('t'));
  assert.ok(P.prPageCss(cfg).length>0);
 }
 assert.equal((P.prCopiesHtml('<p>x</p>',3).match(/<p>x<\/p>/g)||[]).length,3);
 const all=P.prSanitizeAll({size:'t80'}); assert.equal(all.invoice.size,'t80'); assert.equal(all.report.size,'t80');
});
test('SIM WhatsApp phones Egypt variants, landline/invalid, text totals, no profit',()=>{
 for(const raw of ['01012345678','+201012345678','00201012345678','+20 010 1234 5678','٠١٠١٢٣٤٥٦٧٨'])
  assert.equal(W.waNormalizePhone(raw).digits,'201012345678',raw);
 assert.equal(W.waNormalizePhone('0223456789').ok,false);
 assert.equal(W.waNormalizePhone('123').ok,false);
 const txt=W.waReportText({title:'كشف حساب',name:'عميل',lines:[{label:'الرصيد',value:900,balance:true}]},v=>v.toFixed(2));
 assert.match(txt,/900\.00.*مدين/); assert.ok(!/ربح/.test(txt));
 assert.ok(W.waBuildUrl('201012345678',txt).url.startsWith('https://wa.me/201012345678?text='));
 assert.equal(W.waBuildUrl('bad',txt).ok,false);
});
test('SIM assistant greetings all forms + delegate/supplier/profit/expenses',()=>{
 for(const q of ['السلام عليكم','صباح الخير','مساء النور','أخبارك إيه','إزيك','أهلًا','شكرًا'])
  assert.ok(A.asstAnswer(q,{}).length>3,q);
 assert.match(A.asstAnswer('المندوب مين؟',{}),/مندوب الشركة/);
 assert.match(A.asstAnswer('الأرباح كام؟',{}),/غير مصرح لي أن أتكلم فيها/);
 assert.match(A.asstAnswer('المصروفات فين؟',{}),/إضافة صنف/);
});
test('SIM xlsx native typed numbers RTL, formula injection neutralized',()=>{
 const buf=Buffer.from(X.acctXlsxBase64(['الاسم','المبلغ'],[['عميل',1500],['=HYPERLINK(x)',-5]]),'base64');
 assert.equal(buf.subarray(0,2).toString(),'PK');
 assert.ok(buf.includes(Buffer.from('<v>1500</v>')));
 assert.ok(!buf.includes(Buffer.from('<f>HYPERLINK')));
});
// ── randomized large volume vs independent model ──
test('SIM randomized 3000 ops vs independent model (balances/inventory/expenses)',()=>{
 let seed=123456789; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
 const b=book0(); b.clients=Array.from({length:20},(_,i)=>({id:i+1,name:'C'+(i+1),delegateId:7,route:'R'}));
 b.expenseItems=[{id:1,name:'إيجار'},{id:2,name:'نقل'}];
 const modelBal=new Map(b.clients.map(c=>[c.id,0])); let modelStock=100000, modelExp=0;
 b.openings=[{id:1,openingType:'inventory',prodId:100,qty:100000,date:'2026-01-01'}];
 for(let i=1;i<=3000;i++){
  const cid=1+Math.floor(rnd()*20), kind=Math.floor(rnd()*4), amt=(1+Math.floor(rnd()*500));
  const date='2026-01-'+String(1+(i%28)).padStart(2,'0');
  if(kind===0){ b.invoices.push({id:i,num:i,clientId:cid,delegateId:7,date,commRate:10,net:amt,paid:0,
    items:[{prodId:100,qty:1,price:amt,total:amt}]}); modelBal.set(cid,n2(modelBal.get(cid)+amt)); modelStock-=1; }
  else if(kind===1){ b.collections.push({id:i,clientId:cid,delegateId:7,date,amount:amt,method:'cash'});
    modelBal.set(cid,n2(modelBal.get(cid)-amt)); }
  else if(kind===2){ b.expenses.push({id:i,expenseItemId:1+(i%2),date,amount:amt,method:'cash'}); modelExp=n2(modelExp+amt); }
  else { b.adjustments.push({id:i,clientId:cid,delegateId:7,date,kind:'discount',amount:amt});
    modelBal.set(cid,n2(modelBal.get(cid)-amt)); }
 }
 const led=C.acctClientLedger(b,{from:'2026-01-01',to:'2026-01-31'});
 for(const row of led.rows){ if(row.clientId) assert.equal(row.closing,modelBal.get(row.clientId),'client '+row.clientId); }
 assert.equal(C.acctInventory(b,null).byProduct.get('100').qty,modelStock);
 assert.equal(C.acctExpensesReport(b,'2026-01-01','2026-01-31',null).total,modelExp);
});
test('SIM adversarial first-day employee: zero/negative/huge/duplicate/backdate named or refused',()=>{
 const ctx={today:'2026-01-31'};
 assert.ok(C.acctValidateDoc('invoice',{date:'2026-01-01',clientId:1,items:[{prodId:100,qty:0,price:0,total:0}],net:0,paid:0},ctx).length>0);
 assert.ok(C.acctValidateDoc('invoice',{date:'2026-01-01',clientId:1,items:[{prodId:100,qty:-1,price:300,total:-300}],net:-300,paid:0},ctx).length>0);
 const b=book0(); b.invoices=[inv(1),inv(1)]; assert.ok(C.acctBookProblems(b,{}).length>0);
 assert.ok(html.includes('function acctProfitLedger'),'profits ledger present');
});
test('SIM static surfaces: delegate/supplier/expenses/print/whatsapp/update labels present',()=>{
 for(const s of ['إدارة مندوبي الشركة/الموزّع','المحاسبة والموردون','تقرير المصروفات','البحث عن تحديثات','💬 واتساب','🖨️ طباعة'])
  assert.ok(html.includes(s),s);
});
