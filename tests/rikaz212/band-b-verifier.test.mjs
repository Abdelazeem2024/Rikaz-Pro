// rikaz212 (held 1.3.48, no version): Band B verifier findings.
// قاعدة اليقين أو التأكد + وكيل اليقين: shipped JS extracted and run
// with worked numbers (transfer-pair witness, damaged records named,
// refresh race, assistant stale prefix, saveProd refusal); the shipped
// Rust SQL refusal fragments extracted from main.rs and executed in
// real SQLite (python3); Rust behavioural proof lives in main.rs unit
// tests (stock_transfer_pair_order_and_id_normalisation,
// stock_damaged_and_bad_id_refusals) — cargo/Tauri tree unavailable on
// this box, CI runs them. Every fix has an in-test negative control:
// reintroducing the defect must change the result.
// External negative control: RIKAZ212_INDEX=<mutant html> or
// RIKAZ212_MAIN_RS=<mutant main.rs> must FAIL this file.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { splitSubprocessLines } from '../subprocess-lines.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(process.env.RIKAZ212_INDEX
  || path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rs = fs.readFileSync(process.env.RIKAZ212_MAIN_RS
  || path.join(root, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g, '\n');

function fnSrc(src, name) {
  let st = src.indexOf('async function ' + name + '(');
  if (st < 0) st = src.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = src.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < src.length; i++) { const ch = src[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return src.slice(st, i + 1); }
  throw new Error(name);
}
const seg = (a, b) => {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  assert.ok(i >= 0 && j > i, a + ' .. ' + b);
  return html.slice(i, j);
};
const coreSrc = 'const _acctKeyCache=new Map();'
  + ['numStrict', 'n2', 'isoDate', 'acctId', 'acctSameId', 'acctKey',
     'acctDocDelegate', 'acctInventory', 'acctCustodyBalances']
    .map(n => fnSrc(html, n)).join('\n');
const custodySeg = seg('/*CUSTODY-CORE-START*/', '/*CUSTODY-CORE-END*/');
const buildCore = (invSrc, balSrc, custSrc) => new Function(
  'const _acctKeyCache=new Map();'
  + ['numStrict', 'n2', 'isoDate', 'acctId', 'acctSameId', 'acctKey', 'acctDocDelegate']
    .map(n => fnSrc(html, n)).join('\n')
  + invSrc + balSrc + custSrc
  + ';return {acctInventory, acctCustodyBalances, custodyCompute};')();
const C = buildCore(fnSrc(html, 'acctInventory'), fnSrc(html, 'acctCustodyBalances'), custodySeg);

// Witness: buy 10, load 5 to delegate 7, transfer 5 to 8 (in-id 'aaa'
// before out-id 'zzz', same createdAt), sell 5 by 8 => warehouse 5.
const witness = (inCa = 3, withSale = true) => ({
  clients: [{ id: '001', delegateId: '008' }], openings: [],
  purchases: [{ id: 'p1', date: '2027-01-01', createdAt: 1, items: [{ prodId: 12, qty: 10 }] }],
  purchaseReturns: [],
  custodyMoves: [
    { id: 'm1', kind: 'load', delegateId: '007', prodId: '0012', qty: 5, date: '2027-01-02', createdAt: 2 },
    { id: 'aaa', kind: 'transferIn', delegateId: '008', fromDelegateId: '007', prodId: '0012', qty: 5, pairId: 'x1', date: '2027-01-03', createdAt: inCa },
    { id: 'zzz', kind: 'transferOut', delegateId: 7, toDelegateId: 8, prodId: 12, qty: 5, pairId: 'x1', date: '2027-01-03', createdAt: 3 },
  ],
  invoices: withSale
    ? [{ id: 'i1', clientId: 1, date: '2027-01-04', createdAt: 4, items: [{ prodId: '0012', qty: 5 }] }]
    : [],
  returns: [],
});
const whOf = (core, book) => {
  const inv = core.acctInventory(book, '2027-01-31');
  return { inv, qty: [...inv.byProduct.values()].reduce((a, r) => a + r.qty, 0) };
};

test('1) transfer pair: out before in within seq2 on all JS surfaces', () => {
  for (const inCa of [3, 2]) { // same createdAt, and legacy in stamped earlier
    const { inv, qty } = whOf(C, witness(inCa));
    assert.equal(qty, 5, 'warehouse 5 not 0, inCa=' + inCa);
    assert.equal(inv.byProduct.size, 1, '0012 groups with 12');
    assert.ok(inv.byProduct.has('12'));
    assert.deepEqual(inv.problems, []);
    const bal = C.acctCustodyBalances(witness(inCa, false), '2027-01-31');
    const r8 = bal.get(JSON.stringify(['8', '12']));
    assert.equal(r8.sound, 5, 'receiver custody 5');
    assert.equal(r8.excessTransfer, 0);
    assert.equal(bal.get(JSON.stringify(['7', '12'])).sound, 0);
    const comp = C.custodyCompute({
      moves: witness(inCa, false).custodyMoves, invoices: [], returns: [],
      products: [{ id: 12, name: 'صنف', unit: '' }], clients: [],
      delegateId: 8, cutoff: '2027-01-03', today: '2027-01-03',
    });
    assert.equal(comp.rows.length, 1);
    assert.equal(comp.rows[0].sound, 5, 'custody ledger receiver 5');
    assert.equal(comp.rows[0].loadedToday, 5);
    assert.equal(comp.rows[0].excessTransfer, 0);
  }
  // same-day chain 7->8->9 still works (pair order, not kind order)
  const chain = witness(3, false);
  chain.custodyMoves.push(
    { id: 'aab', kind: 'transferIn', delegateId: 9, fromDelegateId: 8, prodId: 12, qty: 5, pairId: 'x2', date: '2027-01-03', createdAt: 4 },
    { id: 'zzy', kind: 'transferOut', delegateId: 8, toDelegateId: 9, prodId: 12, qty: 5, pairId: 'x2', date: '2027-01-03', createdAt: 4 });
  chain.invoices.push({ id: 'i9', delegateId: 9, date: '2027-01-04', createdAt: 5, items: [{ prodId: 12, qty: 5 }] });
  assert.equal(whOf(C, chain).qty, 5, 'chain receiver sells from custody');
});

test('1) negative controls: sub-order removed -> witness breaks', () => {
  const mutInv = fnSrc(html, 'acctInventory').replace('||(a.sub-b.sub)', '');
  const mutBal = fnSrc(html, 'acctCustodyBalances').replace('||(a.sub-b.sub)', '');
  const mutCust = custodySeg.replace('||(a.sub-b.sub)', '');
  for (const [name, m, orig] of [['inv', mutInv, fnSrc(html, 'acctInventory')],
      ['bal', mutBal, fnSrc(html, 'acctCustodyBalances')], ['cust', mutCust, custodySeg]])
    assert.notEqual(m, orig, name + ' mutation applied');
  const M = buildCore(mutInv, mutBal, mutCust);
  assert.equal(whOf(M, witness()).qty, 0, 'mutant warehouse eaten by sale');
  const bal = M.acctCustodyBalances(witness(3, false), '2027-01-31');
  assert.equal(bal.get(JSON.stringify(['8', '12'])).excessTransfer, 5, 'mutant excess named');
  const comp = M.custodyCompute({
    moves: witness(3, false).custodyMoves, invoices: [], returns: [],
    products: [{ id: 12, name: 'صنف', unit: '' }], clients: [],
    delegateId: 8, cutoff: '2027-01-03', today: '2027-01-03',
  });
  assert.equal(comp.rows[0].excessTransfer, 5, 'mutant ledger excess');
});

test('3) JS damaged records named in problems, never throw, rest computed', () => {
  const book = {
    clients: [],
    openings: [{ id: 'o1', openingType: 'inventory', prodId: 10, qty: 1.234, date: '2027-01-01', createdAt: 1 }],
    purchases: [
      { id: 'p9', date: '2027-01-01', createdAt: 1, items: { prodId: 10, qty: 5 } },
      { id: 'p8', date: '2027-01-01', createdAt: 1, items: [null, { prodId: 10, qty: 2 }] },
      { id: 'p7', date: '2027-02-01', createdAt: 1, items: { prodId: 10, qty: 5 } }, // future: bounded
    ],
    purchaseReturns: [],
    custodyMoves: [{ id: 'c1', kind: 'load', delegateId: 7, prodId: 10, qty: 0.555, date: '2027-01-02', createdAt: 2 }],
    invoices: [null], returns: [],
  };
  const { inv, qty } = whOf(C, book);
  assert.equal(qty, 2.67, '1.23 opening + 2 buy - 0.56 load');
  const joined = inv.problems.join(' | ');
  assert.match(joined, /افتتاحي مخزني \(o1\): كمية \(1\.234\) بأكثر من خانتين/);
  assert.match(joined, /مشتريات \(p9\): بنود تالفة \(ليست قائمة\)/);
  assert.match(joined, /مشتريات \(p8\): بند 1 تالف/);
  assert.match(joined, /حركة عهدة \(c1\): كمية \(0\.555\) بأكثر من خانتين/);
  assert.match(joined, /فاتورة: سجل تالف/);
  assert.ok(!joined.includes('p7'), 'future damaged bounded out: ' + joined);
  // negative controls: naming removed -> problems lose the record
  const mut = fnSrc(html, 'acctInventory')
    .replace("if(_inWin(rec)) problems.push(_recLbl(label,rec)+': بنود تالفة",
             'if(false) problems.push(_recLbl(label,rec)+\': بنود تالفة');
  assert.notEqual(mut, fnSrc(html, 'acctInventory'), 'mutation applied');
  const M = buildCore(mut, fnSrc(html, 'acctCustodyBalances'), custodySeg);
  assert.ok(!whOf(M, book).inv.problems.join('|').includes('بنود تالفة'),
    'mutant silently drops non-array items');
});

// ── old30 refresh race / failure ─────────────────────────────────────
function buildRefresh(mutator) {
  let src = seg('let _stockDerived=null', 'const acctRefreshAvgCosts');
  if (mutator) { const m = mutator(src); assert.notEqual(m, src, 'refresh mutation'); src = m; }
  return new Function('rec', `
    let DATA_VER = 0;
    const C = rec.C;
    const invoke = (...a) => rec.invoke(...a);
    const acctToday = () => '2027-01-31';
    const acctKey = v => String(v), acctId = v => v, n2 = v => Number(v) || 0;
    const acctLoadBook = () => rec.loadBook();
    const acctInventory = () => rec.inventory();
    const showToast = t => rec.toasts.push(t);
    const notifyPush = n => rec.pushes.push(n);
    const notifyResolve = k => rec.resolves.push(k);
    const lowStockRefresh = () => rec.low.push(!!_stockDerivedStale);
    ${src}
    return { acctRefreshStockDerived,
      derived: () => _stockDerived, stale: () => _stockDerivedStale,
      bump: () => { DATA_VER++; } };`);
}
const refreshRec = (invoke) => ({
  C: { settings: {}, products: [{ id: 10, name: 'صنف', stock: 0, minStock: 5 }] },
  invoke, loadBook: async () => ({}),
  inventory: () => ({ byProduct: new Map([['10', { prodId: 10, qty: 1 }]]), totalQty: 1, problems: [] }),
  toasts: [], pushes: [], resolves: [], low: [],
});
const stockReply = qty => ({ byProduct: [{ prodId: 10, qty }], totalQty: qty, problems: [] });

test('4) refresh race: generation + DATA_VER guard, low-stock on failure', async () => {
  // generation: slow older refresh must not overwrite the newer result
  let releaseFirst;
  const first = new Promise(r => { releaseFirst = () => r(stockReply(99)); });
  let calls = 0;
  const rec1 = refreshRec(async () => (++calls === 1 ? first : stockReply(7)));
  const R1 = buildRefresh()(rec1);
  const p1 = R1.acctRefreshStockDerived();
  const p2 = R1.acctRefreshStockDerived();
  await p2;
  assert.equal(R1.derived()['10'], 7);
  releaseFirst(); await p1;
  assert.equal(R1.derived()['10'], 7, 'older refresh did not overwrite');
  assert.equal(R1.stale(), null);
  // negative control: generation guard removed -> 99 wins
  calls = 0;
  let releaseM; const firstM = new Promise(r => { releaseM = () => r(stockReply(99)); });
  const recM = refreshRec(async () => (++calls === 1 ? firstM : stockReply(7)));
  const RM = buildRefresh(s => s.split('if(gen!==_stockDerivedGen) return false;').join(''))(recM);
  const pm1 = RM.acctRefreshStockDerived(), pm2 = RM.acctRefreshStockDerived();
  await pm2; releaseM(); await pm1;
  assert.equal(RM.derived()['10'], 99, 'mutant overwrites with stale compute');

  // DATA_VER: a write mid-compute forces recompute, never fresh-apply
  let n = 0; const rec2 = refreshRec(async () => {
    n++; if (n === 1) { R2.bump(); return stockReply(99); } return stockReply(5);
  });
  const R2 = buildRefresh()(rec2);
  await R2.acctRefreshStockDerived();
  assert.equal(n, 2, 'recomputed after write');
  assert.equal(R2.derived()['10'], 5);
  assert.equal(R2.stale(), null);
  // negative control: DATA_VER check removed -> 99 applied as fresh
  n = 0; const rec2m = refreshRec(async () => {
    n++; if (n === 1) { R2M.bump(); return stockReply(99); } return stockReply(5);
  });
  const R2M = buildRefresh(s => s.replace('if(_ver()!==verAtStart) inv=null;', ''))(rec2m);
  await R2M.acctRefreshStockDerived();
  assert.equal(R2M.derived()['10'], 99, 'mutant applies across the write');

  // writes keep landing: named stale after retries + low-stock refresh
  const rec3 = refreshRec(async () => { R3.bump(); return stockReply(9); });
  const R3 = buildRefresh()(rec3);
  await R3.acctRefreshStockDerived();
  assert.match(R3.stale().reason, /تغيّرت البيانات أثناء تحديث المخزون/);
  assert.equal(rec3.C.products[0]._stockStale, true);
  assert.deepEqual(rec3.low, [true], 'low-stock refreshed on failure, stale-marked');
  assert.ok(rec3.pushes.some(x => x.key === 'stock-derived-stale'));

  // hard failure: stale named + low-stock refresh on the failure path
  const rec4 = refreshRec(async () => { throw new Error('rust down'); });
  rec4.loadBook = async () => { throw new Error('db down'); };
  const R4 = buildRefresh()(rec4);
  await R4.acctRefreshStockDerived();
  assert.match(R4.stale().reason, /db down/);
  assert.deepEqual(rec4.low, [true], 'low-stock on failure path');
});

// ── old30 assistant stale prefix + saveProd guard ────────────────────
const asstSeg = seg('/*B8-CORE-START*/', '/*B8-CORE-END*/');
const buildAsst = src => new Function(src + ';return {asstAnswerCtx};')();
test('4) assistant stock answers carry stale prefix only when stale', () => {
  const A = buildAsst(asstSeg);
  const data = stale => ({
    today: '2027-01-31', stockStale: stale, todaySales: 100, todayInvoices: 1,
    periods: {}, invoices: [], clients: [], delegates: [],
    products: [{ name: 'يوريا', price: 100, stockDerived: 5, minStock: 10, lastSaleDays: 100 }],
  });
  for (const q of ['المخزون كام؟', 'كل الاصناف', 'قربت تخلص', 'يوريا', 'اصناف راكده']) {
    const staleAns = A.asstAnswerCtx(q, data(true), {}).text;
    const freshAns = A.asstAnswerCtx(q, data(false), {}).text;
    assert.ok(staleAns.includes('⚠️ المخزون غير محدّث —'), q + ': ' + staleAns);
    assert.ok(!freshAns.includes('غير محدّث'), q + ' fresh: ' + freshAns);
  }
  const sales = A.asstAnswerCtx('مبيعات اليوم', data(true), {}).text;
  assert.ok(!sales.includes('غير محدّث'), 'non-stock answer unmarked: ' + sales);
  // asstData carries the flag + cache key separates stale/fresh
  assert.match(html, /stockStale:\(typeof _stockDerivedStale!=='undefined'&&!!_stockDerivedStale\)/);
  assert.match(html, /_stockDerivedStale\)\?'stale':'fresh'/);
  // negative control: prefix definition emptied -> stock answer unmarked
  const mut = asstSeg.replace("(data&&data.stockStale)?'⚠️ المخزون غير محدّث — ':''", "''");
  assert.notEqual(mut, asstSeg, 'mutation applied');
  const AM = buildAsst(mut);
  assert.ok(!AM.asstAnswerCtx('المخزون كام؟', data(true), {}).text.includes('غير محدّث'),
    'mutant loses the stale mark');
});

test('4) saveProd named refusal when stale; refresh recovery proceeds', async () => {
  const build = (src, rec) => new Function('rec', `
    let _stockDerivedStale = { reason: 'db down' };
    const licGuardWrite = () => true;
    const acctRefreshStockDerived = async () => { if (rec.clearStale) _stockDerivedStale = null; };
    const showToast = t => { rec.toasts.push(t); return t; };
    const document = rec.document;
    ${src}
    return { saveProd };`)(rec);
  const src = fnSrc(html, 'saveProd');
  const rec = { clearStale: false, toasts: [],
    document: { getElementById: () => { throw new Error('form must not be read'); } } };
  await build(src, rec).saveProd();
  assert.equal(rec.toasts.length, 1);
  assert.match(rec.toasts[0], /المخزون غير محدّث \(db down\) — لم يُحفظ الصنف/);
  // refresh recovers -> guard passes, normal validation resumes
  const rec2 = { clearStale: true, toasts: [],
    document: { getElementById: () => ({ value: '' }) } };
  await build(src, rec2).saveProd();
  assert.match(rec2.toasts[0], /اسم الصنف مطلوب/);
  // negative control: guard disabled -> form read, no named refusal
  const mut = src.replace(
    "if(typeof _stockDerivedStale!=='undefined'&&_stockDerivedStale){", 'if(false){');
  assert.notEqual(mut, src, 'mutation applied');
  const rec3 = { clearStale: false, toasts: [],
    document: { getElementById: () => { throw new Error('form read'); } } };
  await assert.rejects(() => build(mut, rec3).saveProd(), /form read/);
  assert.deepEqual(rec3.toasts, [], 'mutant never names the refusal');
});

// ── Rust: structural pins + shipped SQL fragments executed ──────────
test('2/3) Rust mirror: normalisation, refusals, pair order pinned', () => {
  const stock = rs.slice(rs.indexOf('fn kv_stock_events_conn'),
    rs.indexOf('fn fmt_js_num'));
  assert.match(rs, /fn norm_stock_id\(raw: &str\) -> String/);
  assert.match(rs, /fn sql_bad_stock_id/);
  assert.match(rs, /fn stock_id_type_bad/);
  // ids normalised where grouped: prod, custody delegate/to/from, client
  assert.match(stock, /e\.7 = norm_stock_id\(&e\.7\)/);
  assert.match(stock, /e\.9 = Some\(norm_stock_id\(v\)\)/);
  assert.match(stock, /e\.10 = Some\(norm_stock_id\(v\)\)/);
  assert.match(stock, /Some\(v\) if !v\.is_empty\(\) => Some\(norm_stock_id\(v\)\)/);
  assert.match(stock, /let cid = norm_stock_id\(e\.10\.as_deref\(\)\.unwrap_or\(""\)\)/);
  assert.match(stock, /let key = norm_stock_id\(id\.as_deref\(\)\.unwrap_or\(""\)\)/);
  // pairId NOT normalised (JS String(pairId) comparison)
  assert.ok(!/norm_stock_id\(&?e\.12|norm_stock_id\(pair/.test(stock), 'pairId untouched');
  // damaged refusals: scan + non-object item + >2dp openings/custody
  assert.match(stock, /json_type\(data,'\$\.items'\) NOT IN \('array','null','false'\)/);
  assert.match(stock, /سجلات مخزون تالفة/);
  assert.match(rs, /it\.type<>'object'/);
  assert.match(stock, /sql_qty_over_2dp\(&hdr_ty\("qty"\), &hdr_val\("qty"\)\)/);
  assert.match(stock, /bad = bad_hdr_qty_prod/);
  assert.match(stock, /bad = bad_custody/);
  assert.match(stock, /bad = bad_invoice/);
  // pair order: effective createdAt + sort rank after createdAt
  assert.match(stock, /pair_out_ca/);
  assert.match(stock, /\.then\(\(a\.6 == "transferIn"\)\.cmp\(&\(b\.6 == "transferIn"\)\)\)/);
  // behavioural Rust unit tests carry the worked numbers for CI
  assert.match(rs, /fn stock_transfer_pair_order_and_id_normalisation/);
  assert.match(rs, /fn stock_damaged_and_bad_id_refusals/);
  assert.match(rs, /assert_eq!\(out\.total_qty, 5\.0, "receiver sold from custody/);
  assert.match(rs, /prodId:true refuses/);
});

test('2/3) shipped Rust SQL fragments executed in SQLite', () => {
  const frag = (fnName) => {
    const i = rs.indexOf('fn ' + fnName);
    assert.ok(i >= 0, fnName);
    const m = /"(\(\{t\}[\s\S]*?)",\s*\n\s*t = type_expr/.exec(rs.slice(i, i + 900));
    assert.ok(m, fnName + ' template');
    return m[1].replace(/\\\n\s*/g, ' ');
  };
  const badId = frag('sql_bad_stock_id'), qty2 = frag('sql_qty_over_2dp');
  const scanAt = rs.indexOf('damaged shapes refuse instead of silently');
  assert.ok(scanAt >= 0, 'damaged scan comment');
  const scanM = /"(SELECT EXISTS\(SELECT 1 FROM kv_store[\s\S]*?)",\s*\n\s*d = d/.exec(rs.slice(scanAt));
  assert.ok(scanM, 'damaged scan template');
  const scan = scanM[1].replace(/\\\n\s*/g, ' ');
  const py = `
import sqlite3, json, sys
bad_id, qty2, scan = json.loads(sys.argv[1])
def inst(tpl, t, v): return tpl.replace('{t}', t).replace('{v}', v)
c = sqlite3.connect(':memory:')
c.execute("CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT)")
rows = [
 ('purchases','p1',{'date':'2027-01-01','items':[{'prodId':True,'qty':5}]}),
 ('purchases','p2',{'date':'2027-01-01','items':[{'prodId':'0012','qty':2}]}),
 ('purchases','p3',{'date':'2027-01-01','items':[{'prodId':12.5,'qty':2}]}),
 ('openings','o1',{'openingType':'inventory','prodId':10,'qty':1.234,'date':'2027-01-01'}),
 ('openings','o2',{'openingType':'inventory','prodId':10,'qty':1.23,'date':'2027-01-01'}),
]
for st,i,d in rows: c.execute("INSERT INTO kv_store VALUES(?,?,?)",(st,i,json.dumps(d)))
lt, lv = "json_type(it.value,'$.prodId')", "json_extract(it.value,'$.prodId')"
print('badid', [r[0] for r in c.execute(
  f"SELECT {inst(bad_id,lt,lv)} FROM kv_store, json_each(kv_store.data,'$.items') AS it "
  "WHERE store='purchases' ORDER BY kv_store.id")])
ht = "(CASE WHEN json_valid(data) THEN json_type(data,'$.qty') END)"
hv = "(CASE WHEN json_valid(data) THEN json_extract(data,'$.qty') END)"
print('qty2', [r[0] for r in c.execute(
  f"SELECT {inst(qty2,ht,hv)} FROM kv_store WHERE store='openings' ORDER BY id")])
scan_sql = scan.replace('{d}', "CAST(json_extract(data,'$.date') AS TEXT)").replace('?1', '?')
print('scan-clean', c.execute(scan_sql, ('2027-01-31',)).fetchone()[0])
c.execute("INSERT INTO kv_store VALUES('purchases','p9',?)",
          (json.dumps({'date':'2027-01-01','items':{'prodId':10,'qty':5}}),))
print('scan-items-object', c.execute(scan_sql, ('2027-01-31',)).fetchone()[0])
c.execute("DELETE FROM kv_store WHERE id='p9'")
c.execute("INSERT INTO kv_store VALUES('purchases','p9',?)",
          (json.dumps({'date':'2027-02-01','items':{'prodId':10,'qty':5}}),))
print('scan-future-bounded', c.execute(scan_sql, ('2027-01-31',)).fetchone()[0])
c.execute("INSERT INTO kv_store VALUES('invoices','i1','null')")
print('scan-null-record', c.execute(scan_sql, ('2027-01-31',)).fetchone()[0])
`;
  const out = splitSubprocessLines(execFileSync('python3',
    ['-c', py, JSON.stringify([badId, qty2, scan])], { encoding: 'utf8' }));
  assert.equal(out[0], 'badid [1, 0, 1]', 'true/12.5 refuse, 0012 readable');
  assert.equal(out[1], 'qty2 [1, 0]', '1.234 refuses, 1.23 readable');
  assert.equal(out[2], 'scan-clean 0');
  assert.equal(out[3], 'scan-items-object 1', 'items object in window refuses');
  assert.equal(out[4], 'scan-future-bounded 0', 'future damaged bounded out');
  assert.equal(out[5], 'scan-null-record 1', 'null record refuses');
});
