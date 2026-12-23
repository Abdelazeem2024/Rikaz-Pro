// cases-r001.mjs — R-001 (Muse B-01): the return cap is on the document total, per invoice line
// when the line is linked, per product when it is not, and sold = 0 is a cap of zero unless the
// return carries a written reason. Same rules as the rest of the harness: the app's own functions,
// a real DOM, a real SQLite file, and every number read back from what the shop sees.
import { readPrinted } from './print-pdf.mjs';

const num = s => String(s === undefined || s === null ? '' : s)
  .replace(/[\u061c\u200e\u200f\u066c\s]/g, '')
  .replace(/[\u0660-\u0669]/g, d => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)))
  .replace(/\u066b/g, '.');

const READ_PRINT = `
  const P = (() => {
    const f = document.getElementById('__print_iframe__');
    const d = f && f.contentDocument;
    if (!d) return { ok:false };
    return { ok:true, html: d.documentElement.outerHTML, bodyText: (d.body && d.body.textContent) || '' };
  })();
`;

// Drive the real save path, answering the cost modal the way a cashier does (skip: no cost known).
const SAVE = `await (async()=>{
  const _p=saveReturn();
  await new Promise(r=>setTimeout(r,40));
  const _m=document.getElementById('retCostModal');
  if(_m){ const b=_m.querySelector('#retCostSkip'); if(b) b.click(); }
  await _p;
})();`;

const FORM = `
  newRetForm();
  document.getElementById('retClId').value=String(CL);
  document.getElementById('retClSearch').value=CLNAME;
  document.getElementById('retDate').value='2026-12-10';
  document.getElementById('retDl').value='';
  document.getElementById('retReason').value='مرتجع اختبار';
  document.getElementById('retRows').innerHTML=''; retRowCnt=0;
`;

export function returnCapCases() {
  return [
    {
      id: 'RC1', group: 'RC',
      title: 'R-001: two rows of 6 against a sale of 10 are one return of 12 and are refused, naming 12 against 10',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          await idbPut('invoices',{id:'rc1-inv',num:99001,refNum:'R-RC1',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          const c0=(await idbAll('returns')).length;
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','6','100','مغذي');
          addRetRow(901,'صنف حالي 1','6','100','مغذي');
          ${SAVE}
          const alert=(document.getElementById('retAlert')||{}).textContent||'';
          const c1=(await idbAll('returns')).length;
          return { c0, c1, alert };
        `);
        ctx.check('the over-return is not saved', r.c1 === r.c0, `${r.c0} -> ${r.c1} returns`);
        ctx.check('the message names the document total 12 against the 10 sold',
          /12/.test(num(r.alert)) && /10/.test(num(r.alert)) && /المبيع حتى 2026-12-10 10، والمرتجع التراكمي المطلوب 12/.test(r.alert), r.alert.slice(0, 240));
        return { alert: r.alert.slice(0, 200) };
      },
    },
    {
      id: 'RC2', group: 'RC',
      title: 'R-001: bought on two invoices (6 + 6), a return of 10 passes unlinked and fails against one invoice line',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[1];
          await idbPut('invoices',{id:'rc2-a',num:99002,refNum:'R-A',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:600,paid:0,remain:600,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:6,price:100,total:600}]});
          await idbPut('invoices',{id:'rc2-b',num:99003,refNum:'R-B',date:'2026-12-02',clientId:cl.id,delegateId:null,route:'',
            net:600,paid:0,remain:600,createdAt:2,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:6,price:100,total:600}]});
          // unlinked return of 10: the product cap is 12, so it passes
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','10','100','مغذي');
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const alertU=(document.getElementById('retAlert')||{}).textContent||'';
          const c1=(await idbAll('returns')).length;
          const saved=(await idbAll('returns')).filter(x=>x.clientId===cl.id).pop()||null;
          // the same 10 units, but now against one invoice line that sold 6
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','10','100','مغذي','rc2-a','0');
          const c2=(await idbAll('returns')).length;
          ${SAVE}
          const alertL=(document.getElementById('retAlert')||{}).textContent||'';
          const c3=(await idbAll('returns')).length;
          return { c0, c1, c2, c3, alertU, alertL, savedQty:saved?(saved.items||[]).reduce((a,it)=>a+Number(it.qty),0):null };
        `);
        ctx.check('the unlinked return of 10 against 12 sold is saved', r.c1 === r.c0 + 1 && Number(r.savedQty) === 10,
          JSON.stringify([r.c0, r.c1, r.savedQty, r.alertU.slice(0, 120)]));
        ctx.check('the same 10 units against one invoice line of 6 are refused',
          r.c3 === r.c2, `${r.c2} -> ${r.c3} returns`);
        ctx.check('and the refusal names the invoice line and the 6 it sold',
          /مربوط بسطر فاتورة كميته 6، والمرتجع التراكمي على هذا السطر 10/.test(r.alertL), r.alertL.slice(0, 240));
        return { unlinked: r.c1 - r.c0, linked: r.c3 - r.c2 };
      },
    },
    {
      id: 'RC3', group: 'RC',
      title: 'R-001: a product never sold to the client needs a written reason, and the reason is stored and printed',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          await idbPut('invoices',{id:'rc3-inv',num:99004,refNum:'R-RC3',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          // no reason typed: the prompt comes back empty
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(902,'صنف حالي 2','1','50','مغذي');
          window.__promptQueue.length=0;
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const alertNo=(document.getElementById('retAlert')||{}).textContent||'';
          const c1=(await idbAll('returns')).length;
          // a reason typed: it saves, and the reason travels with the document
          window.__promptQueue.length=0; window.__promptQueue.push('رجع من العميل بعد الجرد');
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(902,'صنف حالي 2','1','50','مغذي');
          ${SAVE}
          const c2=(await idbAll('returns')).length;
          const saved=(await idbAll('returns')).filter(x=>x.clientId===cl.id).pop()||{};
          await printReturn();
          ${READ_PRINT}
          return Object.assign({}, P, { c0, c1, c2, alertNo, reason:saved.exceptionReason||'', ids:saved.exceptionProdIds||[] });
        `);
        ctx.check('without a reason the return is refused', r.c1 === r.c0, `${r.c0} -> ${r.c1}`);
        ctx.check('and the refusal says the product was never sold to this client and needs a written reason',
          /لم يُبع لهذا العميل/.test(r.alertNo) && /بسبب وتصريح مكتوبين/.test(r.alertNo), r.alertNo.slice(0, 240));
        ctx.check('with a reason it saves', r.c2 === r.c0 + 1, `${r.c0} -> ${r.c2}`);
        ctx.check('the reason is stored on the return', r.reason === 'رجع من العميل بعد الجرد', r.reason);
        ctx.check('and the return records which product carried the exception', JSON.stringify(r.ids) === '[902]', JSON.stringify(r.ids));
        ctx.check('the printed notice carries the reason', r.ok === true && /لم يُبع لهذا العميل/.test(r.bodyText)
          && r.bodyText.includes('رجع من العميل بعد الجرد'), (r.bodyText || '').replace(/\s+/g, ' ').slice(-260));
        return { reason: r.reason, printed: (r.bodyText || '').length };
      },
    },
    {
      id: 'RC4', group: 'RC',
      title: 'R-001: a new line with no product code is refused by name, and a legacy no-code line already stored is kept on edit, flagged and printed as such',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          await idbPut('invoices',{id:'rc4-inv',num:99005,refNum:'R-RC4',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          // over the client's whole sales: refused
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow('','صنف قديم بلا كود','1','5000','مغذي');
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const alertOver=(document.getElementById('retAlert')||{}).textContent||'';
          const c1=(await idbAll('returns')).length;
          // within the cap it is still refused: a new no-code line cannot be created at any value
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow('','صنف قديم بلا كود','1','50','مغذي');
          ${SAVE}
          const alertWithin=(document.getElementById('retAlert')||{}).textContent||'';
          const c2=(await idbAll('returns')).length;
          // a legacy no-code return already in the book: editing it keeps the line, flagged
          await idbPut('returns',{id:'rc4-legacy',num:99041,date:'2026-12-09',clientId:cl.id,delegateId:null,route:'',
            invoiceId:'',items:[{prodId:'',prodName:'صنف قديم بلا كود',itemType:'مغذي',qty:1,price:50,total:50}],
            total:50,cashRefunded:0,reason:'قديم',legacyNoCode:true,legacyNoCodeNames:['صنف قديم بلا كود'],
            exceptionReason:'مرتجع قديم قبل تسجيل الأصناف',createdAt:5});
          await editReturn('rc4-legacy');
          ${SAVE}
          const c3=(await idbAll('returns')).length;
          const saved=(await idbAll('returns')).find(x=>x.id==='rc4-legacy')||{};
          _lastSavedRet=saved;
          await printReturn();
          ${READ_PRINT}
          return Object.assign({}, P, { c0, c1, c2, c3, alertOver, alertWithin, legacy:!!saved.legacyNoCode });
        `);
        ctx.check('a new no-code line above the client\'s total sales is refused', r.c1 === r.c0, `${r.c0} -> ${r.c1}`);
        ctx.check('and the refusal names the unregistered product', /اختر الصنف من القائمة — «صنف قديم بلا كود» بلا صنف مسجّل/.test(r.alertOver), r.alertOver.slice(0, 240));
        ctx.check('within the cap a new no-code line is still refused, nothing saved', r.c2 === r.c0 && /بلا صنف مسجّل/.test(r.alertWithin), `${r.c0} -> ${r.c2} ${r.alertWithin.slice(0,120)}`);
        ctx.check('editing the stored legacy return keeps it (one row, same count) and flagged', r.c3 === r.c0 + 1 && r.legacy === true, JSON.stringify({ c3: r.c3, legacy: r.legacy }));
        ctx.check('and the printed return says so instead of passing it silently',
          r.ok === true && /بلا كود صنف/.test(r.bodyText), (r.bodyText || '').replace(/\s+/g, ' ').slice(-260));
        return { saved: r.c3 - r.c0, legacy: r.legacy };
      },
    },
    {
      id: 'RC5', group: 'RC',
      title: 'R-001: two separate returns of 6 against one sale of 10 cannot both be saved, and the edit of one does not count itself',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[1];
          await idbPut('invoices',{id:'rc5-inv',num:99006,refNum:'R-RC5',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','6','100','مغذي');
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const c1=(await idbAll('returns')).length;
          // a second document of 6: 6 + 6 > 10
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','6','100','مغذي');
          ${SAVE}
          const alert2=(document.getElementById('retAlert')||{}).textContent||'';
          const c2=(await idbAll('returns')).length;
          // editing the saved return to the same 6 must not count itself and must save
          const saved=(await idbAll('returns')).filter(x=>x.clientId===cl.id).pop()||{};
          await editReturn(saved.id);
          window.__toasts.length=0;
          document.getElementById('retAlert').textContent='';
          ${SAVE}
          const c3=(await idbAll('returns')).length;
          const alert3=(document.getElementById('retAlert')||{}).textContent||'';
          return { c0, c1, c2, c3, alert2, alert3 };
        `);
        ctx.check('the first return of 6 is saved', r.c1 === r.c0 + 1, `${r.c0} -> ${r.c1}`);
        ctx.check('the second 6 is refused because the stored 6 is already counted',
          r.c2 === r.c1 && /المرتجع التراكمي المطلوب 12/.test(r.alert2), JSON.stringify([r.c1, r.c2, r.alert2.slice(0, 160)]));
        ctx.check('editing that return does not count it against itself', !/المرتجع التراكمي المطلوب/.test(r.alert3), r.alert3.slice(0, 200));
        return { first: r.c1 - r.c0, second: r.c2 - r.c1 };
      },
    },
    {
      id: 'RC6', group: 'RC',
      title: 'R-001: a crafted file with an over-return is hard-refused naming it, and nothing is restored from it',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          await idbPut('invoices',{id:'rc6-inv',num:99007,refNum:'R-RC6',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          const built=await buildBackupData();
          const data=built.data;
          data.returns=(data.returns||[]).concat([{id:'rc6-bad',num:777,date:'2026-12-05',clientId:cl.id,delegateId:null,route:'',
            invoiceId:'',items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:12,price:100,total:1200,invoiceId:'',itemIndex:null}],
            total:1200,cashRefunded:0,reason:'ملف مصنوع',createdAt:9}]);
          if(data.counts) data.counts.returns=data.returns.length;
          data.integrity=backupIntegrity(data);
          return { text:JSON.stringify(data), returnsInFile:data.returns.length };
        `);
        const before = await ctx.app.run(`return { returns:(await idbAll('returns')).length };`);
        const res = await ctx.app.importText(r.text, { confirm: [true, false], prompt: ['استيراد'], dialog: 'cancel' });
        const st = await ctx.app.run(`return { returns:(await idbAll('returns')).length };`);
        const said = res.toasts.join(' | ');
        ctx.check('the refusal names the over-return it found in the file (777, 12 against 10 sold)',
          /سقف المرتجع: مرتجع 777/.test(said) && /المبيع حتى 2026-12-05 10، والمرتجع التراكمي المطلوب 12/.test(said), said.slice(0, 600));
        ctx.check('the crafted file is refused and nothing changed',
          /رُفض الملف ولم يتغيّر شيء/.test(said) && st.returns === before.returns,
          JSON.stringify({ before: before.returns, after: st.returns, said: said.slice(0, 200) }));
        ctx.check('and the file\'s extra return is not in the book',
          st.returns === r.returnsInFile - 1, `${st.returns} of ${r.returnsInFile} in file`);
        return { returnsInFile: r.returnsInFile, restored: st.returns };
      },
    },
    {
      id: 'RC7', group: 'RC',
      // RC7 re-pointed for R-002 (the tight value ceiling): the fixture returned 10 units at 1,000 against a
      // 1,000 sale, so the return was worth ten times the sale and is now refused by value before either
      // guard is reached. The two behaviours it tests are unchanged and now run inside the ceiling: a price
      // above the invoice still needs a written reason, and a cash refund above what was paid is still refused.
      title: 'R-002: a 750 cash refund against an unpaid 1,000 sale is refused, and a price above the invoice needs a written reason',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[0];
          await idbPut('invoices',{id:'rc7-inv',num:99011,refNum:'R-RC7',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:0,remain:1000,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','5','150','مغذي','rc7-inv','0');
          document.querySelector('#retRows .rr-origprice').value='100';
          document.getElementById('retCash').value='0';
          window.__promptQueue.length=0;
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const alertNo=(document.getElementById('retAlert')||{}).textContent||'';
          const c1=(await idbAll('returns')).length;
          window.__promptQueue.length=0; window.__promptQueue.push('سعر مختلف باتفاق مع العميل');
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','5','150','مغذي','rc7-inv','0');
          document.querySelector('#retRows .rr-origprice').value='100';
          document.getElementById('retCash').value='750';
          const c2=(await idbAll('returns')).length;
          ${SAVE}
          const alertCash=(document.getElementById('retAlert')||{}).textContent||'';
          const c3=(await idbAll('returns')).length;
          const capHint=(document.getElementById('retCashCap')||{}).textContent||'';
          return { c0, c1, c2, c3, alertNo, alertCash, capHint };
        `);
        ctx.check('a price above the invoice without a reason is refused', r.c1 === r.c0, `${r.c0} -> ${r.c1}`);
        ctx.check('and the message says a written reason is required', /إلا بسبب مكتوب/.test(r.alertNo), r.alertNo.slice(0, 240));
        ctx.check('with a reason the price passes but the 750 cash refund against an unpaid sale is refused', r.c3 === r.c2, `${r.c2} -> ${r.c3}`);
        ctx.check('and the refusal names the paid amount available to refund, which is zero here',
          /المدفوع القابل للرد/.test(r.alertCash) && /(^|[^0-9])0([^0-9]|$)/.test(num(r.alertCash)), r.alertCash.slice(0, 260));
        ctx.check('the form shows the refundable paid figure before saving', /المدفوع القابل للرد/.test(r.capHint), r.capHint);
        return { alertCash: r.alertCash.slice(0, 200), hint: r.capHint };
      },
    },
    {
      id: 'RC8', group: 'RC',
      title: 'R-002: a fully paid invoice returned in full refunds exactly what was paid and leaves the balance where it was',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[1];
          await idbPut('invoices',{id:'rc8-inv',num:99012,refNum:'R-RC8',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:1000,remain:0,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          await rebuildClientBAL(cl.id);
          const before=clRemain(cl.id);
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','10','100','مغذي','rc8-inv','0');
          document.getElementById('retCash').value='1000';
          updateRetBalance();
          await retShowCap();
          const hint=(document.getElementById('retCashCap')||{}).textContent||'';
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const c1=(await idbAll('returns')).length;
          const saved=(await idbAll('returns')).filter(x=>x.clientId===cl.id).pop()||{};
          const after=clRemain(cl.id);
          return { c0, c1, before, after, cash:saved.cashRefunded, cap:saved.refundCap, hint,
                   alert:(document.getElementById('retAlert')||{}).textContent||'' };
        `);
        ctx.check('the full return on a fully paid invoice saves', r.c1 === r.c0 + 1, JSON.stringify([r.c0, r.c1, r.alert.slice(0, 160)]));
        ctx.check('the refund equals exactly what was paid', Number(r.cash) === 1000, String(r.cash));
        ctx.check('the balance does not move, because nothing is deducted', Math.abs(r.after - r.before) < 0.001, `${r.before} -> ${r.after}`);
        ctx.check('the document records the cap it was checked against', Number(r.cap) === 1000, String(r.cap));
        ctx.check('and the form showed that cap before saving', /١٬٠٠٠/.test(r.hint) || /1,000/.test(r.hint), r.hint);
        return { cash: r.cash, cap: r.cap, before: r.before, after: r.after };
      },
    },
    {
      id: 'RC9', group: 'RC',
      title: 'R-002: a refund already paid against the invoice reduces the cap for the next return on it (700 paid, 600 refunded, 100 left)',
      run: async ctx => {
        const r = await ctx.app.run(`
          const cl=C.clients[2];
          await idbPut('invoices',{id:'rc9-inv',num:99013,refNum:'R-RC9',date:'2026-12-01',clientId:cl.id,delegateId:null,route:'',
            net:1000,paid:700,remain:300,createdAt:1,
            items:[{prodId:901,prodName:'صنف حالي 1',itemType:'مغذي',qty:10,price:100,total:1000}]});
          await rebuildClientBAL(cl.id);
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','6','100','مغذي','rc9-inv','0');
          document.getElementById('retCash').value='600';
          const c0=(await idbAll('returns')).length;
          ${SAVE}
          const c1=(await idbAll('returns')).length;
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','4','100','مغذي','rc9-inv','0');
          document.getElementById('retCash').value='200';
          const c2=(await idbAll('returns')).length;
          ${SAVE}
          const alert2=(document.getElementById('retAlert')||{}).textContent||'';
          const c3=(await idbAll('returns')).length;
          ${FORM.replace('CL','cl.id').replace('CLNAME','cl.name')}
          addRetRow(901,'صنف حالي 1','4','100','مغذي','rc9-inv','0');
          document.getElementById('retCash').value='100';
          ${SAVE}
          const c4=(await idbAll('returns')).length;
          const saved=(await idbAll('returns')).filter(x=>x.clientId===cl.id&&x.date==='2026-12-10'&&Number(x.total)===400).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0))[0]||{};
          return { c0, c1, c2, c3, c4, alert2, cap:saved.refundCap, cash:saved.cashRefunded };
        `);
        ctx.check('the first return refunds 600', r.c1 === r.c0 + 1, `${r.c0} -> ${r.c1}`);
        ctx.check('the second return is refused 200 because only 100 was left', r.c3 === r.c2, `${r.c2} -> ${r.c3}`);
        ctx.check('and the refusal names cumulative 800 against the 700 paid (100 left)', /النقد المردود تراكميًا 800 أكبر من المدفوع القابل للرد حتى 2026-12-10 \(700\)/.test(r.alert2), r.alert2.slice(0, 240));
        ctx.check('100 is accepted and recorded against the 100 left', r.c4 === r.c3 + 1 && Number(r.cap) === 100 && Number(r.cash) === 100,
          JSON.stringify([r.c3, r.c4, r.cap, r.cash]));
        return { cap: r.cap, cash: r.cash };
      },
    },
  ];
}
