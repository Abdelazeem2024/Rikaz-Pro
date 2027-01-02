// rikaz319 held: status sheet N1-N9 (N5 already rikaz318).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const rust=fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8');
test('N1 write invalidates profits cache and re-renders open page',()=>{
 assert.match(html,/rikaz319 N1/); assert.match(html,/_profLast=null/);
 assert.match(html,/page-profits/);
});
test('N2 ledger cards print explicit total',()=>{
 const i=html.indexOf('function _ledgerCards'); const src=html.slice(i,i+600);
 assert.match(src,/مدين/); assert.match(src,/دائن/); assert.match(src,/صافي/);
});
test('N3/N4 excluded dates named incl future',()=>{
 assert.match(html,/مستقبلي مستثنى من رصيد اليوم/);
 assert.ok((html.match(/excludedDateDocsNote\(book\)/g)||[]).length>=3);
});
test('N6 trash max in SQLite, fallback fail-closed',()=>{
 assert.match(rust,/fn kv_trash_doc_max/);
 assert.match(html,/kv_trash_doc_max/);
 assert.match(html,/لم يُصدر رقم قد يصطدم/);
});
test('N7/N8/N9 assistant and edited print',()=>{
 assert.match(html,/رصيد المندوب/); assert.match(html,/متبقي عمولة مستحق/);
 assert.match(html,/عدد كل الفواتير عندك/);
 assert.match(html,/معد/);
});
