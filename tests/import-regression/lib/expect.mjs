// expect.mjs — independent expectations, computed from the source file plus the
// pre-import machine state, using the documented balance rule:
//   remain = sales − paid − returns − adjustments
// Nothing here reads the app; it is the yardstick the app is measured against.
import { round2, today, STORES } from './fixtures.mjs';

// What the database should hold after importing `file` on top of `pre`.
// The app's own rule: a store present in the file is replaced; a store absent
// from the file is left exactly as it was.
export function postState(file, pre) {
  const out = {};
  for (const st of STORES) out[st] = Array.isArray(file[st]) ? file[st] : (pre[st] || []);
  const extra = {};
  for (const [k, v] of Object.entries(file.extraStores || {})) extra[k] = v;
  for (const k of ['priceHistory']) if (!(k in extra)) extra[k] = pre[k] || [];
  out.extraStores = extra;
  out.settings = { ...(pre.settings || {}), ...(file.settings || {}) };
  return out;
}

export function balances(dataset) {
  const m = new Map();
  const ensure = id => { if (!m.has(id)) m.set(id, { sales: 0, paid: 0, returns: 0, adjustments: 0 }); return m.get(id); };
  (dataset.invoices || []).forEach(i => { const b = ensure(i.clientId); b.sales = round2(b.sales + round2(i.net)); b.paid = round2(b.paid + round2(i.paid)); });
  (dataset.returns || []).forEach(r => { const b = ensure(r.clientId); b.returns = round2(b.returns + round2(r.total)); });
  // RK06: adjustments enter by adjNet sign — increase negative, deduct/
  // discount positive, reversal by its origin, unknown kind zero.
  (dataset.adjustments || []).forEach(a => { const b = ensure(a.clientId);
    const v = round2(a.amount);
    const net = a.legacyKindUnknown ? 0
      : a.kind === 'increase' ? -v
      : (a.kind === 'deduct' || a.kind === 'discount') ? v
      : a.kind === 'reversal' ? (a.reversalOrigKind === 'increase' ? -v
          : (a.reversalOrigKind === 'deduct' || a.reversalOrigKind === 'discount') ? v : 0)
      : 0;
    b.adjustments = round2(b.adjustments + net); });
  const out = {};
  for (const [id, b] of m) out[id] = { ...b, remain: round2(b.sales - b.paid - b.returns - b.adjustments) };
  return out;
}

export function screen(dataset) {
  const t = today();
  const tinv = (dataset.invoices || []).filter(i => i.date === t);
  const tret = (dataset.returns || []).filter(r => r.date === t);
  const bal = balances(dataset);
  let debt = 0;
  for (const id of Object.keys(bal)) if (bal[id].remain > 0) debt = round2(debt + bal[id].remain);
  return {
    todaySales: round2(tinv.reduce((s, i) => s + round2(i.net), 0)),
    todayPaid: round2(tinv.reduce((s, i) => s + round2(i.paid), 0)),
    todayInvoices: tinv.length,
    todayReturns: round2(tret.reduce((s, r) => s + round2(r.total), 0)),
    clients: (dataset.clients || []).length,
    totalDebt: debt,
    balances: bal,
  };
}

export function countsOf(dataset) {
  const c = {};
  for (const st of STORES) c[st] = (dataset[st] || []).length;
  c.priceHistory = (dataset.extraStores && dataset.extraStores.priceHistory || []).length;
  return c;
}
