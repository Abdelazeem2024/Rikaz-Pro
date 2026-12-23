// cases-r004b.mjs — R-004 sink table. One row per sink: where the payload enters through an
// ordinary field, which surface draws it, and the assertion that it appears as literal text with
// no element built from it. Kept in its own module so a bad edit here cannot touch the cases file.
export function sinkTableCases() {
  return [
    {
      id: 'RW4', group: 'RW',
      title: 'R-004 sink table: a payload carried by a delegate name or a product name is drawn as literal text on the dropdown, the invoice row and the products list, and builds no element',
      run: async ctx => {
        const r = await ctx.app.run(`
          const PAY='<img src=x onerror="window.__pwned=1">';
          const out={rows:[]};
          window.__pwned=0;
          const built = el => el ? el.querySelectorAll('img,script,iframe,object,embed').length : -1;

          // row 1: a delegate name, drawn in the delegate dropdown the app fills
          const dl0=C.delegates[0];
          await idbPut('delegates', Object.assign({}, dl0, {name:'مندوب '+PAY}));
          C.delegates=await idbAll('delegates');
          refreshAllDDs();
          const sel=document.getElementById('invDl');
          const opt=[].slice.call((sel&&sel.options)||[]).find(o=>String(o.textContent||'').indexOf(PAY)>=0);
          out.rows.push({ sink:'delegate name on a dropdown option', ok:!!opt, built:built(sel),
                          seen: opt?String(opt.textContent||'').slice(0,60):'' });

          // row 2: a product name, drawn in the product-name box of an invoice row
          const pr=C.products[0];
          await idbPut('products', Object.assign({}, pr, {name:'صنف '+PAY}));
          C.products=await idbAll('products');
          go('invoice');
          document.getElementById('invRows').innerHTML=''; rowCnt=0;
          addRow(pr.id, 'صنف '+PAY, '1', '10', 'مغذي');
          const rowEl=document.getElementById('invRows');
          const box=rowEl?rowEl.querySelector('input'):null;
          out.rows.push({ sink:'product name in the invoice row box',
                          ok: box? String(box.value||'').indexOf(PAY)>=0 : false,
                          built: built(rowEl), seen: box?String(box.value||'').slice(0,60):'' });

          // row 3: the same product name, drawn in the products list
          await renderProds();
          const tbody=document.getElementById('prTbody');
          out.rows.push({ sink:'product name on the products list',
                          ok: tbody? String(tbody.textContent||'').indexOf(PAY)>=0 : false,
                          built: built(tbody), seen: tbody?String(tbody.textContent||'').replace(/\\s+/g,' ').slice(0,80):'' });

          out.pwned=Number(window.__pwned)||0;
          return out;`);
        for (const row of r.rows) {
          ctx.check(`drawn as text: ${row.sink}`, row.ok === true, JSON.stringify(row));
          ctx.check(`no element built from it: ${row.sink}`, row.built === 0, JSON.stringify(row));
        }
        ctx.check('nothing in any payload ran', r.pwned === 0, String(r.pwned));
        return r;
      },
    },
  ];
}
