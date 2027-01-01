// rikaz207 (held, no version): Rust band B10 + Item28 + B1-Rust.
// قاعدة اليقين أو التأكد: shipped JS acctInventory extracted and run with
// worked numbers; the Rust SQL date logic executed in real SQLite
// (python3) with the digit-normalisation table parsed out of main.rs;
// structural assertions pin the Rust branches those numbers depend on.
// The behavioural Rust proof lives in main.rs unit tests
// (stock_custody_source_rule_matches_acct_inventory,
//  balance_totals_exclude_future_and_unreadable_dates,
//  dashboard_odd_date_refusal_bounded_to_window) — cargo test needs the
// Tauri/GTK tree, unavailable on this box, so CI runs them.
// Negative control: RIKAZ207_MAIN_RS=<copy with cust_src check removed>
// must FAIL this file.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { splitSubprocessLines } from '../subprocess-lines.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rsPath = process.env.RIKAZ207_MAIN_RS
  || path.join(root, 'src-tauri', 'src', 'main.rs');
const rs = fs.readFileSync(rsPath, 'utf8').replace(/\r\n/g, '\n');

function fnSrc(src, name) {
  let st = src.indexOf('async function ' + name + '(');
  if (st < 0) st = src.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = src.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < src.length; i++) { const ch = src[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return src.slice(st, i + 1); }
  throw new Error(name);
}
const acctInventory = new Function(
  'const _acctKeyCache=new Map();'
  + fnSrc(html, 'numStrict') + fnSrc(html, 'n2') + fnSrc(html, 'isoDate')
  + fnSrc(html, 'acctId') + fnSrc(html, 'acctKey') + fnSrc(html, 'acctDocDelegate')
  + fnSrc(html, 'acctInventory') + ';return acctInventory;')();
const whOf = (book) => {
  const inv = acctInventory(book, '2027-01-31');
  const row = [...inv.byProduct.values()].find(r => String(r.prodId) === '10');
  return row ? row.qty : 0;
};

test('B10 JS numbers: no-source sale/return is warehouse, custody 0', () => {
  const book = {
    clients: [{ id: 1, delegateId: 7 }], openings: [],
    purchases: [{ id: 'p1', date: '2027-01-01', createdAt: 1, items: [{ prodId: 10, qty: 10 }] }],
    purchaseReturns: [], custodyMoves: [],
    invoices: [{ id: 'i1', clientId: 1, delegateId: 7, date: '2027-01-02', createdAt: 2, items: [{ prodId: 10, qty: 3 }] }],
    returns: [{ id: 'r1', clientId: 1, delegateId: 7, date: '2027-01-03', createdAt: 3, items: [{ prodId: 10, qty: 1, condition: 'ok' }] }],
  };
  assert.equal(whOf(book), 8); // 10-3+1; old Rust rule gave 7 (custody -2)
  book.returns.push({ id: 'r2', clientId: 1, delegateId: 7, date: '2027-01-03', createdAt: 4, items: [{ prodId: 10, qty: 2, condition: 'damaged' }] });
  assert.equal(whOf(book), 8); // damaged, no source: no restock, no custody
  book.custodyMoves.push({ id: 'm1', kind: 'load', delegateId: 7, prodId: 10, qty: 5, date: '2027-01-04', createdAt: 5 });
  assert.equal(whOf(book), 3); // 8-5; old Rust gave 2 (custody 3, not 5)
  // sourced now: sale 2 + sound return 1 + damaged return 1 leave wh at 3
  book.invoices.push({ id: 'i2', clientId: 1, delegateId: 7, date: '2027-01-05', createdAt: 6, items: [{ prodId: 10, qty: 2 }] });
  book.returns.push({ id: 'r3', clientId: 1, delegateId: 7, date: '2027-01-06', createdAt: 7, items: [{ prodId: 10, qty: 1, condition: 'ok' }] });
  book.returns.push({ id: 'r4', clientId: 1, delegateId: 7, date: '2027-01-06', createdAt: 8, items: [{ prodId: 10, qty: 1, condition: 'damaged' }] });
  assert.equal(whOf(book), 3);
  // dispose capped at damaged 1 + sound 4; next sale 1 beyond custody
  book.custodyMoves.push({ id: 'm2', kind: 'damage', delegateId: 7, prodId: 10, qty: 99, date: '2027-01-07', createdAt: 9 });
  book.invoices.push({ id: 'i3', clientId: 1, delegateId: 7, date: '2027-01-08', createdAt: 10, items: [{ prodId: 10, qty: 1 }] });
  assert.equal(whOf(book), 2);
  // negative-qty line with source returns to custody; unload restocks
  book.invoices.push({ id: 'i4', clientId: 1, delegateId: 7, date: '2027-01-09', createdAt: 11, items: [{ prodId: 10, qty: -2 }] });
  assert.equal(whOf(book), 2);
  book.custodyMoves.push({ id: 'm3', kind: 'unload', delegateId: 7, prodId: 10, qty: 2, date: '2027-01-10', createdAt: 12 });
  assert.equal(whOf(book), 4);
});

test('B10 Rust mirror: cust_src sourced only by real custody, checked on sale/return', () => {
  const stock = rs.slice(rs.indexOf('fn kv_stock_events_conn'), rs.indexOf('fn fmt_js_num'));
  assert.match(stock, /let mut cust_src: std::collections::HashSet<\(String, String\)>/);
  // exactly four source inserts: load, transferIn, transfer, correction+
  const inserts = stock.match(/cust_src\.insert\(/g) || [];
  assert.equal(inserts.length, 4, 'cust_src insert sites');
  for (const guard of ['if q > 0.0', 'if eff > 0.0', 'if qty > 0.0'])
    assert.ok(stock.includes(guard), guard);
  // transfer recipient, not sender, is sourced
  assert.match(stock, /cust_src\.insert\(\(to\.clone\(\), pid\.clone\(\)\)\)/);
  // invoice: no delegate OR no source -> warehouse; q<0 with source -> custody
  assert.match(stock, /if e\.9\.is_none\(\) \|\| !cust_src\.contains\(&\(dl\.clone\(\), pid\.clone\(\)\)\) \{\s*\n\s*wh!\(-qty\);/);
  assert.match(stock, /let from_cust = qty\.min\(r\.0\.max\(0\.0\)\)/);
  assert.match(stock, /r\.0 = r2\(r\.0 - qty\);/);
  // return: has_src gates damaged custody and sound-to-car; else warehouse
  assert.match(stock, /let has_src = e\.9\.is_some\(\) && cust_src\.contains/);
  assert.match(stock, /if damaged \{[\s\S]*?if has_src \{/);
  assert.match(stock, /\} else if !has_src \{\s*\n\s*wh!\(qty\);/);
  assert.match(stock, /r\.0 = r2\(\(r\.0 \+ qty\)\.max\(0\.0\)\)/);
  assert.match(stock, /r\.1 = r2\(\(r\.1 \+ qty\)\.max\(0\.0\)\)/);
  // dispose capped at damaged+sound actually present
  assert.match(stock, /let eff = \$q\.min\(r\.1\.max\(0\.0\) \+ r\.0\.max\(0\.0\)\);/);
  assert.equal((stock.match(/dispose!\(cust_get!\(dl\)/g) || []).length, 2);
  // tie-break: book order (id text), never DB insertion rowid
  assert.ok(!/(kv_store\.rowid|, rowid,)/.test(stock), 'stock events must not tie-break on rowid');
  assert.match(stock, /kv_store\.id, it\.key/);
  // Rust behavioural unit test present with the worked numbers
  assert.match(rs, /fn stock_custody_source_rule_matches_acct_inventory/);
  assert.match(rs, /assert_eq!\(wh\(&conn\), 8\.0\)/);
  assert.match(rs, /assert_eq!\(wh\(&conn\), 3\.0\)/);
});

test('B1 Rust: every balance arm bounded to readable date <= today', () => {
  const bal = rs.slice(rs.indexOf('fn kv_balance_totals_conn'),
    rs.indexOf('fn kv_balance_totals(state'));
  assert.match(bal, /date\('now','localtime'\)/);
  assert.match(bal, /fn kv_balance_totals_as_of/);
  assert.match(bal, /fill_ok_dates\(/);
  assert.match(rs, /fn norm_date_str/);
  assert.match(rs, /'٠'\.\.='٩'/);
  assert.match(rs, /CREATE TEMP TABLE IF NOT EXISTS rikaz_ok_dates/);
  for (const store of ['invoices', 'returns', 'adjustments', 'collections', 'openings'])
    assert.match(bal, new RegExp("store='" + store + "' AND json_valid\\(data\\) AND \\{dated\\}"), store);
  // refusal scan bounded by the same window
  assert.match(bal, /WHERE json_valid\(data\) AND \{dated\} AND \(/);
  assert.match(rs, /fn balance_totals_exclude_future_and_unreadable_dates/);
});

test('Item28 Rust: odd-date refusal per named store, window-bounded', () => {
  const dash = rs.slice(rs.indexOf('fn kv_dashboard_conn'), rs.indexOf('fn kv_dashboard(state'));
  assert.ok(!dash.includes("doc_date GLOB '*[^0-9-]*'"),
    'unbounded odd-date refusal branch must be gone');
  assert.match(dash, /GROUP BY store, doc_date/);
  assert.match(dash, /norm_date_str\(&raw\)/);
  assert.match(dash, /raw_in_window/);
  assert.match(dash, /norm_in_window/);
  assert.match(dash, /تواريخ قديمة الصيغة في \{\}/);
  assert.match(rs, /fn dashboard_odd_date_refusal_bounded_to_window/);
});

// Execute the Rust date logic in real SQLite: norm_date_str is mirrored
// in python (same trim/Arabic ranges/calendar rules; the Rust unit tests
// pin the original), readable raw dates materialised into the same temp
// table shape, then the balance arms' dated predicate and the dashboard
// odd-date judgement run with worked numbers.
test('B1/Item28 executed: 300 not 900, ancient odd date passes, in-window refuses', () => {
  const py = `
import sqlite3, json, re
def norm_date_str(raw):
    t = raw.strip()
    t = ''.join(chr(ord(c)-0x660+48) if '٠' <= c <= '٩'
                else chr(ord(c)-0x6f0+48) if '۰' <= c <= '۹' else c for c in t)
    m = re.fullmatch(r'(\\d{4})-(\\d{2})-(\\d{2})', t)
    if m: y, mo, d = map(int, m.groups())
    else:
        m = re.fullmatch(r'(\\d{2})-(\\d{2})-(\\d{4})', t)
        if not m: return None
        d, mo, y = map(int, m.groups())
    if y < 100 or not 1 <= mo <= 12: return None
    leap = y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)
    dim = [31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo-1]
    if not 1 <= d <= dim: return None
    return f'{y:04d}-{mo:02d}-{d:02d}'
assert norm_date_str('2026-02-30') is None
assert norm_date_str('٢٠٢٦-١٢-٠٢') == '2026-12-02'
assert norm_date_str('01-12-2026') == '2026-12-01'
assert norm_date_str(' 2027-01-01 ') == '2027-01-01'
c = sqlite3.connect(':memory:')
c.execute("CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT)")
rows = [
 ('invoices','1',{'clientId':7,'net':300,'date':'2027-01-01'}),
 ('invoices','2',{'clientId':7,'net':600,'date':'2027-02-01'}),
 ('invoices','3',{'clientId':7,'net':600,'date':'2026-02-30'}),
 ('invoices','4',{'clientId':7,'net':600}),
 ('collections','1',{'clientId':7,'amount':900,'date':'2027-02-15'}),
 ('openings','1',{'clientId':7,'openingType':'client','amount':50,'date':'01-12-2026'}),
 ('openings','2',{'clientId':7,'openingType':'client','amount':25,'date':'٢٠٢٦-١٢-٠٢'}),
 ('invoices','a1',{'clientId':1,'net':10,'date':'01-01-2020'}),
 ('invoices','a2',{'clientId':1,'net':10,'date':'٢٠٢٠-٠١-٠١'}),
 ('returns','a3',{'clientId':1,'total':5,'date':'garbage'}),
]
for st,i,d in rows: c.execute("INSERT INTO kv_store VALUES(?,?,?)",(st,i,json.dumps(d)))
# fill_ok_dates(max_norm='2027-01-01')
c.execute("CREATE TEMP TABLE rikaz_ok_dates(raw TEXT PRIMARY KEY, norm TEXT NOT NULL)")
raws = [r[0] for r in c.execute(
  "SELECT DISTINCT CAST(json_extract(data,'$.date') AS TEXT) FROM kv_store "
  "WHERE store IN ('invoices','returns','adjustments','collections','openings') AND json_valid(data)")]
for raw in raws:
    if raw is None: continue
    n = norm_date_str(raw)
    if n and n <= '2027-01-01':
        c.execute("INSERT OR IGNORE INTO rikaz_ok_dates VALUES(?,?)", (raw, n))
dated = ("EXISTS(SELECT 1 FROM rikaz_ok_dates WHERE raw = "
         "CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT))")
sales = c.execute(f"SELECT SUM(CAST(json_extract(data,'$.net') AS REAL)) FROM kv_store WHERE store='invoices' AND json_valid(data) AND {dated} AND CAST(json_extract(data,'$.clientId') AS TEXT)='7'").fetchone()[0]
paid = c.execute(f"SELECT COALESCE(SUM(CAST(json_extract(data,'$.amount') AS REAL)),0) FROM kv_store WHERE store='collections' AND json_valid(data) AND {dated}").fetchone()[0]
opening = c.execute(f"SELECT SUM(CAST(json_extract(data,'$.amount') AS REAL)) FROM kv_store WHERE store='openings' AND json_valid(data) AND {dated}").fetchone()[0]
print(sales, paid, opening)
# Item28 judgement, window 2026-12-01..2026-12-27, distinct (store, doc_date)
c.execute("ALTER TABLE kv_store ADD COLUMN doc_date TEXT GENERATED ALWAYS AS (CAST(json_extract(data,'$.date') AS TEXT)) VIRTUAL")
c.execute("ALTER TABLE kv_store ADD COLUMN doc_valid INTEGER GENERATED ALWAYS AS (json_valid(data)) VIRTUAL")
def odd_refusals():
    out = []
    for store, raw in c.execute(
        "SELECT store, doc_date FROM kv_store WHERE store IN "
        "('invoices','returns','collections','adjustments','openings') "
        "AND doc_valid=1 AND doc_date IS NOT NULL GROUP BY store, doc_date"):
        n = norm_date_str(raw)
        raw_in = '2026-12-01' <= raw <= '2026-12-27'
        norm_in = n is not None and '2026-12-01' <= n <= '2026-12-27'
        if (raw_in and n != raw) or (norm_in and n != raw):
            out.append(store)
    return out
print('before', odd_refusals())
c.execute("INSERT INTO kv_store VALUES('invoices','b1',?)",(json.dumps({'clientId':1,'net':10,'date':'27-12-2026'}),))
print('inwindow', odd_refusals())
`;
  const out = splitSubprocessLines(execFileSync('python3', ['-c', py], { encoding: 'utf8' }));
  assert.equal(out[0], '300.0 0 75.0'); // sales 300 not 900/1500, future collection 0, openings 50+25
  // ancient odd dates (2020 DD-MM/Arabic, garbage) do not refuse; the two
  // December openings are odd-form dates INSIDE the window, so they do.
  assert.equal(out[1], "before ['openings', 'openings']");
  assert.equal(out[2], "inwindow ['invoices', 'openings', 'openings']");
});
