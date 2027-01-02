// rikaz320 held: managed routes list.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
test('button top-left, modal, select not manual input',()=>{
 assert.match(html,/float:left[^>]*data-fn-click="openRoutesModal">🛣️ إضافة خط سير/);
 assert.match(html,/id="routesModal"/);
 assert.match(html,/<select class="fc" id="clRoute">/);
 assert.doesNotMatch(html,/<input class="fc" id="clRoute"/);
});
test('add/edit/delete with used-route refusal and rename moves clients',()=>{
 assert.match(html,/function saveRouteName/);
 assert.match(html,/function editRouteName/);
 assert.match(html,/function deleteRouteName/);
 assert.match(html,/لا يُحذف خط السير/);
 assert.match(html,/انتقل معه/);
 assert.match(html,/اختر خط السير من القائمة/);
 assert.match(html,/settings\.routes/);
});
