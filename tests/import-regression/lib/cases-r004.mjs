// cases-r004.mjs — R-004 (Muse E-01): stored data became code. The print document is the worst
// surface, because it runs in the app's own frame with access to the parent. This case drives the
// real print path with a payload stored in the ordinary settings fields.
import crypto from 'node:crypto';

const stableStr = v => (v === null || v === undefined) ? 'null'
  : typeof v !== 'object' ? JSON.stringify(v)
  : Array.isArray(v) ? '[' + v.map(stableStr).join(',') + ']'
  : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStr(v[k])).join(',') + '}';
const sealed = data => JSON.stringify(Object.assign({}, data, {
  integrity: crypto.createHash('sha256').update(stableStr(data), 'utf8').digest('hex'),
}));
const backup = extra => sealed(Object.assign({
  app: 'Rikaz Pro', version: 9, appVersion: '1.1.73', exportDate: '2026-12-14T20:00:00.000Z',
  settings: { company: 'محل الملف', invPrefix: 'INV', seeded: true, adminUser: 'admin', nextInvNum: 3, nextRetNum: 2, nextClId: 2, nextPrId: 2, nextDlId: 2, nextAdjId: 2 },
  clients: [{ id: 1, name: 'عميل الملف', phone: '', address: '', delegateId: null, route: '', notes: '', settlementMonths: [] }],
  products: [{ id: 1, name: 'صنف الملف', price: 10, cost: 6, unit: 'كجم', itemType: 'مغذي' }],
  delegates: [], invoices: [], returns: [], adjustments: [], financiers: [], finTransactions: [], finSettlements: [],
  extraStores: {}, localState: {},
}, extra));

export function printFrameCases() {
  return [
    {
      id: 'RW1', group: 'RW',
      title: 'R-004: the printed document is sandboxed, a payload in the company name prints as text, a logo that is not an embedded image is dropped, and the toolbar still works',
      run: async ctx => {
        const r = await ctx.app.run(`
          const PAY='<img src=x onerror="window.__pwned=1">';
          const out={};
          C.settings.company='محل '+PAY;
          C.settings.logo='javascript:window.__pwned=1';
          window.__pwned=0;
          // a real printed document that carries the company header: the financier statement
          pwGateOpen('set');
          document.getElementById('pwGateAdmin').value='1234';
          document.getElementById('pwGate1').value='shop-2026';
          document.getElementById('pwGate2').value='shop-2026';
          await pwGateSubmit();
          C.settings.company='محل '+PAY; C.settings.logo='javascript:window.__pwned=1';
          const fid='fin-r004';
          await idbPut('financiers',{id:fid,name:'ممول اختبار',code:'FR4',phone:'',address:'',fundStart:'2026-01-01',fundEnd:'',statusOverride:'',createdAt:1000});
          await idbPut('finTransactions',{id:fid+'-d',finId:fid,type:'deposit',amount:1000,date:'2026-01-02',notes:'',createdAt:1000});
          FIN.financiers=await idbAll('financiers'); FIN.transactions=await idbAll('finTransactions'); FIN.settlements=await idbAll('finSettlements');
          openPrintWin('<p>مستند اختبار</p>'); // financier statement uses header:'none' (company suppressed) — header path tested here
          const pf=document.getElementById('__print_iframe__');
          const pd=pf?pf.contentDocument:null;
          const badLogoHtml=pd?pd.documentElement.outerHTML:'';
          out.hasPayloadText = pd?String(pd.body.textContent||'').indexOf(PAY)>=0:false;
          out.hasPayloadElement = pd?!!pd.querySelector('img[onerror]'):true;
          out.companyLine = (badLogoHtml.match(/font-size:1\.1rem;font-weight:900;color:#0a3d2e">([^<]*)</)||[])[1]||'';
          // the watermark is added inside the print window itself, so it is read from the frame
          openPrintWin('<p>مستند اختبار</p>');
          const fb=document.getElementById('__print_iframe__');
          const db=fb?fb.contentDocument:null;
          out.badWatermark=db?db.querySelectorAll('.watermark').length:-1;
          out.sandbox=fb?fb.getAttribute('sandbox'):null;
          out.printWired=!!(db&&db.getElementById('ptPrint')&&db.getElementById('ptPrint').onclick);
          out.closeWired=!!(db&&db.getElementById('ptClose')&&db.getElementById('ptClose').onclick);
          const cb=db?db.getElementById('ptClose'):null;
          if(cb&&cb.onclick) cb.onclick();
          out.closedAfterClick=!document.getElementById('__print_iframe__');
          C.settings.logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
          openPrintWin('<p>مستند اختبار</p>');
          const fg=document.getElementById('__print_iframe__');
          const dg=fg?fg.contentDocument:null;
          const gi=dg?dg.querySelector('.watermark img'):null;
          out.goodWatermark=dg?dg.querySelectorAll('.watermark img').length:-1;
          out.goodSrc=gi?String(gi.getAttribute('src')||'').slice(0,24):'';
          out.pwned=Number(window.__pwned)||0;
          C.settings.company='محل الاختبار'; C.settings.logo='';
          return out;`);
        ctx.check('a payload stored as the company name prints as text, not as an element',
          r.hasPayloadText === true && r.hasPayloadElement === false, JSON.stringify({ text: r.hasPayloadText, element: r.hasPayloadElement }));
        ctx.check('a logo that is not an embedded image never reaches the document',
          r.badWatermark === 0, String(r.badWatermark));
        ctx.check('an embedded image logo still prints as the watermark',
          r.goodWatermark === 1 && /^data:image\/png;base64,/.test(String(r.goodSrc)), JSON.stringify({ n: r.goodWatermark, src: r.goodSrc }));
        ctx.check('the print document is sandboxed and scripts inside it are not allowed',
          typeof r.sandbox === 'string' && /allow-same-origin/.test(r.sandbox) && !/allow-scripts/.test(r.sandbox), String(r.sandbox));
        ctx.check('the toolbar buttons are wired from the page, so they work without script in the frame',
          r.printWired === true && r.closeWired === true, JSON.stringify({ print: r.printWired, close: r.closeWired }));
        ctx.check('and the close button really closes the print document', r.closedAfterClick === true, String(r.closedAfterClick));
        ctx.check('nothing in the payload ran', r.pwned === 0, String(r.pwned));
        return r;
      },
    },
    {
      id: 'RW2', group: 'RW',
      title: 'R-004: a payload stored as a blacklist reason or as a product type shows up as text on both screens, and builds no element',
      run: async ctx => {
        const r = await ctx.app.run(`
          const PAY='<img src=x onerror="window.__pwned=1">';
          const out={};
          window.__pwned=0;
          // the blacklist reason, written the way the shop writes it
          const cl=C.clients[0];
          await idbPut('clients', Object.assign({}, cl, {blacklisted:true, blacklistedReason:'سبب '+PAY, blacklistedAt:'2026-12-15'}));
          C.clients=await idbAll('clients');
          renderBlacklist();
          const bl=document.getElementById('blTbody');
          out.blRows=bl?bl.querySelectorAll('tr').length:0;
          out.blImgs=bl?bl.querySelectorAll('img').length:-1;
          out.blText=bl?String(bl.textContent||'').indexOf(PAY)>=0:false;
          // the product type
          const pr=C.products[0];
          await idbPut('products', Object.assign({}, pr, {itemType:PAY}));
          C.products=await idbAll('products');
          await renderProds();
          const pt=document.getElementById('prTbody');
          out.prRows=pt?pt.querySelectorAll('tr').length:0;
          out.prImgs=pt?pt.querySelectorAll('img').length:-1;
          out.prText=pt?String(pt.textContent||'').indexOf(PAY)>=0:false;
          out.pwned=Number(window.__pwned)||0;
          return out;`);
        ctx.check('the blacklist table rendered the client', r.blRows > 0, String(r.blRows));
        ctx.check('the stored reason appears as text', r.blText === true, String(r.blText));
        ctx.check('and builds no element on the blacklist screen', r.blImgs === 0, String(r.blImgs));
        ctx.check('the products table rendered the product', r.prRows > 0, String(r.prRows));
        ctx.check('the stored product type appears as text', r.prText === true, String(r.prText));
        ctx.check('and builds no element on the products screen', r.prImgs === 0, String(r.prImgs));
        ctx.check('nothing in either payload ran', r.pwned === 0, String(r.pwned));
        return r;
      },
    },
    {
      id: 'RW3', group: 'RW',
      title: 'R-004: a file carrying markup in a product type or in a record id, or a logo that is not an embedded image, is refused with nothing changed',
      run: async ctx => {
        const before = JSON.stringify(ctx.be.snapshot());
        const PAY = '<img src=x onerror="window.__pwned=1">';
        // (a) markup in a product type: refused before any write
        const badType = backup({ products: [{ id: 1, name: 'صنف', price: 10, cost: 6, unit: '', itemType: PAY }] });
        const r1 = await ctx.app.importText(badType, { filename: 'bad-type.json' });
        const afterBad = JSON.stringify(ctx.be.snapshot());
        // (b) markup in a record id: refused before any write
        const badId = backup({ clients: [{ id: '1"><img src=x>', name: 'عميل', phone: '', address: '', delegateId: null, route: '', notes: '', settlementMonths: [] }] });
        const r2 = await ctx.app.importText(badId, { filename: 'bad-id.json' });
        const afterBadId = JSON.stringify(ctx.be.snapshot());
        // (c) a logo that is not an embedded image: imported, logo dropped and named
        const badLogo = backup({ settings: { company: 'محل الملف', invPrefix: 'INV', seeded: true, adminUser: 'admin', nextInvNum: 3, nextRetNum: 2, nextClId: 2, nextPrId: 2, nextDlId: 2, nextAdjId: 2, logo: 'javascript:window.__pwned=1' } });
        const r3 = await ctx.app.importText(badLogo, { filename: 'bad-logo.json' });
        const afterBadLogo = JSON.stringify(ctx.be.snapshot());
        const st = await ctx.app.run(`let s=null; try{ s=await idbGetSettings(); }catch(e){} return { logo:String((s&&s.logo)||''), products:(await idbAll('products')).length, clients:(await idbAll('clients')).length };`);
        // (d) a clean file imports
        const r4 = await ctx.app.importText(backup({}), { filename: 'clean.json' });
        const st2 = await ctx.app.run(`return { products:(await idbAll('products')).length, clients:(await idbAll('clients')).length };`);
        ctx.check('a file carrying markup in a product type is refused', r1.toasts.some(t => /تم رفض الملف ولم يتغيّر شيء/.test(t)), JSON.stringify(r1.toasts));
        ctx.check('and the refusal names the field and a count', r1.toasts.some(t => /نوع صنف غير صالح/.test(t)), JSON.stringify(r1.toasts));
        ctx.check('with nothing written to the database', before === afterBad, before === afterBad ? '' : 'the store differs');
        ctx.check('a file carrying markup in a record id is refused', r2.toasts.some(t => /clients\[0\] معرّفه غير صالح/.test(t)), JSON.stringify(r2.toasts));
        ctx.check('with nothing written to the database either', before === afterBadId, before === afterBadId ? '' : 'the store differs');
        ctx.check('a file whose logo is not an embedded image is refused, naming the logo', r3.toasts.some(t => /شعار الملف ليس صورة مضمّنة صالحة — رُفض الملف/.test(t)), JSON.stringify(r3.toasts));
        ctx.check('and nothing from that file was written either', afterBadLogo === afterBadId, 'the store differs');
        ctx.check('no logo from that file is stored', st.logo === '', JSON.stringify(st.logo));
        ctx.check('a clean file imports its records', st2.products === 1 && st2.clients === 1, JSON.stringify(st2));
        return {
          badTypeToasts: r1.toasts, badIdToasts: r2.toasts,
          unchangedType: before === afterBad, unchangedId: before === afterBadId,
          logo: st.logo,
          counts: st2,
        };
      },
    },
  ];
}


