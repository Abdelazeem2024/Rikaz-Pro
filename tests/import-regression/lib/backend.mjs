// backend.mjs
// Faithful JS/SQLite mirror of the Tauri commands in src-tauri/src/main.rs
// (kv_get / kv_put / kv_delete / kv_get_all / kv_clear / kv_count / kv_atomic /
//  kv_list_stores / save_file_dialog / backup_*).
// The SQL and the transaction boundaries are copied from the Rust source so the
// page's real storage layer (idb* in index.html) runs unmodified on top of it.
//
// HONESTY NOTE: this is not the Rust binary. It is the same SQL over a real
// SQLite file (node:sqlite), so transaction/durability behaviour is real SQLite
// behaviour; rfd dialogs and the Windows WebView are simulated. See README.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'rikaz_auto_backup_';
const SUFFIX = '.json';

// byte-for-byte copy of is_auto_backup_name() in main.rs (including the known
// gap: the digits are checked, the date's validity is not)
export function isAutoBackupName(name, checkDate = true) {
  // rikaz216 mirror: _plain marker (no program password) accepted, as Rust
  name = String(name).endsWith('_plain.json') ? String(name).slice(0, -11) + '.json' : String(name);
  const nb = Buffer.from(name, 'utf8');
  const p = Buffer.from(PREFIX, 'utf8');
  const s = Buffer.from(SUFFIX, 'utf8');
  // E39: daily YYYY-MM-DD or intraday YYYY-MM-DD_HHMMSS
  const rest = nb.length === p.length + 10 + s.length ? 10
    : nb.length === p.length + 17 + s.length ? 17 : 0;
  if (!rest) return false;
  if (!nb.subarray(0, p.length).equals(p)) return false;
  if (!nb.subarray(nb.length - s.length).equals(s)) return false;
  const date = nb.subarray(p.length, p.length + rest);
  for (let i = 0; i < rest; i++) {
    const c = date[i];
    if (i === 4 || i === 7) { if (c !== 0x2d) return false; }
    else if (i === 10) { if (c !== 0x5f) return false; }
    else if (c < 0x30 || c > 0x39) return false;
  }
  // E98: the date must exist on the calendar
  if (!checkDate) return true;
  const y = Number(date.toString('utf8').slice(0, 4));
  const m = Number(date.toString('utf8').slice(5, 7));
  const d = Number(date.toString('utf8').slice(8, 10));
  if (!(y >= 2000 && y <= 2100) || !(m >= 1 && m <= 12) || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  if (d > max) return false;
  if (rest >= 17) {
    const hh = Number(date.toString('utf8').slice(11, 13));
    const mm = Number(date.toString('utf8').slice(13, 15));
    const ss = Number(date.toString('utf8').slice(15, 17));
    if (hh > 23 || mm > 59 || ss > 59) return false;
  }
  return true;
}

// mirror of is_pre_import_name() in main.rs
export function isPreImportName(name) {
  // rikaz216 mirror: _plain marker + legacy 17-stamp names, as Rust
  name = String(name).endsWith('_plain.json') ? String(name).slice(0, -11) + '.json' : String(name);
  const nb = Buffer.from(name, 'utf8');
  const p = Buffer.from('rikaz_before_import_', 'utf8');
  const s = Buffer.from('.json', 'utf8');
  const stampLen = nb.length === p.length + 20 + s.length ? 20
    : nb.length === p.length + 17 + s.length ? 17 : 0;
  if (!stampLen) return false;
  if (!nb.subarray(0, p.length).equals(p)) return false;
  if (!nb.subarray(nb.length - s.length).equals(s)) return false;
  const stamp = nb.subarray(p.length, p.length + stampLen);
  for (let i = 0; i < stampLen; i++) {
    const c = stamp[i];
    if (i === 4 || i === 7) { if (c !== 0x2d) return false; }
    else if (i === 10) { if (c !== 0x5f) return false; }
    else if (c < 0x30 || c > 0x39) return false;
  }
  // E98: same calendar check as the automatic-backup name — the two guards must agree
  const t = stamp.toString('utf8');
  const y = Number(t.slice(0, 4)), mo = Number(t.slice(5, 7)), d = Number(t.slice(8, 10));
  if (!(y >= 2000 && y <= 2100) || !(mo >= 1 && mo <= 12) || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d > max) return false;
  const hh = Number(t.slice(11, 13)), mi = Number(t.slice(13, 15)), se = Number(t.slice(15, 17));
  return !(hh > 23 || mi > 59 || se > 59);
}

// rikaz216 mirror of is_email_backup_name() in main.rs
export function isEmailBackupName(name) {
  name = String(name).endsWith('_plain.json') ? String(name).slice(0, -11) + '.json' : String(name);
  const nb = Buffer.from(name, 'utf8');
  const p = Buffer.from('rikaz_email_backup_', 'utf8');
  const s = Buffer.from('.json', 'utf8');
  if (nb.length !== p.length + 17 + s.length) return false;
  if (!nb.subarray(0, p.length).equals(p)) return false;
  if (!nb.subarray(nb.length - s.length).equals(s)) return false;
  const stamp = nb.subarray(p.length, p.length + 17);
  for (let i = 0; i < 17; i++) {
    const c = stamp[i];
    if (i === 4 || i === 7) { if (c !== 0x2d) return false; }
    else if (i === 10) { if (c !== 0x5f) return false; }
    else if (c < 0x30 || c > 0x39) return false;
  }
  const t = stamp.toString('utf8');
  const y = Number(t.slice(0, 4)), mo = Number(t.slice(5, 7)), d = Number(t.slice(8, 10));
  if (!(y >= 2000 && y <= 2100) || !(mo >= 1 && mo <= 12) || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const max = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d > max) return false;
  const hh = Number(t.slice(11, 13)), mi = Number(t.slice(13, 15)), se = Number(t.slice(15, 17));
  return !(hh > 23 || mi > 59 || se > 59);
}

export class KvBackend {
  constructor(dbPath, opts = {}) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    // exactly init_db() in main.rs
    this.db.exec(`CREATE TABLE IF NOT EXISTS kv_store (
            store TEXT NOT NULL,
            id    TEXT NOT NULL,
            data  TEXT NOT NULL,
            PRIMARY KEY (store, id)
        )`);
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_kv_store ON kv_store(store)');
    // note55: mirror ensure_perf_indexes (additive, json_valid-guarded)
    const existing = new Set(this.db.prepare('PRAGMA table_xinfo(kv_store)').all().map(r=>r.name));
    for (const [name,ty,expr] of [
      ['doc_valid','INTEGER',"json_valid(data)"],
      ['doc_num','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.num') AS REAL) END"],
      ['doc_docnum','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.docNum') AS REAL) END"],
      ['doc_date','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.date') AS TEXT) END"],
      ['doc_client','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.clientId') AS TEXT) END"],
      ['doc_delegate','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.delegateId') AS TEXT) END"],
      ['doc_ref','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.refNum') AS TEXT) END"],
      ['doc_client_name','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.clientName') AS TEXT) END"],
      ['doc_prefix','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.prefix') AS TEXT) END"],
      ['doc_route','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.route') AS TEXT) END"],
      ['doc_net','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.net') AS REAL) END"],
      ['doc_paid','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.paid') AS REAL) END"],
      ['doc_remain','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.remain') AS REAL) END"],
      ['doc_total','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.total') AS REAL) END"],
      ['doc_cash','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.cashRefunded') AS REAL) END"],
      ['doc_reason','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.reason') AS TEXT) END"],
      ['doc_manual_ref','TEXT',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.manualInvoiceRef') AS TEXT) END"],
      ['doc_created','REAL',"CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.createdAt') AS REAL) END"]
    ]) if (!existing.has(name))
      this.db.exec(`ALTER TABLE kv_store ADD COLUMN ${name} ${ty} GENERATED ALWAYS AS (${expr}) VIRTUAL`);
    for (const [name, cols] of [
      ['idx_doc_inv_num3', 'store, doc_valid, doc_num DESC'],
      ['idx_doc_inv_client3', 'store, doc_valid, doc_client, doc_num DESC'],
      ['idx_doc_inv_date3', 'store, doc_valid, doc_date, doc_num DESC'],
      ['idx_doc_inv_ref3', 'store, doc_valid, doc_ref COLLATE NOCASE'],
      ['idx_doc_inv_search3', 'store, doc_valid, doc_ref, doc_client_name, doc_prefix, doc_num, doc_client, doc_date, doc_delegate, doc_route, doc_net, doc_paid, doc_remain'],
      ['idx_doc_ret_date4', 'store, doc_valid, doc_date DESC, doc_created DESC, doc_num DESC'],
      ['idx_doc_ret_client3', 'store, doc_valid, doc_client, doc_date DESC'],
      ['idx_doc_ret_delegate3', 'store, doc_valid, doc_delegate, doc_date DESC'],
      ['idx_doc_ret_search3', 'store, doc_valid, doc_reason, doc_manual_ref, doc_num, doc_client, doc_delegate, doc_date, doc_route, doc_total, doc_cash'],
      ['idx_doc_num3', 'store, doc_valid, doc_num'],
      ['idx_doc_docnum3', 'store, doc_valid, doc_docnum'],
    ]) this.db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON kv_store(${cols})`);
    // main() sets journal_mode=WAL on the real database
    this.db.exec('PRAGMA journal_mode=WAL');
    this.baseDir = path.dirname(dbPath);
    this.dialogDir = opts.dialogDir || path.join(this.baseDir, 'dialog');
    this.defaultBackupDir = opts.defaultBackupDir || path.join(this.baseDir, 'Documents', 'Rikaz Pro Backups');
    // E38: mirror of the Rust rule — only the default folder or the one picked in the dialog
    this.dirValidation = opts.dirValidation || 'legacy';
    // E92: 'full' = the fixed maintenance; 'none' = the old behaviour (no compaction)
    this.maintenanceMode = opts.maintenanceMode || 'full';
    this.pickedBackupDir = null;
    // test hooks
    this.hooks = { atomicFailAfterOps: null, onAtomicOp: null };
    // 'transaction' = BEGIN/COMMIT/ROLLBACK like main.rs
    // 'naive'       = apply op by op, no rollback (pre-fix storage, used to prove the guard has teeth)
    this.atomicMode = opts.atomicMode || 'transaction';
    // readContract mirrors the Rust read commands under test:
    //   'result' = E18 fixed: a read error rejects the call
    //   'legacy' = before E18: a read error is swallowed and looks like "no data"
    this.readContract = opts.readContract || 'result';
    // 'strict' = E19 fixed: unknown ops and puts without data are refused
    // 'legacy' = before E19: anything not "put" is a delete, a put without data writes ""
    this.opValidation = opts.opValidation || 'strict';
    this.hooks.readFault = null;
    this.hooks.writeFault = null;
    this.hooks.cmdFault = null;
    this.hooks.cmdResult = null;
    this.nameDateCheck = opts.nameDateCheck === 'legacy' ? false : true;   // E98 guard on/off   // forces a fixed answer from a command (simulates an older backend)   // simulates an older backend that does not have a command
    this.dialog = { mode: 'accept', dir: this.dialogDir };
    // R-030: the hardware fingerprint command. Unset by default, so every case written before
    // it sees the command missing - which is also what a build without the Rust half does.
    this.hw = null;
    // Licence anchor outside app data (mirror of lic_anchor_* in main.rs): a real
    // JSON file beside the database, NOT a kv row, so clearing the licence store
    // and the localStorage mirror cannot reset the trial or the installId.
    this.licAnchorPaths = opts.licAnchorPaths || [path.join(this.baseDir, 'license-anchor.json')];
    this.calls = [];
    this.streamSessions = new Map(); this._streamSeq = 0;
  }

  // mirror of hw_fingerprint in src-tauri/src/main.rs: {fingerprint, source, sources, usable}.
  // The fixture supplies the four source values; the command contract is what the page sees.
  cmd_hw_fingerprint() {
    const h = this.hw;
    if (!h) throw new Error('hw_fingerprint: not available in this harness run');
    if (h.error) throw new Error(String(h.error));
    return { fingerprint: h.fingerprint, source: h.source || '', sources: h.sources || {}, usable: h.usable || [] };
  }

  invoke(cmd, args = {}) {
    this.calls.push({ cmd, argKeys: Object.keys(args || {}) });
    return Promise.resolve().then(() => {
      const cr = this.hooks.cmdResult;
      if (cr && cr.cmd === cmd && cr.times > 0) { cr.times--; return cr.value; }
      const cf = this.hooks.cmdFault;
      if (cf && cf.cmd === cmd && cf.times > 0) { cf.times--; throw new Error('command not found: ' + cmd); }
      const fn = this['cmd_' + cmd];
      if (!fn) throw new Error('command not implemented in harness: ' + cmd);
      return fn.call(this, args || {});
    });
  }

  // simulates a failing read at the SQLite level (bad disk, corrupt page, locked file)
  // true  = the caller must return "no data" (legacy swallow)
  // throw = the caller sees a real error (E18 contract)
  _readFault(cmd, args) {
    const f = this.hooks.readFault;
    if (!f || f.cmd !== cmd || f.times <= 0) return false;
    if (f.store && args && args.store !== f.store) return false;
    f.times--;
    if (this.readContract === 'legacy') return true;
    throw new Error(f.message || 'simulated read failure (' + cmd + ')');
  }

  // ── kv_* ──────────────────────────────────────────────────────────────
  cmd_kv_get({ store, id }) {
    if (this._readFault('kv_get', { store })) return null;
    const r = this.db.prepare('SELECT data FROM kv_store WHERE store = ? AND id = ?').get(store, id);
    return r ? r.data : null;
  }
  cmd_kv_put({ store, id, data }) {
    this.db.prepare(`INSERT INTO kv_store (store, id, data) VALUES (?, ?, ?)
         ON CONFLICT(store, id) DO UPDATE SET data = excluded.data`).run(store, id, data);
    return null;
  }
  cmd_kv_delete({ store, id }) {
    this.db.prepare('DELETE FROM kv_store WHERE store = ? AND id = ?').run(store, id);
    return null;
  }
  cmd_kv_raw_rows({ store }) {
    if (this._readFault('kv_raw_rows', { store })) return [];
    return this.db.prepare('SELECT id, data FROM kv_store WHERE store = ? ORDER BY id').all(store)
      .map(r => ({ id: String(r.id), data: String(r.data) }));
  }
  cmd_kv_raw_rows_page({ store, afterId, limit }) {
    if (this._readFault('kv_raw_rows', { store })) return { rows: [], next_after: null, done: true };
    const lim = Math.max(1, Math.min(1000, Number(limit) || 1000));
    const rows = this.db.prepare('SELECT id, data FROM kv_store WHERE store = ? AND id > ? ORDER BY id LIMIT ?')
      .all(store, afterId || '', lim + 1).map(r => ({ id: String(r.id), data: String(r.data) }));
    const out = []; let total = 0, more = false;
    for (const r of rows) {
      if (out.length >= lim || (out.length && total + r.data.length > 8 * 1024 * 1024)) { more = true; break; }
      total += r.data.length; out.push(r);
    }
    return { rows: out, next_after: more ? out[out.length - 1].id : null, done: !more };
  }
  _stageEnsure() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS kv_import_stage (
      token TEXT NOT NULL, seq INTEGER NOT NULL, op TEXT NOT NULL,
      store TEXT NOT NULL, id TEXT NOT NULL, data TEXT,
      PRIMARY KEY (token, store, id))`);
  }
  cmd_kv_atomic_begin() {
    this._stageEnsure();
    this.db.exec('DELETE FROM kv_import_stage');
    return 'stage-' + (++this._streamSeq) + '-' + Date.now();
  }
  cmd_kv_atomic_add({ token, ops }) {
    this._stageEnsure();
    if (ops.length > 10000) throw new Error('جزء الاستيراد أكبر من الحد المسموح (10000)');
    const ALLOWED=['clients','products','delegates','invoices','returns','adjustments','financiers','finTransactions','finSettlements','suppliers','purchases','purchaseReturns','expenses','expenseItems','collections','supplierPayments','commissionPayments','openings','custodyMoves','reminders','settings','license','drafts','counters','priceHistory','revocations','quarantineReview','trashInvoices']; // mirror main.rs ALLOWED_STORES exactly
    const seen = new Set();
    for (const op of ops) {
      if (!ALLOWED.includes(op.store)) throw new Error('اسم مخزن غير مسموح: ' + op.store);
      if (!String(op.id || '').trim() || String(op.id).length > 128) throw new Error('المعرّف غير صالح');
      if (op.op === 'put' && (op.data === null || op.data === undefined)) throw new Error('عملية put بدون بيانات للمفتاح ' + op.id);
      if (op.op !== 'put' && op.op !== 'delete') throw new Error('نوع عملية غير معروف: ' + op.op);
      const k = op.store + '|' + op.id;
      if (seen.has(k)) throw new Error('المفتاح مكرّر داخل المعاملة: ' + op.store + ' / ' + op.id);
      seen.add(k);
    }
    const base = Number(this.db.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM kv_import_stage WHERE token=?').get(token).m);
    this.db.exec('BEGIN');
    try {
      const ins = this.db.prepare('INSERT INTO kv_import_stage (token,seq,op,store,id,data) VALUES (?,?,?,?,?,?)');
      ops.forEach((op, i) => {
        try { ins.run(token, base + 1 + i, op.op, op.store, String(op.id), op.data ?? null); }
        catch (e) { throw new Error('المفتاح مكرّر داخل المعاملة: ' + op.store + ' / ' + op.id); }
      });
      this.db.exec('COMMIT');
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch (_) {} throw e; }
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM kv_import_stage WHERE token=?').get(token).n);
  }
  cmd_kv_atomic_abort({ token }) {
    this._stageEnsure();
    this.db.prepare('DELETE FROM kv_import_stage WHERE token=?').run(token);
    return null;
  }
  cmd_kv_atomic_commit({ token }) {
    this._stageEnsure();
    const staged = Number(this.db.prepare('SELECT COUNT(*) AS n FROM kv_import_stage WHERE token=?').get(token).n);
    if (!staged) return 0;
    const rev = Number(this.db.prepare("SELECT COUNT(*) AS n FROM kv_import_stage WHERE token=? AND store='revocations'").get(token).n);
    if (rev) throw new Error('قائمة الإلغاء لا تُكتب من الواجهة — تُطبَّق موقّعة فقط. لم يُحفظ شيء.');
    // licence/main transform mirrors Rust tombstone; put passes through in harness
    const lic = this.db.prepare("SELECT op, data FROM kv_import_stage WHERE token=? AND store='license' AND id='main'").get(token);
    // 'naive' (mutation M4): the staged commit also applies op by op with no
    // transaction, so a mid-commit failure leaves partial rows — the guard
    // case E1 must catch that. Without this the staging path bypassed the
    // naive mode entirely and M4 survived.
    const naive = this.atomicMode === 'naive';
    if (!naive) this.db.exec('BEGIN');
    try {
      if (!naive && !this.hooks.onAtomicOp && this.hooks.atomicFailAfterOps === null && !lic) {
        // set-based apply, mirroring the Rust commit SQL
        this.db.prepare(`DELETE FROM kv_store WHERE (store,id) IN
          (SELECT store,id FROM kv_import_stage WHERE token=? AND op='delete' AND store<>'license')`).run(token);
        this.db.prepare(`INSERT INTO kv_store (store,id,data)
          SELECT store,id,COALESCE(data,'') FROM kv_import_stage WHERE token=? AND op='put' AND store<>'license'
          ON CONFLICT(store,id) DO UPDATE SET data=excluded.data`).run(token);
        this.db.prepare('DELETE FROM kv_import_stage WHERE token=?').run(token);
        this.db.exec('COMMIT');
        return staged;
      }
      let n = 0;
      const rows = this.db.prepare('SELECT op, store, id, data FROM kv_import_stage WHERE token=? ORDER BY seq').all(token);
      for (const r of rows) {
        n++;
        if (this.hooks.onAtomicOp) this.hooks.onAtomicOp(n, r);
        if (this.hooks.atomicFailAfterOps !== null && n > this.hooks.atomicFailAfterOps)
          throw new Error('simulated disk failure at op ' + n);
        if (r.store === 'license' && r.id === 'main' && r.op === 'delete') {
          const old = this.db.prepare("SELECT data FROM kv_store WHERE store='license' AND id='main'").get();
          if (old) {
            let rec = {}; try { rec = JSON.parse(old.data); } catch (_) {}
            const tomb = { installId: rec.installId || '', legacyInstallIds: rec.legacyInstallIds || [],
              trialStart: rec.trialStart || 0, lastSeen: Math.max(rec.lastSeen || 0, Date.now()),
              maxSeen: Math.max(rec.maxSeen || 0, rec.lastSeen || 0), installSeen: rec.installSeen || 0,
              code: '', activatedAt: 0, verifiedAt: 0, verifiedExpiresAt: null, verifiedType: '',
              hw: rec.hw || null, revokedCodeHash: rec.revokedCodeHash || '',
              codeReissueCount: 0, codeMachineId: '', extra30UsedAt: rec.extra30UsedAt || 0, extra30Until: rec.extra30UsedAt ? rec.extra30UsedAt + 30*86400000 : 0 };
            this._applyOp({ op: 'put', store: 'license', id: 'main', data: JSON.stringify(tomb) });
          } else this._applyOp({ op: 'delete', store: 'license', id: 'main' });
        } else this._applyOp({ op: r.op, store: r.store, id: r.id, data: r.data });
      }
      this.db.prepare('DELETE FROM kv_import_stage WHERE token=?').run(token);
      if (!naive) this.db.exec('COMMIT');
    } catch (e) { if (!naive) { try { this.db.exec('ROLLBACK'); } catch (_) {} } throw e; }
    return staged;
  }
  cmd_kv_get_all({ store }) {
    if (this._readFault('kv_get_all', { store })) return [];
    return this.db.prepare('SELECT data FROM kv_store WHERE store = ?').all(store).map(r => r.data);
  }
  // B1/R-005: kv_clear removed from Rust; harness mirrors its absence (unknown command).
  cmd_kv_count({ store }) {
    if (this._readFault('kv_count', { store })) return 0;
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM kv_store WHERE store = ?').get(store).n);
  }
  // note55: mirror of kv_doc_page / kv_doc_max / kv_balance_totals in main.rs
  _jx(f){ return `(CASE WHEN json_valid(data) THEN json_extract(data,'$.${f}') END)`; }
  _jn(f){ return `(CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.${f}') AS REAL) END)`; }
  _jt(f){ return `(CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.${f}') AS TEXT) END)`; }
  cmd_kv_doc_page({ req }) {
    const r = req || {};
    if (r.store !== 'invoices' && r.store !== 'returns') throw new Error('استعلام الصفحات للمستندات فقط (فواتير/مرتجعات)');
    const limit = Math.max(1, Math.min(500, Number(r.limit) || 20));
    const offset = Math.max(0, Number(r.offset) || 0);
    const where = ['store = ?', 'doc_valid = 1'];
    const args = [r.store];
    if (r.from) { where.push('doc_date >= ?'); args.push(r.from); }
    if (r.to) { where.push('doc_date <= ?'); args.push(r.to); }
    if (r.delegateId) { where.push('doc_delegate = ?'); args.push(String(r.delegateId)); }
    if (r.exactRef !== null && r.exactRef !== undefined) {
      where.push("TRIM(COALESCE(doc_ref,'')) = ?"); args.push(String(r.exactRef).trim());
    }
    const q = String(r.query || '').trim().toLowerCase();
    const esc = s => s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const ids = (Array.isArray(r.clientIds) ? r.clientIds : []).map(String);
    if (q) {
      const pat = `%${esc(q)}%`;
      const ors = [];
      if (r.store === 'invoices') {
        ors.push("(COALESCE(NULLIF(doc_prefix,''),?) || '-' || COALESCE(CAST(doc_num AS TEXT),'')) LIKE ? ESCAPE '\\'");
        args.push(r.prefix || 'INV', pat);
        ors.push("doc_ref LIKE ? ESCAPE '\\'"); args.push(pat);
        ors.push("doc_client_name LIKE ? ESCAPE '\\'"); args.push(pat);
      } else {
        ors.push("COALESCE(CAST(doc_num AS TEXT),'') LIKE ? ESCAPE '\\'"); args.push(pat);
        ors.push("doc_reason LIKE ? ESCAPE '\\'"); args.push(pat);
        const qn = q.replace(/[\s-]/g, '');
        ors.push("REPLACE(REPLACE(COALESCE(doc_manual_ref,''), ' ', ''), '-', '') LIKE ? ESCAPE '\\'");
        args.push(`%${esc(qn)}%`);
      }
      if (ids.length) {
        ors.push(`doc_client IN (${ids.map(() => '?').join(',')})`);
        args.push(...ids);
      }
      where.push(`(${ors.join(' OR ')})`);
    } else if (ids.length) {
      where.push(`doc_client IN (${ids.map(() => '?').join(',')})`);
      args.push(...ids);
    }
    const fields = r.store === 'invoices'
      ? [['num','CAST(doc_num AS REAL)'],['refNum','doc_ref'],['date','doc_date'],['clientId','doc_client'],
         ['delegateId','doc_delegate'],['route','doc_route'],['prefix','doc_prefix'],
         ['net','CAST(doc_net AS REAL)'],['paid','CAST(doc_paid AS REAL)'],['remain','CAST(doc_remain AS REAL)']]
      : [['num','CAST(doc_num AS REAL)'],['date','doc_date'],['clientId','doc_client'],['delegateId','doc_delegate'],
         ['route','doc_route'],['total','CAST(doc_total AS REAL)'],['cashRefunded','CAST(doc_cash AS REAL)'],
         ['reason','doc_reason'],['manualInvoiceRef','doc_manual_ref']];
    const sel = fields.map(([name, col]) => `${col} AS ${name}`).join(', ');
    const indexedBy = r.exactRef !== null && r.exactRef !== undefined ? ' INDEXED BY idx_doc_inv_ref3'
      : q ? (r.store === 'invoices' ? ' INDEXED BY idx_doc_inv_search3' : ' INDEXED BY idx_doc_ret_search3')
      : ids.length === 1 && r.store === 'invoices' ? ' INDEXED BY idx_doc_inv_client3'
      : ids.length === 1 ? ' INDEXED BY idx_doc_ret_client3'
      : r.delegateId && r.store === 'returns' ? ' INDEXED BY idx_doc_ret_delegate3'
      : (r.from || r.to) ? (r.store === 'invoices' ? ' INDEXED BY idx_doc_inv_date3' : ' INDEXED BY idx_doc_ret_date4')
      : r.store === 'invoices' ? ' INDEXED BY idx_doc_inv_num3' : ' INDEXED BY idx_doc_ret_date4';
    const sumCol = r.store === 'returns'
      ? 'COALESCE(SUM(COALESCE(doc_total,0)),0)' : '0';
    let total = -1, sumTotal = 0; // rikaz216 skipCount: capped search, no full count
    if (!r.skipCount) {
      const agg = this.db.prepare(
        `SELECT COUNT(*) AS n, ${sumCol} AS s FROM kv_store${indexedBy} WHERE ${where.join(' AND ')}`).get(...args);
      total = Number(agg.n); sumTotal = Number(agg.s) || 0;
    }
    const order = r.store === 'invoices'
      ? 'doc_num DESC, id DESC'
      : 'doc_date DESC, doc_created DESC, doc_num DESC, id DESC';
    const sql = `SELECT id, ${sel} FROM kv_store${indexedBy} WHERE ${where.join(' AND ')}
                 ORDER BY ${order} LIMIT ? OFFSET ?`;
    const rows = this.db.prepare(sql).all(...args, limit, offset);
    return { rows, total, sumTotal };
  }
  cmd_kv_doc_max({ store, field }) {
    if (field !== 'num' && field !== 'docNum') throw new Error('حقل رقم مستند غير مسموح');
    const r = this.db.prepare(
      `SELECT COALESCE(MAX(${field === 'num' ? 'doc_num' : 'doc_docnum'}),0) AS m FROM kv_store WHERE store = ? AND doc_valid = 1`).get(store);
    return Number(r.m);
  }
  cmd_wipe_confirm_token() {
    // Band E RK28 mirror: one-time token, consumed by wipe_app_files
    this._wipeToken = 'tok-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    return this._wipeToken;
  }
  cmd_wipe_app_files({ token } = {}) {
    if (!token || token !== this._wipeToken)
      return { deleted: [], errors: ['رمز تأكيد المسح غير صالح — لم يُمسح شيء'] };
    this._wipeToken = null;
    // note57 mirror of wipe_app_files_in (main.rs)
    const dir = path.dirname(this.dbPath);
    const deleted = [], errors = [];
    const isTarget = n => ['crash.log','startup-error.log','integrity-warning.log'].includes(n)
      || /^rikaz_db_before_v[0-9_]+\.db(-wal|-shm)?$/.test(n)
      || n.startsWith('rosetta.db.before-repair-');
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { errors.push(dir); }
    for (const n of names) {
      if (!isTarget(n)) continue;
      try {
        if (!fs.lstatSync(path.join(dir, n)).isFile()) { errors.push(n); continue; }
        fs.unlinkSync(path.join(dir, n)); deleted.push(n);
      } catch (e) { errors.push(n); }
    }
    const upd = path.join(dir, 'updates', 'update-install.log');
    if (fs.existsSync(upd)) {
      try { fs.unlinkSync(upd); deleted.push('updates/update-install.log'); }
      catch (e) { errors.push('updates/update-install.log'); }
    }
    return { deleted, errors };
  }
  cmd_kv_balance_totals() {
    // note57 mirror: non-numeric amount types refuse -> frontend fallback
    const bad = this.db.prepare(`WITH v AS MATERIALIZED (SELECT store,data FROM kv_store WHERE json_valid(data)) SELECT COUNT(*) AS n FROM v WHERE (
        (store='invoices' AND ((CASE WHEN json_valid(data) THEN json_type(data,'$.net') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.net') END) IS NOT NULL
                            OR (CASE WHEN json_valid(data) THEN json_type(data,'$.paid') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.paid') END) IS NOT NULL))
     OR (store='returns' AND ((CASE WHEN json_valid(data) THEN json_type(data,'$.total') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.total') END) IS NOT NULL
                            OR (CASE WHEN json_valid(data) THEN json_type(data,'$.cashRefunded') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.cashRefunded') END) IS NOT NULL))
     OR (store IN ('adjustments','collections','openings')
         AND (CASE WHEN json_valid(data) THEN json_type(data,'$.amount') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.amount') END) IS NOT NULL))`).get().n;
    if (Number(bad) > 0) throw new Error('مبالغ غير رقمية في ' + bad + ' سجل — الحساب الأصلي في الواجهة');
    const money = f => `ROUND(COALESCE(${this._jn(f)},0),2)`;
    const t = money('total'), c = money('cashRefunded');
    const retNet = `(CASE WHEN ${t} >= 0 THEN ${t} - MIN(MAX(${c},0),${t}) ELSE ${t} - MAX(MIN(${c},0),${t}) END)`;
    const k = this._jt('kind'), rk = this._jt('reversalOrigKind'), v = money('amount');
    const lk = this._jt('legacyKindUnknown');
    const adjNet = `(CASE WHEN ${lk} = '1' THEN 0 WHEN ${k} = 'reversal' THEN (CASE WHEN ${rk} = 'increase' THEN -${v} WHEN ${rk} IN ('deduct','discount') THEN ${v} ELSE 0 END) WHEN ${k} = 'increase' THEN -${v} WHEN ${k} IN ('deduct','discount') THEN ${v} ELSE 0 END)`; // RK06 mirror adjNet
    const cid = this._jt('clientId');
    const sql = `SELECT client_id AS clientId, SUM(sales) AS sales, SUM(paid) AS paid,
        SUM(returns) AS returns, SUM(cash) AS cashRefunded, SUM(adjustments) AS adjustments,
        SUM(opening) AS opening FROM (
        SELECT ${cid} AS client_id, SUM(${money('net')}) AS sales, SUM(${money('paid')}) AS paid, 0 AS returns, 0 AS cash, 0 AS adjustments, 0 AS opening
          FROM kv_store WHERE store='invoices' AND json_valid(data) GROUP BY ${cid}
        UNION ALL
        SELECT ${cid}, 0, 0, SUM(ROUND(${retNet},2)), SUM(${money('cashRefunded')}), 0, 0
          FROM kv_store WHERE store='returns' AND json_valid(data) GROUP BY ${cid}
        UNION ALL
        SELECT ${cid}, 0, 0, 0, 0, SUM(ROUND(${adjNet},2)), 0
          FROM kv_store WHERE store='adjustments' AND json_valid(data) AND ${cid} IS NOT NULL AND ${cid} <> '' GROUP BY ${cid}
        UNION ALL
        SELECT ${cid}, 0, SUM(${money('amount')}), 0, 0, 0, 0
          FROM kv_store WHERE store='collections' AND json_valid(data) GROUP BY ${cid}
        UNION ALL
        SELECT ${cid}, 0, 0, 0, 0, 0, SUM(${money('amount')})
          FROM kv_store WHERE store='openings' AND json_valid(data) AND ${this._jt('openingType')} = 'client' GROUP BY ${cid}
      ) GROUP BY client_id`;
    return this.db.prepare(sql).all().map(r => ({
      clientId: r.clientId ?? '', sales: Number(r.sales) || 0, paid: Number(r.paid) || 0,
      returns: Number(r.returns) || 0, cashRefunded: Number(r.cashRefunded) || 0,
      adjustments: Number(r.adjustments) || 0, opening: Number(r.opening) || 0,
    }));
  }
  cmd_kv_list_stores() {
    if (this._readFault('kv_list_stores', {})) return [];
    return this.db.prepare('SELECT DISTINCT store FROM kv_store').all().map(r => r.store);
  }
  cmd_kv_atomic({ ops }) {
    // B1: mirror Rust check_ops — allowlist, caps, duplicate keys (tests must fail like the device)
    const ALLOWED=['clients','products','delegates','invoices','returns','adjustments','financiers','finTransactions','finSettlements','suppliers','purchases','purchaseReturns','expenses','expenseItems','collections','supplierPayments','commissionPayments','openings','custodyMoves','reminders','settings','license','drafts','counters','priceHistory','revocations','quarantineReview','trashInvoices']; // mirror main.rs ALLOWED_STORES exactly (Band E trash)
    if (ops.length > 250000) throw new Error('عدد العمليات أكبر من الحد المسموح (250000)');
    { const seen=new Set();
      for (const op of ops) {
        if (!ALLOWED.includes(op.store)) throw new Error('اسم مخزن غير مسموح: '+op.store);
        if (!String(op.id||'').trim() || String(op.id).length>128) throw new Error('المعرّف غير صالح');
        if (op.op==='put' && String(op.data||'').length>32*1024*1024) throw new Error('السجل أكبر من الحد المسموح');
        const k=op.store+'|'+op.id; if (seen.has(k)) throw new Error('المفتاح مكرّر داخل المعاملة: '+op.store+' / '+op.id); seen.add(k);
      } }
    // E19: every op is validated before anything is touched
    if (this.opValidation === 'strict') for (const op of ops) {
      if (op.op === 'put') {
        if (op.data === null || op.data === undefined) throw new Error('عملية put بدون بيانات للمفتاح ' + op.id);
      } else if (op.op !== 'delete') {
        throw new Error('نوع عملية غير معروف: ' + op.op);
      }
    }
    if (this.atomicMode === 'naive') {
      // no transaction, no rollback: what a non-atomic writer would do
      let n = 0;
      for (const op of ops) {
        n++;
        if (this.hooks.onAtomicOp) this.hooks.onAtomicOp(n, op);
        if (this.hooks.atomicFailAfterOps !== null && n > this.hooks.atomicFailAfterOps) {
          throw new Error('simulated disk failure at op ' + n);
        }
        this._applyOp(op);
      }
      return null;
    }
    this.db.exec('BEGIN');
    let n = 0;
    try {
      for (const op of ops) {
        n++;
        if (this.hooks.onAtomicOp) this.hooks.onAtomicOp(n, op);
        if (this.hooks.atomicFailAfterOps !== null && n > this.hooks.atomicFailAfterOps) {
          throw new Error('simulated disk failure at op ' + n);
        }
        this._applyOp(op);
      }
      this.db.exec('COMMIT');
      return null;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch (_) {}
      throw e;
    }
  }
  _applyOp(op) {
    if (op.op === 'put') {
      this.db.prepare(`INSERT INTO kv_store (store, id, data) VALUES (?, ?, ?)
           ON CONFLICT(store, id) DO UPDATE SET data = excluded.data`)
        .run(op.store, op.id, op.data == null ? '' : op.data);
    } else {
      this.db.prepare('DELETE FROM kv_store WHERE store = ? AND id = ?').run(op.store, op.id);
    }
  }

  // ── file dialogs (rfd in Rust) ────────────────────────────────────────
  cmd_save_file_dialog({ filename, content }) {
    if (this.dialog.mode === 'cancel') return null;
    fs.mkdirSync(this.dialog.dir, { recursive: true });
    const p = path.join(this.dialog.dir, filename);
    const tmp = p + '.tmp';
    const buf = Buffer.from(content, 'utf8');
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, p);
    const read = fs.readFileSync(p);
    return { path: p, bytes: read.length, sha256: crypto.createHash('sha256').update(read).digest('hex') };
  }
  cmd_backup_pick_folder() {
    const picked = this.dialog.mode === 'cancel' ? null : this.dialog.dir;
    if (picked) this.pickedBackupDir = picked;
    return picked;
  }
  checkBackupDir(dir) {
    if (this.dirValidation !== 'strict') return;
    if (!String(dir || '').trim()) throw new Error('لم يتم تحديد مجلد');
    const norm = p => path.resolve(p).replace(/\\/g, '/').toLowerCase();
    const allowed = [this.defaultBackupDir, this.pickedBackupDir].filter(Boolean).map(norm);
    if (!allowed.includes(norm(dir))) {
      throw new Error('مجلد النسخ غير مسموح: ' + dir + '\nالمجلد المعتمد: ' + this.defaultBackupDir);
    }
  }
  cmd_backup_default_dir() {
    return this.defaultBackupDir;
  }
  cmd_backup_write({ dir, filename, content }) {
    const nameOk = n => isAutoBackupName(n, this.nameDateCheck) || isPreImportName(n) || isEmailBackupName(n); // rikaz216
    const wf = this.hooks.writeFault;
    if (wf && wf.cmd === 'backup_write' && wf.times > 0) {
      wf.times--;
      throw new Error(wf.message || 'simulated disk failure (backup_write)');
    }
    if (!nameOk(filename)) throw new Error('اسم ملف غير مسموح');
    if (!String(dir || '').trim()) throw new Error('لم يتم تحديد مجلد');
    this.checkBackupDir(dir);
    fs.mkdirSync(dir, { recursive: true });
    const finalPath = path.join(dir, filename);
    // E38: create_new — an existing file is never overwritten
    if (this.dirValidation === 'strict' && fs.existsSync(finalPath)) {
      throw new Error('يوجد ملف بنفس الاسم — لم يُكتب فوقه: ' + filename);
    }
    const tmpPath = path.join(dir, filename + '.tmp');
    const bytes = Buffer.from(content, 'utf8');
    fs.writeFileSync(tmpPath, bytes);
    const written = fs.statSync(tmpPath).size;
    if (written !== bytes.length) {
      fs.rmSync(tmpPath, { force: true });
      throw new Error('لم يُكتب الملف كاملاً');
    }
    fs.renameSync(tmpPath, finalPath);
    const read = fs.readFileSync(finalPath);
    if (read.length !== written) throw new Error('حجم الملف بعد الحفظ لا يطابق ما كُتب');
    return { path: finalPath, bytes: read.length, sha256: crypto.createHash('sha256').update(read).digest('hex') };
  }
  // S7: mirror of backup_read in main.rs
  cmd_backup_read({ dir, filename }) {
    if (!isAutoBackupName(filename, this.nameDateCheck) && !isPreImportName(filename) && !isEmailBackupName(filename)) throw new Error('اسم ملف غير مسموح'); // rikaz216
    this.checkBackupDir(dir);
    const p = path.join(dir, filename);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error('الملف غير موجود: ' + filename);
    const buf = fs.readFileSync(p);
    return { content: buf.toString('utf8'), bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  }
  cmd_backup_list({ dir }) {
    this.checkBackupDir(dir);
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { throw new Error('تعذر قراءة المجلد: ' + e.message); }
    return names.filter(n => {
      // R-060: the shipped predicate is is_listable_backup (auto + pre-import). A mock that keeps the old
      // one lies about the next change as well as this one.
      try { return fs.statSync(path.join(dir, n)).isFile() && (isAutoBackupName(n, this.nameDateCheck) || isPreImportName(n) || isEmailBackupName(n)); } catch (_) { return false; } // rikaz216
    }).sort();
  }
  cmd_backup_delete({ dir, filename }) {
    if (!isAutoBackupName(filename, this.nameDateCheck) && !isPreImportName(filename) && !isEmailBackupName(filename)) throw new Error('اسم ملف غير مسموح'); // rikaz216 mirror Rust delete gate
    this.checkBackupDir(dir);
    const p = path.join(dir, filename);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return null;
    fs.rmSync(p);
    return null;
  }


  // note56: chunked stream write/read mirror
  _streamBegin(finalPath, noOverwrite) {
    if (noOverwrite && this.dirValidation === 'strict' && fs.existsSync(finalPath))
      throw new Error('يوجد ملف بنفس الاسم — لم يُكتب فوقه: ' + path.basename(finalPath));
    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
    const tmp = finalPath + '.rikaz-' + Date.now() + '-' + (++this._streamSeq) + '.tmp';
    fs.writeFileSync(tmp, '');
    const token = 'stream-' + this._streamSeq + '-' + Date.now();
    this.streamSessions.set(token, { tmp, finalPath, bytes: 0, hash: crypto.createHash('sha256'), noOverwrite });
    return { token, path: finalPath };
  }
  cmd_backup_write_begin({ dir, filename }) {
    const wf = this.hooks.writeFault;
    if (wf && (wf.cmd === 'backup_write' || wf.cmd === 'backup_write_begin') && wf.times > 0) {
      wf.times--; throw new Error(wf.message || 'simulated disk failure (backup_write)');
    }
    if (!isAutoBackupName(filename, this.nameDateCheck) && !isPreImportName(filename) && !isEmailBackupName(filename)) throw new Error('اسم ملف غير مسموح'); // rikaz216
    if (!String(dir || '').trim()) throw new Error('لم يتم تحديد مجلد');
    this.checkBackupDir(dir);
    return this._streamBegin(path.join(dir, filename), true);
  }
  cmd_save_dialog_write_begin({ filename }) {
    if (this.dialog.mode === 'cancel') return null;
    return this._streamBegin(path.join(this.dialog.dir, filename), false);
  }
  cmd_stream_write_chunk({ token, offset, content }) {
    const sess = this.streamSessions.get(token);
    if (!sess) throw new Error('جلسة كتابة غير معروفة — أعد المحاولة');
    if (offset !== sess.bytes) throw new Error('جزء كتابة بترتيب خاطئ — لم يُكتب');
    const buf = Buffer.from(String(content), 'utf8');
    if (buf.length > 8 * 1024 * 1024) throw new Error('جزء الكتابة أكبر من الحد المسموح');
    fs.appendFileSync(sess.tmp, buf);
    sess.hash.update(buf); sess.bytes += buf.length;
    return sess.bytes;
  }
  cmd_stream_write_finish({ token, expectedBytes, expectedSha256 }) {
    const sess = this.streamSessions.get(token);
    if (!sess) throw new Error('جلسة كتابة غير معروفة — أعد المحاولة');
    this.streamSessions.delete(token);
    const sha = sess.hash.digest('hex');
    if (sess.bytes !== expectedBytes || (expectedSha256 && sha !== String(expectedSha256).toLowerCase())) {
      fs.rmSync(sess.tmp, { force: true });
      throw new Error('بصمة الملف المكتوب لا تطابق محتواه — لم يُحفظ');
    }
    if (sess.noOverwrite && this.dirValidation === 'strict' && fs.existsSync(sess.finalPath)) {
      fs.rmSync(sess.tmp, { force: true });
      throw new Error('يوجد ملف بنفس الاسم — لم يُكتب فوقه: ' + path.basename(sess.finalPath));
    }
    const fd = fs.openSync(sess.tmp, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(sess.tmp, sess.finalPath);
    const read = fs.readFileSync(sess.finalPath);
    return { path: sess.finalPath, bytes: read.length, sha256: crypto.createHash('sha256').update(read).digest('hex') };
  }
  cmd_stream_write_abort({ token }) {
    const sess = this.streamSessions.get(token);
    if (sess) { this.streamSessions.delete(token); fs.rmSync(sess.tmp, { force: true }); }
    return null;
  }
  _backupFile(dir, filename) {
    if (!isAutoBackupName(filename, this.nameDateCheck) && !isPreImportName(filename) && !isEmailBackupName(filename)) throw new Error('اسم ملف غير مسموح'); // rikaz216
    this.checkBackupDir(dir);
    const p = path.join(dir, filename);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error('الملف غير موجود: ' + filename);
    return p;
  }
  cmd_backup_stat({ dir, filename }) {
    const p = this._backupFile(dir, filename);
    const buf = fs.readFileSync(p);
    return { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  }
  cmd_backup_read_chunk({ dir, filename, offset, length }) {
    const p = this._backupFile(dir, filename);
    const buf = fs.readFileSync(p);
    const want = Math.max(1, Math.min(4 * 1024 * 1024, Number(length) || 4 * 1024 * 1024));
    let end = Math.min(buf.length, offset + want);
    if (end < buf.length) { while (end > offset && (buf[end] & 0xC0) === 0x80) end--; }
    const slice = buf.subarray(offset, end);
    return { content: slice.toString('utf8'), bytes: slice.length, total: buf.length, eof: end >= buf.length };
  }

  // ── licence anchor (mirror of lic_anchor_read/write in main.rs) ──────────
  // LicAnchor {trialStart, maxSeen, code, installId}; merge is monotonic:
  // trialStart keeps the EARLIER sane stamp, maxSeen the LATER, and a blank
  // code/installId never erases the anchored one. Read drops absurd stamps
  // (<=0 or beyond year 2100), over-long code/installId, and files >64KiB.
  _licAnchorSane(v) {
    const n = (typeof v === 'number' && Number.isInteger(v)) ? v : null;
    return (n !== null && n > 0 && n < 4102444800000) ? n : null;
  }
  _licAnchorMerge(base, next) {
    const bt = this._licAnchorSane(base && base.trialStart), nt = this._licAnchorSane(next && next.trialStart);
    const bm = this._licAnchorSane(base && base.maxSeen), nm = this._licAnchorSane(next && next.maxSeen);
    return {
      trialStart: (bt !== null && nt !== null) ? Math.min(bt, nt) : (bt !== null ? bt : nt),
      maxSeen: (bm !== null && nm !== null) ? Math.max(bm, nm) : (bm !== null ? bm : nm),
      code: String((next && next.code) || '').trim() ? String(next.code) : String((base && base.code) || ''),
      installId: String((next && next.installId) || '').trim() ? String(next.installId) : String((base && base.installId) || ''),
      extra30UsedAt: (()=>{const a=this._licAnchorSane(base&&base.extra30UsedAt),b=this._licAnchorSane(next&&next.extra30UsedAt);return a!==null&&b!==null?Math.min(a,b):(a!==null?a:b);})(),
      extra30Until: (()=>{const a=this._licAnchorSane(base&&base.extra30UsedAt),b=this._licAnchorSane(next&&next.extra30UsedAt);const u=a!==null&&b!==null?Math.min(a,b):(a!==null?a:b);return u===null?null:u+30*86400000;})(),
    };
  }
  _licAnchorReadOne(file) {
    try {
      const md = fs.statSync(file);
      if (!md.isFile() || md.size > 65536) return null;
      const a = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!a || typeof a !== 'object') return null;
      return {
        trialStart: this._licAnchorSane(a.trialStart),
        maxSeen: this._licAnchorSane(a.maxSeen),
        code: (typeof a.code === 'string' && Buffer.byteLength(a.code) <= 8192) ? a.code : '',
        installId: (typeof a.installId === 'string' && Buffer.byteLength(a.installId) <= 128) ? a.installId : '',
        extra30UsedAt: this._licAnchorSane(a.extra30UsedAt),
        extra30Until: this._licAnchorSane(a.extra30UsedAt) === null ? null : this._licAnchorSane(a.extra30UsedAt) + 30*86400000,
      };
    } catch (_) { return null; }
  }
  _licAnchorReadMerged() {
    let merged = null;
    for (const file of this.licAnchorPaths) {
      const a = this._licAnchorReadOne(file);
      if (a) merged = merged ? this._licAnchorMerge(merged, a) : a;
    }
    if (!merged) return null;
    return (merged.trialStart !== null || merged.maxSeen !== null ||
      merged.code.trim() || merged.installId.trim() || merged.extra30UsedAt !== null) ? merged : null;
  }
  cmd_lic_anchor_read() { return this._licAnchorReadMerged(); }
  cmd_lic_anchor_write({ trialStart = null, maxSeen = null, code = '', installId = '', extra30UsedAt = null, extra30Until = null } = {}) {
    code = String(code == null ? '' : code); installId = String(installId == null ? '' : installId);
    if (Buffer.byteLength(code) > 8192 || Buffer.byteLength(installId) > 128) {
      throw new Error('بيانات مرساة الترخيص أكبر من المسموح');
    }
    // 1.3.26 mirror: JS-supplied extra30 is never trusted; the anchored
    // marker comes only from the stored licence record Rust granted.
    void extra30UsedAt; void extra30Until;
    let dbExtraUsed = null;
    try { const row = this.db.prepare("SELECT data FROM kv_store WHERE store='license' AND id='main'").get();
      if (row) dbExtraUsed = this._licAnchorSane(JSON.parse(row.data).extra30UsedAt); } catch (_) {}
    const incoming = { trialStart: this._licAnchorSane(trialStart), maxSeen: this._licAnchorSane(maxSeen), code, installId, extra30UsedAt: dbExtraUsed, extra30Until: dbExtraUsed === null ? null : dbExtraUsed + 30*86400000 };
    const existing = this._licAnchorReadMerged();
    const merged = existing ? this._licAnchorMerge(existing, incoming) : incoming;
    const text = JSON.stringify(merged);
    let lastErr = 'لا يوجد مسار متاح لمرساة الترخيص'; let landed = false;
    for (const file of this.licAnchorPaths) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        try { if (fs.lstatSync(file).isSymbolicLink()) { lastErr = 'مسار مرساة الترخيص رمزي — مرفوض'; continue; } } catch (_) {}
        const tmp = path.join(path.dirname(file), '.license-anchor.' + process.pid + '-' + Date.now() + '.tmp');
        const fd = fs.openSync(tmp, 'wx');
        try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, file);
        if (this._licAnchorReadOne(file)) landed = true;   // every path, like Rust
        lastErr = 'قراءة عكسية لمرساة الترخيص غير مطابقة';
      } catch (e) { lastErr = 'تعذّر حفظ مرساة الترخيص: ' + (e && e.message || e); }
    }
    if (landed) return true;
    throw new Error(lastErr);
  }
  // test helpers (not app surface): a fresh-machine case clears the anchor the
  // way only deleting %PROGRAMDATA%\RikazPro would; the app itself never can.
  licAnchor() { return this._licAnchorReadMerged(); }
  clearLicAnchor() { for (const f of this.licAnchorPaths) fs.rmSync(f, { force: true }); }

  // ── ⬆️ update commands (mirror of main.rs update_*) ───────────────────
  // Same rules as the Rust: the file lives in <baseDir>/updates, only a
  // rikaz-update-*.pkg name is accepted, a path outside that folder is refused,
  // and apply is recorded instead of launching an installer.
  updatesDir() {
    const d = path.resolve(this.baseDir, 'updates');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  updatePathChecked(p) {
    const dir = this.updatesDir();
    const abs = path.resolve(String(p || ''));
    if (!abs.startsWith(dir + path.sep)) throw new Error('مسار ملف التحديث خارج مجلد التحديثات — مرفوض');
    return abs;
  }
  cmd_update_temp_file({ filename }) {
    const name = path.basename(String(filename || ''));
    // مطابق لـ main.rs بعد تدقيق 1.1.45: البادئة + امتداد مثبّت معروف
    const low = name.toLowerCase();
    const extOk = low.endsWith('.pkg') || low.endsWith('.exe') || low.endsWith('.msi');
    if (!name.startsWith('rikaz-update-') || !extOk) throw new Error('اسم ملف تحديث غير مسموح');
    const p = path.join(this.updatesDir(), name);
    if (fs.existsSync(p)) fs.rmSync(p);
    return p;
  }
  cmd_update_write_chunk({ path: p, seq, data }) {
    const abs = this.updatePathChecked(p);
    const bytes = Buffer.from(String(data || ''), 'base64');
    if (Number(seq) === 0) fs.writeFileSync(abs, bytes);
    else fs.appendFileSync(abs, bytes);
    return fs.statSync(abs).size;
  }
  cmd_update_abort({ path: p }) {
    const abs = this.updatePathChecked(p);
    if (fs.existsSync(abs)) fs.rmSync(abs);
    return null;
  }
  cmd_update_verify_sha256({ path: p }) {
    const abs = this.updatePathChecked(p);
    return crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
  }
  cmd_update_cleanup() {
    let removed = 0;
    for (const n of fs.readdirSync(this.updatesDir())) {
      if (n.startsWith('rikaz-update-') && n.endsWith('.pkg')) { fs.rmSync(path.join(this.updatesDir(), n)); removed++; }
    }
    return removed;
  }
  cmd_update_apply({ path: p }) {
    const abs = this.updatePathChecked(p);
    if (!fs.existsSync(abs)) throw new Error('ملف التحديث غير موجود — لم يُثبَّت شيء');
    this.applied = { path: abs, bytes: fs.statSync(abs).size, at: Date.now() };
    return null;
  }

  // ── test helpers (not part of the app surface) ────────────────────────
  snapshot() {
    return this.db.prepare('SELECT store, id, data FROM kv_store ORDER BY store, id').all()
      .map(r => ({ store: r.store, id: r.id, data: r.data }));
  }
  stores() {
    return this.db.prepare('SELECT DISTINCT store FROM kv_store ORDER BY store').all().map(r => r.store);
  }
  rows(store) {
    return this.db.prepare('SELECT data FROM kv_store WHERE store = ? ORDER BY id').all(store).map(r => JSON.parse(r.data));
  }
  count(store) {
    return this.cmd_kv_count({ store });
  }
  // E92: mirror of maintenance_on_exit + startup_integrity_guard in main.rs
  cmd_maintenance() {
    this.db.exec('PRAGMA optimize');
    const free = Number(Object.values(this.db.prepare('PRAGMA freelist_count').get())[0]);
    const pages = Number(Object.values(this.db.prepare('PRAGMA page_count').get())[0]);
    const vacuumed = this.maintenanceMode === 'full' && pages > 0 && free > 200 && (free / pages) > 0.20;
    if (vacuumed) this.db.exec('VACUUM');
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const after = Number(Object.values(this.db.prepare('PRAGMA freelist_count').get())[0]);
    return { vacuumed, freeBefore: free, pages, freeAfter: after };
  }
  cmd_integrity_check() {
    return String(Object.values(this.db.prepare('PRAGMA quick_check(1)').get())[0]);
  }

  integrity() {
    return this.db.prepare('PRAGMA integrity_check').all().map(r => Object.values(r)[0]);
  }
  close() {
    try { this.db.close(); } catch (_) {}
  }
}

// Insert rows the same way kv_put does, used to build the machine's pre-import state.
export function seedStore(backend, store, records) {
  for (const rec of records) {
    backend.cmd_kv_put({ store, id: String(rec.id), data: JSON.stringify(rec) });
  }
}
