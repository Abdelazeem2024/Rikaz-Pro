// Rikaz 1.2.3 — final-simulation regression pins: the case fixes from the
// last simulation round, asserted against the shipped tree so none can
// silently revert. (Behavioural proof lives in tests/import-regression.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const lib = name => read('tests/import-regression/lib/' + name);
const seg = (src, a, b) => {
  const i = src.indexOf(a); assert.ok(i >= 0, a);
  const j = src.indexOf(b, i); assert.ok(j > i, b);
  return src.slice(i, j);
};

test('T27: .remain inventory is 25, classified 6 ledger / 12 assistant / 7 invoice', () => {
  const count = re => (html.match(re) || []).length;
  assert.equal(count(/\.remain\b/g), 25);
  assert.equal(count(/\b(?:m|mv)\.remain\b/g) + count(/sumLedger\(.*\)\.remain\b/g), 6);
  assert.equal(count(/\b(?:cl|topDebtor|c)\.remain\b/g), 12); // B4 client-list debt/credit c.remain x4
  assert.equal(count(/\b(?:i|inv)\.remain\b/g), 1);
  assert.equal(count(/\b_lr\.remain\b/g), 3); // PDF6 live FIFO remain incl assistant
  assert.equal(count(/\bo\.remain\b/g), 3);
  assert.match(lib('cases-b18.mjs'), /remainReads === 25/);
});

test('T1: commission payable labelled «متبقي العمولة المتراكم» (note57: page deleted)', () => {
  assert.ok(html.includes('متبقي العمولة المتراكم حتى نهاية الفترة'));
  assert.ok(!html.includes('page-commissions'));
});

test('T15/T17: cfg(test) counted from main.rs; package-lock in the copy list', () => {
  const b18 = lib('cases-b18.mjs');
  assert.ok(b18.includes('cfgTestCount'));
  assert.ok(!/testMods === 2/.test(b18));
  assert.ok(b18.includes("'package-lock.json'"));
  const rust = read('src-tauri/src/main.rs');
  assert.ok((rust.match(/#\[cfg\(test\)\]/g) || []).length >= 1);
});

test('T61/T62/T65: negative-net warning and explicit settlement periods', () => {
  const b18 = lib('cases-b18.mjs');
  assert.match(b18, /صافي المغذي سالب/);
  assert.ok(b18.includes("settle('2024-01-01','2024-12-31',10000)"));
  assert.ok(b18.includes("settle('2025-01-01','2025-12-31',5000)"));
  assert.match(b18, /p2\.accrued === 13000/);
});

test('T134 parked by name; T141 numbers only, no period-end phrase check', () => {
  const b18 = lib('cases-b18.mjs');
  assert.match(b18, /const _PROFIT_PARKED = \['T134'\]/);
  assert.ok(!/وليس الرصيد الحا/.test(b18), 'phrase check removed');
  assert.match(b18, /same\(totals,\[130,100,30,200\]\)/);
});

test('R030 unparked, R031 clock-advance, R078C recorded close, R061I finLoadAll', () => {
  const cases = lib('cases.mjs');
  assert.ok(!/id: 'R030', group: 'R', parked/.test(cases), 'R030 not parked');
  assert.match(cases, /lic_anchor_read/);
  assert.match(cases, /16\*60000/);
  assert.ok(!/C\.settings\.pwLockUntil=Date\.now\(\)-1000/.test(cases),
    'R031 no longer rewrites pwLockUntil');
  assert.match(cases, /conn\.closes >= 1/);
  assert.match(cases, /sentAtClose/);
  assert.match(cases, /window\.finLoadAll=async/);
  assert.match(cases, /finThrows/);
});

test('ST17/T160/ST19/BK1 readers: closing line, LF split, legacy date, MR53', () => {
  const r012 = lib('cases-r012.mjs');
  assert.match(r012, /التراكمي.*الختامي|الختامي.*التراكمي/);
  assert.match(r012, /figs\[figs\.length - 1\]/);
  assert.match(r012, /idbInvByDate\('2026-01-01','2026-01-31'\)/);
  assert.match(r012, /MR53: deleting a normal client invoice asks first/);
  const r022 = lib('cases-r022.mjs');
  assert.match(r022, /csv\.split\('\\n'\)\.slice\(1\)/);
  assert.match(r022, /neutralised\.length >= 2/);
});

test('isoDate: legacy DD-MM-YYYY reads ISO, unreadable reads null, no recursion', () => {
  const { isoDate } = new Function(seg(html, 'function isoDate(', 'async function idbInvByDate') +
    ';return {isoDate};')();
  assert.equal(isoDate('31-01-2026'), '2026-01-31');
  assert.equal(isoDate('2026-01-31'), '2026-01-31');
  assert.equal(isoDate('31/01/2026'), null);
  assert.equal(isoDate('2026-02-31'), null);
  assert.equal(isoDate(''), null);
  assert.equal(isoDate(null), null);
});

test('print-pdf uses the chrome-bin resolver, never a guessed binary', () => {
  const pp = lib('print-pdf.mjs');
  assert.match(pp, /from '\.\.\/\.\.\/chrome-bin\.mjs'/);
  assert.match(pp, /resolveChrome\(\)/);
  assert.match(pp, /resolvePdftotext\(\)/);
  assert.ok(!/'google-chrome'/.test(pp));
  assert.ok(fs.existsSync(path.join(root, 'tests/chrome-bin.mjs')));
});

test('fixtures: settlement method is a calculation method, not cash', () => {
  const fx = lib('fixtures.mjs');
  assert.ok(!/finSettlements[^\n]*method: 'cash'/.test(fx));
  assert.match(fx, /method: 'manual'/);
});
