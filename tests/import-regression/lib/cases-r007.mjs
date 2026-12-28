// cases-r007.mjs — R-007 (Muse G-01): on the items statement an adjustment recorded as an
// increase was subtracted exactly like a deduction, so both kinds printed the same figure.
// The statement is driven through the shop's own screens: an invoice, a return, an adjustment
// typed on the adjustment page, then the statement printed from the reports page.
export function itemsStatementCases() {
  return [
    {
      id: 'RS1', group: 'RS',
      title: 'R-007: an increase adjustment adds to the closing balance and a deduction subtracts (1,050 against 950 on the same sale), while the items net stays 1,000',
      run: async ctx => {
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          // two clients with no history of their own, so the period holds only this case's sale and return
          for (const [id,name] of [[9901,'عميل كشف أ R-007'],[9902,'عميل كشف ب R-007']]) {
            await idbPut('clients',{id,name,phone:'',address:'',delegateId:null,route:'',notes:'',settlementMonths:[],createdAt:1});
          }
          C.clients=await idbAll('clients');
          const clA=C.clients.find(c=>c.id===9901), clB=C.clients.find(c=>c.id===9902);
          const P={id:9971,name:'صنف كشف R-007'};
          await idbPut('products',{id:P.id,name:P.name,itemType:'مغذي',unit:'',price:100,costPrice:60,stock:0,notes:'',createdAt:P.id});
          C.products=await idbAll('products');
          // one sale of 10 units at 100 = 1000 for each client, so the period holds a single known figure
          const saleAndReturn=async cl=>{
            go('invoice');
            document.getElementById('invClId').value=String(cl.id);
            document.getElementById('invClSearch').value=cl.name;
            document.getElementById('invDate').value='2026-12-05';
            document.getElementById('invDl').value='';
            document.getElementById('invPaidIn').value='0';
            document.getElementById('invRefNum').value='R-007';
            document.getElementById('invRows').innerHTML=''; rowCnt=0;
            addRow(P.id,P.name,'10','100','مغذي');
            await saveInvoice();
            await proceedZeroPay();
          };
          const adjust=async(cl,kind,amount)=>{
            go('adjustment');
            document.getElementById('adjClId').value=String(cl.id);
            document.getElementById('adjDl').value='';
            document.getElementById('adjDate').value='2026-12-07';
            document.getElementById('adjAmount').value=String(amount);
            document.getElementById('adjKind').value=kind;
            document.getElementById('adjReason').value='تسوية اتفاق R-007';
            await saveAdjustment();
            await new Promise(r=>setTimeout(r,60));
          };
          const statement=async cl=>{
            go('reports');
            document.getElementById('rSplitClId').value=String(cl.id);
            document.getElementById('rSplitDl').value='';
            document.getElementById('rSplitFrom').value='2026-12-01';
            document.getElementById('rSplitTo').value='2026-12-31';
            document.getElementById('rSplitDiscount').value='';
            await genSplitRep();
            const pageText=String((document.getElementById('rSplitOut')||{}).textContent||'').replace(/\\s+/g,' ').trim();
            // owner short-labels: split sheet prints items net only (no ledger
            // cards/bridge); closing + adjustment sign are read on the summary
            // statement for the same client/period, same ledger.
            const itemsNet=numTxt((pageText.match(/صافي مبيعات الفترة بعد خصم افتراضي [٠-٩0-9]+% على المغذي فقط = ([٠-٩٫٬.,]+) جنيه/)||[])[1]||'');
            go('statement');
            document.getElementById('stmType').value='summary';
            document.getElementById('stmClId').value=String(cl.id);
            document.getElementById('stmFrom').value='2026-12-01';
            document.getElementById('stmTo').value='2026-12-31';
            await showStatement();
            const stmText=String((document.getElementById('stmContent')||{}).textContent||'').replace(/\\s+/g,' ').trim();
            const closing=numTxt((stmText.match(/الرصيد الختامي\s*([٠-٩٫٬.,]+) جنيه/)||[])[1]||'');
            return { total: closing, itemsNet, blockText: pageText, pageText, stmText };
          };
          await saleAndReturn(clA);
          await saleAndReturn(clB);
          const base = await statement(clA);          // 1,000 sold, no adjustment
          await adjust(clA,'increase',50);
          const inc = await statement(clA);           // the same period, one increase of 50
          await adjust(clB,'deduct',50);
          const dec = await statement(clB);           // the same period, one deduction of 50
          const adjA=(await idbAll('adjustments')).filter(a=>a.clientId===clA.id);
          const adjB=(await idbAll('adjustments')).filter(a=>a.clientId===clB.id);
          return { base, inc, dec,
                   kinds: { a: adjA.map(a=>a.kind+':'+a.amount), b: adjB.map(a=>a.kind+':'+a.amount) } };
        `);

        ctx.check('the period with no adjustment closes at 1,000.00, the sale alone, items net 1,000',
          r.base.total === 1000 && r.base.itemsNet === 1000, JSON.stringify({ base: r.base.total, itemsNet: r.base.itemsNet, text: r.base.pageText.slice(0, 200) }));
        ctx.check('the adjustment was stored as an increase of 50', JSON.stringify(r.kinds.a) === JSON.stringify(['increase:50']), JSON.stringify(r.kinds.a));
        ctx.check('an increase of 50 closes at 1,050.00, so it adds instead of subtracting, items net unchanged',
          r.inc.total === 1050 && r.inc.itemsNet === 1000, JSON.stringify({ inc: r.inc.total, itemsNet: r.inc.itemsNet, text: r.inc.pageText.slice(0, 240) }));
        ctx.check('the adjustment was stored as a deduction of 50', JSON.stringify(r.kinds.b) === JSON.stringify(['deduct:50']), JSON.stringify(r.kinds.b));
        ctx.check('a deduction of 50 closes at 950.00, items net unchanged', r.dec.total === 950 && r.dec.itemsNet === 1000, JSON.stringify({ dec: r.dec.total, itemsNet: r.dec.itemsNet, text: r.dec.pageText.slice(0, 240) }));
        ctx.check('the two kinds are 100.00 apart on the same period, twice the 50 adjustment',
          r.inc.total !== null && r.dec.total !== null && (r.inc.total - r.dec.total) === 100,
          JSON.stringify({ inc: r.inc.total, dec: r.dec.total }));
        ctx.check('the summary statement names the increase of 50 as a debit-side زيادات تسوية line',
          /زيادات تسوية.*٥٠٫٠٠/.test(r.inc.stmText) && r.inc.total===1050, r.inc.stmText.slice(0, 400));
        ctx.check('and the deduction of 50 as a credit-side خصومات تسوية line',
          /خصومات تسوية.*٥٠٫٠٠/.test(r.dec.stmText) && r.dec.total===950, r.dec.stmText.slice(0, 400));
        ctx.check('the items figure is named a hypothetical period net after discount only, not a balance',
          /صافي مبيعات الفترة بعد خصم افتراضي/.test(r.inc.blockText) && /\(غير مُرحَّل\)/.test(r.inc.blockText), r.inc.blockText.slice(0, 400));
        ctx.check('owner order: إجمالي المغذي, نسبة الخصم, بعد الخصم, الحشري والفطري, الإجمالي النهائي = 1000',
          /إجمالي المغذي:\s*١٬٠٠٠٫٠٠.*نسبة الخصم على المغذي:\s*0%.*إجمالي المغذي بعد الخصم:\s*١٬٠٠٠٫٠٠.*الحشري والفطري:\s*٠٫٠٠.*الإجمالي النهائي:\s*١٬٠٠٠٫٠٠/.test(r.inc.blockText), r.inc.blockText.slice(0, 500));
        return { base: r.base.total, inc: r.inc.total, dec: r.dec.total, kinds: r.kinds };
      },
    },
  ];
}
