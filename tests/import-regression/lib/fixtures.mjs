// fixtures.mjs — deterministic synthetic data.
// The "old version" export mimics what the Windows version that the customer
// actually runs writes out: the six stores it knew about, no adjustments, no
// financiers module, no extraStores/localState/counts envelope.

import crypto from 'node:crypto';

export const round2 = v => Math.round((Number(v) || 0) * 100) / 100;
// دفعة ٥٩: التاريخ المحلي لا UTC. toISOString يقرأ تاريخ غرينتش، فبعد منتصف الليل في القاهرة
// (UTC+2) يعطي أمس، و«فواتير اليوم» في اللوحة تُقرأ صفرًا — نفس صنف الخطأ الذي جعل شريحة العمر تزيح يومًا.
const ymd = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
export const today = () => ymd(new Date());
const daysAgo = n => { const d=new Date(); d.setDate(d.getDate()-n); return ymd(d); };

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ['أحمد سيد', 'محمد فتحي', 'مصطفى كامل', 'سعيد عبد الله', 'حسن علي', 'إبراهيم نصر',
  'خالد رشاد', 'عمر صلاح', 'ياسر منير', 'طارق سمير', 'وليد حمدي', 'شريف عادل'];
const ROUTES = ['المركز', 'الشمال', 'الجنوب', 'الشرق'];
const PRODS = [['مبيد حشري A', 'حشري وفطري'], ['مبيد حشري B', 'حشري وفطري'], ['سماد ورقى', 'مغذي'],
  ['سماد أرضى', 'مغذي'], ['مبيد فطري C', 'حشري وفطري'], ['عناصر صغرى', 'مغذي'],
  ['مبيد حشري D', 'حشري وفطري'], ['محفز نمو', 'مغذي']];

function baseStores() {
  const rnd = mulberry32(20261213);
  const delegates = [1, 2, 3].map(i => ({ id: i, name: 'مندوب ' + i, phone: '0100000000' + i, commRate: 3 }));
  const clients = NAMES.map((name, k) => ({
    id: k + 1, name, phone: '010100000' + String(k + 1).padStart(2, '0'),
    address: 'عنوان ' + (k + 1), delegateId: (k % 3) + 1, route: ROUTES[k % 4],
    notes: '', settlementMonths: [],
  }));
  const products = PRODS.map(([name, itemType], k) => ({
    id: k + 1, name, itemType, unit: 'لتر', price: round2(100 + k * 25), costPrice: 0, stock: 100 + k * 10, notes: '',
  }));
  const invoices = [];
  for (let i = 0; i < 40; i++) {
    const cl = clients[Math.floor(rnd() * clients.length)];
    const nItems = 1 + Math.floor(rnd() * 3);
    const items = [];
    let net = 0;
    for (let k = 0; k < nItems; k++) {
      const p = products[Math.floor(rnd() * products.length)];
      const qty = 1 + Math.floor(rnd() * 5);
      const price = p.price;
      const total = round2(qty * price);
      items.push({ prodId: p.id, prodName: p.name, qty, price, total, itemType: p.itemType });
      net = round2(net + total);
    }
    const mode = i % 4; // 0 = unpaid, 1 = partial, 2 = full, 3 = overpaid
    const paid = mode === 0 ? 0 : mode === 1 ? round2(net * 0.4) : mode === 2 ? net : round2(net + 15);
    invoices.push({
      id: 'inv-' + String(i + 1).padStart(4, '0'),
      num: 1001 + i,
      date: i % 7 === 0 ? today() : daysAgo(1 + (i % 45)),
      clientId: cl.id, delegateId: cl.delegateId, route: cl.route,
      items, net, paid, remain: round2(Math.max(0, net - paid)),
      refNum: '', createdAt: 1765000000000 + i * 1000,
    });
  }
  const returns = [0, 1, 2, 3, 4, 5].map(i => {
    const cl = clients[i + 2];
    const p = products[i % products.length];
    const qty = 1 + (i % 3);
    const total = round2(qty * p.price);
    return {
      id: 'ret-' + String(i + 1).padStart(4, '0'), num: i + 1,
      date: i === 0 ? today() : daysAgo(2 + i * 3),
      clientId: cl.id, delegateId: cl.delegateId, route: cl.route,
      items: [{ prodId: p.id, prodName: p.name, qty, price: p.price, total, itemType: p.itemType }],
      total, reason: 'تالف', createdAt: 1765100000000 + i * 1000,
    };
  });
  return { clients, products, delegates, invoices, returns };
}

// Export produced by the OLD Windows version (no adjustments / financiers /
// extraStores / localState / counts envelope).
export function oldExport() {
  const s = baseStores();
  return {
    app: 'Rikaz Pro',
    version: 8,
    exportDate: '2026-11-30T10:00:00.000Z',
    settings: {
      company: 'شركة روزيتا المتحدة للمبيدات الزراعية', address: 'كفر الشيخ', phone: '01000000000',
      commRate: 3, adminUser: 'admin', adminPass: '1234', invPrefix: 'INV',
      nextInvNum: 1041, nextRetNum: 7, nextClId: 13, nextPrId: 9, nextDlId: 4, seeded: true,
    },
    clients: s.clients, products: s.products, delegates: s.delegates,
    invoices: s.invoices, returns: s.returns,
  };
}

// Export produced by the CURRENT build (buildBackupData() shape).
export function currentExport() {
  const data = oldExport();
  data.version = 9;
  data.exportDate = '2026-12-13T18:00:00.000Z';
  data.settings = { ...data.settings, nextAdjId: 3, nextFinId: 2, lastBackup: '2026-12-13T18:00:00.000Z' };
  data.adjustments = [
    { id: 'adj-0001', num: 1, clientId: 3, delegateId: 1, date: daysAgo(10), amount: 100, kind: 'deduct', reason: 'خصم', balanceBefore: 0, balanceAfter: -100, createdAt: 1765200000000 },
    { id: 'adj-0002', num: 2, clientId: 5, delegateId: 2, date: daysAgo(4), amount: 50.5, kind: 'deduct', reason: 'تسوية', balanceBefore: 0, balanceAfter: -50.5, createdAt: 1765300000000 },
  ];
  data.financiers = [{ id: 'fin-0001', code: 'F1', name: 'ممول أول', phone: '011', notes: '', createdAt: 1765000000000 }];
  data.finTransactions = [
    { id: 'fintx-0001', finId: 'fin-0001', type: 'in', amount: 10000, date: daysAgo(20), notes: '', createdAt: 1765000000000 },
    { id: 'fintx-0002', finId: 'fin-0001', type: 'out', amount: 2500, date: daysAgo(12), notes: '', createdAt: 1765100000000 },
    { id: 'fintx-0003', finId: 'fin-0001', type: 'profit', amount: 750.25, date: daysAgo(5), notes: '', createdAt: 1765200000000 },
  ];
  data.finSettlements = [{ id: 'finset-0001', finId: 'fin-0001', date: daysAgo(3), amount: 1000, profitDue: 1000, method: 'manual', periodFrom: daysAgo(33), periodTo: daysAgo(3), notes: '', createdAt: 1765300000000 }];
  data.extraStores = {
    priceHistory: [
      { id: 'ph-0001', prodId: 1, price: 100, date: daysAgo(30) },
      { id: 'ph-0002', prodId: 1, price: 120, date: daysAgo(10) },
      { id: 'ph-0003', prodId: 2, price: 125, date: daysAgo(9) },
      { id: 'ph-0004', prodId: 3, price: 150, date: daysAgo(8) },
      { id: 'ph-0005', prodId: 4, price: 175, date: daysAgo(7) },
    ],
  };
  data.localState = { rosettaHCLog_v3: '[{"ts":1765000000000,"ok":true}]', rosettaDraft: '{"clId":"1"}' };
  data.counts = {
    clients: data.clients.length, products: data.products.length, delegates: data.delegates.length,
    invoices: data.invoices.length, returns: data.returns.length, adjustments: data.adjustments.length,
    financiers: data.financiers.length, finTransactions: data.finTransactions.length,
    finSettlements: data.finSettlements.length, 'extra:priceHistory': data.extraStores.priceHistory.length,
  };
  return seal(data);
}

// The state already on the customer's machine before the import runs.
export function preState() {
  return {
    settings: {
      seeded: true, company: 'بيانات حالية على الجهاز', address: 'قديم', phone: '0', commRate: 3,
      adminUser: 'admin', adminPass: '1234', invPrefix: 'INV',
      nextInvNum: 2001, nextRetNum: 3, nextClId: 904, nextPrId: 3, nextDlId: 2, nextAdjId: 3, nextFinId: 2,
      autoBackup: { enabled: false, dir: '', lastDate: '', lastAt: 0, lastFile: '', lastError: '', lastCount: 0 },
    },
    clients: [
      { id: 901, name: 'عميل حالي 1', phone: '0100', address: '', delegateId: 901, route: 'المركز', notes: '', settlementMonths: [] },
      { id: 902, name: 'عميل حالي 2', phone: '0101', address: '', delegateId: 901, route: 'الشمال', notes: '', settlementMonths: [] },
      { id: 903, name: 'عميل حالي 3', phone: '0102', address: '', delegateId: 901, route: 'الجنوب', notes: '', settlementMonths: [] },
    ],
    products: [
      { id: 901, name: 'صنف حالي 1', itemType: 'مغذي', unit: 'لتر', price: 50, costPrice: 0, stock: 5, notes: '' },
      { id: 902, name: 'صنف حالي 2', itemType: 'حشري وفطري', unit: 'لتر', price: 70, costPrice: 0, stock: 5, notes: '' },
    ],
    delegates: [{ id: 901, name: 'مندوب حالي', phone: '0111', commRate: 3 }],
    invoices: [
      { id: 'pre-inv-1', num: 2001, date: daysAgo(3), clientId: 901, delegateId: 901, route: 'المركز', items: [], net: 500, paid: 100, remain: 400, refNum: '', createdAt: 1765000000000 },
      { id: 'pre-inv-2', num: 2002, date: daysAgo(2), clientId: 902, delegateId: 901, route: 'الشمال', items: [], net: 300, paid: 300, remain: 0, refNum: '', createdAt: 1765000001000 },
    ],
    returns: [{ id: 'pre-ret-1', num: 1, date: daysAgo(1), clientId: 903, delegateId: 901, route: 'الجنوب', items: [], total: 50, reason: 'تالف', createdAt: 1765000002000 }],
    adjustments: [
      { id: 'pre-adj-1', num: 1, clientId: 901, delegateId: 901, date: daysAgo(5), amount: 25, reason: 'خصم قديم', balanceBefore: 0, balanceAfter: -25, createdAt: 1765000003000 },
      { id: 'pre-adj-2', num: 2, clientId: 903, delegateId: 901, date: daysAgo(4), amount: 10, reason: 'تسوية قديمة', balanceBefore: 0, balanceAfter: -10, createdAt: 1765000004000 },
    ],
    financiers: [{ id: 'pre-fin-1', code: 'PF1', name: 'ممول قديم', phone: '012', notes: '', createdAt: 1765000005000 }],
    finTransactions: [{ id: 'pre-fintx-1', finId: 'pre-fin-1', type: 'in', amount: 1000, date: daysAgo(6), notes: '', createdAt: 1765000006000 }],
    finSettlements: [{ id: 'pre-finset-1', finId: 'pre-fin-1', date: daysAgo(2), amount: 100, profitDue: 100, method: 'manual', periodFrom: daysAgo(32), periodTo: daysAgo(2), notes: '', createdAt: 1765000007000 }],
    priceHistory: [{ id: 'pre-ph-1', prodId: 901, price: 50, date: daysAgo(30) }, { id: 'pre-ph-2', prodId: 902, price: 70, date: daysAgo(20) }],
  };
}

// E36: the same canonical hash the app writes (stable stringify + SHA-256)
function stableStringify(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}
export function seal(data) {
  const clone = { ...data };
  // counts mirror the rows actually in the file, as buildBackupData writes them
  if (clone.counts && typeof clone.counts === 'object') {
    clone.counts = { ...clone.counts };
    for (const k of Object.keys(clone.counts)) {
      if (Array.isArray(clone[k])) clone.counts[k] = clone[k].length;
      else if (k.startsWith('extra:') && clone.extraStores && Array.isArray(clone.extraStores[k.slice(6)]))
        clone.counts[k] = clone.extraStores[k.slice(6)].length;
    }
  }
  delete clone.integrity;
  delete clone.integritySig;   // R-064: the app's stamp covers neither the stamp nor its signature
  clone.integrity = crypto.createHash('sha256').update(stableStringify(clone), 'utf8').digest('hex');
  return clone;
}

export const STORES = ['clients', 'products', 'delegates', 'invoices', 'returns', 'adjustments',
  'financiers', 'finTransactions', 'finSettlements'];
