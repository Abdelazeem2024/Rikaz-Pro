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
  const nb = Buffer.from(String(name), 'utf8');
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
  const nb = Buffer.from(String(name), 'utf8');
  const p = Buffer.from('rikaz_before_import_', 'utf8');
  const s = Buffer.from('.json', 'utf8');
  if (nb.length !== p.length + 20 + s.length) return false;
  if (!nb.subarray(0, p.length).equals(p)) return false;
  if (!nb.subarray(nb.length - s.length).equals(s)) return false;
  const stamp = nb.subarray(p.length, p.length + 20);
  for (let i = 0; i < 20; i++) {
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
  cmd_kv_get_all({ store }) {
    if (this._readFault('kv_get_all', { store })) return [];
    return this.db.prepare('SELECT data FROM kv_store WHERE store = ?').all(store).map(r => r.data);
  }
  // B1/R-005: kv_clear removed from Rust; harness mirrors its absence (unknown command).
  cmd_kv_count({ store }) {
    if (this._readFault('kv_count', { store })) return 0;
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM kv_store WHERE store = ?').get(store).n);
  }
  cmd_kv_list_stores() {
    if (this._readFault('kv_list_stores', {})) return [];
    return this.db.prepare('SELECT DISTINCT store FROM kv_store').all().map(r => r.store);
  }
  cmd_kv_atomic({ ops }) {
    // B1: mirror Rust check_ops — allowlist, caps, duplicate keys (tests must fail like the device)
    const ALLOWED=['clients','products','delegates','invoices','returns','adjustments','financiers','finTransactions','finSettlements','suppliers','purchases','purchaseReturns','expenses','expenseItems','collections','supplierPayments','commissionPayments','openings','custodyMoves','settings','license','drafts','counters','priceHistory','revocations']; // EXT-182: mirror main.rs ALLOWED_STORES exactly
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
    const nameOk = n => isAutoBackupName(n, this.nameDateCheck) || isPreImportName(n);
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
    if (!isAutoBackupName(filename, this.nameDateCheck) && !isPreImportName(filename)) throw new Error('اسم ملف غير مسموح');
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
      try { return fs.statSync(path.join(dir, n)).isFile() && (isAutoBackupName(n, this.nameDateCheck) || isPreImportName(n)); } catch (_) { return false; }
    }).sort();
  }
  cmd_backup_delete({ dir, filename }) {
    if (!isAutoBackupName(filename, this.nameDateCheck)) throw new Error('اسم ملف غير مسموح');
    this.checkBackupDir(dir);
    const p = path.join(dir, filename);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return null;
    fs.rmSync(p);
    return null;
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
      merged.code.trim() || merged.installId.trim()) ? merged : null;
  }
  cmd_lic_anchor_read() { return this._licAnchorReadMerged(); }
  cmd_lic_anchor_write({ trialStart = null, maxSeen = null, code = '', installId = '' } = {}) {
    code = String(code == null ? '' : code); installId = String(installId == null ? '' : installId);
    if (Buffer.byteLength(code) > 8192 || Buffer.byteLength(installId) > 128) {
      throw new Error('بيانات مرساة الترخيص أكبر من المسموح');
    }
    const incoming = { trialStart: this._licAnchorSane(trialStart), maxSeen: this._licAnchorSane(maxSeen), code, installId };
    const existing = this._licAnchorReadMerged();
    const merged = existing ? this._licAnchorMerge(existing, incoming) : incoming;
    const text = JSON.stringify(merged);
    let lastErr = 'لا يوجد مسار متاح لمرساة الترخيص';
    for (const file of this.licAnchorPaths) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        try { if (fs.lstatSync(file).isSymbolicLink()) { lastErr = 'مسار مرساة الترخيص رمزي — مرفوض'; continue; } } catch (_) {}
        const tmp = path.join(path.dirname(file), '.license-anchor.' + process.pid + '-' + Date.now() + '.tmp');
        const fd = fs.openSync(tmp, 'wx');
        try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, file);
        if (this._licAnchorReadOne(file)) return true;   // read-back, like Rust
        lastErr = 'قراءة عكسية لمرساة الترخيص غير مطابقة';
      } catch (e) { lastErr = 'تعذّر حفظ مرساة الترخيص: ' + (e && e.message || e); }
    }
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
