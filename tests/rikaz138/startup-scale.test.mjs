// 1.3.38 startup/scale guards: invoice count must not slow opening.
// Dashboard/stock aggregate in SQLite with frontend fallback; PBKDF2 via
// WebCrypto with identical hashes; health chunked; timings visible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8');

test('dashboard aggregates in SQLite, whole book only as fallback', () => {
  assert.match(html, /invoke\('kv_dashboard'/);
  assert.match(rust, /fn kv_dashboard_conn/);
  assert.match(rust, /kv_dashboard, kv_stock_events/);
  const dash = html.slice(html.indexOf('async function refreshDash'));
  const body = dash.slice(0, dash.indexOf('\n}\n'));
  assert.ok(body.indexOf("invoke('kv_dashboard'") < body.indexOf('acctLoadBook()'),
    'SQL aggregate tried before any full-book load');
});

test('derived stock computed in Rust, fallback preserved', () => {
  assert.match(html, /invoke\('kv_stock_events'/);
  assert.match(rust, /fn kv_stock_events_conn/);
  assert.match(html, /inv=acctInventory\(book,acctToday\(\)\)/);
});

test('aggregates refuse non-numeric values instead of truncating', () => {
  assert.match(rust, /fn refuse_non_numeric/);
  assert.match(rust, /fn refuse_odd_ids/);
  assert.match(rust, /dashboard_and_stock_aggregates_match_the_ledgers/);
});

test('PBKDF2 via WebCrypto, same iterations and fallback', () => {
  assert.match(html, /crypto\.subtle\.deriveBits/);
  assert.match(html, /iterations:iters,hash:'SHA-256'/);
  assert.match(html, /await pwVerifyAsync\(p\)/);
  assert.match(html, /return pwDerive\(pw,salt,iters\)/);
  assert.match(html, /const PW_ITER=600000/); // Band E RK21 async WebCrypto
  assert.match(html, /const PW_ITER_FLOOR=60000/);
});

test('light check aggregates in SQLite; quarantine chunked with yields', () => {
  assert.match(html, /kv_balance_totals/);
  assert.match(html, /kv_raw_rows_page.*limit:1000/);
  assert.match(html, /await new Promise\(r=>setTimeout\(r,0\)\)/);
});

test('startup phase timings recorded and shown in health card', () => {
  assert.match(rust, /startup_timing\(handle, "integrityInitMs"/);
  assert.match(rust, /startup_timing\(handle, "dbBytes"/);
  assert.match(html, /أوقات الفتح/);
});

test('integrity check still runs before any write (M45)', () => {
  assert.match(rust, /startup_sequence\(&mut conn, &db_path, integrity_check\)/);
  assert.match(rust, /check\(conn\)\?;\s*\n\s*init_db\(conn, db_path\)/);
});
