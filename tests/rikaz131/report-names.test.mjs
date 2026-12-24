// Rikaz 1.3.1 — owner rule: every saved/sent report carries its report name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const s=fs.readFileSync(path.join(root,'index.html'),'utf8');
test('print/PDF titles are report names, never generic طباعة',()=>{
  for(const t of ['التقرير اليومي','التقرير الشهري','تقرير العملاء','تقرير المندوبين','تقرير خطوط السير','تقرير آخر فاتورة بالخط','تقرير الفواتير المتأخرة','تقرير تصفية العملاء','تقرير الأرصدة','تقرير المرتجعات','تقرير المصروفات','تقرير الأكثر مبيعاً','تقرير تقييم الأداء','تقرير فحص أسماء الأصناف','كشف حساب بالأصناف'])
    assert.ok(s.includes("'"+t+"'"),t);
  assert.ok(!/openPrintWin\(document\.getElementById\('r[A-Za-z]+'\)\.innerHTML\);/.test(s),'untitled report print left');
});
test('export filenames are report names',()=>{
  for(const t of ['تقرير الفواتير ','تقرير المرتجعات ','تقرير التسويات ','تقرير العملاء ','تقرير المصروفات '])
    assert.ok(s.includes(t),t);
  assert.ok(!/filename='rikaz_(invoices|returns|adjustments|clients)_/.test(s));
});
test('WhatsApp report text starts with report title',()=>{
  assert.match(s,/lines\.push\(snap\.title\|\|'تقرير'\)/);
  assert.ok(s.includes("title:'آخر فاتورة بالخط'"));
});
