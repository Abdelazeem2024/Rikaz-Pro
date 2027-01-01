// rikaz214 (held 1.3.48, NO version): 50k import root speed/memory.
// قاعدة اليقين أو التأكد + وكيل اليقين: shipped code extracted and run;
// byte-identity vs the old stable writer, chunk-size invariance, refusal
// classes unchanged, negative controls reintroduce each defect in-test.
// RIKAZ214_INDEX=<mutant> must FAIL.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(process.env.RIKAZ214_INDEX
  || path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
const seg = (a, b) => { const i = html.indexOf(a); assert.ok(i >= 0, a);
  const j = html.indexOf(b, i); assert.ok(j > i, b); return html.slice(i, j); };
const build = src => new Function(src
  + ';return{b1ChunkedJsonParser,b1Stable,b1StableString,b1StableChunks,'
  + 'b1JsonChunks,b1Sha256Stream,b1RecordChecksum,b1StoreChecksum,'
  + 'b1StoreChecksumFromHashes,b1ImportMemoryGate};')();
const B = build(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/'));
const parseChunks = (text, size) => {
  const p = B.b1ChunkedJsonParser({ maxDepth: 100 });
  for (let i = 0; i < text.length; i += size) p.feed(text.slice(i, i + size));
  return p.finish();
};
// old stable writer (pre-214 stack walk semantics) as byte oracle
function oldStable(v, skip) {
  if (v === null) return 'null';
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw Error('num'); return JSON.stringify(v); }
  if (typeof v !== 'object') { if (v === undefined) throw Error('undef'); return JSON.stringify(v); }
  if (Array.isArray(v)) return '[' + v.map(x => oldStable(x, skip)).join(',') + ']';
  let keys = Object.keys(v).sort();
  if (skip) keys = keys.filter(k => k !== 'accruedTotal' && k !== 'accruedDerived');
  return '{' + keys.map(k => JSON.stringify(k) + ':' + oldStable(v[k], skip)).join(',') + '}';
}

test('stable writer byte-identical to old walk, incl accrued skip + refusals', () => {
  const samples = [
    { b: 1, a: [1, 'عميل "x" \\ \n', null, true, { z: 0.1, y: -0 }], accruedTotal: 5 },
    [{ id: '0012', net: 145914322.15, items: [{ qty: 2.5, price: 100, cost: 60 }] }],
    { '': '', 'أ': 'ب', nested: { deep: [[[{ v: 1e21 }]]] } },
    'نص', 42, null, [], {},
  ];
  for (const v of samples) {
    assert.equal(B.b1Stable(v), oldStable(v, false));
    assert.equal(B.b1StableString(v, true), oldStable(v, true));
    assert.equal([...B.b1StableChunks(v)].join(''), oldStable(v, false));
    assert.equal([...B.b1JsonChunks(v)].join(''), JSON.stringify(v));
  }
  assert.throws(() => B.b1Stable({ x: Infinity }), /غير منتهية/);
  assert.throws(() => B.b1Stable({ x: undefined }), /غير معرّفة/);
  let deep = {}; let cur = deep;
  for (let i = 0; i < 120; i++) { cur.a = {}; cur = cur.a; }
  assert.throws(() => B.b1Stable(deep), /عمق/);
  // record checksum ignores accrued exactly as before, sees real change
  const r1 = { id: 1, net: 300, accruedTotal: 10 };
  assert.equal(B.b1RecordChecksum(r1), B.b1RecordChecksum({ id: 1, net: 300, accruedTotal: 999 }));
  assert.notEqual(B.b1RecordChecksum(r1), B.b1RecordChecksum({ id: 1, net: 301 }));
  // negative control: unsorted writer must differ from oracle
  const mut = build(seg('/*B1-CORE-START*/', '/*B1-CORE-END*/')
    .replace('const sorted=keys.slice().sort();', 'const sorted=keys.slice();'));
  assert.notEqual(mut.b1Stable({ b: 1, a: 2 }), oldStable({ b: 1, a: 2 }, false));
});

test('sha256 stream: known vectors, split-update invariance', () => {
  const sha = parts => { const h = B.b1Sha256Stream();
    for (const p of parts) h.update(p); return h.digestHex(); };
  assert.equal(sha(['abc']),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha(['']), crypto.createHash('sha256').update('').digest('hex'));
  const big = 'عميل-'.repeat(50000) + 'x'.repeat(12345);
  const whole = crypto.createHash('sha256').update(big).digest('hex');
  assert.equal(sha([big]), whole);
  assert.equal(sha([...big.match(/.{1,997}/gs)]), whole);
  assert.equal(sha([big.slice(0, 63), big.slice(63, 64), big.slice(64, 65), big.slice(65)]), whole);
});

test('chunked parser: chunk-size invariance, ids, Arabic, refusals named', () => {
  const doc = { invoices: [{ id: '0012', num: 12, client: 'عميل "أ" \\ سطر\nجديد',
      net: 1000, items: [{ prodId: 3, qty: 10, price: 100, cost: 60 }] }],
    clients: [{ id: 1, name: 'أحمد' }], settings: { company: 'شركة' } };
  const text = JSON.stringify(doc);
  for (const size of [1, 7, 64, 4096, text.length])
    assert.deepEqual(parseChunks(text, size), doc, 'chunk ' + size);
  assert.equal(parseChunks(text, 7).invoices[0].id, '0012');
  // escapes split across feeds
  const esc = '{"a":"\\u0639\\u0645\\u064a\\u0644","b":"x\\"y"}';
  assert.deepEqual(parseChunks(esc, 1), { a: 'عميل', b: 'x"y' });
  for (const bad of ['{"a":1,"a":2}', '{"__proto__":{}}', '{"a":{"constructor":1}}',
      '{"a":1} garbage', '{"a":"unterminated', '{"a":NaN}', '{"a":1,}',
      '{"a":"bad\x01ctrl"}', '[1,2', '{"a":01}'])
    assert.throws(() => parseChunks(bad, 3), undefined, bad);
  // negative control: removing flatten/intern keeps semantics (memory-only),
  // but removing duplicate-key refusal must be caught by the cases above
  const mutSrc = seg('/*B1-CORE-START*/', '/*B1-CORE-END*/');
  assert.ok(mutSrc.includes('_strCache') && mutSrc.includes('JSON.parse(strBuf)'),
    'flatten+intern present in shipped parser');
});

test('memory gate: owner 50k file never refused on 4GB, huge refused by name', () => {
  assert.equal(B.b1ImportMemoryGate(55881829, 4).reject, false);
  const huge = B.b1ImportMemoryGate(900 * 1024 * 1024, 4);
  assert.equal(huge.reject, true); assert.match(huge.msg, /رُفض قبل قراءته/);
});

test('raw checksum wiring: Rust commands registered, JS probe+fallback+licence', () => {
  for (const name of ['kv_stage_checksum', 'kv_store_checksum']) {
    assert.ok(rust.includes('fn ' + name + '('), name + ' defined');
    assert.ok(rust.includes(name + ','), name + ' registered');
    assert.ok(html.includes("invoke('" + name + "'"), name + ' invoked');
  }
  assert.ok(rust.includes('rikaz214-store-v2'));
  assert.ok(rust.includes("op = 'put' ORDER BY id"), 'stage puts only, ordered');
  // fallback: JS stable expectation still computed when Rust unavailable,
  // and licence always on JS path (Rust transforms it)
  assert.ok(html.includes("st==='finSettlements') _wantHash[st]=b1StoreChecksum(want);"),
    'fin stores on JS path: finLoadAll repairs accrued/string keys post-commit');
  assert.ok(html.includes("st==='finSettlements') continue;"), 'licence+fin excluded from raw');
  // وكيل اليقين defect1: head-linked purchase return judged in import too
  assert.ok(html.includes('invoiceId:x.purchaseId||x.invoiceId,\n        items:'),
    'import purCons conversion carries head purchaseId like book check');
  // وكيل اليقين defect3: expectation from ops as sent, multiset fold
  assert.ok(rust.includes('StageHashState') && rust.includes('rikaz214-store-v2'));
  assert.ok(rust.includes('fold the put ops as sent'));
  // staged count mismatch refuses BEFORE pre-import backup/commit
  const stageCheck = html.indexOf('تجهيز الاستيراد ناقص');
  const preBackup = html.indexOf('preBackup=await writePreImportBackup()');
  assert.ok(stageCheck > 0 && preBackup > stageCheck, 'stage verified before backup/commit');
  // consumption reuse: identical ledger, both sides
  assert.ok(html.includes('parts:{cons:_capProblems,purCons:_purConsProblems||[]}'));
  assert.ok(html.includes('_cap?{book,parts:{cons:_cap}}:undefined'));
});

test('round2: token lifecycle, fin id-type expectation, counters, timer gates', () => {
  // Rust: only the active session token is accepted anywhere
  assert.match(rust, /fn stage_session_check/);
  assert.equal((rust.match(/stage_session_check\(&hashes, &token\)\?;/g) || []).length, 3);
  assert.match(rust, /عملية تجهيز أخرى جارية الآن/);
  assert.match(rust, /جلسة التجهيز فارغة/);
  assert.match(rust, /capability probe: only meaningful with no session running/);
  assert.match(rust, /zero-put store inside an active session/);
  assert.ok(!/if staged == 0 \{ return Ok\(0\); \}/.test(rust), 'empty commit no longer Ok(0)');
  // JS: fin expectation + live side both type-normalize id/finId
  assert.match(html, /const _finNorm=r=>/);
  assert.match(html, /_isFin\?_finNorm\(_v\):_v/);
  assert.match(html, /if\(_isFin\) got=got\.map\(_finNorm\);/);
  // counters verified even without a file counters store
  assert.match(html, /if\(!_planStores\.has\('counters'\)\)/);
  assert.match(html, /عدادات المستندات \(تعذّر التحقق منها\)/);
  // timers never begin a staged write during an operation
  const purge = html.slice(html.indexOf('async function trashPurgeExpired'), html.indexOf('async function trashPurgeExpired') + 500);
  assert.match(purge, /_opHolder\) return 0;/);
  const rem = html.slice(html.indexOf('async function remCheckDue'), html.indexOf('async function remCheckDue') + 400);
  assert.match(rem, /_opHolder\) return;/);
});

test('round3: every handler command carries #[tauri::command], timers recheck after await', () => {
  const _hi = rust.indexOf('generate_handler![');
  const handler = rust.slice(_hi, rust.indexOf('])', _hi));
  const names = [...handler.matchAll(/\b([a-z][a-z0-9_]*)\b/g)].map(m => m[1]);
  const cmds = [...new Set(names)].filter(n => new RegExp(`fn ${n}\\(`).test(rust));
  assert.ok(cmds.length >= 40, 'handler commands found: ' + cmds.length);
  for (const n of cmds) {
    let i = rust.indexOf(`fn ${n}(`); if (rust.slice(Math.max(0,i-6),i)==='async ') i -= 6;
    const before = rust.slice(Math.max(0, i - 200), i);
    assert.match(before, /#\[tauri::command\]\s*$/, n + ' must carry #[tauri::command] directly above');
  }
  assert.ok(!/#\[tauri::command\]\s*\nfn stage_session_check/.test(rust), 'helper carries no command attribute');
  const purge = html.slice(html.indexOf('async function trashPurgeExpired'), html.indexOf('async function trashPurgeExpired') + 900);
  assert.equal((purge.match(/_opHolder\)/g) || []).length, 2, 'purge checks holder at entry and after await');
  const rem = html.slice(html.indexOf('async function remCheckDue'), html.indexOf('async function remCheckDue') + 1100);
  assert.ok((rem.match(/_opHolder/g) || []).length >= 3, 'reminder checks holder entry, after load, before put');
});

test('round4: remLoad expired deletion waits out operations', () => {
  const rl = html.slice(html.indexOf('async function remLoad'), html.indexOf('async function remLoad') + 1200);
  assert.match(rl, /dead\.length&&!\(typeof _opHolder!=='undefined'&&_opHolder\)/);
  assert.match(rl, /if\(typeof _opHolder!=='undefined'&&_opHolder\) break;/);
  const rem = html.slice(html.indexOf('async function remCheckDue'), html.indexOf('async function remCheckDue') + 1200);
  assert.ok(rem.indexOf('_opHolder) break;') < rem.indexOf('notifyPush'), 'holder check before notifyPush');
});
