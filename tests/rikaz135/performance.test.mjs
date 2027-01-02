// Rikaz 1.3.5 note55 — tens/hundreds of thousands of invoices.
// Search/list/balance reads run as targeted SQLite queries returning one
// page; the parsed book is cached (patched per write) only below a document
// cap. Speed must never change a figure: every fast path is compared here
// against the original full-load computation on the same data.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KvBackend } from '../import-regression/lib/backend.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');

// Windows cannot delete an open SQLite WAL database (no FILE_SHARE_DELETE):
// close every seeded backend before removing its directory.
const _seeded = [];
after(() => { for (const [be, dir] of _seeded) { be.close(); fs.rmSync(dir, { recursive: true, force: true }); } });

function seed(n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-perf-'));
  const be = new KvBackend(path.join(dir, 'rosetta.db'));
  _seeded.push([be, dir]);
  const put = be.db.prepare('INSERT INTO kv_store (store,id,data) VALUES (?,?,?)');
  be.db.exec('BEGIN');
  for (let i = 1; i <= n; i++) {
    put.run('invoices', String(i), JSON.stringify({
      id: i, num: 1000 + i, refNum: 'R-' + (9000 + i),
      date: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      clientId: i % 50, delegateId: i % 5, route: 'خط ' + (i % 10),
      net: 100 + (i % 7), paid: 40, remain: 60 + (i % 7),
      items: [{ prodId: 1, prodName: 'صنف', qty: 1, price: 100, total: 100 }],
    }));
    if (i % 10 === 0) put.run('returns', String(i / 10), JSON.stringify({
      id: i / 10, num: i / 10, date: '2026-06-15', clientId: i % 50, delegateId: i % 5,
      total: 30, cashRefunded: 5, reason: 'تالف', manualInvoiceRef: 'M-' + i,
    }));
  }
  put.run('invoices', 'bad', '{broken');
  be.db.exec('COMMIT');
  return be;
}

test('doc page: one page of list fields, exact filtered totals, corrupt row skipped', async () => {
  const be = seed(30000);
  // Best of three identical read-only queries against the same 1000ms limit:
  // one cold sample under parallel test files measures scheduler/Defender
  // contention on Windows, not the query (same pattern as H3 perf).
  let page = null, ms = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    page = await be.invoke('kv_doc_page', { req: {
      store: 'invoices', query: '', from: '', to: '', clientIds: [],
      delegateId: null, exactRef: null, prefix: 'INV', limit: 20, offset: 0 } });
    ms = Math.min(ms, performance.now() - t0);
  }
  assert.equal(page.total, 30000);
  assert.equal(page.rows.length, 20);
  assert.equal(page.rows[0].num, 31000);
  assert.equal(page.rows[0].items, undefined, 'list page must not carry items');
  assert.ok(ms < 1000, `page query took ${ms}ms at 30k invoices`);

  const byRef = await be.invoke('kv_doc_page', { req: {
    store: 'invoices', query: 'r-9042', from: '', to: '', clientIds: [],
    delegateId: null, exactRef: null, prefix: 'INV', limit: 20, offset: 0 } });
  assert.equal(byRef.total, 1);
  assert.equal(byRef.rows[0].num, 1042);
});

test('doc page search equals the old full-load filter', async () => {
  const be = seed(5000);
  const all = be.db.prepare("SELECT data FROM kv_store WHERE store='invoices'").all()
    .map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
  for (const q of ['inv-1042', 'r-9042', '104', 'zzz']) {
    const old = all.filter(i => ('INV-' + i.num).toLowerCase().includes(q)
      || String(i.refNum || '').toLowerCase().includes(q));
    const page = await be.invoke('kv_doc_page', { req: {
      store: 'invoices', query: q, from: '', to: '', clientIds: [],
      delegateId: null, exactRef: null, prefix: 'INV', limit: 500, offset: 0 } });
    assert.equal(page.total, old.length, `query ${q}`);
    assert.deepEqual(new Set(page.rows.map(r => Number(r.id))),
      new Set(old.slice(0, 500).map(r => Number(r.id))), `query ${q} ids`);
  }
  const rets = await be.invoke('kv_doc_page', { req: {
    store: 'returns', query: '', from: '', to: '', clientIds: [],
    delegateId: null, exactRef: null, prefix: '', limit: 20, offset: 0 } });
  assert.equal(rets.total, 500);
  assert.equal(rets.sumTotal, 15000);
});

test('balance totals equal the original per-record computation', async () => {
  const be = seed(5000);
  const rows = await be.invoke('kv_balance_totals', {});
  const invs = be.db.prepare("SELECT data FROM kv_store WHERE store='invoices'").all()
    .map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
  const expect = new Map();
  for (const inv of invs) {
    const e = expect.get(String(inv.clientId)) || { sales: 0, paid: 0 };
    e.sales += inv.net; e.paid += inv.paid; expect.set(String(inv.clientId), e);
  }
  for (const [cid, e] of expect) {
    const r = rows.find(x => String(x.clientId) === cid);
    assert.ok(r, `client ${cid}`);
    assert.equal(r.sales, e.sales);
    assert.equal(r.paid, e.paid);
  }
  const one = rows.find(x => String(x.clientId) === '0');
  assert.equal(one.returns, 25 * 100); // 100 returns of client 0, retNet 30-5=25 each
});

test('frontend: cache patched per write, capped, debounce + stale guards', () => {
  assert.match(html, /function _bookCacheCap\(deviceMemory,heapLimit\)/); // rikaz216 unknown memory defaults 120k, never blind 200k
  assert.match(html, /_bookCacheCap\(Number\(navigator&&navigator\.deviceMemory\)/);
  assert.match(html, /_bookCachePatch\(\[\{op:'put',store,key:rec\.id,data:rec\}\]\)/);
  assert.match(html, /_bookCachePatch\(ops\)/);
  assert.match(html, /ops\.length>5000\)\{ _bookCacheDrop\(\); return; \}/);
  assert.match(html, /function scheduleRenderInvoices\(\)\{[\s\S]*?setTimeout\([\s\S]*?,200\)/);
  assert.match(html, /function scheduleRenderReturns\(\)\{[\s\S]*?setTimeout\([\s\S]*?,200\)/);
  assert.match(html, /if\(_seq!==_invRenderSeq\) return;/);
  assert.match(html, /if\(_seq!==_gsSeq\) return;/);
  // list/search no longer load the whole store on the fast path
  const renderInv = html.slice(html.indexOf('async function renderInvoices()'),
    html.indexOf('function clearInvFilters'));
  assert.match(renderInv, /kvDocPage\(\{store:'invoices'/);
  const globalSearch = html.slice(html.indexOf('async function doGlobalSearch()'),
    html.indexOf('// ═══ R-074'));
  assert.match(globalSearch, /kvDocPage\(\{store:'invoices'/);
  // fallback to the original computation stays wired
  assert.match(html, /fall through to the original computation/);
});

test('rust: additive json_valid-guarded indexes, no schema version bump', () => {
  assert.match(rust, /fn ensure_perf_indexes/);
  assert.match(rust, /CASE WHEN json_valid\(data\) THEN (CAST\()?json_extract/);
  assert.match(rust, /const SCHEMA_VERSION: i64 = 1;/);
  assert.match(rust, /kv_doc_page, kv_doc_max, kv_trash_doc_max, kv_balance_totals/);
});
