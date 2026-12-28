import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');

test('return original-invoice picker: guidance, customer invoices, legacy dates, stale clear',()=>{
  assert.match(html,/id="retInvPickHint"[^>]*>اختر العميل أولًا لتظهر فواتيره هنا</);
  assert.match(html,/async function fillRetInvPick\(clId\)\{/);
  assert.match(html,/all=clId\?\(await idbInvByClient\(clId\)\):\[\]/);
  assert.match(html,/const d=isoDate\(i\.date\); if\(!d\)\{_bad\+\+;return false;\} if\(_rd&&d>_rd\)\{_future\+\+;return false;\}/);
  assert.match(html,/hint\.textContent='لا توجد فواتير مسجلة لهذا العميل'/);
  assert.match(html,/hint\.textContent='فواتير العميل: '\+invs\.length/);
  assert.match(html,/if\(_prev&&invs\.some\(i=>String\(i\.id\)===String\(_prev\)\)\) sel\.value=_prev;/);
  // changing/clearing client or delegate never leaves previous customer invoices
  assert.match(html,/function filterRetCl\(\)\{[^}]*fillRetInvPick\(null\)/);
  assert.match(html,/function onRetDlChange\(\)\{[^}]*fillRetInvPick\(null\)/);
  // choosing any listed invoice prefills its items/prices and links rows to it
  assert.match(html,/async function onRetInvPick\(\)\{/);
  assert.match(html,/addRetRow\(it\.prodId, it\.prodName\|\|it\.name\|\|'', \(left>0\?left:0\), n2\(it\.price\|\|0\), it\.itemType\|\|'', inv\.id, ix,/);
});
