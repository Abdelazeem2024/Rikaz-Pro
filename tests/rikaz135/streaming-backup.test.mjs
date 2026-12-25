// Rikaz 1.3.5 note56 — chunked backup/export/import.
// Paged raw-row reads, streamed file write/read with incremental SHA,
// chunked AES-GCM (enc.v=2, v1 still opens), staged atomic apply past the
// old 250k-op ceiling. Speed/chunking must never change a figure or apply
// half a book: every path is compared against the whole-file behaviour.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { KvBackend } from '../import-regression/lib/backend.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
const core = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const B1 = new Function(core +
  ';return{b1EncryptBackup,b1DecryptBackup,b1EncEnvelopeValidate,b1Sha256Stream,b1JsonChunks,b1ParseBackupText,b1Utf8ByteLength,B1_MAX_FILE_BYTES};')();

// Windows cannot delete an open SQLite WAL database (no FILE_SHARE_DELETE):
// close every backend before removing its directory.
const _backends = [];
after(() => { for (const [be, dir] of _backends) { be.close(); fs.rmSync(dir, { recursive: true, force: true }); } });

function backend() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-stream-'));
  const be = new KvBackend(path.join(dir, 'rosetta.db'));
  _backends.push([be, dir]);
  return be;
}

test('paged raw rows equal whole-store read, corrupt row included', async () => {
  const be = backend();
  const put = be.db.prepare('INSERT INTO kv_store (store,id,data) VALUES (?,?,?)');
  be.db.exec('BEGIN');
  for (let i = 1; i <= 2500; i++) put.run('invoices', String(i).padStart(6, '0'), JSON.stringify({ id: i, net: i }));
  put.run('invoices', 'bad', '{broken');
  be.db.exec('COMMIT');
  const whole = await be.invoke('kv_raw_rows', { store: 'invoices' });
  const paged = [];
  let after = null;
  for (;;) {
    const page = await be.invoke('kv_raw_rows_page', { store: 'invoices', afterId: after, limit: 1000 });
    paged.push(...page.rows);
    if (page.done) break;
    after = page.next_after;
    assert.ok(after, 'next_after present while more pages remain');
  }
  assert.deepEqual(paged, whole);
  assert.equal(paged.length, 2501);
});

test('streamed write reassembles byte-exact; wrong offset/sha refused, no final file', async () => {
  const be = backend();
  const dir = be.defaultBackupDir;
  const name = 'rikaz_auto_backup_2026-12-25_120000.json';
  const content = JSON.stringify({ x: 'أحمد'.repeat(400000), arr: [1, 2, 3] });
  const begin = await be.invoke('backup_write_begin', { dir, filename: name });
  let offset = 0;
  for (let i = 0; i < content.length; i += 1000000) {
    const piece = content.slice(i, i + 1000000);
    offset = await be.invoke('stream_write_chunk', { token: begin.token, offset, content: piece });
  }
  const sha = crypto.createHash('sha256').update(content).digest('hex');
  const res = await be.invoke('stream_write_finish', { token: begin.token, expectedBytes: offset, expectedSha256: sha });
  assert.equal(res.sha256, sha);
  assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), content);
  // chunked read-back equals the file, fingerprint verified
  const stat = await be.invoke('backup_stat', { dir, filename: name });
  assert.equal(stat.sha256, sha);
  let back = '', off = 0;
  for (;;) {
    const chunk = await be.invoke('backup_read_chunk', { dir, filename: name, offset: off, length: 999999 });
    back += chunk.content; off += chunk.bytes;
    if (chunk.eof) break;
  }
  assert.equal(back, content);
  // wrong offset refused; abort leaves no final file
  const name2 = 'rikaz_auto_backup_2026-12-25_120001.json';
  const b2 = await be.invoke('backup_write_begin', { dir, filename: name2 });
  await assert.rejects(() => be.invoke('stream_write_chunk', { token: b2.token, offset: 5, content: 'x' }));
  await be.invoke('stream_write_abort', { token: b2.token });
  assert.equal(fs.existsSync(path.join(dir, name2)), false);
  // wrong expected sha refused at finish, no final file
  const name3 = 'rikaz_auto_backup_2026-12-25_120002.json';
  const b3 = await be.invoke('backup_write_begin', { dir, filename: name3 });
  const off3 = await be.invoke('stream_write_chunk', { token: b3.token, offset: 0, content: '{"a":1}' });
  await assert.rejects(() => be.invoke('stream_write_finish',
    { token: b3.token, expectedBytes: off3, expectedSha256: 'f'.repeat(64) }));
  assert.equal(fs.existsSync(path.join(dir, name3)), false);
});

test('staged atomic apply past 250k ops, duplicate across chunks refused, abort applies nothing', async () => {
  const be = backend();
  const token = await be.invoke('kv_atomic_begin', {});
  // 250001 staged ops: past the old single-call ceiling, applied in one commit.
  // Deletes of absent ids keep this guard light; put correctness is proven
  // by the duplicate/abort legs below and the import-regression cases.
  const total = 250001;
  for (let base = 0; base < total; base += 10000) {
    const ops = [];
    for (let i = base; i < Math.min(total, base + 10000); i++)
      ops.push({ op: 'delete', store: 'reminders', id: String(i), data: null });
    await be.invoke('kv_atomic_add', { token, ops });
  }
  const applied = await be.invoke('kv_atomic_commit', { token });
  assert.equal(applied, total);
  const tPut = await be.invoke('kv_atomic_begin', {});
  await be.invoke('kv_atomic_add', { token: tPut, ops: [
    { op: 'put', store: 'invoices', id: '1', data: '{"id":1,"net":5}' },
    { op: 'put', store: 'clients', id: '1', data: '{"id":1,"name":"أحمد"}' }] });
  assert.equal(await be.invoke('kv_atomic_commit', { token: tPut }), 2);
  assert.equal(await be.invoke('kv_count', { store: 'invoices' }), 1);
  // duplicate key in a later chunk refuses; abort leaves the book untouched
  const t2 = await be.invoke('kv_atomic_begin', {});
  await be.invoke('kv_atomic_add', { token: t2, ops: [{ op: 'put', store: 'clients', id: '1', data: '{"id":1}' }] });
  await assert.rejects(() => be.invoke('kv_atomic_add',
    { token: t2, ops: [{ op: 'put', store: 'clients', id: '1', data: '{"id":1}' }] }));
  await be.invoke('kv_atomic_abort', { token: t2 });
  assert.equal(await be.invoke('kv_count', { store: 'clients' }), 1, 'abort applied nothing');
  // revocations can never be staged in
  const t3 = await be.invoke('kv_atomic_begin', {});
  await be.invoke('kv_atomic_add', { token: t3, ops: [{ op: 'put', store: 'revocations', id: 'main', data: '{"entries":[]}' }] });
  await assert.rejects(() => be.invoke('kv_atomic_commit', { token: t3 }));
  await be.invoke('kv_atomic_abort', { token: t3 });
});

test('chunked encryption round-trips, reorder/tamper caught, v1 still opens', async () => {
  const data = { app: 'Rikaz Pro', x: 'أحمد'.repeat(600000), invoices: [{ id: 1, net: 5 }] };
  const env = await B1.b1EncryptBackup(data, 'pw-1234');
  assert.equal(env.enc.v, 2);
  assert.ok(env.ciphertext.split('.').length >= 2, 'ciphertext is chunked');
  assert.deepEqual(B1.b1EncEnvelopeValidate(env), []);
  assert.deepEqual(await B1.b1DecryptBackup(env, 'pw-1234'), data);
  const reordered = JSON.parse(JSON.stringify(env));
  const parts = reordered.ciphertext.split('.');
  [parts[0], parts[1]] = [parts[1], parts[0]];
  reordered.ciphertext = parts.join('.');
  await assert.rejects(() => B1.b1DecryptBackup(reordered, 'pw-1234'));
  const truncated = JSON.parse(JSON.stringify(env));
  truncated.ciphertext = truncated.ciphertext.split('.').slice(0, -1).join('.');
  await assert.rejects(() => B1.b1DecryptBackup(truncated, 'pw-1234'));
  await assert.rejects(() => B1.b1DecryptBackup(env, 'wrong'));
  assert.ok(B1.B1_MAX_FILE_BYTES > 256 * 1024 * 1024, 'whole-file ceiling raised past 256MiB');
});

test('incremental sha and json chunks equal whole-string results', () => {
  const data = { a: 'أحمد'.repeat(50000), arr: Array.from({ length: 5000 }, (_, i) => ({ id: i, t: 'صنف' })) };
  const whole = JSON.stringify(data);
  assert.equal([...B1.b1JsonChunks(data)].join(''), whole);
  const h = B1.b1Sha256Stream();
  for (let i = 0; i < whole.length; i += 7777) h.update(whole.slice(i, i + 7777));
  assert.equal(h.digestHex(), crypto.createHash('sha256').update(whole).digest('hex'));
});

test('rust + frontend wiring: commands registered, caps named, no whole-file backup path left', () => {
  for (const cmd of ['kv_raw_rows_page', 'kv_atomic_begin', 'kv_atomic_add', 'kv_atomic_commit',
    'kv_atomic_abort', 'backup_write_begin', 'save_dialog_write_begin', 'stream_write_chunk',
    'stream_write_finish', 'stream_write_abort', 'backup_stat', 'backup_read_chunk'])
    assert.ok(rust.includes(cmd), cmd + ' in main.rs');
  assert.match(rust, /MAX_STREAM_TOTAL: u64 = 4 \* 1024 \* 1024 \* 1024/);
  assert.match(rust, /kv_import_stage/);
  assert.ok(!html.includes("invoke('backup_write'"), 'no whole-file backup_write caller');
  assert.ok(!html.includes("invoke('backup_read'"), 'no whole-file backup_read caller');
  assert.ok(!html.includes("invoke('kv_raw_rows'"), 'no whole-store raw read caller');
  assert.ok(!html.includes('MAX_ATOMIC_OPS'), '250k atomic ceiling removed');
  assert.ok(html.includes('readBackupChunked') && html.includes('backupDirStreamed')
    && html.includes('saveDialogStreamed') && html.includes('_rawRowsPaged'));
});

test('reviewer parts: duplicate top/container keys refused, byte-accurate cap', () => {
  assert.throws(() => B1.b1ParseBackupText('{"app":"Rikaz Pro","invoices":[],"invoices":[{"id":1}]}'), /مفتاح مكرر/);
  assert.throws(() => B1.b1ParseBackupText('{"app":"x","settings":{"company":"a","company":"b"}}'), /مفتاح مكرر/);
  assert.throws(() => B1.b1ParseBackupText('{"app":"x","extraStores":{"license":[],"license":[]}}'), /مفتاح مكرر/);
  assert.throws(() => B1.b1ParseBackupText('{"app":"x","localState":{"k":"1","k":"2"}}'), /مفتاح مكرر/);
  // same key name in different records/containers is normal data, not a dup
  const ok = B1.b1ParseBackupText('{"app":"x","invoices":[{"id":1,"net":5},{"id":2,"net":6}],"settings":{"company":"أحمد \\"الكبير\\""}}');
  assert.equal(ok.invoices.length, 2);
  assert.equal(B1.b1ParseBackupText('﻿{"app":"x"}').app, 'x', 'BOM still accepted');
  for (const t of ['', 'abc', 'أحمد', 'فاتورة ١٢٣ 😀', 'a'.repeat(1000) + 'é'.repeat(100)])
    assert.equal(B1.b1Utf8ByteLength(t), Buffer.byteLength(t), 'utf8 bytes: ' + t.slice(0, 12));
  assert.ok(B1.b1Utf8ByteLength('أ'.repeat(100), 50) > 50, 'early stop past cap');
  assert.ok(html.includes('b1Utf8ByteLength(fileText,B1_MAX_FILE_BYTES)'), 'import cap counts bytes');
});
