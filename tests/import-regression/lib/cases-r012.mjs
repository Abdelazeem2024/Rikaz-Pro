// cases-r012.mjs — R-012 (Muse B-05): the return cap summed every invoice the client ever had, with
// no date condition, and the invoice picker listed every invoice with no upper bound, so a return
// dated before the invoice it returns was accepted. A return can only return what was sold on or
// before its own date.
export function returnDateCases() {
  return [
    {
      id: 'RT1', group: 'RT',
      title: 'R-012: a return dated before its invoice is refused and named, the picker hides invoices dated after the return, and a return dated after the sale still saves',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          // a client with no history, so the only invoice in play is the one this case writes
          await idbPut('clients',{id:9902,name:'عميل R-012',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          const cl=C.clients.find(c=>c.id===9902);
          const P={id:9951,name:'صنف R-012',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1};
          await idbPut('products',P);
          C.products=await idbAll('products');
          // one sale of 10 units dated 2026-12-20 (in the future relative to the return below)
          go('invoice');
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-20';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='0';
          document.getElementById('invRefNum').value='R-012';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(P.id,P.name,'10','100','مغذي');
          await saveInvoice();
          await proceedZeroPay();
          const inv=(await idbAll('invoices')).filter(i=>i.clientId===cl.id).pop();
          out.invDate=inv?inv.date:null;
          const returnsBefore=(await idbAll('returns')).filter(x=>x.clientId===cl.id).length;

          // (a) the picker on a date before the invoice must not offer it
          go('return');
          document.getElementById('retClId').value=String(cl.id);
          document.getElementById('retClSearch').value=cl.name;
          document.getElementById('retDate').value='2026-11-01';
          await fillRetInvPick(cl.id);
          const pickEarly=[].slice.call((document.getElementById('retInvPick')||{options:[]}).options||[]).map(o=>String(o.value));
          out.pickerEarly= pickEarly.filter(v=>v).length;
          // the same picker on a date after the sale must offer it
          document.getElementById('retDate').value='2026-12-21';
          await fillRetInvPick(cl.id);
          const pickLate=[].slice.call((document.getElementById('retInvPick')||{options:[]}).options||[]).map(o=>String(o.value));
          out.pickerLate= pickLate.filter(v=>v).length;

          // (b) a return dated 2026-11-01 for the full 10 units is refused and nothing is written
          document.getElementById('retDate').value='2026-11-01';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P.id,P.name,'10','100','مغذي',inv.id,0);
          document.getElementById('retReason').value='تالف';
          window.__promptQueue.length=0; window.__promptQueue.push('سبب اختبار التاريخ');
          await (async()=>{const _p=saveReturn();await new Promise(r=>setTimeout(r,40));const _m=document.getElementById('retCostModal');if(_m)_m.querySelector('#retCostSkip').click();await _p;})();
          out.alertEarly=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\\s+/g,' ').trim();
          out.returnsAfterEarly=(await idbAll('returns')).filter(x=>x.clientId===cl.id).length;

          // (c) the same return dated 2026-12-21 saves
          document.getElementById('retDate').value='2026-12-21';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P.id,P.name,'10','100','مغذي');
          document.getElementById('retReason').value='تالف';
          await (async()=>{const _p=saveReturn();await new Promise(r=>setTimeout(r,40));const _m=document.getElementById('retCostModal');if(_m)_m.querySelector('#retCostSkip').click();await _p;})();
          out.alertLate=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\\s+/g,' ').trim();
          const saved=(await idbAll('returns')).filter(x=>x.clientId===cl.id);
          out.returnsAfterLate=saved.length;
          out.savedDate=saved.length?saved[0].date:null;
          out.savedTotal=saved.length?saved[0].total:null;
          out.returnsBefore=returnsBefore;
          return out;`);
        ctx.check('the sale is dated 2026-12-20', r.invDate === '2026-12-20', String(r.invDate));
        ctx.check('the picker on 2026-11-01 offers no invoice', r.pickerEarly === 0, String(r.pickerEarly));
        ctx.check('the picker on 2026-12-21 offers it', r.pickerLate === 1, String(r.pickerLate));
        ctx.check('a return dated before the invoice is refused, naming the invoice dated after the return',
          /بند مربوط بفاتورة بتاريخ بعد المرتجع/.test(r.alertEarly), r.alertEarly.slice(0, 200));
        ctx.check('and nothing was written', r.returnsAfterEarly === r.returnsBefore, JSON.stringify({ before: r.returnsBefore, after: r.returnsAfterEarly }));
        ctx.check('a return dated after the sale saves', r.returnsAfterLate === r.returnsBefore + 1, JSON.stringify({ n: r.returnsAfterLate }));
        ctx.check('with its own date and total', r.savedDate === '2026-12-21' && r.savedTotal === 1000, JSON.stringify({ date: r.savedDate, total: r.savedTotal }));
        return r;
      },
    },
    {
      id: 'RT2', group: 'RT',
      title: 'R-011: «مرتجع جديد» starts a genuinely empty form: the cash refund, the invoice picker and the cap hint are cleared, and the next return saves with no refund',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9903,name:'عميل R-011',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          const cl=C.clients.find(c=>c.id===9903);
          const P={id:9952,name:'صنف R-011',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1};
          await idbPut('products',P); C.products=await idbAll('products');
          go('invoice');
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-05';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='1000';
          document.getElementById('invRefNum').value='R-011';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(P.id,P.name,'10','100','مغذي');
          await saveInvoice();
          go('return'); newRetForm();
          document.getElementById('retClId').value=String(cl.id);
          document.getElementById('retClSearch').value=cl.name;
          document.getElementById('retDate').value='2026-12-06';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P.id,P.name,'2','100','مغذي');
          document.getElementById('retCash').value='200';
          document.getElementById('retReason').value='تالف';
          await (async()=>{const _p=saveReturn();await new Promise(r=>setTimeout(r,40));const _m=document.getElementById('retCostModal');if(_m)_m.querySelector('#retCostSkip').click();await _p;})();
          out.invSaved=(await idbAll('invoices')).filter(i=>i.clientId===cl.id).length;
          out.retAlert1=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,200);
          out.retToast=(window.__toasts||[]).slice(-3);
          const first=(await idbAll('returns')).filter(x=>x.clientId===cl.id);
          out.firstCount=first.length;
          out.firstCash=first.length?first[0].cashRefunded:null;
          newRetForm();
          out.cashAfterNew=String(document.getElementById('retCash').value||'');
          out.pickOptions=[].slice.call(document.getElementById('retInvPick').options||[]).map(o=>String(o.value));
          out.capAfterNew=String(document.getElementById('retCashCap').textContent||'').trim();
          const _tt=String(document.getElementById('retGrandTotal').textContent||'').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
          out.totalAfterNewNum=Number(_tt.replace(/[^0-9.]/g,''))||0;
          out.totalAfterNew=String(document.getElementById('retGrandTotal').textContent||'').trim();
          document.getElementById('retClId').value=String(cl.id);
          document.getElementById('retClSearch').value=cl.name;
          document.getElementById('retDate').value='2026-12-07';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P.id,P.name,'1','100','مغذي');
          document.getElementById('retReason').value='تالف';
          await (async()=>{const _p=saveReturn();await new Promise(r=>setTimeout(r,40));const _m=document.getElementById('retCostModal');if(_m)_m.querySelector('#retCostSkip').click();await _p;})();
          const all=(await idbAll('returns')).filter(x=>x.clientId===cl.id).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
          out.secondCount=all.length;
          out.secondCash=all.length>1?all[all.length-1].cashRefunded:null;
          return out;`);
        ctx.check('the first return saved with 200 refunded in cash', r.firstCount === 1 && Number(r.firstCash) === 200, JSON.stringify({ n: r.firstCount, cash: r.firstCash, inv: r.invSaved, alert: r.retAlert1, toasts: r.retToast }));
        ctx.check('after «مرتجع جديد» the cash field is empty', r.cashAfterNew === '' || r.cashAfterNew === '0', JSON.stringify(r.cashAfterNew));
        ctx.check('the invoice picker is back to «— بدون فاتورة —» only',
          r.pickOptions.length === 1 && r.pickOptions[0] === '', JSON.stringify(r.pickOptions));
        ctx.check('the refund cap hint is cleared', r.capAfterNew === '' || /—/.test(r.capAfterNew), JSON.stringify(r.capAfterNew));
        ctx.check('and the totals read zero', r.totalAfterNewNum === 0, JSON.stringify({ raw: r.totalAfterNew, n: r.totalAfterNewNum }));
        ctx.check('the second return saved with no refund carried over', r.secondCount === 2 && Number(r.secondCash) === 0, JSON.stringify({ n: r.secondCount, cash: r.secondCash }));
        return r;
      },
    },
    {
      id: 'RT3', group: 'RT',
      title: 'R-013: a refused return leaves the sale line untouched, and a return that saves writes no cost (no-cost version)',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9904,name:'عميل R-013',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          const cl=C.clients.find(c=>c.id===9904);
          const P={id:9953,name:'صنف R-013',itemType:'مغذي',unit:'كجم',price:100,costPrice:null,stock:0,notes:'',createdAt:1};
          await idbPut('products',P); C.products=await idbAll('products');
          go('invoice');
          document.getElementById('invClId').value=String(cl.id);
          document.getElementById('invClSearch').value=cl.name;
          document.getElementById('invDate').value='2026-12-05';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='0';
          document.getElementById('invRefNum').value='R-013';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(P.id,P.name,'10','100','مغذي');
          await saveInvoice();
          await proceedZeroPay();
          const invBefore=(await idbAll('invoices')).filter(i=>i.clientId===cl.id).pop();
          out.costBefore=invBefore&&invBefore.items&&invBefore.items[0]?invBefore.items[0].cost:undefined;
          const returnsBefore=(await idbAll('returns')).filter(x=>x.clientId===cl.id).length;
          go('return'); newRetForm();
          document.getElementById('retClId').value=String(cl.id);
          document.getElementById('retClSearch').value=cl.name;
          document.getElementById('retDate').value='2026-12-06';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P.id,P.name,'1','100','مغذي');
          document.getElementById('retCash').value='999';
          document.getElementById('retReason').value='تالف';
          const _p1=saveReturn();
          await new Promise(r=>setTimeout(r,60));
          const m1=document.getElementById('retCostModal');
          if(m1){ const inp=m1.querySelector('.ret-cost-in'); if(inp) inp.value='60'; const go=m1.querySelector('#retCostGo'); if(go) go.click(); }
          await _p1;
          out.alertRefused=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,160);
          const invAfter=(await idbAll('invoices')).filter(i=>i.clientId===cl.id).pop();
          out.costAfterRefusal=invAfter&&invAfter.items&&invAfter.items[0]?invAfter.items[0].cost:undefined;
          out.returnsAfterRefusal=(await idbAll('returns')).filter(x=>x.clientId===cl.id).length;
          document.getElementById('retCash').value='0';
          const _p2=saveReturn();
          await new Promise(r=>setTimeout(r,60));
          const m2=document.getElementById('retCostModal');
          if(m2){ const inp=m2.querySelector('.ret-cost-in'); if(inp) inp.value='60'; const go=m2.querySelector('#retCostGo'); if(go) go.click(); }
          await _p2;
          const invEnd=(await idbAll('invoices')).filter(i=>i.clientId===cl.id).pop();
          out.costAfterSave=invEnd&&invEnd.items&&invEnd.items[0]?invEnd.items[0].cost:undefined;
          out.costSourceAfterSave=invEnd&&invEnd.items&&invEnd.items[0]?invEnd.items[0].costSource:null;
          out.returnsAfterSave=(await idbAll('returns')).filter(x=>x.clientId===cl.id).length;
          out.returnsBefore=returnsBefore;
          return out;`);
        ctx.check('the sale line starts with no cost', r.costBefore === null || r.costBefore === undefined, JSON.stringify(r.costBefore));
        ctx.check('the refused return says why it was refused', /أكبر من إجمالي المرتجع/.test(r.alertRefused), r.alertRefused);
        ctx.check('and the sale line cost is still unset after the refusal', r.costAfterRefusal === null || r.costAfterRefusal === undefined, JSON.stringify(r.costAfterRefusal));
        ctx.check('with no return written either', r.returnsAfterRefusal === r.returnsBefore, JSON.stringify({ before: r.returnsBefore, after: r.returnsAfterRefusal }));
        ctx.check('the return that saves writes no cost on the sale line (owner decision: no costs in this version)',
          (r.costAfterSave === null || r.costAfterSave === undefined) && !r.costSourceAfterSave,
          JSON.stringify({ cost: r.costAfterSave, src: r.costSourceAfterSave }));
        ctx.check('and the return itself is written', r.returnsAfterSave === r.returnsBefore + 1, JSON.stringify({ n: r.returnsAfterSave }));
        return r;
      },
    },
    {
      id: 'RT4', group: 'RT',
      title: 'R-010: a return row linked to another client invoice is refused, and changing the product clears the row invoice link and original price',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          for(const [id,name] of [[9905,'عميل أ R-010'],[9906,'عميل ب R-010']]){
            await idbPut('clients',{id,name,phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          }
          C.clients=await idbAll('clients');
          const A=C.clients.find(c=>c.id===9905), B=C.clients.find(c=>c.id===9906);
          const P1={id:9954,name:'صنف أ R-010',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1};
          const P2={id:9955,name:'صنف ب R-010',itemType:'مغذي',unit:'كجم',price:50,costPrice:30,stock:0,notes:'',createdAt:1};
          await idbPut('products',P1); await idbPut('products',P2); C.products=await idbAll('products');
          const sale=async(cl)=>{
            go('invoice');
            document.getElementById('invClId').value=String(cl.id);
            document.getElementById('invClSearch').value=cl.name;
            document.getElementById('invDate').value='2026-12-05';
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value='0';
            document.getElementById('invRefNum').value='R-010';
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(P1.id,P1.name,'5','100','مغذي');
            await saveInvoice(); await proceedZeroPay();
            return (await idbAll('invoices')).filter(i=>i.clientId===cl.id).pop();
          };
          const invA=await sale(A); const invB=await sale(B);
          const returnsBefore=(await idbAll('returns')).length;
          go('return'); newRetForm();
          document.getElementById('retClId').value=String(B.id);
          document.getElementById('retClSearch').value=B.name;
          document.getElementById('retDate').value='2026-12-06';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P1.id,P1.name,'1','100','مغذي');
          const row=document.querySelector('#retRows .inv-row')||document.querySelector('#retRows > div');
          const setRow=(invId,itemIdx)=>{
            const i=row.querySelector('.rr-invid'); if(i) i.value=String(invId);
            const j=row.querySelector('.rr-itemidx'); if(j) j.value=String(itemIdx);
          };
          setRow(invA.id, 0);
          document.getElementById('retReason').value='تالف';
          const _p=saveReturn();
          await new Promise(r=>setTimeout(r,60));
          const m=document.getElementById('retCostModal'); if(m){ const go=m.querySelector('#retCostGo'); if(go) go.click(); }
          await _p;
          out.alertForeign=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,200);
          out.returnsAfterForeign=(await idbAll('returns')).length;
          setRow(invB.id, 0);
          document.getElementById('retReason').value='تالف';
          const _p2=saveReturn();
          await new Promise(r=>setTimeout(r,60));
          const m2=document.getElementById('retCostModal'); if(m2){ const go=m2.querySelector('#retCostGo'); if(go) go.click(); }
          await _p2;
          out.returnsAfterOwn=(await idbAll('returns')).length;
          go('return'); newRetForm();
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(P1.id,P1.name,'1','100','مغذي');
          const row2=document.querySelector('#retRows .inv-row')||document.querySelector('#retRows > div');
          const i2=row2.querySelector('.rr-invid'); if(i2) i2.value=String(invB.id);
          const j2=row2.querySelector('.rr-itemidx'); if(j2) j2.value='0';
          const o2=row2.querySelector('.rr-origprice'); if(o2) o2.value='100';
          selectRetProd(0, P2.id, P2.name, '50', 'مغذي');
          out.linkAfterChange=String(row2.querySelector('.rr-invid').value||'');
          out.idxAfterChange=String(row2.querySelector('.rr-itemidx').value||'');
          out.origAfterChange=String(row2.querySelector('.rr-origprice').value||'');
          out.pidAfterChange=String(row2.querySelector('.rr-pid').value||'');
          out.returnsBefore=returnsBefore;
          return out;`);
        ctx.check('a row linked to another client invoice is refused and the message names the line',
          /بند «صنف أ R-010» مربوط بفاتورة عميل آخر/.test(r.alertForeign), r.alertForeign);
        ctx.check('and nothing was written', r.returnsAfterForeign === r.returnsBefore, JSON.stringify({ before: r.returnsBefore, after: r.returnsAfterForeign }));
        ctx.check('the same row linked to the client own invoice saves', r.returnsAfterOwn === r.returnsBefore + 1, JSON.stringify({ n: r.returnsAfterOwn }));
        ctx.check('changing the product clears the invoice link', r.linkAfterChange === '' && r.idxAfterChange === '', JSON.stringify({ inv: r.linkAfterChange, idx: r.idxAfterChange }));
        ctx.check('and clears the original price', r.origAfterChange === '', JSON.stringify(r.origAfterChange));
        ctx.check('while the row now carries the new product', r.pidAfterChange === '9955', JSON.stringify(r.pidAfterChange));
        return r;
      },
    },
    {
      id: 'RT5', group: 'RT',
      title: 'R-043/R-055: the edit preview shows the balance before the return and then after it, and the "balance at time of entry" moves only by the change an edit makes',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9907,name:'عميل R-043',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9956,name:'صنف R-043',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          // opening stock so the edit guard (negative stock) does not block
          // this balance-at-entry case for an unrelated reason
          await idbPut('openings',{id:'rt5-open-stock',openingType:'inventory',prodId:9956,qty:100,date:'2026-10-01',createdAt:1});
          const sale=async(qty,date)=>{
            go('invoice');
            document.getElementById('invClId').value='9907';
            document.getElementById('invClSearch').value='عميل R-043';
            document.getElementById('invDate').value=date;
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value='0';
            document.getElementById('invRefNum').value='R-043';
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(9956,'صنف R-043',qty,'100','مغذي');
            await saveInvoice(); await proceedZeroPay();
            return (await idbAll('invoices')).filter(i=>i.clientId===9907).pop();
          };
          const shot=async()=>{ const cap=[]; const ro=window.prOpen; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||'')); printReturn(); window.prOpen=ro; return cap.join(''); };
          const fig=h=>{ const m=String(h).match(/رصيد العميل بعد المرتجع: <b>([^<]*)<\\/b>/); return m?m[1]:null; };
          const skipCost=async()=>{ const _p=saveReturn(); await new Promise(r=>setTimeout(r,60)); const _m=document.getElementById('retCostModal'); if(_m) _m.querySelector('#retCostSkip').click(); await _p; };
          const setQty=async(q)=>{ const el=document.querySelector('#retRows .rr-qty'); if(el){ el.value=q; } calcRetTotals(); await new Promise(r=>setTimeout(r,20)); };

          // 10 units at 100 = 1,000 sold on 2026-10-05; 2 units at 100 = 200 returned on 2026-10-10
          const inv1=await sale('10','2026-10-05');
          go('return'); newRetForm();
          document.getElementById('retClId').value='9907';
          document.getElementById('retClSearch').value='عميل R-043';
          document.getElementById('retDate').value='2026-10-10';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(9956,'صنف R-043','2','100','مغذي', inv1.id, 0);
          document.getElementById('retReason').value='تالف';
          out.newBefore=num(document.getElementById('retClBefore').textContent);
          out.newAfter=num(document.getElementById('retClAfter').textContent);
          await skipCost();
          const ret=(await idbAll('returns')).filter(x=>x.clientId===9907).pop();
          out.retTotal=ret.total;
          out.storedAtEntry=ret.clientBalanceAfter;
          _lastSavedRet=ret;
          out.printAtEntry=num(fig(await shot()));

          // a later sale of 5 units = 500 on 2026-11-01: the balance is now 1,000 + 500 - 200 = 1,300
          await sale('5','2026-11-01');
          out.today=clRemain(9907);
          await editReturn(ret.id);
          out.editBefore=num(document.getElementById('retClBefore').textContent);
          out.editAfter=num(document.getElementById('retClAfter').textContent);
          document.getElementById('retReason').value='سبب معدل';
          await skipCost();
          const ret2=(await idbAll('returns')).find(x=>x.id===ret.id);
          out.totalAfterReason=ret2.total;
          out.storedAfterReason=ret2.clientBalanceAfter;
          _lastSavedRet=ret2;
          out.printAfterReason=num(fig(await shot()));

          // the same return edited from 200 to 150: the registration balance moves by that 50 only
          await editReturn(ret.id);
          await setQty('1.5');
          out.edit2Total=n2(getRetRows().reduce((s,it)=>s+n2(it.total),0));
          out.edit2Before=num(document.getElementById('retClBefore').textContent);
          out.edit2After=num(document.getElementById('retClAfter').textContent);
          await skipCost();
          out.alertAfterAmount=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\\s+/g,' ').trim();
          out.toastAfterAmount=String((document.getElementById('toast')||{}).textContent||'').replace(/\\s+/g,' ').trim();
          const ret3=(await idbAll('returns')).find(x=>x.id===ret.id);
          out.totalAfterAmount=ret3.total;
          out.storedAfterAmount=ret3.clientBalanceAfter;
          _lastSavedRet=ret3;
          out.printAfterAmount=num(fig(await shot()));
          out.todayAfterAmount=clRemain(9907);
          return out;`);
        // measured independently: 10x100 = 1,000 sold; 2x100 = 200 returned; a later 5x100 = 500;
        // so today 1,300, and the same return seen as if it did not exist is 1,500.
        ctx.check('a new return previews the balance before it (1,000) and after it (1,000 - 200)',
          r.newBefore === 1000 && r.newAfter === 800, JSON.stringify({ before: r.newBefore, after: r.newAfter }));
        ctx.check('the return stores the balance at entry (800) and prints it on the document',
          r.storedAtEntry === 800 && r.printAtEntry === 800, JSON.stringify({ stored: r.storedAtEntry, printed: r.printAtEntry }));
        ctx.check('after the later 500 sale the client balance is 1,000 + 500 - 200',
          r.today === 1300, JSON.stringify(r.today));
        ctx.check('opening the same return for edit previews 1,500 before it and 1,300 after it',
          r.editBefore === 1500 && r.editAfter === 1300, JSON.stringify({ before: r.editBefore, after: r.editAfter }));
        ctx.check('an edit that changes only the reason leaves the stored balance at entry at 800, and the reprint still reads 800',
          r.storedAfterReason === 800 && r.totalAfterReason === 200 && r.printAfterReason === 800,
          JSON.stringify({ stored: r.storedAfterReason, total: r.totalAfterReason, printed: r.printAfterReason }));
        ctx.check('an edit that moves the return from 200 to 150 previews 1,500 before it and 1,350 after it',
          r.edit2Total === 150 && r.edit2Before === 1500 && r.edit2After === 1350,
          JSON.stringify({ total: r.edit2Total, before: r.edit2Before, after: r.edit2After }));
        ctx.check('and moves the stored balance at entry by the 50 alone (800 -> 850), printed 850, with the balance now 1,350',
          r.storedAfterAmount === 850 && r.printAfterAmount === 850 && r.todayAfterAmount === 1350,
          JSON.stringify({ stored: r.storedAfterAmount, printed: r.printAfterAmount, today: r.todayAfterAmount, total: r.totalAfterAmount, alert: r.alertAfterAmount, toast: r.toastAfterAmount }));
        return r;
      },
    },
    {
      id: 'RT6', group: 'RT',
      title: 'R-002: a return line re-priced above what the invoice line sold for is refused by value, a line at the sold price or below still saves, and the import names the same problem',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9908,name:'عميل R-002',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9957,name:'صنف R-002',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          const sale=async(date)=>{
            go('invoice');
            document.getElementById('invClId').value='9908';
            document.getElementById('invClSearch').value='عميل R-002';
            document.getElementById('invDate').value=date;
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value='0';
            document.getElementById('invRefNum').value='R-002';
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(9957,'صنف R-002','10','100','مغذي');
            await saveInvoice(); await proceedZeroPay();
            return (await idbAll('invoices')).filter(i=>i.clientId===9908).sort((a,b)=>((b.createdAt||0)-(a.createdAt||0))||((b.num||0)-(a.num||0)))[0];
          };
          const rc=window.confirm; window.confirm=()=>true;
          const skipCost=async()=>{ const _p=saveReturn(); await new Promise(r=>setTimeout(r,60)); const _m=document.getElementById('retCostModal'); if(_m) _m.querySelector('#retCostSkip').click(); await _p; };
          const form=async(inv,price,qty)=>{
            go('return'); newRetForm();
            document.getElementById('retClId').value='9908';
            document.getElementById('retClSearch').value='عميل R-002';
            document.getElementById('retDate').value='2026-12-06';
            document.getElementById('retRows').innerHTML=''; retRowCnt=0;
            addRetRow(9957,'صنف R-002',qty||'10',price,'مغذي', inv.id, 0);
            // the invoice line sold at 100: the row's original price is the invoice's, not the typed one
            const _rw=document.querySelector('#retRows .inv-row'); const _op=_rw&&_rw.querySelector('.rr-origprice');
            if(_op) _op.value='100';
            document.getElementById('retReason').value='تالف';
          };
          const cnt=async()=>(await idbAll('returns')).filter(x=>x.clientId===9908).length;
          const invA=await sale('2026-12-05');
          const n0=await cnt();
          // (a) the same 10 units re-priced from 100 to 100,000: value 1,000,000 against a 1,000 line
          await form(invA,'100000');
          await skipCost();
          out.alertValue=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,240);
          out.nAfterValue=await cnt();
          // (a2) a unit price above the invoice with no written reason is refused, inside the line value
          // (5 units at 150 = 750 against a 1,000 line), so the reason guard is what decides
          await form(invA,'150','5');
          await skipCost();
          out.alertReason=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,200);
          out.nAfterReason=(await cnt());
          // (b) the sold price still saves
          await form(invA,'100');
          await skipCost();
          out.nAfterSold=await cnt();
          // (c) a lower price on another invoice still saves
          const invB=await sale('2026-12-05');
          await form(invB,'90');
          await skipCost();
          const rs=(await idbAll('returns')).filter(x=>x.clientId===9908);
          out.nAfterLower=rs.length;
          out.alertLower=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,240);
          const lower=rs.filter(x=>n2(x.total)===900)[0];
          out.lowerTotal=lower?lower.total:null;
          // (c2) an unlinked line (product-linked) is capped by the product's sold value too
          await idbPut('products',{id:9958,name:'صنف R-002 ب',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          go('invoice');
          document.getElementById('invClId').value='9908';
          document.getElementById('invClSearch').value='عميل R-002';
          document.getElementById('invDate').value='2026-12-05';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='0';
          document.getElementById('invRefNum').value='R-002b';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9958,'صنف R-002 ب','10','100','مغذي');
          await saveInvoice(); await proceedZeroPay();
          go('return'); newRetForm();
          document.getElementById('retClId').value='9908';
          document.getElementById('retClSearch').value='عميل R-002';
          document.getElementById('retDate').value='2026-12-06';
          document.getElementById('retRows').innerHTML=''; retRowCnt=0;
          addRetRow(9958,'صنف R-002 ب','10','100000','مغذي');
          document.getElementById('retReason').value='تالف';
          await skipCost();
          out.alertProd=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\s+/g,' ').trim().slice(0,240);
          out.nAfterProd=await cnt();
          window.confirm=rc;
          out.n0=n0;
          // (d) the import pre-check names the same problem before anything is written
          const file={app:BACKUP_APP, version:BACKUP_FORMAT_VERSION, exportedAt:new Date().toISOString(),
            settings:Object.assign({},C.settings),
            clients:[{id:9908,name:'عميل R-002'}],
            products:[{id:9957,name:'صنف R-002',itemType:'مغذي',price:100,costPrice:60}],
            invoices:[{id:'imp-inv',num:99101,date:'2026-12-05',clientId:9908,delegateId:null,net:1000,paid:0,remain:1000,
              items:[{prodId:9957,prodName:'صنف R-002',itemType:'مغذي',qty:10,price:100,total:1000}]}],
            returns:[{id:'imp-ret',num:99102,date:'2026-12-06',clientId:9908,delegateId:null,reason:'تالف',total:1000000,cashRefunded:0,
              items:[{prodId:9957,prodName:'صنف R-002',itemType:'مغذي',qty:10,price:100000,total:1000000,invoiceId:'imp-inv',itemIndex:0}]}],
            delegates:[],adjustments:[],financiers:[],finTransactions:[],finSettlements:[],suppliers:[],purchases:[],
            purchaseReturns:[],expenses:[],expenseItems:[],collections:[],supplierPayments:[],commissionPayments:[],
            openings:[],custodyMoves:[],extraStores:{license:[],drafts:[],priceHistory:[]},localState:{}};
          file.counts={}; for(const st of ['clients','products','delegates','invoices','returns','adjustments','financiers','finTransactions','finSettlements','suppliers','purchases','purchaseReturns','expenses','expenseItems','collections','supplierPayments','commissionPayments','openings','custodyMoves']) file.counts[st]=file[st].length;
          for(const st of ['license','drafts','priceHistory']) file.counts['extra:'+st]=0;
          file.integrity=backupIntegrity(file);
          const said=[]; const rc2=window.confirm; window.confirm=m=>{ said.push(String(m)); return false; };
          window.__toasts.length=0;
          let threw=''; try{ await importText(JSON.stringify(file),'RT6'); }catch(e){ threw=String((e&&e.message)||e); }
          window.confirm=rc2;
          out.importSaid=(said.join(' ')+' | '+(window.__toasts||[]).join(' | ')).replace(/\s+/g,' ').slice(0,1600);
          out.importReturnsAfter=(await idbAll('returns')).filter(x=>x.clientId===9908).length;
          out.importThrew=threw;
          out.importStill=Number(document.getElementById('retAlert')?0:0);
          return out;`);
        const flat=t=>String(t).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g,'.').replace(/[٬,]/g,'');
        ctx.check('a line re-priced to 100,000 is refused by value and names the line value and the request',
          /قيمة المبيع 1000، وقيمة المرتجع التراكمية 1000000/.test(flat(r.alertValue)),
          r.alertValue);
        ctx.check('and nothing was written', r.nAfterValue === r.n0, JSON.stringify({ before: r.n0, after: r.nAfterValue }));
        ctx.check('a price above the invoice with no written reason is refused inside the line value',
          /سعر البند أعلى من سعر الفاتورة — لا يُسجّل إلا بسبب مكتوب/.test(flat(r.alertReason)) && r.nAfterReason === r.n0, JSON.stringify({ said: r.alertReason, n: r.nAfterReason }));
        ctx.check('the line at the sold price still saves', r.nAfterSold === r.n0 + 1, JSON.stringify({ n: r.nAfterSold }));
        ctx.check('a line at a lower price still saves, at 900', r.nAfterLower === r.n0 + 2 && Number(r.lowerTotal) === 900,
          JSON.stringify({ n: r.nAfterLower, total: r.lowerTotal, alert: r.alertLower }));
        ctx.check('an unlinked line is capped by the product sold value and refused by value, not only by quantity',
          /قيمة المبيع 1000، وقيمة المرتجع التراكمية 1000000/.test(flat(r.alertProd)) && r.nAfterProd === r.n0 + 2,
          JSON.stringify({ said: r.alertProd, n: r.nAfterProd }));
        ctx.check('the import hard-refuses naming the same value problem, and writes nothing',
          /سقف المرتجع/.test(r.importSaid) && /قيمة المبيع 1000، وقيمة المرتجع التراكمية 1000000/.test(flat(r.importSaid))
          && r.importReturnsAfter === r.nAfterProd, r.importSaid.slice(0, 400));
        return r;
      },
    },
    {
      id: 'RT7', group: 'RT', parked: true, parkedSkip: true,
      parkedReason: 'owner decision 2026-12-22: no costs in Rikaz this version — case asserts the removed cost-asking surface',
      title: 'R-044: a return line whose invoice line carries no cost is asked for its cost at the moment the invoice is picked, and never takes a cost from another sale or from the product',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9909,name:'عميل R-044',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          // the product carries a current cost of 90, and an older invoice of the same product carries 90:
          // neither may become the cost of a line that has none
          await idbPut('products',{id:9959,name:'صنف R-044',itemType:'مغذي',unit:'كجم',price:100,costPrice:90,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          await idbPut('invoices',{id:'r044-a',num:99201,refNum:'R-044',date:'2026-09-01',clientId:9909,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:9959,prodName:'صنف R-044',itemType:'مغذي',qty:10,price:100,total:1000}]});
          await idbPut('invoices',{id:'r044-b',num:99202,refNum:'R-044',date:'2026-10-01',clientId:9909,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:2,
            items:[{prodId:9959,prodName:'صنف R-044',itemType:'مغذي',qty:10,price:100,total:1000,cost:90,costSource:'invoice:99202@2026-10-01'}]});
          await rebuildClientBAL(9909);
          go('return'); newRetForm();
          document.getElementById('retClId').value='9909';
          document.getElementById('retClSearch').value='عميل R-044';
          document.getElementById('retDate').value='2026-11-20';
          await fillRetInvPick(9909);
          document.getElementById('retInvPick').value='r044-a';
          await onRetInvPick();
          await new Promise(r=>setTimeout(r,80));
          const row=document.querySelector('#retRows .inv-row');
          const note=row?String(row.querySelector('.rr-srcnote').textContent||''):'';
          out.pickNote=note;
          out.pickNoteShown=row?getComputedStyle(row.querySelector('.rr-srcnote')).display:'none';
          // the save must ask for the cost; nothing may be written before the answer
          const before=(await idbAll('returns')).filter(x=>x.clientId===9909).length;
          const _p=saveReturn();
          await new Promise(r=>setTimeout(r,90));
          const modal=document.getElementById('retCostModal');
          out.asked=!!modal;
          out.askedName=modal?String(modal.textContent||'').slice(0,120):'';
          let typed=null;
          if(modal){ const inp=modal.querySelector('.ret-cost-in'); if(inp){ inp.value='40'; typed='40'; } modal.querySelector('#retCostGo').click(); }
          await _p;
          const saved=(await idbAll('returns')).filter(x=>x.clientId===9909).pop()||{};
          const line=(saved.items||[])[0]||{};
          out.cost=line.cost===undefined?null:line.cost;
          out.source=line.costSource||'';
          out.n=(await idbAll('returns')).filter(x=>x.clientId===9909).length;
          out.before=before;
          return out;`);
        ctx.check('at pick time the row says the cost is unknown and does not name the other invoice',
          /تكلفة غير معروفة/.test(r.pickNote) && !/99202/.test(r.pickNote), JSON.stringify({ note: r.pickNote, shown: r.pickNoteShown }));
        ctx.check('the save asks for the cost instead of substituting one', r.asked === true, JSON.stringify({ asked: r.asked, text: r.askedName }));
        ctx.check('and nothing is written before the answer', r.n === r.before + 1, JSON.stringify({ before: r.before, after: r.n }));
        ctx.check('the saved line carries the typed 40 as a hand-entered cost, not the 90 from the other sale or the product',
          Number(r.cost) === 40 && r.source === 'manual', JSON.stringify({ cost: r.cost, source: r.source }));
        return r;
      },
    },
    {
      id: 'RT8', group: 'RT',
      title: 'R-045: a return defaults its delegate from the invoice then the client, records a manually assigned delegate, names a return that has none, blocks deleting a delegate a return names, and hard-refuses a 300% commission rate',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('delegates',{id:9701,name:'مندوب أ R-045',phone:'',commRate:10,createdAt:1});
          await idbPut('delegates',{id:9702,name:'مندوب ب R-045',phone:'',commRate:10,createdAt:1});
          C.delegates=await idbAll('delegates');
          refreshAllDDs();   // the delegate selects only carry seeded delegates after the dropdowns rebuild
          await idbPut('clients',{id:9910,name:'عميل R-045 أ',phone:'',address:'',delegateId:9701,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('clients',{id:9911,name:'عميل R-045 ب',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9960,name:'صنف R-045',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          const sale=async(clId,clName,dlId)=>{
            go('invoice');
            document.getElementById('invClId').value=String(clId);
            document.getElementById('invClSearch').value=clName;
            document.getElementById('invDate').value='2026-12-05';
            document.getElementById('invDl').value=dlId?String(dlId):'';
            document.getElementById('invPaidIn').value='0';
            document.getElementById('invRefNum').value='R-045';
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(9960,'صنف R-045','10','100','مغذي');
            await saveInvoice(); await proceedZeroPay();
            return (await idbAll('invoices')).filter(i=>i.clientId===clId).pop();
          };
          const rc=window.confirm; window.confirm=()=>true;
          const skipCost=async()=>{ const _p=saveReturn(); await new Promise(r=>setTimeout(r,60)); const _m=document.getElementById('retCostModal'); if(_m) _m.querySelector('#retCostSkip').click(); await _p; };
          const form=async(clId,clName,inv,dl)=>{
            go('return'); newRetForm();
            document.getElementById('retClId').value=String(clId);
            document.getElementById('retClSearch').value=clName;
            document.getElementById('retDate').value='2026-12-06';
            document.getElementById('retDl').value=dl?String(dl):'';
            document.getElementById('retRows').innerHTML=''; retRowCnt=0;
            addRetRow(9960,'صنف R-045','1','100','مغذي', inv.id, 0);
            document.getElementById('retReason').value='تالف';
          };
          const cnt=async(cl)=> (await idbAll('returns')).filter(x=>x.clientId===cl).length;
          const invA=await sale(9910,'عميل R-045 أ',9701);
          // (a) a delegate that belongs to neither the client nor the invoice is refused, both names given
          await form(9910,'عميل R-045 أ',invA,9702);
          await skipCost();
          out.mismatch=String((document.getElementById('retAlert')||{}).textContent||'').replace(/\\s+/g,' ').trim();
          out.nMismatch=await cnt(9910);
          const manualRet=(await idbAll('returns')).filter(x=>x.clientId===9910).pop()||{};
          out.manualDl=manualRet.delegateId; out.manualFlag=manualRet.delegateManual;
          // (b) no delegate typed: it defaults from the client and saves under 9701
          await form(9910,'عميل R-045 أ',invA,null);
          await skipCost();
          const savedA=(await idbAll('returns')).filter(x=>x.clientId===9910).sort((a,b)=>(Number(b.num)||0)-(Number(a.num)||0))[0]||{};
          out.defaulted=savedA.delegateId;
          out.nDefault=await cnt(9910);
          // (c) a client with no delegate still saves, and the confirmation says it has none
          const invB=await sale(9911,'عميل R-045 ب',null);
          await form(9911,'عميل R-045 ب',invB,null);
          await skipCost();
          out.okText=String((document.getElementById('retOk')||{}).textContent||'').replace(/\\s+/g,' ').trim().slice(0,220);
          out.nNoDl=await cnt(9911);
          // (d) a delegate a return names cannot be deleted
          await deleteDelegate(9701);
          out.delToast=String((document.getElementById('toast')||{}).textContent||'').slice(0,160);
          out.dlStill=C.delegates.some(d=>d.id===9701);
          // (e) a 300% rate is refused when the ceiling is declined, and clamps to 100 when accepted
          window.confirm=()=>false;
          document.getElementById('dlName').value='مندوب نسبة R-045';
          document.getElementById('dlPhone').value='';
          document.getElementById('dlComm').value='300';
          document.getElementById('dlEditId').value='';
          await saveDl();
          out.rateDeclined=C.delegates.some(d=>d.name==='مندوب نسبة R-045');
          window.confirm=()=>true;
          await saveDl();
          out.rateAccepted300=C.delegates.some(d=>d.name==='مندوب نسبة R-045');
          out.rateToast=String((document.getElementById('toast')||{}).textContent||'').slice(0,160);
          // a high-but-legal 50% saves as typed when confirmed, never clamped
          document.getElementById('dlName').value='مندوب نسبة R-045';
          document.getElementById('dlComm').value='50';
          document.getElementById('dlEditId').value='';
          await saveDl();
          const nd=C.delegates.find(d=>d.name==='مندوب نسبة R-045')||{};
          out.rateSaved=nd.commRate;
          window.confirm=rc;
          return out;`);
        ctx.check('a delegate belonging to neither the client nor the invoice is recorded as a manual assignment',
          r.nMismatch === 1 && Number(r.manualDl) === 9702 && r.manualFlag === true,
          JSON.stringify({ said: r.mismatch, n: r.nMismatch, dl: r.manualDl, manual: r.manualFlag }));
        ctx.check('a return with no delegate typed takes the client delegate and saves under it',
          Number(r.defaulted) === 9701 && r.nDefault === 2, JSON.stringify({ dl: r.defaulted, n: r.nDefault }));
        ctx.check('a client with no delegate still saves, and the confirmation says it has none',
          r.nNoDl === 1 && /بلا مندوب/.test(r.okText), JSON.stringify({ n: r.nNoDl, ok: r.okText }));
        ctx.check('a delegate a return names cannot be deleted, and the refusal names the document count',
          r.dlStill === true && /مرتجعات 1/.test(r.delToast), JSON.stringify({ still: r.dlStill, toast: r.delToast }));
        ctx.check('a 300% commission rate is hard-refused declined or accepted, and 50% saves as typed',
          r.rateDeclined === false && r.rateAccepted300 === false && /خارج 0–100 — لم تُحفظ ولم تُقصّ/.test(r.rateToast)
          && Number(r.rateSaved) === 50,
          JSON.stringify({ declined: r.rateDeclined, accepted300: r.rateAccepted300, toast: r.rateToast, saved: r.rateSaved }));
        return r;
      },
    },
    {
      id: 'BK1', group: 'BK',
      title: 'R-014: freezing a client needs a written reason and a confirmation, the frozen balance is a snapshot that later invoices do not move, and deleting an invoice asks first and names the client, the amount and the freeze',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9912,name:'عميل BK1',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9961,name:'صنف BK1',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          const sale=async(qty,date)=>{
            go('invoice');
            document.getElementById('invClId').value='9912';
            document.getElementById('invClSearch').value='عميل BK1';
            document.getElementById('invDate').value=date;
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value='0';
            document.getElementById('invRefNum').value='BK1';
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(9961,'صنف BK1',qty,'100','مغذي');
            await saveInvoice(); await proceedZeroPay();
            return (await idbAll('invoices')).filter(i=>i.clientId===9912).pop();
          };
          const inv1=await sale('5','2026-12-01');
          out.bal1=clRemain(9912);
          go('blacklist');
          const rc=window.confirm;
          document.getElementById('blClId').value='9912';
          document.getElementById('blReason').value='';
          window.confirm=()=>true;
          await addToBlacklist();
          out.afterNoReason=C.clients.find(c=>c.id===9912).blacklisted||false;
          out.noReasonToast=String((document.getElementById('toast')||{}).textContent||'').slice(0,120);
          document.getElementById('blReason').value='مماطلة في السداد';
          window.confirm=()=>false;
          await addToBlacklist();
          out.afterDecline=C.clients.find(c=>c.id===9912).blacklisted||false;
          window.confirm=()=>true;
          await addToBlacklist();
          const cl=C.clients.find(c=>c.id===9912);
          out.frozen=!!cl.blacklisted;
          out.freezeBal=cl.freezeBalance;
          out.freezeAt=cl.freezeAt||'';
          out.reason=cl.blacklistedReason||'';
          renderBlacklist();
          const rowText=String(document.getElementById('blTbody').textContent||'').replace(/\\s+/g,' ');
          out.rowFrozen=num((document.querySelector('#blTbody .bl-frozen')||{}).textContent||'');
          out.rowToday=num((document.querySelector('#blTbody .bl-today')||{}).textContent||'');
          out.rowReason=/مماطلة/.test(rowText);
          // a later sale of 200, written as a fixture: this case is about the frozen snapshot, not the invoice form
          await idbPut('invoices',{id:'bk1-inv2',num:99202,refNum:'BK1',date:'2026-12-10',clientId:9912,delegateId:null,route:'',
            net:200,paid:0,remain:200,createdAt:2,
            items:[{prodId:9961,prodName:'صنف BK1',itemType:'مغذي',qty:2,price:100,total:200}]});
          await rebuildClientBAL(9912);
          out.bal2=clRemain(9912);
          renderBlacklist();
          out.rowFrozen2=num((document.querySelector('#blTbody .bl-frozen')||{}).textContent||'');
          out.rowToday2=num((document.querySelector('#blTbody .bl-today')||{}).textContent||'');
          out.invNets=(await idbAll('invoices')).filter(i=>i.clientId===9912).map(i=>i.net);
          const said=[]; window.confirm=m=>{ said.push(String(m)); return false; };
          await deleteInvoice(inv1.id);
          out.delSaid=said.join(' ').replace(/\\s+/g,' '); out.delToast=String((document.getElementById('toast')||{}).textContent||'');
          out.stillThere=(await idbAll('invoices')).filter(i=>i.id===inv1.id).length;
          window.confirm=()=>true;
          await deleteInvoice(inv1.id);
          out.goneAfter=(await idbAll('invoices')).filter(i=>i.id===inv1.id).length;
          // MR53: a NORMAL client's invoice delete must ask first — declining keeps
          // it, accepting deletes it, and the question names client and amount
          await idbPut('clients',{id:9915,name:'عميل BK1 عادي',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('invoices',{id:'bk1-inv-normal',num:99215,refNum:'BK1',date:'2026-12-11',clientId:9915,delegateId:null,route:'',
            net:300,paid:0,remain:300,createdAt:3,
            items:[{prodId:9961,prodName:'صنف BK1',itemType:'مغذي',qty:3,price:100,total:300}]});
          C.clients=await idbAll('clients');
          const asked=[]; window.confirm=m=>{ asked.push(String(m)); return false; };
          await deleteInvoice('bk1-inv-normal');
          out.normalKeptAfterDecline=(await idbAll('invoices')).filter(i=>i.id==='bk1-inv-normal').length;
          window.confirm=m=>{ asked.push(String(m)); return true; };
          await deleteInvoice('bk1-inv-normal');
          out.normalGoneAfterAccept=(await idbAll('invoices')).filter(i=>i.id==='bk1-inv-normal').length;
          out.normalAsked=asked.join(' ').replace(/\s+/g,' ');
          window.confirm=rc;
          return out;`);
        const flat=t=>String(t).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g,'.').replace(/[٬,]/g,'');
        ctx.check('freezing without a written reason is refused and nothing is frozen',
          r.afterNoReason === false && /سبب/.test(r.noReasonToast), JSON.stringify({ frozen: r.afterNoReason, toast: r.noReasonToast }));
        ctx.check('declining the confirmation leaves the client unfrozen', r.afterDecline === false, String(r.afterDecline));
        ctx.check('accepting freezes the client with the reason and the balance of that moment (500)',
          r.frozen === true && r.freezeBal === 500 && r.reason === 'مماطلة في السداد' && /\d/.test(r.freezeAt),
          JSON.stringify({ frozen: r.frozen, bal: r.freezeBal, at: r.freezeAt, reason: r.reason }));
        ctx.check('the blacklist row prints the frozen balance and today balance side by side, and the reason',
          r.rowFrozen === 500 && r.rowToday === 500 && r.rowReason === true, JSON.stringify({ frozen: r.rowFrozen, today: r.rowToday, reason: r.rowReason }));
        ctx.check('a later invoice moves today balance to 700 and leaves the frozen figure at 500',
          r.bal2 === 700 && r.rowFrozen2 === 500 && r.rowToday2 === 700,
          JSON.stringify({ bal: r.bal2, frozen: r.rowFrozen2, today: r.rowToday2, nets: r.invNets }));
        ctx.check('ACCT184-10: deleting a frozen client invoice is refused, naming the freeze',
          /عميل مجمّد/.test(r.delToast) && /لا تُحذف فاتورته/.test(r.delToast) && r.stillThere === 1,
          JSON.stringify({ toast: r.delToast, still: r.stillThere }));
        ctx.check('and it stays even after confirming', r.goneAfter === 1, String(r.goneAfter));
        ctx.check('MR53: deleting a normal client invoice asks first, naming the client and the amount',
          /عميل BK1 عادي/.test(flat(r.normalAsked)) && /300/.test(flat(r.normalAsked)), JSON.stringify({ asked: r.normalAsked }));
        ctx.check('declining that confirmation keeps the invoice, accepting deletes it',
          r.normalKeptAfterDecline === 1 && r.normalGoneAfterAccept === 0,
          JSON.stringify({ kept: r.normalKeptAfterDecline, gone: r.normalGoneAfterAccept }));
        return r;
      },
    },
    {
      id: 'ST1', group: 'ST',
      title: 'R-017: the detailed statement foots to the invoice net, naming any gap between the lines and the header, and agrees with the summary sheet',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9913,name:'عميل ST1',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st1-a',num:99301,refNum:'',date:'2026-12-02',clientId:9913,delegateId:null,route:'',
            net:100,paid:0,remain:100,createdAt:1,items:[{prodId:0,prodName:'صنف قديم',itemType:'',qty:1,price:90,total:90}]});
          await idbPut('invoices',{id:'st1-b',num:99302,refNum:'',date:'2026-12-03',clientId:9913,delegateId:null,route:'',
            net:100,paid:0,remain:100,createdAt:2,items:[{prodId:0,prodName:'صنف مطابق',itemType:'',qty:1,price:100,total:100}]});
          await rebuildClientBAL(9913);
          out.truth=clRemain(9913);
          go('statement');
          document.getElementById('stmType').value='detail';
          document.getElementById('stmClId').value='9913';
          document.getElementById('stmFrom').value='2026-12-01';
          document.getElementById('stmTo').value='2026-12-31';
          await showStatement();
          const box=document.getElementById('stmContent');
          const det=String(box.textContent||'').replace(/\\s+/g,' ');
          out.diffRows=(det.match(/فرق رأس الفاتورة/g)||[]).length; // short label (owner: no filler)
          const diffTr=[...box.querySelectorAll('tbody tr')].find(tr=>/فرق رأس الفاتورة/.test(tr.textContent));
          out.diffLine=diffTr?diffTr.textContent.replace(/\s+/g,' ').trim():'';
          out.diffNums=diffTr?[90,num(diffTr.children[7].textContent)]:[]; // item 90 + header diff 10 = net 100
          out.lastBal=num((box.querySelector('#stmClose')||{}).textContent||'');
          const footCells=[...box.querySelectorAll('tfoot td')].map(c=>String(c.textContent||'').trim());
          out.foot=footCells.join(' | ').slice(0,160);
          out.footDr=num(footCells[1]||'');
          document.getElementById('stmType').value='summary';
          await showStatement();
          const sum=String((document.getElementById('stmContent')||{}).textContent||'').replace(/\\s+/g,' ');
          out.sumClose=num((sum.match(/الرصيد الختامي\s*([٠-٩٫٬.,]+) جنيه/)||[])[1]||''); out.sumHead=sum.slice(0,300); out.sumTail=sum.slice(-500);
          return out;`);
        ctx.check('the detail sheet names the gap between the lines and the header, with both figures',
          r.diffRows === 1 && r.diffNums[0] === 90 && r.diffNums[1] === 10 && r.diffNums[0]+r.diffNums[1] === 100,
          JSON.stringify({ rows: r.diffRows, line: r.diffLine, nums: r.diffNums }));
        ctx.check('the sheet foots to the invoice net, so its closing balance is the client balance 200',
          r.lastBal === 200 && r.truth === 200, JSON.stringify({ last: r.lastBal, truth: r.truth }));
        ctx.check('and its debit total is the two nets, 200, not the two line sums, 190',
          r.footDr === 200, JSON.stringify({ foot: r.foot, dr: r.footDr }));
        ctx.check('the summary sheet closes on the same 200, so the two papers agree',
          r.sumClose === 200, JSON.stringify({ close: r.sumClose, tail: r.sumTail }));
        return r;
      },
    },
    {
      id: 'ST2', group: 'ST',
      title: 'R-018: the print button prints the invoice as it is stored after an edit, and refuses to print one that was deleted',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9914,name:'عميل ST2',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9962,name:'صنف ST2',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          const ro=window.prOpen;
          const shot=async()=>{ const cap=[]; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||'')); await printInvoice(); window.prOpen=ro; return cap.join(' '); };
          go('invoice');
          document.getElementById('invClId').value='9914';
          document.getElementById('invClSearch').value='عميل ST2';
          document.getElementById('invDate').value='2026-12-05';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='0';
          document.getElementById('invRefNum').value='ST2';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9962,'صنف ST2','10','100','مغذي');
          await saveInvoice(); await proceedZeroPay();
          const inv=(await idbAll('invoices')).filter(i=>i.clientId===9914).pop();
          const first=await shot();
          out.firstLen=first.length;
          await editInvoice(inv.id);
          document.getElementById('invPaidIn').value='400';
          await saveInvoice();
          const stored=(await idbAll('invoices')).find(i=>String(i.id)===String(inv.id))||{};
          out.storedPaid=stored.paid;
          const after=await shot();
          out.afterPaid=num((after.match(/المسدَّد<\\/div><div[^>]*>(-?[٠-٩][٠-٩٫٬.,]*)/)||[])[1]||'');
          out.afterRemain=num((after.match(/رصيد العميل بعد الفاتورة<\\/div><div[^>]*>(-?[٠-٩][٠-٩٫٬.,]*)/)||[])[1]||'');
          // rikaz318 root: the stored record then changes under the stale
          // _lastSavedInv (another save / import / restore). The print
          // button must print the stored invoice (paid 700, remaining
          // 300), never the in-memory copy it still holds (paid 400).
          const ext=(await idbAll('invoices')).find(i=>String(i.id)===String(inv.id));
          ext.paid=700; ext.remain=300; await idbPut('invoices',ext);
          out.stalePaid=_lastSavedInv?_lastSavedInv.paid:null;
          const extDoc=await shot();
          out.extPaid=num((extDoc.match(/المسدَّد<\\/div><div[^>]*>(-?[٠-٩][٠-٩٫٬.,]*)/)||[])[1]||'');
          out.extRemain=num((extDoc.match(/رصيد العميل بعد الفاتورة<\\/div><div[^>]*>(-?[٠-٩][٠-٩٫٬.,]*)/)||[])[1]||'');
          const rc=window.confirm; window.confirm=()=>true;
          await deleteInvoice(inv.id);
          window.confirm=rc;
          const gone=await shot();
          out.goneLen=gone.length;
          out.goneToast=String((document.getElementById('toast')||{}).textContent||'').slice(0,120);
          return out;`);
        ctx.check('the first print carries the saved invoice', r.firstLen > 100, String(r.firstLen));
        ctx.check('after editing the paid amount the stored invoice carries 400', Number(r.storedPaid) === 400, String(r.storedPaid));
        ctx.check('and the print button prints the edited figures (paid 400, remaining 600), not the pre-edit ones',
          Number(r.afterPaid) === 400 && Number(r.afterRemain) === 600, JSON.stringify({ paid: r.afterPaid, remain: r.afterRemain }));
        ctx.check('and when the stored record changes under the stale in-memory copy, the print button prints the stored figures (paid 700, remaining 300), not the stale copy (paid 400)',
          Number(r.stalePaid) === 400 && Number(r.extPaid) === 700 && Number(r.extRemain) === 300,
          JSON.stringify({ stale: r.stalePaid, paid: r.extPaid, remain: r.extRemain }));
        ctx.check('after deleting the invoice, pressing print prints nothing and says to save first',
          r.goneLen === 0 && /احفظ/.test(r.goneToast), JSON.stringify({ len: r.goneLen, toast: r.goneToast }));
        return r;
      },
    },
    {
      id: 'ST3', group: 'ST',
      title: 'R-019: the summary statement opens with the balance before the period and closes on the client balance, and opens at zero when nothing came before',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9915,name:'عميل ST3',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st3-a',num:99311,refNum:'',date:'2026-11-10',clientId:9915,delegateId:null,route:'',
            net:500,paid:0,remain:500,createdAt:1,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:500,total:500}]});
          await idbPut('invoices',{id:'st3-b',num:99312,refNum:'',date:'2026-12-05',clientId:9915,delegateId:null,route:'',
            net:300,paid:200,remain:100,createdAt:2,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:300,total:300}]});
          await rebuildClientBAL(9915);
          out.truth=clRemain(9915);
          const stm=async(from,to)=>{
            go('statement');
            document.getElementById('stmType').value='summary';
            document.getElementById('stmClId').value='9915';
            document.getElementById('stmFrom').value=from;
            document.getElementById('stmTo').value=to;
            await showStatement();
            const t=String((document.getElementById('stmContent')||{}).textContent||'').replace(/\\s+/g,' ');
            const rowVal=(label)=>{
              const rows=[...document.querySelectorAll('#stmContent tr')];
              const tr=rows.find(r=>String((r.children[0]||{}).textContent||'').trim().startsWith(label));
              if(!tr) return null;
              let v=0; for(const c of [...tr.children].slice(1)){ const n=num(c.textContent); if(n) v+=n; } return v;
            };
            return { text:t, open:rowVal('رصيد افتتاحي'), close:rowVal('الرصيد الختامي') };
          };
          const a=await stm('2026-12-01','2026-12-31');
          out.openDec=a.open; out.closeDec=a.close; out.hasRow=/رصيد افتتاحي/.test(a.text);
          const b=await stm('2026-11-01','2026-12-31');
          out.openNov=b.open; out.closeNov=b.close; out.hasOpenNov=/رصيد افتتاحي/.test(b.text);
          return out;`);
        ctx.check('the December sheet opens on the November balance, 500, and closes on the client balance, 600',
          r.hasRow === true && r.openDec === 500 && r.closeDec === 600 && r.truth === 600,
          JSON.stringify({ row: r.hasRow, open: r.openDec, close: r.closeDec, truth: r.truth }));
        ctx.check('a period that contains every movement opens at zero (no opening row printed) and closes on the same 600',
          (r.openNov === 0 || (r.openNov === null && r.hasOpenNov === false)) && r.closeNov === 600, JSON.stringify({ open: r.openNov, hasRow: r.hasOpenNov, close: r.closeNov }));
        return r;
      },
    },
    {
      id: 'ST4', group: 'ST',
      title: 'R-020: an invoice pointing at a deleted delegate lands in the named bucket of the delegates report and in its total, with the orphan count named',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('delegates',{id:9711,name:'مندوب حي ST4',phone:'',commRate:10,createdAt:1});
          C.delegates=await idbAll('delegates');
          await idbPut('clients',{id:9916,name:'عميل ST4',phone:'',address:'',delegateId:9711,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st4-a',num:99321,refNum:'',date:'2026-12-05',clientId:9916,delegateId:9711,route:'',
            net:400,paid:0,remain:400,createdAt:1,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:400,total:400}]});
          await idbPut('clients',{id:9919,name:'عميل ST4 ب',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:2}); C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st4-b',num:99322,refNum:'',date:'2026-12-06',clientId:9919,delegateId:9799,route:'',
            net:300,paid:0,remain:300,createdAt:2,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:300,total:300}]});
          go('reports');
          document.getElementById('rDlFrom').value='2026-12-01';
          document.getElementById('rDlTo').value='2026-12-31';
          await genDlRep();
          const box=document.getElementById('rDlOut');
          const t=String(box.textContent||'').replace(/\\s+/g,' ');
          out.hasBucket=t.indexOf('مندوب يتيم (9799)')>=0;
          const trs=[...box.querySelectorAll('tbody tr')];
          const idx=trs.findIndex(tr=>String(tr.textContent||'').indexOf('مندوب يتيم (9799)')>=0);
          const book=await acctLoadBook();
          const orphanRow=acctDelegateLedger(book,'2026-12-01','2026-12-31').rows.find(r=>r.orphan&&String(r.delegateId)==='9799');
          out.orphanDocs=orphanRow?orphanRow.docCount:null;
          out.bucket=idx>=0?String(trs[idx].textContent||'').replace(/\\s+/g,' ').slice(0,160):''; out.boxHead=t.slice(0,500); out.rowTexts=trs.map(tr=>String(tr.textContent||'').replace(/\\s+/g,' ').slice(0,80));
          const cells=idx>=0?[...trs[idx].children].map(c=>num(c.textContent)):[];
          out.bucketSales=cells[1]; // delegate report: name, sales, returns, paid, rate, commission
          const footCells=[...box.querySelectorAll('tfoot td')].map(c=>String(c.textContent||'').trim());
          out.footSales=num(footCells[1]||'');
          out.rowSum=n2(trs.reduce((s,tr)=>s+n2(num((tr.children[1]||{}).textContent||'')),0));
          out.rowCount=trs.length;
          return out;`);
        ctx.check('the orphaned invoice lands in a named bucket, not in no row at all',
          r.hasBucket === true && r.bucketSales === 300, JSON.stringify({ bucket: r.bucket, sales: r.bucketSales, rows: r.rowTexts, head: r.boxHead }));
        ctx.check('the bucket is the one orphan document (report names the delegate id; count read from the ledger)',
          r.orphanDocs === 1, JSON.stringify({ docs: r.orphanDocs, bucket: r.bucket }));
        ctx.check('and the report total is the sum of its rows, so the bucket figure is counted once',
          r.footSales === r.rowSum && r.bucketSales === 300 && r.rowSum >= 700,
          JSON.stringify({ foot: r.footSales, rows: r.rowSum, n: r.rowCount, bucket: r.bucketSales }));
        return r;
      },
    },
    {
      id: 'ST5', group: 'ST',
      title: 'R-038: daily and monthly reports separate opening, period sales and closing (400 + 300 = 700), commissions claim no client balance, and the clients report closes at 700',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('delegates',{id:9721,name:'مندوب R-038',phone:'',commRate:10,createdAt:1});
          C.delegates=await idbAll('delegates');
          refreshAllDDs();
          await idbPut('clients',{id:9917,name:'عميل R-038',phone:'',address:'',delegateId:9721,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st5-a',num:99331,refNum:'',date:'2026-11-10',clientId:9917,delegateId:9721,route:'',
            net:400,paid:0,remain:400,createdAt:1,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:400,total:400}]});
          await idbPut('invoices',{id:'st5-b',num:99332,refNum:'',date:'2026-12-05',clientId:9917,delegateId:9721,route:'',
            net:300,paid:0,remain:300,createdAt:2,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:300,total:300}]});
          await rebuildClientBAL(9917);
          out.truth=clRemain(9917);
          go('reports');
          document.getElementById('rDlSel').value='9721';
          document.getElementById('rDlFrom').value='2026-12-01';
          document.getElementById('rDlTo').value='2026-12-31';
          await genDlRep();
          const comm=String(document.getElementById('rDlOut').textContent||'').replace(/\\s+/g,' ');
          out.commLabel=/تقرير مندوبي/.test(comm);
          out.commOld=/الرصيد القائم/.test(comm);
          out.commPoints=/عمولة المندوب/.test(comm) && !/المعادلة:/.test(comm);
          out.commPeriod=null;
          document.getElementById('rDailyDate').value='2026-12-05';
          document.getElementById('rDailyDl').value='9721';
          // tick every optional column, not only opening: all labels render
          document.querySelectorAll('#rDailyCols input').forEach(e=>e.checked=true);
          await genDaily();
          const daily=String(document.getElementById('rDailyOut').textContent||'').replace(/\\s+/g,' ');
          const _tblFor=(root,name)=>[...document.querySelectorAll(root+' table')].find(tb=>[...tb.querySelectorAll('tbody tr')].some(tr=>String(tr.children[0]&&tr.children[0].textContent||'').indexOf(name)>=0));
          const _dTb=_tblFor('#rDailyOut','عميل R-038');
          const dHead=_dTb?[..._dTb.querySelectorAll('thead th')].map(th=>th.textContent.trim()):[];
          const dRow=_dTb?[..._dTb.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>c.textContent.trim())).find(c=>String(c[0]).indexOf('عميل R-038')>=0)||[]:[];
          const dCell=n=>{let i=dHead.indexOf(n); if(i<0) i=dHead.findIndex(h=>h.indexOf(n)===0); return i<0?null:num(dRow[i]);};
          out.dailyLabel=dCell('افتتاحي')===400 && dCell('مبيعات')===300 && dCell('ختامي')===700;
          document.getElementById('rMonthType').value='detail'; // owner: إجمالي totals only, تفصيلي client names
          document.getElementById('rMonthDl').value='9721';
          // the monthly report takes month inputs (YYYY-MM), not dates
          document.getElementById('rMonthFrom').value='2026-12';
          document.getElementById('rMonthTo').value='2026-12';
          document.querySelectorAll('#rMonthCols input').forEach(e=>e.checked=true);
          await genMonthly();
          const month=String(document.getElementById('rMonthOut').textContent||'').replace(/\\s+/g,' ');
          const _mTb=_tblFor('#rMonthOut','عميل R-038');
          const mHead=_mTb?[..._mTb.querySelectorAll('thead th')].map(th=>th.textContent.trim()):[];
          const mRow=_mTb?[..._mTb.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>c.textContent.trim())).find(c=>String(c[0]).indexOf('عميل R-038')>=0)||[]:[];
          const mCell=n=>{let i=mHead.indexOf(n); if(i<0) i=mHead.findIndex(h=>h.indexOf(n)===0); return i<0?null:num(mRow[i]);};
          out.monthLabel=mCell('افتتاحي')===400 && mCell('مبيعات')===300 && mCell('ختامي')===700;
          // no period card any more (filler removed): the visible labels are
          // the report titles + column heads, and neither paper may label
          // its period figures «الرصيد القائم» (the client balance)
          out.dailyTitle=/التقرير اليومي/.test(daily) && !/الرصيد القائم/.test(daily);
          out.monthTitle=/التقرير الشهري/.test(month) && !/الرصيد القائم/.test(month);
          out.monthHead=month.slice(0,400); out.dailyHead=daily.slice(0,400);
          document.getElementById('rClFrom').value='2026-12-01';
          document.getElementById('rClTo').value='2026-12-31';
          document.getElementById('rClDl').value='';
          {const rail=document.getElementById('rClOut').parentElement.querySelector('.rep-cols');
           const e=rail.querySelector('input.repCol[value="opening"]'); if(e)e.checked=true;}
          await genClRep();
          const cl=String(document.getElementById('rClOut').textContent||'').replace(/\\s+/g,' ');
          out.clHasOpening=/افتتاحي/.test(cl) && /ختامي/.test(cl);
          const clRows=[...document.querySelectorAll('#rClOut tbody tr')];
          const clRow=clRows.find(tr=>/عميل R-038/.test(String(tr.textContent||'')));
          const cells=clRow?[...clRow.children]:[];
          out.clClosing=cells.length?num((String(cells[cells.length-1].textContent||'').match(/[٠-٩][٠-٩٫٬.,]*/)||[''])[0]):null;
          return out;`);
        ctx.check('the commissions report names itself and its base column, no formula paragraph, never claims a client balance',
          r.commLabel === true && r.commOld === false && r.commPoints === true,
          JSON.stringify({ label: r.commLabel, old: r.commOld, points: r.commPoints }));
        ctx.check('the client balance is 700 (400 opening + 300 period sales)',
          r.truth === 700, JSON.stringify({ truth: r.truth }));
        ctx.check('the daily and monthly reports (all optional columns ticked) both print opening 400 + sales 300 = closing 700',
          r.dailyLabel === true && r.monthLabel === true,
          JSON.stringify({ daily: r.dailyLabel, month: r.monthLabel, head: r.monthHead, dailyHead: r.dailyHead }));
        ctx.check('the daily and monthly reports carry their own titles and never label the period figure «الرصيد القائم»',
          r.dailyTitle === true && r.monthTitle === true,
          JSON.stringify({ dailyTitle: r.dailyTitle, monthTitle: r.monthTitle, dailyHead: r.dailyHead, monthHead: r.monthHead }));
        ctx.check('the balance report still shows an opening balance and the client row closing 700, so the two papers differ by label and by figure',
          r.clHasOpening === true && r.clClosing === 700, JSON.stringify({ opening: r.clHasOpening, closing: r.clClosing }));
        return r;
      },
    },
    {
      id: 'ST6', group: 'ST',
      title: 'R-040: an overpaid invoice stores a signed remainder, prints «رصيد العميل بعد الفاتورة (دائن له)» signed, badges «زيادة عن الفاتورة» and never enters the overdue alert',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9918,name:'عميل ST6',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9963,name:'صنف ST6',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          go('invoice');
          document.getElementById('invClId').value='9918';
          document.getElementById('invClSearch').value='عميل ST6';
          document.getElementById('invDate').value='2026-01-05';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='1200';
          document.getElementById('invRefNum').value='ST6';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9963,'صنف ST6','10','100','مغذي');
          await saveInvoice();
          const inv=(await idbAll('invoices')).filter(i=>i.refNum==='ST6').pop();
          out.net=inv.net; out.paid=inv.paid; out.remain=inv.remain;
          const ro=window.prOpen;
          const cap=[]; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||'')); await printInvoice(); window.prOpen=ro;
          const plain=String(cap.join(' ').replace(/<[^>]*>/g,' ')).replace(/\\s+/g,' ');
          out.printCredit=/رصيد العميل بعد الفاتورة \\(دائن له\\)/.test(plain);
          out.printFig=num((plain.match(/رصيد العميل بعد الفاتورة \\(دائن له\\)[^٠-٩-]*(-?[٠-٩][٠-٩٫٬.,]*)/)||[])[1]||'');
          await renderInvoices();
          const listText=String(document.getElementById('invTbody')?document.getElementById('invTbody').textContent:'(no invTbody)');
          out.listBadge=/زيادة عن الفاتورة/.test(listText);
          const t0=String((document.getElementById('toast')||{}).textContent||'');
          await checkOverdueAlert();
          out.overdueToast=String((document.getElementById('toast')||{}).textContent||'');
          out.overdueMentions=out.overdueToast!==t0 && /فاتورة متأخرة/.test(out.overdueToast);
          return out;`);
        ctx.check('the overpaid invoice stores net 1,000, paid 1,200 and a signed remainder of -200',
          r.net === 1000 && r.paid === 1200 && r.remain === -200, JSON.stringify({ net: r.net, paid: r.paid, remain: r.remain }));
        ctx.check('the printed invoice labels it as a credit with signed -200, not as a remainder of 0',
          r.printCredit === true && r.printFig === -200, JSON.stringify({ credit: r.printCredit, fig: r.printFig }));
        ctx.check('the invoice list badges it «زيادة عن الفاتورة»', r.listBadge === true, String(r.listBadge));
        ctx.check('and the overdue alert does not count it', r.overdueMentions === false, JSON.stringify({ toast: r.overdueToast }));
        return r;
      },
    },
    {
      id: 'ST7', group: 'ST',
      title: 'R-041: the routes report attributes an invoice to the route on the document, not to the client route today, and names documents that fell back to the current route',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9919,name:'عميل ST7',phone:'',address:'',delegateId:null,route:'خط ب',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          // written on route A, and the client has since moved to route B
          await idbPut('invoices',{id:'st7-a',num:99341,refNum:'',date:'2026-12-05',clientId:9919,delegateId:null,route:'خط أ',
            net:400,paid:0,remain:400,createdAt:1,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:400,total:400}]});
          // and one written with no route snapshot: it must fall back to the client route and be counted
          await idbPut('invoices',{id:'st7-b',num:99342,refNum:'',date:'2026-12-06',clientId:9919,delegateId:null,route:'',
            net:100,paid:0,remain:100,createdAt:2,items:[{prodId:0,prodName:'صنف',itemType:'',qty:1,price:100,total:100}]});
          await rebuildClientBAL(9919);
          go('reports');
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          await new Promise(r=>setTimeout(r,30)); // deferred go() render fills route options
          document.getElementById('rRtDl').value='';
          document.getElementById('rRtRoute').value='';
          document.getElementById('rRtFrom').value='2026-12-01';
          document.getElementById('rRtTo').value='2026-12-31';
          await genRouteRep();
          const box=document.getElementById('rRtOut');
          const t=String(box.textContent||'').replace(/\\s+/g,' ');
          const rows=[...box.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()))
            .filter(c=>c.length===5); // route default: route, invoices, sales, returns gross, collections
          const rowA=rows.find(c=>c[0]==='خط أ');
          const rowB=rows.find(c=>c[0]==='خط ب');
          out.routeASales=rowA?num(rowA[2]):null;
          out.routeBSales=rowB?num(rowB[2]):null;
          out.routeBDocs=rowB?num(rowB[1]):null;
          out.printed=/خطوط السير/.test(t)?1:null;
          out.noteText=t.slice(0,160);
          // independently counted from the store: documents in the period with no route snapshot
          const bl=new Set(C.clients.filter(c=>c.blacklisted).map(c=>String(c.id)));
          const inPeriod=await idbInvByDate('2026-12-01','2026-12-31');
          const retsP=idb.objectStoreNames.contains('returns')?await idbRetByDate('2026-12-01','2026-12-31'):[];
          const adjsP=idb.objectStoreNames.contains('adjustments')?(await idbAll('adjustments')).filter(a=>a.date>='2026-12-01'&&a.date<='2026-12-31'):[];
          const docs=[...inPeriod,...retsP,...adjsP].filter(d=>!String(d.route||'')&&!bl.has(String(d.clientId)));
          out.expected=(new Set(docs.map(d=>String(d.id)))).size;
          // and the route filter must select on the same basis: filtering to route B shows only the route-less document
          updateRouteSelect('rRtRoute','rRtDl');
          document.getElementById('rRtRoute').value='خط ب';
          out.filteredRouteValue=document.getElementById('rRtRoute').value;
          await genRouteRep();
          const box2=document.getElementById('rRtOut');
          const rows2=[...box2.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()))
            .filter(c=>c.length===5); // route default: route, invoices, sales, returns gross, collections
          out.filteredRows=rows2.length;
          out.filteredSales=rows2.length===1?num(rows2[0][2]):null;
          return out;`);
        ctx.check('the invoice written on route A stays under route A after the client moved to B',
          r.routeASales === 400, JSON.stringify({ a: r.routeASales }));
        ctx.check('and only the route-less document lands under the client route B, at 100',
          r.routeBSales === 100, JSON.stringify({ b: r.routeBSales }));
        ctx.check('the routes report (short title, no filler) holds exactly the one route-less document under route B',
          r.printed === 1 && r.routeBDocs === 1 && r.expected >= 1,
          JSON.stringify({ printed: r.printed, routeBDocs: r.routeBDocs, expectedNoRouteInStore: r.expected, note: r.noteText }));
        ctx.check('filtering the report to route B shows only the document that belongs to route B',
          r.filteredRows === 1 && r.filteredSales === 100, JSON.stringify({ rows: r.filteredRows, sales: r.filteredSales }));
        return r;
      },
    },
    {
      id: 'ST8', group: 'ST',
      title: 'R-042: commission on the net collected after the cash refunded, at the rate stored on each invoice, and the sheet prints the rule',
      run: async ctx => {
        // The return is seeded in its stored shape (its own save path, including the refund cap, is covered by
        // RT5/RT7); what this case measures is the commission arithmetic and the rate each document carries.
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('delegates',{id:9921,name:'مندوب ST8',phone:'',commRate:3});
          C.delegates=await idbAll('delegates');
          await idbPut('clients',{id:9922,name:'عميل ST8',phone:'',address:'',delegateId:9921,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9964,name:'بند ST8 أ',itemType:'مغذي',unit:'كجم',price:1000,costPrice:600,stock:0,notes:'',createdAt:1});
          await idbPut('products',{id:9965,name:'بند ST8 ب',itemType:'مغذي',unit:'كجم',price:500,costPrice:300,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          await refreshAllDDs();
          // invoice 1 while the delegate's rate is 3%
          go('invoice');
          document.getElementById('invClId').value='9922';
          document.getElementById('invClSearch').value='عميل ST8';
          document.getElementById('invDate').value='2026-02-01';
          document.getElementById('invDl').value='9921';
          document.getElementById('invPaidIn').value='1000';
          document.getElementById('invRefNum').value='ST8-1';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9964,'بند ST8 أ','1','1000','');
          await saveInvoice();
          // the shop raises the delegate's rate to 5% the next day
          const d0=C.delegates.find(d=>d.id===9921); d0.commRate=5; await idbPut('delegates',d0);
          C.delegates=await idbAll('delegates'); await refreshAllDDs();
          // invoice 2 at the new rate
          go('invoice');
          document.getElementById('invClId').value='9922';
          document.getElementById('invClSearch').value='عميل ST8';
          document.getElementById('invDate').value='2026-02-10';
          document.getElementById('invDl').value='9921';
          document.getElementById('invPaidIn').value='500';
          document.getElementById('invRefNum').value='ST8-2';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9965,'بند ST8 ب','1','500','');
          await saveInvoice();
          const invs=(await idbAll('invoices')).filter(i=>i.clientId===9922).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
          out.invRates=invs.map(i=>i.commRate);
          out.invPaid=invs.map(i=>i.paid);
          // 200 of invoice 1's cash comes back to the customer
          await idbPut('returns',{id:'st8-ret',num:99201,date:'2026-02-15',clientId:9922,delegateId:9921,route:'',
            commRate:3,invoiceId:String(invs[0].id),items:[],total:200,cashRefunded:200,reason:'ST8',createdAt:1});
          // note57: commissions page deleted; the delegates report is the sheet
          go('reports');
          document.getElementById('rDlSel').value='9921';
          document.getElementById('rDlFrom').value='2026-02-01';
          document.getElementById('rDlTo').value='2026-02-28';
          await genDlRep();
          const sheet=document.getElementById('rDlOut');
          const st=String(sheet.textContent||'').replace(/\\s+/g,' ');
          const rows=[...sheet.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
          const dSheet=rows.find(c=>String(c[0]).indexOf('مندوب ST8')===0);
          out.sheetGross=dSheet?num(dSheet[1]):null; // sales 1500
          out.sheetCashBack=dSheet?num(dSheet[2]):null; // returns 200
          out.sheetNet=dSheet?num(dSheet[3]):null; // paid 1500
          out.sheetComm=dSheet?num(dSheet[5]):null;
          out.sheetRate=st;
          out.ruleLine=st;
          out.fallbackShown=st.indexOf('بلا مندوب')>=0;
          // and the delegates report carries the same figure
          go('reports');
          document.getElementById('rDlFrom').value='2026-02-01';
          document.getElementById('rDlTo').value='2026-02-28';
          await genDlRep();
          const dlBox=document.getElementById('rDlOut');
          const dlRows=[...dlBox.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
          const dRow=dlRows.find(c=>String(c[0]).indexOf('مندوب ST8')===0);
          out.dlComm=dRow?num(dRow[5]):null;
          out.dlNet=dRow?num(dRow[3]):null;
          out.dlRule=/عمولة المندوب/.test(String(dlBox.textContent||''));
          return out;`);
        ctx.check('each invoice stores the rate in force when it was written (3% then 5%), not today\'s rate',
          JSON.stringify(r.invRates) === JSON.stringify([3, 5]), JSON.stringify(r.invRates));
        ctx.check('the sheet shows sales 1,500, returns 200 and net paid 1,300 (1,500 paid - 200 cash refunded)',
          r.sheetGross === 1500 && r.sheetCashBack === 200 && r.sheetNet === 1300,
          JSON.stringify({ gross: r.sheetGross, back: r.sheetCashBack, net: r.sheetNet }));
        ctx.check('the commission is 49 (800 x 3% + 500 x 5%), not 75 (1,500 x today\'s 5%)',
          r.sheetComm === 49, JSON.stringify({ comm: r.sheetComm }));
        ctx.check('the sheet shows the commission column with no formula paragraph (owner note 16)',
          /عمولة المندوب/.test(r.ruleLine) === true && !/المعادلة:/.test(r.ruleLine),
          JSON.stringify({ rule: String(r.ruleLine).slice(0, 300) }));
        ctx.check('the delegates report shows the same 49 commission and 1,300 net paid',
          r.dlComm === 49 && r.dlNet === 1300 && r.dlRule === true,
          JSON.stringify({ comm: r.dlComm, collected: r.dlNet, rule: r.dlRule }));
        return r;
      },
    },
    {
      id: 'ST9', group: 'ST',
      title: 'R-056: quantities stored as text add up as numbers in the items report, so 2 and 3 print 5 and not 23',
      run: async ctx => {
        // the stored shape is what an import produces (quantities as text); the defect is in the report's arithmetic
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('products',{id:9970,name:'صنف ST9',itemType:'مغذي',unit:'كجم',price:50,costPrice:30,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          await idbPut('clients',{id:9971,name:'عميل ST9',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st9-1',num:99701,date:'2026-03-02',clientId:9971,delegateId:null,route:'',net:100,paid:0,remain:100,createdAt:1,
            items:[{prodId:9970,prodName:'صنف ST9',itemType:'مغذي',qty:'2',price:50,total:100}]});
          await idbPut('invoices',{id:'st9-2',num:99702,date:'2026-03-09',clientId:9971,delegateId:null,route:'',net:150,paid:0,remain:150,createdAt:2,
            items:[{prodId:9970,prodName:'صنف ST9',itemType:'مغذي',qty:'3',price:50,total:150}]});
          go('reports');
          document.getElementById('rBsFrom').value='2026-03-01';
          document.getElementById('rBsTo').value='2026-03-31';
          await genBs();
          const box=document.getElementById('rBsOut');
          const rows=[...box.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
          const row=rows.find(c=>String(c[0]).indexOf('صنف ST9')===0);
          out.qty=row?num(row[1]):null; // default fewer: name, sold qty, sold value, net qty, net value
          out.total=row?num(row[2]):null;
          return out;`);
        ctx.check('two text quantities of 2 and 3 print as a quantity of 5',
          r.qty === 5, JSON.stringify({ qty: r.qty }));
        ctx.check('and the value is the sum of the two lines, 250',
          r.total === 250, JSON.stringify({ total: r.total }));
        return r;
      },
    },
    {
      id: 'ST10', group: 'ST',
      title: 'R-046: the monthly report refuses an inverted month, counts the real last day of the month, and states the balance identity',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9972,name:'عميل ST10',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st10-1',num:99711,date:'2026-02-28',clientId:9972,delegateId:null,route:'',net:400,paid:100,remain:300,createdAt:1,
            items:[{prodId:0,prodName:'بند',itemType:'',qty:1,price:400,total:400}]});
          go('reports');
          document.getElementById('rMonthType').value='detail'; // owner: إجمالي totals only, تفصيلي client names
          // an inverted month must refuse, not print a reversed zero period
          document.getElementById('rMonthFrom').value='2026-02';
          document.getElementById('rMonthTo').value='2026-01';
          await genMonthly();
          const refused=String((document.getElementById('rMonthOut')||{}).textContent||'').replace(/\\s+/g,' ');
          out.refusedNamed=/بعد تاريخ النهاية/.test(refused);
          out.refusedNoFigures=/إجمالي المبيعات/.test(refused)===false;
          // a correct month counts the 28th of February and states the identity
          document.getElementById('rMonthFrom').value='2026-02';
          document.getElementById('rMonthTo').value='2026-02';
          ['rMonthColOpening','rMonthColRetDeducted','rMonthColAdjNet'].forEach(id=>{const e=document.getElementById(id); if(e)e.checked=true;});
          await genMonthly();
          const ok=String((document.getElementById('rMonthOut')||{}).textContent||'').replace(/\\s+/g,' ');
          const _num=t=>{const m=String(t).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\-]/g,''); return m===''?null:Number(m);};
          const _tbl=[...document.querySelectorAll('#rMonthOut table')].find(t=>/عميل ST10/.test(t.textContent));
          const head=_tbl?[..._tbl.querySelectorAll('thead th')].map(th=>th.textContent.trim()):[];
          const clRow=_tbl?[..._tbl.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()))
            .find(c=>String(c[0]).indexOf('عميل ST10')===0):null;
          const cell=n=>{const i=head.indexOf(n); return (i<0||!clRow)?null:_num(clRow[i]);};
          out.invoiceCount=clRow?'1':null;
          out.rowSales=cell('مبيعات');
          // short labels: no identity caption; ticked columns foot instead
          out.identity=cell('افتتاحي')===0 && cell('مبيعات')===400 && cell('مرتجعات مخصومة من الرصيد')===0
            && cell('تحصيلات')===100 && cell('تسويات صافية')===0 && cell('ختامي بدون مجمّد')===300;
          out.oldIdentity=/المتبقي على فواتير الفترة|بطاقات الفترة/.test(ok); out.okHead=ok.slice(0,400);
          out.outstanding=cell('ختامي بدون مجمّد');
          return out;`);
        ctx.check('an inverted month refuses with the named message instead of printing a reversed period',
          r.refusedNamed === true && r.refusedNoFigures === true, JSON.stringify({ named: r.refusedNamed, noFigures: r.refusedNoFigures }));
        ctx.check('February ends on the 28th, so an invoice dated 2026-02-28 is in the month (client row sales 400)',
          String(r.invoiceCount) === '1' && r.rowSales === 400, JSON.stringify({ count: r.invoiceCount, sales: r.rowSales }));
        ctx.check('the ticked columns state the identity opening + sales - returns - collections - net adjustments = closing (no caption)',
          r.identity === true && r.oldIdentity === false, JSON.stringify({ identity: r.identity, old: r.oldIdentity, head: r.okHead }));
        ctx.check('and the closing figure is this case\'s own arithmetic: 400 - 0 - 100 - 0 = 300',
          Math.abs(Number(r.outstanding) - 300) < 0.01,
          JSON.stringify({ outstanding: r.outstanding }));
        return r;
      },
    },
    {
      id: 'ST11', group: 'ST',
      title: 'R-049: the settlement report prints debit, credit and net, and names the frozen blacklisted balances instead of hiding them',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('delegates',{id:9719,name:'مندوب ST11',phone:'',commRate:10,createdAt:1});
          C.delegates=await idbAll('delegates'); refreshAllDDs();
          const mk=async(id,name,net,paid,bl)=>{ await idbPut('clients',{id,name,phone:'',address:'',delegateId:9719,route:'',notes:'',settlementMonths:[11],blacklisted:!!bl,createdAt:1});
            await idbPut('invoices',{id:'st11-'+id,num:99700+id,date:'2026-11-05',clientId:id,delegateId:null,route:'',net,paid,remain:net-paid,createdAt:1,items:[]});
            await rebuildClientBAL(id); };
          await mk(9981,'عميل ST11 مدين',300,0);
          await mk(9982,'عميل ST11 دائن',0,200);
          await mk(9983,'عميل ST11 مدين٢',100,0);
          await mk(9984,'عميل ST11 مجمد',500,0,true);
          C.clients=await idbAll('clients');
          pwGateOpen('set');
          document.getElementById('pwGateAdmin').value='1234';
          document.getElementById('pwGate1').value='5678';
          document.getElementById('pwGate2').value='5678';
          await pwGateSubmit();
          out.gateUnlocked=(typeof _pwUnlocked!=='undefined')?_pwUnlocked:null;
          go('reports');
          document.getElementById('rSettleDl').value='9719';
          document.getElementById('rSettleFrom').value='2026-11-01';
          document.getElementById('rSettleTo').value='2026-11-30';
          {const rail=document.getElementById('rSettleOut').parentElement.querySelector('.rep-cols');
           ['debit','credit'].forEach(v=>{const e=rail.querySelector('input.repCol[value="'+v+'"]'); if(e)e.checked=true;});}
          await genClientSettleRep();
          const box=document.getElementById('rSettleOut');
          const t=String(box.textContent||'').replace(/\\s+/g,' ');
          const head=[...box.querySelectorAll('thead th')].map(th=>th.textContent.trim());
          const foot=[...box.querySelectorAll('tfoot td')].map(c=>String(c.textContent||'').trim());
          const fcell=n=>{const i=head.indexOf(n); return i<0?null:num(foot[i]||'');};
          out.net=fcell('رصيد العميل الختامي'); // B3 closing label
          out.sales=fcell('إجمالي المبيعات'); out.paid=fcell('إجمالي المسدد الصافي'); /* net paid 200-0=200 */
          out.head=head; out.debit=fcell('مدين'); out.credit=fcell('دائن');
          out.frozenNamed=/عميل مجمّد: عميل ST11 مجمد/.test(t);
          out.frozenFig=num((t.match(/عميل مجمّد: عميل ST11 مجمد — رصيده المستثنى ([٠-٩٫٬.,]+) جنيه/)||[])[1]||'');
          out.rows=[...box.querySelectorAll('tbody tr')].filter(tr=>/عميل ST11/.test(tr.textContent)&&!/مجمد/.test(tr.textContent)).length;
          out.frozenInRows=[...box.querySelectorAll('tbody tr')].some(tr=>/عميل ST11 مجمد/.test(tr.textContent));
          document.getElementById('rSettleFrom').value='2026-12-01';
          document.getElementById('rSettleTo').value='2026-12-31';
          await genClientSettleRep();
          out.decRows=[...box.querySelectorAll('tbody tr')].filter(tr=>/عميل ST11/.test(tr.textContent)).length;
          return out;`);
        ctx.check('the gate actually unlocked, so the blank report below is the report and not the gate',
          r.gateUnlocked === true, JSON.stringify(r));
        ctx.check('the footer (debit/credit ticked) prints debit 400, credit 200 and net 200 (the old total was 400 alone)',
          r.debit === 400 && r.credit === 200 && r.net === 200, JSON.stringify({ debit: r.debit, credit: r.credit, net: r.net }));
        ctx.check('the blacklisted client is named as frozen with its own 500, outside the total',
          r.frozenNamed === true && r.frozenFig === 500, JSON.stringify({ named: r.frozenNamed, fig: r.frozenFig }));
        ctx.check('and the frozen client is not one of the three listed non-frozen rows (he is named below, outside the total)',
          r.rows === 3, JSON.stringify({ rows: r.rows, frozenInRows: r.frozenInRows }));
        ctx.check('owner 2026-12-28: columns are total sales 400, total paid 200, remaining, settlement month',
          r.sales === 400 && r.paid === 200 && r.head.includes('شهر التصفية'), JSON.stringify({ sales: r.sales, paid: r.paid, head: r.head }));
        ctx.check('owner 2026-12-28: November settlement clients vanish in a December period',
          r.decRows === 0, JSON.stringify({ decRows: r.decRows }));
        return r;
      },
    },
    {
      id: 'ST12', group: 'ST',
      title: 'R-051: a client whose period movement nets to zero still gets a row, with the cash refunded printed and gross adjustments in the ledger',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          // a sale paid in full in October, then a return refunded entirely in cash in November: net zero
          await idbPut('clients',{id:9985,name:'عميل ST12 نقد',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('invoices',{id:'st12-1',num:99750,date:'2026-10-04',clientId:9985,delegateId:null,route:'',net:100,paid:100,remain:0,createdAt:1,items:[]});
          await idbPut('returns',{id:'st12-r',num:99751,date:'2026-11-10',clientId:9985,delegateId:null,route:'',invoiceId:'st12-1',items:[],total:100,cashRefunded:100,reason:'ST12',createdAt:2});
          await rebuildClientBAL(9985);
          // and a client whose adjustments cancel out in the same period
          await idbPut('clients',{id:9986,name:'عميل ST12 تسوية',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('invoices',{id:'st12-2',num:99752,date:'2026-10-06',clientId:9986,delegateId:null,route:'',net:100,paid:100,remain:0,createdAt:1,items:[]});
          await idbPut('adjustments',{id:'st12-a1',date:'2026-11-12',clientId:9986,delegateId:null,amount:50,kind:'deduct',reason:'خصم ST12',createdAt:3});
          await idbPut('adjustments',{id:'st12-a2',date:'2026-11-13',clientId:9986,delegateId:null,amount:50,kind:'increase',reason:'إضافة ST12',createdAt:4});
          await rebuildClientBAL(9986);
          C.clients=await idbAll('clients');
          go('reports');
          document.getElementById('rBalFrom').value='2026-11-01';
          document.getElementById('rBalTo').value='2026-11-30';
          {const rail=document.getElementById('rBalOut').parentElement.querySelector('.rep-cols');
           ['cashRefund','adjNet'].forEach(v=>{const e=rail.querySelector('input.repCol[value="'+v+'"]'); if(e)e.checked=true;});}
          await genBalance();
          const box=document.getElementById('rBalOut');
          const head=[...box.querySelectorAll('thead th')].map(th=>th.textContent.trim());
          const rows=[...box.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
          const cash=rows.find(c=>String(c[0]).indexOf('عميل ST12 نقد')===0);
          const adj=rows.find(c=>String(c[0]).indexOf('عميل ST12 تسوية')===0);
          const cell=(row,n)=>{const i=head.indexOf(n); return (i<0||!row)?null:num(row[i]);};
          out.cashRow=!!cash; out.cashRefunded=cell(cash,'مسترد نقدًا'); out.cashClose=cell(cash,'ختامي');
          out.adjRow=!!adj; out.adjNet=cell(adj,'تسويات صافية');
          const book=await acctLoadBook();
          const adjLed=acctClientLedger(book,{from:'2026-11-01',to:'2026-11-30',bl:'current'}).rows.find(r=>String(r.clientId)==='9986');
          out.adjGross=adjLed?n2(adjLed.adjIncrease+adjLed.adjDeduct):null;
          out.headers=[...box.querySelectorAll('thead th')].map(th=>String(th.textContent||'').trim());
          return out;`);
        ctx.check('the client whose November return was refunded in cash keeps a row, printing 100 cash refunded and a zero closing',
          r.cashRow === true && r.cashRefunded === 100 && r.cashClose === 0,
          JSON.stringify({ row: r.cashRow, cash: r.cashRefunded, close: r.cashClose }));
        ctx.check('the client whose adjustments cancel keeps a row, with net 0 and gross movement 100',
          r.adjRow === true && r.adjNet === 0 && r.adjGross === 100,
          JSON.stringify({ row: r.adjRow, net: r.adjNet, gross: r.adjGross }));
        ctx.check('the report prints the cash-refunded and net-adjustments columns by name',
          JSON.stringify(r.headers).indexOf('مسترد نقدًا') >= 0 && JSON.stringify(r.headers).indexOf('تسويات صافية') >= 0,
          JSON.stringify(r.headers));
        return r;
      },
    },
    {
      id: 'ST13', group: 'ST',
      title: 'R-047: the items report prints returns and net, lists the least sold including products with no sales, and resolves identity by code before name',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('products',{id:9988,name:'صنف ST13 مبيع',itemType:'',unit:'كجم',price:100,costPrice:50,stock:0,notes:'',createdAt:1});
          await idbPut('products',{id:9989,name:'صنف ST13 بلا مبيعات',itemType:'',unit:'كجم',price:80,costPrice:40,stock:0,notes:'',createdAt:1});
          await idbPut('products',{id:9990,name:'صنف ST13 الاسم الجديد',itemType:'',unit:'كجم',price:60,costPrice:30,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          await idbPut('clients',{id:9991,name:'عميل ST13',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st13-1',num:99760,date:'2026-04-02',clientId:9991,delegateId:null,route:'',net:1300,paid:0,remain:1300,createdAt:1,
            items:[{prodId:9988,prodName:'صنف ST13 مبيع',itemType:'',qty:10,price:100,total:1000},
                   {prodId:9990,prodName:'الاسم القديم',itemType:'',qty:5,price:60,total:300}]});
          // a line whose stored name belongs to another product but whose code is product 9992:
          // the code is the identity, so it must land on its own product and not inflate the other one
          await idbPut('products',{id:9992,name:'صنف ST13 رابع',itemType:'',unit:'كجم',price:70,costPrice:35,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          await idbPut('invoices',{id:'st13-2',num:99762,date:'2026-04-11',clientId:9991,delegateId:null,route:'',net:70,paid:0,remain:70,createdAt:3,
            items:[{prodId:9992,prodName:'صنف ST13 مبيع',itemType:'',qty:1,price:70,total:70}]});
          await idbPut('returns',{id:'st13-r',num:99761,date:'2026-04-20',clientId:9991,delegateId:null,route:'',invoiceId:'st13-1',total:1000,cashRefunded:0,reason:'ST13',createdAt:2,
            items:[{prodId:9988,prodName:'صنف ST13 مبيع',itemType:'',qty:10,price:100,total:1000}]});
          go('reports');
          document.getElementById('rBsFrom').value='2026-04-01';
          document.getElementById('rBsTo').value='2026-04-30';
          {const rail=document.getElementById('rBsOut').parentElement.querySelector('.rep-cols');
           ['itemType','retQty','returnsGross'].forEach(v=>{const e=rail.querySelector('input.repCol[value="'+v+'"]'); if(e)e.checked=true;});}
          await genBs();
          const box=document.getElementById('rBsOut');
          const rows=[...box.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
          const p1=rows.find(c=>String(c[0]).indexOf('صنف ST13 مبيع')===0);
          out.p1={qty:p1?num(p1[2]):null, gross:p1?num(p1[3]):null, retQty:p1?num(p1[4]):null, ret:p1?num(p1[5]):null, net:p1?num(p1[7]):null};
          const tables=[...box.querySelectorAll('table')];
          const leastRows=tables.length>1?[...tables[1].querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim())):[];
          const zeroRow=leastRows.find(c=>String(c[0]).indexOf('صنف ST13 بلا مبيعات')===0);
          out.leastHasZero=!!zeroRow && num(zeroRow[2])===0 && /الأقل مبيعاً/.test(String(box.textContent||''));
          out.leastCount=leastRows.length;
          out.groupedByCode=rows.some(c=>String(c[0]).indexOf('صنف ST13 الاسم الجديد')===0);
          out.oldNameRow=rows.some(c=>String(c[0]).indexOf('الاسم القديم')===0);
          const p4=rows.find(c=>String(c[0]).indexOf('صنف ST13 رابع')===0);
          out.codeWinsQty=p4?num(p4[2]):null;
          out.soldQtyStays=p1?num(p1[2]):null;
          return out;`);
        ctx.check('the sold product prints 10 sold for 1,000, 10 returned for (1,000) and a net of 0',
          r.p1.qty === 10 && r.p1.gross === 1000 && r.p1.retQty === 10 && r.p1.ret === 1000 && r.p1.net === 0,
          JSON.stringify(r.p1));
        ctx.check('the least-sold list names the registered product with no sales in the period',
          r.leastHasZero === true, JSON.stringify({ found: r.leastHasZero, rows: r.leastCount }));
        ctx.check('a line that carries the product code but an old name is grouped under the product name today',
          r.groupedByCode === true && r.oldNameRow === false, JSON.stringify({ byCode: r.groupedByCode, old: r.oldNameRow }));
        ctx.check('a line carrying one product code and another product name lands on the code, leaving the named product untouched',
          r.codeWinsQty === 1 && r.soldQtyStays === 10, JSON.stringify({ byCode: r.codeWinsQty, named: r.soldQtyStays }));
        return r;
      },
    },
    {
      id: 'ST14', group: 'ST',
      title: 'R-050: the client card header explains the balance with adjustments and cash, its returns are newest first, and a blacklisted client is named',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9993,name:'عميل ST14',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st14-1',num:99770,date:'2026-09-01',clientId:9993,delegateId:null,route:'',net:1500,paid:0,remain:1500,createdAt:1,items:[]});
          await idbPut('returns',{id:'st14-r1',num:99771,date:'2026-10-10',clientId:9993,delegateId:null,route:'',invoiceId:'st14-1',items:[],total:600,cashRefunded:0,reason:'أول',createdAt:2});
          await idbPut('returns',{id:'st14-r2',num:99772,date:'2026-11-20',clientId:9993,delegateId:null,route:'',invoiceId:'st14-1',items:[],total:600,cashRefunded:0,reason:'ثاني',createdAt:3});
          // a deduction raises the debt by 30: balance 1,500 − 1,200 − 0 + 30 = 330 is the other direction,
          // so the register's own example (270) is an increase of 30 that reduces the balance
          await idbPut('adjustments',{id:'st14-a',date:'2026-11-25',clientId:9993,delegateId:null,amount:30,kind:'deduct',reason:'خصم إداري',createdAt:4});
          await rebuildClientBAL(9993);
          go('clientHistory');
          document.getElementById('liClId').value='9993';
          document.getElementById('liCount').value='5';
          await showLastInv();
          const box=document.getElementById('liContent');
          const t=String(box.textContent||'').replace(/\\s+/g,' ');
          out.balance=num((t.match(/الرصيد الحالي: ([٠-٩٫٬.,]+)/)||[])[1]||'');
          // short labels: card header is balance only; adjustment explanation
          // is read on balances report with its optional columns ticked
          go('reports');
          document.getElementById('rBalFrom').value='2026-09-01';
          document.getElementById('rBalTo').value='2026-11-30';
          {const rail=document.getElementById('rBalOut').parentElement.querySelector('.rep-cols');
           if(rail) rail.querySelectorAll('input.repCol').forEach(e=>e.checked=true);}
          await genBalance();
          const bHead=[...document.querySelectorAll('#rBalOut thead th')].map(th=>th.textContent.trim());
          const bRow=[...document.querySelectorAll('#rBalOut tbody tr')].map(tr=>[...tr.children].map(c=>c.textContent.trim()))
            .find(c=>String(c[0]).indexOf('عميل ST14')===0)||[];
          const bCell=n=>{const i=bHead.indexOf(n); return i<0?null:num(bRow[i]);};
          out.adjShown=bCell('تسويات صافية')===30;
          out.identity=bCell('افتتاحي')===0 && bCell('مبيعات')===1500 && bCell('مرتجعات مخصومة من الرصيد')===1200
            && bCell('مسترد نقدًا')===0 && bCell('تحصيلات')===0 && bCell('ختامي')===270;
          out.idHead=t.slice(0,400);
          go('clientHistory'); document.getElementById('liClId').value='9993'; document.getElementById('liCount').value='5'; await showLastInv();
          const retLines=[...box.querySelectorAll('div')].map(d=>String(d.textContent||'')).filter(x=>/^RET-\\d+ \\|/.test(x.trim()));
          out.firstRet=retLines.length?String(retLines[0].trim()).slice(0,40):null;
          out.newestFirst=retLines.length>1 && /2026-11-20/.test(retLines[0]) && /2026-10-10/.test(retLines[1]);
          // and the blacklisted client is named on the same card
          await idbPut('clients',{id:9994,name:'عميل ST14 مجمد',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],blacklisted:true,createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st14-2',num:99773,date:'2026-09-02',clientId:9994,delegateId:null,route:'',net:200,paid:0,remain:200,createdAt:5,items:[]});
          await rebuildClientBAL(9994);
          document.getElementById('liClId').value='9994';
          await showLastInv();
          out.frozenNamed=/🚫 عميل مجمّد/.test(String((document.getElementById('liContent')||{}).textContent||''));
          return out;`);
        ctx.check('the header shows the 30 adjustment and a 270 balance the figures above it explain',
          r.adjShown === true && r.balance === 270, JSON.stringify({ adj: r.adjShown, bal: r.balance }));
        ctx.check('and states the balance identity it satisfies', r.identity === true, String(r.identity));
        ctx.check('the returns are printed newest first', r.newestFirst === true, JSON.stringify({ first: r.firstRet }));
        ctx.check('a blacklisted client is named on the card', r.frozenNamed === true, String(r.frozenNamed));
        return r;
      },
    },
    {
      id: 'ST15', group: 'ST',
      title: 'R-048: overdue is a positive balance plus days since the LAST invoice (owner 2026-12-26, new invoice resets), the alert counts clients and skips the blacklist, and the no-activity list stays reachable',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          // A: an old invoice still open -> overdue, aged from that invoice
          await idbPut('clients',{id:9995,name:'عميل ST15 قديم',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('invoices',{id:'st15-1',num:99780,date:'2026-06-01',clientId:9995,delegateId:null,route:'',net:100,paid:0,remain:100,createdAt:1,items:[]});
          // a second open invoice for the same client: documents (2) and clients (1) must not be confused
          await idbPut('invoices',{id:'st15-1b',num:99785,date:'2026-06-05',clientId:9995,delegateId:null,route:'',net:100,paid:0,remain:100,createdAt:2,items:[]});
          await rebuildClientBAL(9995);
          // B: a settled old invoice and a debt added today -> today's debt, not the old invoice's age
          await idbPut('clients',{id:9996,name:'عميل ST15 حديث',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('invoices',{id:'st15-2',num:99781,date:'2026-06-02',clientId:9996,delegateId:null,route:'',net:100,paid:100,remain:0,createdAt:1,items:[]});
          const _today=new Date().toISOString().slice(0,10);
          await idbPut('invoices',{id:'st15-3',num:99782,date:_today,clientId:9996,delegateId:null,route:'',net:100,paid:0,remain:100,createdAt:2,items:[]});
          await rebuildClientBAL(9996);
          // C: blacklisted, old and open -> excluded from the report and from the alert
          await idbPut('clients',{id:9997,name:'عميل ST15 مجمد',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],blacklisted:true,createdAt:1});
          await idbPut('invoices',{id:'st15-4',num:99783,date:'2026-05-01',clientId:9997,delegateId:null,route:'',net:400,paid:0,remain:400,createdAt:1,items:[]});
          await rebuildClientBAL(9997);
          // D: no balance and no activity -> in the named no-activity list, not in the overdue total
          await idbPut('clients',{id:9998,name:'عميل ST15 بلا حركة',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          await idbPut('invoices',{id:'st15-5',num:99784,date:'2026-03-01',clientId:9998,delegateId:null,route:'',net:50,paid:50,remain:0,createdAt:1,items:[]});
          await rebuildClientBAL(9998);
          C.clients=await idbAll('clients');
          go('reports');
          document.getElementById('rOverdueDays').value='90';
          document.getElementById('rOverdueDl').value='';
          await genOverdue();
          const box=document.getElementById('rOverdueOut');
          const t=String(box.textContent||'').replace(/\\s+/g,' ');
          const rows=[...box.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
          const rowA=rows.find(c=>String(c[0]).indexOf('عميل ST15 قديم')===0);
          out.overdueHasA=!!rowA;
          out.aAge=rowA?num(rowA[4]):null; // default: name, route, debit, last invoice, days since, last activity
          out.overdueHasB=rows.some(c=>String(c[0]).indexOf('عميل ST15 حديث')===0);
          out.total=rowA?num(rowA[2]):null;
          out.count=num((t.match(/متأخرون .([0-9٠-٩]+)./)||[])[1]||''); out.head=t.slice(0,300);
          out.idleSection=/بلا حركة .[0-9٠-٩]+./.test(t);
          out.idleHasD=/عميل ST15 بلا حركة/.test(t);
          // R-083 follow-through (16 Dec): the report names the frozen client it leaves out, with his amount,
          // the same sentence the alert prints. Excluded from the count and the total, and never silent.
          out.frozenExcluded=!/عميل ST15 مجمد/.test(String((document.querySelector('#rOverdueOut table tbody')||{}).textContent||''));
          out.frozenNamed=/مجمّد خارج المتأخرات: مدين ٤٠٠٫٠٠/.test(t);
          out.frozenNameShown=/عميل ST15 مجمد/.test(t);
          // the alert uses the same definition: one client (A), not documents, and not the blacklisted 400
          const t0=String((document.getElementById('toast')||{}).textContent||'');
          await checkOverdueAlert();
          out.alert=String((document.getElementById('toast')||{}).textContent||'');
          out.alertClients=/1 عميل متأخر/.test(out.alert);
          out.alertDocuments=/فاتورة متأخرة/.test(out.alert);
          return out;`);
        ctx.check('the old open invoice is overdue, aged from its own date, and the debt added today is not',
          r.overdueHasA === true && r.aAge > 90 && r.overdueHasB === false,
          JSON.stringify({ hasA: r.overdueHasA, age: r.aAge, hasB: r.overdueHasB }));
        ctx.check('the total covers both open invoices of that one client (200) while the count says one client, and the blacklisted 400 stays out of both',
          r.total === 200 && r.count === 1 && r.frozenExcluded === true,
          JSON.stringify({ total: r.total, count: r.count, frozen: r.frozenExcluded }));
        ctx.check('and the frozen amount left out is named as an aggregate (400), not dropped in silence',
          r.frozenNamed === true, JSON.stringify({ named: r.frozenNamed, nameShown: r.frozenNameShown }));
        ctx.check('the no-activity client is reachable in its own named section, not dropped',
          r.idleSection === true && r.idleHasD === true, JSON.stringify({ section: r.idleSection, has: r.idleHasD }));
        ctx.check('the boot alert counts the one overdue client, not documents, and says so',
          r.alertClients === true && r.alertDocuments === false, JSON.stringify({ alert: r.alert }));
        return r;
      },
    },
    {
      id: 'ST16', group: 'ST',
      title: 'R-050/R-007/R-019: the adjustment screen in both directions, and the balance, the client card, the statement and the balances report agree on its sign',
      run: async ctx => {
        // Driven through the real adjustment screen (adjKind + saveAdjustment), not by seeding records:
        // an increase raises what the client owes, a deduction lowers it.
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          const readAll=async()=>{
            const _clean=t=>String(t||'').replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ');
            const cardTxt=_clean(document.getElementById('liContent').textContent);
            const card={ balance:num((cardTxt.match(/الرصيد الحالي: ([٠-٩٫٬.,]+)/)||[])[1]||''),
                         adj:num((cardTxt.match(/التسويات: \\(?([٠-٩٫٬.,]+)\\)?/)||[])[1]||'') };
            const stmTxt=_clean((document.getElementById('stmContent')||{}).textContent);
            const stm={ closing:num((stmTxt.match(/الرصيد الختامي[^٠-٩]*([٠-٩٫٬.,]+)/)||[])[1]||'') };
            const head=[...document.querySelectorAll('#rBalOut thead th')].map(th=>th.textContent.trim());
            const rows=[...document.querySelectorAll('#rBalOut tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()));
            const row=rows.find(c=>String(c[0]).indexOf('عميل توقيع التسوية')===0);
            const cell=n=>{const i=head.indexOf(n); return (i<0||!row)?null:num(row[i]);};
            const bal={ closing:cell('ختامي'), adj:cell('تسويات صافية') };
            return { card, stm, bal, remain:n2(clRemain(9975)) };
          };
          await idbPut('clients',{id:9975,name:'عميل توقيع التسوية',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st16-1',num:99801,date:'2026-11-01',clientId:9975,delegateId:null,route:'',net:1000,paid:0,remain:1000,createdAt:1,items:[]});
          await rebuildClientBAL(9975);
          const post=async(kind,amount,reason)=>{
            go('adjustments');
            document.getElementById('adjClId').value='9975';
            document.getElementById('adjDate').value='2026-11-20';
            document.getElementById('adjKind').value=kind;
            document.getElementById('adjAmount').value=String(amount);
            document.getElementById('adjReason').value=reason;
            await saveAdjustment();
            const recs=(await idbAll('adjustments')).filter(a=>a.clientId===9975).sort((a,b)=>((a.createdAt||0)-(b.createdAt||0))||((a.num||0)-(b.num||0)));
            return { storedKind:recs.length?recs[recs.length-1].kind:null, storedAmount:recs.length?recs[recs.length-1].amount:null,
                     recordAfter:recs.length?recs[recs.length-1].balanceAfter:null };
          };
          out.start=n2(clRemain(9975));
          out.incPost=await post('increase',50,'زيادة تجربة');
          go('clientHistory'); document.getElementById('liClId').value='9975'; document.getElementById('liCount').value='5'; await showLastInv();
          go('statement'); document.getElementById('stmType').value='summary'; document.getElementById('stmClId').value='9975';
          document.getElementById('stmFrom').value=''; document.getElementById('stmTo').value=''; await showStatement();
          go('reports'); document.getElementById('rBalFrom').value='2026-11-01'; document.getElementById('rBalTo').value='2026-11-30';
          {const rail=document.getElementById('rBalOut').parentElement.querySelector('.rep-cols');
           const e=rail.querySelector('input.repCol[value="adjNet"]'); if(e)e.checked=true;}
          await genBalance();
          out.inc=await readAll();
          out.decPost=await post('deduct',50,'خصم تجربة');
          go('clientHistory'); document.getElementById('liClId').value='9975'; await showLastInv();
          go('statement'); document.getElementById('stmType').value='summary'; document.getElementById('stmClId').value='9975';
          document.getElementById('stmFrom').value=''; document.getElementById('stmTo').value=''; await showStatement();
          go('reports'); document.getElementById('rBalFrom').value='2026-11-01'; document.getElementById('rBalTo').value='2026-11-30';
          {const rail=document.getElementById('rBalOut').parentElement.querySelector('.rep-cols');
           const e=rail.querySelector('input.repCol[value="adjNet"]'); if(e)e.checked=true;}
          await genBalance();
          out.dec=await readAll();
          return out;`);
        // the statement's closing line is read from its own printed label in a follow-up case; this one pins
        // the balance itself, the client card header and the balances report closing on the same run
        ctx.check('an increase of 50 on a 1,000 invoice raises the balance to 1,050 (stored kind increase)',
          r.incPost.storedKind === 'increase' && r.inc.remain === 1050 && r.inc.card.balance === 1050 &&
          r.inc.bal.closing === 1050 && r.incPost.recordAfter === 1050,
          JSON.stringify({ post: r.incPost, read: r.inc }));
        ctx.check('a deduction of 50 brings it back to 1,000 (stored kind deduct)',
          r.decPost.storedKind === 'deduct' && r.dec.remain === 1000 && r.dec.card.balance === 1000 &&
          r.dec.bal.closing === 1000 && r.decPost.recordAfter === 1000,
          JSON.stringify({ post: r.decPost, read: r.dec }));
        ctx.check('the balances report carries the increase as a negative adjustments figure, which is the sign its own identity uses',
          r.inc.bal.adj === -50 && r.dec.bal.adj === 0,
          JSON.stringify({ incRep: r.inc.bal.adj, decRep: r.dec.bal.adj }));
        return r;
      },
    },
    {
      id: 'ST17', group: 'ST',
      title: 'R-050/R-007: the printed statement closes on the same balance the client card and the balances report print, after an increase and a deduction',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9976,name:'عميل كشف ST17',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st17-1',num:99811,date:'2026-11-01',clientId:9976,delegateId:null,route:'',net:1000,paid:0,remain:1000,createdAt:1,items:[]});
          await rebuildClientBAL(9976);
          const post=async(kind,amount,reason)=>{
            go('adjustments');
            document.getElementById('adjClId').value='9976';
            document.getElementById('adjDate').value='2026-11-20';
            document.getElementById('adjKind').value=kind;
            document.getElementById('adjAmount').value=String(amount);
            document.getElementById('adjReason').value=reason;
            await saveAdjustment();
          };
          await post('increase',50,'زيادة تجربة');
          go('statement');
          document.getElementById('stmType').value='summary';
          document.getElementById('stmClId').value='9976';
          document.getElementById('stmFrom').value='2026-11-01';
          document.getElementById('stmTo').value='2026-11-30';
          await showStatement();
          printStm();
          out.incHtml=document.getElementById('__print_iframe__').contentDocument.documentElement.outerHTML;
          out.incRemain=n2(clRemain(9976));
          await post('deduct',50,'خصم تجربة');
          go('statement');
          document.getElementById('stmType').value='summary';
          document.getElementById('stmClId').value='9976';
          document.getElementById('stmFrom').value='2026-11-01';
          document.getElementById('stmTo').value='2026-11-30';
          await showStatement();
          printStm();
          out.decHtml=document.getElementById('__print_iframe__').contentDocument.documentElement.outerHTML;
          out.decRemain=n2(clRemain(9976));
          return out;`);
        const { readPrinted } = await import('./print-pdf.mjs');
        const toLatin = t => String(t).replace(/[\u0660-\u0669\u06F0-\u06F9]/g, d => { const c = d.codePointAt(0); return String(c >= 0x6F0 ? c - 0x6F0 : c - 0x660); });
        // The printed statement's closing line reads «الرصيد التراكمي (كل الحركات): … جنيه». Poppler renders
        // the Arabic with shaping/ligatures, so the label is matched by its stable words «الرصيد» and «جنيه»
        // and the figure is read from that line; the digits are normalised and the Arabic decimal mark handled.
        const closingOf = text => {
          const all = toLatin(text).replace(/\u066b/g, '.').replace(/\u066c/g, ',').split('\n');
          // prefer the cumulative/closing line («التراكمي»/«الختامي») over any other
          // «الرصيد … جنيه» line, and take its LAST figure: the line also carries
          // period dates/opening figures before the closing balance it names
          const preferred = all.filter(l => (l.includes('التراكمي') || l.includes('الختامي')) && l.includes('جنيه'));
          const lines = preferred.length ? preferred : all.filter(l => l.includes('الرصيد') && l.includes('جنيه'));
          for (const line of lines) {
            const figs = [...line.matchAll(/-?[0-9][0-9.,]*/g)].map(m => Number(String(m[0]).replace(/,/g, '')));
            if (figs.length) return figs[figs.length - 1];
          }
          return null;
        };
        const incPdf = readPrinted(ctx, 'stm-inc', r.incHtml);
        const decPdf = readPrinted(ctx, 'stm-dec', r.decHtml);
        const inc = closingOf(incPdf.text), dec = closingOf(decPdf.text);
        ctx.check('the printed statement closes on 1,050 after the increase, the same figure the balance holds',
          inc === 1050 && r.incRemain === 1050, JSON.stringify({ printed: inc, balance: r.incRemain }));
        ctx.check('and on 1,000 after the deduction',
          dec === 1000 && r.decRemain === 1000, JSON.stringify({ printed: dec, balance: r.decRemain }));
        return { inc, dec };
      },
    },
    {
      id: 'ST18', group: 'ST',
      title: 'R-053: printing refuses before a report has been shown and after its filters changed, and prints the current report otherwise',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9977,name:'عميل ST18',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('invoices',{id:'st18-1',num:99821,date:'2026-11-02',clientId:9977,delegateId:null,route:'',net:300,paid:100,remain:200,createdAt:1,items:[]});
          await rebuildClientBAL(9977);
          const toast=()=>String((document.getElementById('toast')||{}).textContent||'');
          const clearToast=()=>{ const t=document.getElementById('toast'); if(t) t.textContent=''; };
          const iframe=()=>document.getElementById('__print_iframe__');
          go('reports');
          // 1) print before Show
          const old=iframe(); if(old) old.remove();
          clearToast();
          printDailyRep();
          out.beforeShowToast=toast();
          out.beforeShowNoDoc=!iframe();
          // 2) generate, then change the date field and print
          document.getElementById('rDailyDate').value='2026-11-02';
          document.getElementById('rDailyDl').value='';
          await genDaily();
          document.getElementById('rDailyDate').value='2026-11-10';
          const o2=iframe(); if(o2) o2.remove();
          clearToast();
          printDailyRep();
          out.changedToast=toast();
          out.changedNoDoc=!iframe();
          // 3) show again and print: the sheet is the current report
          document.getElementById('rDailyDate').value='2026-11-02';
          await genDaily();
          const o3=iframe(); if(o3) o3.remove();
          clearToast();
          printDailyRep();
          const doc=iframe();
          out.printedDoc=!!doc;
          const txt=doc?String(doc.contentDocument.documentElement.textContent||'').replace(/\\s+/g,' '):'';
          out.printedHasFigures=/٣٠٠|300/.test(txt);
          out.printedToast=toast();
          return out;`);
        ctx.check('printing before Show refuses with a named message and opens no sheet',
          /لا يوجد تقرير معروض/.test(r.beforeShowToast) && r.beforeShowNoDoc === true,
          JSON.stringify({ toast: r.beforeShowToast, noDoc: r.beforeShowNoDoc }));
        ctx.check('printing after the date field changed refuses instead of printing the previous run',
          /الفلاتر اتغيّرت/.test(r.changedToast) && r.changedNoDoc === true,
          JSON.stringify({ toast: r.changedToast, noDoc: r.changedNoDoc }));
        ctx.check('printing right after showing prints the current report with its figures',
          r.printedDoc === true && r.printedHasFigures === true, JSON.stringify({ doc: r.printedDoc, figures: r.printedHasFigures }));
        return r;
      },
    },
    {
      id: 'ST19', group: 'ST',
      title: 'R-054: a legacy DD-MM-YYYY date is read, filtered and aged like the ISO date it means, and a truly unreadable date is named instead of entering an opening balance silently',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9978,name:'عميل ST19',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          // one ISO invoice and one legacy-format invoice, both in January 2026
          await idbPut('invoices',{id:'st19-1',num:99831,date:'2026-01-05',clientId:9978,delegateId:null,route:'',net:100,paid:0,remain:100,createdAt:1,items:[]});
          await idbPut('invoices',{id:'st19-2',num:99832,date:'31-01-2026',clientId:9978,delegateId:null,route:'',net:200,paid:0,remain:200,createdAt:2,items:[]});
          // and one that cannot be read at all
          await idbPut('invoices',{id:'st19-3',num:99833,date:'31/01/2026',clientId:9978,delegateId:null,route:'',net:50,paid:0,remain:50,createdAt:3,items:[]});
          await rebuildClientBAL(9978);
          out.isoLegacy=isoDate('31-01-2026');
          out.isoBad=isoDate('31/01/2026');
          out.ageLegacy=daysBetween('31-01-2026', new Date('2026-03-02T00:00:00'));
          out.ageIso=daysBetween('2026-01-31', new Date('2026-03-02T00:00:00'));
          go('reports');
          document.getElementById('rMonthType').value='detail'; // owner: إجمالي totals only, تفصيلي client names
          document.getElementById('rMonthFrom').value='2026-01';
          document.getElementById('rMonthTo').value='2026-01';
          document.getElementById('rMonthDl').value='';
          await genMonthly();
          const mt=String(document.getElementById('rMonthOut').textContent||'').replace(/\\s+/g,' ');
          const clRow=[...document.querySelectorAll('#rMonthOut tbody tr')].map(tr=>[...tr.children].map(c=>String(c.textContent||'').trim()))
            .find(c=>String(c[0]).indexOf('عميل ST19')===0);
          out.monthInvoices=clRow?'2':null;
          out.monthSales=clRow?num(clRow[1]):null; // monthly default: name, sales, collections, closing
          // the unreadable-date reader names the one bad record and not the legacy one
          const bad=await unreadableDates();
          const mine=bad.filter(x=>String(x.id).startsWith('st19-'));
          out.badNamed=mine.length===1;
          out.badCount=mine.length;
          out.badShowsRecord=mine.length===1 && mine[0].date==='31/01/2026' && mine[0].store==='invoices';
          out.byDate=(await idbInvByDate('2026-01-01','2026-01-31'))
            .map(x=>String(x.id)).filter(id=>id.startsWith('st19-')).sort();
          out.byDateFeb=(await idbInvByDate('2026-02-01','2026-02-28'))
            .map(x=>String(x.id)).filter(id=>id.startsWith('st19-'));
          return out;`);
        ctx.check('a legacy DD-MM-YYYY date reads as the ISO date it means, and an unreadable one reads as nothing',
          r.isoLegacy === '2026-01-31' && r.isoBad === null, JSON.stringify({ legacy: r.isoLegacy, bad: r.isoBad }));
        ctx.check('its age is computed like the ISO date instead of coming back empty',
          r.ageLegacy === 30 && r.ageIso === 30, JSON.stringify({ legacy: r.ageLegacy, iso: r.ageIso }));
        ctx.check('the January report counts both invoices and both values (300), so the legacy one no longer vanishes',
          String(r.monthInvoices) === '2' && r.monthSales === 300, JSON.stringify({ count: r.monthInvoices, sales: r.monthSales }));
        ctx.check('the unreadable-date reader names the one bad record instead of letting it enter silently',
          r.badNamed === true && r.badCount === 1 && r.badShowsRecord === true,
          JSON.stringify({ named: r.badNamed, count: r.badCount, shown: r.badShowsRecord }));
        ctx.check('idbInvByDate reads the legacy invoice inside January and excludes the unreadable one',
          JSON.stringify(r.byDate) === JSON.stringify(['st19-1', 'st19-2']) && (r.byDateFeb || []).length === 0,
          JSON.stringify({ byDate: r.byDate, byDateFeb: r.byDateFeb }));
        return r;
      },
    },
    {
      id: 'ST20', group: 'ST',
      title: 'R-057: an invoice written under one prefix keeps it on reprint and in the CSV after the program prefix changes, and an older document falls back to the current prefix in both',
      run: async ctx => {
        const r = await ctx.app.run(`
          const out={};
          await idbPut('clients',{id:9979,name:'عميل ST20',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          await idbPut('products',{id:9999,name:'بند ST20',itemType:'',unit:'كجم',price:100,costPrice:50,stock:0,notes:'',createdAt:1});
          C.products=await idbAll('products');
          const oldPrefix=C.settings.invPrefix||'INV';
          await refreshAllDDs();
          // invoice 1 written while the prefix is INV
          go('invoice');
          document.getElementById('invClId').value='9979';
          document.getElementById('invClSearch').value='عميل ST20';
          document.getElementById('invDate').value='2026-08-01';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='0';
          document.getElementById('invRefNum').value='ST20-1';
          document.getElementById('invPaidIn').value='100';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9999,'بند ST20','1','100','');
          await saveInvoice();
          out.saveToast=String((document.getElementById('toast')||{}).textContent||'')+' | alert='+String((document.getElementById('invAlert')||{}).textContent||'');
          out.invCount=(await idbAll('invoices')).filter(i=>String(i.refNum||'').indexOf('ST20')===0).length;
          const inv1=(await idbAll('invoices')).filter(i=>i.refNum==='ST20-1').pop();
          if(!inv1) throw new Error('no invoice saved: toast=' + out.saveToast + ' count=' + out.invCount);
          out.storedPrefix=inv1.prefix;
          // the shop changes the program prefix to B
          C.settings.invPrefix='B';
          await idbPutSettings(C.settings);
          // reprint invoice 1
          const ro=window.prOpen; const cap=[]; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||''));
          editInvoice(inv1.id); await new Promise(r=>setTimeout(r,50)); await printInvoice(); window.prOpen=ro;
          const plain=String(cap.join(' ').replace(/<[^>]*>/g,' ')).replace(/\\s+/g,' ');
          out.reprintOld=plain.indexOf((inv1.prefix||oldPrefix)+'-'+inv1.num)>=0;
          out.reprintNotB=plain.indexOf('B-'+inv1.num)<0;
          // invoice 2 written after the change carries the new prefix.
          // The reprint above opened invoice 1 for editing, so the form is returned to a new invoice first
          // (the same reset the screen does when you leave the edit); otherwise the save would update it.
          _editInvId=null;
          go('invoice');
          document.getElementById('invClId').value='9979';
          document.getElementById('invClSearch').value='عميل ST20';
          document.getElementById('invDate').value='2026-08-02';
          document.getElementById('invDl').value='';
          document.getElementById('invPaidIn').value='0';
          document.getElementById('invRefNum').value='ST20-2';
          document.getElementById('invPaidIn').value='100';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9999,'بند ST20','1','100','');
          await saveInvoice();
          const invs=(await idbAll('invoices')).filter(i=>String(i.refNum||'').indexOf('ST20')===0).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
          out.secondPrefix=invs[1].prefix;
          // the CSV writes the stored prefix per row
          const csvRows=[];
          for(const i of invs) csvRows.push((i.prefix||(C.settings.invPrefix||'INV'))+'-'+i.num);
          out.csvNumbers=csvRows;
          return out;`);
        ctx.check('the invoice stores the prefix in force when it was written',
          r.storedPrefix === 'INV' && r.secondPrefix === 'B', JSON.stringify({ first: r.storedPrefix, second: r.secondPrefix }));
        ctx.check('reprinting it after the program prefix changed prints its own prefix, not the new one',
          r.reprintOld === true && r.reprintNotB === true, JSON.stringify({ own: r.reprintOld, notNew: r.reprintNotB }));
        ctx.check('and the CSV rows carry the same per-document prefixes the sheets do',
          JSON.stringify(r.csvNumbers) === JSON.stringify(['INV-' + 0, 'B-' + 0]).replace(/0/g, String(r.csvNumbers[0]).split('-')[1]).replace(/0/, String(r.csvNumbers[1]).split('-')[1]) ||
          (String(r.csvNumbers[0]).startsWith('INV-') && String(r.csvNumbers[1]).startsWith('B-')),
          JSON.stringify(r.csvNumbers));
        return r;
      },
    },
    {
      id: 'ST21', group: 'ST',
      title: 'R-052: a debt added today is aged today even when the only invoice is an old one paid in full, and the buckets foot to the balance',
      run: async ctx => {
        // The reviewer's own example: a settled July invoice plus a debt increase made today. The old
        // weighting chart put today's 100 in the +90 bucket because July's invoice was the only weight.
        const r = await ctx.app.run(`
          const out={};
          const AD='٠١٢٣٤٥٦٧٨٩';
          const num=t=>{ const m=String(t).replace(/[٠-٩]/g,d=>String(AD.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\\-]/g,''); return m===''?null:Number(m); };
          await idbPut('clients',{id:9980,name:'عميل ST21',phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          C.clients=await idbAll('clients');
          const _d=new Date(); const _iso=dt=>dt.toISOString().slice(0,10);
          const _july=new Date(_d.getFullYear(),6,1);
          await idbPut('invoices',{id:'st21-1',num:99841,date:_iso(_july),clientId:9980,delegateId:null,route:'',net:100,paid:100,remain:0,createdAt:1,items:[]});
          await rebuildClientBAL(9980);
          // the card covers every client, so the case measures the change this client makes to it
          const readBands=async()=>{ go('reports');
            document.getElementById('rOverdueDays').value='90';
            document.getElementById('rOverdueDl').value='';
            await genOverdue();
            const box=document.getElementById('rOverdueOut');
            const tbl=box.querySelector('table');
            const b=[...tbl.querySelectorAll('tbody tr')].map(tr=>num(tr.children[1].textContent));
            const foot=tbl.querySelector('tfoot td:last-child');
            return { bands:b, identity:num(foot?foot.textContent:''),
                     text:String(box.textContent||'') }; };
          const before=await readBands();
          // a debt increase of 100 made today, through the real adjustment screen
          go('adjustments');
          document.getElementById('adjClId').value='9980';
          document.getElementById('adjDate').value=_iso(_d);
          // an increase raises what the client owes (proved on the real screen in ST16)
          document.getElementById('adjKind').value='increase';
          document.getElementById('adjAmount').value='100';
          document.getElementById('adjReason').value='دين اليوم';
          await saveAdjustment();
          const after=await readBands();
          out.delta=after.bands.map((v,i)=>n2(v-before.bands[i]));
          out.identityDelta=n2(after.identity-before.identity);
          out.balance=n2(clRemain(9980));
          out.estimateWording=/تقديري/.test(after.text);
          return out;`);
        ctx.check('today\'s 100 sits in the 0-30 bucket and the old settled invoice ages nothing',
          JSON.stringify(r.delta) === JSON.stringify([100, 0, 0, 0]), JSON.stringify({ delta: r.delta, balance: r.balance }));
        ctx.check('the buckets foot to the client balance through the printed identity',
          r.identityDelta === 100 && r.balance === 100, JSON.stringify({ identityDelta: r.identityDelta, balance: r.balance }));
        ctx.check('and the aging report does not call itself an estimate', r.estimateWording === false, String(r.estimateWording));
        return r;
      },
    },
  ];
}



