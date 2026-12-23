// cases-frozen.mjs — one frozen client walked through every November report, in one case.
// The owner's rule (16 Dec): a period or activity report carries a frozen client's figures and marks him by
// name and amount; a current-position report leaves him out of the total and names the exclusion. Seven
// reports each looking right on its own is what let best sellers, daily and monthly go quiet; one case that
// walks the same client through all of them is what catches the next one.
const NAME = 'عميل مجمد T175';

export function frozenReportCases() {
  return [
    {
      id: 'T175', group: 'T',
      title: 'R-008: one frozen client through every November report — each period report carries his figures and marks him by name and amount, and the balance report leaves him out of the total and names him',
      run: async ctx => {
        // 800 sold to the frozen client, 300 collected, 100 returned; a second, ordinary client with 200 sold.
        await ctx.app.run(`
          await idbPut('delegates',{ id:9971, name:'مندوب T175', phone:'', commRate:5, route:'' });
          await idbPut('products',{ id:9980, name:'صنف T175', itemType:'مغذي', price:100, cost:60, qty:0 });
          await idbPut('clients',{ id:9981, name:'${NAME}', phone:'', address:'', delegateId:9971, route:'خط T175', notes:'', settlementMonths:[], createdAt:1,
            blacklisted:true, blacklistReason:'قرار المالك — تجميد الرصيد', blacklistedAt:'2026-11-01' });
          await idbPut('clients',{ id:9982, name:'عميل عادي T175', phone:'', address:'', delegateId:9971, route:'خط T175', notes:'', settlementMonths:[], createdAt:1 });
          await idbPut('invoices',{ id:'inv-t175-fr', num:99711, refNum:'', date:'2026-11-05', clientId:9981, delegateId:9971, route:'خط T175',
            net:800, paid:300, remain:500, createdAt:1,
            items:[{ prodId:9980, prodName:'صنف T175', itemType:'مغذي', qty:8, price:100, total:800, cost:60, itemIndex:0 }] });
          await idbPut('invoices',{ id:'inv-t175-ok', num:99712, refNum:'', date:'2026-11-05', clientId:9982, delegateId:9971, route:'خط T175',
            net:200, paid:0, remain:200, createdAt:2,
            items:[{ prodId:9980, prodName:'صنف T175', itemType:'مغذي', qty:2, price:100, total:200, cost:60, itemIndex:0 }] });
          await idbPut('returns',{ id:'ret-t175-fr', num:99713, date:'2026-11-06', clientId:9981, delegateId:9971, route:'خط T175', total:100, reason:'تالف', createdAt:3,
            items:[{ prodId:9980, prodName:'صنف T175', itemType:'مغذي', qty:1, price:100, total:100, cost:60, itemIndex:0, invoiceId:'inv-t175-fr' }] });
          C.delegates=await idbAll('delegates'); C.products=await idbAll('products'); C.clients=await idbAll('clients');
          C.invoices=await idbAll('invoices'); C.returns=await idbAll('returns');
          await rebuildAllBalances();
          return { ok:true };
        `);

        const r = await ctx.app.run(`
          const txt = el => el ? String(el.textContent||'').replace(/\\s+/g,' ') : '';
          const marks = id => { const box=document.getElementById(id); if(!box) return [];
            return [...box.querySelectorAll('.bl-mark')].map(txt); };
          const rule  = id => { const box=document.getElementById(id); if(!box) return '';
            const e=box.querySelector('.bl-rule'); return txt(e); };
          const num = s => { const t=String(s||'').replace(/[\\u0660-\\u0669]/g, d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          const cellNum = (id, label) => { const box=document.getElementById(id); if(!box) return null;
            const ths=[...box.querySelectorAll('thead th')].map(th=>txt(th));
            const i=ths.indexOf(label); if(i<0) return null;
            const tr=[...box.querySelectorAll('tbody tr')].find(t=>txt(t).includes('صنف T175'));
            if(!tr) return null; const tds=[...tr.querySelectorAll('td')]; return tds[i]?num(txt(tds[i])):null; };
          const cardNum = (id, label) => { const box=document.getElementById(id); if(!box) return null;
            const d=[...box.querySelectorAll('div')].find(x=>txt(x)===label);
            return d&&d.nextElementSibling ? num(txt(d.nextElementSibling)) : null; };
          const totalRow = id => { const box=document.getElementById(id); if(!box) return '';
            const tf=box.querySelector('tfoot tr'); return txt(tf); };
          go('reports');

          // ── profit (أرباح الأصناف): 280 on the frozen client's lines, 80 on the ordinary one
          document.getElementById('rProfitFrom').value='2026-11-01';
          document.getElementById('rProfitTo').value='2026-11-30';
          await genProfitRep();
          const profit={ marks:marks('rProfitOut'), rule:rule('rProfitOut'), total:num(txt(document.getElementById('rProfitTotal'))) };

          // ── returns: his 100 return is in the report and named
          document.getElementById('rRetFrom').value='2026-11-01';
          document.getElementById('rRetTo').value='2026-11-30';
          await genReturnsRep();
          const rets={ marks:marks('rRetOut'), rule:rule('rRetOut'), head:txt(document.getElementById('rRetOut').querySelector('div')) };

          // ── best sellers: his 800 is inside the product's 1,000 and the page names him
          document.getElementById('rBsFrom').value='2026-11-01';
          document.getElementById('rBsTo').value='2026-11-30';
          await genBs();
          const bs={ marks:marks('rBsOut'), rule:rule('rBsOut'), productTotal:cellNum('rBsOut','إجمالي المبيعات') };

          // ── daily, 5 Nov: 800 + 200 on the day
          document.getElementById('rDailyDate').value='2026-11-05';
          await genDaily();
          const daily={ marks:marks('rDailyOut'), rule:rule('rDailyOut'), sales:cardNum('rDailyOut','إجمالي المبيعات'), title:txt(document.getElementById('rDailyOut').querySelector('div')) };

          // ── monthly, Nov: 1,000 sold, 100 returned
          document.getElementById('rMonthFrom').value='2026-11';
          document.getElementById('rMonthTo').value='2026-11';
          await genMonthly();
          const monthly={ marks:marks('rMonthOut'), rule:rule('rMonthOut'), sales:cardNum('rMonthOut','إجمالي المبيعات'), net:cardNum('rMonthOut','صافي المبيعات'), title:txt(document.getElementById('rMonthOut').querySelector('div')) };

          // ── items: his own statement by items still prints, and says he is frozen
          document.getElementById('rSplitClSearch').value='${NAME}';
          document.getElementById('rSplitClId').value='9981';
          document.getElementById('rSplitFrom').value='2026-11-01';
          document.getElementById('rSplitTo').value='2026-11-30';
          await genSplitRep();
          const items={ marks:marks('rSplitOut'), head:txt(document.getElementById('rSplitOut')) };

          // ── delegates: today this report leaves him out and names him (owner ruling pending on the commission)
          document.getElementById('rDlFrom').value='2026-11-01';
          document.getElementById('rDlTo').value='2026-11-30';
          document.getElementById('rDlSel').value='9971';
          await genDlRep();
          const dlBox=document.getElementById('rDlOut');
          const dlHead=[...dlBox.querySelectorAll('thead th')].map(txt);
          const dlRow=[...dlBox.querySelectorAll('tbody tr')].find(t=>txt(t).includes('مندوب T175'))||null;
          const dlCell=(label)=>{ if(!dlRow) return null; const i=dlHead.indexOf(label); if(i<0) return null;
            const tds=[...dlRow.querySelectorAll('td')]; return tds[i]?num(txt(tds[i])):null; };
          const delegates={ html:txt(dlBox), total:totalRow('rDlOut'), marks:marks('rDlOut'),
                            collections:dlCell('التحصيلات الفعلية'), sales:dlCell('إجمالي المبيعات'), commission:dlCell('العمولة المستحقة') };

          // ── balance: current position, so he is out of the total and named with his 500
          document.getElementById('rBalFrom').value='2026-11-01';
          document.getElementById('rBalTo').value='2026-11-30';
          await genBalance();
          const bal={ html:txt(document.getElementById('rBalOut')), total:totalRow('rBalOut') };
          return { profit, rets, bs, daily, monthly, items, delegates, bal };
        `);

        const hasMark = (m, amount) => (m || []).some(t => t.includes(NAME) && (amount === null || String(t).includes(amount)));

        // profit — the mark names him and his profit, and the total includes it: 280 + 80
        ctx.check('profit report marks the frozen client by name and his 320 of profit on his lines', hasMark(r.profit.marks, '٣٢٠'), JSON.stringify({ marks: r.profit.marks }));
        ctx.check('profit report total includes his 280 (360.00 in all)', r.profit.total === 360, JSON.stringify({ total: r.profit.total }));
        ctx.check('profit report states the rule it follows', /قاعدة القائمة السوداء/.test(r.profit.rule), JSON.stringify({ rule: r.profit.rule }));

        // returns — his 100 return stays and is named
        ctx.check('returns report marks the frozen client by name and his 100 return', hasMark(r.rets.marks, '١٠٠'), JSON.stringify({ marks: r.rets.marks }));
        ctx.check('returns report total still counts his return', /١٠٠/.test(r.rets.head), JSON.stringify({ head: r.rets.head }));

        // best sellers — his 800 sits inside the product's 1,000, and the page says whose it is
        ctx.check('best sellers marks the frozen client by name and his 700 net (800 sold less 100 returned)', hasMark(r.bs.marks, '٧٠٠'), JSON.stringify({ marks: r.bs.marks }));
        ctx.check('best sellers product total includes his 800 (1,000.00 in all)', r.bs.productTotal === 1000, JSON.stringify({ productTotal: r.bs.productTotal }));

        // daily — the day carries both invoices, and he is marked
        ctx.check('daily report marks the frozen client by name and amount', hasMark(r.daily.marks, '٨٠٠') || hasMark(r.daily.marks), JSON.stringify({ marks: r.daily.marks }));
        ctx.check('daily report sales include his 800 (1,000.00 on 5 Nov)', r.daily.sales === 1000, JSON.stringify({ sales: r.daily.sales }));
        ctx.check('daily report no longer claims to leave the blacklist out of its figures', !/بدون القائمة السوداء/.test(r.daily.title), JSON.stringify({ title: r.daily.title.slice(0, 120) }));

        // monthly — same figures over the month
        ctx.check('monthly report marks the frozen client by name and his 700 net for the month', hasMark(r.monthly.marks, '٧٠٠'), JSON.stringify({ marks: r.monthly.marks }));
        ctx.check('monthly report sales include his 800 (1,000.00 for November)', r.monthly.sales === 1000, JSON.stringify({ sales: r.monthly.sales }));
        ctx.check('monthly report net sales are 900.00 - his sale less his 100 return', r.monthly.net === 900, JSON.stringify({ net: r.monthly.net }));
        ctx.check('monthly report no longer claims to leave the blacklist out of its figures', !/بدون القائمة السوداء/.test(r.monthly.title), JSON.stringify({ title: r.monthly.title.slice(0, 120) }));

        // items — his own statement prints in full and says he is frozen
        ctx.check('items statement prints the frozen client and marks him', hasMark(r.items.marks, null), JSON.stringify({ marks: r.items.marks }));
        ctx.check('items statement still carries his 800 sale', /٨٠٠/.test(r.items.head), JSON.stringify({ head: r.items.head.slice(0, 200) }));

        // delegates — his sales and collections are in the row and the total, the commission is not, and the
        // page prints the commission it left out instead of letting the column be quietly smaller
        ctx.check('delegates report marks the frozen client by name and his 800 sales', hasMark(r.delegates.marks, '٨٠٠'), JSON.stringify({ marks: r.delegates.marks }));
        ctx.check('delegates report total includes his 800 (1,000.00 sold by that delegate)', /١٬٠٠٠/.test(r.delegates.total), JSON.stringify({ total: r.delegates.total }));
        ctx.check('delegates report prints the commission it did not charge: 15.00 on his 300 collected', /عمولات غير محسوبة/.test(r.delegates.html) && /١٥/.test(r.delegates.html), JSON.stringify({ html: r.delegates.html.slice(-320) }));
        // D2-REPORT: the collections column is on the same basis as the sales column - his 300 is in it, and the
        // commission column is the only one that leaves him out, which the named line discloses.
        ctx.check('delegates report collections include his 300, so the row adds up against the book', r.delegates.collections === 300, JSON.stringify({ collections: r.delegates.collections, html: r.delegates.html.slice(0, 260) }));

        // balance — current position: he is out of the total and named with his 500
        ctx.check('balance report names the frozen client as excluded, with his 400 closing balance', r.bal.html.includes(NAME) && /٤٠٠/.test(r.bal.html), JSON.stringify({ total: r.bal.total }));
        ctx.check('balance report total is the ordinary client\'s 200, without his 500', /٢٠٠/.test(r.bal.total), JSON.stringify({ total: r.bal.total }));

        return { profit: r.profit, rets: r.rets, bs: r.bs, daily: r.daily, monthly: r.monthly, items: r.items, delegates: r.delegates.total, bal: r.bal.total };
      },
    },
    {
      id: 'T176', group: 'T',
      title: 'R-014: the freeze panel prints the frozen balance with its date, today\'s balance beside it, and the difference between them - so a balance that moved after the freeze is visible, not silently one number',
      run: async ctx => {
        await ctx.app.run(`
          await idbPut('clients',{ id:9985, name:'عميل تجميد T176', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 });
          await idbPut('invoices',{ id:'t176-a', num:99851, refNum:'', date:'2026-11-01', clientId:9985, delegateId:null, route:'', net:500, paid:0, remain:500, createdAt:1,
            items:[{ prodId:0, prodName:'صنف T176', itemType:'', qty:1, price:500, total:500, cost:200, itemIndex:0 }] });
          C.clients=await idbAll('clients'); C.invoices=await idbAll('invoices');
          await rebuildClientBAL(9985);
          return { ok:true };
        `);
        const r = await ctx.app.run(`
          const real=window.confirm; window.confirm=()=>true;
          document.getElementById('blClId').value='9985';
          document.getElementById('blReason').value='قرار المالك — تجميد الرصيد';
          await addToBlacklist();
          window.confirm=real;
          // the balance moves after the freeze: a second invoice lands on the same client
          await idbPut('invoices',{ id:'t176-b', num:99852, refNum:'', date:'2026-11-20', clientId:9985, delegateId:null, route:'', net:200, paid:0, remain:200, createdAt:2,
            items:[{ prodId:0, prodName:'صنف T176', itemType:'', qty:1, price:200, total:200, cost:80, itemIndex:0 }] });
          C.invoices=await idbAll('invoices');
          await rebuildClientBAL(9985);
          renderBlacklist();
          const tr=[...document.querySelectorAll('#blTbody tr')].find(t=>String(t.textContent||'').includes('عميل تجميد T176'));
          const txt=el=>el?String(el.textContent||'').replace(/\\s+/g,' ').trim():'';
          const num=s=>{const t=String(s||'').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g,'.').replace(/[^0-9.\-]/g,'');const v=Number(t);return isFinite(v)?v:null;};
          return {
            row: txt(tr),
            frozen: tr?num(txt(tr.querySelector('.bl-frozen'))):null,
            diff: tr?num(txt(tr.querySelector('.bl-diff'))):null,
            diffText: tr?txt(tr.querySelector('.bl-diff')):'',
            today: tr?num(txt(tr.querySelector('.bl-today'))):null,
            hasDate: tr?/الرصيد وقت التجميد/.test(txt(tr)) && /20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]/.test(txt(tr)):false,
          };
        `);
        ctx.check('the panel shows the balance at the moment of the freeze, 500.00, with its date', r.frozen === 500 && r.hasDate, JSON.stringify({ frozen: r.frozen, hasDate: r.hasDate, row: r.row }));
        ctx.check('it shows today\'s balance beside it, 700.00', r.today === 700, JSON.stringify({ today: r.today }));
        ctx.check('and the difference between them: 200.00, printed as «الفرق»', r.diff === 200 && /الفرق/.test(r.diffText), JSON.stringify({ diff: r.diff, diffText: r.diffText }));
        return r;
      },
    },
    {
      id: 'T177', group: 'T',
      title: 'N-04: two returns typed one after the other in the same form are two documents - the second save never overwrites the first, and the form is detached from what it just saved',
      run: async ctx => {
        await ctx.app.run(`
          // a return line now needs a registered product (prodId 0 is refused) and the
          // client carries his delegate, as a new client must
          await idbPut('delegates',{ id:9986, name:'مندوب N-04', phone:'', commRate:5, route:'' });
          await idbPut('products',{ id:9985, name:'صنف N-04', itemType:'مغذي', price:100, qty:0 });
          await idbPut('clients',{ id:9987, name:'عميل مرتجعين N-04', phone:'', address:'', delegateId:9986, route:'', notes:'', settlementMonths:[], createdAt:1 });
          await idbPut('invoices',{ id:'t177-inv', num:99871, refNum:'', date:'2026-12-01', clientId:9987, delegateId:9986, route:'', net:500, paid:500, remain:0, createdAt:1,
            items:[{ prodId:9985, prodName:'صنف N-04', itemType:'مغذي', qty:5, price:100, total:500, itemIndex:0 }] });
          C.delegates=await idbAll('delegates'); C.products=await idbAll('products');
          C.clients=await idbAll('clients'); C.invoices=await idbAll('invoices');
          await rebuildClientBAL(9987);
          return { ok:true };
        `);
        const r = await ctx.app.run(`
          const fill=(qty,price)=>{
            document.getElementById('retClId').value='9987';
            document.getElementById('retClSearch').value='عميل مرتجعين N-04';
            document.getElementById('retDate').value='2026-12-02';
            refreshAllDDs(); document.getElementById('retDl').value='9986';
            document.getElementById('retReason').value='مرتجع N-04';
            document.getElementById('retRows').innerHTML='<div class="inv-row">'+
              '<input class="rr-pid" value="9985"><input class="rr-pname" value="صنف N-04"><input class="rr-itype" value="مغذي">'+
              '<input class="rr-qty" value="'+qty+'"><input class="rr-price" value="'+price+'"></div>';
            calcRetTotals();
          };
          const save=async()=>{ const _p=saveReturn(); await new Promise(r=>setTimeout(r,40));
            const _m=document.getElementById('retCostModal'); if(_m&&_m.querySelector('#retCostSkip')) _m.querySelector('#retCostSkip').click();
            await _p; await new Promise(r=>setTimeout(r,60)); };
          fill(1,40); await save();
          const afterFirst=(await idbAll('returns')).filter(x=>String(x.clientId)==='9987');
          const btn=document.getElementById('btnSaveRet')||{};
          // the button is wired by delegation (data-act-click) and saveReturn is gate-wrapped,
          // so onclick text proves nothing; detachment is _retEditId back to null
          const btnAfterFirst={ text:String(btn.textContent||''), detached:_retEditId===null, act:btn.getAttribute&&btn.getAttribute('data-act-click') };
          fill(2,30); await save();
          const all=(await idbAll('returns')).filter(x=>String(x.clientId)==='9987');
          return { afterFirst:afterFirst.length, firstTotal:afterFirst.length?Number(afterFirst[0].total):null,
                   btnAfterFirst, count:all.length, totals:all.map(x=>Number(x.total)).sort((a,b)=>a-b),
                   ids:all.map(x=>String(x.id)) };
        `);
        ctx.check('the first return was saved on its own', r.afterFirst === 1 && r.firstTotal === 40, JSON.stringify({ afterFirst: r.afterFirst, firstTotal: r.firstTotal }));
        ctx.check('the form is detached after a save - the button saves again instead of printing the old document', r.btnAfterFirst.detached === true && /حفظ المرتجع/.test(r.btnAfterFirst.text), JSON.stringify(r.btnAfterFirst));
        ctx.check('the second return is a second document, not an overwrite of the first', r.count === 2 && new Set(r.ids).size === 2, JSON.stringify({ count: r.count, ids: r.ids }));
        ctx.check('and both totals are in the book: 40.00 and 60.00', JSON.stringify(r.totals) === JSON.stringify([40, 60]), JSON.stringify({ totals: r.totals }));
        return r;
      },
    },
    {
      id: 'T178', group: 'T',
      title: 'R-083: the overdue report names the frozen client it leaves out, with his amount, instead of dropping him in silence - the same sentence the boot alert prints',
      run: async ctx => {
        await ctx.app.run(`
          const old=(d)=>{ const t=new Date(); t.setDate(t.getDate()-d); return t.toISOString().slice(0,10); };
          await idbPut('clients',{ id:9988, name:'عميل متأخر مجمد T178', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1,
            blacklisted:true, blacklistReason:'شيك مرتجع', blacklistedAt:old(10) });
          await idbPut('clients',{ id:9989, name:'عميل متأخر عادي T178', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 });
          const inv=(id,num,cid,net,date)=>({ id, num, refNum:'', date, clientId:cid, delegateId:null, route:'', net, paid:0, remain:net, createdAt:num,
            items:[{ prodId:0, prodName:'صنف T178', itemType:'', qty:1, price:net, total:net, cost:0, itemIndex:0 }] });
          await idbPut('invoices', inv('t178-fro',99881,9988,200,old(200)));
          await idbPut('invoices', inv('t178-ok',99882,9989,400,old(200)));
          C.clients=await idbAll('clients'); C.invoices=await idbAll('invoices');
          await rebuildClientBAL(9988); await rebuildClientBAL(9989);
          return { ok:true };
        `);
        const r = await ctx.app.run(`
          go('reports');
          document.getElementById('rOverdueDays').value='90';
          document.getElementById('rOverdueDl').value='';
          await genOverdue();
          const box=document.getElementById('rOverdueOut');
          const txt=el=>el?String(el.textContent||'').replace(/\\s+/g,' ').trim():'';
          const head=txt(box.querySelector('div'));
          const all=txt(box);
          // structure now: aging buckets, then the overdue table, then idle; the frozen
          // exclusion is a line after the tables (no #rOverdueFrozen id any more)
          const tables=[...box.querySelectorAll('table tbody')].map(txt);
          const body=tables.find(t=>t.includes('عميل متأخر عادي T178'))||'';
          return { head, all, body, tables };
        `);
        ctx.check('the report leaves the frozen client out of its count, as it should for a current position', /متأخرون \(1\)/.test(r.all), JSON.stringify({ head: r.head, all: r.all.slice(0, 300) }));
        ctx.check('and it names the frozen exclusion with its amount', /مجمّد خارج المتأخرات/.test(r.all) && /٢٠٠/.test(r.all), JSON.stringify({ all: r.all.slice(-300) }));
        ctx.check('the frozen client is named, not only aggregated', /عميل متأخر مجمد T178/.test(r.all), JSON.stringify({ all: r.all.slice(-300) }));
        ctx.check('the ordinary client is still the only row in the overdue table', /عميل متأخر عادي T178/.test(r.body) && !/عميل متأخر مجمد T178/.test(r.body), JSON.stringify({ body: r.body }));
        return r;
      },
    },
  ];
}
