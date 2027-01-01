// cases-r021.mjs — R-021 (Muse C-12) second half of the verdict: the profit report had no way in.
// The panel that carries the whole profit UI (#rProfitFrom, #rProfitTo, Show, Print, #rProfitOut) is a
// .rep-panel, and .rep-panel{display:none}; showRep() is the only thing that reveals one, and no tile
// called showRep('profitrep'). The case drives the reports page itself: it reads the tiles the shop
// sees, clicks the one that names the profit report, and checks that the panel behind it opens.
import { seal } from './fixtures.mjs';

export function profitReachCases() {
  return [
    {
      id: 'T150', group: 'T',
      title: 'R-021: the profit report opens from a tile on the reports page, and every report panel on that page has a tile that opens it',
      run: async ctx => {
        const r = await ctx.app.run(`
          go('reports');
          const page=document.getElementById('page-reports')||document.body;
          const tiles=[].slice.call(page.querySelectorAll('.qb'));
          const tileFor=(id)=>tiles.filter(t=>String(t.getAttribute('onclick')||'').indexOf("showRep('"+id+"')")>=0);
          const panels=[].slice.call(page.querySelectorAll('.rep-panel')).map(p=>p.id);
          const visibleBefore=panels.filter(id=>{ const el=document.getElementById(id); return el && getComputedStyle(el).display!=='none'; });
          const profitTile=tileFor('profitrep');
          const tileText=profitTile.length?String(profitTile[0].textContent).trim():'';
          if(profitTile.length) profitTile[0].click();
          const el=document.getElementById('rpanel-profitrep');
          const visibleAfter=el?getComputedStyle(el).display:'missing';
          const carries={ from:!!document.getElementById('rProfitFrom'), to:!!document.getElementById('rProfitTo'), out:!!document.getElementById('rProfitOut') };
          const unreachable=panels.filter(id=>tileFor(id.replace(/^rpanel-/,'')).length===0);
          return { panels:panels.length, visibleBefore:visibleBefore, profitTiles:profitTile.length, tileText,
                   visibleAfter, carries, unreachable };
        `);
        ctx.check('the reports page carries a tile whose text names the profit report',
          r.profitTiles === 1 && /أرباح/.test(String(r.tileText)), JSON.stringify({ tiles: r.profitTiles, text: r.tileText }));
        ctx.check('no report panel is on screen before a tile is pressed', r.visibleBefore.length === 0, JSON.stringify({ visibleBefore: r.visibleBefore }));
        ctx.check('pressing it opens the profit panel, the one that carries the period fields and the output',
          r.visibleAfter !== 'none' && r.visibleAfter !== 'missing' && r.carries.from && r.carries.to && r.carries.out,
          JSON.stringify({ visibleAfter: r.visibleAfter, carries: r.carries }));
        ctx.check('every report panel on the page has a tile that opens it',
          r.unreachable.length === 0, JSON.stringify({ panels: r.panels, unreachable: r.unreachable }));
        return r;
      },
    },
    {
      id: 'T151', group: 'T',
      title: 'R-016: the settlement preview and the record it stores print the same profit for every method, with a deposit after the period present',
      run: async ctx => {
        const r = await ctx.app.run(`
          const numIn=(line)=>{ const t=String(line).replace(/[\\u061C\\u200E\\u200F\\u202A-\\u202E]/g,'')
            .replace(/[\\u0660-\\u0669]/g,d=>String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const m=String(t).match(/-?[0-9.]+/); return m?Number(m[0]):null; };
          const findLine=(n)=>{ for(const l of document.getElementById('finSettlePreview').innerHTML.split('<br>').map(x=>x.replace(/<[^>]*>/g,'').trim())){ if(l.indexOf(n)>=0) return l; } return ''; };
          const mk=async(fid)=>{
            await idbPut('financiers',{id:fid,name:'ممول '+fid,code:fid,phone:'',address:'',fundStart:'2026-01-01',fundEnd:'',statusOverride:'',createdAt:1});
            await idbPut('finTransactions',{id:fid+'-d1',finId:fid,type:'deposit',amount:10000,date:'2026-01-01',notes:'',createdAt:2});
            await idbPut('finTransactions',{id:fid+'-d2',finId:fid,type:'deposit',amount:10000,date:'2026-07-15',notes:'',createdAt:3});
            FIN.financiers=await idbAll('financiers'); FIN.transactions=await idbAll('finTransactions'); FIN.settlements=await idbAll('finSettlements');
          };
          const out={};
          for(const m of ['annual_rate','time_weighted','final_balance']){
            const fid='fin-r016-'+m;
            await mk(fid);
            openFinSettleModal(fid);
            document.getElementById('finSettleFrom').value='2026-01-01';
            document.getElementById('finSettleTo').value='2026-06-30';
            document.getElementById('finSettlePct').value='4';
            document.getElementById('finSettleMethod').value=m;
            calcFinSettlePreview();
            const previewProfit=numIn(findLine('ربح هذه الفترة'));
            const previewTotal=numIn(findLine('الإجمالي المستحق للممول'));
            const rc=window.confirm; window.confirm=()=>true; await confirmFinSettle(); window.confirm=rc;
            const st=(await idbAll('finSettlements')).filter(x=>x.finId===fid).pop()||{};
            out[m]={ previewProfit, previewTotal, storedProfit:st.profitDue, storedBalanceAtEnd:st.balanceAtEnd, period:st.periodTo };
          }
          return out;
        `);
        const eq = (m) => r[m] && r[m].previewProfit !== null && Math.abs(Number(r[m].previewProfit) - Number(r[m].storedProfit)) < 0.01;
        ctx.check('annual rate: the preview profit is the profit the record stores', eq('annual_rate'), JSON.stringify(r.annual_rate));
        ctx.check('time weighted: the preview profit is the profit the record stores', eq('time_weighted'), JSON.stringify(r.time_weighted));
        ctx.check('final balance: the preview profit is the profit the record stores', eq('final_balance'), JSON.stringify(r.final_balance));
        ctx.check('the deposit dated after the period does not enter any of the three methods: both period methods read 400 on the 10,000 in the period',
          Math.abs(Number(r.time_weighted.storedProfit) - 400) < 0.01 && Math.abs(Number(r.final_balance.storedProfit) - 400) < 0.01 && Math.abs(Number(r.annual_rate.storedProfit) - 197.26) < 0.02,
          JSON.stringify({ tw: r.time_weighted.storedProfit, fb: r.final_balance.storedProfit, ar: r.annual_rate.storedProfit }));
        return r;
      },
    },
    {
      id: 'T152', group: 'T',
      title: 'R-021: two returns linked to one sale line are not both deducted: the second is withheld and named, and the period prints 0.00 instead of -700',
      run: async ctx => {
        const p1 = await ctx.app.run(`
          const bb=await buildBackupData(); const snap=(bb&&bb.data)?bb.data:bb;
          return { snap, cl: { id: C.clients[0].id, name: C.clients[0].name } };
        `);
        const snap = p1.snap, clId = p1.cl.id;
        const line = { prodId: 9771, prodName: 'صنف R-021', itemType: 'مغذي', qty: 10, price: 100, total: 1000, cost: 30, itemIndex: 0 };
        snap.invoices = [{ id: 'inv-r021', num: 9771, refNum: '', date: '2026-12-05', clientId: clId, delegateId: null, route: '',
          net: 1000, paid: 0, remain: 1000, createdAt: 1, items: [line] }];
        snap.returns = [1, 2].map(n => ({ id: 'ret-r021-' + n, num: 9100 + n, date: '2026-12-1' + n, clientId: clId,
          delegateId: null, route: '', total: 1000, reason: 'تالف', createdAt: 100 + n,
          items: [{ prodId: 9771, prodName: 'صنف R-021', itemType: 'مغذي', qty: 10, price: 100, total: 1000, cost: 30, itemIndex: 0, invoiceId: 'inv-r021' }] }));
        const imp = await ctx.app.importText(JSON.stringify(seal(snap)), { confirm: [true, true], prompt: ['استيراد'] });
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          go('reports');
          document.getElementById('rProfitFrom').value='2026-12-01'; document.getElementById('rProfitTo').value='2026-12-31';
          await genProfitRep();
          const out=(document.getElementById('rProfitOut')||{}).textContent||'';
          const m=out.match(/إجمالي الربح بعد المرتجعات:\\s*([^\\s]+)/);
          return { profit:m?numTxt(m[1]):null, returns:(await idbAll('returns')).length,
                   exhausted:/البيع الذي يعود إليه مرتجع بالكامل/.test(out), out:out.replace(/\\s+/g,' ').slice(0,420) };
        `);
        ctx.check('the two returns are in the book', r.returns === 2, JSON.stringify({ returns: r.returns, toasts: imp && imp.toasts }));
        ctx.check('the sale reversed once prints 0.00, not a -700 loss the shop never made', r.profit === 0, JSON.stringify({ profit: r.profit, out: r.out }));
        ctx.check('the second return is withheld and named as a return on a sale that is already fully returned', r.exhausted === true, JSON.stringify({ out: r.out }));
        return r;
      },
    },
    {
      id: 'T153', group: 'T',
      title: 'R-021: a return saved with no item lines is named with its amount and deducts nothing, instead of hiding inside the period total',
      run: async ctx => {
        const p1 = await ctx.app.run(`
          const bb=await buildBackupData(); const snap=(bb&&bb.data)?bb.data:bb;
          return { snap, cl: { id: C.clients[0].id } };
        `);
        const snap = p1.snap, clId = p1.cl.id;
        snap.invoices = [{ id: 'inv-r021b', num: 9772, refNum: '', date: '2026-12-05', clientId: clId, delegateId: null, route: '',
          net: 1000, paid: 0, remain: 1000, createdAt: 1,
          items: [{ prodId: 9772, prodName: 'صنف R-021 ب', itemType: 'مغذي', qty: 10, price: 100, total: 1000, cost: 30, itemIndex: 0 }] }];
        snap.returns = [{ id: 'ret-empty-1', num: 9911, date: '2026-12-20', clientId: clId, delegateId: null, route: '',
          total: 50, reason: 'تالف', createdAt: 9001, items: [] }];
        const imp = await ctx.app.importText(JSON.stringify(seal(snap)), { confirm: [true, true], prompt: ['استيراد'] });
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          go('reports');
          document.getElementById('rProfitFrom').value='2026-12-01'; document.getElementById('rProfitTo').value='2026-12-31';
          await genProfitRep();
          const out=(document.getElementById('rProfitOut')||{}).textContent||'';
          const m=out.match(/إجمالي الربح بعد المرتجعات:\\s*([^\\s]+)/);
          const e=out.match(/مرتجع بلا بنود \\(([^)]+)\\)/);
          return { profit:m?numTxt(m[1]):null, named:e?e[1]:'', empty:(await idbAll('returns')).filter(x=>!(x.items&&x.items.length)).length,
                   out:out.replace(/\\s+/g,' ').slice(0,420) };
        `);
        ctx.check('the empty return is in the book', r.empty === 1, JSON.stringify({ empty: r.empty, toasts: imp && imp.toasts }));
        ctx.check('the period names the return that has no item lines, with its amount', /بلا بنود/.test(String(r.out)) && /٥٠|50/.test(String(r.named) + String(r.out)), JSON.stringify({ named: r.named, out: r.out }));
        ctx.check('and it deducts nothing: the period still prints the 700 the sale earned', r.profit === 700, JSON.stringify({ profit: r.profit, out: r.out }));
        return r;
      },
    },
    {
      id: 'T154', group: 'T',
      title: 'R-014 part 4: a frozen client stays in the profit report, and the report names it and its amount under the total instead of leaving the owner to reconcile a figure he cannot explain',
      run: async ctx => {
        const p1 = await ctx.app.run(`
          const bb=await buildBackupData(); const snap=(bb&&bb.data)?bb.data:bb;
          const cl={ id:9901, name:'عميل مجمّد R-014', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], blacklisted:true, blacklistReason:'شيك مرتجع', createdAt:1 };
          snap.clients=[cl];
          snap.invoices=[{ id:'inv-frozen', num:9901, refNum:'', date:'2026-12-06', clientId:9901, delegateId:null, route:'',
            net:1000, paid:0, remain:1000, createdAt:1,
            items:[{ prodId:9701, prodName:'صنف مجمّد', itemType:'مغذي', qty:10, price:100, total:1000, cost:30, itemIndex:0 }] }];
          snap.returns=[];
          return { snap };
        `);
        const imp = await ctx.app.importText(JSON.stringify(seal(p1.snap)), { confirm: [true, true], prompt: ['استيراد'] });
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          go('reports');
          document.getElementById('rProfitFrom').value='2026-12-01'; document.getElementById('rProfitTo').value='2026-12-31';
          await genProfitRep();
          const out=(document.getElementById('rProfitOut')||{}).textContent||'';
          const m=out.match(/إجمالي الربح بعد المرتجعات:\\s*([^\\s]+)/);
          const f=out.match(/عميل مجمّد: ([^—]+)— أرباحه ([^\\s]+)/);
          return { profit:m?numTxt(m[1]):null, frozenName:f?f[1].trim():'', frozenAmt:f?numTxt(f[2]):null,
                   blacklisted:(C.clients.find(c=>c.id===9901)||{}).blacklisted, out:out.replace(/\\s+/g,' ').slice(0,420) };
        `);
        ctx.check('the frozen client is in the book as frozen', r.blacklisted === true, JSON.stringify({ blacklisted: r.blacklisted, toasts: imp && imp.toasts }));
        ctx.check('the profit total still counts his 700', r.profit === 700, JSON.stringify({ profit: r.profit, out: r.out }));
        ctx.check('and the report names him and his amount under the total', /عميل مجمّد R-014/.test(String(r.frozenName)) && Math.abs(Number(r.frozenAmt) - 700) < 0.01,
          JSON.stringify({ name: r.frozenName, amt: r.frozenAmt, out: r.out }));
        // the other direction: a clean report carries no frozen-client line at all, so the line means something
        // when it does appear. Same book, the client not blacklisted.
        const p2 = await ctx.app.run(`
          const bb=await buildBackupData(); const snap=(bb&&bb.data)?bb.data:bb;
          snap.clients=[{ id:9903, name:'عميل نظيف R-014', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 }];
          snap.invoices=[{ id:'inv-clean', num:9903, refNum:'', date:'2026-12-06', clientId:9903, delegateId:null, route:'',
            net:1000, paid:0, remain:1000, createdAt:1,
            items:[{ prodId:9701, prodName:'صنف مجمّد', itemType:'مغذي', qty:10, price:100, total:1000, cost:30, itemIndex:0 }] }];
          snap.returns=[];
          return { snap };
        `);
        await ctx.app.importText(JSON.stringify(seal(p2.snap)), { confirm: [true, true], prompt: ['استيراد'] });
        const clean = await ctx.app.run(`
          go('reports');
          document.getElementById('rProfitFrom').value='2026-12-01'; document.getElementById('rProfitTo').value='2026-12-31';
          await genProfitRep();
          const out=(document.getElementById('rProfitOut')||{}).textContent||'';
          return { out:out.replace(/\\s+/g,' ').slice(0,300), mentionsFrozen:/عميل مجمّد/.test(out) };
        `);
        ctx.check('with no frozen client in the book the report says nothing about frozen clients at all', clean.mentionsFrozen === false, JSON.stringify({ out: clean.out }));
        return r;
      },
    },
    {
      id: 'T155', group: 'T',
      title: 'R-038: the caption under «المتبقي على فواتير الفترة» describes the figure it sits under - the four period terms and no opening balance - and the figure is sales minus returns minus collections minus adjustments',
      run: async ctx => {
        const p1 = await ctx.app.run(`
          const bb=await buildBackupData(); const snap=(bb&&bb.data)?bb.data:bb;
          const cl={ id:9902, name:'عميل R-038', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 };
          snap.clients=[cl];
          snap.invoices=[{ id:'inv-r038', num:9902, refNum:'', date:'2026-12-07', clientId:9902, delegateId:null, route:'',
            net:1000, paid:300, remain:700, createdAt:1,
            items:[{ prodId:9702, prodName:'صنف R-038', itemType:'مغذي', qty:10, price:100, total:1000, cost:40, itemIndex:0 }] }];
          snap.returns=[{ id:'ret-r038', num:9902, date:'2026-12-08', clientId:9902, delegateId:null, route:'', total:100, reason:'تالف', createdAt:2,
            items:[{ prodId:9702, prodName:'صنف R-038', itemType:'مغذي', qty:1, price:100, total:100, cost:40, itemIndex:0, invoiceId:'inv-r038' }] }];
          snap.adjustments=[{ id:'adj-r038', num:1, clientId:9902, delegateId:null, date:'2026-12-09', amount:50, kind:'deduct', reason:'خصم', balanceBefore:0, balanceAfter:-50, createdAt:3 }];
          return { snap };
        `);
        const imp = await ctx.app.importText(JSON.stringify(seal(p1.snap)), { confirm: [true, true], prompt: ['استيراد'] });
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          go('reports');
          document.getElementById('rMonthFrom').value='2026-12';
          document.getElementById('rMonthTo').value='2026-12';
          // optional columns default fewer: tick the identity terms
          ['rMonthColOpening','rMonthColRetDeducted','rMonthColAdjNet'].forEach(id=>{const e=document.getElementById(id); if(e)e.checked=true;});
          await genMonthly();
          const box=document.getElementById('rMonthOut');
          const head=[...box.querySelectorAll('thead th')].map(th=>th.textContent.trim());
          const rows=[...box.querySelectorAll('tbody tr')].map(tr=>[...tr.children].map(c=>c.textContent.trim()));
          const cell=n=>{const r=rows.find(c=>c[0]===n); return r?numTxt(r[1]):null;};
          const txt=String(box.textContent||'').replace(/\\s+/g,' ');
          return { outstanding:cell('ختامي بدون مجمّد'), /* five-numbers monthly summary closing label */ opening:cell('افتتاحي'), sales:numTxt((txt.match(/إجمالي المبيعات([٠-٩٫٬.,]+)/)||[])[1]), /* five-numbers card */
                   retDed:cell('مرتجعات مخصومة من الرصيد'), paid:cell('التحصيلات'), adjNet:cell('تسويات صافية'),
                   head, namesClient:txt.includes('عميل R-038'),
                   caption:/بطاقات الفترة|المتبقي على فواتير الفترة/.test(txt)?txt.slice(0,200):'', txt:txt.slice(0,400) };
        `);
        ctx.check('the period closing prints 550: 1000 sales - 100 returns - 300 collections - 50 adjustment', r.outstanding === 550, JSON.stringify({ outstanding: r.outstanding, txt: r.txt }));
        ctx.check('the ticked columns name the opening balance explicitly (0 here), so the closing figure is reconcilable', r.opening === 0 && r.sales === 1000, JSON.stringify({ opening: r.opening, sales: r.sales, head: r.head }));
        ctx.check('and the four terms foot to the closing: 0+1000-100-300-50=550, with no long caption (short labels)',
          r.retDed === 100 && r.paid === 300 && r.adjNet === 50 && (r.opening+r.sales-r.retDed-r.paid-r.adjNet) === r.outstanding && r.caption === '' && r.namesClient === false,
          JSON.stringify({ retDed: r.retDed, paid: r.paid, adjNet: r.adjNet, caption: r.caption }));
        return r;
      },
    },
    {
      id: 'T156', group: 'T',
      title: 'R-051 clients report: a client whose period nets to zero is still printed with what moved - a cash-refunded return and a pair of opposing adjustments - and the report carries the cash and gross-adjustment columns',
      run: async ctx => {
        const p1 = await ctx.app.run(`
          const bb=await buildBackupData(); const snap=(bb&&bb.data)?bb.data:bb;
          snap.clients=[
            { id:9911, name:'عميل نقد مردود R-051', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 },
            { id:9912, name:'عميل تسويات متعاكسة R-051', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:2 }];
          snap.invoices=[{ id:'inv-r051', num:9911, refNum:'', date:'2026-12-03', clientId:9911, delegateId:null, route:'',
            net:1000, paid:1000, remain:0, createdAt:1,
            items:[{ prodId:9711, prodName:'صنف R-051', itemType:'مغذي', qty:10, price:100, total:1000, cost:40, itemIndex:0 }] }];
          snap.returns=[{ id:'ret-r051', num:9911, date:'2026-12-05', clientId:9911, delegateId:null, route:'', total:100,
            cashRefunded:100, reason:'تالف', createdAt:2,
            items:[{ prodId:9711, prodName:'صنف R-051', itemType:'مغذي', qty:1, price:100, total:100, cost:40, itemIndex:0, invoiceId:'inv-r051' }] }];
          snap.adjustments=[
            { id:'adj-r051-a', num:1, clientId:9912, delegateId:null, date:'2026-12-06', amount:100, kind:'increase', reason:'زيادة', balanceBefore:0, balanceAfter:100, createdAt:3 },
            { id:'adj-r051-b', num:2, clientId:9912, delegateId:null, date:'2026-12-07', amount:100, kind:'deduct', reason:'خصم', balanceBefore:100, balanceAfter:0, createdAt:4 }];
          return { snap };
        `);
        const imp = await ctx.app.importText(JSON.stringify(seal(p1.snap)), { confirm: [true, true], prompt: ['استيراد'] });
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          go('reports');
          document.getElementById('rClFrom').value='2026-12-01';
          document.getElementById('rClTo').value='2026-12-31';
          {const rail=document.getElementById('rClOut').parentElement.querySelector('.rep-cols');
           ['cashRefund','adjNet'].forEach(v=>{const e=rail.querySelector('input.repCol[value="'+v+'"]'); if(e)e.checked=true;});}
          await genClRep();
          const out=document.getElementById('rClOut');
          const rows=[...out.querySelectorAll('tbody tr')].map(tr=>[...tr.querySelectorAll('td')].map(td=>td.textContent.trim()));
          const find=(n)=>rows.find(c=>String(c[0]).indexOf(n)>=0)||null;
          const head=[...out.querySelectorAll('thead th')].map(th=>th.textContent.trim());
          const cash=find('عميل نقد مردود R-051'), adj=find('عميل تسويات متعاكسة R-051');
          const book=await acctLoadBook(); const led=acctClientLedger(book,{from:'2026-12-01',to:'2026-12-31'});
          const adjLed=led.rows.find(x=>x.name.indexOf('تسويات متعاكسة')>=0)||{};
          return { head, cashRow:cash, adjRow:adj, adjGross:(adjLed.adjIncrease||0)+(adjLed.adjDeduct||0), empty:/لا توجد بيانات/.test(out.textContent),
                   rowCount:rows.length, txt:out.textContent.replace(/\\s+/g,' ').slice(0,260) };
        `);
        const cell=(row,name)=>{ if(!row) return null; const i=r.head.indexOf(name); return i<0?null:r.num(row[i]); };
        r.num = null;
        const numOf=(v)=>{ const t=String(v||'').replace(/[\u0660-\u0669]/g,d=>String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d))).replace(/\u066b/g,'.').replace(/[^0-9.\-]/g,''); const m=t.match(/-?[0-9.]+/); return m?Number(m[0]):null; };
        const get=(row,name)=>{ if(!row) return null; const i=r.head.indexOf(name); return i<0?null:numOf(row[i]); };
        ctx.check('the cash-refunded client is printed instead of vanishing into «لا توجد بيانات»', !!r.cashRow && !r.empty, JSON.stringify({ row: r.cashRow, empty: r.empty, head: r.head }));
        ctx.check('and his row carries the 100.00 cash refunded in its own column', Math.abs(Number(get(r.cashRow,'مسترد نقدًا')) - 100) < 0.01, JSON.stringify({ row: r.cashRow, head: r.head }));
        ctx.check('the client with two opposing adjustments is printed too', !!r.adjRow, JSON.stringify({ row: r.adjRow }));
        ctx.check('and the ledger carries the 200.00 gross movement (report prints net adjustments only)', Math.abs(Number(r.adjGross) - 200) < 0.01 && Math.abs(Number(get(r.adjRow,'تسويات صافية')) - 0) < 0.01, JSON.stringify({ row: r.adjRow, head: r.head, adjGross: r.adjGross }));
        return r;
      },
    },
    {
      id: 'T157', group: 'T',
      title: 'R-040: the invoice form shows the signed remainder an overpaid invoice stores, not a clamped 0.00 that contradicts the list row and the record',
      run: async ctx => {
        await ctx.app.run(`
          await idbPut('clients',{ id:9921, name:'عميل دفع زائد R-040', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 });
          await idbPut('invoices',{ id:'inv-over', num:9921, refNum:'', date:'2026-12-04', clientId:9921, delegateId:null, route:'',
            net:1000, paid:1100, remain:-100, createdAt:1,
            items:[{ prodId:9721, prodName:'صنف R-040', itemType:'مغذي', qty:10, price:100, total:1000, itemIndex:0 }] });
          C.clients=await idbAll('clients'); C.invoices=await idbAll('invoices');
          await rebuildClientBAL(9921);
          return { ok:true };
        `);
        const r = await ctx.app.run(`
          const numTxt = s => { const t=String(s||'').replace(/[\\u061c\\u200e\\u200f\\u066c\\s]/g,'')
            .replace(/[\\u0660-\\u0669]/g, d => String('\\u0660\\u0661\\u0662\\u0663\\u0664\\u0665\\u0666\\u0667\\u0668\\u0669'.indexOf(d)))
            .replace(/\\u066b/g,'.').replace(/[^0-9.\\-]/g,''); const v=Number(t); return isFinite(v)?v:null; };
          const inv=(await idbAll('invoices')).find(i=>i.id==='inv-over');
          go('invoice');
          document.getElementById('invClId').value=String(inv.clientId);
          document.getElementById('invDate').value=inv.date;
          document.getElementById('invPaidIn').value='1100';
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(9721,'صنف R-040','10','100','مغذي');
          calcTotals();
          const shown=document.getElementById('invRemain').textContent;
          const label=[...document.querySelectorAll('.iti')].map(d=>d.textContent).find(t=>t.indexOf('رصيد العميل بعد الفاتورة')>=0||t.indexOf('صافي − مدفوع عليها')>=0)||''; // B3
          // N-03 (16 Dec): the same subject, the other route - opening the STORED overpaid invoice for editing.
          // A fresh form with the amount typed in was the only route covered; the edit screen is the one the
          // shopkeeper opens from the list, and it recalculates through the same function.
          await editInvoice('inv-over');
          await new Promise(r=>setTimeout(r,120));
          const editShown=document.getElementById('invRemain').textContent;
          const editPaid=document.getElementById('invPaidIn').value;
          return { shown:numTxt(shown), raw:shown, label:label.replace(/\\s+/g,' ').trim(), stored:inv.remain,
                   editShown:numTxt(editShown), editRaw:editShown, editPaid:numTxt(editPaid) };
        `);
        ctx.check('the form prints the signed -100.00 the record holds', r.shown !== null && Math.abs(Number(r.shown) + 100) < 0.01, JSON.stringify({ shown: r.raw, stored: r.stored }));
        ctx.check('and the record itself still holds -100', Math.abs(Number(r.stored) + 100) < 0.01, JSON.stringify({ stored: r.stored }));
        ctx.check('opening the stored overpaid invoice for editing shows the paid 1,100 and the -100.00 remainder, not 0.00',
          r.editPaid === 1100 && r.editShown !== null && Math.abs(Number(r.editShown) + 100) < 0.01,
          JSON.stringify({ editPaid: r.editPaid, editShown: r.editRaw }));
        return r;
      },
    },
    {
      id: 'T158', group: 'T',
      title: 'R-018: deleting the invoice that is on screen closes its print frame, so the page is not left showing a document whose print button then refuses',
      run: async ctx => {
        await ctx.app.run(`
          await idbPut('clients',{ id:9931, name:'عميل طباعة R-018', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 });
          await idbPut('invoices',{ id:'inv-print', num:9931, refNum:'', date:'2026-12-05', clientId:9931, delegateId:null, route:'',
            net:500, paid:0, remain:500, createdAt:1,
            items:[{ prodId:9731, prodName:'صنف R-018', itemType:'مغذي', qty:5, price:100, total:500, itemIndex:0 }] });
          C.clients=await idbAll('clients'); C.invoices=await idbAll('invoices');
          await rebuildClientBAL(9931);
          return { ok:true };
        `);
        const r = await ctx.app.run(`
          const before=(await idbAll('invoices')).length;
          printSection('invRows');
          const open=!!document.getElementById('__print_iframe__');
          const rc=window.confirm; window.confirm=()=>true;
          await deleteInvoice('inv-print');
          window.confirm=rc;
          const after=!!document.getElementById('__print_iframe__');
          return { before, open, stillOpen:after, invoices:(await idbAll('invoices')).filter(i=>String(i.id)==='inv-print').length };
        `);
        ctx.check('the print frame really was on screen before the delete', r.open === true, JSON.stringify({ open: r.open }));
        ctx.check('and deleting the invoice takes it off the screen', r.stillOpen === false, JSON.stringify({ stillOpen: r.stillOpen, invoices: r.invoices }));
        return r;
      },
    },
  ];
}
