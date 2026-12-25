// Rikaz 1.2.5 — «آخر فاتورة بالخط»: total at the foot of the الرصيد column.
// Display only: sum of the displayed rows' closing balances, nothing else moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (() => {
  const i = html.indexOf('async function genLastInvRep()');
  assert.ok(i >= 0, 'genLastInvRep present');
  const j = html.indexOf('function printLastInvRep()', i);
  assert.ok(j > i, 'printLastInvRep after gen');
  return html.slice(i, j);
})();

test('APP_VERSION is the version everywhere (derived, never hardcoded)', () => {
  const v = html.match(/const APP_VERSION = '([0-9.]+)';/)[1];
  assert.equal(JSON.parse(read('package.json')).version, v);
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, v);
});

test('balance column total is the sum of the displayed rows only', () => {
  const m = seg.match(/const balTotal=n2\(rows\.reduce\(\(sum,x\)=>sum\+n2\(x\.r\.closing\),0\)\);/);
  assert.ok(m, 'balTotal sums x.r.closing over displayed rows');
  // evaluate the shipped expression itself on hand numbers:
  // مدين 500 + دائن -200 + مسدد 0 + مدين 1,250.50 = 1,550.50
  const n2 = v => Math.round((Number(v) || 0) * 100) / 100;
  const rows = [{ r: { closing: 500 } }, { r: { closing: -200 } },
                { r: { closing: 0 } }, { r: { closing: 1250.50 } }];
  const balTotal = eval(m[0].replace('const balTotal=', '').replace(/;$/, ''));
  assert.equal(balTotal, 1550.50);
  // empty report totals zero, never NaN
  const empty = eval(m[0].replace('const balTotal=', '').replace(/;$/, '')
    .replace('rows', '[]'));
  assert.equal(empty, 0);
});

test('total renders in tfoot under الرصيد and prints with the report', () => {
  assert.ok(seg.includes("(2+(_lc.has('route')?1:0)+(_lc.has('since')?1:0))"));
  // note 50: route/since/overdue optional left checkboxes; core العميل/آخر فاتورة/الرصيد,
  // footer total always sits under الرصيد whatever optional columns are shown
  assert.ok(seg.includes("<th>العميل</th>'+(_lc.has('route')?'<th>خط السير</th>':'')+'<th>آخر فاتورة</th>'"));
  assert.ok(seg.includes("(_lc.has('since')?'<th>منذ آخر فاتورة (أيام)</th>':'')+'<th>الرصيد</th>'"));
  // print reuses the same innerHTML, so the footer prints too
  assert.match(html, /function printLastInvRep\(\)\{ if\(!_printGuard\('rLiOut'\)\) return; openPrintWin\(document\.getElementById\('rLiOut'\)\.innerHTML,'report','تقرير آخر فاتورة بالخط'\); \}/);
  // frozen rows are in the column, so the footer includes them and says so;
  // WhatsApp then carries the same figure beside the frozen-excluding closing
  assert.ok(seg.includes("rows.some(x=>x.r.frozen&&n2(x.r.closing)!==0)?'الإجمالي (شامل المجمّد)':'الإجمالي'"));
  // note 11: snapshot closing IS the column total (frozen included), and the
  // frozen footnote says included, never excluded, in this report
  assert.ok(seg.includes("value:balTotal,balance:true}],closing:balTotal}"));
  assert.ok(seg.includes("_frozenNamed(led,'رصيده المشمول في الإجمالي',true)"));
  assert.ok(!seg.includes('رصيده المستثنى'));
  // display only: no writes, no ledger mutation inside the generator
  assert.ok(!/idbPut|idbDel|save[A-Z]|rebuild/.test(seg), 'generator writes nothing');
});

test('workflows: env keys unique case-insensitively (startup-failure guard)', () => {
  for (const f of ['tests.yml', 'build.yml', 'acceptance.yml']) {
    const y = read('.github/workflows/' + f);
    // every env: block's direct keys
    const lines = y.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)env:\s*$/);
      if (!m) continue;
      const indent = m[1].length, seen = new Map();
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (!l.trim() || l.trim().startsWith('#')) continue;
        const km = l.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*):/);
        if (!km || km[1].length <= indent) break;
        if (km[1].length !== indent + 2) continue;
        const key = km[2].toLowerCase();
        assert.ok(!seen.has(key),
          f + ': env key ' + km[2] + ' duplicates ' + seen.get(key) + ' (case-insensitive) — GitHub startup failure');
        seen.set(key, km[2]);
      }
    }
  }
});
