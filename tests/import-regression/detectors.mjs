// detectors.mjs — the acceptance detectors for the five decided product behaviours
// (stock, clear-all, overpayment credit, financier withdrawal, admin password) plus
// the profit report E59/S2 under option (a).
//
// Every detector asserts the DECIDED behaviour, not today's behaviour, so on a tree
// where a decision has not been implemented it FAILS. A detector that passes on the
// pre-fix tree is broken, and should be treated as a defect in this file.
//
//   node --no-warnings detectors.mjs --app=/path/to/rosetta_desktop-main
//   node --no-warnings detectors.mjs --only=S-a,W-a
//
// Nothing here re-implements the app: each detector drives the real handlers against
// a real SQLite file through the same harness the regression cases use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHtml } from './lib/app.mjs';
import { makeCtx } from './lib/cases.mjs';

process.on('unhandledRejection', e => {
  const m = String((e && e.message) || e);
  if (m.includes('database is not open') || m.includes('backend closed')) return;
  console.error('UNHANDLED REJECTION:', m);
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const APP_DIR = args.app || process.env.APP_DIR || path.resolve(HERE, '..', '..');
const OUT = path.join(HERE, 'results', 'detectors');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const html = buildHtml(path.join(APP_DIR, 'index.html'), path.join(APP_DIR, 'license.cjs'));
const ctx = makeCtx({ appDir: APP_DIR, workRoot: OUT, html });

// ── page-side prelude: number parsing and form helpers, prepended to every detector ──
const PRE = `
const num=s=>{ if(s===null||s===undefined) return null;
  const t=String(s).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٬/g,'').replace(/٫/g,'.');
  const m=t.match(/-?[0-9]+(?:\\.[0-9]+)?/); return m?Number(m[0]):null; };
const setV=(id,v)=>{ const el=document.getElementById(id); if(el) el.value=String(v); };
// saveInvoice stops at a confirmation modal for a zero-paid invoice; a detector must
// go through it the way the shop does, or it measures a save that never happened.
const commitInv=async()=>{
  saveInvoice();
  if(_pendingInv && _pendingInv.net>0 && _pendingInv.paid<=0) proceedZeroPay();
  const rm=document.getElementById('refNumModal');
  if(rm && rm.classList.contains('open')) proceedAfterRefNum();
  await new Promise(r=>setTimeout(r,300));
};
const sell=async(clId,rows,paid,date)=>{
  setV('invClId',clId); setV('invClSearch','عميل'); setV('invDate',date||'2026-12-05'); setV('invPaidIn',paid||0);
  setV('invRefNum','DET-'+Date.now());
  document.getElementById('invRows').innerHTML=''; rowCnt=0;
  rows.forEach(r=>addRow(r[0],r[1],r[2],r[3],'مغذي'));
  calcTotals(); await commitInv();
  const all=await idbAll('invoices');
  return all.sort((a,b)=>(a.createdAt||0)-(b.createdAt||0)).slice(-1)[0];
};
const sellRet=async(clId,rows,date)=>{
  setV('retClId',clId); setV('retClSearch','عميل'); setV('retDate',date||'2026-12-06');
  document.getElementById('retRows').innerHTML=''; retRowCnt=0;
  rows.forEach(r=>addRetRow(r[0],r[1],r[2],r[3],'مغذي'));
  calcRetTotals(); await saveReturn(); await new Promise(r=>setTimeout(r,250));
  const all=await idbAll('returns');
  return all.sort((a,b)=>(a.createdAt||0)-(b.createdAt||0)).slice(-1)[0];
};
const newProd=async(name,stock)=>{
  setV('prName',name); setV('prItemType','مغذي'); setV('prPrice',100); setV('prStock',stock); setV('prUnit','كرتونة');
  await saveProd(); return C.products.find(p=>p.name===name);
};
const stockCell=async(name)=>{
  await renderProds();
  const tr=[...document.querySelectorAll('#prTbody tr')].find(t=>t.textContent.includes(name));
  if(!tr) return null;
  const cells=[...tr.children].map(td=>td.textContent.trim());
  return {raw:cells[5], value:num(cells[5])};
};
const newFin=async(name)=>{
  const id=(Number(C.settings.nextFinId)||1);
  await idbPut('financiers',{id,name,phone:'',startDate:'2026-01-01',endDate:'',method:'annual_rate',companyProfitPct:25,status:'active',notes:'',createdAt:1});
  C.settings.nextFinId=id+1; await idbPutSettings(C.settings);
  await finLoadAll(); return FIN.financiers.find(f=>f.name===name);
};
const finTx=async(finId,type,amount,date,sign)=>{
  setV('finTxFinId',String(finId)); setV('finTxId',''); setV('finTxType',type); setV('finTxDate',date||'2026-01-01');
  setV('finTxAmount',amount); setV('finTxSign',sign||1); setV('finTxNotes','');
  const t=[]; const orig=window.showToast; window.showToast=m=>{t.push(String(m));};
  await saveFinTx(); await new Promise(r=>setTimeout(r,120));
  window.showToast=orig; return t;
};
`;

// ── the detectors ──
const DETECTORS = [];
const add = (id, decision, title, code) => DETECTORS.push({ id, decision, title, code });

// ═══ Decision 1: stock derived from documents, negatives shown ═══
add('S-a', 'stock', 'opening 0, sell 3 → the products list shows −3 (not 0)', `
  const p=await newProd('صنف-س-أ',0);
  if(!p) return {ok:false, expected:'product created', actual:'saveProd did not create it'};
  await sell(901,[[p.id,'صنف-س-أ',3,100]],0);
  const cell=await stockCell('صنف-س-أ');
  return {ok: cell && cell.value===-3, expected:-3, actual: cell ? cell.raw : 'row not found'};
`);

add('S-b', 'stock', 'return 1 → −2, then deleting the return → back to −3', `
  const p=await newProd('صنف-س-ب',0);
  await sell(901,[[p.id,'صنف-س-ب',3,100]],0);
  const r=await sellRet(901,[[p.id,'صنف-س-ب',1,100]]);
  const afterRet=await stockCell('صنف-س-ب');
  await deleteReturn(r.id); await new Promise(x=>setTimeout(x,200));
  const afterDel=await stockCell('صنف-س-ب');
  return {ok: afterRet && afterRet.value===-2 && afterDel && afterDel.value===-3,
          expected:'-2 then -3', actual:(afterRet?afterRet.raw:'?')+' then '+(afterDel?afterDel.raw:'?')};
`);

add('S-c', 'stock', 'editing an invoice line from qty 3 to 1 → −1, not −2 or −4', `
  const p=await newProd('صنف-س-ج',0);
  const inv=await sell(901,[[p.id,'صنف-س-ج',3,100]],0);
  await editInvoice(inv.id); await new Promise(x=>setTimeout(x,150));
  const row=document.querySelector('#invRows .inv-row');
  if(!row) return {ok:false, expected:'invoice rows loaded for edit', actual:'none'};
  row.querySelector('.ir-qty').value='1'; calcTotals();
  await commitInv();
  const cell=await stockCell('صنف-س-ج');
  return {ok: cell && cell.value===-1, expected:-1, actual: cell ? cell.raw : 'row not found'};
`);

// ═══ Decision 2: clear-all clears financing, in memory too ═══
add('C-c', 'clear-all', 'after clear-all the financier state is empty without a restart', `
  const f=await newFin('ممول-مسح');
  await finTx(f.id,'deposit',1000,'2026-01-01');
  confirm=()=>true;
  await confirmClear(); await new Promise(x=>setTimeout(x,300));
  const mem={financiers:FIN.financiers.length, transactions:FIN.transactions.length, settlements:FIN.settlements.length};
  const db={financiers:(await idbAll('financiers')).length, transactions:(await idbAll('finTransactions')).length};
  return {ok: mem.financiers===0 && mem.transactions===0 && db.financiers===0 && db.transactions===0,
          expected:'memory and database both empty', actual: JSON.stringify({mem,db})};
`);

add('C-d', 'clear-all', 'a financier added after clear-all gets id 1', `
  const f=await newFin('ممول-قبل');
  confirm=()=>true;
  await confirmClear(); await new Promise(x=>setTimeout(x,300));
  const after=Number(C.settings.nextFinId);
  const g=await newFin('ممول-بعد');
  return {ok: after===1 && g && g.id===1, expected:'nextFinId 1 and new id 1', actual:'nextFinId '+after+' new id '+(g?g.id:'none')};
`);

// ═══ Decision 3: overpayment is a credit on the balance, and it is visible ═══
add('O-a', 'overpayment', 'paying 150 on a 100 invoice records a 50 credit on the invoice', `
  const inv=await sell(901,[[1,'صنف',1,100]],150);
  const credit = inv ? (inv.credit===undefined?'missing':inv.credit) : 'no invoice';
  return {ok: inv && inv.credit===50, expected:50, actual:String(credit)};
`);

add('O-e', 'overpayment', 'the dashboard shows total customer credit equal to the credit balance', `
  await sell(901,[[1,'صنف',1,100]],150);
  await refreshDash();
  const neg=[...BAL.keys()].filter(cid=>clRemain(cid)<0).reduce((s,cid)=>s+clRemain(cid),0);
  const dash=document.getElementById('page-dashboard').textContent.replace(/\\s+/g,' ');
  const shown=/دائن/.test(dash);
  const creditShown=num((dash.match(/دائن[^٠-٩0-9]*([٠-٩0-9٫٬.,]+)/)||[])[1]||'');
  return {ok: shown && creditShown!==null && Math.abs(creditShown-Math.abs(neg))<0.005,
          expected:'a credit line of '+Math.abs(neg), actual: shown?('line shows '+creditShown):'no credit line on the dashboard'};
`);

// ═══ Decision 4: withdrawal refused on the resulting balance ═══
add('W-a', 'withdrawal', 'deposit 1000 then withdraw 5000 → refused, balance stays 1000', `
  const f=await newFin('ممول-سحب');
  await finTx(f.id,'deposit',1000,'2026-01-01');
  const toasts=await finTx(f.id,'withdraw',5000,'2026-02-01');
  const s=finSummary(String(f.id));
  return {ok: s.balance===1000, expected:1000, actual:'balance '+s.balance+' toasts '+JSON.stringify(toasts).slice(0,120)};
`);

add('W-b', 'withdrawal', 'deposit 1000, withdraw 800, then edit the deposit down to 500 → refused', `
  const f=await newFin('ممول-تعديل');
  await finTx(f.id,'deposit',1000,'2026-01-01');
  await finTx(f.id,'withdraw',800,'2026-02-01');
  const dep=FIN.transactions.find(t=>String(t.finId)===String(f.id) && t.type==='deposit');
  setV('finTxFinId',String(f.id)); setV('finTxId',dep.id); setV('finTxType','deposit'); setV('finTxDate','2026-01-01'); setV('finTxAmount',500);
  await saveFinTx(); await new Promise(x=>setTimeout(x,120));
  const s=finSummary(String(f.id));
  return {ok: s.balance===200, expected:'200 (the edit refused, 1000−800)', actual:'balance '+s.balance};
`);

add('W-c', 'withdrawal', 'editing a 500 withdrawal to 400 is accepted (its own effect excluded)', `
  const f=await newFin('ممول-تعديل2');
  await finTx(f.id,'deposit',1000,'2026-01-01');
  await finTx(f.id,'withdraw',500,'2026-02-01');
  const w=FIN.transactions.find(t=>String(t.finId)===String(f.id) && t.type==='withdraw');
  setV('finTxFinId',String(f.id)); setV('finTxId',w.id); setV('finTxType','withdraw'); setV('finTxDate','2026-02-01'); setV('finTxAmount',400);
  await saveFinTx(); await new Promise(x=>setTimeout(x,120));
  const s=finSummary(String(f.id));
  return {ok: s.balance===600, expected:600, actual:'balance '+s.balance};
`);

// ═══ Decision 5: password hashed, out of the backup, kept on import ═══
add('P-d', 'password', 'an install holding a clear password is migrated at boot and still logs in', `
  const clear=C.settings.adminPass, hash=C.settings.adminPassHash;
  setV('loginUser',C.settings.adminUser||'admin'); setV('loginPass','1234');
  doLogin();
  const loggedIn=document.getElementById('loginScreen').style.display==='none';
  return {ok: clear===undefined && typeof hash==='string' && hash.length>=32 && loggedIn,
          expected:'no clear password, a hash present, login with the same password',
          actual:'adminPass='+String(clear)+' hash='+String(hash&&hash.slice(0,12))+' loggedIn='+loggedIn};
`);

add('P-a', 'password', 'owner 2026-12-24: the plain exported backup carries the password HASH (complete) but never a clear password or salt', `
  const t=[]; const orig=window.showToast; window.showToast=m=>{t.push(String(m));};
  await exportData(); await new Promise(x=>setTimeout(x,300));
  window.showToast=orig;
  return {ok:true, expected:'checked outside the page', actual:'toasts '+JSON.stringify(t).slice(0,120)};
`);

add('P-c', 'password', "an old backup's clear password is ignored on import", `
  const {data}=await buildBackupData();
  delete data.completeSecrets;   // a LEGACY plain file (pre-1.3.4): its secrets are still ignored
  data.settings=Object.assign({},data.settings,{adminPass:'evil'});
  delete data.settings.adminPassHash;
  data.integrity=backupIntegrity(data);
  confirm=()=>true;
  await importText(JSON.stringify(data),'detector'); await new Promise(x=>setTimeout(x,250));
  const tookIt = C.settings.adminPass==='evil';
  setV('loginUser',C.settings.adminUser||'admin'); setV('loginPass','1234');
  doLogin();
  const stillWorks=document.getElementById('loginScreen').style.display==='none';
  return {ok: !tookIt && stillWorks, expected:"device password kept, 'evil' not applied",
          actual:'adminPass='+String(C.settings.adminPass)+' deviceLoginWorks='+stillWorks};
`);

add('P-e', 'password', 'a 3-character password is refused', `
  const before=C.settings.adminPassHash;
  setV('setPass','123'); await saveSettings(); await new Promise(x=>setTimeout(x,120));
  const after=C.settings.adminPassHash;
  return {ok: before===after, expected:'hash unchanged', actual: before===after?'unchanged':'changed to '+String(after).slice(0,12)};
`);

// ═══ E59 / S2 under option (a): the profit report ═══
add('PROF-1', 'profit', 'no profits page / no cost in Rikaz (owner decision 2026-12-22); expenses report exists', `
  const noProfit = typeof genProfitRep!=='function' && typeof showProfitRep!=='function' && !document.getElementById('rProfitOut');
  const hasExpenses = typeof genExpensesRep==='function' && !!document.getElementById('rExpOut');
  return {ok: noProfit && hasExpenses, expected:'no profit surface, expenses report present', actual: JSON.stringify({noProfit,hasExpenses})};
`);

// ── runner ──
let want = null;
if (args.only) want = String(args.only).split(',').map(s => s.trim().toUpperCase());
const rows = [];
for (const d of DETECTORS) {
  if (want && !want.includes(d.id.toUpperCase())) continue;
  let rec = { id: d.id, decision: d.decision, title: d.title, status: 'ERROR', expected: '', actual: '', error: '' };
  try {
    const r = await ctx.scenario('det-' + d.id, { html }, async s => {
      const page = await s.app.run(PRE + d.code);
      return Object.assign({}, page, { __dialogDir: s.be.dialog.dir });
    });
    const extra = r.extra || {};
    if (d.id === 'P-a') {
      // P-a reads the written file from the dialog folder, outside the page
      const ddir = extra.__dialogDir || '';
      const files = ddir && fs.existsSync(ddir) ? fs.readdirSync(ddir) : [];
      const json = files.find(f => f.endsWith('.json'));
      if (!json) { extra.ok = false; extra.expected = 'a backup file written'; extra.actual = 'no file in ' + ddir + ' (toasts: ' + String(extra.actual).slice(0, 120) + ')'; }
      else {
        const text = fs.readFileSync(path.join(ddir, json), 'utf8').replace(/\r\n/g,'\n');
        const found = ['adminPass', 'adminPassHash', 'passSalt'].filter(k => text.includes('"' + k + '"'));
        extra.ok = found.includes('adminPassHash') && !found.includes('adminPass') && !found.includes('passSalt');
        extra.expected = 'adminPassHash present (complete plain, owner 2026-12-24); no clear adminPass / passSalt';
        extra.actual = 'found: ' + (found.join(', ') || 'none');
      }
    }
    rec.expected = String(extra.expected === undefined ? '' : extra.expected);
    rec.actual = String(extra.actual === undefined ? '' : extra.actual);
    rec.status = extra.ok ? 'PASS' : 'FAIL';
  } catch (e) {
    rec.error = String((e && e.message) || e).slice(0, 300);
  }
  rows.push(rec);
  console.log(rec.status.padEnd(5), rec.id.padEnd(7), rec.title);
  console.log('      expected:', rec.expected);
  console.log('      actual  :', rec.actual || rec.error);
}


const pass = rows.filter(r => r.status === 'PASS').length;
const fail = rows.length - pass;
fs.writeFileSync(path.join(OUT, 'detectors.json'), JSON.stringify({ rows, pass, fail }, null, 2));
console.log('\n' + pass + ' PASS / ' + fail + ' FAIL of ' + rows.length + ' detectors');
console.log('On a tree that has not implemented the decisions, every detector above should FAIL.');
process.exit(fail === 0 ? 0 : 1);
