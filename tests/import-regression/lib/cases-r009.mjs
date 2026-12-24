// cases-r009.mjs — R-009 (Muse G-13): a settlement is a snapshot, so a deposit edited inside its
// period leaves the printed settlement showing profit computed on money that is no longer there,
// and says nothing. The owner's decision: keep the approved figure, print a correction line.
// Second part: the settle modal looked the financier up with a strict id comparison, so a numeric
// id (possible from an imported file) opened the modal and computed nothing, silently.
const NORM = `
  const map={'٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'};
  const ascii = s => String(s||'').replace(/[\\u061C\\u200E\\u200F\\u202A-\\u202E]/g,'')
    .replace(/[٠-٩]/g,d=>map[d]).replace(/٫/g,'.').replace(/٬/g,',');
`;

// node-side reader for a printed Arabic-Indic number
const toNum = v => {
  const t = String(v == null ? '' : v).replace(/[\u061C\u200E\u200F\u202A-\u202E]/g, '')
    .replace(/[\u0660-\u0669]/g, d => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)))
    .replace(/\u066b/g, '.').replace(/[^0-9.\-]/g, '');
  const n = Number(t); return isFinite(n) ? n : null;
};

export function settlementCases() {
  return [
    {
      id: 'RV1', group: 'RV',
      title: 'R-009: a deposit edited inside a settled period leaves the approved profit alone and the reprint carries a correction line with both figures and the difference',
      run: async ctx => {
        const r = await ctx.app.run(`
          ${NORM}
          const num = s => { const t=ascii(s).replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          const fid='fin-r009';
          await idbPut('financiers',{id:fid,name:'ممول تصفية',code:'FR9',phone:'',address:'',fundStart:'2025-01-05',fundEnd:'',statusOverride:'',createdAt:1000});
          await idbPut('finTransactions',{id:fid+'-d',finId:fid,type:'deposit',amount:100000,date:'2025-01-05',notes:'',createdAt:1000});
          FIN.financiers=await idbAll('financiers'); FIN.transactions=await idbAll('finTransactions'); FIN.settlements=await idbAll('finSettlements');
          // approve the settlement through the shop's own modal
          openFinSettleModal(fid);
          document.getElementById('finSettleMethod').value='annual_rate';
          document.getElementById('finSettleFrom').value='2025-01-01';
          document.getElementById('finSettleTo').value='2025-12-31';
          document.getElementById('finSettlePct').value='10';
          calcFinSettlePreview();
          const previewLine=(ascii(document.getElementById('finSettlePreview').textContent).match(/ربح هذه الفترة:\\s*([0-9.,]+)/)||[])[1];
          const rc=window.confirm; window.confirm=()=>true; await confirmFinSettle(); window.confirm=rc;
          const settled=(await idbAll('finSettlements')).filter(s=>String(s.finId)===fid);
          const storedProfit=settled.length?settled[0].profitDue:null;
          // open the profit gate the way the shop does, so the statement can be printed
          pwGateOpen('set');
          document.getElementById('pwGateAdmin').value='1234';
          document.getElementById('pwGate1').value='shop-2026';
          document.getElementById('pwGate2').value='shop-2026';
          await pwGateSubmit();
          // reprint with nothing changed
          const cap=[]; const ro=window.prOpen; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||''));
          printFinStatement(fid);
          const cleanText=ascii(cap.join(' ').replace(/<[^>]*>/g,' ')).replace(/\\s+/g,' ').trim();
          // the shop edits that deposit to 50,000, an earlier transaction inside the settled period
          await idbPut('finTransactions',{id:fid+'-d',finId:fid,type:'deposit',amount:50000,date:'2025-01-05',notes:'',createdAt:1000});
          FIN.transactions=await idbAll('finTransactions');
          cap.length=0; printFinStatement(fid);
          const driftText=ascii(cap.join(' ').replace(/<[^>]*>/g,' ')).replace(/\\s+/g,' ').trim();
          window.prOpen=ro;
          const afterStored=(await idbAll('finSettlements')).filter(s=>String(s.finId)===fid);
          const _i=driftText.indexOf('تصحيح بعد تغيّر حركة');
          const line=_i>=0?driftText.slice(_i, _i+400):'';
          const nums=(line.match(/[0-9]+(?:,[0-9]{3})*\\.[0-9]{2}/g)||[]).map(x=>Number(String(x).replace(/,/g,'')));
          return { previewProfit:num(previewLine), storedProfit,
                   storedCount:afterStored.length, storedProfitAfter:afterStored.length?afterStored[0].profitDue:null,
                   cleanHasCorrection:/تصحيح بعد تغيّر حركة/.test(cleanText),
                   cleanMentionsApproved:/9,863\\.01/.test(cleanText),
                   driftText:driftText.slice(0,1200), line, nums,
                   approvedStillPrinted:/الربح المستحق لهذه التصفية: 9,863\\.01/.test(driftText) };
        `);
        ctx.check('the modal computed the period profit 9,863.01 before approval', Math.abs(Number(r.previewProfit) - 9863.01) < 0.01, JSON.stringify(r.previewProfit));
        ctx.check('one settlement was stored with that profit', r.storedCount === 1 && Math.abs(Number(r.storedProfit) - 9863.01) < 0.01, JSON.stringify({ n: r.storedCount, profit: r.storedProfit }));
        ctx.check('a reprint with nothing changed prints the approved figure and no correction line',
          r.cleanMentionsApproved === true && r.cleanHasCorrection === false, JSON.stringify({ approved: r.cleanMentionsApproved, correction: r.cleanHasCorrection }));
        ctx.check('after the deposit is edited to 50,000 the stored settlement is not rewritten', Math.abs(Number(r.storedProfitAfter) - 9863.01) < 0.01, JSON.stringify(r.storedProfitAfter));
        ctx.check('the reprint still prints the approved 9,863.01', r.approvedStillPrinted === true, r.driftText.slice(0, 400));
        ctx.check('and carries a correction line', /تصحيح بعد تغيّر حركة داخل فترة هذه التصفية/.test(r.driftText), r.driftText.slice(0, 600));
        ctx.check('the line names the approved profit, the current calculation and the difference: 9,863.01, 4,931.51, 4,931.50',
          r.nums.length >= 3 && Math.abs(r.nums[0] - 9863.01) < 0.01 && Math.abs(r.nums[1] - 4931.51) < 0.02 && Math.abs(r.nums[2] - 4931.50) < 0.02,
          JSON.stringify({ line: r.line, nums: r.nums }));
        ctx.check('and says the current calculation is lower than the approved one', /أقل من المعتمد/.test(r.driftText), r.line);
        return { preview: r.previewProfit, stored: r.storedProfit, nums: r.nums, line: r.line };
      },
    },
    {
      id: 'RV2', group: 'RV',
      title: 'R-009: a financier whose id is a number (as an imported file can produce) gets a working settle modal instead of an empty one',
      run: async ctx => {
        const r = await ctx.app.run(`
          ${NORM}
          const num = s => { const t=ascii(s).replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          const fid=9001;   // numeric id, the shape an imported file can carry
          await idbPut('financiers',{id:fid,name:'ممول رقمي',code:'F9001',phone:'',address:'',fundStart:'2026-01-01',fundEnd:'',statusOverride:'',createdAt:1000});
          await idbPut('finTransactions',{id:'f9001-d',finId:fid,type:'deposit',amount:20000,date:'2026-01-02',notes:'',createdAt:1000});
          FIN.financiers=await idbAll('financiers'); FIN.transactions=await idbAll('finTransactions'); FIN.settlements=await idbAll('finSettlements');
          const found=FIN.financiers.some(f=>f.id===fid);
          openFinSettleModal(String(fid));
          document.getElementById('finSettleMethod').value='manual';
          document.getElementById('finSettleManualVal').value='1000';
          calcFinSettlePreview();
          const info=ascii(document.getElementById('finSettleInfo').textContent).replace(/\\s+/g,' ').trim();
          const prev=ascii(document.getElementById('finSettlePreview').textContent).replace(/\\s+/g,' ').trim();
          return { found, info:info.slice(0,300), prev:prev.slice(0,400),
                   bal:(info.match(/الرصيد الحالي: ([0-9.,]+)/)||[])[1]||'',
                   period:(prev.match(/ربح هذه الفترة: ([0-9.,]+)/)||[])[1]||'',
                   // RV2 re-pointed for R-016: the label now names the period end before the amount, so the
                   // read takes the figure after the label's colon instead of the first number in the line
                   due:(prev.match(/الإجمالي المستحق للممول[^:]*: *([0-9.,]+)/)||[])[1]||'' };
        `);
        ctx.check('the financier really carries a numeric id', r.found === true, String(r.found));
        ctx.check('the modal names the financier instead of opening blank', /ممول رقمي/.test(r.info), r.info);
        ctx.check('and shows its balance 20,000', toNum(r.bal) === 20000, JSON.stringify({ bal: r.bal, info: r.info }));
        ctx.check('the preview computes the typed profit 1,000', toNum(r.period) === 1000, JSON.stringify({ period: r.period, prev: r.prev }));
        ctx.check('and the total due 21,000 (20,000 balance + 1,000 profit)', toNum(r.due) === 21000, JSON.stringify({ due: r.due, prev: r.prev }));
        return { info: r.info, prev: r.prev };
      },
    },
    {
      id: 'RV3', group: 'RV',
      title: 'R-009: a numeric financier id is migrated to a string key once, then the statement, a correction line and the delete all work; and a numeric and string key that both exist are named and left untouched',
      run: async ctx => {
        const r = await ctx.app.run(`
          ${NORM}
          const out={};
          const num = s => { const t=ascii(s).replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          const fid=9101;   // numeric, the shape an old file carries
          await idbPut('financiers',{id:fid,name:'ممول قديم',code:'F9101',phone:'',address:'',fundStart:'2026-01-01',fundEnd:'',statusOverride:'',createdAt:1000});
          await idbPut('finTransactions',{id:'f9101-d',finId:fid,type:'deposit',amount:20000,date:'2026-01-02',notes:'',createdAt:1000});
          await idbPut('finSettlements',{id:'f9101-s',finId:fid,createdAt:1000,periodFrom:'2026-01-02',periodTo:'2026-01-31',method:'manual',pct:0,profitDue:1500,amount:0,approved:true});
          pwGateOpen('set'); document.getElementById('pwGateAdmin').value='1234'; document.getElementById('pwGate1').value='shop-2026'; document.getElementById('pwGate2').value='shop-2026'; await pwGateSubmit();
          await finLoadAll();
          out.cacheType=typeof (FIN.financiers.filter(f=>String(f.id)==='9101')[0]||{}).id;
          out.storedType=((await idbAll('financiers')).filter(f=>String(f.id)==='9101').map(f=>typeof f.id)).join(',');
          out.txKeys=((await idbAll('finTransactions')).filter(t=>String(t.finId)==='9101').map(t=>typeof t.id)).join(',');
          out.profit=finSummary('9101').profitDue;
          out.txN=finTxOf('9101').length;
          const ro=window.prOpen;
          const cap=[]; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||'')); printFinStatement('9101'); window.prOpen=ro;
          const html=cap.join(' ');
          out.stmtHasFin=/F9101/.test(html);
          const plain=ascii(html.replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ');
          out.stmtProfit=num((plain.match(/الربح المستحق[^0-9]*([0-9][0-9.,]*)/)||[])[1]||'');
          out.stmtSnippet=plain.slice(0,400);
          out.stmtTx=/إيداع/.test(html);
          // idempotent: two more loads move nothing and leave one row under the string key
          await finLoadAll(); await finLoadAll();
          out.stillOne=((await idbAll('financiers')).filter(f=>String(f.id)==='9101').length)===1;
          out.allStrings=((await idbAll('financiers')).every(f=>typeof f.id==='string'));
          // a correction line lands and prints
          await idbPut('finTransactions',{id:'f9101-a',finId:'9101',type:'adjustment',amount:-500,date:'2026-02-01',notes:'تصحيح',createdAt:2000});
          await finLoadAll();
          const cap2=[]; window.prOpen=job=>cap2.push(String((job&&job.bodyHtml)||'')); printFinStatement('9101'); window.prOpen=ro;
          const plain2=ascii(cap2.join(' ').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ');
          out.corrShown=/تصحيح/.test(plain2);
          out.stmt2=plain2.slice(0,500);
          out.txAfterCorr=finTxOf('9101').length;
          // delete removes the financier with its transactions and settlements
          const rp=window.prompt; window.prompt=()=>'ممول قديم';
          const rc=window.confirm; window.confirm=()=>true;
          await deleteFinancier('9101');
          window.prompt=rp; window.confirm=rc;
          out.leftFin=(await idbAll('financiers')).filter(f=>String(f.id)==='9101').length;
          out.leftTx=(await idbAll('finTransactions')).filter(t=>String(t.finId)==='9101').length;
          out.leftSet=(await idbAll('finSettlements')).filter(x=>String(x.finId)==='9101').length;
          // a cache read straight from the store, ids still numeric (the shape an import path can leave):
          // the summary must still compute, because every comparison is a string comparison
          await idbPut('financiers',{id:9103,name:'ممول خام',code:'F9103',createdAt:1});
          await idbPut('finSettlements',{id:'f9103-s',finId:9103,createdAt:1,periodFrom:'2026-01-01',periodTo:'2026-01-31',method:'manual',pct:0,profitDue:800,amount:0,approved:true});
          FIN.financiers=await idbAll('financiers'); FIN.transactions=await idbAll('finTransactions'); FIN.settlements=await idbAll('finSettlements');
          out.rawType=typeof (FIN.financiers.filter(f=>String(f.id)==='9103')[0]||{}).id;
          out.rawProfit=finSummary('9103').profitDue;
          // the conflict pair, given to the migration as the store would hand it over: a numeric key and a
          // string key for the same id with different content. Named, and nothing written.
          const beforeN=(await idbAll('financiers')).length;
          const res=await finMigrateStringKeys(
            [{id:9102,name:'رقمي مختلف',code:'F9102',createdAt:1},{id:'9102',name:'نصي',code:'F9102b',createdAt:2}],[],[]);
          out.conflictToast=String((document.getElementById('toast')||{}).textContent||'');
          out.moved=res.moved;
          out.conflicts=res.conflicts.length;
          out.dbSame=((await idbAll('financiers')).length)===beforeN;
          return out;`);
        ctx.check('the cache carries the id as a string and the stored key was rewritten once', r.cacheType === 'string' && r.storedType === 'string', JSON.stringify({ cache: r.cacheType, stored: r.storedType }));
        ctx.check('the profit total is 1,500 and the deposit is found, not zero', r.profit === 1500 && r.txN === 1, JSON.stringify({ profit: r.profit, tx: r.txN }));
        ctx.check('the printed statement names the financier, prints the deposit and the settlement profit 1,500',
          r.stmtHasFin && r.stmtTx && r.stmtProfit === 1500, JSON.stringify({ fin: r.stmtHasFin, tx: r.stmtTx, profit: r.stmtProfit }));
        ctx.check('loading again moves nothing and leaves one row under a string key',
          r.stillOne === true && r.allStrings === true, JSON.stringify({ one: r.stillOne, strings: r.allStrings }));
        ctx.check('a correction line lands and prints, with two transactions found', r.corrShown === true && r.txAfterCorr === 2, JSON.stringify({ shown: r.corrShown, tx: r.txAfterCorr }));
        ctx.check('delete removes the financier with its transactions and settlements',
          r.leftFin === 0 && r.leftTx === 0 && r.leftSet === 0, JSON.stringify({ fin: r.leftFin, tx: r.leftTx, set: r.leftSet }));
        ctx.check('a cache holding numeric ids still computes the profit total, because the comparison is textual',
          r.rawType === 'number' && r.rawProfit === 800, JSON.stringify({ type: r.rawType, profit: r.rawProfit }));
        ctx.check('a numeric and a string key that both exist are named in a toast and nothing is written',
          /9102/.test(r.conflictToast) && r.moved === 0 && r.conflicts === 1 && r.dbSame === true,
          JSON.stringify({ toast: r.conflictToast.slice(0, 160), moved: r.moved, conflicts: r.conflicts, same: r.dbSame }));
        return r;
      },
    },
    {
      id: 'RV4', group: 'RV',
      title: 'R-015: a withdrawal above the balance and a payout above accrued profit are refused unless a written reason is typed, a negative rate or manual amount is refused outright, the funding window is checked, and a negative balance reads as owed to the shop',
      run: async ctx => {
        const r = await ctx.app.run(`
          ${NORM}
          const out={};
          const fid=9201;
          await idbPut('financiers',{id:fid,name:'ممول سقوف',code:'F9201',phone:'',address:'',fundStart:'2026-01-01',fundEnd:'',statusOverride:'',createdAt:1000});
          await idbPut('finTransactions',{id:'f9201-d',finId:fid,type:'deposit',amount:50000,date:'2026-01-02',notes:'',createdAt:1000});
          await finLoadAll();
          const toast=()=>String((document.getElementById('toast')||{}).textContent||'').replace(/\\s+/g,' ');
          const tx=async(type,date,amount,reason)=>{
            document.getElementById('finTxFinId').value=String(fid);
            document.getElementById('finTxId').value='';
            document.getElementById('finTxType').value=type;
            document.getElementById('finTxDate').value=date;
            document.getElementById('finTxAmount').value=String(amount);
            document.getElementById('finTxSign').value='1';
            document.getElementById('finTxNotes').value='';
            document.getElementById('finTxReason').value=reason||'';
            await saveFinTx();
            return { said: toast(), n: FIN.transactions.filter(t=>String(t.finId)===String(fid)).length };
          };
          out.w1=await tx('withdraw','2026-02-01',80000,'');
          out.w2=await tx('withdraw','2026-02-01',80000,'اتفاق سحب زائد');
          const saved=FIN.transactions.filter(t=>String(t.finId)===String(fid)).pop()||{};
          out.savedNotes=String(saved.notes||'');
          out.balance=finSummary(fid).balance;
          out.status=finStatus(FIN.financiers.find(f=>String(f.id)===String(fid)));
          out.p1=await tx('profit_paid','2026-02-05',20000,'');
          openFinSettleModal(String(fid));
          document.getElementById('finSettleMethod').value='annual_rate';
          document.getElementById('finSettlePct').value='-10';
          document.getElementById('finSettleFrom').value='2026-01-01';
          document.getElementById('finSettleTo').value='2026-02-28';
          const nSet0=FIN.settlements.length;
          await confirmFinSettle();
          out.negPct=toast();
          out.negPctSaved=FIN.settlements.length-nSet0;
          document.getElementById('finSettleMethod').value='manual';
          document.getElementById('finSettlePct').value='0';   // the rate guard must not answer for the manual field
          document.getElementById('finSettleManualVal').value='-5000';
          await confirmFinSettle();
          out.negManual=toast();
          out.negManualSaved=FIN.settlements.length-nSet0;
          document.getElementById('finId').value='';
          document.getElementById('finName').value='ممول نافذة';
          document.getElementById('finStart').value='2026-12-01';
          document.getElementById('finEnd').value='2026-01-01';
          await saveFinancier();
          out.window=toast();
          out.windowSaved=FIN.financiers.some(f=>f.name==='ممول نافذة');
          out.future=await tx('deposit',new Date(Date.now()+400*864e5).toISOString().slice(0,10),1000,'');
          return out;`);
        ctx.check('a withdrawal above the balance is refused and the message names the balance',
          /أكبر من رصيد الممول/.test(r.w1.said) && r.w1.n === 1, JSON.stringify(r.w1));
        ctx.check('the same withdrawal with a written reason saves, and the reason is stored on the movement',
          r.w2.n === 2 && /سبب تجاوز السقف: اتفاق سحب زائد/.test(r.savedNotes), JSON.stringify({ n: r.w2.n, notes: r.savedNotes }));
        ctx.check('the balance is now -30,000 and the financier reads as owed to the shop, not closed',
          r.balance === -30000 && r.status === 'مدين للمحل', JSON.stringify({ bal: r.balance, status: r.status }));
        ctx.check('a profit payout above accrued unpaid profit is refused',
          /صرف الربح يتجاوز المستحق 0 بلا سبب مكتوب/.test(r.p1.said) && r.p1.n === 2, JSON.stringify(r.p1));
        ctx.check('a negative rate is refused and no settlement is written',
          /لا تكون سالبة/.test(r.negPct) && r.negPctSaved === 0, JSON.stringify({ said: r.negPct, n: r.negPctSaved }));
        ctx.check('a negative manual amount is refused and no settlement is written',
          /لا يكون سالبًا/.test(r.negManual) && r.negManualSaved === 0, JSON.stringify({ said: r.negManual, n: r.negManualSaved }));
        ctx.check('a funding window that ends before it starts is refused and nothing is saved',
          /قبل بدايته/.test(r.window) && r.windowSaved === false, JSON.stringify({ said: r.window, saved: r.windowSaved }));
        ctx.check('a deposit dated in the future is refused',
          /في المستقبل/.test(r.future.said) && r.future.n === 2, JSON.stringify(r.future));
        return r;
      },
    },
    {
      id: 'RV5', group: 'RV',
      title: 'R-016: time_weighted and final_balance compute inside the chosen period, store it, and a movement after the period changes nothing; a movement inside an approved settlement prints a correction line for every method',
      run: async ctx => {
        const r = await ctx.app.run(`
          ${NORM}
          const out={};
          const num = s => { const t=ascii(s).replace(/[^0-9.\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          const fid=9202;
          await idbPut('financiers',{id:fid,name:'ممول فترة',code:'F9202',phone:'',address:'',fundStart:'2026-01-01',fundEnd:'',statusOverride:'',createdAt:1000});
          await idbPut('finTransactions',{id:'f9202-d',finId:fid,type:'deposit',amount:100000,date:'2026-01-01',notes:'',createdAt:1000});
          // the later movements exist BEFORE the settlement, so a method that computes to today cannot
          // accidentally land on the right figure
          await idbPut('finTransactions',{id:'f9202-j',finId:fid,type:'deposit',amount:100000,date:'2026-07-15',notes:'',createdAt:2000});
          await idbPut('finTransactions',{id:'f9202-s',finId:fid,type:'deposit',amount:50000,date:'2026-09-20',notes:'',createdAt:3000});
          await finLoadAll();
          pwGateOpen('set'); document.getElementById('pwGateAdmin').value='1234'; document.getElementById('pwGate1').value='shop-2026'; document.getElementById('pwGate2').value='shop-2026'; await pwGateSubmit();
          out.todayBalance=finPrincipalAt(fid, td());
          const rc=window.confirm; window.confirm=()=>true;
          const settle=async(method,from,to,pct)=>{
            openFinSettleModal(String(fid));
            document.getElementById('finSettleMethod').value=method;
            document.getElementById('finSettlePct').value=String(pct);
            document.getElementById('finSettleManualVal').value='0';
            document.getElementById('finSettleFrom').value=from;
            document.getElementById('finSettleTo').value=to;
            const n0=FIN.settlements.length;
            await confirmFinSettle();
            return FIN.settlements.length>n0?FIN.settlements[FIN.settlements.length-1]:null;
          };
          const s1=await settle('time_weighted','2026-01-01','2026-06-30',10);
          out.twProfit=s1?n2(s1.profitDue):null;
          out.twFrom=s1?String(s1.periodFrom||''):''; out.twTo=s1?String(s1.periodTo||''):'';
          const s1b=FIN.settlements.find(x=>x.id===(s1||{}).id)||{};
          out.twProfitAfter=n2(s1b.profitDue);
          out.twDrift=finSettleDrift(s1b,fid);
          const s2=await settle('final_balance','2026-08-01','2026-08-31',10);
          out.fbProfit=s2?n2(s2.profitDue):null;
          out.fbFrom=s2?String(s2.periodFrom||''):''; out.fbTo=s2?String(s2.periodTo||''):'';
          const s2b=FIN.settlements.find(x=>x.id===(s2||{}).id)||{};
          out.fbProfitAfter=n2(s2b.profitDue);
          out.fbDrift=finSettleDrift(s2b,fid);
          const aug=FIN.transactions.find(t=>t.id==='f9202-j')||{};
          await idbPut('finTransactions',Object.assign({},aug,{amount:50000}));
          await finLoadAll();
          const s2c=FIN.settlements.find(x=>x.id===(s2||{}).id)||{};
          out.fbDriftAfterHalf=finSettleDrift(s2c,fid);
          out.twTotalDue=n2(s1b.totalDue);
          out.twLater=n2(s1b.laterPrincipal);
          const ro=window.prOpen;
          const cap=[]; window.prOpen=job=>cap.push(String((job&&job.bodyHtml)||'')); printFinStatement(String(fid)); window.prOpen=ro;
          const plain=ascii(cap.join(' ').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ');
          out.printLater=/حركات بعد الفترة/.test(plain);
          out.printDue=num((plain.match(/الإجمالي المستحق وقتها[^0-9]*([0-9][0-9.,]*)/)||[])[1]||'');
          await idbPut('finSettlements',{id:'f9202-old',finId:fid,date:'2026-03-31',method:'manual',companyProfitPct:0,
            profitDue:1000,accruedTotal:1000,previouslyPaidProfit:0,netProfitRemaining:1000,totalDue:101000,createdAt:4000});
          await finLoadAll();
          const cap2=[]; window.prOpen=job=>cap2.push(String((job&&job.bodyHtml)||'')); printFinStatement(String(fid)); window.prOpen=ro;
          const plain2=ascii(cap2.join(' ').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ');
          out.oldLabel=/الفترة غير مسجّلة/.test(plain2);
          openFinTxModal(String(fid));
          const rowEl=()=>document.getElementById('finTxReasonRow');
          document.getElementById('finTxType').value='withdraw';
          document.getElementById('finTxAmount').value='1000';
          finTxReasonToggle();
          out.reasonHiddenSmall=rowEl().style.display==='none';
          document.getElementById('finTxAmount').value='900000';
          finTxReasonToggle();
          out.reasonShownBig=rowEl().style.display!=='none';
          closeModal('finTxModal');
          window.confirm=rc;
          return out;`);
        ctx.check('time_weighted settles 10,000 for Jan-Jun on a 100,000 deposit held throughout, with 250,000 in the account today',
          r.twProfit === 10000 && r.todayBalance === 250000, JSON.stringify({ profit: r.twProfit, today: r.todayBalance }));
        ctx.check('and stores the period it was computed on',
          r.twFrom === '2026-01-01' && r.twTo === '2026-06-30', JSON.stringify({ from: r.twFrom, to: r.twTo }));
        ctx.check('later deposits leave that approved profit at 10,000, with no correction line',
          r.twProfitAfter === 10000 && r.twDrift === null, JSON.stringify({ profit: r.twProfitAfter, drift: r.twDrift }));
        ctx.check('final_balance settles 20,000 on the 200,000 held at the end of August, and stores its period',
          r.fbProfit === 20000 && r.fbFrom === '2026-08-01' && r.fbTo === '2026-08-31',
          JSON.stringify({ profit: r.fbProfit, from: r.fbFrom, to: r.fbTo }));
        ctx.check('later movements leave it at 20,000 with no correction line',
          r.fbProfitAfter === 20000 && r.fbDrift === null, JSON.stringify({ profit: r.fbProfitAfter, drift: r.fbDrift }));
        ctx.check('the stored total due is the period-end figure (110,000), with the later 150,000 as its own number',
          r.twTotalDue === 110000 && r.twLater === 150000, JSON.stringify({ due: r.twTotalDue, later: r.twLater }));
        ctx.check('the printed statement says the same, naming the movements after the period',
          r.printLater === true && r.printDue === 110000, JSON.stringify({ later: r.printLater, due: r.printDue }));
        ctx.check('a settlement stored without a period is labelled «الفترة غير مسجّلة» rather than given an invented one',
          r.oldLabel === true, String(r.oldLabel));
        ctx.check('the reason field stays hidden until a ceiling is crossed',
          r.reasonHiddenSmall === true && r.reasonShownBig === true,
          JSON.stringify({ hidden: r.reasonHiddenSmall, shown: r.reasonShownBig }));
        ctx.check('halving a movement inside the approved August period does produce a correction line',
          r.fbDriftAfterHalf && r.fbDriftAfterHalf.was === 20000 && r.fbDriftAfterHalf.now === 15000,
          JSON.stringify(r.fbDriftAfterHalf));
        return r;
      },
    },
  ];
}
