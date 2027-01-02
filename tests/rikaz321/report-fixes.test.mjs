import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const rs=fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8');
test('orphan invoice missing is named, temp cleaned on exists',()=>{
 assert.match(html,/الفاتورة غير موجودة — ربما حُذفت بالفعل/);
 assert.match(rs,/AlreadyExists => \{\s*\n\s*let _ = std::fs::remove_file\(tmp\);/);
});
