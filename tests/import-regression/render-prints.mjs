// render-prints.mjs — captures the two printed documents this cut changed, as the shop's print
// window builds them, so they can be rendered to images and looked at.
import fs from 'node:fs';
import path from 'node:path';
import { buildHtml } from './lib/app.mjs';
import { makeCtx } from './lib/cases.mjs';

const APP_DIR = path.resolve('.', '..', '..');
const WORK = '/tmp/render-prints-work';
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
const html = buildHtml(path.join(APP_DIR, 'index.html'), path.join(APP_DIR, 'license.cjs'));
const ctx = makeCtx({ appDir: APP_DIR, workRoot: WORK, html });

const out = await ctx.scenario('render-prints', {}, async c => {
  const docs = await c.app.run(`
    const cap=[]; const ro=window.openPrintWin;
    const grab = () => {
      const f=document.getElementById('__print_iframe__');
      return f && f.contentDocument ? f.contentDocument.documentElement.outerHTML : '';
    };
    // open the profit gate the way the shop does
    pwGateOpen('set');
    document.getElementById('pwGate1').value='shop-2026';
    document.getElementById('pwGate2').value='shop-2026';
    await pwGateSubmit();
    const res={};
    // ── 1. financier statement with a settlement whose deposit was edited afterwards (R-009 line)
    const fid='fin-render';
    await idbPut('financiers',{id:fid,name:'ممول الكشف',code:'FR-1',phone:'0100000000',address:'القاهرة',fundStart:'2026-01-05',fundEnd:'',statusOverride:'',createdAt:1000});
    await idbPut('finTransactions',{id:fid+'-d',finId:fid,type:'deposit',amount:100000,date:'2026-01-05',notes:'إيداع افتتاحي',createdAt:1000});
    FIN.financiers=await idbAll('financiers'); FIN.transactions=await idbAll('finTransactions'); FIN.settlements=await idbAll('finSettlements');
    openFinSettleModal(fid);
    document.getElementById('finSettleMethod').value='annual_rate';
    document.getElementById('finSettleFrom').value='2026-01-01';
    document.getElementById('finSettleTo').value='2026-12-31';
    document.getElementById('finSettlePct').value='10';
    calcFinSettlePreview();
    const rc=window.confirm; window.confirm=()=>true; await confirmFinSettle(); window.confirm=rc;
    await idbPut('finTransactions',{id:fid+'-d',finId:fid,type:'deposit',amount:50000,date:'2026-01-05',notes:'إيداع افتتاحي',createdAt:1000});
    FIN.transactions=await idbAll('finTransactions');
    printFinStatement(fid);
    res.financier=grab();
    // ── 2. items statement with an increase adjustment (R-007 sign and name)
    const cl=C.clients[0];
    const P={id:9961,name:'صنف الكشف',itemType:'مغذي',unit:'كجم',price:100,costPrice:60,stock:0,notes:'',createdAt:1};
    await idbPut('products',P);
    C.products=await idbAll('products');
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
    go('adjustment');
    document.getElementById('adjClId').value=String(cl.id);
    document.getElementById('adjDl').value='';
    document.getElementById('adjDate').value='2026-12-07';
    document.getElementById('adjAmount').value='50';
    document.getElementById('adjKind').value='increase';
    document.getElementById('adjReason').value='تصحيح فاتورة ناقصة';
    await saveAdjustment();
    await new Promise(r=>setTimeout(r,80));
    go('reports');
    document.getElementById('rSplitClId').value=String(cl.id);
    document.getElementById('rSplitDl').value='';
    document.getElementById('rSplitFrom').value='2026-12-01';
    document.getElementById('rSplitTo').value='2026-12-31';
    document.getElementById('rSplitDiscount').value='';
    await genSplitRep();
    printSplitRep();
    res.items=grab();
    window.openPrintWin=ro;
    return res;`);
  return docs;
});

const dir = '/downloads';
fs.writeFileSync(path.join(dir, 'print-financier.html'), out.extra.financier || '', 'utf8');
fs.writeFileSync(path.join(dir, 'print-items.html'), out.extra.items || '', 'utf8');
console.log('financier bytes', (out.extra.financier || '').length, 'items bytes', (out.extra.items || '').length);
console.log('checks', JSON.stringify(out.checks));
