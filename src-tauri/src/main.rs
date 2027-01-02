// ═══════════════════════════════════════════════════════════
//  Rosetta ERP — Tauri Backend (Rust)
//  مخزن بيانات عام (key-value) فوق SQLite حقيقي على القرص
//  كل "store" (invoices, returns, clients, products, delegates,
//  settings) مُمثَّل كصف في جدول واحد، بنفس مبدأ IndexedDB
//  لكن بثبات ملف حقيقي بدل تخزين المتصفح
// ═══════════════════════════════════════════════════════════
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use serde::Deserialize;
use std::sync::Mutex;
use tauri::{Manager, State};

struct DbState(std::sync::Arc<Mutex<Connection>>); // rikaz216 Arc: heavy commands run on spawn_blocking, never the UI thread

// B8/N-27 window-first: heavy startup runs on a worker thread; the loading
// window paints immediately and a second click can show it. Timings are
// reported to diagnostics via startup_status.
struct StartupState(Mutex<StartupInfo>);
#[derive(Clone, Debug, serde::Serialize)]
struct StartupInfo { ready: bool, frontend_ready: bool, error: String, timings: Vec<(String, u128)> }
fn startup_timing(handle: &tauri::AppHandle, key: &str, ms: u128) {
    if let Some(st) = handle.try_state::<StartupState>() {
        if let Ok(mut g) = st.0.lock() {
            g.timings.retain(|(k, _)| k != key);
            g.timings.push((key.to_string(), ms));
        }
    }
}
#[tauri::command]
fn startup_status(state: State<StartupState>) -> StartupInfo {
    state.0.lock().map(|g| g.clone()).unwrap_or(StartupInfo{ready:false,frontend_ready:false,error:String::new(),timings:vec![]})
}
// 1.3.5 white-screen fix: the main window is shown only after the frontend
// signals its splash is parsed/painted (frontend_ready), so the owner never
// sees an unpainted white main window. The worker thread waits for this flag
// after heavy_startup, with a bounded watchdog so a dead frontend can never
// leave the program stuck on the loading window.
#[tauri::command]
fn frontend_ready(app: tauri::AppHandle, state: State<StartupState>) {
    if let Ok(mut g) = state.0.lock() { g.frontend_ready = true; }
    // 1.3.35 startup: the tiny loading window paints instantly; the main
    // window (1.5MB page) stays hidden until its splash is parsed, so the
    // owner never watches a black main window parse. Watchdog in setup
    // shows main anyway if this signal never arrives.
    if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
    if let Some(w) = app.get_webview_window("loading") { let _ = w.close(); }
}

// E38: مجلد النسخ يُحدَّد في Rust فقط — الافتراضي المحسوب هنا أو اللي اختاره المستخدم من نافذة النظام
struct BackupDir(Mutex<Option<std::path::PathBuf>>);

// مجلد التحديثات يُشتق مرة واحدة في setup من نفس مجلد بيانات التطبيق،
// فلا يوجد نداء ثانٍ لمجلد البيانات ولا مصدر ثانٍ للمسار.
struct UpdatesDir(std::path::PathBuf);
// note57: app data dir, derived once in heavy_startup (wipe_app_files).
struct AppDir(std::path::PathBuf);

// الملف الذي تحقّقت منه الواجهة في هذه الجلسة: (المسار القانوني، البصمة). التثبيت لا يُشغّل
// إلا ملفًا مطابقًا لهذا السجل.
struct UpdateVerified(std::sync::Mutex<Option<(String, String)>>);

// E32: إنشاء المخطط ووسم الإصدار انتقلا إلى init_db(db_path) في قسم الترقية أدناه
// E18: قراءة فاشلة ليست «مفيش بيانات». كل أمر قراءة يرجّع Result، والفشل يوصل للواجهة كخطأ
// بدل قائمة فاضية أو None، حتى لا تُكتب قيم افتراضية فوق بيانات موجودة.
// E28/E29: بصمة الملف بعد كتابته — الواجهة تتحقق منها قبل ما تعتبر الحفظ ناجحاً
// A2: صف خام بمعرّفه — القراءة العادية تُسقط الصف التالف ولا تعرف مفتاحه، فلا يمكن حذفه بعد تصديره
#[derive(Debug, serde::Serialize)]
struct RawRow {
    id: String,
    data: String,
}

#[derive(Debug, serde::Serialize)]
struct FileReadResult {
    content: String,
    bytes: u64,
    sha256: String,
}

#[derive(Debug, serde::Serialize)]
struct FileWriteResult {
    path: String,
    bytes: u64,
    sha256: String,
}

#[derive(Debug, serde::Serialize)]
struct RawRowsPage { rows: Vec<RawRow>, next_after: Option<String>, done: bool }
#[derive(Debug, serde::Serialize)]
struct StreamBegin { token: String, path: String }
#[derive(Debug, serde::Serialize)]
struct BackupStat { bytes: u64, sha256: String }
#[derive(Debug, serde::Serialize)]
struct FileChunk { content: String, bytes: u64, total: u64, eof: bool }
struct StreamSession { tmp: std::path::PathBuf, final_path: std::path::PathBuf, bytes: u64, hasher: Sha256, no_overwrite: bool }
struct StreamWriteState(std::sync::Arc<Mutex<std::collections::HashMap<String, StreamSession>>>); // rikaz216
static STREAM_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
fn stream_token() -> String {
    let n = STREAM_SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{}-{}", t, n)
}
// Band C (RK02): read a backup file ONCE, hashing the same bytes that are
// returned — the old backup_read read the whole file as text, then
// re-read it for the fingerprint and statted it twice more.
fn read_file_once_hash(path: &std::path::Path, cap: usize) -> Result<(String, String), String> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).map_err(|e| format!("تعذّرت قراءة الملف: {}", e))?;
    let mut h = Sha256::new();
    let mut bytes: Vec<u8> = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("تعذّرت قراءة الملف: {}", e))?;
        if n == 0 { break; }
        if bytes.len() + n > cap {
            return Err(format!("النسخة المقروءة أكبر من الحد المسموح ({} بايت)", cap));
        }
        h.update(&buf[..n]);
        bytes.extend_from_slice(&buf[..n]);
    }
    let sha = h.finalize().iter().map(|b| format!("{:02x}", b)).collect();
    let content = String::from_utf8(bytes)
        .map_err(|_| "تعذّرت قراءة الملف: ترميز غير صالح".to_string())?;
    Ok((content, sha))
}
// Band C (RK26): publish tmp -> final without ever overwriting. rename()
// replaces an existing destination on some platforms, so the exists()
// check before it was a race. hard_link fails atomically if the final
// name exists; removing the tmp name then leaves exactly one file.
fn publish_no_overwrite(tmp: &std::path::Path, final_path: &std::path::Path) -> Result<(), String> {
    match std::fs::hard_link(tmp, final_path) {
        Ok(()) => {
            let _ = std::fs::remove_file(tmp);
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let _ = std::fs::remove_file(tmp);
            Err(format!(
                "يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}",
                final_path.display()
            ))
        }
        // RN-06: exFAT/FAT/network/cloud folders may not support hard
        // links — fall back to create_new (still no overwrite) + copy +
        // fsync, removing the partial file on any failure.
        Err(_) => {
            use std::io::Write;
            let mut src = match std::fs::File::open(tmp) {
                Ok(f) => f,
                Err(e) => { let _ = std::fs::remove_file(tmp);
                    return Err(format!("تعذّر حفظ الملف: {}", e)); }
            };
            let mut dst = std::fs::OpenOptions::new().write(true).create_new(true)
                .open(final_path)
                .map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists {
                    format!("يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}", final_path.display())
                } else { format!("تعذّر حفظ الملف: {}", e) })?;
            let copied = std::io::copy(&mut src, &mut dst)
                .and_then(|_| dst.flush()).and_then(|_| dst.sync_all());
            match copied {
                Ok(()) => { let _ = std::fs::remove_file(tmp); Ok(()) }
                Err(e) => { drop(dst); let _ = std::fs::remove_file(final_path);
                    Err(format!("تعذّر حفظ الملف: {}", e)) }
            }
        }
    }
}
// Band C (RK30): an empty/malformed expected fingerprint is a refusal,
// never a skipped check.
fn check_expected_sha256(expected: &str, actual: &str) -> Result<(), String> {
    let e = expected.trim().to_lowercase();
    if e.len() != 64 || !e.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("بصمة الملف المتوقعة فارغة أو غير صالحة — لم يُحفظ".to_string());
    }
    if e != actual {
        return Err("بصمة الملف المكتوب لا تطابق محتواه — لم يُحفظ".to_string());
    }
    Ok(())
}
fn sha256_file(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).map_err(|e| format!("تعذّر قراءة الملف للتحقق: {}", e))?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("تعذّر قراءة الملف للتحقق: {}", e))?;
        if n == 0 { break; }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{:02x}", b)).collect())
}
fn sync_dir(dir: &std::path::Path) {
    // best-effort directory fsync (no-op where the platform refuses opening a directory)
    if let Ok(f) = std::fs::File::open(dir) { let _ = f.sync_all(); }
}

// E98: التاريخ لازم يكون تقويمياً صحيحاً مش أرقام وشُرَط بس
fn is_leap_year(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}
fn valid_date_parts(stamp: &[u8]) -> bool {
    let digits = |a: usize, b: usize| -> Option<i32> {
        std::str::from_utf8(&stamp[a..b]).ok()?.parse::<i32>().ok()
    };
    let y = match digits(0, 4) { Some(v) => v, None => return false };
    let m = match digits(5, 7) { Some(v) => v, None => return false };
    let d = match digits(8, 10) { Some(v) => v, None => return false };
    if !(2000..=2100).contains(&y) || !(1..=12).contains(&m) || d < 1 {
        return false;
    }
    let max = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(y) { 29 } else { 28 },
        _ => return false,
    };
    if d > max { return false; }
    if stamp.len() >= 17 {
        let hh = match digits(11, 13) { Some(v) => v, None => return false };
        let mm = match digits(13, 15) { Some(v) => v, None => return false };
        let ss = match digits(15, 17) { Some(v) => v, None => return false };
        if hh > 23 || mm > 59 || ss > 59 { return false; }
    }
    true
}

#[tauri::command]
fn kv_get(state: State<DbState>, store: String, id: String) -> Result<Option<String>, String> {
    check_store(&store)?;
    check_id(&id)?;
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    match conn.query_row(
        "SELECT data FROM kv_store WHERE store = ?1 AND id = ?2",
        params![store, id],
        |row| row.get::<_, String>(0),
    ) {
        Ok(v) => Ok(Some(v)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

// R-069: حدود عند حدود الثقة. قبل هذا كانت kv_put و kv_atomic تقبل أي اسم مخزن وأي معرّف وأي حجم وأي
// عدد عمليات، فملف استيراد ضخم أو واجهة مخترقة تكتب ما تشاء. الحدود دوال نقية حتى تُختبر بلا نافذة ولا
// تطبيق Tauri، والأوامر تناديها قبل لمس القاعدة.
const MAX_STORE_LEN: usize = 64;
const MAX_ID_LEN: usize = 128;
const MAX_DATA_BYTES: usize = 32 * 1024 * 1024;
// B1/N-19: 5000 made a mid-size shop's restore/clear/repair impossible. JS also chunks at 4000,
// so this cap is a trust-boundary ceiling, not a shop-size limit.
const MAX_OPS: usize = 250_000;
// R-075 (Band B): every command input/output is bounded, named in the error.
const MAX_TOTAL_BYTES: usize = 256 * 1024 * 1024; // kv_atomic payload + kv_get_all/kv_raw_rows return
const MAX_CLIPBOARD_BYTES: usize = 1024 * 1024;
const MAX_SIGNED_TEXT: usize = 64 * 1024;
const MAX_SIGNATURE_B64: usize = 1024;
const MAX_EXPECTED_SHA: usize = 128;
const MAX_B64_INPUT: usize = 16 * 1024 * 1024;
const MAX_UPDATE_PATH: usize = 4096;
const MAX_SCAN_ENTRIES: usize = 10_000;
const MAX_LISTED: usize = 1_000;
const MAX_DIR_ARG: usize = 1024;
const MAX_FILENAME_CHARS: usize = 255;
const MAX_UPDATE_FILENAME_CHARS: usize = 128;
const MAX_UPDATE_TOTAL: u64 = 512 * 1024 * 1024;

fn check_len(what: &str, len: usize, max: usize) -> Result<(), String> {
    if len > max {
        return Err(format!("{} أكبر من الحد المسموح ({}): {}", what, max, len));
    }
    Ok(())
}
fn check_total_bytes(what: &str, total: usize, max: usize) -> Result<(), String> {
    check_len(what, total, max)
}
fn check_dialog_filename(name: &str) -> Result<(), String> {
    if name.trim().is_empty() || name.chars().count() > MAX_FILENAME_CHARS
        || name.contains('/') || name.contains('\\')
        || name.chars().any(|c| (c as u32) < 0x20)
        || name == "." || name == ".."
    {
        return Err(format!("اسم ملف غير صالح (الحد {} حرفًا، بلا مسار): {}", MAX_FILENAME_CHARS, name));
    }
    Ok(())
}
fn check_chunk(seq: u64, exists: bool, existing: u64, new_len: u64) -> Result<(), String> {
    if seq > 0 && !exists {
        return Err("جزء تحديث بلا بداية — الملف غير موجود، أعد التنزيل".to_string());
    }
    let total = if seq == 0 { new_len } else { existing + new_len };
    if total > MAX_UPDATE_TOTAL {
        return Err(format!("ملف التحديث أكبر من الحد المسموح ({})", MAX_UPDATE_TOTAL));
    }
    Ok(())
}
// B1/R-005+NEW-D2: exact store allowlist. Case variants and __proto__ are refused, not planted.
const ALLOWED_STORES: &[&str] = &["clients","products","delegates","invoices","returns","adjustments",
    "financiers","finTransactions","finSettlements","suppliers","purchases","purchaseReturns",
    "expenses","expenseItems","collections","supplierPayments","commissionPayments","openings","custodyMoves","reminders",
    "settings","license","drafts","counters","priceHistory","revocations","quarantineReview","trashInvoices"]; // RK07 review store; Band E recycle bin

fn check_store(store: &str) -> Result<(), String> {
    if store.trim().is_empty() {
        return Err("اسم المخزن فارغ".to_string());
    }
    if store.chars().count() > MAX_STORE_LEN {
        return Err(format!("اسم المخزن أطول من {} حرفًا", MAX_STORE_LEN));
    }
    if store.contains('/') || store.contains('\\') {
        return Err(format!("اسم المخزن يحتوي محرفًا غير مسموح: {}", store));
    }
    if !ALLOWED_STORES.contains(&store) {
        return Err(format!("اسم مخزن غير مسموح: {}", store));
    }
    Ok(())
}

fn check_id(id: &str) -> Result<(), String> {
    if id.trim().is_empty() {
        return Err("المعرّف فارغ".to_string());
    }
    if id.chars().count() > MAX_ID_LEN {
        return Err(format!("المعرّف أطول من {} حرفًا", MAX_ID_LEN));
    }
    Ok(())
}

fn check_data(data: &str) -> Result<(), String> {
    if data.len() > MAX_DATA_BYTES {
        return Err(format!(
            "السجل أكبر من الحد المسموح ({} بايت): {} بايت",
            MAX_DATA_BYTES,
            data.len()
        ));
    }
    if serde_json::from_str::<serde_json::Value>(data).is_err() {
        return Err("السجل ليس JSON صالحًا".to_string());
    }
    Ok(())
}

// المفتاح المكرّر داخل معاملة واحدة كان يُكتب مرتين: آخر كتابة تفوز بلا أن يعرف أحد أن الأولى ضاعت.
fn check_ops(ops: &[AtomicOp]) -> Result<(), String> {
    if ops.len() > MAX_OPS {
        return Err(format!("عدد العمليات أكبر من الحد المسموح ({})", MAX_OPS));
    }
    let total: usize = ops.iter().map(|o| o.data.as_ref().map(|d| d.len()).unwrap_or(0)).sum();
    check_total_bytes("حجم المعاملة الكلي", total, MAX_TOTAL_BYTES)?;
    let mut seen: std::collections::HashSet<(String, String)> = std::collections::HashSet::new();
    for op in ops {
        check_store(&op.store)?;
        check_id(&op.id)?;
        match op.op.as_str() {
            "put" => match op.data.as_ref() {
                None => return Err(format!("عملية put بدون بيانات للمفتاح {}", op.id)),
                Some(d) => check_data(d)?,
            },
            "delete" => {}
            other => return Err(format!("نوع عملية غير معروف: {}", other)),
        }
        if !seen.insert((op.store.clone(), op.id.clone())) {
            return Err(format!(
                "المفتاح مكرّر داخل المعاملة: {} / {}",
                op.store, op.id
            ));
        }
    }
    Ok(())
}

// ═══ R-072/R-086: licence gate enforced in Rust commands ═══════════════════
// The lock used to be JS-only (CSS + navigation + licGuardWrite): a tampered
// or buggy frontend could write any store while "locked", including the
// licence record itself. Now every write command evaluates the licence from
// the stored record + cached hardware fingerprint (never a JS-supplied
// "locked" flag, never WMI per write) and rejects non-allowlisted writes
// while locked. Threat model, stated plainly: this defeats a tampered/buggy
// frontend and UI bypass. It does not defeat a local user editing rosetta.db
// with SQLite tools — the DB is unencrypted (README says so).
// Bootstrap: no licence record yet = fresh install / pre-licence DB. Writes
// are allowed until licInit creates the trial record (seedDefault writes
// settings before licInit; blocking that would brick fresh installs). The
// record cannot be deleted back into bootstrap: license/main delete is
// refused singly and converted to a code-cleared tombstone inside batches.

// Owner generator ID not visible; Rikaz likely PROD-003. Accept both, reject others.
const LIC_ACCEPTED_PRODUCT_IDS: [&str; 2] = ["PROD-003", "PROD-009"];
const LIC_TRIAL_DAYS: i64 = 30;
const LIC_EXTRA30_SHA256: &str = "5c494a20ba9cc2337d692f4db2be2d12b7adc27b28b3fbe9fc04426ce10d01e3"; // owner universal extra-30 code, hash only
const LIC_DAY_MS: i64 = 86_400_000;
// Raw Ed25519 public key decoded from the PEM in license.cjs. A Node test
// parses license.cjs and asserts these bytes match, so the copies cannot drift.
const LIC_PUBLIC_KEY: [u8; 32] = [
    0xf5, 0x7b, 0x07, 0x31, 0x34, 0xaf, 0x59, 0x43, 0x93, 0x28, 0xca, 0xa6,
    0x05, 0xc2, 0x74, 0xf0, 0x20, 0x84, 0xad, 0xf5, 0x9a, 0x82, 0x52, 0xa4,
    0x7b, 0xd9, 0xbd, 0xae, 0x96, 0x22, 0x8f, 0xf5,
];

#[derive(Clone, Default)]
struct LicGateCache {
    hw_ok: bool,
    hw_usable: Vec<String>,
    locked: bool,
    reason: String,
}
struct LicGateState(std::sync::Arc<Mutex<LicGateCache>>); // rikaz216

fn lic_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
fn lic_lock_message(reason: &str) -> String {
    match reason {
        "revoked" => "🔒 أُلغي هذا الترخيص — تواصل مع البائع. لم يُحفظ شيء.".to_string(),
        "mismatch" => "🔒 الجهاز مش متأكد منه — بصمة العتاد اتغيرت. لم يُحفظ شيء.".to_string(),
        "corrupt" => "🔒 سجل الترخيص تالف — لم يُحفظ شيء. فعّل البرنامج من الإعدادات.".to_string(),
        _ => "🔒 انتهت الفترة التجريبية أو الترخيص — لم يُحفظ شيء. فعّل البرنامج من الإعدادات.".to_string(),
    }
}
fn lic_hex32(s: &str) -> bool {
    s.len() == 32 && s.chars().all(|c| c.is_ascii_digit() || ('A'..='F').contains(&c))
}
fn lic_str(v: &serde_json::Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}
fn lic_num(v: &serde_json::Value, key: &str) -> i64 {
    // Numeric strings from old versions coerce; present-but-unreadable is 0
    // only for fields where 0 is the safe value (trialStart handled by the
    // transition never moving it forward from a readable old stamp).
    match v.get(key) {
        Some(x) => x.as_f64().map(|n| n as i64)
            .or_else(|| x.as_str().and_then(|t| t.trim().parse::<f64>().ok()).map(|n| n as i64))
            .unwrap_or(0),
        None => 0,
    }
}
fn lic_extra30_until(rec: &serde_json::Value) -> i64 {
    // Authoritative shape only: until is always usedAt + exactly 30 days.
    let used = lic_num(rec, "extra30UsedAt");
    if used > 0 { used + LIC_TRIAL_DAYS * LIC_DAY_MS } else { 0 }
}
fn lic_anchor_extra_used_disk() -> i64 {
    // Reinstall/wipe: DB may be fresh while the ProgramData anchor still
    // carries the one-time marker. Rust reads it directly (JS values are
    // never trusted) so the gate and transition cannot strip/reset it.
    let mut paths: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(pd) = std::env::var("PROGRAMDATA") {
        if !pd.trim().is_empty() { paths.push(std::path::PathBuf::from(pd).join("RikazPro").join("license-anchor.json")); }
    }
    if let Ok(la) = std::env::var("LOCALAPPDATA") {
        if !la.trim().is_empty() { paths.push(std::path::PathBuf::from(la).join("com.rosetta.erp").join("license-anchor.json")); }
    }
    let mut earliest = 0i64;
    for path in paths {
        if let Ok(md) = std::fs::metadata(&path) {
            if !md.is_file() || md.len() > 65_536 { continue; }
        } else { continue; }
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                let used = lic_num(&v, "extra30UsedAt");
                if used > 0 && used < 4_102_444_800_000 && used <= lic_now_ms() + 2 * LIC_DAY_MS && (earliest == 0 || used < earliest) { earliest = used; }
            }
        }
    }
    earliest
}
fn lic_extra30_earliest(rec_used: i64) -> i64 {
    let anchor = lic_anchor_extra_used_disk();
    match (rec_used, anchor) { (0, x) => x, (x, 0) => x, (x, y) => x.min(y) }
}
fn lic_extra30_code_ok(code: &str) -> bool {
    let norm: String = code.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_uppercase();
    if norm.is_empty() || norm.len() > 128 { return false; }
    let mut h = Sha256::new(); h.update(norm.as_bytes());
    format!("{:x}", h.finalize()) == LIC_EXTRA30_SHA256
}
// Clock guard mirroring licNow: rollback is pinned to lastSeen, a far-future
// lastSeen (>2d skew) is a wrong clock / restored copy and is not believed.
fn lic_effective_now(rec: &serde_json::Value, now_ms: i64) -> i64 {
    // Mirror JS licClockPlan (Chaos2): maxSeen never moves backward. A rollback
    // past a known expiry stays locked however far the clock fell; only an
    // absurd >180d forward jump (wrong year), with sys not before trialStart,
    // is corrected back to sys. The old >2d clamp revived expired trials.
    let pos = |k: &str| { let v = lic_num(rec, k); if v > 0 { v } else { 0 } };
    let mut trial_start = pos("trialStart");
    if trial_start == 0 { trial_start = now_ms; }
    let install_seen = pos("installSeen");
    if install_seen > 0 && trial_start < install_seen - 2 * LIC_DAY_MS {
        trial_start = install_seen;
    }
    let prev_max = pos("maxSeen").max(pos("lastSeen"));
    let behind = prev_max - now_ms;
    if behind <= 0 {
        return now_ms;
    }
    if behind <= 2 * LIC_DAY_MS {
        return prev_max;
    }
    let expiry_ms = lic_extra30_until(rec).max(match rec.get("verifiedExpiresAt").and_then(|v| v.as_str()) {
        Some(s) if s.len() >= 10 => {
            let compact = s.replace('-', "");
            match lic_parse_yyyymmdd(&compact[..8.min(compact.len())]) {
                Some(days) => lic_expiry_until_ms(days),
                None => trial_start + LIC_TRIAL_DAYS * LIC_DAY_MS,
            }
        }
        _ => trial_start + LIC_TRIAL_DAYS * LIC_DAY_MS,
    });
    let extra_until = lic_extra30_until(rec);
    if extra_until > 0 && prev_max > extra_until && now_ms < extra_until {
        prev_max // consumed extra-30 never revives, however far the clock travelled
    } else if prev_max > expiry_ms && prev_max - expiry_ms <= 180 * LIC_DAY_MS && now_ms < expiry_ms {
        prev_max // rollback past expiry: stay locked
    } else if behind > 180 * LIC_DAY_MS && now_ms >= trial_start - 2 * LIC_DAY_MS {
        now_ms // absurd forward jump corrected
    } else {
        prev_max
    }
}
fn b64url_decode(s: &str) -> Result<Vec<u8>, String> {
    // Band E RK24: strict canonical base64url — url alphabet only, no padding,
    // no whitespace/foreign characters, length %4 != 1, zero trailing bits.
    if s.is_empty() || s.len() % 4 == 1
        || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err("base64url غير صالح".to_string());
    }
    let std_alphabet: String = s.chars().map(|c| match c { '-' => '+', '_' => '/', _ => c }).collect();
    let out = b64_decode(&std_alphabet)?;
    // canonical check: re-encoding must reproduce the input exactly
    const ALPHA: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut re = String::new();
    for chunk in out.chunks(3) {
        let n = chunk.len();
        let v = ((chunk[0] as u32) << 16)
            | if n > 1 { (chunk[1] as u32) << 8 } else { 0 }
            | if n > 2 { chunk[2] as u32 } else { 0 };
        re.push(ALPHA[(v >> 18) as usize & 63] as char);
        re.push(ALPHA[(v >> 12) as usize & 63] as char);
        if n > 1 { re.push(ALPHA[(v >> 6) as usize & 63] as char); }
        if n > 2 { re.push(ALPHA[v as usize & 63] as char); }
    }
    if re != s { return Err("base64url غير قياسي".to_string()); }
    Ok(out)
}
// Days from civil date (Howard Hinnant's algorithm), no chrono dependency.
fn lic_days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn lic_civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}
fn lic_iso_from_ms(ms: i64) -> String {
    let days = ms.div_euclid(LIC_DAY_MS);
    let rem = ms.rem_euclid(LIC_DAY_MS);
    let (y, m, d) = lic_civil_from_days(days);
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.000Z", y, m, d,
        rem / 3_600_000, (rem % 3_600_000) / 60_000, (rem % 60_000) / 1000)
}
// Real YYYYMMDD calendar date -> days since epoch. Impossible dates refused,
// never slid forward (mirrors license.cjs parseExpiry).
fn lic_parse_yyyymmdd(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() != 8 || !b.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let y: i64 = s[0..4].parse().ok()?;
    let m: i64 = s[4..6].parse().ok()?;
    let d: i64 = s[6..8].parse().ok()?;
    if !(1..=9999).contains(&y) || !(1..=12).contains(&m) || d < 1 {
        return None;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let max = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if leap { 29 } else { 28 },
        _ => return None,
    };
    if d > max {
        return None;
    }
    Some(lic_days_from_civil(y, m, d))
}
// JS expiry is end-of-day LOCAL time. Rust has no timezone database here, so
// the gate's until is end-of-day UTC + 12h grace: Rust never locks before the
// UI says expired; a tampered frontend gains at most ~half a day.
fn lic_expiry_until_ms(expiry_days: i64) -> i64 {
    (expiry_days + 1) * LIC_DAY_MS + 12 * 3_600_000
}

#[derive(Clone, Debug)]
struct LicPayload {
    product_id: String,
    machine_id: String,
    typ: String,
    expiry: String,
    first_activation: String,
    reissue_count: i64,
    issued_at: String,
}
fn lic_parse_payload(s: &str) -> Option<LicPayload> {
    let parts: Vec<&str> = s.split('|').collect();
    if parts.len() != 7 {
        return None;
    }
    Some(LicPayload {
        product_id: parts[0].to_string(),
        machine_id: parts[1].to_string(),
        typ: parts[2].to_string(),
        expiry: parts[3].to_string(),
        first_activation: parts[4].to_string(),
        reissue_count: parts[5].parse::<i64>().unwrap_or(-1),
        issued_at: parts[6].to_string(),
    })
}
fn lic_code_payload_unverified(code: &str) -> Option<LicPayload> {
    let clean: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let parts: Vec<&str> = clean.split('.').collect();
    if parts.len() != 3 || parts[0] != "AGRI2" {
        return None;
    }
    let payload = b64url_decode(parts[1]).ok()?;
    lic_parse_payload(std::str::from_utf8(&payload).ok()?)
}
// Entitlement of a payload: Ok(None)=permanent, Ok(Some(until_ms)), Err=invalid.
// Shape rules mirror license.cjs exactly (incl. R-086 date shapes, NEW-L15 DAYS).
fn lic_payload_entitlement(p: &LicPayload) -> Result<Option<i64>, String> {
    if !LIC_ACCEPTED_PRODUCT_IDS.contains(&p.product_id.as_str()) {
        return Err("هذا الكود لا يخص هذا البرنامج".to_string());
    }
    if !lic_hex32(&p.machine_id) {
        return Err("بصمة الجهاز في الكود غير صالحة الشكل".to_string());
    }
    if !(0..=9999).contains(&p.reissue_count) {
        return Err("بيانات الكود غير صالحة (عدد إعادة الإصدار)".to_string());
    }
    for (field, value) in [("firstActivation", &p.first_activation), ("issuedAt", &p.issued_at)] {
        if !value.is_empty() && lic_parse_yyyymmdd(value).is_none() {
            return Err(format!("بيانات الكود غير صالحة (تاريخ {} ليس تاريخًا حقيقيًا: {})", field, value));
        }
    }
    match p.typ.as_str() {
        "PERM" => {
            if !p.expiry.is_empty() && p.expiry != "00000000" && p.expiry != "PERM" && lic_parse_yyyymmdd(&p.expiry).is_none() {
                return Err("تاريخ انتهاء غير صالح".to_string());
            }
            Ok(None)
        }
        "YEAR" | "TRIAL7" => {
            let days = lic_parse_yyyymmdd(&p.expiry).ok_or("تاريخ انتهاء غير صالح")?;
            Ok(Some(lic_expiry_until_ms(days)))
        }
        t if t.starts_with("DAYS") => {
            let n: i64 = t[4..].parse().map_err(|_| "عدد أيام الترخيص غير صالح".to_string())?;
            if !(1..=3660).contains(&n) || t[4..].starts_with('0') {
                return Err("عدد أيام الترخيص غير صالح".to_string());
            }
            let exp = lic_parse_yyyymmdd(&p.expiry).ok_or("تاريخ انتهاء غير صالح")?;
            if let Some(issued) = lic_parse_yyyymmdd(&p.issued_at) {
                let span = exp - issued;
                if (span - n).abs() > 2 {
                    return Err(format!(
                        "تاريخ انتهاء الكود لا يطابق عدد أيامه: DAYS{} وتاريخ الإصدار {} وتاريخ الانتهاء {} (الفرق {} يوم) — راجع إعداد الكود في المولّد",
                        n, p.issued_at, p.expiry, span));
                }
            }
            Ok(Some(lic_expiry_until_ms(exp)))
        }
        _ => Err("نوع ترخيص غير معروف".to_string()),
    }
}
struct LicCodeCheck {
    valid: bool,
    // Kept for diagnostics/tests; message already carries the expiry wording.
    #[allow(dead_code)]
    expired: bool,
    until_ms: Option<i64>,
    payload: Option<LicPayload>,
    matched: String,
    message: String,
}
fn lic_verify_code(code: &str, candidates: &[String], pubkey: &[u8; 32], now_ms: i64) -> LicCodeCheck {
    use ed25519_dalek::{Signature, Verifier, VerifyingKey};
    let bad = |message: &str| LicCodeCheck {
        valid: false, expired: false, until_ms: None, payload: None,
        matched: String::new(), message: message.to_string(),
    };
    let clean: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.is_empty() {
        return bad("كود التفعيل فارغ");
    }
    let parts: Vec<&str> = clean.split('.').collect();
    if parts.len() != 3 || parts[0] != "AGRI2" {
        return bad("صيغة كود التفعيل غير صحيحة");
    }
    let payload_bytes = match b64url_decode(parts[1]) { Ok(v) => v, Err(_) => return bad("تعذّر قراءة كود التفعيل") };
    let sig_bytes = match b64url_decode(parts[2]) { Ok(v) => v, Err(_) => return bad("تعذّر قراءة كود التفعيل") };
    let sig_arr: [u8; 64] = match sig_bytes.try_into() { Ok(v) => v, Err(_) => return bad("التوقيع غير صالح — كود مزوّر أو تالف") };
    let key = match VerifyingKey::from_bytes(pubkey) { Ok(k) => k, Err(_) => return bad("مفتاح الترخيص غير صالح") };
    if key.verify(&payload_bytes, &Signature::from_bytes(&sig_arr)).is_err() {
        return bad("التوقيع غير صالح — كود مزوّر أو تالف");
    }
    let payload_str = match std::str::from_utf8(&payload_bytes) { Ok(s) => s, Err(_) => return bad("بيانات الكود غير مكتملة") };
    let payload = match lic_parse_payload(payload_str) { Some(p) => p, None => return bad("بيانات الكود غير مكتملة") };
    let until = match lic_payload_entitlement(&payload) {
        Ok(u) => u,
        Err(m) => {
            let mut r = bad(&m);
            r.payload = Some(payload);
            return r;
        }
    };
    if !candidates.iter().any(|c| c == &payload.machine_id) {
        let mut r = bad("هذا الكود مخصص لجهاز آخر. تأكد من إرسال بصمة الجهاز الصحيحة.");
        r.payload = Some(payload);
        return r;
    }
    let matched = payload.machine_id.clone();
    if let Some(until_ms) = until {
        if until_ms < now_ms {
            return LicCodeCheck {
                valid: false, expired: true, until_ms: Some(until_ms),
                payload: Some(payload), matched,
                message: "انتهت صلاحية هذا الترخيص".to_string(),
            };
        }
    }
    LicCodeCheck {
        valid: true, expired: false, until_ms: until,
        payload: Some(payload), matched, message: "ترخيص صالح".to_string(),
    }
}
fn lic_candidates(rec: &serde_json::Value, hw: Option<&[String]>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(usable) = hw {
        for v in usable {
            if lic_hex32(v) && !out.contains(v) {
                out.push(v.clone());
            }
        }
    }
    let install = lic_str(rec, "installId");
    if lic_hex32(&install) && !out.contains(&install) {
        out.push(install);
    }
    if let Some(legacy) = rec.get("legacyInstallIds").and_then(|v| v.as_array()) {
        for v in legacy {
            if let Some(s) = v.as_str() {
                if lic_hex32(s) && !out.iter().any(|x| x == s) {
                    out.push(s.to_string());
                }
            }
        }
    }
    out
}
// Revocation match (R-086): exact code hash, or machine up to a reissue count.
fn lic_revoked(rec: &serde_json::Value, revocations: Option<&serde_json::Value>) -> bool {
    let code = lic_str(rec, "code");
    if code.trim().is_empty() {
        // Sticky marker: a revoked licence stays revoked after code clearing.
        return !lic_str(rec, "revokedCodeHash").trim().is_empty();
    }
    let entries = match revocations.and_then(|r| r.get("entries")).and_then(|e| e.as_array()) {
        Some(e) => e,
        None => return false,
    };
    let clean: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let mut h = Sha256::new();
    h.update(clean.as_bytes());
    let code_hash: String = h.finalize().iter().map(|b| format!("{:02x}", b)).collect();
    let payload = lic_code_payload_unverified(&code);
    for e in entries {
        if let Some(hash) = e.get("codeSha256").and_then(|v| v.as_str()) {
            if hash.to_lowercase() == code_hash {
                return true;
            }
        }
        if let (Some(machine), Some(p)) = (e.get("machineId").and_then(|v| v.as_str()), &payload) {
            let max_reissue = e.get("maxReissueCount").and_then(|v| v.as_i64()).unwrap_or(-1);
            if machine.to_uppercase() == p.machine_id && p.reissue_count <= max_reissue {
                return true;
            }
        }
    }
    false
}
// Rust-maintained verified cache (degraded hw-unreadable mode). Outer None =
// no usable cache; inner None = permanent.
fn lic_verified_cache(rec: &serde_json::Value, now_ms: i64) -> Option<Option<i64>> {
    let v_at = lic_num(rec, "verifiedAt");
    if v_at <= 0 || v_at > now_ms {
        return None;
    }
    let bound = rec.get("hw").map(|h| lic_str(h, "fingerprint")).unwrap_or_default();
    if !lic_hex32(&bound) {
        return None;
    }
    match rec.get("verifiedExpiresAt") {
        Some(serde_json::Value::Null) | None => Some(None),
        Some(v) => {
            let s = v.as_str()?;
            if !s.is_ascii() || s.len() < 10 {
                return None;
            }
            // ISO date or datetime written by JS (toISOString) or Rust.
            let compact = s.replace('-', "");
            if compact.len() < 8 {
                return None;
            }
            let days = lic_parse_yyyymmdd(&compact[..8])?;
            let until = lic_expiry_until_ms(days);
            if until > now_ms { Some(Some(until)) } else { None }
        }
    }
}
struct LicGate {
    locked: bool,
    reason: String,
    until_ms: Option<i64>,
    bootstrap: bool,
}
// Pure evaluator mirroring licEvaluate semantics. hw=None means hardware
// unreadable (not "different hardware"); hw=Some(usable) is the real list.
fn lic_gate_evaluate(
    rec: Option<&serde_json::Value>,
    hw: Option<&[String]>,
    revocations: Option<&serde_json::Value>,
    now_ms: i64,
    pubkey: &[u8; 32],
) -> LicGate {
    let rec = match rec {
        None => return LicGate { locked: false, reason: "bootstrap".to_string(), until_ms: None, bootstrap: true },
        Some(r) => r,
    };
    let now = lic_effective_now(rec, now_ms);
    let locked = |reason: &str| LicGate { locked: true, reason: reason.to_string(), until_ms: None, bootstrap: false };
    if lic_revoked(rec, revocations) {
        return locked("revoked");
    }
    let code = lic_str(rec, "code");
    if !code.trim().is_empty() {
        let check = lic_verify_code(&code, &lic_candidates(rec, hw), pubkey, now);
        if check.valid {
            return LicGate { locked: false, reason: "activated".to_string(), until_ms: check.until_ms, bootstrap: false };
        }
    }
    // Hardware unreadable + Rust-maintained verified cache: degraded-allow,
    // exactly as the UI does. A paying shop is not locked by a WMI failure.
    if hw.is_none() {
        if let Some(until) = lic_verified_cache(rec, now) {
            return LicGate { locked: false, reason: "degraded".to_string(), until_ms: until, bootstrap: false };
        }
    }
    // Hardware changed away from the bound fingerprint: locked, trial included.
    if let Some(usable) = hw {
        let bound = rec.get("hw").map(|h| lic_str(h, "fingerprint")).unwrap_or_default();
        if lic_hex32(&bound) && !usable.iter().any(|u| u == &bound) {
            return locked("mismatch");
        }
    }
    let trial_start = lic_num(rec, "trialStart");
    if trial_start > 0 {
        let start = trial_start.min(now);
        let end = start + LIC_TRIAL_DAYS * LIC_DAY_MS;
        if now < end {
            return LicGate { locked: false, reason: "trial".to_string(), until_ms: Some(end), bootstrap: false };
        }
    }
    let extra_until = {
        let u = lic_extra30_earliest(lic_num(rec, "extra30UsedAt"));
        if u > 0 { u + LIC_TRIAL_DAYS * LIC_DAY_MS } else { 0 }
    };
    if extra_until > now {
        return LicGate { locked: false, reason: "extra30".to_string(), until_ms: Some(extra_until), bootstrap: false };
    }
    locked("expired")
}
// Settings whole-row writes while locked: only bookkeeping fields may change
// (login lockout persistence + update/announcement stamps). Anything else —
// company, passwords, logo, print settings — is a settings change and waits
// for activation, matching the JS lock.
const LIC_SETTINGS_ALLOWLIST: &[&str] = &[
    "loginFails", "loginLockUntil", "pwFails", "pwLockUntil",
    "profitRecoveryFails", "profitRecoveryLockUntil", // Band E recovery lockout bookkeeping
    "updateLastCheck", "updateHighestSeen", "updateLaterVersion",
    "updateLaterUntil", "updateSkipVersion", "annLastCheck",
];
fn lic_settings_diff_allowed(old: Option<&serde_json::Value>, new: &serde_json::Value) -> bool {
    let new_obj = match new.as_object() { Some(o) => o, None => return false };
    let empty = serde_json::Map::new();
    let old_obj = old.and_then(|v| v.as_object()).unwrap_or(&empty);
    for (k, v) in new_obj {
        if old_obj.get(k) != Some(v) && !LIC_SETTINGS_ALLOWLIST.contains(&k.as_str()) {
            return false;
        }
    }
    for k in old_obj.keys() {
        if !new_obj.contains_key(k) && !LIC_SETTINGS_ALLOWLIST.contains(&k.as_str()) {
            return false;
        }
    }
    true
}
fn lic_sanitize_hw(v: Option<&serde_json::Value>) -> serde_json::Value {
    match v {
        Some(h) if lic_hex32(&lic_str(h, "fingerprint")) => {
            let mut sources = serde_json::Map::new();
            if let Some(src) = h.get("sources").and_then(|s| s.as_object()) {
                for (k, val) in src {
                    if let Some(s) = val.as_str() {
                        if lic_hex32(s) {
                            sources.insert(k.clone(), serde_json::Value::String(s.to_string()));
                        }
                    }
                }
            }
            serde_json::json!({
                "fingerprint": lic_str(h, "fingerprint"),
                "source": lic_str(h, "source"),
                "sources": sources,
                "at": lic_num(h, "at"),
            })
        }
        _ => serde_json::Value::Null,
    }
}
// Licence-record transition validation. Returns the record Rust will store:
// verified*/hw/codeReissueCount are Rust-maintained (JS-supplied values are
// overwritten, never trusted), trialStart never moves forward, lastSeen only
// forward, installId/legacy immutable while locked or on a single write, a
// changed code must verify for a current candidate, not be revoked, and not
// downgrade entitlement (R-086: new expiry >= stored, PERM = infinity, or a
// higher reissueCount). `restore` is a full-restore atomic batch (settings +
// data stores) while unlocked: faithful licence travel per owner decision;
// it can never run while locked because the batch's other ops are refused.
fn lic_transition(
    old: Option<&serde_json::Value>,
    new: &serde_json::Value,
    hw: Option<&[String]>,
    revocations: Option<&serde_json::Value>,
    now_ms: i64,
    pubkey: &[u8; 32],
    restore: bool,
    gate_locked: bool,
) -> Result<serde_json::Value, String> {
    let mut out = match new.as_object() {
        Some(o) => serde_json::Value::Object(o.clone()),
        None => return Err("سجل الترخيص ليس كائنًا صالحًا — لم يُحفظ شيء".to_string()),
    };
    let install_id = lic_str(&out, "installId");
    if !lic_hex32(&install_id) {
        return Err("معرّف التثبيت في سجل الترخيص غير صالح الشكل — لم يُحفظ شيء".to_string());
    }
    let restore = restore && !gate_locked;
    if let Some(old_rec) = old {
        if !restore && lic_str(old_rec, "installId") != install_id {
            return Err("معرّف التثبيت لا يتغير بعد أول سجل ترخيص — لم يُحفظ شيء".to_string());
        }
        if gate_locked && !restore {
            // Legacy candidate set is frozen while locked: activation must use
            // the candidates/hardware already on record.
            let old_ids: Vec<String> = lic_candidates(old_rec, None);
            let new_ids: Vec<String> = lic_candidates(&out, None);
            if old_ids != new_ids {
                return Err("مرشّحات الترخيص لا تتغير أثناء القفل — لم يُحفظ شيء".to_string());
            }
        }
        // trialStart: earlier/equal only (clamped, never an honest-save failure).
        let old_start = lic_num(old_rec, "trialStart");
        let new_start = lic_num(&out, "trialStart");
        let start = if restore {
            if new_start > 0 { new_start.min(now_ms) } else { old_start }
        } else if old_start > 0 {
            if new_start > 0 { new_start.min(old_start) } else { old_start }
        } else {
            new_start.min(now_ms)
        };
        out["trialStart"] = serde_json::json!(start);
        // lastSeen: forward only, far-future clamped to now.
        let last = lic_num(old_rec, "lastSeen").max(lic_num(&out, "lastSeen"));
        out["lastSeen"] = serde_json::json!(if last - now_ms > 2 * LIC_DAY_MS { now_ms } else { last });
    } else {
        // Bootstrap first record: future trialStart clamped to now.
        let start = lic_num(&out, "trialStart");
        out["trialStart"] = serde_json::json!(if start > 0 { start.min(now_ms) } else { now_ms });
        let last = lic_num(&out, "lastSeen");
        out["lastSeen"] = serde_json::json!(if last > 0 && last - now_ms <= 2 * LIC_DAY_MS { last } else { now_ms });
    }
    let old_code = old.map(|r| lic_str(r, "code")).unwrap_or_default();
    let mut new_code = lic_str(&out, "code");
    // 1.3.42 crosscheck#2 (defense in depth behind the JS restore plan): a
    // restore carrying an expired/lower code for this device keeps the
    // device's higher code and completes, instead of overwriting it.
    if restore && !old_code.trim().is_empty() && !new_code.trim().is_empty()
        && new_code.trim() != old_code.trim() {
        if let (Some(old_payload), Some(new_payload)) = (
            lic_code_payload_unverified(&old_code),
            lic_code_payload_unverified(&new_code),
        ) {
            if let (Ok(old_until), Ok(new_until)) = (
                lic_payload_entitlement(&old_payload),
                lic_payload_entitlement(&new_payload),
            ) {
                let entitlement_ok = match (old_until, new_until) {
                    (None, _) => new_until.is_none(),
                    (Some(_), None) => true,
                    (Some(o), Some(n)) => n >= o,
                };
                if !entitlement_ok {
                    out["code"] = serde_json::json!(old_code.clone());
                    new_code = old_code.clone();
                }
            }
        }
    }
    let code_changed = new_code.trim() != old_code.trim();
    // Candidates for verifying a changed code: hardware + the record's ids.
    let candidates = lic_candidates(&out, hw);
    let mut check: Option<LicCodeCheck> = None;
    if !new_code.trim().is_empty() {
        let c = lic_verify_code(&new_code, &candidates, pubkey, lic_effective_now(&out, now_ms));
        if code_changed && !restore {
            if !c.valid {
                return Err(format!("كود التفعيل لم يُقبل: {}", c.message));
            }
            // No-downgrade (R-086) against the stored code's entitlement.
            if let Some(old_payload) = lic_code_payload_unverified(&old_code) {
                if let (Ok(old_until), Some(new_payload)) = (lic_payload_entitlement(&old_payload), &c.payload) {
                    let new_until = c.until_ms;
                    let entitlement_ok = match (old_until, new_until) {
                        (None, _) => new_until.is_none(),
                        (Some(_), None) => true,
                        (Some(o), Some(n)) => n >= o,
                    };
                    if !entitlement_ok && new_payload.reissue_count <= old_payload.reissue_count {
                        return Err("الكود الجديد أقل من الترخيص الحالي — لا يُستبدل ترخيص أعلى بأقل. لم يُحفظ شيء.".to_string());
                    }
                }
            }
        }
        check = Some(c);
    }
    if code_changed && lic_revoked(&out, revocations) {
        return Err("🔒 أُلغي هذا الترخيص — تواصل مع البائع. لم يُحفظ شيء.".to_string());
    }
    // Rust-maintained verified cache + hardware binding.
    let old_hw = old.and_then(|r| r.get("hw"));
    match &check {
        Some(c) if c.valid => {
            let hw_match = hw.map(|usable| usable.iter().any(|u| u == &c.matched)).unwrap_or(false);
            if hw.is_none() && !code_changed {
                // Hardware unreadable, same code: preserve the stored cache
                // exactly — JS-supplied changes to it are overwritten.
                if let Some(old_rec) = old {
                    out["verifiedAt"] = old_rec.get("verifiedAt").cloned().unwrap_or(serde_json::json!(0));
                    out["verifiedExpiresAt"] = old_rec.get("verifiedExpiresAt").cloned().unwrap_or(serde_json::Value::Null);
                    out["verifiedType"] = old_rec.get("verifiedType").cloned().unwrap_or(serde_json::json!(""));
                    out["hw"] = lic_sanitize_hw(old_hw);
                }
            } else {
                out["verifiedAt"] = serde_json::json!(now_ms);
                out["verifiedExpiresAt"] = match c.until_ms {
                    Some(until) => serde_json::json!(lic_iso_from_ms(until)),
                    None => serde_json::Value::Null,
                };
                out["verifiedType"] = serde_json::json!(match c.payload.as_ref().map(|p| p.typ.as_str()) {
                    Some("PERM") => "permanent",
                    Some("YEAR") => "yearly",
                    Some("TRIAL7") => "trial",
                    _ => "days",
                });
                if hw_match {
                    let mut hw_obj = lic_sanitize_hw(out.get("hw"));
                    if hw_obj.is_null() || lic_str(&hw_obj, "fingerprint") != c.matched {
                        hw_obj = lic_sanitize_hw(old_hw);
                    }
                    if hw_obj.is_null() || lic_str(&hw_obj, "fingerprint") != c.matched {
                        hw_obj = serde_json::json!({"fingerprint": c.matched, "source": "", "sources": {}, "at": now_ms});
                    }
                    hw_obj["at"] = serde_json::json!(now_ms);
                    out["hw"] = hw_obj;
                } else {
                    out["hw"] = lic_sanitize_hw(old_hw.or_else(|| out.get("hw")));
                }
            }
        }
        Some(_) => {
            // Code present but not valid here (expired / other device on a
            // restore): keep the stored cache only if the code is unchanged.
            if code_changed || old.is_none() {
                out["verifiedAt"] = serde_json::json!(0);
                out["verifiedExpiresAt"] = serde_json::Value::Null;
                out["verifiedType"] = serde_json::json!("");
                out["hw"] = lic_sanitize_hw(old_hw);
            } else if let Some(old_rec) = old {
                out["verifiedAt"] = old_rec.get("verifiedAt").cloned().unwrap_or(serde_json::json!(0));
                out["verifiedExpiresAt"] = old_rec.get("verifiedExpiresAt").cloned().unwrap_or(serde_json::Value::Null);
                out["verifiedType"] = old_rec.get("verifiedType").cloned().unwrap_or(serde_json::json!(""));
                out["hw"] = lic_sanitize_hw(old_hw);
            }
        }
        None => {
            // No code: no verified cache may survive a clear.
            out["verifiedAt"] = serde_json::json!(0);
            out["verifiedExpiresAt"] = serde_json::Value::Null;
            out["verifiedType"] = serde_json::json!("");
            out["hw"] = lic_sanitize_hw(old_hw.or_else(|| out.get("hw")));
            out["activatedAt"] = serde_json::json!(0);
        }
    }
    // Extra-30 (owner universal code): Rust is authoritative. JS may only
    // present the code once, after trial expiry and with no active paid
    // licence; forged extra30UsedAt/Until values are never trusted. Once
    // used on this device record it is preserved forever (anchor mirrors it
    // outside app data), so reinstall/wipe/restore cannot renew it.
    {
        let old_used = lic_extra30_earliest(old.map(|r| lic_num(r, "extra30UsedAt")).unwrap_or(0));
        let presented = lic_str(&out, "extra30Code");
        let mut used = old_used;
        if used <= 0 && restore {
            // 1.3.26: a marker inside a backup file is editable text, so it
            // may never GRANT an active extra period — editing a plain JSON
            // export to extra30UsedAt=now and restoring it must not mint 30
            // days without the owner code. Only an already-expired marker
            // travels, as a consumption tombstone; a legitimately active
            // period on this device is carried by the device record/anchor
            // above (old_used), never by the file.
            let file_used = lic_num(&out, "extra30UsedAt");
            let eff_now = lic_effective_now(&out, now_ms);
            if file_used > 0 && file_used + LIC_TRIAL_DAYS * LIC_DAY_MS <= eff_now {
                used = file_used;
            }
        }
        if used <= 0 && !presented.trim().is_empty() {
            if !lic_extra30_code_ok(&presented) {
                return Err("كود الـ30 يوم الإضافية غير صحيح — لم يُحفظ شيء".to_string());
            }
            if lic_revoked(&out, revocations) {
                return Err("لا يعمل كود الـ30 يوم الإضافية مع إلغاء الترخيص — لم يُحفظ شيء".to_string());
            }
            if let Some(usable) = hw {
                let bound = old.and_then(|r| r.get("hw")).map(|h| lic_str(h, "fingerprint")).unwrap_or_default();
                if lic_hex32(&bound) && !usable.iter().any(|u| u == &bound) {
                    return Err("لا يعمل كود الـ30 يوم الإضافية بعد تغيّر بصمة الجهاز — لم يُحفظ شيء".to_string());
                }
            }
            let eff_now = lic_effective_now(&out, now_ms);
            let trial_start = lic_num(&out, "trialStart");
            let trial_end = if trial_start > 0 { trial_start.min(eff_now) + LIC_TRIAL_DAYS * LIC_DAY_MS } else { eff_now };
            if eff_now < trial_end {
                return Err("كود الـ30 يوم الإضافية يعمل بعد انتهاء الفترة التجريبية فقط — لم يُستخدم الآن".to_string());
            }
            if matches!(&check, Some(c) if c.valid) {
                return Err("البرنامج مفعّل أصلًا — لم يُستخدم كود الـ30 يوم الإضافية".to_string());
            }
            used = now_ms; // real stamp: a pinned maxSeen must not stretch the 30 real days
        } else if used > 0 && !presented.trim().is_empty() && old_used > 0 {
            return Err("كود الـ30 يوم الإضافية استُخدم قبل ذلك على هذا الجهاز ولا يتجدد — لم يُحفظ شيء".to_string());
        }
        if used > 0 {
            out["extra30UsedAt"] = serde_json::json!(used);
            out["extra30Until"] = serde_json::json!(used + LIC_TRIAL_DAYS * LIC_DAY_MS);
        } else {
            out["extra30UsedAt"] = serde_json::json!(0);
            out["extra30Until"] = serde_json::json!(0);
        }
        if let Some(obj) = out.as_object_mut() { obj.remove("extra30Code"); }
    }
    // 1.3.26: revocation is sticky. Clearing the code cannot erase it; only
    // a different valid code (seller reissue) clears the marker.
    {
        let old_marker = old.map(|r| lic_str(r, "revokedCodeHash")).unwrap_or_default();
        let cur_revoked = lic_revoked(&out, revocations);
        let valid_new = matches!(&check, Some(c) if c.valid) && !cur_revoked;
        if valid_new && code_changed {
            out["revokedCodeHash"] = serde_json::json!("");
        } else if cur_revoked {
            let clean: String = new_code.chars().filter(|c| !c.is_whitespace()).collect();
            let mut h = Sha256::new(); h.update(clean.as_bytes());
            out["revokedCodeHash"] = serde_json::json!(format!("{:x}", h.finalize()));
        } else {
            out["revokedCodeHash"] = serde_json::json!(old_marker);
        }
    }
    match lic_code_payload_unverified(&new_code) {
        Some(p) => {
            out["codeReissueCount"] = serde_json::json!(p.reissue_count);
            out["codeMachineId"] = serde_json::json!(p.machine_id);
        }
        None => {
            out["codeReissueCount"] = serde_json::json!(0);
            out["codeMachineId"] = serde_json::json!("");
        }
    }
    Ok(out)
}
fn lic_read_row(conn: &Connection, store: &str, id: &str) -> Result<Option<serde_json::Value>, String> {
    match conn.query_row(
        "SELECT data FROM kv_store WHERE store = ?1 AND id = ?2",
        params![store, id],
        |row| row.get::<_, String>(0),
    ) {
        Ok(raw) => serde_json::from_str::<serde_json::Value>(&raw)
            .map(Some)
            .map_err(|_| format!("سجل {} تالف", store)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}
fn lic_gate_for_conn(conn: &Connection, cache: &LicGateCache) -> LicGate {
    let rec = lic_read_row(conn, "license", "main");
    let rev = lic_read_row(conn, "revocations", "main").ok().flatten();
    match rec {
        Ok(rec) => {
            let hw: Option<&[String]> = if cache.hw_ok { Some(&cache.hw_usable) } else { None };
            lic_gate_evaluate(rec.as_ref(), hw, rev.as_ref(), lic_now_ms(), &LIC_PUBLIC_KEY)
        }
        Err(_) => LicGate { locked: true, reason: "corrupt".to_string(), until_ms: None, bootstrap: false },
    }
}
fn lic_refresh_cache(conn: &Connection, gate: &LicGateState) {
    if let Ok(mut cache) = gate.0.lock() {
        let g = lic_gate_for_conn(conn, &cache);
        cache.locked = g.locked;
        cache.reason = g.reason;
    }
}
#[derive(Debug)]
struct PreparedOp {
    op: String,
    store: String,
    id: String,
    data: Option<String>,
}
// Validate + transform a write batch against the gate. Pure decision over
// the current DB rows; the caller executes the prepared ops atomically, so a
// rejected batch writes nothing (atomicity preserved).
fn lic_prepare_writes(
    conn: &Connection,
    cache: &LicGateCache,
    ops: Vec<AtomicOp>,
    single: bool,
) -> Result<Vec<PreparedOp>, String> {
    let gate = lic_gate_for_conn(conn, cache);
    let hw: Option<&[String]> = if cache.hw_ok { Some(&cache.hw_usable) } else { None };
    let rev = lic_read_row(conn, "revocations", "main").ok().flatten();
    let old_license = lic_read_row(conn, "license", "main");
    let restore_shape = !single
        && ops.iter().any(|o| o.op == "put" && o.store == "settings" && o.id == "main")
        && ops.iter().any(|o| !matches!(o.store.as_str(), "settings" | "license" | "drafts" | "counters"));
    let mut prepared: Vec<PreparedOp> = Vec::new();
    for op in ops {
        if op.store == "revocations" {
            return Err("قائمة الإلغاء لا تُكتب من الواجهة — تُطبَّق موقّعة فقط. لم يُحفظ شيء.".to_string());
        }
        if op.store == "license" && op.id != "main" {
            return Err("سجل الترخيص الوحيد هو license/main — لم يُحفظ شيء.".to_string());
        }
        if op.store == "license" && op.op == "put" {
            let raw = op.data.clone().unwrap_or_default();
            let new_rec: serde_json::Value = serde_json::from_str(&raw)
                .map_err(|_| "سجل الترخيص ليس JSON صالحًا — لم يُحفظ شيء".to_string())?;
            let old_ref = match &old_license { Ok(v) => v.as_ref(), Err(_) => None };
            let stored = lic_transition(old_ref, &new_rec, hw, rev.as_ref(), lic_now_ms(), &LIC_PUBLIC_KEY, restore_shape, gate.locked)?;
            prepared.push(PreparedOp { op: op.op, store: op.store, id: op.id, data: Some(stored.to_string()) });
            continue;
        }
        if op.store == "license" && op.op == "delete" {
            match &old_license {
                Ok(None) => {
                    prepared.push(PreparedOp { op: op.op, store: op.store, id: op.id, data: None });
                }
                Err(_) => {
                    // Repair path: deleting a corrupt licence row inside a batch.
                    if single {
                        return Err("سجل الترخيص لا يُحذف — لم يُحفظ شيء.".to_string());
                    }
                    prepared.push(PreparedOp { op: op.op, store: op.store, id: op.id, data: None });
                }
                Ok(Some(old_rec)) => {
                    if single {
                        return Err("سجل الترخيص لا يُحذف — حذف الكود يكون بمسحه من الإعدادات. لم يُحفظ شيء.".to_string());
                    }
                    // Batch delete (complete restore without a licence) becomes a
                    // tombstone: code cleared, identity/trial history preserved,
                    // so absence can never reset the trial.
                    // 1.3.27: precompute — a block expression as a json! value
                    // is parsed as a JSON object and fails to compile.
                    let extra30_used = lic_extra30_earliest(lic_num(old_rec, "extra30UsedAt"));
                    let extra30_until = if extra30_used > 0 { extra30_used + LIC_TRIAL_DAYS * LIC_DAY_MS } else { 0 };
                    // 1.3.31: tombstone keeps the sticky revocation marker and
                    // clock history — dropping them let a restore-without-licence
                    // erase a revocation / rewind maxSeen.
                    let tombstone = serde_json::json!({
                        "installId": lic_str(old_rec, "installId"),
                        "legacyInstallIds": old_rec.get("legacyInstallIds").cloned().unwrap_or(serde_json::json!([])),
                        "trialStart": lic_num(old_rec, "trialStart"),
                        "lastSeen": lic_num(old_rec, "lastSeen").max(lic_now_ms()),
                        "maxSeen": lic_num(old_rec, "maxSeen").max(lic_num(old_rec, "lastSeen")),
                        "installSeen": lic_num(old_rec, "installSeen"),
                        "code": "",
                        "activatedAt": 0,
                        "verifiedAt": 0,
                        "verifiedExpiresAt": null,
                        "verifiedType": "",
                        "hw": lic_sanitize_hw(old_rec.get("hw")),
                        "revokedCodeHash": lic_str(old_rec, "revokedCodeHash"),
                        "codeReissueCount": 0,
                        "codeMachineId": "",
                        "extra30UsedAt": extra30_used,
                        "extra30Until": extra30_until,
                    });
                    prepared.push(PreparedOp { op: "put".to_string(), store: op.store, id: op.id, data: Some(tombstone.to_string()) });
                }
            }
            continue;
        }
        if gate.locked {
            let allowed = match (op.store.as_str(), op.op.as_str()) {
                ("drafts", "put") | ("drafts", "delete") => true,
                ("settings", "put") if op.id == "main" => {
                    let old_settings = lic_read_row(conn, "settings", "main").ok().flatten();
                    let new_settings: Option<serde_json::Value> = op.data.as_ref()
                        .and_then(|d| serde_json::from_str(d).ok());
                    match new_settings {
                        Some(ns) => lic_settings_diff_allowed(old_settings.as_ref(), &ns),
                        None => false,
                    }
                }
                _ => false,
            };
            if !allowed {
                return Err(lic_lock_message(&gate.reason));
            }
        }
        prepared.push(PreparedOp { op: op.op, store: op.store, id: op.id, data: op.data });
    }
    Ok(prepared)
}
fn lic_execute_prepared(tx: &rusqlite::Transaction, prepared: &[PreparedOp]) -> Result<(), String> {
    for op in prepared {
        if op.op == "put" {
            tx.execute(
                "INSERT INTO kv_store (store, id, data) VALUES (?1, ?2, ?3)
                 ON CONFLICT(store, id) DO UPDATE SET data = excluded.data",
                params![op.store, op.id, op.data.clone().unwrap_or_default()],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "DELETE FROM kv_store WHERE store = ?1 AND id = ?2",
                params![op.store, op.id],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// ═══ R-086: signed revocation list, verified and stored by Rust only ═══════
// Canonical text mirrors tools/update/lib/revocation.mjs and index.html:
//   rikaz-revoke-v1\n<issuedAt>\n<sorted entry lines>
fn revocation_entry_line(entry: &serde_json::Value) -> String {
    if let Some(hash) = entry.get("codeSha256").and_then(|v| v.as_str()) {
        return format!("codeSha256:{}", hash.to_lowercase());
    }
    if let Some(machine) = entry.get("machineId").and_then(|v| v.as_str()) {
        let max_reissue = entry.get("maxReissueCount").and_then(|v| v.as_i64()).unwrap_or(0);
        return format!("machine:{}:{}", machine.to_uppercase(), max_reissue);
    }
    String::new()
}
fn revocation_canonical(issued_at: &str, entries: &[serde_json::Value]) -> String {
    let mut lines: Vec<String> = entries.iter().map(revocation_entry_line).filter(|l| !l.is_empty()).collect();
    lines.sort();
    format!("rikaz-revoke-v1\n{}\n{}", issued_at, lines.join("\n"))
}
fn revocation_validate(obj: &serde_json::Value) -> Result<(String, Vec<serde_json::Value>), String> {
    if obj.get("version").and_then(|v| v.as_i64()) != Some(1) {
        return Err("قائمة الإلغاء: version لازم 1".to_string());
    }
    let issued_at = lic_str(obj, "issuedAt");
    // ISO datetime shape check (full parse is the monotonic string compare
    // below; ISO-8601 UTC strings sort chronologically).
    let ib = issued_at.as_bytes();
    if ib.len() < 20 || ib.get(4) != Some(&b'-') || ib.get(7) != Some(&b'-') || ib.get(10) != Some(&b'T') {
        return Err("قائمة الإلغاء: issuedAt ليس تاريخًا صالحًا".to_string());
    }
    let entries = obj.get("entries").and_then(|e| e.as_array())
        .ok_or("قائمة الإلغاء: entries ليست قائمة")?;
    if entries.len() > 10_000 {
        return Err("قائمة الإلغاء: entries أكثر من 10000".to_string());
    }
    let mut seen: Vec<String> = Vec::new();
    for e in entries {
        let has_code = e.get("codeSha256").is_some();
        let has_machine = e.get("machineId").is_some();
        if has_code == has_machine {
            return Err("قائمة الإلغاء: كل مدخل codeSha256 أو machineId واحد فقط".to_string());
        }
        if has_code {
            let hash = lic_str(e, "codeSha256");
            if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)) {
                return Err("قائمة الإلغاء: codeSha256 لازم 64 hex صغير".to_string());
            }
        }
        if has_machine {
            if !lic_hex32(&lic_str(e, "machineId")) {
                return Err("قائمة الإلغاء: machineId لازم 32 HEX كبير".to_string());
            }
            let max_reissue = e.get("maxReissueCount").and_then(|v| v.as_i64()).unwrap_or(-1);
            if !(0..=9999).contains(&max_reissue) {
                return Err("قائمة الإلغاء: maxReissueCount بين 0 و9999".to_string());
            }
        }
        let line = revocation_entry_line(e);
        if seen.contains(&line) {
            return Err(format!("قائمة الإلغاء: مدخل مكرر {}", line));
        }
        seen.push(line);
    }
    Ok((issued_at, entries.clone()))
}
#[tauri::command]
fn revocation_apply(
    db: State<DbState>,
    gate: State<LicGateState>,
    raw: String,
) -> Result<serde_json::Value, String> {
    check_len("قائمة الإلغاء", raw.len(), 1024 * 1024)?;
    let obj: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|_| "قائمة الإلغاء ليست JSON صالحًا".to_string())?;
    let (issued_at, entries) = revocation_validate(&obj)?;
    let signature = lic_str(&obj, "signature");
    check_len("توقيع قائمة الإلغاء", signature.len(), MAX_SIGNATURE_B64)?;
    update_verify_signature(&revocation_canonical(&issued_at, &entries), &signature)
        .map_err(|_| "توقيع قائمة الإلغاء لا يطابق مفتاح التحديثات — رُفضت القائمة".to_string())?;
    let conn = db.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    let stored = lic_read_row(&conn, "revocations", "main").ok().flatten();
    if let Some(prev) = &stored {
        let prev_issued = lic_str(prev, "issuedAt");
        if issued_at < prev_issued {
            return Err("قائمة إلغاء أقدم من المطبقة — رُفضت (منع الرجوع)".to_string());
        }
        if issued_at == prev_issued {
            let prev_entries = prev.get("entries").and_then(|e| e.as_array()).cloned().unwrap_or_default();
            if revocation_canonical(&issued_at, &entries) != revocation_canonical(&prev_issued, &prev_entries) {
                return Err("قائمة إلغاء بنفس التاريخ ومحتوى مختلف — رُفضت".to_string());
            }
            // Idempotent re-apply of the same list.
            let g = {
                let cache = gate.0.lock().map_err(|e| e.to_string())?;
                lic_gate_for_conn(&conn, &cache)
            };
            return Ok(serde_json::json!({"locked": g.locked, "reason": g.reason, "count": entries.len(), "issuedAt": issued_at}));
        }
    }
    let record = serde_json::json!({
        "version": 1,
        "issuedAt": issued_at,
        "entries": entries,
        "signature": signature,
        "appliedAt": lic_now_ms(),
    });
    conn.execute(
        "INSERT INTO kv_store (store, id, data) VALUES ('revocations', 'main', ?1)
         ON CONFLICT(store, id) DO UPDATE SET data = excluded.data",
        params![record.to_string()],
    )
    .map_err(|e| e.to_string())?;
    lic_refresh_cache(&conn, &gate);
    let g = {
        let cache = gate.0.lock().map_err(|e| e.to_string())?;
        lic_gate_for_conn(&conn, &cache)
    };
    Ok(serde_json::json!({"locked": g.locked, "reason": g.reason, "count": entries.len(), "issuedAt": issued_at}))
}

// ═══ WhatsApp opener: strict wa.me allowlist, loud failure ══════════════════
// JS builds the URL with pure functions; Rust only opens the exact wa.me
// shapes the builder emits. Start-Process is waited on and its exit checked —
// fire-and-forget would be the silent fail. Exit 0 proves the OS accepted
// the URL and launched the default browser handler; it cannot prove WhatsApp
// is logged in or the message was sent, and the UI wording says exactly that.
fn wa_url_allowed(url: &str) -> Result<(), String> {
    let bad = |why: &str| Err(format!("رابط واتساب غير مسموح: {}", why));
    if url.len() > 8192 {
        return bad("أطول من الحد المسموح");
    }
    if url.chars().any(|c| (c as u32) < 0x20 || c == ' ' || c == '#') {
        return bad("يحتوي محارف غير مسموحة");
    }
    let rest = match url.strip_prefix("https://wa.me/") {
        Some(r) => r,
        None => return bad("لازم يبدأ بـ https://wa.me/"),
    };
    let (path, query) = match rest.split_once('?') {
        Some((p, q)) => (p, q),
        None => return bad("بلا نص رسالة"),
    };
    if !path.is_empty() && !(path.len() >= 7 && path.len() <= 15 && path.chars().all(|c| c.is_ascii_digit())) {
        return bad("رقم الهاتف في الرابط غير صالح");
    }
    let text = match query.strip_prefix("text=") {
        Some(t) => t,
        None => return bad("الاستعلام لازم text= فقط"),
    };
    if text.is_empty() || text.contains('&') {
        return bad("نص الرسالة فارغ أو فيه معاملات إضافية");
    }
    // Percent-encoding must be well-formed; raw non-ASCII must be encoded.
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                if i + 2 >= bytes.len()
                    || !bytes[i + 1].is_ascii_hexdigit()
                    || !bytes[i + 2].is_ascii_hexdigit()
                {
                    return bad("ترميز النسبة في النص غير صالح");
                }
                i += 3;
            }
            0x21..=0x7e => i += 1,
            _ => return bad("نص الرسالة لازم يكون مرمّزًا"),
        }
    }
    Ok(())
}
fn open_url_blocking(url: &str) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = url;
        return Err("فتح واتساب متاح على ويندوز فقط".to_string());
    }
    #[cfg(windows)]
    {
        // URL travels via environment variable, never string-quoted (the
        // update_apply precedent). Wait + exit-status check, no fire-and-forget.
        let script = "$ErrorActionPreference='Stop';Start-Process $env:RIKAZ_WA_URL";
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("RIKAZ_WA_URL", url)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let status = cmd.status()
            .map_err(|e| format!("تعذّر فتح المتصفح لواتساب: {}", e))?;
        if !status.success() {
            return Err(format!("تعذّر فتح المتصفح لواتساب (رمز الخروج {})", status.code().unwrap_or(-1)));
        }
        Ok(())
    }
}
#[tauri::command]
async fn open_whatsapp(url: String) -> Result<(), String> {
    wa_url_allowed(&url)?;
    tauri::async_runtime::spawn_blocking(move || open_url_blocking(&url))
        .await
        .map_err(|e| format!("تعذّر فتح واتساب: {}", e))?
}

// Owner note 10: WhatsApp reports travel as a real PDF file. wa.me cannot
// attach files, so after saving the PDF the owner attaches it in WhatsApp;
// reveal_saved_file opens Explorer with that exact file selected so it can
// be dragged/attached without hunting for it. PDF files only.
fn reveal_path_allowed(path: &str) -> Result<(), String> {
    let p = std::path::Path::new(path);
    let is_pdf = p.extension().map(|e| e.eq_ignore_ascii_case("pdf")).unwrap_or(false);
    if !is_pdf || path.chars().any(|c| (c as u32) < 0x20 || c == '"') {
        return Err("فتح مكان الملف لملفات PDF المحفوظة فقط".to_string());
    }
    if !p.is_file() {
        return Err("الملف المحفوظ غير موجود — احفظ ملف PDF مرة أخرى".to_string());
    }
    Ok(())
}
#[tauri::command]
fn reveal_saved_file(path: String) -> Result<(), String> {
    reveal_path_allowed(&path)?;
    #[cfg(not(windows))]
    {
        return Err("فتح مكان الملف متاح على ويندوز فقط".to_string());
    }
    #[cfg(windows)]
    {
        // Argument, never a shell string. Explorer often exits non-zero
        // even when it opened the folder, so spawn success is the proof
        // available here; the UI never claims more than that.
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("تعذّر فتح مكان الملف: {}", e))?;
        Ok(())
    }
}
// Binary save kinds (note 10 adds PDF beside Excel): extension and magic
// must agree, so a renamed file can never be written as the other kind.
fn binary_save_kind(filename: &str, bytes: &[u8]) -> Result<&'static str, String> {
    let lower = filename.to_lowercase();
    if lower.ends_with(".xlsx") {
        if bytes.len() < 4 || &bytes[0..2] != b"PK" {
            return Err("محتوى Excel غير صالح — لم يُكتب شيء".to_string());
        }
        return Ok("xlsx");
    }
    if lower.ends_with(".png") {
        // WhatsApp invoice image: PNG magic + IEND tail must agree.
        let magic: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        let tail_start = bytes.len().saturating_sub(64);
        let has_iend = bytes[tail_start..].windows(4).any(|w| w == b"IEND");
        if bytes.len() < 16 || bytes[0..8] != magic || !has_iend {
            return Err("محتوى صورة PNG غير صالح — لم يُكتب شيء".to_string());
        }
        return Ok("png");
    }
    if lower.ends_with(".pdf") {
        let tail_start = bytes.len().saturating_sub(1024);
        let has_eof = bytes[tail_start..].windows(5).any(|w| w == b"%%EOF");
        if bytes.len() < 8 || &bytes[0..5] != b"%PDF-" || !has_eof {
            return Err("محتوى PDF غير صالح — لم يُكتب شيء".to_string());
        }
        return Ok("pdf");
    }
    Err("الحفظ الثنائي لملفات Excel ‏(.xlsx) أو PDF ‏(.pdf) أو صورة ‏(.png) فقط".to_string())
}

#[tauri::command]
fn kv_put(state: State<DbState>, gate: State<LicGateState>, store: String, id: String, data: String) -> Result<(), String> {
    check_store(&store)?;
    check_id(&id)?;
    check_data(&data)?;
    let mut conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    // R-072: licence gate decides before anything is written.
    let prepared = {
        let cache = gate.0.lock().map_err(|e| e.to_string())?;
        lic_prepare_writes(&conn, &cache, vec![AtomicOp { op: "put".to_string(), store, id, data: Some(data) }], true)?
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    lic_execute_prepared(&tx, &prepared)?;
    tx.commit().map_err(|e| e.to_string())?;
    lic_refresh_cache(&conn, &gate);
    Ok(())
}

#[tauri::command]
fn kv_delete(state: State<DbState>, gate: State<LicGateState>, store: String, id: String) -> Result<(), String> {
    check_store(&store)?;
    check_id(&id)?;
    let mut conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    let prepared = {
        let cache = gate.0.lock().map_err(|e| e.to_string())?;
        lic_prepare_writes(&conn, &cache, vec![AtomicOp { op: "delete".to_string(), store, id, data: None }], true)?
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    lic_execute_prepared(&tx, &prepared)?;
    tx.commit().map_err(|e| e.to_string())?;
    lic_refresh_cache(&conn, &gate);
    Ok(())
}

// R-085: إعدادات SQLite كانت تُهمَل (journal_mode يُقرأ نتيجة ويُرمى، وsynchronous لا يُضبط أبدًا).
// الآن تُضبط ويُقرأ ناتجها فعلًا، وتُرفض إن لم تُطبّق بدل أن تُفترض.
fn apply_pragmas(conn: &Connection) -> Result<String, String> {
    let mode: String = conn
        .query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if !mode.eq_ignore_ascii_case("wal") {
        return Err(format!(
            "تعذّر ضبط journal_mode=WAL — النمط الحالي: {}",
            mode
        ));
    }
    conn.pragma_update(None, "synchronous", "FULL")
        .map_err(|e| e.to_string())?;
    let sync: i64 = conn
        .query_row("PRAGMA synchronous", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if sync != 2 {
        return Err(format!("synchronous ليس FULL (القيمة: {})", sync));
    }
    // B1/NEW-D5: deleted rows are overwritten, not left readable in the freelist/WAL.
    conn.pragma_update(None, "secure_delete", "ON").map_err(|e| e.to_string())?;
    let sd: i64 = conn.query_row("PRAGMA secure_delete", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if sd != 1 { return Err(format!("secure_delete ليس ON (القيمة: {})", sd)); }
    conn.pragma_update(None, "foreign_keys", "ON").map_err(|e| e.to_string())?;
    conn.pragma_update(None, "busy_timeout", 5000).map_err(|e| e.to_string())?;
    Ok(mode)
}

// R-085: قراءة المخزن بترتيب محدّد. بلا ORDER BY كان ترتيب الصفوف يعتمد على الخطة، فلا يضمن أحد
// أن نفس الاستعلام يُرجع نفس الترتيب مرتين.
fn kv_rows_ordered(conn: &Connection, store: &str) -> Result<Vec<String>, String> {
    // Band C (RK03): refuse from the aggregate BEFORE loading rows into
    // memory — the old loop allocated up to the 256MiB cap, then failed.
    let total_bytes: i64 = conn.query_row(
        "SELECT COALESCE(SUM(length(CAST(data AS BLOB))),0) FROM kv_store WHERE store = ?1",
        params![store], |r| r.get(0)).map_err(|e| e.to_string())?;
    check_total_bytes("حجم بيانات المخزن المرجعة", total_bytes.max(0) as usize, MAX_TOTAL_BYTES)?;
    let mut stmt = conn
        .prepare("SELECT data FROM kv_store WHERE store = ?1 ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![store], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out: Vec<String> = Vec::new();
    let mut total = 0usize;
    for r in rows {
        let v = r.map_err(|e| e.to_string())?;
        total += v.len();
        check_total_bytes("حجم بيانات المخزن المرجعة", total, MAX_TOTAL_BYTES)?;
        out.push(v);
    }
    Ok(out)
}

#[tauri::command]
async fn kv_get_all(state: State<'_, DbState>, store: String) -> Result<Vec<String>, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_get_all_blocking(db, store)).await.map_err(|e| e.to_string())?
}
fn kv_get_all_blocking(db: std::sync::Arc<Mutex<Connection>>, store: String) -> Result<Vec<String>, String> {
    let state = DbState(db);
    check_store(&store)?;
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_rows_ordered(&conn, &store)
}

// Band C (RK03): paged form of kv_get_all — keyset pages with a byte
// budget (same bounds as kv_raw_rows_page), so a store of any size is read
// in bounded pieces instead of one whole-store Vec. kv_get_all itself
// keeps its hard cap and now refuses before allocating (above).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct KvPage {
    rows: Vec<String>,
    next_after: Option<String>,
    done: bool,
}
fn kv_get_all_page_conn(conn: &Connection, store: &str, after_id: Option<&str>, limit: usize) -> Result<KvPage, String> {
    check_store(store)?;
    let limit = limit.clamp(1, MAX_PAGE_ROWS);
    let after = after_id.unwrap_or("");
    let mut stmt = conn.prepare(
        "SELECT id, data FROM kv_store WHERE store = ?1 AND id > ?2 ORDER BY id LIMIT ?3")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![store, after, (limit + 1) as i64], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }).map_err(|e| e.to_string())?;
    let mut out: Vec<String> = Vec::new();
    let mut total = 0usize;
    let mut more = false;
    let mut last_id: Option<String> = None;
    for r in rows {
        let (id, v) = r.map_err(|e| e.to_string())?;
        if out.len() >= limit || (!out.is_empty() && total + v.len() > MAX_PAGE_BYTES) { more = true; break; }
        total += v.len();
        last_id = Some(id);
        out.push(v);
    }
    Ok(KvPage { done: !more, next_after: if more { last_id } else { None }, rows: out })
}
#[tauri::command]
fn kv_get_all_page(state: State<DbState>, store: String, after_id: Option<String>, limit: usize) -> Result<KvPage, String> {
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_get_all_page_conn(&conn, &store, after_id.as_deref(), limit)
}

// B1/R-005: kv_clear removed — no UI caller, and a whole-store wipe must never be one invoke away.

#[tauri::command]
fn kv_count(state: State<DbState>, store: String) -> Result<i64, String> {
    check_store(&store)?;
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    conn.query_row(
        "SELECT COUNT(*) FROM kv_store WHERE store = ?1",
        params![store],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

// ══ note55: large-book performance ══
// The book stays one kv_store of JSON documents (import/export/backup and the
// accounting engine are untouched). What changes is only HOW list/search/
// balance reads reach it: SQLite extracts the few fields a list needs and
// returns one page, instead of shipping every invoice (with its items) over
// IPC for the frontend to parse, filter, sort and then show 20 rows.
// Expression indexes are additive and created idempotently at open; an older
// build simply ignores them, so there is no schema-version bump and no
// downgrade lock-out. Every expression is json_valid-guarded: one corrupt
// row must never make index creation (and therefore startup) fail.
// CI230: every json_extract/json_type on the raw data column carries its own
// CASE WHEN json_valid(data) guard. A WHERE json_valid(data) filter is NOT
// enough: SQLite evaluated json_type inside an OR branch on a corrupt row
// first and the whole aggregate died with "malformed JSON"
// (balance_totals_match_the_frontend_rules, cargo test 53/54).
fn jn(field: &str) -> String {
    format!("(CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.{}') AS REAL) END)", field)
}
fn jt(field: &str) -> String {
    format!("(CASE WHEN json_valid(data) THEN CAST(json_extract(data,'$.{}') AS TEXT) END)", field)
}
fn ensure_perf_indexes(conn: &Connection) -> Result<(), String> {
    // Derived generated columns: rebuildable access paths over the canonical
    // JSON, never a second source of truth and never exported. VIRTUAL, so
    // no data is duplicated except in the indexes below; an older build
    // ignores them (PRAGMA table_info still shows store/id/data only).
    let existing: Vec<String> = {
        let mut st = conn.prepare("PRAGMA table_xinfo(kv_store)").map_err(|e| e.to_string())?;
        let rows = st.query_map([], |r| r.get::<_, String>(1)).map_err(|e| e.to_string())?;
        let mut v = Vec::new();
        for r in rows { v.push(r.map_err(|e| e.to_string())?); }
        v
    };
    let gen_cols: &[(&str, &str, &str)] = &[
        ("doc_valid", "INTEGER", "json_valid(data)"),
        ("doc_num", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.num') END) AS REAL) END"),
        ("doc_docnum", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.docNum') END) AS REAL) END"),
        ("doc_date", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT) END"),
        ("doc_client", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.clientId') END) AS TEXT) END"),
        ("doc_delegate", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.delegateId') END) AS TEXT) END"),
        ("doc_ref", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.refNum') END) AS TEXT) END"),
        ("doc_client_name", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.clientName') END) AS TEXT) END"),
        ("doc_prefix", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.prefix') END) AS TEXT) END"),
        ("doc_route", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.route') END) AS TEXT) END"),
        ("doc_net", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.net') END) AS REAL) END"),
        ("doc_paid", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.paid') END) AS REAL) END"),
        ("doc_remain", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.remain') END) AS REAL) END"),
        ("doc_total", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.total') END) AS REAL) END"),
        ("doc_cash", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.cashRefunded') END) AS REAL) END"),
        ("doc_reason", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.reason') END) AS TEXT) END"),
        ("doc_manual_ref", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.manualInvoiceRef') END) AS TEXT) END"),
        ("doc_amount", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.amount') END) AS REAL) END"),
        ("doc_kind", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.kind') END) AS TEXT) END"),
        ("doc_opening_type", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.openingType') END) AS TEXT) END"),
        ("doc_legacy_unknown", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.legacyKindUnknown') END) AS TEXT) END"),
        ("doc_reversal_kind", "TEXT", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.reversalOrigKind') END) AS TEXT) END"),
        ("doc_created", "REAL", "CASE WHEN json_valid(data) THEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.createdAt') END) AS REAL) END")
    ];
    for (name, ty, expr) in gen_cols {
        if !existing.iter().any(|c| c == name) {
            conn.execute(
                &format!("ALTER TABLE kv_store ADD COLUMN {} {} GENERATED ALWAYS AS ({}) VIRTUAL", name, ty, expr),
                [],
            )
            .map_err(|e| format!("فشل إضافة عمود الأداء {}: {}", name, e))?;
        }
    }
    let idx: &[(&str, &str)] = &[
        ("idx_doc_inv_num3", "store, doc_valid, doc_num DESC"),
        ("idx_doc_inv_client3", "store, doc_valid, doc_client, doc_num DESC"),
        ("idx_doc_inv_date3", "store, doc_valid, doc_date, doc_num DESC"),
        ("idx_doc_inv_ref3", "store, doc_valid, doc_ref COLLATE NOCASE"),
        ("idx_doc_inv_search3", "store, doc_valid, doc_ref, doc_client_name, doc_prefix, doc_num, doc_client, doc_date, doc_delegate, doc_route, doc_net, doc_paid, doc_remain"),
        ("idx_doc_ret_date4", "store, doc_valid, doc_date DESC, doc_created DESC, doc_num DESC"),
        ("idx_doc_ret_client3", "store, doc_valid, doc_client, doc_date DESC"),
        ("idx_doc_ret_delegate3", "store, doc_valid, doc_delegate, doc_date DESC"),
        ("idx_doc_ret_search3", "store, doc_valid, doc_reason, doc_manual_ref, doc_num, doc_client, doc_delegate, doc_date, doc_route, doc_total, doc_cash"),
        ("idx_doc_num3", "store, doc_valid, doc_num"),
        ("idx_doc_store_date3", "store, doc_valid, doc_date"),
        ("idx_doc_docnum3", "store, doc_valid, doc_docnum"),
        ("idx_doc_balance215", "store, doc_valid, doc_date, doc_client, doc_net, doc_paid, doc_total, doc_cash, doc_amount, doc_kind"),
    ];
    for (name, cols) in idx {
        conn.execute(
            &format!("CREATE INDEX IF NOT EXISTS {} ON kv_store({})", name, cols),
            [],
        )
        .map_err(|e| format!("فشل إنشاء فهرس الأداء {}: {}", name, e))?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocPageReq {
    store: String,
    #[serde(default)]
    query: String,
    #[serde(default)]
    from: String,
    #[serde(default)]
    to: String,
    #[serde(default)]
    client_ids: Vec<String>,
    #[serde(default)]
    delegate_id: Option<String>,
    #[serde(default)]
    exact_ref: Option<String>,
    #[serde(default)]
    prefix: String,
    #[serde(default = "doc_page_default_limit")]
    limit: i64,
    #[serde(default)]
    offset: i64,
    // rikaz216: global search needs 3 rows, not the filtered total — counting
    // a substring like "1" scanned/sorted most of the book (259ms at 50k).
    #[serde(default)]
    skip_count: bool,
}
fn doc_page_default_limit() -> i64 { 20 }

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DocPage {
    rows: Vec<serde_json::Value>,
    total: i64,
    sum_total: f64,
}

fn like_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

// One page of invoice/return list fields + the filtered total (and, for
// returns, the filtered money total) in a single SQLite pass.
fn kv_doc_page_conn(conn: &Connection, req: &DocPageReq) -> Result<DocPage, String> {
    if req.store != "invoices" && req.store != "returns" {
        return Err("استعلام الصفحات للمستندات فقط (فواتير/مرتجعات)".to_string());
    }
    if req.query.chars().count() > 200 || req.client_ids.len() > 10_000 {
        return Err("طلب بحث أكبر من الحد المسموح".to_string());
    }
    let limit = req.limit.clamp(1, 500);
    let offset = req.offset.max(0);
    let mut where_sql = vec!["store = ?".to_string(), "doc_valid = 1".to_string()];
    let mut args: Vec<rusqlite::types::Value> = vec![req.store.clone().into()];
    if !req.from.is_empty() {
        where_sql.push("doc_date >= ?".to_string());
        args.push(req.from.clone().into());
    }
    if !req.to.is_empty() {
        where_sql.push("doc_date <= ?".to_string());
        args.push(req.to.clone().into());
    }
    if let Some(d) = &req.delegate_id {
        if !d.is_empty() {
            where_sql.push("doc_delegate = ?".to_string());
            args.push(d.clone().into());
        }
    }
    if let Some(r) = &req.exact_ref {
        where_sql.push("TRIM(COALESCE(doc_ref,'')) = ?".to_string());
        args.push(r.trim().to_string().into());
    }
    let q = req.query.trim().to_lowercase();
    if !q.is_empty() {
        let pat = format!("%{}%", like_escape(&q));
        let mut ors: Vec<String> = Vec::new();
        if req.store == "invoices" {
            ors.push("(COALESCE(NULLIF(doc_prefix,''),?) || '-' || COALESCE(CAST(doc_num AS TEXT),'')) LIKE ? ESCAPE '\\'".to_string());
            args.push(if req.prefix.is_empty() { "INV".to_string() } else { req.prefix.clone() }.into());
            args.push(pat.clone().into());
            ors.push("doc_ref LIKE ? ESCAPE '\\'".to_string());
            args.push(pat.clone().into());
            // snapshot name on the invoice itself (deleted-client invoices
            // were searchable by it in the old filter; keep that exact reach)
            ors.push("doc_client_name LIKE ? ESCAPE '\\'".to_string());
            args.push(pat.clone().into());
        } else {
            ors.push("COALESCE(CAST(doc_num AS TEXT),'') LIKE ? ESCAPE '\\'".to_string());
            args.push(pat.clone().into());
            ors.push("doc_reason LIKE ? ESCAPE '\\'".to_string());
            args.push(pat.clone().into());
            let qn: String = q.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
            ors.push("REPLACE(REPLACE(COALESCE(doc_manual_ref,''), ' ', ''), '-', '') LIKE ? ESCAPE '\\'".to_string());
            args.push(format!("%{}%", like_escape(&qn)).into());
        }
        if !req.client_ids.is_empty() {
            let marks = vec!["?"; req.client_ids.len()].join(",");
            ors.push(format!("doc_client IN ({})", marks));
            for id in &req.client_ids {
                args.push(id.clone().into());
            }
        }
        where_sql.push(format!("({})", ors.join(" OR ")));
    } else if !req.client_ids.is_empty() {
        let marks = vec!["?"; req.client_ids.len()].join(",");
        where_sql.push(format!("doc_client IN ({})", marks));
        for id in &req.client_ids {
            args.push(id.clone().into());
        }
    }
    // CAST AS REAL on numeric fields: a whole value in a REAL generated
    // column can return from its index with INTEGER storage class
    // (1050 instead of 1050.0); the cast pins the JSON number type.
    let fields: Vec<(&str, &str)> = if req.store == "invoices" {
        vec![
            ("num", "CAST(doc_num AS REAL)"), ("refNum", "doc_ref"), ("date", "doc_date"),
            ("clientId", "doc_client"), ("delegateId", "doc_delegate"),
            ("route", "doc_route"), ("prefix", "doc_prefix"),
            ("net", "CAST(doc_net AS REAL)"), ("paid", "CAST(doc_paid AS REAL)"), ("remain", "CAST(doc_remain AS REAL)"),
        ]
    } else {
        vec![
            ("num", "CAST(doc_num AS REAL)"), ("date", "doc_date"),
            ("clientId", "doc_client"), ("delegateId", "doc_delegate"),
            ("route", "doc_route"), ("total", "CAST(doc_total AS REAL)"),
            ("cashRefunded", "CAST(doc_cash AS REAL)"), ("reason", "doc_reason"),
            ("manualInvoiceRef", "doc_manual_ref"),
        ]
    };
    let select_fields = fields
        .iter()
        .map(|(name, expr)| format!("{} AS {}", expr, name))
        .collect::<Vec<_>>()
        .join(", ");
    // Count/sum and page are separate queries: a window COUNT(*) OVER ()
    // forced field extraction for every matched row before LIMIT, which
    // made a 20-row page scan the whole book. The count rides the narrowest
    // index; the page rides the ordering index and extracts 20 rows.
    // Pin the index that matches the strongest filter, so the planner never
    // walks the ordering index across the whole book to find one client.
    let indexed_by = if req.exact_ref.is_some() {
        " INDEXED BY idx_doc_inv_ref3"
    } else if !q.is_empty() {
        // rikaz216 capped search (skip_count): measured on 53,571 invoices —
        // ordering-index page 1ms dense '1' but 218ms rare (full scan);
        // search-index page 63ms/23ms. Typing passes through rare
        // prefixes: keep search index, only skip the COUNT scan.
        // substring search scans the covering search index, never the data
        if req.store == "invoices" { " INDEXED BY idx_doc_inv_search3" } else { " INDEXED BY idx_doc_ret_search3" }
    } else if req.client_ids.len() == 1 && req.store == "invoices" {
        " INDEXED BY idx_doc_inv_client3"
    } else if req.client_ids.len() == 1 {
        " INDEXED BY idx_doc_ret_client3"
    } else if req.delegate_id.as_deref().map(|d| !d.is_empty()).unwrap_or(false) && req.store == "returns" {
        " INDEXED BY idx_doc_ret_delegate3"
    } else if !req.from.is_empty() || !req.to.is_empty() {
        if req.store == "invoices" { " INDEXED BY idx_doc_inv_date3" } else { " INDEXED BY idx_doc_ret_date4" }
    } else if req.store == "invoices" {
        " INDEXED BY idx_doc_inv_num3"
    } else {
        " INDEXED BY idx_doc_ret_date4"
    };
    let sum_col = if req.store == "returns" {
        "COALESCE(SUM(COALESCE(doc_total,0)),0)".to_string()
    } else {
        "0".to_string()
    };
    let count_sql = format!(
        "SELECT COUNT(*), {} FROM kv_store{} WHERE {}",
        sum_col,
        indexed_by,
        where_sql.join(" AND ")
    );
    let (total, sum_total): (i64, f64) = if req.skip_count {
        (-1, 0.0) // rikaz216: total not counted; caller must not display it
    } else {
        conn.query_row(&count_sql, rusqlite::params_from_iter(args.iter()), |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(|e| e.to_string())?
    };
    let order = if req.store == "invoices" {
        "doc_num DESC, id DESC"
    } else {
        "doc_date DESC, doc_created DESC, doc_num DESC, id DESC"
    };
    let sql = format!(
        "SELECT id, {} FROM kv_store{} WHERE {} ORDER BY {} LIMIT ? OFFSET ?",
        select_fields,
        indexed_by,
        where_sql.join(" AND "),
        order
    );
    args.push(limit.into());
    args.push(offset.into());
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let col_names: Vec<String> = stmt.column_names().into_iter().map(|s| s.to_string()).collect();
    let mut rows_iter = stmt
        .query(rusqlite::params_from_iter(args.iter()))
        .map_err(|e| e.to_string())?;
    let mut rows: Vec<serde_json::Value> = Vec::new();
    while let Some(row) = rows_iter.next().map_err(|e| e.to_string())? {
        let mut obj = serde_json::Map::new();
        for (i, name) in col_names.iter().enumerate() {
            let v: rusqlite::types::Value = row.get(i).map_err(|e| e.to_string())?;
            let jv = match v {
                rusqlite::types::Value::Null => serde_json::Value::Null,
                rusqlite::types::Value::Integer(n) => serde_json::json!(n),
                rusqlite::types::Value::Real(f) => serde_json::json!(f),
                rusqlite::types::Value::Text(s) => serde_json::json!(s),
                rusqlite::types::Value::Blob(_) => serde_json::Value::Null,
            };
            obj.insert(name.clone(), jv);
        }
        rows.push(serde_json::Value::Object(obj));
    }
    Ok(DocPage { rows, total, sum_total })
}

#[tauri::command]
async fn kv_doc_page(state: State<'_, DbState>, req: DocPageReq) -> Result<DocPage, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_doc_page_blocking(db, req)).await.map_err(|e| e.to_string())?
}
fn kv_doc_page_blocking(db: std::sync::Arc<Mutex<Connection>>, req: DocPageReq) -> Result<DocPage, String> {
    let state = DbState(db);
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_doc_page_conn(&conn, &req)
}

// Highest document number in a store, from the index — the free-number check
// used to load every document just to find the top number.
#[tauri::command]
fn kv_doc_max(state: State<DbState>, store: String, field: String) -> Result<f64, String> {
    check_store(&store)?;
    if field != "num" && field != "docNum" {
        return Err("حقل رقم مستند غير مسموح".to_string());
    }
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    let col = if field == "num" { "doc_num" } else { "doc_docnum" };
    let sql = format!(
        "SELECT COALESCE(MAX({}),0) FROM kv_store WHERE store = ?1 AND doc_valid = 1",
        col
    );
    conn.query_row(&sql, params![store], |r| r.get::<_, f64>(0))
        .map_err(|e| e.to_string())
}

// rikaz319 N6: highest trashed document number for a store, in SQLite —
// saving an invoice must not parse the whole 3-month trash in the WebView.
#[tauri::command]
fn kv_trash_doc_max(state: State<DbState>, store: String, field: String) -> Result<f64, String> {
    check_store(&store)?;
    if field != "num" && field != "docNum" {
        return Err("حقل رقم مستند غير مسموح".to_string());
    }
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    let path = if field == "num" { "$.doc.num" } else { "$.doc.docNum" };
    let legacy = if field == "num" { "$.invoice.num" } else { "$.invoice.docNum" };
    // rikaz319 certainty: legacy {invoice:{num}} rows and numeric-string
    // numbers still own their number — count both, integer values only.
    let sql = format!(
        "SELECT COALESCE(MAX(v),0) FROM ( \
           SELECT CAST(json_extract(data,'{p}') AS REAL) AS v FROM kv_store \
             WHERE store='trashInvoices' AND doc_valid=1 AND json_extract(data,'$.store')=?1 \
               AND ((json_type(data,'{p}')='integer') \
                 OR (json_type(data,'{p}')='text' AND trim(json_extract(data,'{p}')) GLOB '[0-9]*' \
                     AND trim(json_extract(data,'{p}')) NOT GLOB '*[^0-9]*')) \
           UNION ALL \
           SELECT CAST(json_extract(data,'{l}') AS REAL) FROM kv_store \
             WHERE store='trashInvoices' AND doc_valid=1 AND ?1='invoices' \
               AND ((json_type(data,'{l}')='integer') \
                 OR (json_type(data,'{l}')='text' AND trim(json_extract(data,'{l}')) GLOB '[0-9]*' \
                     AND trim(json_extract(data,'{l}')) NOT GLOB '*[^0-9]*')))",
        p = path, l = legacy
    );
    conn.query_row(&sql, params![store], |r| r.get::<_, f64>(0))
        .map_err(|e| e.to_string())
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BalanceRow {
    client_id: String,
    sales: f64,
    paid: f64,
    returns: f64,
    cash_refunded: f64,
    adjustments: f64,
    opening: f64,
}

// Per-client balance totals aggregated inside SQLite. This mirrors
// rebuildAllBalances exactly (retNet clamp, adjNet sign, standalone
// adjustments excluded, client openings only, per-record 2dp rounding);
// a corrupt row is skipped by json_valid, exactly as idbAll skipped it.
// B1 (rikaz207): every arm is bounded to a READABLE date <= today
// (norm_date_str = isoDate mirror: real calendar date, DD-MM-YYYY and
// Arabic digits read exactly, 2026-02-30 unreadable; the readable raw
// dates are materialised in rikaz_ok_dates, see fill_ok_dates). A future-dated
// settlement/collection is accepted with a warning at entry but must not
// move today's balance until its date arrives, and an unreadable-date
// document is named elsewhere, never silently counted here — the clients
// screen and the as-of-today statement must show the same figure.
fn kv_balance_totals_conn(conn: &Connection) -> Result<Vec<BalanceRow>, String> {
    // Shop-local today, matching the frontend acctToday() (device calendar).
    let today: String = conn
        .query_row("SELECT date('now','localtime')", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    kv_balance_totals_as_of(conn, &today)
}
fn kv_balance_totals_as_of(conn: &Connection, today: &str) -> Result<Vec<BalanceRow>, String> {
    // A malformed "today" refuses to the frontend ledger, never guesses.
    let today_ok: i64 = conn
        .query_row(
            "SELECT ?1 GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(?1) = ?1",
            params![today],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if today_ok == 0 {
        return Err("تاريخ اليوم غير مقروء — الحساب الأصلي في الواجهة".to_string());
    }
    fill_ok_dates(
        conn,
        &["invoices", "returns", "adjustments", "collections", "openings"],
        Some(today),
    )?;
    let dated = "EXISTS(SELECT 1 FROM rikaz_ok_dates WHERE raw =                  CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT))";
    // note57: CAST AS REAL reads a string amount "1,234.56" as 1 and Arabic
    // digits as 0, while the frontend n2 reads both exactly. Any amount
    // field that is present but not a JSON number refuses the aggregate;
    // rebuildAllBalances then falls back to the original computation —
    // speed never decides a balance.
    // Band C (PDF28): stop at the first bad row (EXISTS/LIMIT 1) instead of
    // counting every bad row in all five stores on every call.
    // B1: the refusal scan is bounded to the same readable-date window as
    // the arms below — a future/unreadable document with a string amount
    // does not move today's balance, so it must not force the fallback.
    let bad_sql = format!(
        "SELECT EXISTS(SELECT 1 FROM kv_store WHERE json_valid(data) AND {dated} AND ( \
           (store='invoices' AND ((CASE WHEN json_valid(data) THEN json_type(data,'$.net') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.net') END) IS NOT NULL \
                               OR (CASE WHEN json_valid(data) THEN json_type(data,'$.paid') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.paid') END) IS NOT NULL)) \
        OR (store='returns' AND ((CASE WHEN json_valid(data) THEN json_type(data,'$.total') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.total') END) IS NOT NULL \
                               OR (CASE WHEN json_valid(data) THEN json_type(data,'$.cashRefunded') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.cashRefunded') END) IS NOT NULL)) \
        OR (store IN ('adjustments','collections','openings') \
            AND (CASE WHEN json_valid(data) THEN json_type(data,'$.amount') END) NOT IN ('integer','real') AND (CASE WHEN json_valid(data) THEN json_type(data,'$.amount') END) IS NOT NULL)))",
        dated = dated);
    let bad: i64 = conn.query_row(&bad_sql, [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if bad > 0 {
        clear_ok_dates(conn);
        return Err("مبالغ غير رقمية في سجل على الأقل — الحساب الأصلي في الواجهة".to_string());
    }
    // rikaz215: generated columns when present (same CAST semantics; bad
    // non-numeric amounts already refused above), JSON extract fallback.
    let has_gen: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_xinfo('kv_store') WHERE name='doc_amount')",
        [], |r| r.get::<_, i64>(0)).map(|v| v != 0).unwrap_or(false);
    let money = |field: &str| -> String {
        if has_gen {
            let col = match field { "net" => "doc_net", "paid" => "doc_paid",
                "total" => "doc_total", "cashRefunded" => "doc_cash",
                "amount" => "doc_amount", _ => "" };
            if !col.is_empty() { return format!("ROUND(COALESCE({},0),2)", col); }
        }
        format!("ROUND(COALESCE({},0),2)", jn(field))
    };
    let ret_net = format!(
        "(CASE WHEN {t} >= 0 THEN {t} - MIN(MAX({c},0),{t}) ELSE {t} - MAX(MIN({c},0),{t}) END)",
        t = money("total"),
        c = money("cashRefunded")
    );
    // RK06: mirror adjNet exactly — unknown kind / unknown reversal origin
    // / legacyKindUnknown moves no balance, never invented as deduct.
    let adj_net = format!(
        "(CASE WHEN {lk} = '1' THEN 0 \
          WHEN {k} = 'reversal' THEN (CASE WHEN {rk} = 'increase' THEN -{v} WHEN {rk} IN ('deduct','discount') THEN {v} ELSE 0 END) \
          WHEN {k} = 'increase' THEN -{v} WHEN {k} IN ('deduct','discount') THEN {v} ELSE 0 END)",
        lk = jt("legacyKindUnknown"),
        k = jt("kind"),
        rk = jt("reversalOrigKind"),
        v = money("amount")
    );
    let cid = jt("clientId");
    let sql = format!(
        "SELECT client_id, SUM(sales), SUM(paid), SUM(returns), SUM(cash), SUM(adjustments), SUM(opening) FROM ( \
           SELECT {cid} AS client_id, SUM({net}) AS sales, SUM({paid}) AS paid, 0 AS returns, 0 AS cash, 0 AS adjustments, 0 AS opening \
             FROM kv_store WHERE store='invoices' AND json_valid(data) AND {dated} GROUP BY {cid} \
           UNION ALL \
           SELECT {cid}, 0, 0, SUM(ROUND({ret_net},2)), SUM({cash}), 0, 0 \
             FROM kv_store WHERE store='returns' AND json_valid(data) AND {dated} GROUP BY {cid} \
           UNION ALL \
           SELECT {cid}, 0, 0, 0, 0, SUM(ROUND({adj_net},2)), 0 \
             FROM kv_store WHERE store='adjustments' AND json_valid(data) AND {dated} AND {cid} IS NOT NULL AND {cid} <> '' GROUP BY {cid} \
           UNION ALL \
           SELECT {cid}, 0, SUM({amount}), 0, 0, 0, 0 \
             FROM kv_store WHERE store='collections' AND json_valid(data) AND {dated} GROUP BY {cid} \
           UNION ALL \
           SELECT {cid}, 0, 0, 0, 0, 0, SUM({amount}) \
             FROM kv_store WHERE store='openings' AND json_valid(data) AND {dated} AND {otype} = 'client' GROUP BY {cid} \
         ) GROUP BY client_id",
        cid = cid,
        net = money("net"),
        paid = money("paid"),
        cash = money("cashRefunded"),
        amount = money("amount"),
        otype = jt("openingType"),
        ret_net = ret_net,
        adj_net = adj_net,
        dated = dated,
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut iter = stmt.query([]).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = iter.next().map_err(|e| e.to_string())? {
        let client_id: Option<String> = row.get(0).map_err(|e| e.to_string())?;
        out.push(BalanceRow {
            client_id: client_id.unwrap_or_default(),
            sales: row.get::<_, Option<f64>>(1).map_err(|e| e.to_string())?.unwrap_or(0.0),
            paid: row.get::<_, Option<f64>>(2).map_err(|e| e.to_string())?.unwrap_or(0.0),
            returns: row.get::<_, Option<f64>>(3).map_err(|e| e.to_string())?.unwrap_or(0.0),
            cash_refunded: row.get::<_, Option<f64>>(4).map_err(|e| e.to_string())?.unwrap_or(0.0),
            adjustments: row.get::<_, Option<f64>>(5).map_err(|e| e.to_string())?.unwrap_or(0.0),
            opening: row.get::<_, Option<f64>>(6).map_err(|e| e.to_string())?.unwrap_or(0.0),
        });
    }
    drop(iter);
    drop(stmt);
    clear_ok_dates(conn);
    Ok(out)
}

#[tauri::command]
async fn kv_balance_totals(state: State<'_, DbState>) -> Result<Vec<BalanceRow>, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_balance_totals_blocking(db)).await.map_err(|e| e.to_string())?
}
fn kv_balance_totals_blocking(db: std::sync::Arc<Mutex<Connection>>) -> Result<Vec<BalanceRow>, String> {
    let state = DbState(db);
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_balance_totals_conn(&conn)
}

// ── 1.3.38 startup/scale: dashboard + stock aggregates inside SQLite ──────
// The dashboard and the derived-stock refresh used to load the WHOLE book
// (every invoice/return JSON) into the WebView on every open, so opening
// time and memory grew with invoice count. These aggregates mirror the
// frontend ledgers exactly (same retNet clamp, adjNet sign, per-record 2dp
// rounding, invalid-date and no-client exclusions) and REFUSE — falling
// back to the original frontend computation — whenever a value the SQL
// cannot read exactly is present (string amounts, Arabic-digit ids, …).
// Speed never decides a figure.
// isoDate() mirror in Rust: trim, Arabic-Indic (٠-٩) and Extended
// Arabic-Indic (۰-۹) digits read exactly, YYYY-MM-DD or DD-MM-YYYY with a
// real calendar date (2026-02-30 unreadable; years below 0100 unreadable,
// matching JS Date.UTC's 1900-offset rejection in isoDate).
fn norm_date_str(raw: &str) -> Option<String> {
    let t: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '٠'..='٩' => char::from_digit(c as u32 - 0x660, 10).unwrap_or(c),
            '۰'..='۹' => char::from_digit(c as u32 - 0x6f0, 10).unwrap_or(c),
            _ => c,
        })
        .collect();
    let b = t.as_bytes();
    if b.len() != 10 {
        return None;
    }
    let digits = |idx: &[usize]| -> Option<u32> {
        let mut v: u32 = 0;
        for &i in idx {
            if !b[i].is_ascii_digit() {
                return None;
            }
            v = v * 10 + (b[i] - b'0') as u32;
        }
        Some(v)
    };
    let (y, m, d) = if b[4] == b'-' && b[7] == b'-' {
        (digits(&[0, 1, 2, 3])?, digits(&[5, 6])?, digits(&[8, 9])?)
    } else if b[2] == b'-' && b[5] == b'-' {
        (digits(&[6, 7, 8, 9])?, digits(&[3, 4])?, digits(&[0, 1])?)
    } else {
        return None;
    };
    if y < 100 || !(1..=12).contains(&m) {
        return None;
    }
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        [(m - 1) as usize];
    if d < 1 || d > dim {
        return None;
    }
    Some(format!("{:04}-{:02}-{:02}", y, m, d))
}
// Readable-date set for the aggregates, materialised once per call into a
// connection-local temp table keyed by the RAW date text exactly as stored
// (doc_date is the raw $.date text; padded/DD-MM-YYYY/Arabic forms keep
// their raw form as the key, the normalised ISO beside it). Distinct raw
// dates are bounded by calendar days, not by invoice count, so this stays
// flat as the book grows — and it avoids a giant SQL normalisation
// expression, which overflowed SQLite's parser stack when repeated across
// the five balance arms (rikaz207, measured). Callers clear first, so a
// leftover from an errored call can never leak into the next aggregate;
// all callers run under the same connection lock.
fn fill_ok_dates(conn: &Connection, stores: &[&str], max_norm: Option<&str>) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS rikaz_ok_dates(raw TEXT PRIMARY KEY, norm TEXT NOT NULL); \
         DELETE FROM rikaz_ok_dates;",
    )
    .map_err(|e| e.to_string())?;
    let marks = vec!["?"; stores.len()].join(",");
    let sql = format!(
        "SELECT DISTINCT CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT) \
         FROM kv_store WHERE store IN ({}) AND json_valid(data)",
        marks
    );
    let raws: Vec<String> = {
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let mut q = stmt
            .query(rusqlite::params_from_iter(stores.iter()))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            if let Some(raw) = row.get::<_, Option<String>>(0).map_err(|e| e.to_string())? {
                out.push(raw);
            }
        }
        out
    };
    let mut stmt = conn
        .prepare("INSERT OR IGNORE INTO rikaz_ok_dates(raw, norm) VALUES(?1, ?2)")
        .map_err(|e| e.to_string())?;
    for raw in &raws {
        if let Some(norm) = norm_date_str(raw) {
            if max_norm.map_or(true, |max| norm.as_str() <= max) {
                stmt.execute(params![raw, norm]).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}
fn clear_ok_dates(conn: &Connection) {
    let _ = conn.execute_batch("DELETE FROM rikaz_ok_dates;");
}
fn sql_money(field: &str) -> String {
    format!("ROUND(COALESCE(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{}') END) AS REAL),0),2)", field)
}
fn sql_ret_net() -> String {
    format!(
        "(CASE WHEN {t} >= 0 THEN {t} - MIN(MAX({c},0),{t}) ELSE {t} - MAX(MIN({c},0),{t}) END)",
        t = sql_money("total"),
        c = sql_money("cashRefunded")
    )
}
fn sql_adj_net() -> String {
    // RK06: mirror adjNet exactly — unknown kind moves no balance.
    format!(
        "(CASE WHEN {lk} = '1' THEN 0 \
          WHEN {k} = 'reversal' THEN (CASE WHEN {rk} = 'increase' THEN -{v} WHEN {rk} IN ('deduct','discount') THEN {v} ELSE 0 END) \
          WHEN {k} = 'increase' THEN -{v} WHEN {k} IN ('deduct','discount') THEN {v} ELSE 0 END)",
        lk = jt("legacyKindUnknown"),
        k = jt("kind"),
        rk = jt("reversalOrigKind"),
        v = sql_money("amount")
    )
}
// Refuse the aggregate when any named field is present but not a JSON
// number (the frontend n2 reads string/Arabic-digit amounts exactly; SQL
// CAST would not), or an id is text SQL cannot key identically to acctKey.
fn refuse_non_numeric(conn: &Connection, checks: &[(&str, &[&str])]) -> Result<(), String> {
    refuse_non_numeric_window(conn, checks, None)
}
// Band C (PDF28): one combined EXISTS/LIMIT-1 scan per store (was one full
// COUNT scan per field), optionally bounded to a doc_date window when the
// aggregate it guards only reads that window.
fn refuse_non_numeric_window(
    conn: &Connection,
    checks: &[(&str, &[&str])],
    window: Option<(&str, &str)>,
) -> Result<(), String> {
    for (store, fields) in checks {
        let conds: Vec<String> = fields
            .iter()
            .map(|f| format!(
                "((CASE WHEN json_valid(data) THEN json_type(data,'$.{f}') END) IS NOT NULL AND (CASE WHEN json_valid(data) THEN json_type(data,'$.{f}') END) NOT IN ('integer','real'))",
                f = f
            ))
            .collect();
        let (sql, bad) = match window {
            Some((from, to)) => {
                let sql = format!(
                    "SELECT EXISTS(SELECT 1 FROM kv_store WHERE store=?1 AND doc_valid=1 \
                     AND doc_date>=?2 AND doc_date<=?3 AND ({}))",
                    conds.join(" OR ")
                );
                let bad: i64 = conn
                    .query_row(&sql, params![store, from, to], |r| r.get(0))
                    .map_err(|e| e.to_string())?;
                (sql, bad)
            }
            None => {
                let sql = format!(
                    "SELECT EXISTS(SELECT 1 FROM kv_store WHERE store=?1 AND json_valid(data) AND ({}))",
                    conds.join(" OR ")
                );
                let bad: i64 = conn
                    .query_row(&sql, params![store], |r| r.get(0))
                    .map_err(|e| e.to_string())?;
                (sql, bad)
            }
        };
        let _ = sql;
        if bad > 0 {
            return Err(format!(
                "قيم غير رقمية في {}.{} — الحساب الأصلي في الواجهة",
                store,
                fields.join("/")
            ));
        }
    }
    Ok(())
}
fn refuse_odd_ids(conn: &Connection, checks: &[(&str, &str)]) -> Result<(), String> {
    for (store, f) in checks {
        // acctKey normalises "001"→1 and Arabic digits; SQL text keys do
        // not. Canonical digit text and plain ASCII ids key identically.
        let sql = format!(
            "SELECT COUNT(*) FROM kv_store WHERE store=?1 AND json_valid(data) \
             AND (CASE WHEN json_valid(data) THEN json_type(data,'$.{f}') END)='text' \
             AND CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS TEXT) <> '' \
             AND (CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS TEXT) GLOB '*[^A-Za-z0-9._-]*' \
                  OR (CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS TEXT) NOT GLOB '*[^0-9]*' \
                      AND CAST(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS INTEGER) AS TEXT) \
                          <> CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS TEXT)))",
            f = f
        );
        let bad: i64 = conn
            .query_row(&format!("SELECT EXISTS({})", sql.replace("SELECT COUNT(*)", "SELECT 1")), params![store], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if bad > 0 {
            return Err(format!("معرّفات قديمة في {}.{} — الحساب الأصلي في الواجهة", store, f));
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DashboardReq {
    today: String,
    days: Vec<String>,
    month_start: String,
    #[serde(default)]
    frozen_client_ids: Vec<String>,
}
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardOut {
    sales: f64,
    paid_on_invoices: f64,
    collections: f64,
    paid: f64,
    count: i64,
    returns_gross: f64,
    ret_deducted: f64,
    cash_refund: f64,
    frozen_today: Vec<serde_json::Value>,
    series: Vec<serde_json::Value>,
    top_products: Vec<serde_json::Value>,
}
fn kv_dashboard_conn(conn: &Connection, req: &DashboardReq) -> Result<DashboardOut, String> {
    // Only the visible window can affect these figures; refusal checks are
    // scoped to it (via the doc_date index) so cost stays flat as the book
    // grows. A non-ISO date in the window refuses to the frontend ledger,
    // which reads DD-MM-YYYY exactly.
    let from = req.days.first().cloned().unwrap_or_else(|| req.today.clone());
    let from = if req.month_start < from { req.month_start.clone() } else { from };
    // Band C (PDF28) + Item28 (rikaz207): the odd-date refusal is bounded
    // to the SAME window [from, today] as the non-numeric check below and
    // names its store. Distinct (store, doc_date) pairs are judged in Rust
    // by norm_date_str (the isoDate mirror) — distinct dates are bounded
    // by calendar days, not invoice count, and GROUP BY rides
    // idx_doc_store_date3 (store, doc_valid, doc_date). An odd date only
    // refuses when it can change a figure in the visible window:
    //  (a) raw doc_date text inside the window but not exactly a real ISO
    //      date (2026-12-1x, padded, DD-MM-YYYY sorting in) — aggregates
    //      compare doc_date text directly, isoDate() excludes/normalises; or
    //  (b) isoDate()-readable (DD-MM-YYYY, Arabic digits, padded) whose
    //      normalised date is inside the window while raw text differs —
    //      the frontend counts it, doc_date equality would not.
    // Ancient/future/unreadable odd dates are excluded by both sides
    // identically and no longer refuse the Rust path for the whole book.
    {
        let mut stmt = conn
            .prepare(
                "SELECT store, doc_date FROM kv_store \
                 WHERE store IN ('invoices','returns','collections','adjustments','openings') \
                   AND doc_valid=1 AND doc_date IS NOT NULL \
                 GROUP BY store, doc_date",
            )
            .map_err(|e| e.to_string())?;
        let mut q = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            let store: String = row.get(0).map_err(|e| e.to_string())?;
            let raw: String = row.get(1).map_err(|e| e.to_string())?;
            let norm = norm_date_str(&raw);
            let raw_in_window = raw.as_str() >= from.as_str() && raw.as_str() <= req.today.as_str();
            let norm_in_window = norm
                .as_deref()
                .map_or(false, |n| n >= from.as_str() && n <= req.today.as_str());
            if (raw_in_window && norm.as_deref() != Some(raw.as_str()))
                || (norm_in_window && norm.as_deref() != Some(raw.as_str()))
            {
                return Err(format!(
                    "تواريخ قديمة الصيغة في {} — الحساب الأصلي في الواجهة",
                    store
                ));
            }
        }
    }
    for (store, fields) in [
        ("invoices", &["net", "paid"][..]),
        ("returns", &["total", "cashRefunded"][..]),
        ("collections", &["amount"][..]),
        ("adjustments", &["amount"][..]),
        ("openings", &["amount"][..]),
    ] {
        let mut conds: Vec<String> = fields
            .iter()
            .map(|f| format!(
                "(((CASE WHEN json_valid(data) THEN json_type(data,'$.{f}') END) IS NOT NULL AND (CASE WHEN json_valid(data) THEN json_type(data,'$.{f}') END) NOT IN ('integer','real')) \
                  OR ((CASE WHEN json_valid(data) THEN json_type(data,'$.{f}') END) IN ('integer','real') \
                      AND ABS(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS REAL) \
                              - ROUND(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.{f}') END) AS REAL),2)) > 0.000000001))",
                f = f
            ))
            .collect();
        conds.push(
            "((CASE WHEN json_valid(data) THEN json_type(data,'$.clientId') END)='text'               AND CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.clientId') END) AS TEXT) <> ''               AND CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.clientId') END) AS TEXT) GLOB '*[^A-Za-z0-9._-]*')"
                .to_string(),
        );
        let sql = format!(
            "SELECT EXISTS(SELECT 1 FROM kv_store WHERE store=?1 AND doc_valid=1 \
               AND doc_date>=?2 AND doc_date<=?3 AND ({}))",
            conds.join(" OR ")
        );
        let bad: i64 = conn
            .query_row(&sql, params![store, from, req.today], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if bad > 0 {
            return Err(format!(
                "قيم قديمة غير رقمية في {} — الحساب الأصلي في الواجهة",
                store
            ));
        }
    }
    let d = "doc_date".to_string();
    let cid = jt("clientId");
    let has_client = format!("({} IS NOT NULL AND {} <> '')", cid, cid);
    let one = |sql: &str, args: &[&str]| -> Result<Vec<f64>, String> {
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let mut q = stmt
            .query(rusqlite::params_from_iter(args.iter()))
            .map_err(|e| e.to_string())?;
        match q.next().map_err(|e| e.to_string())? {
            Some(row) => {
                let mut out = Vec::new();
                let mut i = 0;
                loop {
                    match row.get::<_, Option<f64>>(i) {
                        Ok(v) => out.push(v.unwrap_or(0.0)),
                        Err(_) => break,
                    }
                    i += 1;
                }
                Ok(out)
            }
            None => Ok(vec![]),
        }
    };
    // Today totals: acctClientLedger({from:today,to:today,bl:'history'}).total
    let inv = one(
        &format!(
            "SELECT COALESCE(SUM({net}),0), COALESCE(SUM({paid}),0), \
                    COALESCE(SUM(CASE WHEN {kind}='reversal' THEN -1 ELSE 1 END),0) \
             FROM kv_store WHERE store='invoices' AND json_valid(data) AND {d}=?1 AND {hc}",
            net = sql_money("net"), paid = sql_money("paid"), kind = jt("kind"), d = d, hc = has_client
        ),
        &[&req.today],
    )?;
    let ret = one(
        &format!(
            "SELECT COALESCE(SUM({total}),0), COALESCE(SUM(ROUND({rn},2)),0), COALESCE(SUM({cash}),0) \
             FROM kv_store WHERE store='returns' AND json_valid(data) AND {d}=?1 AND {hc}",
            total = sql_money("total"), rn = sql_ret_net(), cash = sql_money("cashRefunded"), d = d, hc = has_client
        ),
        &[&req.today],
    )?;
    let col = one(
        &format!(
            "SELECT COALESCE(SUM({amount}),0) FROM kv_store \
             WHERE store='collections' AND json_valid(data) AND {d}=?1 AND {hc}",
            amount = sql_money("amount"), d = d, hc = has_client
        ),
        &[&req.today],
    )?;
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    // Frozen movement today per client (all document types, ledger rules).
    let mut frozen_today: Vec<serde_json::Value> = Vec::new();
    if !req.frozen_client_ids.is_empty() {
        let marks = vec!["?"; req.frozen_client_ids.len()].join(",");
        let sql = format!(
            "SELECT client_id, SUM(mv), SUM(dc) FROM ( \
               SELECT {cid} AS client_id, SUM({net}-{paid}) AS mv, COUNT(*) AS dc FROM kv_store \
                 WHERE store='invoices' AND json_valid(data) AND {d}=?1 AND {cid} IN ({marks}) GROUP BY {cid} \
               UNION ALL \
               SELECT {cid}, SUM(-ROUND({rn},2)), COUNT(*) FROM kv_store \
                 WHERE store='returns' AND json_valid(data) AND {d}=?1 AND {cid} IN ({marks}) GROUP BY {cid} \
               UNION ALL \
               SELECT {cid}, SUM(-{amount}), COUNT(*) FROM kv_store \
                 WHERE store='collections' AND json_valid(data) AND {d}=?1 AND {cid} IN ({marks}) GROUP BY {cid} \
               UNION ALL \
               SELECT {cid}, SUM(-ROUND({an},2)), COUNT(*) FROM kv_store \
                 WHERE store='adjustments' AND json_valid(data) AND {d}=?1 AND {cid} IN ({marks}) GROUP BY {cid} \
               UNION ALL \
               SELECT {cid}, SUM({amount}), COUNT(*) FROM kv_store \
                 WHERE store='openings' AND json_valid(data) AND {otype}='client' AND {d}=?1 AND {cid} IN ({marks}) GROUP BY {cid} \
             ) GROUP BY client_id",
            cid = cid, net = sql_money("net"), paid = sql_money("paid"), rn = sql_ret_net(),
            amount = sql_money("amount"), an = sql_adj_net(), otype = jt("openingType"),
            d = d, marks = marks
        );
        // ?1 is today in every branch; the IN marks follow positionally.
        // SQLite numbers ?1 once, so bind today first then each frozen id
        // once per branch occurrence — rebuild with explicit numbering.
        let mut numbered = String::new();
        let mut rest = sql.as_str();
        let mut n = 1usize;
        // first ?1 stays ?1; each bare ? becomes ?2.. in order
        while let Some(pos) = rest.find('?') {
            numbered.push_str(&rest[..pos]);
            if rest[pos..].starts_with("?1") {
                numbered.push_str("?1");
                rest = &rest[pos + 2..];
            } else {
                n += 1;
                numbered.push_str(&format!("?{}", n));
                rest = &rest[pos + 1..];
            }
        }
        numbered.push_str(rest);
        let mut args: Vec<rusqlite::types::Value> = vec![req.today.clone().into()];
        for _ in 0..5 {
            for id in &req.frozen_client_ids {
                args.push(id.clone().into());
            }
        }
        let mut stmt = conn.prepare(&numbered).map_err(|e| e.to_string())?;
        let mut q = stmt
            .query(rusqlite::params_from_iter(args.iter()))
            .map_err(|e| e.to_string())?;
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            let client_id: Option<String> = row.get(0).map_err(|e| e.to_string())?;
            let mv: Option<f64> = row.get(1).map_err(|e| e.to_string())?;
            let dc: Option<i64> = row.get(2).map_err(|e| e.to_string())?;
            if dc.unwrap_or(0) > 0 {
                frozen_today.push(serde_json::json!({
                    "clientId": client_id.unwrap_or_default(),
                    "movement": r2(mv.unwrap_or(0.0)),
                    "docCount": dc.unwrap_or(0),
                }));
            }
        }
    }
    // 7-day series: acctDashSeries (all invoices/returns, client or not).
    let mut series: Vec<serde_json::Value> = Vec::new();
    for day in &req.days {
        let s = one(
            &format!(
                "SELECT COALESCE(SUM({net}),0) FROM kv_store \
                 WHERE store='invoices' AND json_valid(data) AND {d}=?1",
                net = sql_money("net"), d = d
            ),
            &[day],
        )?;
        let r = one(
            &format!(
                "SELECT COALESCE(SUM({total}),0) FROM kv_store \
                 WHERE store='returns' AND json_valid(data) AND {d}=?1",
                total = sql_money("total"), d = d
            ),
            &[day],
        )?;
        let sales = r2(s.first().copied().unwrap_or(0.0));
        let rets = r2(r.first().copied().unwrap_or(0.0));
        series.push(serde_json::json!({
            "day": day, "sales": sales, "returnsGross": rets,
            "netSales": r2(sales - rets),
        }));
    }
    // Top products this month: acctProductLedger rows with lines.
    refuse_non_numeric_window(
        conn,
        &[("invoices", &["net"]), ("returns", &["total"])],
        Some((&req.month_start, &req.today)),
    )?;
    let bad_lines: i64 = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM kv_store, json_each((CASE WHEN json_valid(kv_store.data) THEN (CASE WHEN json_type(kv_store.data,'$.items')='array' THEN kv_store.data ELSE '{\"items\":[]}' END) ELSE '{\"items\":[]}' END),'$.items') AS it \
         WHERE kv_store.store IN ('invoices','returns') AND json_valid(kv_store.data) \
           AND kv_store.doc_date >= ?1 AND kv_store.doc_date <= ?2 \
           AND (CASE WHEN json_valid(kv_store.data) THEN json_type(kv_store.data,'$.items') END)='array' \
           AND (((json_type(it.value,'$.qty') IS NOT NULL AND json_type(it.value,'$.qty') NOT IN ('integer','real')) OR (json_type(it.value,'$.qty') IN ('integer','real') AND ABS(CAST(json_extract(it.value,'$.qty') AS REAL)-ROUND(CAST(json_extract(it.value,'$.qty') AS REAL),2))>0.000000001) OR (json_type(it.value,'$.prodId')='text' AND CAST(json_extract(it.value,'$.prodId') AS TEXT) GLOB '*[^A-Za-z0-9._-]*')) \
             OR (json_type(it.value,'$.price') IS NOT NULL AND json_type(it.value,'$.price') NOT IN ('integer','real')) \
             OR (json_type(it.value,'$.total') IS NOT NULL AND json_type(it.value,'$.total') NOT IN ('integer','real')) \
             OR (json_type(it.value,'$.qty') IN ('integer','real') AND ABS(CAST(json_extract(it.value,'$.qty') AS REAL)-ROUND(CAST(json_extract(it.value,'$.qty') AS REAL),2))>0.000000001) OR (json_type(it.value,'$.prodId')='text' \
                 AND CAST(json_extract(it.value,'$.prodId') AS TEXT) <> '' \
                 AND CAST(json_extract(it.value,'$.prodId') AS TEXT) GLOB '*[^A-Za-z0-9._-]*')))",
        params![req.month_start, req.today], |r| r.get(0)).map_err(|e| e.to_string())?;
    if bad_lines > 0 {
        return Err("بنود غير رقمية — الحساب الأصلي في الواجهة".to_string());
    }
    let line_val = "ROUND(COALESCE(CAST(json_extract(it.value,'$.total') AS REAL), \
                    ROUND(COALESCE(CAST(json_extract(it.value,'$.qty') AS REAL),0),2) * \
                    ROUND(COALESCE(CAST(json_extract(it.value,'$.price') AS REAL),0),2)),2)";
    let line_qty = "ROUND(COALESCE(CAST(json_extract(it.value,'$.qty') AS REAL),0),2)";
    let prod_key = "COALESCE(NULLIF(CAST(json_extract(it.value,'$.prodId') AS TEXT),''), \
                    'nocode:' || COALESCE(CAST(json_extract(it.value,'$.prodName') AS TEXT),'بلا اسم'))";
    let sql = format!(
        "SELECT key, MAX(prod_id), MAX(prod_name), MAX(item_type), \
                SUM(sold_qty), SUM(sold_val), SUM(ret_qty), SUM(ret_val), SUM(lines), SUM(ret_lines) FROM ( \
           SELECT {pk} AS key, CAST(json_extract(it.value,'$.prodId') AS TEXT) AS prod_id, \
                  CAST(json_extract(it.value,'$.prodName') AS TEXT) AS prod_name, \
                  CAST(json_extract(it.value,'$.itemType') AS TEXT) AS item_type, \
                  SUM({lq}) AS sold_qty, SUM({lv}) AS sold_val, 0 AS ret_qty, 0 AS ret_val, \
                  COUNT(*) AS lines, 0 AS ret_lines \
             FROM kv_store, json_each((CASE WHEN json_valid(kv_store.data) THEN (CASE WHEN json_type(kv_store.data,'$.items')='array' THEN kv_store.data ELSE '{{\"items\":[]}}' END) ELSE '{{\"items\":[]}}' END),'$.items') AS it \
            WHERE kv_store.store='invoices' AND json_valid(kv_store.data) \
              AND (CASE WHEN json_valid(kv_store.data) THEN json_type(kv_store.data,'$.items') END)='array' \
              AND {d} >= ?1 AND {d} <= ?2 GROUP BY {pk} \
           UNION ALL \
           SELECT {pk}, CAST(json_extract(it.value,'$.prodId') AS TEXT), \
                  CAST(json_extract(it.value,'$.prodName') AS TEXT), \
                  CAST(json_extract(it.value,'$.itemType') AS TEXT), \
                  0, 0, SUM({lq}), SUM({lv}), 0, COUNT(*) \
             FROM kv_store, json_each((CASE WHEN json_valid(kv_store.data) THEN (CASE WHEN json_type(kv_store.data,'$.items')='array' THEN kv_store.data ELSE '{{\"items\":[]}}' END) ELSE '{{\"items\":[]}}' END),'$.items') AS it \
            WHERE kv_store.store='returns' AND json_valid(kv_store.data) \
              AND (CASE WHEN json_valid(kv_store.data) THEN json_type(kv_store.data,'$.items') END)='array' \
              AND {d} >= ?1 AND {d} <= ?2 GROUP BY {pk} \
         ) GROUP BY key",
        pk = prod_key, lq = line_qty, lv = line_val, d = d
    );
    let mut top_products: Vec<serde_json::Value> = Vec::new();
    {
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let mut q = stmt
            .query(params![req.month_start, req.today])
            .map_err(|e| e.to_string())?;
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            let key: Option<String> = row.get(0).map_err(|e| e.to_string())?;
            let prod_id: Option<String> = row.get(1).map_err(|e| e.to_string())?;
            let prod_name: Option<String> = row.get(2).map_err(|e| e.to_string())?;
            let item_type: Option<String> = row.get(3).map_err(|e| e.to_string())?;
            let g = |i: usize| -> f64 {
                row.get::<_, Option<f64>>(i).ok().flatten().unwrap_or(0.0)
            };
            let sold_qty = r2(g(4));
            let sold_val = r2(g(5));
            let ret_qty = r2(g(6));
            let ret_val = r2(g(7));
            top_products.push(serde_json::json!({
                "key": key.unwrap_or_default(),
                "prodId": prod_id,
                "prodName": prod_name,
                "itemType": item_type,
                "soldQty": sold_qty, "soldValue": sold_val,
                "retQty": ret_qty, "retValue": ret_val,
                "netQty": r2(sold_qty - ret_qty),
                "netValue": r2(sold_val - ret_val),
                "lines": g(8) as i64, "retLines": g(9) as i64,
            }));
        }
    }
    let sales = r2(inv.first().copied().unwrap_or(0.0));
    let paid_inv = r2(inv.get(1).copied().unwrap_or(0.0));
    let collections = r2(col.first().copied().unwrap_or(0.0));
    Ok(DashboardOut {
        sales,
        paid_on_invoices: paid_inv,
        collections,
        paid: r2(paid_inv + collections),
        count: inv.get(2).copied().unwrap_or(0.0) as i64,
        returns_gross: r2(ret.first().copied().unwrap_or(0.0)),
        ret_deducted: r2(ret.get(1).copied().unwrap_or(0.0)),
        cash_refund: r2(ret.get(2).copied().unwrap_or(0.0)),
        frozen_today,
        series,
        top_products,
    })
}
#[tauri::command]
async fn kv_dashboard(state: State<'_, DbState>, req: DashboardReq) -> Result<DashboardOut, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_dashboard_blocking(db, req)).await.map_err(|e| e.to_string())?
}
fn kv_dashboard_blocking(db: std::sync::Arc<Mutex<Connection>>, req: DashboardReq) -> Result<DashboardOut, String> {
    let state = DbState(db);
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_dashboard_conn(&conn, &req)
}


// Derived warehouse stock, computed in Rust over minimal event fields —
// a line-for-line mirror of acctInventory (chronological custody model:
// load deducts warehouse and sources the delegate+item pair; a sale or
// sound return for a pair with no custody source is a warehouse
// movement, custody stays 0 and never goes negative; with a source, sale
// beyond sound custody deducts warehouse and a sound return goes to the
// car; damaged/sample never restocks and creates no custody without a
// source; unload/dispose capped at custody actually present,
// intermediate-negative named). Refuses (frontend falls
// back to acctInventory over the full book) on any value SQL/Rust cannot
// read exactly as the frontend would.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StockOut {
    by_product: Vec<serde_json::Value>,
    total_qty: f64,
    problems: Vec<String>,
}
// Band B (rikaz212): acctId/acctKey mirror for stock ids. Literal import
// ids stay in the DB ('0012'); grouping normalises exactly as JS does:
// trim, Arabic-Indic digits, integer form [+-]?digits(.0+)? within the
// JS safe-integer range collapses ('0012'->'12', '007'->'7', '+12'->'12',
// '-0.00'->'0'); anything else is the trimmed, digit-normalised string.
fn norm_stock_id(raw: &str) -> String {
    let t: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '\u{660}'..='\u{669}' => char::from_digit(c as u32 - 0x660, 10).unwrap_or(c),
            '\u{6f0}'..='\u{6f9}' => char::from_digit(c as u32 - 0x6f0, 10).unwrap_or(c),
            _ => c,
        })
        .collect();
    let (neg, rest) = match t.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, t.strip_prefix('+').unwrap_or(&t)),
    };
    let (int_part, frac_ok) = match rest.split_once('.') {
        Some((i, f)) => (i, !f.is_empty() && f.bytes().all(|b| b == b'0')),
        None => (rest, true),
    };
    if frac_ok && !int_part.is_empty() && int_part.bytes().all(|b| b.is_ascii_digit()) {
        let digits = int_part.trim_start_matches('0');
        if digits.is_empty() {
            return "0".to_string();
        }
        if let Ok(n) = digits.parse::<i64>() {
            if n <= 9_007_199_254_740_991 {
                return if neg { format!("-{}", n) } else { n.to_string() };
            }
        }
    }
    t
}
// An id JS reads differently from CAST(... AS TEXT) refuses here and the
// frontend falls back to acctInventory: bool/object/array (prodId:true
// must never become product 1), and non-integer or unsafe-magnitude
// numbers (JS String(1e21)='1e+21', SQLite CAST gives '1.0e+21').
fn sql_bad_stock_id(type_expr: &str, val_expr: &str) -> String {
    format!(
        "({t} IS NOT NULL AND ({t} NOT IN ('text','integer','real','null') \
          OR ({t} IN ('integer','real') AND (CAST({v} AS REAL)<>ROUND(CAST({v} AS REAL)) \
              OR ABS(CAST({v} AS REAL))>9007199254740991))))",
        t = type_expr, v = val_expr
    )
}
fn stock_id_type_bad(ty: Option<&str>, raw: Option<&str>) -> bool {
    match ty {
        None | Some("null") | Some("text") => false,
        Some("integer") => raw
            .and_then(|v| v.parse::<i128>().ok())
            .map(|n| n.abs() > 9_007_199_254_740_991)
            .unwrap_or(true),
        Some("real") => raw
            .and_then(|v| v.parse::<f64>().ok())
            .map(|n| !n.is_finite() || n.fract() != 0.0 || n.abs() > 9_007_199_254_740_991.0)
            .unwrap_or(true),
        _ => true,
    }
}
fn sql_qty_over_2dp(type_expr: &str, val_expr: &str) -> String {
    format!(
        "({t} IN ('integer','real') AND ABS(CAST({v} AS REAL)-ROUND(CAST({v} AS REAL),2))>0.000000001)",
        t = type_expr, v = val_expr
    )
}
fn kv_stock_events_conn(conn: &Connection, as_of: &str) -> Result<StockOut, String> {
    // client -> delegate map (acctDocDelegate fallback)
    let mut client_dl: std::collections::HashMap<String, Option<String>> =
        std::collections::HashMap::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.id') END) AS TEXT), \
                        CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.delegateId') END) AS TEXT), \
                        json_type(data), \
                        (CASE WHEN json_valid(data) THEN json_type(data,'$.id') END), \
                        (CASE WHEN json_valid(data) THEN json_type(data,'$.delegateId') END) \
                 FROM kv_store WHERE store='clients' AND json_valid(data)",
            )
            .map_err(|e| e.to_string())?;
        let mut q = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            let id: Option<String> = row.get(0).map_err(|e| e.to_string())?;
            let dl: Option<String> = row.get(1).map_err(|e| e.to_string())?;
            let data_ty: Option<String> = row.get(2).map_err(|e| e.to_string())?;
            let id_ty: Option<String> = row.get(3).map_err(|e| e.to_string())?;
            let dl_ty: Option<String> = row.get(4).map_err(|e| e.to_string())?;
            if data_ty.as_deref() != Some("object")
                || stock_id_type_bad(id_ty.as_deref(), id.as_deref())
                || stock_id_type_bad(dl_ty.as_deref(), dl.as_deref())
            {
                return Err("قيم مخزون غير رقمية — الحساب الأصلي في الواجهة".to_string());
            }
            // acctKey mirror: client '001' is client 1, delegate '007' is 7;
            // a missing/blank id keys '' exactly as the JS Map does.
            let key = norm_stock_id(id.as_deref().unwrap_or(""));
            let dl = match dl {
                Some(v) if !v.is_empty() => Some(norm_stock_id(&v)),
                _ => None,
            };
            client_dl.insert(key, dl);
        }
    }
    // Readable dates materialised once (norm_date_str = isoDate mirror,
    // Arabic digits included); {d} is the normalised ISO date or NULL.
    fill_ok_dates(
        conn,
        &["openings", "purchases", "purchaseReturns", "custodyMoves", "invoices", "returns"],
        None,
    )?;
    let d = "(SELECT norm FROM rikaz_ok_dates WHERE raw = \
              CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT))";
    // Band B (rikaz212): damaged shapes refuse instead of silently
    // dropping — a non-object record in any stock store, or items that
    // is not a list on an in-window line document. The JS fallback names
    // the record in problems and computes the rest. Falsy items
    // (null/false/0/'') is JS-empty and stays readable here.
    {
        let bad: i64 = conn
            .query_row(
                &format!(
                    "SELECT EXISTS(SELECT 1 FROM kv_store \
                      WHERE store IN ('openings','purchases','purchaseReturns','custodyMoves','invoices','returns') \
                        AND json_valid(data) \
                        AND (json_type(data)<>'object' \
                             OR (store IN ('purchases','purchaseReturns','invoices','returns') \
                                 AND {d} <= ?1 \
                                 AND json_type(data,'$.items') NOT IN ('array','null','false') \
                                 AND NOT (json_type(data,'$.items') IN ('integer','real') \
                                          AND CAST(json_extract(data,'$.items') AS REAL)=0) \
                                 AND NOT (json_type(data,'$.items')='text' \
                                          AND CAST(json_extract(data,'$.items') AS TEXT)=''))))",
                    d = d
                ),
                params![as_of],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if bad > 0 {
            return Err("سجلات مخزون تالفة (بنود ليست قائمة أو سجل ليس كائنًا) — الحساب الأصلي في الواجهة".to_string());
        }
    }
    // (date, seq, createdAt, srcOrder, id, itemIdx, kind, prodId, qty,
    //  delegateId, toDelegateId, fromDelegateId, pairId, condition, rawDate)
    // Tie-breaking mirrors acctInventory exactly: (date, seq, createdAt,
    // paired-transferIn-after-transferOut, stable input order) — a pair
    // half never runs before its transferOut by id order (rikaz212).
    // JS input order is push-group order (openings,
    // purchases, purchaseReturns, custodyMoves, invoices, returns =
    // srcOrder) and, inside a group, book order — idbAll reads
    // kv_raw_rows_page ORDER BY id (text), then line order. The old rowid
    // tie-break was DB insertion order, which can differ from book order
    // after import/restore and flip a same-day load vs transferIn.
    type Ev = (String, i64, f64, i64, String, i64, String, String, f64,
               Option<String>, Option<String>, Option<String>, Option<String>, String, String);
    let mut events: Vec<Ev> = Vec::new();
    let mut collect = |sql: String, events: &mut Vec<Ev>| -> Result<(), String> {
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let mut q = stmt.query(params![as_of]).map_err(|e| e.to_string())?;
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            let g = |i: usize| -> Option<String> { row.get::<_, Option<String>>(i).ok().flatten() };
            let gf = |i: usize| -> f64 { row.get::<_, Option<f64>>(i).ok().flatten().unwrap_or(0.0) };
            let gi = |i: usize| -> i64 { row.get::<_, Option<i64>>(i).ok().flatten().unwrap_or(0) };
            if gi(15) > 0 {
                return Err("قيم مخزون غير رقمية — الحساب الأصلي في الواجهة".to_string());
            }
            events.push((
                g(0).unwrap_or_default(), gi(1), gf(2), gi(3), g(4).unwrap_or_default(), gi(5),
                g(6).unwrap_or_default(), g(7).unwrap_or_default(), gf(8),
                g(9), g(10), g(11), g(12),
                g(13).unwrap_or_default(), g(14).unwrap_or_default(),
            ));
        }
        Ok(())
    };
    let ca = "COALESCE(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.createdAt') END) AS REAL),0)";
    // Band B (rikaz212) refusal fragments: >2dp qty on openings/custody
    // (line qty already refused), non-text/number ids everywhere an id
    // is read, non-object line items, pairId 0 (JS-falsy, CAST '0' would
    // pair it with a literal '0').
    let hdr_ty = |f: &str| format!("(CASE WHEN json_valid(data) THEN json_type(data,'$.{}') END)", f);
    let hdr_val = |f: &str| format!("(CASE WHEN json_valid(data) THEN json_extract(data,'$.{}') END)", f);
    let qhdr_ty = |f: &str| format!("(CASE WHEN json_valid(kv_store.data) THEN json_type(kv_store.data,'$.{}') END)", f);
    let qhdr_val = |f: &str| format!("(CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.{}') END)", f);
    let bad_hdr_qty_prod = format!(
        "({} OR {} OR (((CASE WHEN json_valid(data) THEN json_type(data,'$.qty') END) IS NOT NULL AND (CASE WHEN json_valid(data) THEN json_type(data,'$.qty') END) NOT IN ('integer','real')) OR ((CASE WHEN json_valid(data) THEN json_type(data,'$.prodId') END)='text' AND CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.prodId') END) AS TEXT) GLOB '*[^A-Za-z0-9._-]*')))",
        sql_qty_over_2dp(&hdr_ty("qty"), &hdr_val("qty")),
        sql_bad_stock_id(&hdr_ty("prodId"), &hdr_val("prodId"))
    );
    let bad_line = format!(
        "(it.type<>'object' OR {} OR ((json_type(it.value,'$.qty') IS NOT NULL AND json_type(it.value,'$.qty') NOT IN ('integer','real')) OR (json_type(it.value,'$.qty') IN ('integer','real') AND ABS(CAST(json_extract(it.value,'$.qty') AS REAL)-ROUND(CAST(json_extract(it.value,'$.qty') AS REAL),2))>0.000000001) OR (json_type(it.value,'$.prodId')='text' AND CAST(json_extract(it.value,'$.prodId') AS TEXT) GLOB '*[^A-Za-z0-9._-]*')))",
        sql_bad_stock_id("json_type(it.value,'$.prodId')", "json_extract(it.value,'$.prodId')")
    );
    let bad_custody = format!(
        "({} OR {} OR {} OR {} OR {} OR ({} IN ('integer','real') AND CAST({} AS REAL)=0))",
        bad_hdr_qty_prod,
        sql_bad_stock_id(&hdr_ty("delegateId"), &hdr_val("delegateId")),
        sql_bad_stock_id(&hdr_ty("toDelegateId"), &hdr_val("toDelegateId")),
        sql_bad_stock_id(&hdr_ty("fromDelegateId"), &hdr_val("fromDelegateId")),
        sql_bad_stock_id(&hdr_ty("pairId"), &hdr_val("pairId")),
        hdr_ty("pairId"),
        hdr_val("pairId")
    );
    let bad_invoice = format!(
        "({} OR {} OR {})",
        bad_line,
        sql_bad_stock_id(&qhdr_ty("delegateId"), &qhdr_val("delegateId")),
        sql_bad_stock_id(&qhdr_ty("clientId"), &qhdr_val("clientId"))
    );
    // openings (inventory) seq 0
    collect(format!(
        "SELECT {d}, 0, {ca}, 0, id, 0, 'opening', \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.prodId') END) AS TEXT), \
                ROUND(COALESCE(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.qty') END) AS REAL),0),2), \
                NULL, NULL, NULL, NULL, '', CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT), \
                {bad} \
         FROM kv_store WHERE store='openings' AND json_valid(data) \
           AND CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.openingType') END) AS TEXT)='inventory' \
           AND {d} <= ?1",
        d = d, ca = ca, bad = bad_hdr_qty_prod
    ), &mut events)?;
    // purchases seq 1, purchaseReturns seq 2 (line events)
    for (store, seq, src, kind) in [("purchases", 1, 1, "purchase"), ("purchaseReturns", 2, 2, "purchaseReturn")] {
        collect(format!(
            "SELECT {d}, {seq}, {ca}, {src}, kv_store.id, it.key, '{kind}', \
                    CAST(json_extract(it.value,'$.prodId') AS TEXT), \
                    ROUND(COALESCE(CAST(json_extract(it.value,'$.qty') AS REAL),0),2), \
                    NULL, NULL, NULL, NULL, '', CAST((CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.date') END) AS TEXT), \
                    {bad} \
             FROM kv_store, json_each((CASE WHEN json_valid(kv_store.data) THEN (CASE WHEN json_type(kv_store.data,'$.items')='array' THEN kv_store.data ELSE '{{\"items\":[]}}' END) ELSE '{{\"items\":[]}}' END),'$.items') AS it \
             WHERE kv_store.store='{store}' AND json_valid(kv_store.data) \
               AND (CASE WHEN json_valid(kv_store.data) THEN json_type(kv_store.data,'$.items') END)='array' \
               AND {d} <= ?1",
            d = d, ca = ca, seq = seq, src = src, kind = kind, store = store, bad = bad_line
        ), &mut events)?;
    }
    // custody moves: load/transfer* seq 2, unload/damage/loss/correction seq 5
    collect(format!(
        "SELECT {d}, CASE WHEN CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.kind') END) AS TEXT) \
                           IN ('unload','damage','loss','correction') THEN 5 ELSE 2 END, \
                {ca}, 3, id, 0, \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.kind') END) AS TEXT), \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.prodId') END) AS TEXT), \
                ROUND(COALESCE(CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.qty') END) AS REAL),0),2), \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.delegateId') END) AS TEXT), \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.toDelegateId') END) AS TEXT), \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.fromDelegateId') END) AS TEXT), \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.pairId') END) AS TEXT), '', \
                CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.date') END) AS TEXT), \
                {bad} \
         FROM kv_store WHERE store='custodyMoves' AND json_valid(data) \
           AND {d} <= ?1",
        d = d, ca = ca, bad = bad_custody
    ), &mut events)?;
    // invoices seq 3, returns seq 4 (line events, delegate resolved here)
    for (store, seq, src, kind) in [("invoices", 3, 4, "invoice"), ("returns", 4, 5, "return")] {
        let sql = format!(
            "SELECT {d}, {seq}, {ca}, {src}, kv_store.id, it.key, '{kind}', \
                    CAST(json_extract(it.value,'$.prodId') AS TEXT), \
                    ROUND(COALESCE(CAST(json_extract(it.value,'$.qty') AS REAL),0),2), \
                    CAST((CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.delegateId') END) AS TEXT), \
                    CAST((CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.clientId') END) AS TEXT), \
                    CAST((CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.delegateFrozenNone') END) AS TEXT), \
                    NULL, \
                    COALESCE(NULLIF(CAST(json_extract(it.value,'$.condition') AS TEXT),''), \
                             CAST((CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.condition') END) AS TEXT), ''), \
                    CAST((CASE WHEN json_valid(kv_store.data) THEN json_extract(kv_store.data,'$.date') END) AS TEXT), \
                    {bad} \
             FROM kv_store, json_each((CASE WHEN json_valid(kv_store.data) THEN (CASE WHEN json_type(kv_store.data,'$.items')='array' THEN kv_store.data ELSE '{{\"items\":[]}}' END) ELSE '{{\"items\":[]}}' END),'$.items') AS it \
             WHERE kv_store.store='{store}' AND json_valid(kv_store.data) \
               AND (CASE WHEN json_valid(kv_store.data) THEN json_type(kv_store.data,'$.items') END)='array' \
               AND {d} <= ?1",
            d = d, ca = ca, seq = seq, src = src, kind = kind, store = store, bad = bad_invoice
        );
        let mut raw: Vec<Ev> = Vec::new();
        collect(sql, &mut raw)?;
        for mut e in raw {
            // e.9 = header delegate, e.10 = clientId, e.11 = frozenNone flag
            // Band B (rikaz212): acctKey normalisation on both ids —
            // header delegate '007' is delegate 7, client '001' is 1.
            // '' header delegate means absent (acctDocDelegate); a
            // spaces-only delegate keys '' and stays present, as in JS.
            let header_dl = match &e.9 {
                Some(v) if !v.is_empty() => Some(norm_stock_id(v)),
                _ => None,
            };
            let dl = if header_dl.is_some() {
                header_dl
            } else if e.11.as_deref() == Some("1") || e.11.as_deref() == Some("true") {
                None
            } else {
                let cid = norm_stock_id(e.10.as_deref().unwrap_or(""));
                client_dl.get(&cid).cloned().flatten()
            };
            e.9 = dl;
            e.10 = None;
            e.11 = None;
            events.push(e);
        }
    }
    clear_ok_dates(conn);
    // Band B (rikaz212): normalise every id the walk groups by, exactly
    // as acctKey does — prodId '0012' groups with 12, custody delegate
    // '007' with 7, to/fromDelegate likewise. pairId is NOT normalised
    // (JS compares String(pairId)); '' pairId is no pair, '' fromDelegate
    // is no sender.
    for e in &mut events {
        e.7 = norm_stock_id(&e.7);
        if matches!(
            e.6.as_str(),
            "load" | "transferOut" | "transferIn" | "transfer" | "unload" | "damage" | "loss"
                | "correction"
        ) {
            if let Some(v) = &e.9 {
                e.9 = Some(norm_stock_id(v));
            }
            if let Some(v) = &e.10 {
                e.10 = Some(norm_stock_id(v));
            }
            e.11 = match &e.11 {
                Some(v) if !v.is_empty() => Some(norm_stock_id(v)),
                _ => None,
            };
            e.12 = match &e.12 {
                Some(v) if !v.is_empty() => Some(v.clone()),
                _ => None,
            };
        }
    }
    // Paired transferIn never runs before its transferOut inside seq 2:
    // its effective createdAt is at least the out half's on the same
    // date, and the sort rank below puts it after the out at equal ca
    // (in-id 'aaa' before out-id 'zzz' capped the receiver at 0).
    {
        let mut pair_out_ca: std::collections::HashMap<(String, String), f64> =
            std::collections::HashMap::new();
        for e in &events {
            if e.6 == "transferOut" {
                if let Some(pair) = &e.12 {
                    let key = (pair.clone(), e.0.clone());
                    let cur = pair_out_ca.entry(key).or_insert(e.2);
                    if e.2 > *cur {
                        *cur = e.2;
                    }
                }
            }
        }
        for e in &mut events {
            if e.6 == "transferIn" {
                if let Some(pair) = &e.12 {
                    if let Some(ca) = pair_out_ca.get(&(pair.clone(), e.0.clone())) {
                        if *ca > e.2 {
                            e.2 = *ca;
                        }
                    }
                }
            }
        }
    }
    events.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then(a.1.cmp(&b.1))
            .then(a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal))
            .then((a.6 == "transferIn").cmp(&(b.6 == "transferIn")))
            .then(a.3.cmp(&b.3))
            .then(a.4.cmp(&b.4))
            .then(a.5.cmp(&b.5))
    });
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    let mut wh_map: std::collections::HashMap<String, f64> = std::collections::HashMap::new();
    let mut wh_order: Vec<String> = Vec::new();
    let mut went_negative: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut cust: std::collections::HashMap<(String, String), (f64, f64)> =
        std::collections::HashMap::new();
    let mut problems: Vec<String> = Vec::new();
    // pairOut set: every transferOut pairId in the book (not only <= asOf,
    // mirroring acctInventory which builds it from the whole book)
    let mut pair_out: std::collections::HashSet<String> = std::collections::HashSet::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.pairId') END) AS TEXT), \
                        (CASE WHEN json_valid(data) THEN json_type(data,'$.pairId') END) \
                 FROM kv_store \
                 WHERE store='custodyMoves' AND json_valid(data) \
                   AND CAST((CASE WHEN json_valid(data) THEN json_extract(data,'$.kind') END) AS TEXT)='transferOut'",
            )
            .map_err(|e| e.to_string())?;
        let mut q = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = q.next().map_err(|e| e.to_string())? {
            let pair: Option<String> = row.get(0).map_err(|e| e.to_string())?;
            let pair_ty: Option<String> = row.get(1).map_err(|e| e.to_string())?;
            // JS pairId truthiness: 0/false pair nothing; bool/object
            // pairIds refuse (String(true)='true', CAST gives '1').
            if matches!(pair_ty.as_deref(), Some("integer") | Some("real"))
                && pair.as_deref().and_then(|v| v.parse::<f64>().ok()) == Some(0.0)
            {
                continue;
            }
            if stock_id_type_bad(pair_ty.as_deref(), pair.as_deref()) {
                return Err("قيم مخزون غير رقمية — الحساب الأصلي في الواجهة".to_string());
            }
            if let Some(p) = pair {
                if !p.is_empty() {
                    pair_out.insert(p);
                }
            }
        }
    }
    let mut transfer_eff: std::collections::HashMap<String, f64> =
        std::collections::HashMap::new();
    // B10 (rikaz207): cust_src mirrors acctInventory's custSrc exactly —
    // the set of (delegate, product) pairs that have EVER received sound
    // custody from a real source up to this point in the chronological
    // walk: load (q>0), transferIn (effective>0), transfer recipient
    // (effective>0), correction-positive (>0). A sale/return for a pair
    // with NO source is a warehouse movement and custody stays 0 —
    // negative custody is never created (buy 10, sell 3 by a delegate who
    // never loaded, sound return 1: warehouse 8, custody 0; the old rule
    // gave warehouse 7, custody -2, and a later load of 5 then read
    // warehouse 2/custody 3 instead of 3/5). The source is temporal: a
    // load dated after the sale does not retroactively source it.
    let mut cust_src: std::collections::HashSet<(String, String)> =
        std::collections::HashSet::new();
    for e in &events {
        let kind = e.6.as_str();
        let pid = e.7.clone();
        let qty = e.8;
        let dl = e.9.clone().unwrap_or_default();
        macro_rules! wh {
            ($delta:expr) => {{
                if !wh_map.contains_key(&pid) {
                    wh_map.insert(pid.clone(), 0.0);
                    wh_order.push(pid.clone());
                }
                let v = r2(wh_map[&pid] + $delta);
                wh_map.insert(pid.clone(), v);
                if v < 0.0 {
                    went_negative.insert(pid.clone());
                }
            }};
        }
        macro_rules! cust_get {
            ($d:expr) => {
                cust.entry(($d.to_string(), pid.clone())).or_insert((0.0, 0.0))
            };
        }
        // dispose() mirror: damage/loss/correction-negative consume
        // damaged first, then sound, CAPPED at what is actually there —
        // custody never goes negative.
        macro_rules! dispose {
            ($r:expr, $q:expr) => {{
                let r = $r;
                let eff = $q.min(r.1.max(0.0) + r.0.max(0.0));
                let from_d = eff.min(r.1.max(0.0));
                r.1 = r2(r.1 - from_d);
                r.0 = r2(r.0 - (eff - from_d));
            }};
        }
        match kind {
            "opening" | "purchase" => wh!(qty),
            "purchaseReturn" => wh!(-qty),
            "load" => {
                let q = qty.abs();
                wh!(-q);
                let r = cust_get!(dl);
                r.0 = r2(r.0 + q);
                if q > 0.0 {
                    cust_src.insert((dl.clone(), pid.clone()));
                }
            }
            "transferOut" => {
                let q = qty.abs();
                let r = cust_get!(dl);
                let eff = q.min(r.0.max(0.0));
                if let Some(p) = &e.12 {
                    transfer_eff.insert(p.clone(), eff);
                }
                r.0 = r2(r.0 - eff);
            }
            "transferIn" => {
                let q = qty.abs();
                let avail = if let Some(p) = e.12.as_ref().filter(|p| pair_out.contains(*p)) {
                    transfer_eff.get(p).copied().unwrap_or(0.0).max(0.0)
                } else if let Some(from) = &e.11 {
                    cust.get(&(from.clone(), pid.clone())).map(|r| r.0).unwrap_or(0.0).max(0.0)
                } else {
                    q
                };
                let eff = q.min(avail);
                let r = cust_get!(dl);
                r.0 = r2(r.0 + eff);
                if eff > 0.0 {
                    cust_src.insert((dl.clone(), pid.clone()));
                }
            }
            "transfer" => {
                let q = qty.abs();
                let eff = {
                    let from = cust_get!(dl);
                    let eff = q.min(from.0.max(0.0));
                    from.0 = r2(from.0 - eff);
                    eff
                };
                let to = e.10.clone().unwrap_or_default();
                let r = cust_get!(to);
                r.0 = r2(r.0 + eff);
                if eff > 0.0 {
                    cust_src.insert((to.clone(), pid.clone()));
                }
            }
            "unload" => {
                let q = qty.abs();
                let eff = {
                    let r = cust_get!(dl);
                    let eff = q.min(r.0.max(0.0));
                    r.0 = r2(r.0 - eff);
                    eff
                };
                wh!(eff);
                if eff < q - 0.0004 {
                    problems.push(format!(
                        "إرجاع للمخزن يتجاوز عهدة المندوب السليمة للصنف {} بكمية {} بتاريخ {} — الزيادة لم تُضف للمخزون، راجع العهدة/التلف",
                        pid,
                        fmt_js_num(r2(q - eff)),
                        e.14
                    ));
                }
            }
            "damage" | "loss" => {
                let q = qty.abs();
                dispose!(cust_get!(dl), q);
            }
            "correction" => {
                if qty >= 0.0 {
                    let r = cust_get!(dl);
                    r.0 = r2(r.0 + qty);
                    if qty > 0.0 {
                        cust_src.insert((dl.clone(), pid.clone()));
                    }
                } else {
                    dispose!(cust_get!(dl), -qty);
                }
            }
            "invoice" => {
                // No delegate, or delegate+item never sourced: warehouse
                // sale, custody untouched (JS: wh(-q), including q<0).
                if e.9.is_none() || !cust_src.contains(&(dl.clone(), pid.clone())) {
                    wh!(-qty);
                } else if qty >= 0.0 {
                    let from_cust = {
                        let r = cust_get!(dl);
                        let from_cust = qty.min(r.0.max(0.0));
                        r.0 = r2(r.0 - from_cust);
                        from_cust
                    };
                    wh!(-r2(qty - from_cust));
                } else {
                    // Negative-qty line with a source returns to custody.
                    let r = cust_get!(dl);
                    r.0 = r2(r.0 - qty);
                }
            }
            "return" => {
                let damaged = ["damaged", "sample", "إتلاف", "عينة"].contains(&e.13.as_str());
                let has_src = e.9.is_some() && cust_src.contains(&(dl.clone(), pid.clone()));
                if damaged {
                    // Damaged/sample with no source: no warehouse restock,
                    // no custody created. With a source: damaged custody.
                    if has_src {
                        let r = cust_get!(dl);
                        r.1 = r2((r.1 + qty).max(0.0));
                    }
                } else if !has_src {
                    wh!(qty);
                } else {
                    let r = cust_get!(dl);
                    r.0 = r2((r.0 + qty).max(0.0));
                }
            }
            _ => {}
        }
    }
    let mut total_qty = 0.0;
    let mut by_product: Vec<serde_json::Value> = Vec::new();
    for pid in &wh_order {
        let q = r2(wh_map[pid]);
        total_qty = r2(total_qty + q);
        if q < 0.0 {
            problems.push(format!(
                "مخزون سالب للصنف {}: {} — بيع بلا مشتريات/افتتاحي مسجل",
                pid,
                fmt_js_num(q)
            ));
        } else if went_negative.contains(pid) {
            problems.push(format!(
                "مخزون الصنف {} صار سالبًا في تاريخ وسيط ثم غُطّي — بيع/مرتجع مشتريات قبل تسجيل المشتريات",
                pid
            ));
        }
        by_product.push(serde_json::json!({ "prodId": pid, "qty": q }));
    }
    Ok(StockOut { by_product, total_qty, problems })
}
// JS String(number) for the problem messages: integers without decimals.
fn fmt_js_num(v: f64) -> String {
    if v == v.trunc() && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        let s = format!("{:.2}", v);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}
#[tauri::command]
async fn kv_stock_events(state: State<'_, DbState>, as_of: String) -> Result<StockOut, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_stock_events_blocking(db, as_of)).await.map_err(|e| e.to_string())?
}
fn kv_stock_events_blocking(db: std::sync::Arc<Mutex<Connection>>, as_of: String) -> Result<StockOut, String> {
    let state = DbState(db);
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_stock_events_conn(&conn, &as_of)
}

#[derive(Deserialize)]
struct AtomicOp {
    op: String, // "put" أو "delete"
    store: String,
    id: String,
    data: Option<String>,
}

// ✅ E19: معاملة واحدة عبر rusqlite Transaction (الـDrop يعمل rollback تلقائياً لو خرجنا بخطأ)،
// ورفض أي عملية غير put/delete، ورفض put بدون بيانات — بدل معاملة تفضل مفتوحة أو put يكتب نصاً فارغاً.
#[tauri::command]
async fn kv_atomic(state: State<'_, DbState>, gate: State<'_, LicGateState>, ops: Vec<AtomicOp>) -> Result<(), String> {
    let (db, g) = (state.0.clone(), gate.0.clone());
    tauri::async_runtime::spawn_blocking(move || kv_atomic_blocking(db, g, ops)).await.map_err(|e| e.to_string())?
}
fn kv_atomic_blocking(db: std::sync::Arc<Mutex<Connection>>, gate_arc: std::sync::Arc<Mutex<LicGateCache>>, ops: Vec<AtomicOp>) -> Result<(), String> {
    let state = DbState(db); let gate = LicGateState(gate_arc);
    // التحقق من كل العمليات قبل لمس أي شيء: الشكل والحدود والتكرار (R-069)
    check_ops(&ops)?;
    let mut conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    // R-072: the whole batch is gate-checked before the transaction opens;
    // one refused op rejects everything, atomicity preserved.
    let prepared = {
        let cache = gate.0.lock().map_err(|e| e.to_string())?;
        lic_prepare_writes(&conn, &cache, ops, false)?
    };
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    lic_execute_prepared(&tx, &prepared)?;
    tx.commit().map_err(|e| e.to_string())?;
    lic_refresh_cache(&conn, &gate);
    Ok(())
}

// note56: staged atomic apply. Ops arrive in bounded chunks into a stage
// table (never kv_store, so export/list can never see a half import), then
// ONE transaction applies them all — atomicity survives past the old
// 250k-op / 256MiB single-call ceiling. A crash leaves stage rows that are
// never applied; begin clears stale stages.
fn stage_ensure(conn: &Connection) -> Result<(), String> {
    conn.execute("CREATE TABLE IF NOT EXISTS kv_import_stage (
        token TEXT NOT NULL, seq INTEGER NOT NULL, op TEXT NOT NULL,
        store TEXT NOT NULL, id TEXT NOT NULL, data TEXT,
        PRIMARY KEY (token, store, id))", []).map_err(|e| e.to_string())?;
    Ok(())
}
fn stage_session_check(hashes: &StageHashState, token: &str) -> Result<(), String> {
    // rikaz214 round2: only the one active session token is accepted —
    // a dead/never-begun token can never resurrect staged writes.
    let map = hashes.0.lock().map_err(|e| e.to_string())?;
    if map.contains_key(token) { Ok(()) }
    else { Err("جلسة التجهيز غير نشطة أو انتهت — لم يُحفظ شيء".to_string()) }
}
#[tauri::command]
fn kv_atomic_begin(state: State<DbState>, hashes: State<StageHashState>) -> Result<String, String> {
    // Refuse while a session is active: a second begin must never wipe a
    // live import stage. After a crash no session exists in memory, so
    // stale stage rows are still cleared below (recovery path).
    {
        let map = hashes.0.lock().map_err(|e| e.to_string())?;
        if !map.is_empty() {
            return Err("عملية تجهيز أخرى جارية الآن — لم يبدأ تجهيز جديد ولم يتغيّر شيء".to_string());
        }
    }
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    stage_ensure(&conn)?;
    conn.execute("DELETE FROM kv_import_stage", []).map_err(|e| e.to_string())?;
    let token = stream_token();
    if let Ok(mut map) = hashes.0.lock() {
        map.insert(token.clone(), std::collections::HashMap::new());
    }
    Ok(token)
}
#[tauri::command]
async fn kv_atomic_add(state: State<'_, DbState>, hashes: State<'_, StageHashState>, token: String, ops: Vec<AtomicOp>) -> Result<i64, String> {
    let (db, h) = (state.0.clone(), hashes.0.clone());
    tauri::async_runtime::spawn_blocking(move || kv_atomic_add_blocking(db, h, token, ops)).await.map_err(|e| e.to_string())?
}
fn kv_atomic_add_blocking(db: std::sync::Arc<Mutex<Connection>>, hashes_arc: std::sync::Arc<Mutex<std::collections::HashMap<String, std::collections::HashMap<String, (i64, [u8; 32])>>>>, token: String, ops: Vec<AtomicOp>) -> Result<i64, String> {
    let state = DbState(db); let hashes = StageHashState(hashes_arc);
    stage_session_check(&hashes, &token)?;
    if ops.len() > MAX_STAGE_CHUNK_OPS {
        return Err(format!("جزء الاستيراد أكبر من الحد المسموح ({})", MAX_STAGE_CHUNK_OPS));
    }
    // per-chunk shape/duplicate validation; the stage PK catches cross-chunk duplicates
    let mut seen: std::collections::HashSet<(String, String)> = std::collections::HashSet::new();
    let mut total = 0usize;
    for op in &ops {
        check_store(&op.store)?; check_id(&op.id)?;
        match op.op.as_str() {
            "put" => match op.data.as_ref() { None => return Err(format!("عملية put بدون بيانات للمفتاح {}", op.id)), Some(d) => { check_data(d)?; total += d.len(); } },
            "delete" => {}
            other => return Err(format!("نوع عملية غير معروف: {}", other)),
        }
        if !seen.insert((op.store.clone(), op.id.clone())) {
            return Err(format!("المفتاح مكرّر داخل المعاملة: {} / {}", op.store, op.id));
        }
    }
    check_total_bytes("حجم جزء الاستيراد", total, MAX_TOTAL_BYTES)?;
    let mut conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    stage_ensure(&conn)?;
    let base: i64 = conn.query_row("SELECT COALESCE(MAX(seq),0) FROM kv_import_stage WHERE token=?1",
        params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for (i, op) in ops.iter().enumerate() {
        tx.execute("INSERT INTO kv_import_stage (token,seq,op,store,id,data) VALUES (?1,?2,?3,?4,?5,?6)",
            params![token, base + 1 + i as i64, op.op, op.store, op.id, op.data])
            .map_err(|_| format!("المفتاح مكرّر داخل المعاملة: {} / {}", op.store, op.id))?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    // rikaz214: fold the put ops as sent into the session expectation —
    // only after their stage insert committed, so a refused chunk folds
    // nothing and a later stage-table tamper cannot rewrite the expectation.
    if let Ok(mut map) = hashes.0.lock() {
        let entry = map.entry(token.clone()).or_default();
        for op in &ops {
            if op.op == "put" {
                let d = raw_row_digest(&op.store, &op.id, op.data.as_deref().unwrap_or(""));
                let e = entry.entry(op.store.clone()).or_insert((0, [0u8; 32]));
                for i in 0..32 { e.1[i] ^= d[i]; }
                e.0 += 1;
            }
        }
    }
    let n: i64 = conn.query_row("SELECT COUNT(*) FROM kv_import_stage WHERE token=?1",
        params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
    Ok(n)
}
// rikaz214: native raw store checksum for import verification. Each row
// is hashed with unambiguous framing (domain + store + id/data lengths +
// id + data) and XOR-folded into a multiset accumulator with the count —
// order-independent, no row crosses IPC, no JS stable-hash wave over the
// whole book. The staged expectation is accumulated in Rust from the put
// ops AS SENT by the UI (session state below), never re-read from the
// stage table, so a stage row tampered after staging still mismatches the
// live store after commit. Licence/fin stores stay on the JS stable path
// (Rust transforms licence; finLoadAll repairs accrued/string keys).
#[derive(Debug, serde::Serialize)]
struct StoreChecksum { count: i64, checksum: String }
fn raw_row_digest(store: &str, id: &str, data: &str) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"rikaz214-row-v2\n");
    h.update(store.as_bytes()); h.update(b"\n");
    h.update(format!("{}\n{}\n", id.len(), data.len()).as_bytes());
    h.update(id.as_bytes()); h.update(b"\n");
    h.update(data.as_bytes()); h.update(b"\n");
    h.finalize().into()
}
fn raw_checksum_finish(store: &str, count: i64, acc: &[u8; 32]) -> StoreChecksum {
    let mut h = Sha256::new();
    h.update(b"rikaz214-store-v2\n");
    h.update(store.as_bytes());
    h.update(format!("\ncount:{}\n", count).as_bytes());
    h.update(acc);
    StoreChecksum { count, checksum: format!("{:x}", h.finalize()) }
}
fn raw_checksum_rows(store: &str, rows: impl Iterator<Item = Result<(String, String), String>>) -> Result<StoreChecksum, String> {
    let mut acc = [0u8; 32];
    let mut count: i64 = 0;
    for row in rows {
        let (id, data) = row?;
        let d = raw_row_digest(store, &id, &data);
        for i in 0..32 { acc[i] ^= d[i]; }
        count += 1;
    }
    Ok(raw_checksum_finish(store, count, &acc))
}
// Session expectation: token -> store -> (count, xor accumulator), fed by
// kv_atomic_add from the ops themselves after their stage insert commits.
struct StageHashState(std::sync::Arc<Mutex<std::collections::HashMap<String,
    std::collections::HashMap<String, (i64, [u8; 32])>>>>); // rikaz216
fn kv_stage_checksum_conn(conn: &Connection, token: &str, store: &str) -> Result<StoreChecksum, String> {
    check_store(store)?;
    if token.chars().count() > 128 { return Err("رمز التجهيز أطول من الحد المسموح".to_string()); }
    stage_ensure(conn)?;
    let mut stmt = conn.prepare(
        "SELECT id, COALESCE(data,'') FROM kv_import_stage WHERE token = ?1 AND store = ?2 AND op = 'put' ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![token, store], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }).map_err(|e| e.to_string())?;
    raw_checksum_rows(store, rows.map(|x| x.map_err(|e| e.to_string())))
}
fn kv_store_checksum_conn(conn: &Connection, store: &str) -> Result<StoreChecksum, String> {
    check_store(store)?;
    let mut stmt = conn.prepare(
        "SELECT id, data FROM kv_store WHERE store = ?1 ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![store], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }).map_err(|e| e.to_string())?;
    raw_checksum_rows(store, rows.map(|x| x.map_err(|e| e.to_string())))
}
#[tauri::command]
fn kv_stage_checksum(state: State<DbState>, hashes: State<StageHashState>, token: String, store: String) -> Result<StoreChecksum, String> {
    check_store(&store)?;
    {
        let map = hashes.0.lock().map_err(|e| e.to_string())?;
        if token.is_empty() {
            // capability probe: only meaningful with no session running
            if map.is_empty() { return Ok(raw_checksum_finish(&store, 0, &[0u8; 32])); }
            return Err("عملية تجهيز جارية الآن".to_string());
        }
        let session = map.get(&token)
            .ok_or_else(|| "جلسة التجهيز غير نشطة أو انتهت — لم يُحفظ شيء".to_string())?;
        // zero-put store inside an active session: the session expectation
        // is empty — never fall back to reading the stage table.
        return Ok(match session.get(&store) {
            Some((count, acc)) => raw_checksum_finish(&store, *count, acc),
            None => raw_checksum_finish(&store, 0, &[0u8; 32]),
        });
    }
}
#[tauri::command]
async fn kv_store_checksum(state: State<'_, DbState>, store: String) -> Result<StoreChecksum, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_store_checksum_blocking(db, store)).await.map_err(|e| e.to_string())?
}
fn kv_store_checksum_blocking(db: std::sync::Arc<Mutex<Connection>>, store: String) -> Result<StoreChecksum, String> {
    let state = DbState(db);
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_store_checksum_conn(&conn, &store)
}
// rikaz214: total stored record bytes — a lower bound for export size,
// used to refuse an over-limit email copy before building it.
#[tauri::command]
async fn kv_total_data_bytes(state: State<'_, DbState>) -> Result<i64, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_total_data_bytes_blocking(db)).await.map_err(|e| e.to_string())?
}
fn kv_total_data_bytes_blocking(db: std::sync::Arc<Mutex<Connection>>) -> Result<i64, String> {
    let state = DbState(db);
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    conn.query_row(
        "SELECT COALESCE(SUM(length(CAST(data AS BLOB))),0) FROM kv_store",
        [], |row| row.get(0)).map_err(|e| e.to_string())
}
#[cfg(test)]
mod rikaz214_checksum_tests {
    use super::*;
    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute("CREATE TABLE kv_store (store TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (store, id))", []).unwrap();
        stage_ensure(&conn).unwrap();
        conn
    }
    fn stage(conn: &Connection, seq: i64, op: &str, id: &str, data: Option<&str>) {
        conn.execute("INSERT INTO kv_import_stage (token,seq,op,store,id,data) VALUES ('t',?1,?2,'invoices',?3,?4)",
            params![seq, op, id, data]).unwrap();
    }
    #[test]
    fn stage_equals_live_after_commit_shape_and_tamper_differs() {
        let conn = db();
        // staged out of id order + a delete op that must not enter the hash
        stage(&conn, 1, "put", "2", Some("{\"id\":2,\"net\":200}"));
        stage(&conn, 2, "put", "0012", Some("{\"id\":\"0012\",\"net\":1000}"));
        stage(&conn, 3, "delete", "9", None);
        let staged = kv_stage_checksum_conn(&conn, "t", "invoices").unwrap();
        assert_eq!(staged.count, 2);
        conn.execute("INSERT INTO kv_store (store,id,data) VALUES ('invoices','0012','{\"id\":\"0012\",\"net\":1000}')", []).unwrap();
        conn.execute("INSERT INTO kv_store (store,id,data) VALUES ('invoices','2','{\"id\":2,\"net\":200}')", []).unwrap();
        let live = kv_store_checksum_conn(&conn, "invoices").unwrap();
        assert_eq!(live.count, 2);
        assert_eq!(live.checksum, staged.checksum);
        // one tampered byte / one missing / one extra row all change it
        conn.execute("UPDATE kv_store SET data='{\"id\":2,\"net\":201}' WHERE store='invoices' AND id='2'", []).unwrap();
        assert_ne!(kv_store_checksum_conn(&conn, "invoices").unwrap().checksum, staged.checksum);
        conn.execute("DELETE FROM kv_store WHERE store='invoices' AND id='2'", []).unwrap();
        let short = kv_store_checksum_conn(&conn, "invoices").unwrap();
        assert_eq!(short.count, 1);
        assert_ne!(short.checksum, staged.checksum);
        // empty probe + unknown store refused by name
        assert_eq!(kv_stage_checksum_conn(&conn, "", "invoices").unwrap().count, 0);
        assert!(kv_store_checksum_conn(&conn, "nope").is_err());
    }
}
#[tauri::command]
fn kv_atomic_abort(state: State<DbState>, hashes: State<StageHashState>, token: String) -> Result<(), String> {
    stage_session_check(&hashes, &token)?;
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    stage_ensure(&conn)?;
    conn.execute("DELETE FROM kv_import_stage WHERE token=?1", params![token]).map_err(|e| e.to_string())?;
    if let Ok(mut map) = hashes.0.lock() { map.remove(&token); }
    Ok(())
}
#[tauri::command]
async fn kv_atomic_commit(state: State<'_, DbState>, gate: State<'_, LicGateState>, hashes: State<'_, StageHashState>, token: String) -> Result<i64, String> {
    let (db, g, h) = (state.0.clone(), gate.0.clone(), hashes.0.clone());
    tauri::async_runtime::spawn_blocking(move || kv_atomic_commit_blocking(db, g, h, token)).await.map_err(|e| e.to_string())?
}
fn kv_atomic_commit_blocking(db: std::sync::Arc<Mutex<Connection>>, gate_arc: std::sync::Arc<Mutex<LicGateCache>>, hashes_arc: std::sync::Arc<Mutex<std::collections::HashMap<String, std::collections::HashMap<String, (i64, [u8; 32])>>>>, token: String) -> Result<i64, String> {
    let state = DbState(db); let gate = LicGateState(gate_arc); let hashes = StageHashState(hashes_arc);
    stage_session_check(&hashes, &token)?;
    let mut conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    stage_ensure(&conn)?;
    let staged: i64 = conn.query_row("SELECT COUNT(*) FROM kv_import_stage WHERE token=?1",
        params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
    if staged == 0 {
        return Err("جلسة التجهيز فارغة — لا شيء يُطبَّق، ولم يتغيّر شيء".to_string());
    }
    // Gate rules identical to lic_prepare_writes, evaluated over the stage in
    // SQL so commit never loads the whole book into a Vec.
    let cache = gate.0.lock().map_err(|e| e.to_string())?;
    let g = lic_gate_for_conn(&conn, &cache);
    let revocations: i64 = conn.query_row(
        "SELECT COUNT(*) FROM kv_import_stage WHERE token=?1 AND store='revocations'",
        params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
    if revocations > 0 {
        return Err("قائمة الإلغاء لا تُكتب من الواجهة — تُطبَّق موقّعة فقط. لم يُحفظ شيء.".to_string());
    }
    let bad_license: i64 = conn.query_row(
        "SELECT COUNT(*) FROM kv_import_stage WHERE token=?1 AND store='license' AND id<>'main'",
        params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
    if bad_license > 0 {
        return Err("سجل الترخيص الوحيد هو license/main — لم يُحفظ شيء.".to_string());
    }
    if g.locked {
        // locked allowlist: drafts put/delete, settings/main put with an
        // allowed diff, license/main (transition-checked below). Anything
        // else refuses the whole commit before any write.
        let disallowed: i64 = conn.query_row(
            "SELECT COUNT(*) FROM kv_import_stage WHERE token=?1 AND NOT (
                store='drafts' OR store='license'
                OR (store='settings' AND id='main' AND op='put'))",
            params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
        if disallowed > 0 { return Err(lic_lock_message(&g.reason)); }
        let settings_data: Option<String> = conn.query_row(
            "SELECT data FROM kv_import_stage WHERE token=?1 AND store='settings' AND id='main' AND op='put'",
            params![token], |r| r.get(0)).ok();
        if let Some(raw) = settings_data {
            let old_settings = lic_read_row(&conn, "settings", "main").ok().flatten();
            let new_settings: Option<serde_json::Value> = serde_json::from_str(&raw).ok();
            let ok = match new_settings { Some(ns) => lic_settings_diff_allowed(old_settings.as_ref(), &ns), None => false };
            if !ok { return Err(lic_lock_message(&g.reason)); }
        }
    }
    // licence/main goes through the same transition rules as a batch write
    let restore_shape: i64 = conn.query_row(
        "SELECT (EXISTS(SELECT 1 FROM kv_import_stage WHERE token=?1 AND op='put' AND store='settings' AND id='main')
              AND EXISTS(SELECT 1 FROM kv_import_stage WHERE token=?1 AND store NOT IN ('settings','license','drafts','counters')))",
        params![token], |r| r.get(0)).map_err(|e| e.to_string())?;
    let lic_op: Option<(String, Option<String>)> = conn.query_row(
        "SELECT op, data FROM kv_import_stage WHERE token=?1 AND store='license' AND id='main'",
        params![token], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))).ok();
    let mut lic_prepared: Option<PreparedOp> = None;
    if let Some((op, data)) = lic_op {
        let hw: Option<&[String]> = if cache.hw_ok { Some(&cache.hw_usable) } else { None };
        let rev = lic_read_row(&conn, "revocations", "main").ok().flatten();
        let old_license = lic_read_row(&conn, "license", "main");
        if op == "put" {
            let raw = data.unwrap_or_default();
            let new_rec: serde_json::Value = serde_json::from_str(&raw)
                .map_err(|_| "سجل الترخيص ليس JSON صالحًا — لم يُحفظ شيء".to_string())?;
            let old_ref = match &old_license { Ok(v) => v.as_ref(), Err(_) => None };
            let stored = lic_transition(old_ref, &new_rec, hw, rev.as_ref(), lic_now_ms(), &LIC_PUBLIC_KEY, restore_shape != 0, g.locked)?;
            lic_prepared = Some(PreparedOp { op: "put".to_string(), store: "license".to_string(), id: "main".to_string(), data: Some(stored.to_string()) });
        } else {
            match &old_license {
                Ok(None) | Err(_) => {
                    lic_prepared = Some(PreparedOp { op: "delete".to_string(), store: "license".to_string(), id: "main".to_string(), data: None });
                }
                Ok(Some(old_rec)) => {
                    // 1.3.27: precompute — see the batch tombstone above.
                    let extra30_used = lic_extra30_earliest(lic_num(old_rec, "extra30UsedAt"));
                    let extra30_until = if extra30_used > 0 { extra30_used + LIC_TRIAL_DAYS * LIC_DAY_MS } else { 0 };
                    let tombstone = serde_json::json!({
                        "installId": lic_str(old_rec, "installId"),
                        "legacyInstallIds": old_rec.get("legacyInstallIds").cloned().unwrap_or(serde_json::json!([])),
                        "trialStart": lic_num(old_rec, "trialStart"),
                        "lastSeen": lic_num(old_rec, "lastSeen").max(lic_now_ms()),
                        "maxSeen": lic_num(old_rec, "maxSeen").max(lic_num(old_rec, "lastSeen")),
                        "installSeen": lic_num(old_rec, "installSeen"),
                        "code": "", "activatedAt": 0, "verifiedAt": 0,
                        "verifiedExpiresAt": null, "verifiedType": "",
                        "hw": lic_sanitize_hw(old_rec.get("hw")),
                        "revokedCodeHash": lic_str(old_rec, "revokedCodeHash"),
                        "codeReissueCount": 0, "codeMachineId": "",
                        "extra30UsedAt": extra30_used, "extra30Until": extra30_until,
                    });
                    lic_prepared = Some(PreparedOp { op: "put".to_string(), store: "license".to_string(), id: "main".to_string(), data: Some(tombstone.to_string()) });
                }
            }
        }
    }
    drop(cache);
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM kv_store WHERE (store,id) IN
        (SELECT store,id FROM kv_import_stage WHERE token=?1 AND op='delete' AND store<>'license')",
        params![token]).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO kv_store (store,id,data)
        SELECT store,id,COALESCE(data,'') FROM kv_import_stage WHERE token=?1 AND op='put' AND store<>'license'
        ON CONFLICT(store,id) DO UPDATE SET data=excluded.data",
        params![token]).map_err(|e| e.to_string())?;
    if let Some(p) = &lic_prepared {
        lic_execute_prepared(&tx, std::slice::from_ref(p))?;
    }
    tx.execute("DELETE FROM kv_import_stage WHERE token=?1", params![token]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    if let Ok(mut map) = hashes.0.lock() { map.remove(&token); }
    lic_refresh_cache(&conn, &gate);
    Ok(staged)
}

// ══════════ E32: إصدار المخطط والترقية ══════════
// كل قاعدة تحمل PRAGMA user_version. الترقية تضيف أو توسّع فقط، وبنسخة متحققة قبل أول خطوة.
const SCHEMA_VERSION: i64 = 1;
// خطوات الترقية بالترتيب: (الإصدار بعد الخطوة، SQL). فارغة الآن لأن الشكل الحالي هو 1.
const MIGRATIONS: &[(i64, &str)] = &[];

fn user_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| format!("تعذّر قراءة إصدار المخطط: {}", e))
}

fn kv_table_exists(conn: &Connection) -> Result<bool, String> {
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='kv_store'",
            [],
            |r| r.get(0),
        )
        .map_err(|e| format!("تعذّر فحص المخطط: {}", e))?;
    Ok(n > 0)
}

fn create_schema(conn: &Connection) -> Result<(), String> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS kv_store (
            store TEXT NOT NULL,
            id    TEXT NOT NULL,
            data  TEXT NOT NULL,
            PRIMARY KEY (store, id)
        )",
        [],
    )
    .map_err(|e| format!("فشل إنشاء جدول kv_store: {}", e))?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_kv_store ON kv_store(store)", [])
        .map_err(|e| format!("فشل إنشاء الفهرس: {}", e))?;
    ensure_perf_indexes(conn)?;
    Ok(())
}

// نسخة من ملف القاعدة قبل أي ترقية: نسخ ثم قراءة عكسية ومقارنة بصمة، ولا ترقية بلا نسخة متحققة
fn backup_db_before_migration(
    conn: &Connection,
    db_path: &std::path::Path,
    to: i64,
) -> Result<std::path::PathBuf, String> {
    // N-14, نفس العيب في شبكة الأمان: النسخة «المتحققة» كانت تقارن الملف الأساسي بنسخة منه، وذلك صحيح
    // حتى لو الـ WAL لسه مفتوح. نتيجة التثبيت تُقرأ، والحاجز يوقف بدل نسخة ناقصة.
    let (busy, _log, _ckpt): (i64, i64, i64) = conn
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| format!("تعذّر تثبيت آخر الكتابات قبل نسخة الترقية: {}", e))?;
    if busy != 0 {
        return Err("آخر الكتابات ما زالت مفتوحة في برنامج آخر — أُوقفت الترقية قبل أخذ نسخة ناقصة.".to_string());
    }
    let dir = db_path.parent().ok_or("مسار قاعدة البيانات غير صالح")?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let target = dir.join(format!("rikaz_db_before_v{}_{}.db", to, stamp));
    std::fs::copy(db_path, &target).map_err(|e| format!("تعذّر نسخ قاعدة البيانات قبل الترقية: {}", e))?;
    let src_sha = sha256_file(db_path)?;
    let dst_sha = sha256_file(&target)?;
    let src_sha_after = sha256_file(db_path)?;
    if src_sha != src_sha_after {
        return Err(format!(
            "قاعدة البيانات اتغيّرت أثناء أخذ نسخة الترقية — أُوقفت الترقية. النسخة: {}",
            target.display()
        ));
    }
    if src_sha != dst_sha {
        return Err(format!(
            "النسخة قبل الترقية لا تطابق الأصل — أُوقفت الترقية. النسخة: {}",
            target.display()
        ));
    }
    Ok(target)
}

fn init_db(conn: &mut Connection, db_path: &std::path::Path) -> Result<(), String> {
    let version = user_version(conn)?;
    if version < 0 {
        return Err(format!("إصدار مخطط قاعدة البيانات سالب ({}) — لم يُلمس الملف.\nمسار القاعدة: {}", version, db_path.display()));
    }
    if kv_table_exists(conn)? {
        let cols: Vec<String> = {
            let mut st = conn.prepare("PRAGMA table_info(kv_store)").map_err(|e| e.to_string())?;
            let rows = st.query_map([], |r| r.get::<_, String>(1)).map_err(|e| e.to_string())?;
            let mut v = Vec::new();
            for r in rows { v.push(r.map_err(|e| e.to_string())?); }
            v
        };
        if cols != vec!["store".to_string(), "id".to_string(), "data".to_string()] {
            return Err(format!("شكل جدول kv_store غير متوقع ({:?}) — لم يُلمس الملف.\nمسار القاعدة: {}", cols, db_path.display()));
        }
    }
    if version > SCHEMA_VERSION {
        return Err(format!(
            "قاعدة البيانات من إصدار أحدث ({}) والبرنامج أقدم ({}).\nلم يُلمس الملف.\nمسار القاعدة: {}",
            version,
            SCHEMA_VERSION,
            db_path.display()
        ));
    }
    if !kv_table_exists(conn)? {
        create_schema(conn)?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)
            .map_err(|e| format!("تعذّر وسم إصدار المخطط: {}", e))?;
        return Ok(());
    }
    let from = if version == 0 { 1 } else { version };   // ملفات العملاء الحالية = إصدار 1
    if from < SCHEMA_VERSION {
        let copy = backup_db_before_migration(conn, db_path, from)?;
        for (to, sql) in MIGRATIONS.iter().filter(|(to, _)| *to > from) {
            let tx = conn.transaction().map_err(|e| e.to_string())?;
            tx.execute_batch(sql).map_err(|e| {
                format!(
                    "فشلت خطوة الترقية إلى {}: {}\nالنسخة قبل الترقية: {}",
                    to,
                    e,
                    copy.display()
                )
            })?;
            tx.pragma_update(None, "user_version", *to).map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
        }
    }
    if version == 0 {
        conn.pragma_update(None, "user_version", from)
            .map_err(|e| format!("تعذّر وسم إصدار المخطط: {}", e))?;
    }
    // note55: additive performance indexes on existing books too. No schema
    // version bump: an older build ignores them, so downgrade stays possible.
    ensure_perf_indexes(conn)?;
    Ok(())
}

// E21: فشل التهيئة لا يعمل panic — نافذة عربية فيها المشكلة والمسارات وخيار فتح المجلد، وسجل خطأ
fn fail_startup(dir: &std::path::Path, message: &str) -> ! {
    let _ = std::fs::create_dir_all(dir);
    let log = dir.join("startup-error.log");
    let _ = std::fs::write(&log, message);
    let text = format!(
        "{}\n\nمجلد البيانات: {}\nسجل الخطأ: {}",
        message,
        dir.display(),
        log.display()
    );
    let _ = rfd::MessageDialog::new()
        .set_title("تعذّر فتح قاعدة البيانات")
        .set_description(&text)
        .set_level(rfd::MessageLevel::Error)
        .show();
    std::process::exit(1);
}

// E22: نقل قاعدة موجودة من Roaming إلى Local مرة واحدة، بالتحقق قبل الفتح.
// الأصل يُترك كما هو (مسار رجوع)، والنسخة لا تُفتح إلا بعد تطابق البصمة.
fn migration_refusal_path(src: &std::path::Path) -> std::path::PathBuf {
    src.with_file_name("rosetta.migration-refused.txt")
}

// ثلاثة أحوال، لا حالتان: موجود، غائب، وما ينفعش نعرف. الحالة التالتة توقف — «مش قادر أقرأ» مش «مفيش».
#[derive(Debug, PartialEq)]
enum PathState {
    Absent,
    Present,
    Unreadable(String),
}
fn path_state(p: &std::path::Path) -> PathState {
    match std::fs::metadata(p) {
        Ok(_) => PathState::Present,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => PathState::Absent,
        Err(e) => PathState::Unreadable(e.to_string()),
    }
}

// ملاحظة على ذراع Unreadable: على ويندوز، مجلد مُعاد توجيهه لقرص مش موصول وقت الدخول بيرجّع
// ERROR_PATH_NOT_FOUND، وstd بيحوّله لـ NotFound، فبيتقرأ «غائب». يعني الذراع دي بتغطي رفض الصلاحية
// والمشاركة المش متاحة، ومش بتغطي حرف القرص اللي اختفى. مكتوبة هنا بدل ما القارئ يفترض إنها بتغطي كل حاجة.
// R-025 (Band B): the migration marker is a state file, written atomically (temp + sync +
// rename), with two states. Power loss after the destination rename no longer needs a human
// to delete the marker: `committed` finishes the tombstone on next launch. A marker absent
// while BOTH databases exist is a named stop (resurrection / old version still writing),
// never a silent pick. Directory fsync stays best-effort (sync_dir); Windows device proof
// of kill-at-each-transition remains open and is named in the report.
#[derive(Debug, PartialEq, Clone)]
enum MarkerState {
    Started,
    Committed,
}
#[derive(Debug, PartialEq, Clone)]
struct MigrationMarker {
    state: MarkerState,
    sha256: Option<String>,
    tombstone: Option<String>,
}
fn parse_migration_marker(body: &str) -> Result<MigrationMarker, String> {
    let mut state: Option<MarkerState> = None;
    let mut sha256: Option<String> = None;
    let mut tombstone: Option<String> = None;
    let mut saw_source = false;
    for line in body.lines() {
        let (k, v) = match line.split_once('=') {
            Some((k, v)) => (k.trim(), v.trim()),
            None => continue,
        };
        match k {
            "state" => {
                state = Some(match v {
                    "started" => MarkerState::Started,
                    "committed" => MarkerState::Committed,
                    other => return Err(format!("حالة علامة ترحيل غير معروفة: {}", other)),
                })
            }
            "sha256" => sha256 = Some(v.to_string()),
            "tombstone" => tombstone = Some(v.to_string()),
            "source" => saw_source = true,
            _ => {}
        }
    }
    if !saw_source {
        return Err("علامة الترحيل ناقصة (بلا source)".to_string());
    }
    // legacy marker (pre-Band B) has no state= : it was written before any move, so Started
    Ok(MigrationMarker { state: state.unwrap_or(MarkerState::Started), sha256, tombstone })
}
fn write_marker_atomic(path: &std::path::Path, body: &str) -> Result<(), String> {
    use std::io::Write;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = path.with_file_name(format!(".migration-marker-{}-{}.tmp", std::process::id(), nanos));
    {
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
            .map_err(|e| format!("تعذّر كتابة علامة الترحيل المؤقتة ({}): {}", tmp.display(), e))?;
        f.write_all(body.as_bytes())
            .map_err(|e| format!("تعذّر كتابة علامة الترحيل ({}): {}", tmp.display(), e))?;
        f.sync_all().map_err(|e| format!("تعذّر تثبيت علامة الترحيل على القرص: {}", e))?;
    }
    // Windows rename does not replace: remove first. A crash in between leaves no marker
    // with both databases present, which recovery stops on by name — safe, never silent.
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("تعذّر استبدال علامة الترحيل ({}): {}", path.display(), e)),
    }
    std::fs::rename(&tmp, path)
        .map_err(|e| format!("تعذّر تثبيت علامة الترحيل ({}): {}", path.display(), e))?;
    if let Some(parent) = path.parent() {
        sync_dir(parent);
    }
    Ok(())
}

#[derive(Debug, PartialEq)]
enum Recovery {
    Proceed,
    RetryMigration,
    FinishTombstone,
    Stop(String),
}
// Pure decision: marker (None = absent, Err = unreadable/corrupt), source state,
// destination state, verified content match (only computed when both files exist).
fn migration_recovery(
    marker: &Result<Option<MigrationMarker>, String>,
    src: &PathState,
    dst: &PathState,
    verified_match: Option<bool>,
    src_path: &std::path::Path,
    dst_path: &std::path::Path,
    marker_path: &std::path::Path,
) -> Recovery {
    let stop_both = || Recovery::Stop(format!(
        "توجد قاعدتا بيانات معًا بلا علامة ترحيل — لم يُفتح البرنامج ولم يُختر أيٌّ منهما.\nالقديمة: {}\nالجديدة: {}\nقد تكون النسخة القديمة من البرنامج ما زالت تكتب في القديمة: أغلقها، وراجع النسختين (أو النسخ الاحتياطية) قبل أي خطوة.",
        src_path.display(), dst_path.display()));
    match marker {
        Err(why) => Recovery::Stop(format!(
            "تعذّر قراءة علامة الترحيل ({}) — لم يُفتح البرنامج حتى يُتأكد من حال الترحيل.\nالسبب: {}",
            marker_path.display(), why)),
        Ok(None) => match (src, dst) {
            (PathState::Present, PathState::Present) => stop_both(),
            (_, PathState::Unreadable(why)) => Recovery::Stop(format!(
                "تعذّر قراءة قاعدة البيانات المحلية ({}) — لم يُفتح البرنامج بدل ما يستبدلها بقاعدة قديمة.\nالسبب: {}",
                dst_path.display(), why)),
            (PathState::Unreadable(why), PathState::Absent) => Recovery::Stop(format!(
                "تعذّر قراءة قاعدة البيانات القديمة ({}) — لم يُفتح البرنامج بدل ما يفتح قاعدة محلية يتيمة.\nالسبب: {}",
                src_path.display(), why)),
            _ => Recovery::Proceed,
        },
        Ok(Some(m)) => match m.state {
            MarkerState::Started => match dst {
                PathState::Absent => match src {
                    PathState::Unreadable(why) => Recovery::Stop(format!(
                        "تعذّر قراءة قاعدة البيانات القديمة ({}) أثناء استكمال الترحيل.\nالسبب: {}",
                        src_path.display(), why)),
                    _ => Recovery::RetryMigration,
                },
                PathState::Present => match verified_match {
                    Some(true) => Recovery::FinishTombstone,
                    _ => Recovery::Stop(format!(
                        "ترحيل قاعدة البيانات لم يكتمل، والنسخة الجديدة لا تطابق القديمة — لم يُفتح البرنامج.\nالقديمة: {}\nالجديدة: {}\nعلامة الترحيل: {}\nأغلق النسخة القديمة من البرنامج، وراجع النسختين قبل أي حذف.",
                        src_path.display(), dst_path.display(), marker_path.display())),
                },
                PathState::Unreadable(why) => Recovery::Stop(format!(
                    "تعذّر قراءة قاعدة البيانات المحلية ({}) أثناء استكمال الترحيل.\nالسبب: {}",
                    dst_path.display(), why)),
            },
            MarkerState::Committed => match dst {
                PathState::Present => Recovery::FinishTombstone,
                PathState::Absent => Recovery::Stop(format!(
                    "علامة الترحيل تقول إن النسخة الجديدة حُلّت في مكانها، لكنها غير موجودة ({}) — لم يُفتح البرنامج.\nالقديمة: {}\nراجع النسخ الاحتياطية قبل أي خطوة.",
                    dst_path.display(), src_path.display())),
                PathState::Unreadable(why) => Recovery::Stop(format!(
                    "تعذّر قراءة قاعدة البيانات المحلية ({}) أثناء استكمال الترحيل.\nالسبب: {}",
                    dst_path.display(), why)),
            },
        },
    }
}
// Finish a committed (or verified started) migration: tombstone the source, write the
// proof marker, delete the state marker. Destination content is verified first.
fn finish_tombstone(
    src: &std::path::Path,
    dst: &std::path::Path,
    marker_path: &std::path::Path,
    marker: &MigrationMarker,
) -> Result<(), String> {
    let dst_sha = sha256_file(dst)?;
    if let Some(want) = &marker.sha256 {
        if &dst_sha != want {
            return Err(format!(
                "النسخة الجديدة ({}) لا تطابق بصمة الترحيل المسجّلة — لم يُمَس شيء.\nالقديمة: {}",
                dst.display(), src.display()));
        }
    } else if src.exists() {
        let src_sha = sha256_file(src)?;
        if src_sha != dst_sha {
            return Err(format!(
                "النسخة الجديدة ({}) لا تطابق القديمة ({}) — لم يُمَس شيء.",
                dst.display(), src.display()));
        }
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let tomb = marker
        .tombstone
        .as_ref()
        .map(std::path::PathBuf::from)
        .filter(|t| !t.exists() || !src.exists())
        .unwrap_or_else(|| unique_tombstone(src, now));
    if src.exists() {
        std::fs::rename(src, &tomb).map_err(|e| format!(
            "نُسخت قاعدة البيانات إلى {}، والنسخة القديمة ما زالت في مكانها {}.\nتعذّر تنحيتها: {}.\nأغلق البرنامج القديم ثم افتح هذا البرنامج.",
            dst.display(), src.display(), e))?;
        for suffix in ["-wal", "-shm"] {
            let s = std::path::PathBuf::from(format!("{}{}", src.display(), suffix));
            if s.exists() {
                let a = std::path::PathBuf::from(format!("{}{}", tomb.display(), suffix));
                std::fs::rename(&s, &a).map_err(|e| format!(
                    "نُقلت القاعدة القديمة إلى {} لكن تعذّر نقل {}: {}", tomb.display(), s.display(), e))?;
            }
        }
    }
    let proof = std::path::PathBuf::from(format!("{}.migration.txt", tomb.display()));
    let body = format!(
        "source={}\narchived={}\ndestination={}\nsha256={}\nmigratedAtUnix={}\n",
        src.display(), tomb.display(), dst.display(), dst_sha, now);
    std::fs::write(&proof, body).map_err(|e| format!(
        "نُقلت القاعدة القديمة إلى {} لكن تعذّر كتابة ملف الإثبات ({}): {}",
        tomb.display(), proof.display(), e))?;
    match std::fs::remove_file(marker_path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("تم الترحيل لكن تعذّر مسح علامة الترحيل ({}): {}", marker_path.display(), e)),
    }
}

fn unique_tombstone(src: &std::path::Path, stamp: u64) -> std::path::PathBuf {
    let mut tomb = std::path::PathBuf::from(format!("{}.migrated-{}", src.display(), stamp));
    let mut n = 0;
    while tomb.exists() {
        n += 1;
        tomb = std::path::PathBuf::from(format!("{}.migrated-{}-{}", src.display(), stamp, n));
    }
    tomb
}

// كل مخزن: عدده ومعرّفاته. العدد لوحده بيخفي مخزن ناقص لو المجموع صادف نفسه.
fn store_fingerprint(conn: &Connection) -> Result<Vec<(String, i64, String)>, String> {
    let mut stores: Vec<String> = Vec::new();
    {
        let mut st = conn
            .prepare("SELECT DISTINCT store FROM kv_store ORDER BY store")
            .map_err(|e| format!("تعذّر قراءة قائمة المخازن: {}", e))?;
        let rows = st
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| format!("تعذّر قراءة قائمة المخازن: {}", e))?;
        for r in rows {
            stores.push(r.map_err(|e| format!("تعذّر قراءة قائمة المخازن: {}", e))?);
        }
    }
    let mut out = Vec::new();
    for store in stores {
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM kv_store WHERE store = ?1", params![store], |r| r.get(0))
            .map_err(|e| format!("تعذّر عدّ {}: {}", store, e))?;
        let mut ids = String::new();
        {
            let mut st = conn
                .prepare("SELECT id FROM kv_store WHERE store = ?1 ORDER BY id")
                .map_err(|e| format!("تعذّر قراءة معرّفات {}: {}", store, e))?;
            let rows = st
                .query_map(params![store], |r| r.get::<_, String>(0))
                .map_err(|e| format!("تعذّر قراءة معرّفات {}: {}", store, e))?;
            for r in rows {
                ids.push_str(&r.map_err(|e| format!("تعذّر قراءة معرّفات {}: {}", store, e))?);
                ids.push('\u{1f}');
            }
        }
        out.push((store, n, ids));
    }
    Ok(out)
}

fn move_db_to_local(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    // N-14. التصميم، وسبب كل جزء:
    //  • النسخة تتكتب في مسار مؤقت جوه Local، مش في المسار النهائي: قاعدة ناقصة صفر بايت هي قاعدة صالحة
    //    بتفتح، وquick_check بيقول ok، والمحل يبدأ فاضي بلا أي رسالة؛
    //  • علامة رفض تتكتب جنب الأصل قبل أي خطوة وتتمسح في النجاح وحده، فالرفض بيفضل مع اللقطة الجاية
    //    بدل ما بوّابة «مفيش قاعدة» تنساه؛
    //  • كل مخزن يتقارن بعدده وبمعرّفاته، لأن مجموع متساوي بيخفي مخزن ناقص؛
    //  • نتيجة التثبيت (checkpoint) بتتقري، لأن الحاجز busy نتيجة مش خطأ؛
    //  • مفيش حذف ولا إعادة تسمية للأصل قبل ما النسخة تتحط في مكانها وتتقري تاني؛
    //  • مفيش خطأ بيترمى: نسخ أو نقل أو مسح فاشل = وقوف برسالة فيها المسارات.
    let refusal = migration_refusal_path(src);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    write_marker_atomic(
        &refusal,
        &format!("state=started\nsource={}\ndestination={}\nstartedUnix={}\n", src.display(), dst.display(), now),
    )
    .map_err(|e| format!("تعذّر كتابة علامة بدء الترحيل ({}) جنب القاعدة القديمة: {}", refusal.display(), e))?;

    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("تعذّر إنشاء مجلد البيانات: {}", e))?;
    }

    // 1) ثبّت آخر الكتابات، واقرأ نتيجة التثبيت نفسها.
    let src_rows: Vec<(String, i64, String)>;
    {
        let conn = Connection::open(src)
            .map_err(|e| format!("تعذّر فتح قاعدة البيانات القديمة ({}): {}", src.display(), e))?;
        // مهلة الانتظار لو فشلت، سلوك التثبيت بيتغيّر في صمت — فوقوف
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| format!("تعذّر ضبط مهلة انتظار القاعدة القديمة ({}): {}", src.display(), e))?;
        let (busy, _log, _ckpt): (i64, i64, i64) = conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(|e| format!("تعذّر تثبيت آخر الكتابات في القاعدة القديمة ({}): {}", src.display(), e))?;
        if busy != 0 {
            return Err(format!(
                "آخر الكتابات في قاعدة البيانات القديمة ما زالت مفتوحة في برنامج آخر ({}).\nأغلق البرنامج القديم ثم افتح هذا البرنامج مرة أخرى. لم يُمَس أي ملف.",
                src.display()
            ));
        }
        src_rows = store_fingerprint(&conn)?;
    }
    // الـ WAL لازم يكون فاضي بعد التثبيت، وإلا النسخة ناقصة
    let src_wal = std::path::PathBuf::from(format!("{}-wal", src.display()));
    if src_wal.exists() {
        // قراءة فاشلة للحجم ما يصحّش تعدّي الفحص كإن الملف فاضي
        let len = std::fs::metadata(&src_wal)
            .map_err(|e| format!("تعذّر قراءة حجم ملف الكتابة المؤقتة ({}): {}", src_wal.display(), e))?
            .len();
        if len > 0 {
            return Err(format!(
                "ملف الكتابة المؤقتة ({}) ما زال فيه بيانات بعد التثبيت — لم تُنسخ القاعدة.\nأغلق البرنامج القديم وأعد فتح هذا البرنامج.",
                src_wal.display()
            ));
        }
    }

    // 2) النسخة في مسار مؤقت، والبصمة تتطابق قبل أي نقل.
    if dst.exists() {
        return Err(format!("قاعدة البيانات المحلية موجودة أصلًا ({}) — رُفض الترحيل فوقها.", dst.display()));
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let temp = dst.with_file_name(format!("rosetta.db.migrating-{}-{}", now, nanos));
    let src_sha = sha256_file(src)?;
    {
        use std::io::{Read, Write};
        let mut inp = std::fs::File::open(src).map_err(|e| format!("تعذّر فتح قاعدة البيانات القديمة: {}", e))?;
        let mut out = std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)
            .map_err(|e| format!("تعذّر إنشاء النسخة المؤقتة {}: {}", temp.display(), e))?;
        let mut buf = [0u8; 65536];
        loop { let n = inp.read(&mut buf).map_err(|e| e.to_string())?; if n == 0 { break; }
               out.write_all(&buf[..n]).map_err(|e| e.to_string())?; }
        out.sync_all().map_err(|e| format!("تعذّر تثبيت النسخة المؤقتة على القرص: {}", e))?;
    }
    if let Some(parent) = temp.parent() { sync_dir(parent); }
    let temp_sha = sha256_file(&temp)?;
    if src_sha != temp_sha {
        std::fs::remove_file(&temp)
            .map_err(|e| format!("تعذّر مسح النسخة المؤقتة غير المطابقة ({}): {}", temp.display(), e))?;
        return Err(format!(
            "نسخة قاعدة البيانات لا تطابق الأصل — لم يُفتح البرنامج، ولم يُمَس شيء.\nالأصل: {}\nالنسخة المؤقتة: {}",
            src.display(),
            temp.display()
        ));
    }

    // 3) النسخة المؤقتة تُفتح وتُقرأ: كل مخزن بعدده وبمعرّفاته، وتُقارن بالأصل.
    let dst_rows: Vec<(String, i64, String)> = {
        let c = Connection::open(&temp)
            .map_err(|e| format!("تعذّر فتح النسخة المؤقتة ({}) للتحقق: {}", temp.display(), e))?;
        store_fingerprint(&c)?
    };
    if dst_rows != src_rows {
        let listing = |rows: &Vec<(String, i64, String)>| {
            rows.iter().map(|(s, n, _)| format!("{}={}", s, n)).collect::<Vec<_>>().join(", ")
        };
        let msg = format!(
            "محتويات النسخة لا تطابق الأصل مخزنًا بمخزن — لم يُفتح البرنامج، ولم تُمَس القاعدة القديمة.\nالأصل: {}\nالنسخة: {}\nفي الأصل: {}\nفي النسخة: {}",
            src.display(),
            temp.display(),
            listing(&src_rows),
            listing(&dst_rows)
        );
        std::fs::remove_file(&temp)
            .map_err(|e| format!("{} (وفشل مسح النسخة المؤقتة {}: {})", msg, temp.display(), e))?;
        return Err(msg);
    }

    // 3.5) الأصل يُقرأ تاني قبل أي نقل، وبالهوية وبالمحتوى. القراءة الأولى كانت أسماء مخازن وأعداد
    // ومعرّفات — وتعديل صف موجود بيحافظ على التلاتة، فالفحص يعدّي والمحل يفتح على نسخة أقدم. البصمة
    // هي اللي بتفرّق. وترتيبها قبل النقل مقصود: رفضٌ بعد النقل بيخلي النسخة القديمة في المكان النهائي.
    {
        let c = Connection::open(src).map_err(|e| {
            format!("تعذّر فتح القاعدة القديمة ({}) للمراجعة الأخيرة قبل تنحيتها: {}", src.display(), e)
        })?;
        let again = store_fingerprint(&c)?;
        let src_sha_again = sha256_file(src)?;
        if src_sha_again != src_sha {
            return Err(format!(
                "قاعدة البيانات القديمة اتغيّرت في محتواها أثناء الترحيل ({}) — نفس الأعداد والمعرّفات لا تكفي: صف موجود اتعدّل.\nلم يُمَس أي مكان نهائي.\nأغلق البرنامج القديم ثم افتح هذا البرنامج مرة أخرى.",
                src.display()
            ));
        }
        if again != src_rows {
            return Err(format!(
                "قاعدة البيانات القديمة اتغيّرت أثناء الترحيل ({}).\nالنسخة الجديدة في مكانها ومطابقة للقطة أقدم، والقديمة فيها أحدث — لم يُمَس الأصل.\nأغلق البرنامج القديم ثم افتح هذا البرنامج مرة أخرى.",
                src.display()
            ));
        }
    }

    // 4) النقل إلى المكان النهائي في خطوة واحدة، ثم قراءة من المكان النهائي.
    if dst.exists() {
        return Err(format!("ظهرت قاعدة محلية أثناء الترحيل ({}) — رُفض الكتابة فوقها.", dst.display()));
    }
    std::fs::rename(&temp, dst)
        .map_err(|e| format!("تعذّر نقل النسخة إلى مكانها النهائي ({}): {}", dst.display(), e))?;
    if let Some(parent) = dst.parent() { sync_dir(parent); }
    {
        let c = Connection::open(dst)
            .map_err(|e| format!("تعذّر فتح القاعدة في مكانها الجديد ({}) بعد النقل: {}", dst.display(), e))?;
        let back = store_fingerprint(&c)?;
        if back != src_rows {
            return Err(format!(
                "النسخة في مكانها الجديد لا تُقرأ كما كُتبت ({}) — الأصل لم يُمَس.\nفي الأصل: {}",
                dst.display(),
                src_rows.iter().map(|(s, n, _)| format!("{}={}", s, n)).collect::<Vec<_>>().join(", ")
            ));
        }
    }

    // 4.5) R-025: علامة committed قبل التنحية — انقطاع الكهرباء بعد النقل يُستكمل وحده
    // في الفتحة الجاية (finish_tombstone) بدل وقوف يحتاج حذف علامة بيد إنسان.
    let tomb = unique_tombstone(src, now);
    write_marker_atomic(
        &refusal,
        &format!("state=committed\nsource={}\ndestination={}\nsha256={}\ntombstone={}\nstartedUnix={}\n",
            src.display(), dst.display(), src_sha, tomb.display(), now),
    )?;
    std::fs::rename(src, &tomb).map_err(|e| {
        // الرسالة تسمّي المسارات اللي موجودة فعلًا: القديمة لسه في مكانها، والجديدة اتحطت.
        format!(
            "نُسخت قاعدة البيانات إلى {}، والنسخة القديمة ما زالت في مكانها {}.\nتعذّر تنحيتها: {}.\nلم يُفتح البرنامج؛ أغلق البرنامج القديم ثم افتح هذا البرنامج.",
            dst.display(),
            src.display(),
            e
        )
    })?;
    // ملفات الكتابة المؤقتة الفاضية تتنحّى معها. الـ -shm ما بيتنسخش: فهرس ذاكرة مشترك، SQLite بيعيد بناءه.
    for suffix in ["-wal", "-shm"] {
        let s = std::path::PathBuf::from(format!("{}{}", src.display(), suffix));
        if s.exists() {
            let a = std::path::PathBuf::from(format!("{}{}", tomb.display(), suffix));
            std::fs::rename(&s, &a).map_err(|e| {
                format!("نُقلت القاعدة القديمة إلى {} لكن تعذّر نقل {}: {}", tomb.display(), s.display(), e)
            })?;
        }
    }

    // 6) ملف الإثبات بعد النجاح، وعلامة الرفض تتمسح — النجاح وحده هو اللي بيمسحها.
    let marker = std::path::PathBuf::from(format!("{}.migration.txt", tomb.display()));
    let body = format!(
        "source={}\narchived={}\ndestination={}\nsha256={}\nstores={}\nmigratedAtUnix={}\n",
        src.display(),
        tomb.display(),
        dst.display(),
        src_sha,
        src_rows.iter().map(|(s, n, _)| format!("{}={}", s, n)).collect::<Vec<_>>().join(","),
        now
    );
    std::fs::write(&marker, body).map_err(|e| {
        format!("نُقلت القاعدة القديمة إلى {} لكن تعذّر كتابة ملف الإثبات ({}): {}", tomb.display(), marker.display(), e)
    })?;
    // العلامة اللي مش موجودة أصلًا مش سبب لوقف برنامج خلّص ترحيله
    match std::fs::remove_file(&refusal) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => {
            return Err(format!("تم الترحيل لكن تعذّر مسح علامة البدء ({}): {}", refusal.display(), e))
        }
    }
    Ok(())
}

// E92: صيانة القاعدة. تُنفَّذ عند الخروج فقط، وبتكاليف محدودة:
// PRAGMA optimize لتحديث إحصاءات المخطط، ثم VACUUM لو الصفحات الحرة كبيرة، ثم تفريغ WAL.
fn maintenance_on_exit(conn: &Connection) {
    let _ = conn.execute_batch("PRAGMA optimize;");
    let free: i64 = conn.query_row("PRAGMA freelist_count", [], |r| r.get(0)).unwrap_or(0);
    let pages: i64 = conn.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap_or(0);
    // VACUUM يعيد كتابة الملف كاملًا، فلا نعمله غير لو المساحة المهدورة تستاهل (>20% وأكثر من 200 صفحة)
    if pages > 0 && free > 50 && (free as f64) / (pages as f64) > 0.10 {
        let _ = conn.execute_batch("VACUUM;");
    }
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
}

// E92: فحص سلامة سريع عند البدء. لو رجّع غير ok، نأخذ نسخة من الملف قبل أي إصلاح وننبّه المستخدم
// بالعربية — ولا نصلح شيئًا تلقائيًا.
// R-065: الرفض لا يكون طريقًا مسدودًا. الرسالة تحمل اسم أحدث نسخة احتياطية وتاريخها ومجلدها، أو تقول إنها لم
// تجد نسخة وتشير إلى مجلد النسخ، ثم تعطي الخطوة التي تُعيد المحل إلى العمل. رفض بلا مخرج يُحوّل ملفًا تالفًا
// إلى محل لا يعمل ولا سبيل له للعودة.
fn newest_backup_in(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    let rd = std::fs::read_dir(dir).ok()?;
    let mut best: Option<(std::time::SystemTime, std::path::PathBuf)> = None;
    for e in rd.flatten() {
        let p = e.path();
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !name.starts_with("rikaz_auto_backup_") || !name.ends_with(".json") {
            continue;
        }
        let t = e
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        if best.as_ref().map(|(bt, _)| t > *bt).unwrap_or(true) {
            best = Some((t, p));
        }
    }
    best.map(|(_, p)| p)
}

fn refusal_message(reason: &str, db_path: &std::path::Path) -> String {
    let folder = default_backup_dir();
    let newest = if folder.as_os_str().is_empty() {
        None
    } else {
        newest_backup_in(&folder)
    };
    let mut m = format!(
        "لم يُفتح البرنامج: قاعدة البيانات لم تجتز فحص السلامة.\n{}\n\nمسار القاعدة:\n{}\n\n",
        reason,
        db_path.display()
    );
    match newest {
        Some(p) => {
            // اسم الملف يحمل تاريخه، فهو أوضح من طابع زمني خام
            m.push_str(&format!(
                "أحدث نسخة احتياطية وجدتها:\n{}\nفي المجلد:\n{}\n\n",
                p.file_name().and_then(|n| n.to_str()).unwrap_or(""),
                folder.display()
            ));
            m.push_str("للعودة إلى العمل: أغلق البرنامج، أضف \".bad\" إلى نهاية اسم ملف القاعدة أعلاه وإلى ملفي -wal و-shm إن وُجدا بنفس الاسم (فلا يُمحى شيء، ويبقى للمراجعة)، ثم افتح البرنامج من جديد — سيبدأ فارغًا، ومن الإعدادات ▸ النسخ الاحتياطي استعد النسخة المذكورة أعلاه.");
        }
        None => {
            m.push_str(&format!(
                "لم أجد أي نسخة احتياطية في المجلد:\n{}\nإن كنت تحفظ نسخًا في مجلد آخر اخترته من الإعدادات، فابحث فيه عن ملف يبدأ بـ rikaz_auto_backup_.\n\n",
                folder.display()
            ));
            m.push_str("للعودة إلى العمل: أغلق البرنامج، أضف \".bad\" إلى نهاية اسم ملف القاعدة أعلاه وإلى ملفي -wal و-shm إن وُجدا، ثم افتح البرنامج من جديد — سيبدأ فارغًا، واستعد أحدث نسخة لديك من الإعدادات ▸ النسخ الاحتياطي.");
        }
    }
    m
}

// R-065: الفحص الصحيح وحده، بلا نافذة ولا نسخ ولا سجل — حتى يُختبر ترتيب البدء بلا تطبيق Tauri.
fn integrity_check(conn: &Connection) -> Result<(), String> {
    let res: Result<String, _> = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0));
    match res {
        Ok(v) if v == "ok" => Ok(()),
        Ok(v) => Err(v),
        Err(e) => Err(format!("تعذّر فحص سلامة قاعدة البيانات: {}", e)),
    }
}

// R-065: ترتيب البدء في مكان واحد: الفحص أولًا، ولا كتابة إن رفضه.
// الفحص يُمرّر كدالة حتى يستطيع الاختبار أن يثبت أن الترتيب هو الفحص ثم التهيئة، لا العكس.
fn startup_sequence<F>(conn: &mut Connection, db_path: &std::path::Path, check: F) -> Result<(), String>
where
    F: Fn(&Connection) -> Result<(), String>,
{
    check(conn)?;
    init_db(conn, db_path)
}

fn startup_integrity_guard(conn: &Connection, db_path: &std::path::Path, app_dir: &std::path::Path, startup: &Result<(), String>) -> Option<String> {
    // 1.3.35 startup: ONE quick_check per boot. startup_sequence already ran
    // it before any write; re-running the identical full scan here doubled
    // the splash time on large books for zero extra integrity. This guard
    // now only does the copy+warning on the failure path.
    let _ = conn;
    match startup {
        Ok(()) => None,
        Err(v) => {
            let v = v.clone();
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let copy = app_dir.join(format!("rosetta.db.before-repair-{}", stamp));
            let copied = std::fs::copy(db_path, &copy).is_ok();
            if copied {
                let wal_src = db_path.with_file_name("rosetta.db-wal");
                if wal_src.exists() { let _ = std::fs::copy(&wal_src, app_dir.join(format!("rosetta.db.before-repair-{}-wal", stamp))); }
            }
            let msg = if copied {
                format!("فحص سلامة قاعدة البيانات رجّع: {}\nأُخذت نسخة قبل أي إصلاح: {}\nلم يُصلَح شيء تلقائيًا — راجع النسخة مع الدعم.", v, copy.display())
            } else {
                format!("فحص سلامة قاعدة البيانات رجّع: {}\nتعذّر أخذ نسخة قبل الإصلاح — لم يُصلَح شيء تلقائيًا، راجع الدعم قبل أي خطوة.", v)
            };
            let _ = std::fs::write(app_dir.join("integrity-warning.log"), &msg);
            let _ = rfd::MessageDialog::new()
                .set_title("تحذير: سلامة قاعدة البيانات")
                .set_description(&msg)
                .set_level(rfd::MessageLevel::Warning)
                .show();
            Some(v)
        }
    }
}

// ═══════════════════════════════════════════════════════════
//  ⬆️ التحديث داخل البرنامج — تنزيل إلى ملف مؤقت ثم تحقق ثم تثبيت
//  • الملف ينزل في مجلد updates داخل بيانات التطبيق، لا فوق نسخة البرنامج الشغّالة.
//  • أي فشل أو مقاطعة يترك النسخة الشغّالة كما هي، والملف المؤقت يُحذف.
//  • لا تثبيت قبل التحقق من بصمة الملف، والبصمة نفسها تأتي من بيان وقّعته واجهة
//    البرنامج بمفتاح عبده العام. لا يوجد أي مفتاح خاص هنا.
// ═══════════════════════════════════════════════════════════
fn updates_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let st = app
        .try_state::<UpdatesDir>()
        .ok_or_else(|| "مجلد التحديثات غير مهيأ — لم يُشتق من مجلد بيانات التطبيق".to_string())?;
    let dir = st.0.clone();
    std::fs::create_dir_all(&dir).map_err(|e| format!("تعذّر إنشاء مجلد التحديثات: {}", e))?;
    Ok(dir)
}

// المسار لازم يكون داخل مجلد التحديثات — الواجهة لا تستطيع الكتابة أو الحذف في مكان آخر
fn update_path_checked(app: &tauri::AppHandle, path: &str) -> Result<std::path::PathBuf, String> {
    check_len("مسار ملف التحديث", path.chars().count(), MAX_UPDATE_PATH)?;
    let dir = updates_dir(app)?;
    // A1 (تدقيق 1.1.45): المقارنة النصية كانت تقبل «..\..\..\أي ملف». الآن يُحلّ المجلد الأب
    // قانونيًا ويُقارن بالمجلد القانوني، والاسم لازم يكون اسم ملف مجرّد بلا فواصل ولا نقاط عليا.
    let dir_canon = std::fs::canonicalize(&dir)
        .map_err(|e| format!("تعذّر تحقّق مجلد التحديثات: {}", e))?;
    let p = std::path::PathBuf::from(path);
    let parent = p
        .parent()
        .ok_or_else(|| "مسار ملف تحديث غير صالح — مرفوض".to_string())?;
    let parent_canon = std::fs::canonicalize(parent)
        .map_err(|_| "مسار ملف التحديث غير موجود — مرفوض".to_string())?;
    if !same_dir(&dir_canon, &parent_canon) {
        return Err("مسار ملف التحديث خارج مجلد التحديثات — مرفوض".to_string());
    }
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("اسم ملف تحديث غير صالح — مرفوض".to_string());
    }
    let target = dir_canon.join(name);
    // F3 (مراجعة 2): لو الملف موجود، يُحلّ هو نفسه أيضًا — رابط رمزي مزروع يمرّ من فحص الأب وحده
    if target.exists() {
        let tcanon = std::fs::canonicalize(&target)
            .map_err(|_| "مسار ملف التحديث غير صالح — مرفوض".to_string())?;
        if !same_dir(&dir_canon, tcanon.parent().unwrap_or(&dir_canon)) {
            return Err("مسار ملف التحديث يخرج من مجلد التحديثات عبر رابط — مرفوض".to_string());
        }
        return Ok(tcanon);
    }
    Ok(target)
}

// فك ترميز base64 القياسي (بدون أي مكتبة خارجية)
fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    check_len("بيانات base64", s.len(), MAX_B64_INPUT)?;
    let mut out: Vec<u8> = Vec::with_capacity(s.len() / 4 * 3);
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for c in s.bytes() {
        let v: u32 = match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a') as u32 + 26,
            b'0'..=b'9' => (c - b'0') as u32 + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return Err("بيانات تنزيل غير صالحة".to_string()),
        };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

// اسم الملف يُبنى هنا: ملف تحديث مؤقت فقط، ولا يُقبل أي اسم آخر
#[tauri::command]
fn update_temp_file(app: tauri::AppHandle, filename: String) -> Result<String, String> {
    check_len("اسم ملف التحديث", filename.chars().count(), MAX_UPDATE_FILENAME_CHARS)?;
    let dir = updates_dir(&app)?;
    let name = std::path::Path::new(&filename)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let lower = name.to_lowercase();
    let ext_ok = lower.ends_with(".pkg") || lower.ends_with(".exe") || lower.ends_with(".msi");
    if !name.starts_with("rikaz-update-") || !ext_ok {
        return Err("اسم ملف تحديث غير مسموح".to_string());
    }
    let p = dir.join(name);
    let _ = std::fs::remove_file(&p);
    Ok(p.to_string_lossy().to_string())
}

#[tauri::command]
fn update_write_chunk(
    app: tauri::AppHandle,
    path: String,
    seq: u64,
    data: String,
) -> Result<u64, String> {
    use std::io::Write;
    // one writer at a time: the size check and the append must not race another chunk
    static WRITE_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    let _guard = WRITE_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock()
        .map_err(|e| format!("تعذّر قفل كتابة التحديث: {}", e))?;
    let p = update_path_checked(&app, &path)?;
    if data.len() > 8 * 1024 * 1024 { return Err("جزء التحديث أكبر من الحد المسموح".to_string()); }
    let bytes = b64_decode(&data)?;
    let exists = p.exists();
    let existing = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
    check_chunk(seq, exists, existing, bytes.len() as u64)?;
    let mut f = if seq == 0 {
        std::fs::File::create(&p).map_err(|e| format!("تعذّر إنشاء ملف التحديث: {}", e))?
    } else {
        std::fs::OpenOptions::new()
            .append(true)
            .open(&p)
            .map_err(|e| format!("تعذّر فتح ملف التحديث: {}", e))?
    };
    f.write_all(&bytes)
        .map_err(|e| format!("تعذّر كتابة جزء من التحديث: {}", e))?;
    let _ = f.sync_all();
    Ok(std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0))
}

#[tauri::command]
fn update_abort(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = update_path_checked(&app, &path)?;
    let _ = std::fs::remove_file(&p);
    Ok(())
}

// B1/R-005: the installer is trusted only if Rust itself verifies the Ed25519 signature over the
// canonical manifest text with the public key embedded at build time (same env copy-dist injects
// into the page). JS can no longer self-record a hash for arbitrary bytes and have it installed.
const UPDATE_PUBLIC_KEY_B64: Option<&str> = option_env!("RIKAZ_UPDATE_PUBLIC_KEY");
// R-006: the update public key comes from deploy-target.json itself (the one
// registration copy), compiled in with include_str!. The env var remains only
// as a fallback while deploy-target is empty (CI acceptance throwaway keys /
// local loopback builds); once the owner registers the real key in
// deploy-target it wins, so Rust and the JS feed key (which build-config
// string-matches against deploy-target) can never be different keys.
const DEPLOY_TARGET_JSON: &str = include_str!("../../tools/update/deploy-target.json");
fn update_public_key_b64() -> Option<String> {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(DEPLOY_TARGET_JSON) {
        if let Some(k) = v.get("publicKey").and_then(|k| k.as_str()) {
            if !k.trim().is_empty() {
                return Some(k.trim().to_string());
            }
        }
    }
    UPDATE_PUBLIC_KEY_B64.filter(|v| !v.trim().is_empty()).map(|v| v.trim().to_string())
}
fn update_verify_signature(signed_text: &str, signature_b64: &str) -> Result<(), String> {
    use ed25519_dalek::{Signature, Verifier, VerifyingKey};
    let pub_b64 = update_public_key_b64()
        .ok_or_else(|| "المفتاح العام للتحديث غير مضمّن في هذا البناء — لا تثبيت".to_string())?;
    let pub_bytes = b64_decode(&pub_b64)?;
    let sig_bytes = b64_decode(signature_b64)?;
    let pub_arr: [u8; 32] = pub_bytes.try_into().map_err(|_| "المفتاح العام للتحديث غير صالح".to_string())?;
    let sig_arr: [u8; 64] = sig_bytes.try_into().map_err(|_| "توقيع التحديث غير صالح".to_string())?;
    let key = VerifyingKey::from_bytes(&pub_arr).map_err(|_| "المفتاح العام للتحديث غير صالح".to_string())?;
    key.verify(signed_text.as_bytes(), &Signature::from_bytes(&sig_arr))
        .map_err(|_| "توقيع التحديث لا يطابق المفتاح العام — رُفض التثبيت".to_string())
}
// Band E RK27: Rust itself refuses an update that is not NEWER than the
// running build — the page's version comparison is no longer the only gate.
// Signed text: rikaz-update-v1\n<version>\n<sha256>\n<size>\n<url>[\n<issuedAt>]
fn update_signed_version_newer(signed_text: &str, current: &str) -> bool {
    let mut lines = signed_text.lines();
    if lines.next() != Some("rikaz-update-v1") { return false; }
    let parse = |v: &str| -> Option<(u64, u64, u64)> {
        let mut it = v.trim().split('.');
        let a: u64 = it.next()?.parse().ok()?;
        let b: u64 = it.next()?.parse().ok()?;
        let c: u64 = it.next()?.parse().ok()?;
        if it.next().is_some() { return None; }
        Some((a, b, c))
    };
    match (lines.next().and_then(parse), parse(current)) {
        (Some(new), Some(cur)) => new > cur,
        _ => false,
    }
}
#[tauri::command]
fn update_verify_sha256(app: tauri::AppHandle, path: String, signed_text: String, signature: String, expected_sha256: String) -> Result<String, String> {
    check_len("النص الموقّع", signed_text.len(), MAX_SIGNED_TEXT)?;
    check_len("التوقيع", signature.len(), MAX_SIGNATURE_B64)?;
    check_len("البصمة المتوقعة", expected_sha256.len(), MAX_EXPECTED_SHA)?;
    update_verify_signature(&signed_text, &signature)?;
    if !update_signed_version_newer(&signed_text, env!("CARGO_PKG_VERSION")) {
        return Err("إصدار التحديث ليس أحدث من الإصدار الحالي — رُفض".to_string());
    }
    let p = update_path_checked(&app, &path)?;
    let digest = sha256_file(&p)?;
    if digest != expected_sha256.trim().to_lowercase() {
        return Err("بصمة ملف التحديث لا تطابق البصمة الموقّعة — رُفض".to_string());
    }
    if !signed_text.contains(&digest) {
        return Err("النص الموقّع لا يحمل بصمة هذا الملف — رُفض".to_string());
    }
    if let Some(state) = app.try_state::<UpdateVerified>() {
        if let Ok(mut g) = state.0.lock() {
            *g = Some((p.to_string_lossy().to_string(), digest.clone()));
        }
    }
    Ok(digest)
}

// تنظيف أي ملف تحديث ناقص من تشغيل سابق — لا يمس أي شيء آخر في المجلد
#[tauri::command]
fn update_cleanup(app: tauri::AppHandle) -> Result<u64, String> {
    let dir = updates_dir(&app)?;
    let mut removed = 0u64;
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten().take(MAX_SCAN_ENTRIES) {
            let p = e.path();
            let n = p.file_name().and_then(|x| x.to_str()).unwrap_or("").to_string();
            let low = n.to_lowercase();
            let ext_ok = low.ends_with(".pkg") || low.ends_with(".exe") || low.ends_with(".msi");
            if n.starts_with("rikaz-update-") && ext_ok && std::fs::remove_file(&p).is_ok() {
                removed += 1;
            }
        }
    }
    Ok(removed)
}

// التشغيل: المثبّت يبدأ، والبرنامج يُغلق، والنسخة الجديدة تفتح بعده
#[tauri::command]
fn update_apply(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = update_path_checked(&app, &path)?;
    if !p.exists() {
        return Err("ملف التحديث غير موجود — لم يُثبَّت شيء".to_string());
    }
    let canon = std::fs::canonicalize(&p)
        .map_err(|_| "ملف التحديث غير موجود — لم يُثبَّت شيء".to_string())?;
    // A2 (تدقيق 1.1.45): التثبيت مشروط بالملف الذي تحقّقت منه الواجهة في هذه الجلسة، وبألا يكون قد
    // تغيّر بعد التحقق. سابقًا كان أي ملف بامتداد غير .msi يُشغَّل مباشرة بلا توقيع ولا إذن.
    let mut verified: Option<(String, String)> = None;
    if let Some(state) = app.try_state::<UpdateVerified>() {
        if let Ok(g) = state.0.lock() {
            verified = g.clone();
        }
    }
    let (vpath, vhash) = match verified {
        Some(v) => v,
        None => return Err("لم يُتحقّق من أي ملف تحديث في هذه الجلسة — لا تثبيت".to_string()),
    };
    let vcanon = std::fs::canonicalize(&vpath).unwrap_or_else(|_| std::path::PathBuf::from(&vpath));
    if vcanon != canon {
        return Err("الملف المطلوب تثبيته ليس الملف الذي تم التحقق منه — رُفض".to_string());
    }
    if sha256_file(&p)? != vhash {
        return Err("ملف التحديث تغيّر بعد التحقق — رُفض التثبيت".to_string());
    }
    let ext = canon
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext != "msi" && ext != "exe" {
        return Err("ملف التحديث ليس مثبّتًا معروفًا (.msi أو .exe) — رُفض".to_string());
    }
    // R-036/NEW-L11: fire-and-forget is gone. A detached helper waits for THIS process
    // to exit (so the installer is not fighting locked files), runs the installer and
    // WAITS for its exit code, appends the result to updates/update-install.log, then
    // relaunches the app. 3010/1641 (success, reboot pending) still relaunch; any
    // other code is logged and the old version is reopened so the shop is never left
    // with nothing. Paths travel via environment variables, never string-quoted.
    let exe = std::env::current_exe().map_err(|e| format!("تعذّر تحديد مسار البرنامج: {}", e))?;
    let log = canon.parent().map(|d| d.join("update-install.log"))
        .unwrap_or_else(|| std::path::PathBuf::from("update-install.log"));
    let script = concat!(
        "$ErrorActionPreference='SilentlyContinue';",
        "$deadline=(Get-Date).AddSeconds(120);",
        "while((Get-Process -Id ([int]$env:RIKAZ_OLD_PID) -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline){Start-Sleep -Milliseconds 300};",
        "Start-Sleep -Milliseconds 500;",
        "if($env:RIKAZ_INSTALLER -like '*.msi'){$p=Start-Process msiexec.exe -ArgumentList @('/i',('\"'+$env:RIKAZ_INSTALLER+'\"'),'/qn','/norestart') -Wait -PassThru}",
        "else{$p=Start-Process $env:RIKAZ_INSTALLER -ArgumentList @('/S') -Wait -PassThru};",
        "$code=if($p){$p.ExitCode}else{-1};",
        "Add-Content -LiteralPath $env:RIKAZ_UPDATE_LOG -Value ((Get-Date -Format o)+' installer='+$env:RIKAZ_INSTALLER+' exit='+$code);",
        "Start-Process $env:RIKAZ_EXE"
    );
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script])
        .env("RIKAZ_OLD_PID", std::process::id().to_string())
        .env("RIKAZ_INSTALLER", &canon)
        .env("RIKAZ_EXE", &exe)
        .env("RIKAZ_UPDATE_LOG", &log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.spawn().map_err(|e| format!("تعذّر تشغيل مساعد التثبيت: {}", e))?;
    app.exit(0);
    Ok(())
}


// ═══ 1.1.92: حزمة المساعد الاختيارية (~237MB GGUF) ═══════════════════
// تعيش في app_local_data_dir/assistant-pack — خارج مجلد التثبيت، فتبقى
// بعد التحديث وإعادة التثبيت فوق النسخة، ومسح البيانات لا يمسّها (يبقيها
// مع التفعيل). التنزيل من الواجهة (fetch + Range) والكتابة هنا بترتيب
// offset صارم إلى <file>.part، ولا تفعيل قبل تحقق الحجم + SHA-256 هنا.
// محرك llama.cpp sidecar مدمج منذ 1.3.5 (بند 40): llama-cli.exe + DLLs
// بجانب ملف البرنامج في المثبّت الخفيف (tauri.light.conf.json)، يُجلب في
// CI من إصدار مثبّت بالبصمة (tools/fetch-llama-engine.ps1). infer يشغّله
// فعليًا على النموذج المنزّل؛ أي غياب/فشل ترجع الواجهة للمساعد المدمج.
struct AssistantPackDir(std::path::PathBuf);
const MAX_PACK_BYTES: u64 = 320 * 1000 * 1000;
#[derive(Debug, serde::Serialize)]
struct AssistantPackStatus {
    installed: bool,
    bytes: u64,
    #[serde(rename = "partBytes")]
    part_bytes: u64,
    sha256: String,
    dir: String,
}
fn pack_file_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name.ends_with(".gguf")
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}
fn pack_args_ok(file_name: &str, sha256: &str, size: u64) -> Result<(), String> {
    if !pack_file_name_ok(file_name) {
        return Err("اسم ملف حزمة المساعد غير مسموح".to_string());
    }
    if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()) {
        return Err("بصمة حزمة المساعد غير صالحة".to_string());
    }
    if size < 190 * 1000 * 1000 || size > MAX_PACK_BYTES {
        return Err("حجم حزمة المساعد خارج النطاق المسموح".to_string());
    }
    Ok(())
}
fn assistant_pack_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let st = app
        .try_state::<AssistantPackDir>()
        .ok_or_else(|| "مجلد حزمة المساعد غير مهيأ".to_string())?;
    let dir = st.0.clone();
    std::fs::create_dir_all(&dir).map_err(|e| format!("تعذّر إنشاء مجلد حزمة المساعد: {}", e))?;
    Ok(dir)
}
fn pack_meta_path(dir: &std::path::Path) -> std::path::PathBuf { dir.join("pack.json") }
fn pack_read_meta(dir: &std::path::Path) -> Option<serde_json::Value> {
    std::fs::read_to_string(pack_meta_path(dir))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
}
fn pack_status_in(dir: &std::path::Path, file_name: &str, sha256: &str, size: u64) -> AssistantPackStatus {
    let final_path = dir.join(file_name);
    let part_path = dir.join(format!("{}.part", file_name));
    let bytes = std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    let part_bytes = std::fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
    let meta = pack_read_meta(dir);
    let meta_ok = meta
        .as_ref()
        .map(|v| {
            v.get("fileName").and_then(|x| x.as_str()) == Some(file_name)
                && v.get("sha256").and_then(|x| x.as_str()) == Some(sha256)
                && v.get("size").and_then(|x| x.as_u64()) == Some(size)
        })
        .unwrap_or(false);
    AssistantPackStatus {
        installed: bytes == size && meta_ok,
        bytes,
        part_bytes,
        sha256: if meta_ok { sha256.to_string() } else { String::new() },
        dir: dir.to_string_lossy().to_string(),
    }
}
#[tauri::command]
fn assistant_pack_status(app: tauri::AppHandle, file_name: String, sha256: String, size: u64) -> Result<AssistantPackStatus, String> {
    pack_args_ok(&file_name, &sha256, size)?;
    let dir = assistant_pack_dir(&app)?;
    Ok(pack_status_in(&dir, &file_name, &sha256, size))
}
fn pack_begin_in(dir: &std::path::Path, file_name: &str, sha256: &str, size: u64) -> AssistantPackStatus {
    let part = dir.join(format!("{}.part", file_name));
    let part_len = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    // جزء أكبر من الحجم المعلن لا يُستأنف منه — يُحذف ويبدأ التنزيل نظيفًا
    // note47: a full-size .part whose digest is wrong is corrupt — discard
    // it here so resume re-downloads instead of failing finalize forever.
    if part_len > size
        || (part_len == size && size > 0
            && sha256_file(&part).map(|d| d != sha256).unwrap_or(true))
    {
        let _ = std::fs::remove_file(&part);
    }
    pack_status_in(dir, file_name, sha256, size)
}
#[tauri::command]
fn assistant_pack_begin(app: tauri::AppHandle, file_name: String, sha256: String, size: u64) -> Result<AssistantPackStatus, String> {
    pack_args_ok(&file_name, &sha256, size)?;
    let dir = assistant_pack_dir(&app)?;
    Ok(pack_begin_in(&dir, &file_name, &sha256, size))
}
#[tauri::command]
fn assistant_pack_truncate(app: tauri::AppHandle, file_name: String) -> Result<(), String> {
    if !pack_file_name_ok(&file_name) {
        return Err("اسم ملف حزمة المساعد غير مسموح".to_string());
    }
    let dir = assistant_pack_dir(&app)?;
    let _ = std::fs::remove_file(dir.join(format!("{}.part", file_name)));
    Ok(())
}
#[tauri::command]
fn assistant_pack_write_chunk(app: tauri::AppHandle, file_name: String, offset: u64, data: String) -> Result<u64, String> {
    use std::io::Write;
    static PACK_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    let _guard = PACK_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock()
        .map_err(|e| format!("تعذّر قفل كتابة حزمة المساعد: {}", e))?;
    if !pack_file_name_ok(&file_name) {
        return Err("اسم ملف حزمة المساعد غير مسموح".to_string());
    }
    if data.len() > 8 * 1024 * 1024 {
        return Err("جزء حزمة المساعد أكبر من الحد المسموح".to_string());
    }
    let bytes = b64_decode(&data)?;
    let dir = assistant_pack_dir(&app)?;
    let part = dir.join(format!("{}.part", file_name));
    let existing = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if offset != existing {
        return Err(format!("موضع كتابة حزمة المساعد {} لا يطابق حجم الجزء الحالي {}", offset, existing));
    }
    if existing + bytes.len() as u64 > MAX_PACK_BYTES {
        return Err("حزمة المساعد أكبر من الحد المسموح".to_string());
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&part)
        .map_err(|e| format!("تعذّر فتح جزء حزمة المساعد: {}", e))?;
    f.write_all(&bytes).map_err(|e| format!("تعذّر كتابة جزء حزمة المساعد: {}", e))?;
    let _ = f.sync_all();
    Ok(existing + bytes.len() as u64)
}
fn pack_finalize_in(dir: &std::path::Path, file_name: &str, sha256: &str, size: u64) -> Result<AssistantPackStatus, String> {
    let part = dir.join(format!("{}.part", file_name));
    let part_len = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if part_len != size {
        return Err(format!("حجم حزمة المساعد المنزّلة {} لا يطابق المعلن {} — لم تُفعَّل", part_len, size));
    }
    let digest = sha256_file(&part)?;
    if digest != sha256 {
        // note47: heal — a corrupt full-size part can never finalize;
        // delete it so the next attempt re-downloads from zero.
        let _ = std::fs::remove_file(&part);
        return Err("بصمة حزمة المساعد لا تطابق المعلنة — لم تُفعَّل، وحُذف الجزء التالف لإعادة التنزيل".to_string());
    }
    let final_path = dir.join(file_name);
    let _ = std::fs::remove_file(&final_path);
    std::fs::rename(&part, &final_path).map_err(|e| format!("تعذّر تفعيل حزمة المساعد: {}", e))?;
    let meta = serde_json::json!({"fileName": file_name, "sha256": sha256, "size": size});
    std::fs::write(pack_meta_path(dir), meta.to_string())
        .map_err(|e| format!("تعذّر حفظ بيانات حزمة المساعد: {}", e))?;
    Ok(pack_status_in(dir, file_name, sha256, size))
}
#[tauri::command]
fn assistant_pack_finalize(app: tauri::AppHandle, file_name: String, sha256: String, size: u64) -> Result<AssistantPackStatus, String> {
    pack_args_ok(&file_name, &sha256, size)?;
    let dir = assistant_pack_dir(&app)?;
    pack_finalize_in(&dir, &file_name, &sha256, size)
}
// 1.3.5 بند 40: تشغيل فعلي بمحرك llama.cpp sidecar المدمج. المحرك
// llama-cli.exe بجانب ملف البرنامج (externalBin) ومكتباته DLL بجانبه
// (resources مسطّحة)، فيجدها ويندوز في مجلد المحرك نفسه. بدائل البحث:
// RIKAZ_LLAMA_CLI (تطوير/اختبار)، مجلد الموارد، مجلد الحزمة.
fn llama_engine_candidates(app: &tauri::AppHandle, pack_dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(v) = std::env::var("RIKAZ_LLAMA_CLI") {
        if !v.trim().is_empty() { out.push(std::path::PathBuf::from(v)); }
    }
    let exe_name = if cfg!(windows) { "llama-cli.exe" } else { "llama-cli" };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            out.push(dir.join(exe_name));
            out.push(dir.join("binaries").join(exe_name));
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        out.push(res.join(exe_name));
        out.push(res.join("binaries").join(exe_name));
    }
    out.push(pack_dir.join(exe_name));
    out
}
fn llama_engine_path(app: &tauri::AppHandle, pack_dir: &std::path::Path) -> Option<std::path::PathBuf> {
    llama_engine_candidates(app, pack_dir).into_iter().find(|p| p.is_file())
}
// مخرجات llama-cli --simple-io -st: بانر، ثم "> <النص>"، ثم الرد، ثم
// "[ Prompt: ... ]" و"Exiting...". الرد هو ما بعد النص المُدخل نفسه
// وقبل سطر الأداء؛ أي شكل غير ذلك خطأ صريح ترجع بعده الواجهة للمدمج.
fn llama_parse_output(stdout: &str, prompt: &str) -> Result<String, String> {
    let after = stdout
        .split_once(prompt)
        .map(|(_, rest)| rest)
        .ok_or_else(|| "مخرجات محرك المساعد غير مفهومة".to_string())?;
    let mut text = after;
    for marker in ["\n[ Prompt:", "\nExiting..."] {
        if let Some(i) = text.find(marker) { text = &text[..i]; }
    }
    let text = text.trim().trim_start_matches('>').trim();
    if text.is_empty() {
        return Err("محرك المساعد لم يرد".to_string());
    }
    Ok(text.chars().take(4000).collect())
}
fn llama_run(engine: &std::path::Path, model: &std::path::Path, prompt: &str) -> Result<String, String> {
    use std::io::Read;
    let threads = std::thread::available_parallelism()
        .map(|n| n.get()).unwrap_or(4).clamp(2, 8);
    let mut cmd = std::process::Command::new(engine);
    cmd.arg("-m").arg(model)
        .args(["--simple-io", "-sys",
            "أعد صياغة جملة المستخدم بالعامية المصرية. حافظ على كل الأرقام والأسماء كما هي تمامًا. لا تحذف أي معلومة. اكتب الجملة الجديدة فقط بدون أي مقدمة.",
            "-p", prompt, "-st", "--no-display-prompt", "--log-disable", "--no-perf",
            "-c", "2048", "-n", "160", "--temp", "0", "--seed", "42"])
        .arg("-t").arg(threads.to_string())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    if let Some(dir) = engine.parent() { cmd.current_dir(dir); }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: لا نافذة سوداء
    }
    let mut child = cmd.spawn()
        .map_err(|e| format!("تعذّر تشغيل محرك المساعد: {}", e))?;
    // قارئان منفصلان: أنبوب ممتلئ لا يعلّق المحرك ولا البرنامج
    let mut out_pipe = child.stdout.take()
        .ok_or_else(|| "تعذّرت قراءة مخرجات محرك المساعد".to_string())?;
    let mut err_pipe = child.stderr.take()
        .ok_or_else(|| "تعذّرت قراءة أخطاء محرك المساعد".to_string())?;
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out_pipe.read_to_end(&mut buf);
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = err_pipe.read_to_end(&mut buf);
        buf
    });
    // مهلة صارمة: نموذج 350M يرد في ثوانٍ؛ 120 ثانية سقف جهاز ضعيف،
    // وبعدها يُقتل المحرك وترجع الواجهة للمساعد المدمج — لا تعليق أبدًا.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_thread.join();
                    let _ = err_thread.join();
                    return Err("محرك المساعد تأخر أكثر من 120 ثانية — أُوقف".to_string());
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(e) => return Err(format!("تعذّر انتظار محرك المساعد: {}", e)),
        }
    };
    let stdout = String::from_utf8_lossy(&out_thread.join().unwrap_or_default()).to_string();
    let stderr = String::from_utf8_lossy(&err_thread.join().unwrap_or_default()).to_string();
    if !status.success() {
        let tail: String = stderr.chars().rev().take(300).collect::<String>()
            .chars().rev().collect();
        return Err(format!("محرك المساعد فشل ({}): {}", status, tail.trim()));
    }
    llama_parse_output(&stdout, prompt)
}
#[tauri::command]
async fn assistant_pack_infer(app: tauri::AppHandle, file_name: String, prompt: String) -> Result<String, String> {
    if !pack_file_name_ok(&file_name) {
        return Err("اسم ملف حزمة المساعد غير مسموح".to_string());
    }
    check_len("نص المساعد", prompt.len(), 64 * 1024)?;
    let dir = assistant_pack_dir(&app)?;
    let model = dir.join(&file_name);
    if !model.is_file() {
        return Err("حزمة المساعد غير منزّلة".to_string());
    }
    let engine = llama_engine_path(&app, &dir)
        .ok_or_else(|| "محرك المساعد (llama-cli) غير موجود بجانب البرنامج".to_string())?;
    // خارج خيط الواجهة: الاستدلال ثوانٍ، والبرنامج يبقى مستجيبًا
    tauri::async_runtime::spawn_blocking(move || llama_run(&engine, &model, &prompt))
        .await
        .map_err(|e| format!("تعذّر تشغيل مهمة المساعد: {}", e))?
}

// 1.3.30: voice pack removed by owner decision.
#[cfg(test)]
mod assistant_pack_tests {
    use super::*;
    #[test]
    fn pack_names_and_args() {
        assert!(pack_file_name_ok("granite-4.0-350m-Q4_K_M.gguf"));
        assert!(!pack_file_name_ok("../x.gguf"));
        assert!(!pack_file_name_ok("x.exe"));
        assert!(!pack_file_name_ok("a/b.gguf"));
        assert!(pack_args_ok("m.gguf", &"a".repeat(64), 236_985_760).is_ok());
        assert!(pack_args_ok("m.gguf", &"A".repeat(64), 236_985_760).is_err());
        assert!(pack_args_ok("m.gguf", &"a".repeat(64), 10).is_err());
    }
    #[test]
    fn llama_output_parsed_after_prompt_echo() {
        let prompt = "مبيعات اليوم: 1,500.00 جنيه (3 فاتورة).";
        let stdout = format!("Loading model...\nbanner\n\n> {}\nمبيعات النهارده: 1,500.00 جنيه (3 فاتورة).\n\n[ Prompt: 177.8 t/s | Generation: 30.6 t/s ]\n\nExiting...\n", prompt);
        assert_eq!(llama_parse_output(&stdout, prompt).unwrap(),
            "مبيعات النهارده: 1,500.00 جنيه (3 فاتورة).");
        assert!(llama_parse_output("banner only", prompt).is_err());
        assert!(llama_parse_output(&format!("> {}\n\n[ Prompt: 1 t/s ]", prompt), prompt).is_err());
    }
    #[test]
    fn pack_status_part_and_installed() {
        let dir = std::env::temp_dir().join(format!("rikaz-pack-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("m.gguf.part"), vec![0u8; 5]).unwrap();
        let s = pack_status_in(&dir, "m.gguf", &"a".repeat(64), 10);
        assert!(!s.installed && s.part_bytes == 5);
        std::fs::write(dir.join("m.gguf"), vec![0u8; 10]).unwrap();
        std::fs::write(pack_meta_path(&dir),
            serde_json::json!({"fileName":"m.gguf","sha256":"a".repeat(64),"size":10}).to_string()).unwrap();
        let s = pack_status_in(&dir, "m.gguf", &"a".repeat(64), 10);
        assert!(s.installed && s.bytes == 10);
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn pack_corrupt_full_size_part_heals() {
        // note47: full-size but wrong digest -> finalize deletes the part,
        // and begin discards it too, so re-download starts from zero.
        let dir = std::env::temp_dir().join(format!("rikaz-pack-heal-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("m.gguf.part"), vec![7u8; 10]).unwrap();
        let err = pack_finalize_in(&dir, "m.gguf", &"a".repeat(64), 10).unwrap_err();
        assert!(err.contains("بصمة"));
        assert!(!dir.join("m.gguf.part").exists(), "corrupt part must be deleted");
        std::fs::write(dir.join("m.gguf.part"), vec![7u8; 10]).unwrap();
        let s = pack_begin_in(&dir, "m.gguf", &"a".repeat(64), 10);
        assert_eq!(s.part_bytes, 0, "begin must discard corrupt full-size part");
        // a correct full-size part survives begin and finalizes
        let data = vec![3u8; 10];
        std::fs::write(dir.join("m.gguf.part"), &data).unwrap();
        let digest = sha256_file(&dir.join("m.gguf.part")).unwrap();
        let s = pack_begin_in(&dir, "m.gguf", &digest, 10);
        assert_eq!(s.part_bytes, 10);
        let s = pack_finalize_in(&dir, "m.gguf", &digest, 10).unwrap();
        assert!(s.installed);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

// ═══ B6/R-030 + NEW-L5: real hardware fingerprint ═══════════════════════════
// Sources, in order: S1 SMBIOS UUID -> S2 baseboard serial -> S3 system-disk serial.
// CPU id (old "S4") is deliberately NOT used: identical CPUs would share a licence.
// Raw serials never leave this function and are never stored/exported: only
// sha256("rikaz-hw-v1|<source>|<normalized>") truncated to 32 uppercase hex —
// the same shape as the legacy installId, so code format/signature are unchanged.
// Same hardware after reinstall/format => same fingerprint => same PERM works.
// Placeholder values shipped by OEMs are rejected, or many machines would share one.
#[derive(Debug, serde::Serialize, Clone)]
struct HwFingerprint {
    fingerprint: String,
    source: String,
    sources: std::collections::BTreeMap<String, String>,
    usable: Vec<String>,
}

fn hw_normalize(raw: &str) -> Option<String> {
    let v = raw.trim().trim_matches(|c| c == '{' || c == '}' || c == '"').trim().to_uppercase();
    let compact: String = v.chars().filter(|c| !c.is_whitespace()).collect();
    if compact.len() < 4 { return None; }
    const PLACEHOLDERS: &[&str] = &[
        "TOBEFILLEDBYO.E.M.", "TOBEFILLEDBYOEM", "DEFAULTSTRING", "NONE", "N/A", "NA",
        "UNKNOWN", "NOTSPECIFIED", "NOTAVAILABLE", "O.E.M.", "OEM", "123456789",
        "1234567890", "00000000-0000-0000-0000-000000000000",
        "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
        "03000200-0400-0500-0006-000700080009", // infamous shared SMBIOS UUID
        "00000000000000000000000000000000", "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF",
    ];
    if PLACEHOLDERS.contains(&compact.as_str()) { return None; }
    if compact.contains("TOBEFILLED") || compact.contains("DEFAULTSTRING") { return None; }
    // all-same-character or all-zero/FF serials are placeholders, not identities
    let first = match compact.chars().next() { Some(c) => c, None => return None };
    if compact.chars().all(|c| c == first || c == '-' || c == '0' && first == '0') { return None; }
    if compact.chars().filter(|c| *c != '-' && *c != '0').count() == 0 { return None; }
    Some(compact)
}

fn hw_hash(source: &str, normalized: &str) -> String {
    let mut h = Sha256::new();
    h.update(format!("rikaz-hw-v1|{}|{}", source, normalized).as_bytes());
    h.finalize().iter().take(16).map(|b| format!("{:02X}", b)).collect()
}

fn hw_from_pairs(pairs: &[(&str, &str)]) -> Result<HwFingerprint, String> {
    let mut sources = std::collections::BTreeMap::new();
    let mut usable = Vec::new();
    for (src, raw) in pairs {
        if let Some(norm) = hw_normalize(raw) {
            let hash = hw_hash(src, &norm);
            if !usable.contains(&hash) { usable.push(hash.clone()); }
            sources.insert(src.to_string(), hash);
        }
    }
    if usable.is_empty() {
        return Err("تعذّر قراءة بصمة عتاد صالحة من هذا الجهاز".to_string());
    }
    // primary = highest-priority usable source (S1, then S2, then S3)
    let (source, fingerprint) = match ["S1", "S2", "S3"].iter()
        .find_map(|k| sources.get(*k).map(|v| (k.to_string(), v.clone()))) {
        Some(v) => v,
        None => return Err("تعذّر قراءة بصمة عتاد صالحة من هذا الجهاز".to_string()),
    };
    Ok(HwFingerprint { fingerprint, source, sources, usable })
}

fn hw_read_blocking() -> Result<HwFingerprint, String> {
    // 60-second cache: re-reads (NEW-L4) stay honest without a PowerShell per tick.
    use std::sync::OnceLock;
    static CACHE: OnceLock<Mutex<Option<(std::time::Instant, Result<HwFingerprint, String>)>>> = OnceLock::new();
    // 1.3.30 single-flight: boot background thread and the frontend
    // licInit race used to launch two PowerShell/WMI reads; the second
    // caller now waits here and then hits the 60s cache.
    static READ_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let _read_guard = READ_LOCK.get_or_init(|| Mutex::new(())).lock()
        .map_err(|e| format!("تعذّر قفل قراءة بصمة العتاد: {}", e))?;
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cache.lock() {
        if let Some((at, v)) = &*g {
            // 1.3.35 startup: failures are cached too (60s). A sick WMI used
            // to cost the full 8s timeout on every boot caller (setup
            // prewarm, DB thread, licInit = up to ~24s of splash).
            if at.elapsed() < std::time::Duration::from_secs(60) { return v.clone(); }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = &cache;
        return Err("بصمة العتاد متاحة على ويندوز فقط".to_string());
    }
    #[cfg(windows)]
    {
        // One PowerShell/WMI round-trip for all three sources, hard 8s timeout so a
        // hung WMI service can never freeze startup (the command itself is async).
        let script = concat!(
            "$ErrorActionPreference='SilentlyContinue';",
            "$u=(Get-CimInstance Win32_ComputerSystemProduct).UUID;",
            "$b=(Get-CimInstance Win32_BaseBoard | Select-Object -First 1).SerialNumber;",
            "$d=(Get-CimInstance Win32_DiskDrive | Sort-Object Index | ",
            "Where-Object {$_.SerialNumber} | Select-Object -First 1).SerialNumber;",
            "Write-Output ('S1='+$u);Write-Output ('S2='+$b);Write-Output ('S3='+$d)"
        );
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let msg = format!("تعذّر قراءة بصمة العتاد: {}", e);
                if let Ok(mut g) = cache.lock() { *g = Some((std::time::Instant::now(), Err(msg.clone()))); }
                return Err(msg);
            }
        };
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        let out = loop {
            match child.try_wait() {
                Ok(Some(_)) => break child.wait_with_output()
                    .map_err(|e| format!("تعذّر قراءة بصمة العتاد: {}", e))?,
                Ok(None) => {
                    if std::time::Instant::now() > deadline {
                        let _ = child.kill();
                        let msg = "انتهت مهلة قراءة بصمة العتاد".to_string();
                        if let Ok(mut g) = cache.lock() { *g = Some((std::time::Instant::now(), Err(msg.clone()))); }
                        return Err(msg);
                    }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
                Err(e) => return Err(format!("تعذّر قراءة بصمة العتاد: {}", e)),
            }
        };
        let text = String::from_utf8_lossy(&out.stdout);
        let get = |k: &str| text.lines()
            .find_map(|l| l.trim().strip_prefix(k).map(|v| v.trim().to_string()))
            .unwrap_or_default();
        let (s1, s2, s3) = (get("S1="), get("S2="), get("S3="));
        let result = hw_from_pairs(&[("S1", &s1), ("S2", &s2), ("S3", &s3)]);
        if let Ok(mut g) = cache.lock() { *g = Some((std::time::Instant::now(), result.clone())); }
        result
    }
}


// ═══ Licence anchor outside app data ═══════════════════════════════════════
// %PROGRAMDATA%\RikazPro\license-anchor.json (fallback: per-user app data).
// Wiping/uninstalling app data must not reset the 30-day trial or lose the
// activation code/installId. Only these four fields live here — no business
// data, no passwords. Merge is monotonic on both sides: trialStart keeps
// the EARLIER value, maxSeen keeps the LATER value, so no write (and no
// restored old copy) can move the trial clock in the owner's favour.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct LicAnchor {
    trial_start: Option<i64>,
    max_seen: Option<i64>,
    code: String,
    install_id: String,
    extra30_used_at: Option<i64>,
    extra30_until: Option<i64>,
}

fn lic_anchor_paths(app: &tauri::AppHandle) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    if let Ok(pd) = std::env::var("PROGRAMDATA") {
        if !pd.trim().is_empty() {
            out.push(std::path::PathBuf::from(pd).join("RikazPro").join("license-anchor.json"));
        }
    }
    // Fallback user data (per-user local app data) when ProgramData is
    // unavailable/unwritable on this machine.
    if let Ok(d) = app.path().app_local_data_dir() {
        let p = d.join("license-anchor.json");
        if !out.contains(&p) { out.push(p); }
    }
    out
}

fn lic_anchor_sane_ts(v: Option<i64>) -> Option<i64> {
    // Positive epoch-ms, not beyond year 2100: a planted absurd stamp is dropped.
    v.filter(|&t| t > 0 && t < 4_102_444_800_000)
}

fn lic_anchor_merge(base: LicAnchor, next: LicAnchor) -> LicAnchor {
    let earlier = match (lic_anchor_sane_ts(base.trial_start), lic_anchor_sane_ts(next.trial_start)) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    let later = match (lic_anchor_sane_ts(base.max_seen), lic_anchor_sane_ts(next.max_seen)) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };
    let extra_used = match (lic_anchor_sane_ts(base.extra30_used_at), lic_anchor_sane_ts(next.extra30_used_at)) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    LicAnchor {
        trial_start: earlier,
        max_seen: later,
        code: if next.code.trim().is_empty() { base.code } else { next.code },
        install_id: if next.install_id.trim().is_empty() { base.install_id } else { next.install_id },
        extra30_used_at: extra_used,
        extra30_until: extra_used.map(|u| u + LIC_TRIAL_DAYS * LIC_DAY_MS),
    }
}

fn lic_anchor_read_one(path: &std::path::Path) -> Option<LicAnchor> {
    let md = std::fs::metadata(path).ok()?;
    if !md.is_file() || md.len() > 65_536 { return None; }
    let text = std::fs::read_to_string(path).ok()?;
    let a: LicAnchor = serde_json::from_str(&text).ok()?;
    Some(LicAnchor {
        trial_start: lic_anchor_sane_ts(a.trial_start),
        max_seen: lic_anchor_sane_ts(a.max_seen),
        code: if a.code.len() <= 8192 { a.code } else { String::new() },
        install_id: if a.install_id.len() <= 128 { a.install_id } else { String::new() },
        extra30_used_at: lic_anchor_sane_ts(a.extra30_used_at),
        extra30_until: lic_anchor_sane_ts(a.extra30_used_at).map(|u| u + LIC_TRIAL_DAYS * LIC_DAY_MS),
    })
}

fn lic_anchor_read_merged(app: &tauri::AppHandle) -> Option<LicAnchor> {
    let mut merged: Option<LicAnchor> = None;
    for path in lic_anchor_paths(app) {
        if let Some(a) = lic_anchor_read_one(&path) {
            merged = Some(match merged {
                None => a,
                Some(m) => lic_anchor_merge(m, a),
            });
        }
    }
    merged.filter(|a| a.trial_start.is_some() || a.max_seen.is_some()
        || !a.code.trim().is_empty() || !a.install_id.trim().is_empty() || a.extra30_used_at.is_some())
}

#[tauri::command]
fn lic_anchor_read(app: tauri::AppHandle) -> Result<Option<LicAnchor>, String> {
    Ok(lic_anchor_read_merged(&app))
}

// JS passes camelCase args ({trialStart, maxSeen, code, installId}); Tauri
// maps them onto these snake_case parameters.
#[tauri::command]
fn lic_anchor_write(
    app: tauri::AppHandle,
    db: State<DbState>,
    trial_start: Option<i64>,
    max_seen: Option<i64>,
    code: String,
    install_id: String,
    extra30_used_at: Option<i64>,
    extra30_until: Option<i64>,
) -> Result<bool, String> {
    if code.len() > 8192 || install_id.len() > 128 {
        return Err("بيانات مرساة الترخيص أكبر من المسموح".to_string());
    }
    let _ = (extra30_used_at, extra30_until); // JS-supplied extra30 is never trusted
    // 1.3.26: the extra-30 marker anchored here comes only from the stored
    // licence record, which Rust itself granted in lic_transition after the
    // owner code verified. A tampered frontend calling this command with a
    // forged extra30UsedAt therefore anchors nothing; the monotonic merge
    // below still preserves a marker already on disk.
    let db_extra_used = {
        let conn = db.0.lock().map_err(|_| "قاعدة البيانات مشغولة".to_string())?;
        match lic_read_row(&conn, "license", "main") {
            Ok(Some(rec)) => lic_anchor_sane_ts(Some(lic_num(&rec, "extra30UsedAt"))),
            _ => None,
        }
    };
    let incoming = LicAnchor {
        trial_start: lic_anchor_sane_ts(trial_start),
        max_seen: lic_anchor_sane_ts(max_seen),
        code,
        install_id,
        extra30_used_at: db_extra_used,
        extra30_until: db_extra_used.map(|u| u + LIC_TRIAL_DAYS * LIC_DAY_MS),
    };
    // Monotonic merge with whatever is already anchored on this machine.
    let merged = match lic_anchor_read_merged(&app) {
        Some(existing) => lic_anchor_merge(existing, incoming),
        None => incoming,
    };
    let text = serde_json::to_string(&merged)
        .map_err(|e| format!("تعذّر تجهيز مرساة الترخيص: {}", e))?;
    let mut last_err = String::from("لا يوجد مسار متاح لمرساة الترخيص");
    let mut landed = false;
    for path in lic_anchor_paths(&app) {
        let parent = match path.parent() { Some(d) => d.to_path_buf(), None => continue };
        if let Err(e) = std::fs::create_dir_all(&parent) {
            last_err = format!("تعذّر إنشاء مجلد مرساة الترخيص: {}", e);
            continue;
        }
        if reject_symlink(&path, "مرساة الترخيص").is_err() {
            last_err = "مسار مرساة الترخيص رمزي — مرفوض".to_string();
            continue;
        }
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos()).unwrap_or(0);
        let tmp = parent.join(format!(".license-anchor.{}-{}.tmp", std::process::id(), stamp));
        let written = (|| -> Result<(), String> {
            use std::io::Write;
            let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
                .map_err(|e| format!("تعذّر كتابة مرساة الترخيص: {}", e))?;
            f.write_all(text.as_bytes())
                .map_err(|e| format!("تعذّر كتابة مرساة الترخيص: {}", e))?;
            f.sync_all().map_err(|e| format!("تعذّر تثبيت مرساة الترخيص: {}", e))?;
            drop(f);
            std::fs::rename(&tmp, &path)
                .map_err(|e| format!("تعذّر حفظ مرساة الترخيص: {}", e))?;
            sync_dir(&parent);
            Ok(())
        })();
        match written {
            Ok(()) => {
                // Read-back: success is what is on disk, not the write call.
                // 1.3.26: write EVERY anchor path, not first-success, so
                // deleting one copy cannot reset the one-time marker.
                if lic_anchor_read_one(&path).is_some() { landed = true; }
                else { last_err = "قراءة عكسية لمرساة الترخيص غير مطابقة".to_string(); }
            }
            Err(e) => { let _ = std::fs::remove_file(&tmp); last_err = e; }
        }
    }
    if landed { Ok(true) } else { Err(last_err) }
}

// Async + spawn_blocking: WMI never blocks the UI/startup thread.
#[tauri::command]
async fn hw_fingerprint(app: tauri::AppHandle) -> Result<HwFingerprint, String> {
    let result = tauri::async_runtime::spawn_blocking(hw_read_blocking)
        .await
        .map_err(|e| format!("تعذّر قراءة بصمة العتاد: {}", e))?;
    // R-072: refresh the gate cache with the real hardware list (or its
    // absence) so write commands never run WMI themselves.
    if let Some(gate) = app.try_state::<LicGateState>() {
        if let Ok(mut cache) = gate.0.lock() {
            match &result {
                Ok(hw) => {
                    cache.hw_ok = true;
                    cache.hw_usable = hw.usable.clone();
                }
                Err(_) => {
                    cache.hw_ok = false;
                    cache.hw_usable.clear();
                }
            }
        }
        if let Some(db) = app.try_state::<DbState>() {
            if let Ok(conn) = db.0.lock() {
                lic_refresh_cache(&conn, &gate);
            }
        }
    }
    result
}

// ═══ B6: real clipboard through Tauri (write, then read back and compare) ════
// The UI must never claim "copied" on a success message alone (the [object Object]
// lesson): clipboard_write_text writes via the Windows clipboard and reads it back;
// it only returns Ok when the read-back equals what was written.
fn clipboard_blocking(text: &str) -> Result<(), String> {
    check_len("نص الحافظة", text.len(), MAX_CLIPBOARD_BYTES)?;
    if text.is_empty() { return Err("لا يوجد نص لنسخه".to_string()); }
    #[cfg(not(windows))]
    {
        let _ = text;
        return Err("الحافظة متاحة على ويندوز فقط".to_string());
    }
    #[cfg(windows)]
    {
        use std::io::Write;
        let script = concat!(
            "[Console]::InputEncoding=[Text.Encoding]::UTF8;",
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8;",
            "$t=[Console]::In.ReadToEnd();Set-Clipboard -Value $t;",
            "$back=Get-Clipboard -Raw;if($null -eq $back){$back=''};",
            "[Console]::Out.Write($back)"
        );
        let mut cmd = std::process::Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd.spawn().map_err(|e| format!("تعذّر الوصول إلى الحافظة: {}", e))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(text.as_bytes()).map_err(|e| format!("تعذّر الكتابة في الحافظة: {}", e))?;
        }
        let out = child.wait_with_output().map_err(|e| format!("تعذّر قراءة الحافظة: {}", e))?;
        let back = String::from_utf8_lossy(&out.stdout).to_string();
        // Get-Clipboard may append a trailing newline; compare trimmed of that only.
        if back.trim_end_matches(['\r', '\n']) != text.trim_end_matches(['\r', '\n']) {
            return Err("النسخ لم يصل إلى الحافظة كما هو — لم يُنسخ شيء".to_string());
        }
        Ok(())
    }
}

#[tauri::command]
async fn clipboard_write_text(text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clipboard_blocking(&text))
        .await
        .map_err(|e| format!("تعذّر النسخ: {}", e))?
}

#[cfg(test)]
mod hw_tests {
    use super::*;
    #[test]
    fn placeholders_rejected() {
        for v in ["", "To be filled by O.E.M.", "Default string", "None", "N/A",
                  "00000000-0000-0000-0000-000000000000",
                  "03000200-0400-0500-0006-000700080009", "123456789", "0000000000"] {
            assert!(hw_normalize(v).is_none(), "{}", v);
        }
    }
    #[test]
    fn priority_and_hash_only() {
        let r = hw_from_pairs(&[("S1", "12345678-1234-1234-1234-123456789ABC"),
                                ("S2", "MB-SERIAL-99"), ("S3", "WD-XYZ-123")]).unwrap();
        assert_eq!(r.source, "S1");
        assert_eq!(r.usable.len(), 3);
        assert!(r.fingerprint.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()));
        assert_eq!(r.fingerprint.len(), 32);
        // same input -> same fingerprint (reinstall/format stability)
        let r2 = hw_from_pairs(&[("S1", "{12345678-1234-1234-1234-123456789abc}")]).unwrap();
        assert_eq!(r.fingerprint, r2.fingerprint);
    }
    #[test]
    fn falls_back_to_baseboard_then_disk() {
        let r = hw_from_pairs(&[("S1", "To be filled by O.E.M."), ("S2", "MB-1-2-3-4"), ("S3", "")]).unwrap();
        assert_eq!(r.source, "S2");
        assert!(hw_from_pairs(&[("S1", ""), ("S2", "None"), ("S3", "")]).is_err());
    }
}


// note57: wipe also removes the app-dir leftovers that carry the old book:
// pre-migration DB copies (rikaz_db_before_v*.db), before-repair copies and
// crash/error logs. Only exact name shapes, only regular files, never the
// live DB, licence anchor or assistant pack.
#[derive(Debug, serde::Serialize)]
struct WipeFilesResult { deleted: Vec<String>, errors: Vec<String> }
fn wipe_app_files_in(dir: &std::path::Path) -> WipeFilesResult {
    let mut deleted = Vec::new();
    let mut errors = Vec::new();
    let is_target = |name: &str| -> bool {
        if matches!(name, "crash.log" | "startup-error.log" | "integrity-warning.log") {
            return true;
        }
        if let Some(rest) = name.strip_prefix("rikaz_db_before_v") {
            let stem = rest.strip_suffix(".db")
                .or_else(|| rest.strip_suffix(".db-wal"))
                .or_else(|| rest.strip_suffix(".db-shm"));
            return stem.map(|t| !t.is_empty()
                && t.chars().all(|c| c.is_ascii_digit() || c == '_')).unwrap_or(false);
        }
        name.starts_with("rosetta.db.before-repair-")
    };
    match std::fs::read_dir(dir) {
        Ok(rd) => {
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !is_target(&name) { continue; }
                match entry.file_type() {
                    Ok(ft) if ft.is_file() => match std::fs::remove_file(entry.path()) {
                        Ok(()) => deleted.push(name),
                        Err(_) => errors.push(name),
                    },
                    _ => errors.push(name),
                }
            }
        }
        Err(_) => errors.push(dir.display().to_string()),
    }
    let upd_log = dir.join("updates").join("update-install.log");
    if upd_log.is_file() {
        match std::fs::remove_file(&upd_log) {
            Ok(()) => deleted.push("updates/update-install.log".to_string()),
            Err(_) => errors.push("updates/update-install.log".to_string()),
        }
    }
    WipeFilesResult { deleted, errors }
}
// Band E RK28: wipe_app_files needs a one-time confirmation token issued by
// wipe_confirm_token (called only inside the page's double-confirmed wipe)
// and consumed on use — a stray/direct call without the token deletes nothing.
struct WipeToken(Mutex<Option<String>>);
#[tauri::command]
fn wipe_confirm_token(state: State<WipeToken>) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos()).unwrap_or(0);
    let mut h = Sha256::new();
    h.update(now.to_le_bytes());
    h.update(std::process::id().to_le_bytes());
    {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        h.update(RandomState::new().build_hasher().finish().to_le_bytes());
        h.update(RandomState::new().build_hasher().finish().to_le_bytes());
    }
    let token = format!("{:x}", h.finalize());
    if let Ok(mut g) = state.0.lock() { *g = Some(token.clone()); }
    token
}
#[tauri::command]
fn wipe_app_files(app_dir: State<AppDir>, state: State<WipeToken>, token: String) -> WipeFilesResult {
    let mut ok = false;
    if let Ok(mut g) = state.0.lock() {
        ok = g.as_deref() == Some(token.as_str()) && !token.is_empty();
        if ok { *g = None; } // one-time: consumed even on success path
    }
    if !ok {
        return WipeFilesResult { deleted: vec![],
            errors: vec!["رمز تأكيد المسح غير صالح — لم يُمسح شيء".to_string()] };
    }
    wipe_app_files_in(&app_dir.0)
}

fn heavy_startup(handle: &tauri::AppHandle) {
            // E22: مجلد البيانات المحلي (AppData\Local) بدل Roaming — Roaming يتزامن مع سيرفر الدومين
            let app_dir = match handle.path().app_local_data_dir() {
                Ok(d) => d,
                Err(e) => fail_startup(&std::env::temp_dir(), &format!("تعذّر تحديد مجلد بيانات التطبيق: {}", e)),
            };
            if let Err(e) = std::fs::create_dir_all(&app_dir) {
                fail_startup(&app_dir, &format!("تعذّر إنشاء مجلد بيانات التطبيق: {}", e));
            }
            let db_path = app_dir.join("rosetta.db");
            // E22: النقل مرة واحدة فقط. لو القاعدة المحلية موجودة لا يُنسخ ولا يُكتب فوقها شيء.
            // N-14: البوّابة بقت «مفيش رفض ومفيش قاعدة»، مش «مفيش قاعدة». رفض من لقطة سابقة بيمنع الفتح
            // ويقول المسارات — بدل ما اللقطة الجاية تلاقي ملف في Local وتفتحه وتنسى إن فيه حاجة اتوقفت.
            // N-14: علامة الرفض تُفحص قبل أي شيء، وليس فقط عندما تكون القاعدة غائبة. رفضٌ وقع بعد أن حُلّت
            // النسخة في مكانها كان يُنسى، لأن البوّابة كانت تسأل عن وجود القاعدة وحدها. ومع الرفض توجد طريقة
            // واحدة للمتابعة، وهي فعل بشري: حذف ملف العلامة بعد مراجعة النسختين.
            let roaming_dir = handle.path().app_data_dir().ok();
            let old_db_guess = roaming_dir
                .as_ref()
                .map(|r| r.join("rosetta.db"))
                .unwrap_or_else(|| std::path::PathBuf::from("rosetta.db"));
            let marker_path = migration_refusal_path(&old_db_guess);
            // R-025: recovery decision first — retry, finish, proceed, or named stop.
            if roaming_dir.is_some() {
                let marker: Result<Option<MigrationMarker>, String> = match path_state(&marker_path) {
                    PathState::Absent => Ok(None),
                    PathState::Unreadable(why) => Err(why),
                    PathState::Present => std::fs::read_to_string(&marker_path)
                        .map_err(|e| e.to_string())
                        .and_then(|body| parse_migration_marker(&body))
                        .map(Some),
                };
                let src_state = path_state(&old_db_guess);
                let dst_state = path_state(&db_path);
                let verified = match (&marker, &src_state, &dst_state) {
                    (Ok(Some(m)), PathState::Present, PathState::Present)
                        if m.state == MarkerState::Started =>
                    {
                        match (sha256_file(&old_db_guess), sha256_file(&db_path)) {
                            (Ok(a), Ok(b)) => Some(a == b),
                            _ => None,
                        }
                    }
                    _ => None,
                };
                match migration_recovery(&marker, &src_state, &dst_state, verified, &old_db_guess, &db_path, &marker_path) {
                    Recovery::Proceed => {}
                    Recovery::RetryMigration => {
                        // destination never landed: clear the stale marker, migration below re-runs
                        if let Err(e) = std::fs::remove_file(&marker_path) {
                            if e.kind() != std::io::ErrorKind::NotFound {
                                fail_startup(&app_dir, &format!("تعذّر مسح علامة ترحيل قديمة ({}): {}", marker_path.display(), e));
                            }
                        }
                    }
                    Recovery::FinishTombstone => {
                        if let Ok(Some(m)) = &marker {
                            if let Err(e) = finish_tombstone(&old_db_guess, &db_path, &marker_path, m) {
                                fail_startup(&app_dir, &e);
                            }
                        }
                    }
                    Recovery::Stop(reason) => fail_startup(&app_dir, &reason),
                }
            }
            if !db_path.exists() {
                if let Some(ref roaming) = roaming_dir {
                    let old_db = roaming.join("rosetta.db");
                    match path_state(&old_db) {
                        PathState::Present => {
                            if let Err(e) = move_db_to_local(&old_db, &db_path) {
                                fail_startup(&app_dir, &e);
                            }
                        }
                        PathState::Unreadable(why) => fail_startup(
                            &app_dir,
                            &format!(
                                "تعذّر قراءة قاعدة البيانات القديمة ({}) — لم يُفتح البرنامج بدل ما يفتح قاعدة محلية يتيمه.\nالسبب: {}",
                                old_db.display(),
                                why
                            ),
                        ),
                        PathState::Absent => {}
                    }
                }
            }
            // B1/N-26: a zero-byte main file or an orphan -wal is not a fresh shop. Stop before
            // Connection::open creates/adopts anything; a symlink db path is refused too.
            {
                let wal_path = app_dir.join("rosetta.db-wal");
                let main_len = std::fs::metadata(&db_path).map(|m| m.len()).ok();
                let wal_len = std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
                let is_link = std::fs::symlink_metadata(&db_path).map(|m| m.file_type().is_symlink()).unwrap_or(false);
                if is_link {
                    fail_startup(&app_dir, &format!("مسار قاعدة البيانات رابط رمزي — رُفض الفتح.\nمسار القاعدة: {}", db_path.display()));
                }
                if main_len == Some(0) && (wal_len > 0 || old_db_guess.exists()) {
                    fail_startup(&app_dir, &format!("ملف قاعدة البيانات فارغ (صفر بايت) مع وجود بيانات/نسخة أقدم — لم يُفتح كمحل جديد ولم يُكتب فوق شيء.\nمسار القاعدة: {}\nراجع النسخ الاحتياطية أو الدعم قبل أي خطوة.", db_path.display()));
                }
                if main_len.is_none() && wal_len > 0 {
                    fail_startup(&app_dir, &format!("يوجد ملف WAL بلا قاعدة رئيسية — لم يُفتح محل فارغ فوقه.\nالمجلد: {}", app_dir.display()));
                }
            }
            let mut conn = match Connection::open(&db_path) {
                Ok(c) => c,
                Err(e) => fail_startup(&app_dir, &format!("تعذّر فتح قاعدة البيانات: {}", e)),
            };
            // E20: الكتابة مش تفشل فورًا لو القاعدة مشغولة — نستنى لحد 5 ثواني
            if let Err(e) = conn.busy_timeout(std::time::Duration::from_secs(5)) {
                fail_startup(&app_dir, &format!("تعذّر ضبط مهلة انتظار قاعدة البيانات: {}", e));
            }
            // R-085: النتيجة كانت تُرمى بـ .ok(). الآن تُقرأ ويُتحقق منها قبل أي استخدام للقاعدة.
            if let Err(e) = apply_pragmas(&conn) {
                fail_startup(&app_dir, &e);
            }
            // R-065: الفحص قبل أي كتابة. كان init_db يُنشئ المخطط ويطبع user_version قبل الفحص، فقاعدة
            // تالفة كانت تُكتب فوقها قبل أن يعرف أحد. الآن: فحص، فإن رفض لا كتابة ولا فتح.
            // النسخ والسجل والنافذة التحذيرية باقية كما كانت (startup_integrity_guard) بعد الترتيب الجديد.
            // 1.3.38 diagnostics: name each startup phase's cost so a slow
            // open on the owner's device is measured, not guessed.
            let _t_integrity = std::time::Instant::now();
            let startup = startup_sequence(&mut conn, &db_path, integrity_check);
            startup_timing(handle, "integrityInitMs", _t_integrity.elapsed().as_millis());
            if let Ok(m) = std::fs::metadata(&db_path) {
                startup_timing(handle, "dbBytes", m.len() as u128);
            }
            let _ = startup_integrity_guard(&conn, &db_path, &app_dir, &startup);   // E92, single quick_check
            if let Err(e) = startup {
                fail_startup(&app_dir, &refusal_message(&e, &db_path));
            }
            // R-023: مجلد النسخ الذي اختاره المستخدم في جلسة سابقة يجب أن يعود مسموحًا بعد إعادة التشغيل.
            // الصفحة تحفظه في settings (autoBackup.dir) وقت الاختيار؛ هنا نقرأه من القاعدة ونعيده إلى
            // BackupDir فقط لو كان مجلدًا قائمًا فعلًا. لو انتقل أو كان على قرص غير موصول يبقى None،
            // فتطبّق الصفحة البديل الظاهر (نسخة في المجلد الافتراضي برسالة) بدل أن تتوقف النسخة بلا كلمة.
            // السبب في أن المستخدم يختار مجلدًا آخر من أصله: نسخة على القرص نفسه لا تحمي من تلف القرص.
            let restored_backup_dir: Option<std::path::PathBuf> = conn
                .query_row(
                    "SELECT data FROM kv_store WHERE store = 'settings' AND id = 'main'",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .ok()
                .and_then(|txt| serde_json::from_str::<serde_json::Value>(&txt).ok())
                .and_then(|v| {
                    v.get("autoBackup")
                        .and_then(|a| a.get("dir"))
                        .and_then(|d| d.as_str())
                        .map(|d| d.trim().to_string())
                })
                .filter(|d| !d.is_empty())
                .map(std::path::PathBuf::from)
                // B1/N-28: settings alone do not authorize a folder across restart; it must carry
                // the marker written at pick time (or already hold a Rikaz backup).
                .filter(|p| p.is_dir() && (p.join(".rikaz-backup-dir").is_file()
                    || std::fs::read_dir(p).map(|mut rd| rd.any(|e| e.map(|en| {
                        let n = en.file_name().to_string_lossy().to_string();
                        is_auto_backup_name(&n) || is_pre_import_name(&n)
                    }).unwrap_or(false))).unwrap_or(false)));
            // R-072: first gate evaluation with hardware unknown (verified
            // cache covers activated shops), then a background hardware read
            // refreshes the cache — startup never waits on WMI.
            if let Some(gate) = handle.try_state::<LicGateState>() {
                lic_refresh_cache(&conn, &gate);
            }
            handle.manage(DbState(std::sync::Arc::new(Mutex::new(conn))));
            // 1.3.35 startup: no second HW read here — setup prewarm and
            // licInit share the single-flight cached read; the gate cache
            // is refreshed by the hw_fingerprint command itself.
            handle.manage(BackupDir(Mutex::new(restored_backup_dir)));
            // نفس app_dir المشتق مرة واحدة أعلاه — لا اشتقاق ثانٍ للمجلد
            // 1.3.30 voice deleted: one-time exact-name cleanup of the
            // orphaned voice pack (~122MB) and old engine beside the exe.
            {
                // 1.3.35 startup: deleting ~122MB must not hold the splash.
                let voice_app_dir = app_dir.clone();
                std::thread::spawn(move || {
                    let _ = std::fs::remove_dir_all(voice_app_dir.join("voice-pack"));
                    if let Ok(exe) = std::env::current_exe() {
                        if let Some(dir) = exe.parent() {
                            let _ = std::fs::remove_file(dir.join("espeak-ng.exe"));
                            let _ = std::fs::remove_file(dir.join("COPYING-espeak-ng"));
                        }
                    }
                });
            }
            let pack_dir = app_dir.join("assistant-pack");
            if let Err(e) = std::fs::create_dir_all(&pack_dir) {
                fail_startup(&app_dir, &format!("تعذّر إنشاء مجلد حزمة المساعد: {}", e));
            }
            handle.manage(AssistantPackDir(pack_dir));
            let updates = app_dir.join("updates");
            if let Err(e) = std::fs::create_dir_all(&updates) {
                fail_startup(&app_dir, &format!("تعذّر إنشاء مجلد التحديثات: {}", e));
            }
            handle.manage(UpdatesDir(updates));
            handle.manage(AppDir(app_dir.clone()));
            handle.manage(UpdateVerified(std::sync::Mutex::new(None)));
            handle.manage(WipeToken(Mutex::new(None)));
}

// C-03: a panic must leave a named crash log, not a silent disappearance.
// Release builds use panic="abort", but the hook still runs before the abort.
// Best-effort only: logging failure never masks the original panic, and the
// previous (default) hook still prints. Bounded: the log restarts past 1 MiB.
fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let dir = dirs::data_local_dir()
            .map(|d| d.join("com.rosetta.erp"))
            .unwrap_or_else(std::env::temp_dir);
        let _ = std::fs::create_dir_all(&dir);
        let log = dir.join("crash.log");
        if std::fs::metadata(&log).map(|m| m.len() > 1024 * 1024).unwrap_or(false) {
            let _ = std::fs::remove_file(&log);
        }
        let payload: &str = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.as_str()
        } else {
            "unknown panic payload"
        };
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let thread = std::thread::current();
        let when = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let entry = format!(
            "[{}] panic in thread '{}' at {}: {}\n{}\n",
            when,
            thread.name().unwrap_or("<unnamed>"),
            location,
            payload,
            std::backtrace::Backtrace::force_capture()
        );
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log) {
            let _ = f.write_all(entry.as_bytes());
            let _ = f.sync_all();
        }
        previous(info);
    }));
}

fn cleanup_orphan_tmp(dir: &std::path::Path) {
    // rikaz215: only our stream tmp names, only >1h old, never symlinks.
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let now = std::time::SystemTime::now();
    for e in rd.flatten().take(MAX_SCAN_ENTRIES) {
        let name = e.file_name().to_string_lossy().to_string();
        if !(name.contains(".rikaz-") && name.ends_with(".tmp")) { continue; }
        let Ok(md) = std::fs::symlink_metadata(e.path()) else { continue };
        if md.file_type().is_symlink() || !md.is_file() { continue; }
        let old = md.modified().ok()
            .and_then(|t| now.duration_since(t).ok())
            .map(|d| d.as_secs() > 3600).unwrap_or(false);
        if old { let _ = std::fs::remove_file(e.path()); }
    }
}
fn main() {
    install_panic_hook();
    // E20: عملية واحدة فقط. لو البرنامج مفتوح أصلًا، العملية الجديدة تخرج والنافذة الموجودة
    // تيجي للمقدمة — فمافيش عمليتين بيفتحوا نفس ملف SQLite في نفس الوقت.
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // B8: second click during startup shows the loading window.
            let target = app.get_webview_window("main")
                .filter(|w| w.is_visible().unwrap_or(false))
                .or_else(|| app.get_webview_window("loading"))
                .or_else(|| app.get_webview_window("main"));
            if let Some(w) = target {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .setup(|app| {
            // B8 window-first: return immediately so the loading window paints;
            // migration/integrity/DB work runs on a worker thread (N-27).
            let t0 = std::time::Instant::now();
            app.manage(LicGateState(std::sync::Arc::new(Mutex::new(LicGateCache::default()))));
            app.manage(StreamWriteState(std::sync::Arc::new(Mutex::new(std::collections::HashMap::new()))));
            app.manage(StageHashState(std::sync::Arc::new(Mutex::new(std::collections::HashMap::new()))));
            app.manage(StartupState(Mutex::new(StartupInfo{
                ready:false, frontend_ready:false, error:String::new(),
                timings:vec![("setup".to_string(), 0)],
            })));
            // 1.3.30 direct open (owner: black screen ~10s): main window is
            // visible from the start and its in-page splash paints first;
            // heavy DB work still runs on the worker thread behind it.
            // 1.3.30: hardware fingerprint read starts NOW, in parallel
            // with DB startup and page parse, so licInit usually hits
            // the cache instead of waiting on WMI in front of login.
            std::thread::spawn(|| { let _ = hw_read_blocking(); });
            std::thread::spawn(|| cleanup_orphan_tmp(&default_backup_dir()));
            // 1.3.35 startup: loading window (259-byte page) is visible from
            // the start; main stays hidden until frontend_ready. Watchdog:
            // a dead frontend can never leave the program on loading.
            if let Some(w) = app.get_webview_window("loading") { let _ = w.show(); let _ = w.set_focus(); }
            {
                let wd = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3)); // watchdog only: never hold owner 20s on loading (external 2.4)
                    let shown = wd.get_webview_window("main")
                        .map(|w| w.is_visible().unwrap_or(false)).unwrap_or(false);
                    if !shown {
                        if let Some(w) = wd.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
                        if let Some(w) = wd.get_webview_window("loading") { let _ = w.close(); }
                    }
                });
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                heavy_startup(&handle);
                let ms = t0.elapsed().as_millis();
                if let Some(st) = handle.try_state::<StartupState>() {
                    if let Ok(mut g) = st.0.lock() {
                        g.ready = true;
                        g.timings.push(("heavyStartup".to_string(), ms));
                    }
                }
                // main already visible (direct open); nothing to gate.
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            kv_get, kv_put, kv_delete, kv_get_all, kv_get_all_page, kv_count, kv_atomic, kv_atomic_begin, kv_atomic_add, kv_atomic_commit, kv_atomic_abort, kv_stage_checksum, kv_store_checksum, kv_total_data_bytes, kv_list_stores, kv_raw_rows, kv_raw_rows_page, kv_doc_page, kv_doc_max, kv_trash_doc_max, kv_balance_totals, kv_dashboard, kv_stock_events,
            save_file_dialog, save_file_dialog_base64,
            backup_pick_folder, backup_default_dir, backup_write, backup_read, backup_list, backup_delete,
            backup_write_begin, save_dialog_write_begin, stream_write_chunk, stream_write_finish, stream_write_abort, backup_stat, backup_read_chunk, email_send_backup,
            update_temp_file, update_write_chunk, update_abort, update_verify_sha256, update_cleanup, update_apply,
            hw_fingerprint, lic_anchor_read, lic_anchor_write, clipboard_write_text, startup_status, frontend_ready, revocation_apply, open_whatsapp, reveal_saved_file,
            wipe_app_files, wipe_confirm_token, assistant_pack_status, assistant_pack_begin, assistant_pack_truncate, assistant_pack_write_chunk, assistant_pack_finalize, assistant_pack_infer
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| fail_startup(&std::env::temp_dir(), &format!("تعذّر تشغيل التطبيق: {}", e)));

    // E22: عند الخروج نُفرّغ WAL داخل القاعدة نفسها، فالملف على القرص يكون كاملًا بعد الإغلاق.
    // (نسخه أثناء التشغيل يظل غير مضمون، ولهذا صُحّح كلام الـREADME.)
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<DbState>() {
                if let Ok(conn) = state.0.lock() {
                    maintenance_on_exit(&conn);   // E92: optimize + vacuum عند الحاجة + تفريغ WAL
                }
            }
        }
    });
}

// ── نافذة حفظ ملف حقيقية (Windows Save As Dialog) ──────────
#[tauri::command]
fn save_file_dialog(filename: String, content: String) -> Result<Option<FileWriteResult>, String> {
    // R-075: نفس الحد على ما يُكتب من نافذة الحفظ
    check_file_bytes(content.len(), MAX_DIALOG_BYTES, "الملف المكتوب")?;
    check_dialog_filename(&filename)?;
    let ext = if filename.ends_with(".json") { "json" }
              else if filename.ends_with(".csv") { "csv" }
              else { "txt" };

    let path = rfd::FileDialog::new()
        .set_file_name(&filename)
        .add_filter(ext, &[ext])
        .save_file();

    let p = match path {
        Some(p) => p,
        None => return Ok(None),
    };
    // E28: ملف مؤقت بجانب الهدف ثم fsync ثم rename، وبعدها قراءة عكسية وبصمة
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = p.with_extension(format!("{}.rikaz-{}.tmp", ext, stamp));
    reject_symlink(&tmp, "الملف المؤقت")?;
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
            .map_err(|e| format!("تعذّر إنشاء الملف المؤقت: {}", e))?;
        f.write_all(content.as_bytes()).map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
        f.sync_all().map_err(|e| format!("تعذّر تثبيت الملف على القرص: {}", e))?;
    }
    let written = std::fs::metadata(&tmp).map_err(|e| e.to_string())?.len();
    if written != content.as_bytes().len() as u64 {
        let _ = std::fs::remove_file(&tmp);
        return Err("لم يُكتب الملف كاملاً".to_string());
    }
    std::fs::rename(&tmp, &p).map_err(|e| format!("تعذّر حفظ الملف: {}", e))?;
    if let Some(parent) = p.parent() { sync_dir(parent); }
    let sha = sha256_file(&p)?;
    let read_back = std::fs::metadata(&p).map_err(|e| e.to_string())?.len();
    if read_back != written {
        return Err("حجم الملف بعد الحفظ لا يطابق ما كُتب".to_string());
    }
    Ok(Some(FileWriteResult { path: p.to_string_lossy().to_string(), bytes: read_back, sha256: sha }))
}

// A2: كل صفوف مخزن كما هي في القاعدة (بالمعرّف والبيانات الخام) — يستخدمها إصلاح السجلات التالفة
#[tauri::command]
async fn kv_raw_rows(state: State<'_, DbState>, store: String) -> Result<Vec<RawRow>, String> {
    let db = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || kv_raw_rows_blocking(db, store)).await.map_err(|e| e.to_string())?
}
fn kv_raw_rows_blocking(db: std::sync::Arc<Mutex<Connection>>, store: String) -> Result<Vec<RawRow>, String> {
    let state = DbState(db);
    check_store(&store)?;
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    // RK03: same pre-allocation aggregate refusal as kv_rows_ordered.
    let total_bytes: i64 = conn.query_row(
        "SELECT COALESCE(SUM(length(CAST(data AS BLOB))),0) FROM kv_store WHERE store = ?1",
        params![store], |r| r.get(0)).map_err(|e| e.to_string())?;
    check_total_bytes("حجم الصفوف الخام المرجعة", total_bytes.max(0) as usize, MAX_TOTAL_BYTES)?;
    let mut stmt = conn
        .prepare("SELECT id, data FROM kv_store WHERE store = ?1 ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![store], |row| {
            Ok(RawRow { id: row.get::<_, String>(0)?, data: row.get::<_, String>(1)? })
        })
        .map_err(|e| e.to_string())?;
    let mut out: Vec<RawRow> = Vec::new();
    let mut total = 0usize;
    for r in rows {
        let v = r.map_err(|e| e.to_string())?;
        total += v.data.len();
        check_total_bytes("حجم الصفوف الخام المرجعة", total, MAX_TOTAL_BYTES)?;
        out.push(v);
    }
    Ok(out)
}

// note56: keyset-paged raw rows for chunked export. Byte budget per page so a
// store of any size crosses IPC in bounded pieces; at least one row always
// returns (a single row may itself be up to MAX_DATA_BYTES).
fn kv_raw_rows_page_conn(conn: &Connection, store: &str, after_id: Option<&str>, limit: usize) -> Result<RawRowsPage, String> {
    check_store(store)?;
    let limit = limit.clamp(1, MAX_PAGE_ROWS);
    let after = after_id.unwrap_or("");
    let mut stmt = conn.prepare(
        "SELECT id, data FROM kv_store WHERE store = ?1 AND id > ?2 ORDER BY id LIMIT ?3")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![store, after, (limit + 1) as i64], |row| {
        Ok(RawRow { id: row.get::<_, String>(0)?, data: row.get::<_, String>(1)? })
    }).map_err(|e| e.to_string())?;
    let mut out: Vec<RawRow> = Vec::new();
    let mut total = 0usize;
    let mut more = false;
    for r in rows {
        let v = r.map_err(|e| e.to_string())?;
        if out.len() >= limit || (!out.is_empty() && total + v.data.len() > MAX_PAGE_BYTES) { more = true; break; }
        total += v.data.len();
        out.push(v);
    }
    let next_after = if more { out.last().map(|r| r.id.clone()) } else { None };
    Ok(RawRowsPage { done: !more, next_after, rows: out })
}
#[tauri::command]
fn kv_raw_rows_page(state: State<DbState>, store: String, after_id: Option<String>, limit: usize) -> Result<RawRowsPage, String> {
    let conn = state.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_raw_rows_page_conn(&conn, &store, after_id.as_deref(), limit)
}

// ── قائمة أسماء مخازن البيانات الموجودة فعلياً في قاعدة البيانات ──
// تُستخدم في التصدير للتأكد أن أي مخزن بيانات (حتى لو لم يكن معروفاً للواجهة) لا يُفقد من النسخة
#[tauri::command]
fn kv_list_stores(state: State<DbState>) -> Result<Vec<String>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    let mut stmt = conn
        .prepare("SELECT DISTINCT store FROM kv_store")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out: Vec<String> = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
        check_len("عدد المخازن", out.len(), MAX_LISTED)?;
    }
    Ok(out)
}

// ══════════ النسخ الاحتياطي التلقائي (مجلد يحدده المستخدم) ══════════
// الاسم الوحيد المسموح بكتابته وقراءته وحذفه: rikaz_auto_backup_YYYY-MM-DD.json
// أي ملف آخر داخل المجلد (نسخ يدوية أو أي ملفات أخرى) لا يُقرأ ولا يُكتب ولا يُحذف إطلاقاً.
fn is_auto_backup_name(name: &str) -> bool {
    // Claude 1.3.48 #5: an unencrypted auto copy (no program password)
    // carries an honest _plain marker before .json; same date rules.
    let plain_stripped;
    let name = if let Some(base) = name.strip_suffix("_plain.json") {
        plain_stripped = format!("{}.json", base);
        &plain_stripped
    } else {
        name
    };
    let prefix: &[u8] = b"rikaz_auto_backup_";
    let suffix: &[u8] = b".json";
    let nb: &[u8] = name.as_bytes();
    // E39: daily YYYY-MM-DD (10) or intraday YYYY-MM-DD_HHMMSS (17)
    let rest = if nb.len() == prefix.len() + 10 + suffix.len() {
        10
    } else if nb.len() == prefix.len() + 17 + suffix.len() {
        17
    } else {
        return false;
    };
    if &nb[..prefix.len()] != prefix {
        return false;
    }
    if &nb[nb.len() - suffix.len()..] != suffix {
        return false;
    }
    let date = &nb[prefix.len()..prefix.len() + rest];
    for (i, c) in date.iter().enumerate() {
        if i == 4 || i == 7 {
            if *c != b'-' {
                return false;
            }
        } else if i == 10 {
            if *c != b'_' {
                return false;
            }
        } else if *c < b'0' || *c > b'9' {
            return false;
        }
    }
    valid_date_parts(date)
}

// اسم نسخة ما قبل الاستيراد: rikaz_before_import_YYYY-MM-DD_HHMMSSmmm.json (بالملي ثانية، فمافيش تعارض)
// ملف مستقل باسم فريد، لا يدخل في دوران النسخ التلقائية (backup_list وbackup_delete ما زالتا ترفضانه،
// فلا تمسحه إعادة التدوير أبداً). كتابته مسموحة في backup_write فقط.
// Owner 2027-01-01: email-export copy name rikaz_email_backup_YYYY-MM-DD_HHMMSS(_plain).json.
// Written/read only through the backup commands like the auto copy, but NOT
// part of auto retention rotation (it is the owner's sent copy, kept local).
fn is_email_backup_name(name: &str) -> bool {
    let plain_stripped;
    let name = if let Some(base) = name.strip_suffix("_plain.json") {
        plain_stripped = format!("{}.json", base);
        &plain_stripped
    } else { name };
    let prefix: &[u8] = b"rikaz_email_backup_";
    let suffix: &[u8] = b".json";
    let nb: &[u8] = name.as_bytes();
    if nb.len() != prefix.len() + 17 + suffix.len() { return false; }
    if &nb[..prefix.len()] != prefix || &nb[nb.len() - suffix.len()..] != suffix { return false; }
    let stamp = &nb[prefix.len()..prefix.len() + 17];
    for (i, c) in stamp.iter().enumerate() {
        if i == 4 || i == 7 { if *c != b'-' { return false; } }
        else if i == 10 { if *c != b'_' { return false; } }
        else if *c < b'0' || *c > b'9' { return false; }
    }
    valid_date_parts(stamp)
}

fn is_pre_import_name(name: &str) -> bool {
    let plain_stripped;
    let name = if let Some(base) = name.strip_suffix("_plain.json") {
        plain_stripped = format!("{}.json", base); &plain_stripped
    } else { name }; // rikaz215 plain pre-import named + accepted
    let prefix: &[u8] = b"rikaz_before_import_";
    let suffix: &[u8] = b".json";
    let nb: &[u8] = name.as_bytes();
    // Current names carry milliseconds (stamp 20); older copies without them
    // (stamp 17) must stay listable/deletable, never orphaned on disk.
    let stamp_len = if nb.len() == prefix.len() + 20 + suffix.len() {
        20
    } else if nb.len() == prefix.len() + 17 + suffix.len() {
        17
    } else {
        return false;
    };
    if &nb[..prefix.len()] != prefix {
        return false;
    }
    if &nb[nb.len() - suffix.len()..] != suffix {
        return false;
    }
    let stamp = &nb[prefix.len()..prefix.len() + stamp_len];
    for (i, c) in stamp.iter().enumerate() {
        if i == 4 || i == 7 {
            if *c != b'-' { return false; }
        } else if i == 10 {
            if *c != b'_' { return false; }
        } else if *c < b'0' || *c > b'9' {
            return false;
        }
    }
    // E98: نفس فحص التاريخ التقويمي والوقت للنسخة التلقائية — الحارسَان لازم يتفقان
    valid_date_parts(stamp)
}

// E31: مجلد المستندات الرسمي من ويندوز (SHGetKnownFolderPath عبر dirs)، فيتعامل مع
// مستندات محوّلة إلى OneDrive أو منقولة إلى قرص آخر — بدل تركيب %USERPROFILE%\Documents يدويًا
fn default_backup_dir() -> std::path::PathBuf {
    let base = dirs::document_dir()
        .or_else(|| std::env::var("USERPROFILE").ok().map(|h| std::path::PathBuf::from(h).join("Documents")))
        .or_else(|| std::env::var("HOME").ok().map(|h| std::path::PathBuf::from(h).join("Documents")));
    match base {
        Some(b) => b.join("Rikaz Pro Backups"),
        None => std::path::PathBuf::new(),
    }
}

fn same_dir(a: &std::path::Path, b: &std::path::Path) -> bool {
    let ca = std::fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let cb = std::fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    if ca == cb {
        return true;
    }
    ca.to_string_lossy().to_lowercase() == cb.to_string_lossy().to_lowercase()
}

// E38: المسموح هو المجلد الافتراضي المحسوب هنا، أو المجلد اللي اختاره المستخدم من نافذة النظام.
// أي مسار آخر جاي من الواجهة يُرفض، فلا تقدر الواجهة تكتب أو تحذف في أي مكان على الجهاز.
fn allowed_backup_dir(state: &State<BackupDir>, dir: &str) -> Result<std::path::PathBuf, String> {
    check_len("مسار مجلد النسخ", dir.chars().count(), MAX_DIR_ARG)?;
    if dir.trim().is_empty() {
        return Err("لم يتم تحديد مجلد".to_string());
    }
    let wanted = std::path::PathBuf::from(dir);
    let default = default_backup_dir();
    if !default.as_os_str().is_empty() && same_dir(&default, &wanted) {
        return Ok(wanted);
    }
    if let Ok(g) = state.0.lock() {
        if let Some(chosen) = g.as_ref() {
            if same_dir(chosen, &wanted) {
                return Ok(wanted);
            }
        }
    }
    Err(format!(
        "مجلد النسخ غير مسموح: {}\nالمجلد المعتمد: {}",
        wanted.display(),
        default.display()
    ))
}

// نافذة اختيار مجلد (نفس مكتبة rfd المستخدمة في نافذة الحفظ). المجلد المختار يُحفظ في حالة Rust
// وهو وحده (مع الافتراضي) المقبول بعد كده في أوامر النسخ.
#[tauri::command]
fn backup_pick_folder(state: State<BackupDir>) -> Option<String> {
    let picked = rfd::FileDialog::new().pick_folder();
    match picked {
        Some(p) => {
            let _ = std::fs::write(p.join(".rikaz-backup-dir"), "Rikaz Pro backup folder\n");
            if let Ok(mut g) = state.0.lock() {
                *g = Some(p.clone());
            }
            Some(p.to_string_lossy().to_string())
        }
        None => None,
    }
}

// المجلد الافتراضي: المستندات ▸ Rikaz Pro Backups (يُنشأ عند أول حفظ)
#[tauri::command]
fn backup_default_dir() -> String {
    default_backup_dir().to_string_lossy().to_string()
}

// كتابة نسخة: تُكتب أولاً في ملف مؤقت ثم يُتحقق من حجمها ثم تُنقل لاسمها النهائي،
// فلا يبقى ملف ناقص أبداً. تُرجع عدد البايتات المكتوبة ليتحقق منه الطرف الآخر.
#[tauri::command]
async fn backup_write(state: State<'_, BackupDir>, dir: String, filename: String, content: String) -> Result<FileWriteResult, String> {
    // R-075: لا كتابة بلا حد للحجم
    check_file_bytes(content.len(), MAX_BACKUP_BYTES, "النسخة المكتوبة")?;
    if !is_auto_backup_name(&filename) && !is_pre_import_name(&filename) && !is_email_backup_name(&filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(&state, &dir)?;   // E38
    // rikaz216: write+fsync+hash off the UI thread
    tauri::async_runtime::spawn_blocking(move || backup_write_blocking(d, filename, content))
        .await.map_err(|e| e.to_string())?
}
fn backup_write_blocking(d: std::path::PathBuf, filename: String, content: String) -> Result<FileWriteResult, String> {
    std::fs::create_dir_all(&d).map_err(|e| format!("تعذّر إنشاء المجلد: {}", e))?;
    let final_path = d.join(&filename);
    // E38: ممنوع الكتابة فوق نسخة موجودة — كل نسخة ملف مستقل
    if final_path.exists() {
        return Err(format!("يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}", filename));
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|x| x.as_nanos()).unwrap_or(0);
    let tmp_path = d.join(format!("{}.rikaz-{}.tmp", filename, stamp));
    reject_symlink(&tmp_path, "الملف المؤقت")?;
    let bytes = content.as_bytes();
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)          // E38: لا يُكتب فوق ملف موجود
            .open(&tmp_path)
            .map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
        f.write_all(bytes).map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
        f.sync_all().map_err(|e| format!("تعذّر تثبيت الملف على القرص: {}", e))?;   // E29: fsync
    }
    let written = std::fs::metadata(&tmp_path)
        .map_err(|e| format!("تعذّر فحص الملف: {}", e))?
        .len();
    if written != bytes.len() as u64 {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("لم يُكتب الملف كاملاً".to_string());
    }
    // RK26: atomic no-overwrite publish (the exists() check above is only
    // an early message; hard_link is the actual guarantee).
    if let Err(e) = publish_no_overwrite(&tmp_path, &final_path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(e);
    }
    sync_dir(&d);
    // E29: قراءة عكسية + بصمة تُرجع للواجهة
    let sha = sha256_file(&final_path)?;
    let read_back = std::fs::metadata(&final_path).map_err(|e| e.to_string())?.len();
    if read_back != written {
        return Err("حجم الملف بعد الحفظ لا يطابق ما كُتب".to_string());
    }
    Ok(FileWriteResult { path: final_path.to_string_lossy().to_string(), bytes: read_back, sha256: sha })
}

// S7: قراءة نسخة تلقائية/ما قبل استيراد من داخل البرنامج — للاستعادة، وللتحقق من النسخة
// الجديدة بالقراءة قبل حذف أي نسخة قديمة (بند E27). نفس تحقق الاسم والمجلد كالكتابة.
// R-075: حدود الملفات والحدود عند الحدود. لا حد للحجم في backup_write ولا save_file_dialog، والمسارات الرمزية
// كانت تُتبع في أوامر النسخ (is_file) بخلاف مسار التحديث الذي كان يفحصها صراحةً.
const MAX_BACKUP_BYTES: usize = 256 * 1024 * 1024;
const MAX_DIALOG_BYTES: usize = 256 * 1024 * 1024;
// note56 chunked backup/export/import: per-chunk caps stay small; the whole
// file ceiling is a sanity bound only (4 GiB), not a shop-size limit.
const MAX_STREAM_TOTAL: u64 = 4 * 1024 * 1024 * 1024;
const MAX_STREAM_CHUNK: usize = 8 * 1024 * 1024;
const MAX_PAGE_ROWS: usize = 1000;
const MAX_PAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_STAGE_CHUNK_OPS: usize = 10000;

fn check_file_bytes(len: usize, cap: usize, what: &str) -> Result<(), String> {
    if len > cap {
        return Err(format!(
            "{} أكبر من الحد المسموح ({} بايت): {} بايت",
            what, cap, len
        ));
    }
    Ok(())
}

// مسار رمزي تحت اسم نسخة صالح كان يُتبع إلى أي مكان. نرفضه بدل أن نتبعه.
fn reject_symlink(p: &std::path::Path, what: &str) -> Result<(), String> {
    match std::fs::symlink_metadata(p) {
        Ok(md) if md.file_type().is_symlink() => Err(format!(
            "{} مسار رمزي — مرفوض: {}",
            what,
            p.display()
        )),
        _ => Ok(()),
    }
}

#[tauri::command]
async fn backup_read(state: State<'_, BackupDir>, dir: String, filename: String) -> Result<FileReadResult, String> {
    let p = backup_file_checked(&state, &dir, &filename)?;
    // rikaz216: whole-file read+hash off the UI thread
    tauri::async_runtime::spawn_blocking(move || backup_read_blocking(p))
        .await.map_err(|e| e.to_string())?
}
fn backup_read_blocking(p: std::path::PathBuf) -> Result<FileReadResult, String> {
    // RK02: one metadata size check, one read, fingerprint of the same bytes.
    let meta_len = std::fs::metadata(&p).map_err(|e| format!("تعذّر فحص الملف: {}", e))?.len();
    check_file_bytes(meta_len as usize, MAX_BACKUP_BYTES, "النسخة المقروءة")?;
    let (content, sha256) = read_file_once_hash(&p, MAX_BACKUP_BYTES)?;
    let bytes = content.len() as u64;
    Ok(FileReadResult { content, bytes, sha256 })
}

// قائمة النسخ التلقائية فقط (مرتبة تصاعدياً بالتاريخ) — لا تُرجع أي ملف آخر
// R-060: البرنامج بيكتب نسخة قبل الاستيراد باسم rikaz_before_import_…، وbackup_read بيقبلها، لكن القائمة
// كانت بتقبل rikaz_auto_backup_ بس — فالنسخة تتكتب وتتسمّى في توست ومفيش شاشة تقدر ترجّعها.
fn is_listable_backup(name: &str) -> bool {
    is_auto_backup_name(name) || is_pre_import_name(name) || is_email_backup_name(name) // rikaz215 email copies listable/restorable/deletable, never orphaned
}

#[tauri::command]
async fn backup_list(state: State<'_, BackupDir>, dir: String) -> Result<Vec<String>, String> {
    let d = allowed_backup_dir(&state, &dir)?;   // E38
    tauri::async_runtime::spawn_blocking(move || backup_list_blocking(d))
        .await.map_err(|e| e.to_string())?
}
fn backup_list_blocking(d: std::path::PathBuf) -> Result<Vec<String>, String> {
    let rd = std::fs::read_dir(&d).map_err(|e| format!("تعذر قراءة المجلد: {}", e))?;
    let mut names: Vec<String> = Vec::new();
    for entry in rd.take(MAX_SCAN_ENTRIES) {
        if let Ok(en) = entry {
            let is_file = match en.file_type() {
                Ok(ft) => ft.is_file(),
                Err(_) => false,
            };
            if !is_file {
                continue;
            }
            let fname = en.file_name();
            if let Some(name) = fname.to_str() {
                if is_listable_backup(name) {
                    names.push(name.to_string());
                }
            }
        }
    }
    names.sort();
    // return cap: newest MAX_LISTED (names sort by date); older files stay on disk, named here
    if names.len() > MAX_LISTED {
        names.drain(..names.len() - MAX_LISTED);
    }
    Ok(names)
}

// حذف نسخة تلقائية قديمة — يرفض أي اسم ملف لا يطابق صيغة النسخ التلقائية بالضبط
#[tauri::command]
async fn backup_delete(state: State<'_, BackupDir>, db: State<'_, DbState>, gate: State<'_, LicGateState>, dir: String, filename: String) -> Result<(), String> { // rikaz216
    // R-072: while licence-locked, backups may be written/read (export path)
    // but never deleted.
    {
        let conn = db.0.lock().map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
        let cache = gate.0.lock().map_err(|e| e.to_string())?;
        let g = lic_gate_for_conn(&conn, &cache);
        if g.locked {
            return Err(lic_lock_message(&g.reason));
        }
    }
    if !is_auto_backup_name(&filename) && !is_pre_import_name(&filename) && !is_email_backup_name(&filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(&state, &dir)?;   // E38
    let p = d.join(&filename);
    reject_symlink(&p, "ملف النسخة")?;
    tauri::async_runtime::spawn_blocking(move || {
        if !p.is_file() { return Ok(()); }
        std::fs::remove_file(&p).map_err(|e| format!("تعذر حذف الملف: {}", e))
    }).await.map_err(|e| e.to_string())?
}

// note56: chunked file write/read. JS never supplies a path after begin —
// the session holds tmp+final, chunks append at a strict offset, finish
// fsyncs, verifies the incremental hash against the file on disk, renames.
// No licence gate on writing/reading a backup (export must work locked);
// only backup_delete is gated, unchanged.
fn stream_begin(sessions: &State<StreamWriteState>, final_path: std::path::PathBuf, no_overwrite: bool) -> Result<StreamBegin, String> {
    if no_overwrite && final_path.exists() {
        return Err(format!("يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}", final_path.display()));
    }
    let parent = final_path.parent().ok_or("مسار الملف غير صالح")?.to_path_buf();
    std::fs::create_dir_all(&parent).map_err(|e| format!("تعذّر إنشاء المجلد: {}", e))?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|x| x.as_nanos()).unwrap_or(0);
    let fname = final_path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = parent.join(format!("{}.rikaz-{}.tmp", fname, stamp));
    reject_symlink(&tmp, "الملف المؤقت")?;
    std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
        .map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
    let token = stream_token();
    let path = final_path.to_string_lossy().to_string();
    sessions.0.lock().map_err(|e| e.to_string())?.insert(token.clone(),
        StreamSession { tmp, final_path, bytes: 0, hasher: Sha256::new(), no_overwrite });
    Ok(StreamBegin { token, path })
}
#[tauri::command]
fn backup_write_begin(sessions: State<StreamWriteState>, state: State<BackupDir>, dir: String, filename: String) -> Result<StreamBegin, String> {
    if !is_auto_backup_name(&filename) && !is_pre_import_name(&filename) && !is_email_backup_name(&filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(&state, &dir)?;
    stream_begin(&sessions, d.join(&filename), true)
}
#[tauri::command]
fn save_dialog_write_begin(sessions: State<StreamWriteState>, filename: String) -> Result<Option<StreamBegin>, String> {
    check_dialog_filename(&filename)?;
    let ext = if filename.ends_with(".json") { "json" } else if filename.ends_with(".csv") { "csv" } else { "txt" };
    let path = rfd::FileDialog::new().set_file_name(&filename).add_filter(ext, &[ext]).save_file();
    match path {
        Some(p) => Ok(Some(stream_begin(&sessions, p, false)?)),
        None => Ok(None),
    }
}
#[tauri::command]
async fn stream_write_chunk(sessions: State<'_, StreamWriteState>, token: String, offset: u64, content: String) -> Result<u64, String> {
    let sessions_arc = sessions.0.clone();
    // rikaz216: up-to-8MB append off the UI thread; the session map lock is
    // held inside the blocking task exactly as before (same serialization).
    tauri::async_runtime::spawn_blocking(move || {
        let sessions = StreamWriteState(sessions_arc);
        stream_write_chunk_blocking(&sessions, token, offset, content)
    }).await.map_err(|e| e.to_string())?
}
fn stream_write_chunk_blocking(sessions: &StreamWriteState, token: String, offset: u64, content: String) -> Result<u64, String> {
    check_len("جزء الكتابة", content.len(), MAX_STREAM_CHUNK)?;
    let mut map = sessions.0.lock().map_err(|e| e.to_string())?;
    let sess = map.get_mut(&token).ok_or("جلسة كتابة غير معروفة — أعد المحاولة")?;
    if offset != sess.bytes {
        return Err(format!("جزء كتابة بترتيب خاطئ (المتوقع {} وصل {}) — لم يُكتب", sess.bytes, offset));
    }
    if sess.bytes + content.len() as u64 > MAX_STREAM_TOTAL {
        return Err(format!("الملف أكبر من الحد المسموح ({})", MAX_STREAM_TOTAL));
    }
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().append(true).open(&sess.tmp)
        .map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
    f.write_all(content.as_bytes()).map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
    sess.hasher.update(content.as_bytes());
    sess.bytes += content.len() as u64;
    Ok(sess.bytes)
}
#[tauri::command]
async fn stream_write_finish(sessions: State<'_, StreamWriteState>, token: String, expected_bytes: u64, expected_sha256: String) -> Result<FileWriteResult, String> {
    let sess = sessions.0.lock().map_err(|e| e.to_string())?.remove(&token)
        .ok_or("جلسة كتابة غير معروفة — أعد المحاولة")?;
    tauri::async_runtime::spawn_blocking(move || stream_write_finish_blocking(sess, expected_bytes, expected_sha256))
        .await.map_err(|e| e.to_string())?
}
fn stream_write_finish_blocking(sess: StreamSession, expected_bytes: u64, expected_sha256: String) -> Result<FileWriteResult, String> {
    let fail = |sess: &StreamSession, msg: String| -> String { let _ = std::fs::remove_file(&sess.tmp); msg };
    if sess.bytes != expected_bytes {
        return Err(fail(&sess, format!("حجم الملف المكتوب لا يطابق المتوقع ({} / {}) — لم يُحفظ", sess.bytes, expected_bytes)));
    }
    let sha: String = sess.hasher.clone().finalize().iter().map(|b| format!("{:02x}", b)).collect();
    // RK30: empty expected fingerprint refuses, never skips the check.
    if let Err(e) = check_expected_sha256(&expected_sha256, &sha) {
        return Err(fail(&sess, e));
    }
    {
        let f = std::fs::OpenOptions::new().write(true).open(&sess.tmp)
            .map_err(|e| fail(&sess, format!("تعذّر تثبيت الملف على القرص: {}", e)))?;
        f.sync_all().map_err(|e| fail(&sess, format!("تعذّر تثبيت الملف على القرص: {}", e)))?;
    }
    let written = std::fs::metadata(&sess.tmp).map_err(|e| fail(&sess, e.to_string()))?.len();
    if written != sess.bytes {
        return Err(fail(&sess, "لم يُكتب الملف كاملاً".to_string()));
    }
    if sess.no_overwrite {
        // RK26: atomic no-overwrite publish, no exists()-then-rename race.
        publish_no_overwrite(&sess.tmp, &sess.final_path)
            .map_err(|e| fail(&sess, e))?;
    } else {
        std::fs::rename(&sess.tmp, &sess.final_path)
            .map_err(|e| fail(&sess, format!("تعذّر حفظ الملف: {}", e)))?;
    }
    if let Some(parent) = sess.final_path.parent() { sync_dir(parent); }
    let disk_sha = sha256_file(&sess.final_path)?;
    if disk_sha != sha {
        return Err("بصمة الملف على القرص لا تطابق ما كُتب".to_string());
    }
    let read_back = std::fs::metadata(&sess.final_path).map_err(|e| e.to_string())?.len();
    if read_back != sess.bytes {
        return Err("حجم الملف بعد الحفظ لا يطابق ما كُتب".to_string());
    }
    Ok(FileWriteResult { path: sess.final_path.to_string_lossy().to_string(), bytes: read_back, sha256: disk_sha })
}
#[tauri::command]
fn stream_write_abort(sessions: State<StreamWriteState>, token: String) -> Result<(), String> {
    if let Some(sess) = sessions.0.lock().map_err(|e| e.to_string())?.remove(&token) {
        let _ = std::fs::remove_file(&sess.tmp);
    }
    Ok(())
}
fn backup_file_checked(state: &State<BackupDir>, dir: &str, filename: &str) -> Result<std::path::PathBuf, String> {
    if !is_auto_backup_name(filename) && !is_pre_import_name(filename) && !is_email_backup_name(filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(state, dir)?;
    let p = d.join(filename);
    reject_symlink(&p, "ملف النسخة")?;
    if !p.is_file() { return Err(format!("الملف غير موجود: {}", filename)); }
    Ok(p)
}
#[tauri::command]
async fn backup_stat(state: State<'_, BackupDir>, dir: String, filename: String) -> Result<BackupStat, String> {
    let p = backup_file_checked(&state, &dir, &filename)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::metadata(&p).map_err(|e| format!("تعذّر فحص الملف: {}", e))?.len();
        if bytes > MAX_STREAM_TOTAL { return Err(format!("النسخة المقروءة أكبر من الحد المسموح ({})", MAX_STREAM_TOTAL)); }
        Ok(BackupStat { bytes, sha256: sha256_file(&p)? })
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn backup_read_chunk(state: State<'_, BackupDir>, dir: String, filename: String, offset: u64, length: u64) -> Result<FileChunk, String> {
    let p = backup_file_checked(&state, &dir, &filename)?;
    tauri::async_runtime::spawn_blocking(move || backup_read_chunk_blocking(p, offset, length))
        .await.map_err(|e| e.to_string())?
}
fn backup_read_chunk_blocking(p: std::path::PathBuf, offset: u64, length: u64) -> Result<FileChunk, String> {
    let total = std::fs::metadata(&p).map_err(|e| format!("تعذّر فحص الملف: {}", e))?.len();
    if total > MAX_STREAM_TOTAL { return Err(format!("النسخة المقروءة أكبر من الحد المسموح ({})", MAX_STREAM_TOTAL)); }
    let want = length.clamp(1, MAX_STREAM_CHUNK as u64);
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(&p).map_err(|e| format!("تعذّرت قراءة الملف: {}", e))?;
    f.seek(SeekFrom::Start(offset)).map_err(|e| format!("تعذّرت قراءة الملف: {}", e))?;
    let mut buf = vec![0u8; want as usize];
    let mut got = 0usize;
    while got < buf.len() {
        let n = f.read(&mut buf[got..]).map_err(|e| format!("تعذّرت قراءة الملف: {}", e))?;
        if n == 0 { break; }
        got += n;
    }
    buf.truncate(got);
    // chunks are cut on UTF-8 boundaries by the caller (JS re-slices); a split
    // multi-byte char is returned lossy-free by backing off to the boundary.
    let mut end = buf.len();
    if offset + (end as u64) < total {
        while end > 0 && std::str::from_utf8(&buf[..end]).is_err() { end -= 1; }
        if end == 0 { return Err("تعذّرت قراءة الملف: ترميز غير صالح".to_string()); }
    }
    let content = String::from_utf8(buf[..end].to_vec())
        .map_err(|_| "تعذّرت قراءة الملف: ترميز غير صالح".to_string())?;
    Ok(FileChunk { bytes: end as u64, eof: offset + (end as u64) >= total, total, content })
}

// ══════════ تصدير للإيميل (قرار المالك 2027-01-01) ══════════
// حقل إيميل واحد فقط: البرنامج نفسه يحلّ سجلات MX لنطاق المستلم ويرسل
// النسخة مرفقة مباشرة بـ SMTP — بلا حساب مرسِل وبلا أي إعدادات إضافية
// على صاحب الشركة. النجاح لا يُعلن إلا بعد قبول خادم بريد المستلم (250)؛
// القبول لا يضمن عدم الذهاب للرسائل غير المرغوبة، ويُقال ذلك صراحة.
const EMAIL_BACKUP_MAX_BYTES: u64 = 17 * 1024 * 1024; // base64 inflates ~4/3: message stays under common 25MB caps

#[derive(Debug, serde::Serialize)]
struct EmailSendResult { mx: String, bytes: u64, sha256: String }

fn email_validate(to: &str) -> Result<(String, String), String> {
    let s = to.trim();
    if s.is_empty() || s.len() > 254 || s.chars().any(|c| c.is_whitespace() || c.is_control()
        || matches!(c, '<' | '>' | '(' | ')' | '[' | ']' | '\\' | ',' | ';' | ':' | '"')) {
        return Err("إيميل غير صالح".to_string());
    }
    let mut parts = s.split('@');
    let local = parts.next().unwrap_or("");
    let domain = parts.next().unwrap_or("");
    if parts.next().is_some() || local.is_empty() || local.len() > 64 || domain.is_empty()
        || local.starts_with('.') || local.ends_with('.') || local.contains("..")
        || !local.chars().all(|c| c.is_ascii_alphanumeric() || ".!#$%&'*+/=?^_`{|}~-".contains(c)) {
        return Err("إيميل غير صالح".to_string());
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|l| l.is_empty() || l.len() > 63 || l.starts_with('-') || l.ends_with('-')
        || !l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        || labels[labels.len() - 1].len() < 2
        || !labels[labels.len() - 1].chars().all(|c| c.is_ascii_alphabetic()) {
        return Err("إيميل غير صالح".to_string());
    }
    Ok((local.to_string(), domain.to_lowercase()))
}

fn b64_encode(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for ch in data.chunks(3) {
        let b = [ch[0] as u32, *ch.get(1).unwrap_or(&0) as u32, *ch.get(2).unwrap_or(&0) as u32];
        let n = (b[0] << 16) | (b[1] << 8) | b[2];
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if ch.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if ch.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}
fn b64_wrapped(data: &[u8]) -> String {
    let enc = b64_encode(data);
    let mut out = String::with_capacity(enc.len() + enc.len() / 76 * 2);
    let bytes = enc.as_bytes();
    for (i, ch) in bytes.chunks(76).enumerate() {
        if i > 0 { out.push_str("\r\n"); }
        out.push_str(std::str::from_utf8(ch).unwrap_or(""));
    }
    out
}

fn email_date_header() -> String {
    // RFC 2822 date in UTC from SystemTime (civil-from-days, no crate).
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let days = secs.div_euclid(86400);
    let tod = secs.rem_euclid(86400);
    let (hh, mm, ss) = (tod / 3600, (tod % 3600) / 60, tod % 60);
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    let wd = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][(days.rem_euclid(7)) as usize];
    let mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][(m - 1) as usize];
    format!("{}, {:02} {} {} {:02}:{:02}:{:02} +0000", wd, d, mon, y, hh, mm, ss)
}

fn email_build_message(to: &str, filename: &str, file_bytes: &[u8], sha256: &str) -> Vec<u8> {
    let plain = filename.ends_with("_plain.json");
    let boundary = format!("rikaz-{}", &sha256[..24.min(sha256.len())]);
    let subject = format!("نسخة ريكاز الاحتياطية {}", filename);
    let body = format!(
        "مرفقة نسخة ريكاز الاحتياطية الكاملة ({}).\r\nالملف: {}\r\nالحجم: {} بايت\r\nبصمة SHA-256: {}\r\n{}",
        if plain { "غير مشفّرة — لا كلمة مرور للبرنامج" } else { "مشفّرة بكلمة مرور البرنامج" },
        filename, file_bytes.len(), sha256,
        if plain { "تنبيه: الملف غير مشفّر وكل البيانات مكشوفة فيه." }
        else { "تُفتح من البرنامج: الإعدادات ثم استيراد JSON، بكلمة مرور البرنامج." });
    let mut msg = String::new();
    msg.push_str(&format!("From: Rikaz Pro <{}>\r\n", to));
    msg.push_str(&format!("To: <{}>\r\n", to));
    // RFC 2047: each encoded-word <=75 chars -> <=45 raw bytes per word,
    // split on char boundaries, folded with CRLF+space.
    let mut subj = String::new();
    let mut chunk = String::new();
    for ch in subject.chars() {
        if chunk.len() + ch.len_utf8() > 42 {
            if !subj.is_empty() { subj.push_str("\r\n "); }
            subj.push_str(&format!("=?UTF-8?B?{}?=", b64_encode(chunk.as_bytes())));
            chunk.clear();
        }
        chunk.push(ch);
    }
    if !chunk.is_empty() {
        if !subj.is_empty() { subj.push_str("\r\n "); }
        subj.push_str(&format!("=?UTF-8?B?{}?=", b64_encode(chunk.as_bytes())));
    }
    msg.push_str(&format!("Subject: {}\r\n", subj));
    msg.push_str(&format!("Date: {}\r\n", email_date_header()));
    let mid = {
        let mut h = Sha256::new();
        h.update(sha256.as_bytes()); h.update(to.as_bytes());
        h.update(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos().to_string()).unwrap_or_default().as_bytes());
        h.finalize().iter().map(|b| format!("{:02x}", b)).collect::<String>()
    };
    msg.push_str(&format!("Message-ID: <{}@rikaz.local>\r\n", &mid[..32]));
    msg.push_str("MIME-Version: 1.0\r\n");
    msg.push_str(&format!("Content-Type: multipart/mixed; boundary=\"{}\"\r\n\r\n", boundary));
    msg.push_str(&format!("--{}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", boundary, b64_wrapped(body.as_bytes())));
    msg.push_str(&format!("--{}\r\nContent-Type: application/json; name=\"{}\"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename=\"{}\"\r\n\r\n", boundary, filename, filename));
    msg.push_str(&b64_wrapped(file_bytes));
    msg.push_str(&format!("\r\n--{}--\r\n", boundary));
    msg.into_bytes()
}

// Minimal DNS MX lookup over UDP (no crate, no sender account): public
// resolvers, answers sorted by preference. A blocked DNS/port surfaces as
// a named error and the local copy stays on disk — never a silent success.
fn dns_read_name(buf: &[u8], mut off: usize, depth: u8) -> Result<(String, usize), String> {
    if depth > 8 { return Err("رد DNS غير صالح".to_string()); }
    let mut labels: Vec<String> = Vec::new();
    let mut next: Option<usize> = None;
    loop {
        let len = *buf.get(off).ok_or("رد DNS مقطوع")? as usize;
        if len == 0 { return Ok((labels.join("."), next.unwrap_or(off + 1))); }
        if len & 0xC0 == 0xC0 {
            let b2 = *buf.get(off + 1).ok_or("رد DNS مقطوع")? as usize;
            let ptr = ((len & 0x3F) << 8) | b2;
            if next.is_none() { next = Some(off + 2); }
            let (rest, _) = dns_read_name(buf, ptr, depth + 1)?;
            if !rest.is_empty() { labels.push(rest); }
            return Ok((labels.join("."), next.unwrap_or(off + 2)));
        }
        if len & 0xC0 != 0 { return Err("رد DNS غير صالح".to_string()); }
        let start = off + 1;
        let end = start + len;
        let label = buf.get(start..end).ok_or("رد DNS مقطوع")?;
        labels.push(String::from_utf8_lossy(label).to_string());
        off = end;
    }
}
fn dns_mx_query(resolver: &str, domain: &str) -> Result<Vec<(u16, String)>, String> {
    let id = {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        (RandomState::new().build_hasher().finish() & 0xFFFF) as u16
    };
    let mut q: Vec<u8> = Vec::new();
    q.extend_from_slice(&id.to_be_bytes());
    q.extend_from_slice(&[0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in domain.split('.') {
        if label.is_empty() || label.len() > 63 { return Err("نطاق إيميل غير صالح".to_string()); }
        q.push(label.len() as u8);
        q.extend_from_slice(label.as_bytes());
    }
    q.push(0);
    q.extend_from_slice(&[0, 15, 0, 1]); // MX, IN
    let sock = std::net::UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("تعذّر فتح اتصال DNS: {}", e))?;
    sock.set_read_timeout(Some(std::time::Duration::from_secs(8))).ok();
    sock.connect((resolver, 53)).map_err(|e| format!("تعذّر الاتصال بخادم DNS: {}", e))?;
    sock.send(&q).map_err(|e| format!("تعذّر إرسال استعلام DNS: {}", e))?;
    let mut buf = vec![0u8; 4096];
    let n = sock.recv(&mut buf).map_err(|e| format!("لا رد من خادم DNS ({}): {}", resolver, e))?;
    buf.truncate(n);
    dns_parse_mx(&buf, id, domain)
}
fn dns_parse_mx(buf: &[u8], id: u16, domain: &str) -> Result<Vec<(u16, String)>, String> {
    if buf.len() < 12 || u16::from_be_bytes([buf[0], buf[1]]) != id {
        return Err("رد DNS غير مطابق".to_string());
    }
    let flags = u16::from_be_bytes([buf[2], buf[3]]);
    if flags & 0x8000 == 0 { return Err("حزمة DNS ليست ردًا".to_string()); }
    if flags & 0x0200 != 0 { return Err("رد DNS مقطوع (TC) — أعد المحاولة".to_string()); }
    let rcode = flags & 0x000F;
    if rcode != 0 { return Err(format!("خادم DNS رفض الاستعلام (rcode {})", rcode)); }
    let qd = u16::from_be_bytes([buf[4], buf[5]]) as usize;
    if qd == 0 { return Err("رد DNS بلا سؤال".to_string()); }
    let an = u16::from_be_bytes([buf[6], buf[7]]) as usize;
    let mut off = 12usize;
    for qi in 0..qd {
        let (qname, next) = dns_read_name(buf, off, 0)?;
        if qi == 0 && (qname.to_lowercase() != domain.to_lowercase()
            || next + 4 > buf.len()
            || u16::from_be_bytes([buf[next], buf[next + 1]]) != 15) {
            return Err("رد DNS لا يطابق السؤال".to_string());
        }
        off = next + 4;
        if off > buf.len() { return Err("رد DNS مقطوع".to_string()); }
    }
    let mut out: Vec<(u16, String)> = Vec::new();
    for _ in 0..an {
        let (_, next) = dns_read_name(buf, off, 0)?;
        off = next;
        if off + 10 > buf.len() { return Err("رد DNS مقطوع".to_string()); }
        let rtype = u16::from_be_bytes([buf[off], buf[off + 1]]);
        let rdlen = u16::from_be_bytes([buf[off + 8], buf[off + 9]]) as usize;
        let rdata = off + 10;
        if rdata + rdlen > buf.len() { return Err("رد DNS مقطوع".to_string()); }
        if rtype == 15 && rdlen >= 3 {
            let pref = u16::from_be_bytes([buf[rdata], buf[rdata + 1]]);
            let (host, _) = dns_read_name(buf, rdata + 2, 0)?;
            let host_ok = !host.is_empty() && host != "." && host.len() <= 253
                && host.split('.').all(|l| !l.is_empty() && l.len() <= 63
                    && !l.starts_with('-') && !l.ends_with('-')
                    && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
            if host_ok { out.push((pref, host.to_lowercase())); }
        }
        off = rdata + rdlen;
    }
    out.sort_by_key(|(p, _)| *p);
    Ok(out)
}
fn email_mx_hosts(domain: &str) -> Result<Vec<String>, String> {
    let mut last_err = String::new();
    for resolver in ["8.8.8.8", "1.1.1.1"] {
        match dns_mx_query(resolver, domain) {
            Ok(list) if !list.is_empty() => return Ok(list.into_iter().map(|(_, h)| h).collect()),
            Ok(_) => last_err = format!("لا سجلات MX لنطاق {}", domain),
            Err(e) => last_err = e,
        }
    }
    Err(format!("تعذّر الوصول لخادم بريد {} — {}", domain, last_err))
}

fn smtp_read_reply(reader: &mut std::io::BufReader<std::net::TcpStream>) -> Result<(u16, String), String> {
    use std::io::BufRead;
    let mut code = 0u16;
    let mut text = String::new();
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).map_err(|e| format!("انقطع الاتصال بخادم البريد: {}", e))?;
        if n == 0 { return Err("أغلق خادم البريد الاتصال بلا رد".to_string()); }
        text.push_str(&line);
        let b = line.as_bytes();
        if b.len() >= 3 && b[..3].iter().all(|c| c.is_ascii_digit()) {
            code = line[..3].parse().unwrap_or(0);
            if b.len() == 3 || b[3] == b' ' || b[3] == b'\r' || b[3] == b'\n' { break; }
        } else { break; }
        if text.len() > 8192 { break; }
    }
    Ok((code, text.trim().to_string()))
}
fn smtp_expect(reader: &mut std::io::BufReader<std::net::TcpStream>, want: &[u16], step: &str) -> Result<String, String> {
    let (code, text) = smtp_read_reply(reader)?;
    if want.contains(&code) { Ok(text) }
    else { Err(format!("رفض خادم البريد {} ({}): {}", step, code, text)) }
}
fn smtp_send(host: &str, port: u16, to: &str, message: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use std::net::ToSocketAddrs;
    let addrs: Vec<std::net::SocketAddr> = (host, port).to_socket_addrs()
        .map_err(|e| format!("تعذّر حل عنوان خادم البريد {}: {}", host, e))?.collect();
    if addrs.is_empty() { return Err(format!("لا عنوان لخادم البريد {}", host)); }
    let mut stream: Option<std::net::TcpStream> = None;
    let mut last_err = String::new();
    for a in &addrs {
        match std::net::TcpStream::connect_timeout(a, std::time::Duration::from_secs(20)) {
            Ok(s) => { stream = Some(s); break; }
            Err(e) => last_err = format!("تعذّر الاتصال بخادم البريد {}:{} — {}", host, port, e),
        }
    }
    let mut stream = stream.ok_or(last_err)?;
    stream.set_read_timeout(Some(std::time::Duration::from_secs(60))).ok();
    stream.set_write_timeout(Some(std::time::Duration::from_secs(180))).ok();
    let read_half = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = std::io::BufReader::new(read_half);
    smtp_expect(&mut reader, &[220], "الاتصال")?;
    let cmd = |stream: &mut std::net::TcpStream, line: &str| -> Result<(), String> {
        stream.write_all(line.as_bytes()).and_then(|_| stream.write_all(b"\r\n"))
            .map_err(|e| format!("تعذّر الكتابة لخادم البريد: {}", e))
    };
    cmd(&mut stream, "EHLO rikaz.local")?;
    if smtp_expect(&mut reader, &[250], "التحية").is_err() {
        cmd(&mut stream, "HELO rikaz.local")?;
        smtp_expect(&mut reader, &[250], "التحية")?;
    }
    cmd(&mut stream, &format!("MAIL FROM:<{}>", to))?;
    smtp_expect(&mut reader, &[250], "المرسِل")?;
    cmd(&mut stream, &format!("RCPT TO:<{}>", to))?;
    smtp_expect(&mut reader, &[250, 251], "المستلم")?;
    cmd(&mut stream, "DATA")?;
    smtp_expect(&mut reader, &[354], "بدء الرسالة")?;
    // dot-stuffing: a line starting with '.' must not end DATA early
    let mut payload: Vec<u8> = Vec::with_capacity(message.len() + 1024);
    let mut line_start = true;
    for &b in message {
        if line_start && b == b'.' { payload.push(b'.'); }
        payload.push(b);
        line_start = b == b'\n';
    }
    if !payload.ends_with(b"\r\n") { payload.extend_from_slice(b"\r\n"); }
    payload.extend_from_slice(b".\r\n");
    stream.write_all(&payload).map_err(|e| format!("تعذّر إرسال الرسالة: {}", e))?;
    smtp_expect(&mut reader, &[250], "قبول الرسالة")?;
    let _ = cmd(&mut stream, "QUIT");
    Ok(())
}

#[tauri::command]
async fn email_send_backup(state: State<'_, BackupDir>, dir: String, filename: String, to: String,
                     expected_sha256: String) -> Result<EmailSendResult, String> {
    if !is_email_backup_name(&filename) { return Err("اسم ملف غير مسموح".to_string()); }
    let p = backup_file_checked(&state, &dir, &filename)?;
    tauri::async_runtime::spawn_blocking(move || email_send_backup_blocking(p, filename, to, expected_sha256))
        .await.map_err(|e| e.to_string())?
}
fn email_send_backup_blocking(p: std::path::PathBuf, filename: String, to: String,
                     expected_sha256: String) -> Result<EmailSendResult, String> {
    let to = to.trim().to_string();
    let (_local, domain) = email_validate(&to)?;
    let bytes = std::fs::metadata(&p).map_err(|e| format!("تعذّر فحص الملف: {}", e))?.len();
    if bytes > EMAIL_BACKUP_MAX_BYTES {
        return Err(format!("النسخة {}MB أكبر من حد مرفقات الإيميل ({}MB) — لم تُرسل",
            bytes / 1048576, EMAIL_BACKUP_MAX_BYTES / 1048576));
    }
    // Read once and hash the exact bytes that will be attached — no
    // hash-then-reread window where the file could be swapped.
    let file_bytes = std::fs::read(&p).map_err(|e| format!("تعذّرت قراءة النسخة: {}", e))?;
    if file_bytes.len() as u64 != bytes { return Err("حجم النسخة تغيّر أثناء القراءة — لم تُرسل".to_string()); }
    let sha = {
        let mut h = Sha256::new(); h.update(&file_bytes);
        h.finalize().iter().map(|b| format!("{:02x}", b)).collect::<String>()
    };
    if sha != expected_sha256.trim().to_lowercase() {
        return Err("بصمة النسخة على القرص لا تطابق ما جهّزه البرنامج — لم تُرسل".to_string());
    }
    let message = email_build_message(&to, &filename, &file_bytes, &sha);
    let hosts = email_mx_hosts(&domain)?;
    let mut errors: Vec<String> = Vec::new();
    for host in &hosts {
        match smtp_send(host, 25, &to, &message) {
            Ok(()) => return Ok(EmailSendResult { mx: host.clone(), bytes, sha256: sha }),
            Err(e) => errors.push(format!("{}: {}", host, e)),
        }
    }
    Err(format!("لم يقبل أي خادم بريد الرسالة — {}", errors.join(" | ")))
}

// R-069: اختبارات حدود الثقة. دوال نقية، فلا تحتاج نافذة ولا تطبيق Tauri - وهذا ما يجعلها تعمل على أي
// مشغّل (cargo test) بدل أن تبقى قراءة في الكود.
#[cfg(test)]
mod tests {
    use super::*;

    fn put_op(store: &str, id: &str, data: &str) -> AtomicOp {
        AtomicOp {
            op: "put".to_string(),
            store: store.to_string(),
            id: id.to_string(),
            data: Some(data.to_string()),
        }
    }

    fn temp_dir_for(tag: &str) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!(
            "rikaz-{}-{}",
            tag,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn seeded_db(path: &std::path::Path, invoices: &[&str], returns: &[&str]) -> Connection {
        let c = Connection::open(path).unwrap();
        c.pragma_update(None, "journal_mode", "WAL").unwrap();
        c.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
        c.execute_batch(
            "CREATE TABLE IF NOT EXISTS kv_store (store TEXT NOT NULL, id TEXT NOT NULL, data TEXT, PRIMARY KEY (store,id));",
        )
        .unwrap();
        for id in invoices {
            c.execute("INSERT INTO kv_store (store,id,data) VALUES ('invoices', ?1, '{}')", rusqlite::params![id]).unwrap();
        }
        for id in returns {
            c.execute("INSERT INTO kv_store (store,id,data) VALUES ('returns', ?1, '{}')", rusqlite::params![id]).unwrap();
        }
        c
    }

    // 1.3.38 startup/scale: dashboard + stock aggregates mirror the
    // frontend ledgers; worked example verified by hand.
    #[test]
    fn dashboard_and_stock_aggregates_match_the_ledgers() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        )
        .unwrap();
        // kv_dashboard_conn reads the doc_* generated columns (doc_valid…)
        // that init_db creates via ensure_perf_indexes in production; the
        // in-memory test DB must create them too (CI 1.3.39: no such
        // column: doc_valid).
        ensure_perf_indexes(&conn).unwrap();
        let rows: Vec<(&str, &str, &str)> = vec![
            ("clients", "1", r#"{"id":1,"name":"A","delegateId":7,"blacklisted":true,"blacklistedAt":"2026-01-01"}"#),
            ("clients", "2", r#"{"id":2,"name":"B","delegateId":8}"#),
            ("openings", "o1", r#"{"id":"o1","openingType":"inventory","prodId":10,"qty":100,"date":"2026-01-01","createdAt":1}"#),
            ("openings", "o2", r#"{"id":"o2","openingType":"client","clientId":1,"amount":50,"date":"2026-12-27","createdAt":2}"#),
            ("purchases", "p1", r#"{"id":"p1","date":"2026-01-02","createdAt":3,"items":[{"prodId":10,"qty":50}]}"#),
            ("custodyMoves", "m1", r#"{"id":"m1","kind":"load","delegateId":7,"prodId":10,"qty":30,"date":"2026-01-03","createdAt":4}"#),
            ("invoices", "i1", r#"{"id":"i1","num":1,"clientId":1,"delegateId":7,"date":"2026-12-27","createdAt":5,"net":400,"paid":100,"items":[{"prodId":10,"prodName":"P10","qty":10,"price":40,"total":400}]}"#),
            ("invoices", "i2", r#"{"id":"i2","num":2,"clientId":2,"date":"2026-12-26","createdAt":6,"net":200,"paid":200,"items":[{"prodId":10,"prodName":"P10","qty":5,"price":40,"total":200}]}"#),
            ("returns", "r1", r#"{"id":"r1","num":1,"clientId":1,"delegateId":7,"date":"2026-12-27","createdAt":7,"total":80,"cashRefunded":30,"items":[{"prodId":10,"prodName":"P10","qty":2,"price":40,"total":80,"condition":"ok"}]}"#),
            ("collections", "c1", r#"{"id":"c1","clientId":1,"amount":60,"date":"2026-12-27","createdAt":8}"#),
            ("adjustments", "a1", r#"{"id":"a1","clientId":1,"kind":"discount","amount":20,"date":"2026-12-27","createdAt":9}"#),
        ];
        for (st, id, data) in rows {
            conn.execute(
                "INSERT INTO kv_store VALUES(?1,?2,?3)",
                rusqlite::params![st, id, data],
            )
            .unwrap();
        }
        let req = DashboardReq {
            today: "2026-12-27".to_string(),
            days: vec!["2026-12-26".to_string(), "2026-12-27".to_string()],
            month_start: "2026-12-01".to_string(),
            frozen_client_ids: vec!["1".to_string()],
        };
        let out = kv_dashboard_conn(&conn, &req).unwrap();
        assert_eq!(out.sales, 400.0);
        assert_eq!(out.paid, 160.0);
        assert_eq!(out.count, 1);
        assert_eq!(out.returns_gross, 80.0);
        assert_eq!(out.ret_deducted, 50.0);
        assert_eq!(out.cash_refund, 30.0);
        // frozen movement: 400 - 50 - 160 - 20 + 50 = 220, 5 documents
        assert_eq!(out.frozen_today.len(), 1);
        assert_eq!(out.frozen_today[0]["movement"], serde_json::json!(220.0));
        assert_eq!(out.frozen_today[0]["docCount"], serde_json::json!(5));
        assert_eq!(out.series[1]["netSales"], serde_json::json!(320.0));
        assert_eq!(out.top_products[0]["netQty"], serde_json::json!(13.0));
        assert_eq!(out.top_products[0]["netValue"], serde_json::json!(520.0));
        // stock: 100+50 opening/purchase, load 30 (wh 120), sale 10 from
        // custody, sale 5 beyond custody (wh 115), sound return to car.
        let stock = kv_stock_events_conn(&conn, "2026-12-27").unwrap();
        assert_eq!(stock.total_qty, 115.0);
        assert!(stock.problems.is_empty());
        // CI230: one corrupt row must not kill any aggregate with
        // "malformed JSON" — it is skipped, figures unchanged.
        conn.execute(
            "INSERT INTO kv_store VALUES('invoices','broken','{broken')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO kv_store VALUES('returns','broken2','{broken')",
            [],
        )
        .unwrap();
        let out2 = kv_dashboard_conn(&conn, &req).unwrap();
        assert_eq!((out2.sales, out2.paid, out2.count), (400.0, 160.0, 1));
        let stock2 = kv_stock_events_conn(&conn, "2026-12-27").unwrap();
        assert_eq!(stock2.total_qty, 115.0);
        // A string amount refuses the aggregate (frontend fallback), never
        // a silently truncated figure.
        conn.execute(
            "INSERT INTO kv_store VALUES('invoices','i3',?1)",
            rusqlite::params![r#"{"id":"i3","num":3,"clientId":2,"date":"2026-12-27","net":"1,234.56","paid":0,"items":[]}"#],
        )
        .unwrap();
        assert!(kv_dashboard_conn(&conn, &req).is_err());
    }

    // Band C: RK02/RK03/RK26/RK30 helpers, worked numbers.
    #[test]
    fn band_c_backup_read_once_publish_and_hash_gate() {
        let dir = temp_dir_for("bandc");
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("rikaz_auto_backup_2026-12-27.json");
        std::fs::write(&f, "{\"a\":1}").unwrap();
        let (content, sha) = read_file_once_hash(&f, 1024).unwrap();
        assert_eq!(content, "{\"a\":1}");
        assert_eq!(sha, sha256_file(&f).unwrap());
        assert!(read_file_once_hash(&f, 3).is_err()); // cap enforced while reading
        // RK30: empty / malformed expected hash refuses, never skips
        assert!(check_expected_sha256("", &sha).is_err());
        assert!(check_expected_sha256("xyz", &sha).is_err());
        assert!(check_expected_sha256(&"0".repeat(64), &sha).is_err());
        assert!(check_expected_sha256(&sha, &sha).is_ok());
        // RK26: publish never overwrites an existing final file
        let tmp = dir.join("new.tmp");
        std::fs::write(&tmp, "new").unwrap();
        assert!(publish_no_overwrite(&tmp, &f).is_err());
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "{\"a\":1}");
        assert!(!tmp.exists()); // tmp cleaned on AlreadyExists too
        std::fs::write(&tmp, "new").unwrap();
        let fin = dir.join("rikaz_auto_backup_2026-12-28.json");
        publish_no_overwrite(&tmp, &fin).unwrap();
        assert_eq!(std::fs::read_to_string(&fin).unwrap(), "new");
        assert!(!tmp.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn band_c_kv_get_all_page_bounds() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        )
        .unwrap();
        for i in 1..=5 {
            conn.execute(
                "INSERT INTO kv_store VALUES('invoices',?1,?2)",
                rusqlite::params![i.to_string(), format!("{{\"id\":{}}}", i)],
            )
            .unwrap();
        }
        let page1 = kv_get_all_page_conn(&conn, "invoices", None, 2).unwrap();
        assert_eq!(page1.rows.len(), 2);
        assert!(!page1.done);
        let page2 = kv_get_all_page_conn(&conn, "invoices", page1.next_after.as_deref(), 2).unwrap();
        assert_eq!(page2.rows.len(), 2);
        let page3 = kv_get_all_page_conn(&conn, "invoices", page2.next_after.as_deref(), 2).unwrap();
        assert_eq!(page3.rows.len(), 1);
        assert!(page3.done);
        // limit is clamped, never unbounded
        let all = kv_get_all_page_conn(&conn, "invoices", None, usize::MAX).unwrap();
        assert_eq!(all.rows.len(), 5);
        assert!(all.done);
    }

    #[test]
    fn the_restore_list_offers_the_pre_import_copy_too() {
        assert!(is_listable_backup("rikaz_before_import_2026-12-20_193000.json"));
        assert!(is_listable_backup("rikaz_auto_backup_2026-12-20.json"));
        assert!(is_auto_backup_name("rikaz_auto_backup_2026-12-20_120000_plain.json"));
        assert!(is_auto_backup_name("rikaz_auto_backup_2026-12-20_plain.json"));
        assert!(!is_auto_backup_name("rikaz_auto_backup_2026-12-20_plain2.json"));
        assert!(!is_auto_backup_name("rikaz_auto_backup_plain_2026-12-20.json"));
        assert!(!is_listable_backup("rikaz_update-v1.2.3.exe"));
        assert!(!is_listable_backup("notes.txt"));
    }

    #[test]
    fn migration_recovery_table() {
        let src = std::path::Path::new("/r/rosetta.db");
        let dst = std::path::Path::new("/l/rosetta.db");
        let mp = std::path::Path::new("/r/rosetta.migration-refused.txt");
        let un = || PathState::Unreadable("access denied".to_string());
        let started = Ok(Some(MigrationMarker { state: MarkerState::Started, sha256: None, tombstone: None }));
        let committed = Ok(Some(MigrationMarker { state: MarkerState::Committed, sha256: Some("ab".into()), tombstone: None }));
        let none: Result<Option<MigrationMarker>, String> = Ok(None);
        let corrupt: Result<Option<MigrationMarker>, String> = Err("bad".into());
        let rec = |m: &Result<Option<MigrationMarker>, String>, a: &PathState, b: &PathState, v: Option<bool>|
            migration_recovery(m, a, b, v, src, dst, mp);
        // corrupt/unreadable marker always stops
        assert!(matches!(rec(&corrupt, &PathState::Absent, &PathState::Absent, None), Recovery::Stop(_)));
        // no marker: both present = resurrection stop; unreadable dst stops; otherwise proceed
        assert!(matches!(rec(&none, &PathState::Present, &PathState::Present, None), Recovery::Stop(_)));
        assert!(matches!(rec(&none, &PathState::Absent, &un(), None), Recovery::Stop(_)));
        assert!(matches!(rec(&none, &un(), &PathState::Absent, None), Recovery::Stop(_)));
        assert!(matches!(rec(&none, &PathState::Absent, &PathState::Absent, None), Recovery::Proceed));
        assert!(matches!(rec(&none, &PathState::Absent, &PathState::Present, None), Recovery::Proceed));
        assert!(matches!(rec(&none, &PathState::Present, &PathState::Absent, None), Recovery::Proceed));
        // started: dst absent retries; dst present needs verified match to finish
        assert!(matches!(rec(&started, &PathState::Present, &PathState::Absent, None), Recovery::RetryMigration));
        assert!(matches!(rec(&started, &PathState::Absent, &PathState::Absent, None), Recovery::RetryMigration));
        assert!(matches!(rec(&started, &PathState::Present, &PathState::Present, Some(true)), Recovery::FinishTombstone));
        assert!(matches!(rec(&started, &PathState::Present, &PathState::Present, Some(false)), Recovery::Stop(_)));
        assert!(matches!(rec(&started, &PathState::Present, &PathState::Present, None), Recovery::Stop(_)));
        assert!(matches!(rec(&started, &PathState::Present, &un(), None), Recovery::Stop(_)));
        // committed: dst present finishes (src may already be gone); dst absent stops
        assert!(matches!(rec(&committed, &PathState::Present, &PathState::Present, None), Recovery::FinishTombstone));
        assert!(matches!(rec(&committed, &PathState::Absent, &PathState::Present, None), Recovery::FinishTombstone));
        assert!(matches!(rec(&committed, &PathState::Present, &PathState::Absent, None), Recovery::Stop(_)));
        assert!(matches!(rec(&committed, &PathState::Absent, &un(), None), Recovery::Stop(_)));
    }

    #[test]
    fn marker_parse_legacy_committed_and_corrupt() {
        let legacy = parse_migration_marker("source=/r/rosetta.db\ndestination=/l/rosetta.db\nstartedUnix=1\n").unwrap();
        assert_eq!(legacy.state, MarkerState::Started, "legacy marker without state= is Started");
        let committed = parse_migration_marker(
            "state=committed\nsource=/r/rosetta.db\ndestination=/l/rosetta.db\nsha256=ab12\ntombstone=/r/rosetta.db.migrated-1\n").unwrap();
        assert_eq!(committed.state, MarkerState::Committed);
        assert_eq!(committed.sha256.as_deref(), Some("ab12"));
        assert!(parse_migration_marker("state=weird\nsource=/r\n").is_err());
        assert!(parse_migration_marker("destination=/l\n").is_err(), "no source = corrupt");
    }

    #[test]
    fn caps_at_limit_ok_over_limit_refused() {
        assert!(check_len("x", MAX_CLIPBOARD_BYTES, MAX_CLIPBOARD_BYTES).is_ok());
        assert!(check_len("x", MAX_CLIPBOARD_BYTES + 1, MAX_CLIPBOARD_BYTES).is_err());
        assert!(check_total_bytes("x", MAX_TOTAL_BYTES, MAX_TOTAL_BYTES).is_ok());
        assert!(check_total_bytes("x", MAX_TOTAL_BYTES + 1, MAX_TOTAL_BYTES).is_err());
        assert!(b64_decode(&"A".repeat(MAX_B64_INPUT + 4)).is_err(), "b64 input cap before allocation");
        assert!(check_dialog_filename("rikaz_backup_2026-12-22.json").is_ok());
        assert!(check_dialog_filename("../evil.json").is_err());
        assert!(check_dialog_filename("a/b.json").is_err());
        assert!(check_dialog_filename(&"a".repeat(MAX_FILENAME_CHARS + 1)).is_err());
        assert!(check_chunk(0, false, 0, MAX_UPDATE_TOTAL).is_ok());
        assert!(check_chunk(0, false, 0, MAX_UPDATE_TOTAL + 1).is_err(), "total cap also for seq 0");
        assert!(check_chunk(1, false, 0, 10).is_err(), "seq>0 with no file refuses");
        assert!(check_chunk(1, true, MAX_UPDATE_TOTAL - 5, 5).is_ok());
        assert!(check_chunk(1, true, MAX_UPDATE_TOTAL - 5, 6).is_err());
        // check_ops total-bytes gate names the limit
        let ops = vec![put_op("clients", "1", "{\"a\":1}")];
        assert!(check_ops(&ops).is_ok());
    }

    #[test]
    fn path_state_does_not_read_cannot_tell_as_absent() {
        let dir = temp_dir_for("pathstate");
        let there = dir.join("there.txt");
        std::fs::write(&there, "x").unwrap();
        assert_eq!(path_state(&there), PathState::Present);
        assert_eq!(path_state(&dir.join("nope.txt")), PathState::Absent);
        // Unreadable cannot be induced portably (root, Windows ACLs); it is by construction a third arm,
        // and the gate treats it as a stop. Said here rather than left implied.
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_tombstone_name_is_never_reused() {
        let dir = temp_dir_for("tombstone");
        let src = dir.join("rosetta.db");
        std::fs::write(&src, "x").unwrap();
        let first = unique_tombstone(&src, 42);
        std::fs::write(&first, "taken").unwrap();
        let second = unique_tombstone(&src, 42);
        assert_ne!(first, second, "an existing tombstone name must not be handed out twice");
        assert!(second.to_string_lossy().ends_with("-1"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_fingerprint_sees_a_store_that_is_not_invoices() {
        let dir = temp_dir_for("fingerprint");
        let a = dir.join("a.db");
        let b = dir.join("b.db");
        let ca = seeded_db(&a, &["inv-1"], &["ret-1"]);
        let cb = seeded_db(&b, &["inv-1"], &[]); // same invoice count, a returns row missing
        let fa = store_fingerprint(&ca).unwrap();
        let fb = store_fingerprint(&cb).unwrap();
        assert_ne!(fa, fb, "a missing row outside invoices must change the fingerprint");
        drop(ca);
        drop(cb);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_source_that_is_still_open_stops_the_migration() {
        let dir = temp_dir_for("locked");
        let src = dir.join("roaming").join("rosetta.db");
        std::fs::create_dir_all(src.parent().unwrap()).unwrap();
        let holder = seeded_db(&src, &["inv-1"], &["ret-1"]);
        holder.execute_batch("BEGIN IMMEDIATE;").unwrap();
        holder
            .execute("INSERT INTO kv_store (store,id,data) VALUES ('invoices','inv-2','{}')", [])
            .unwrap();
        let dst = dir.join("local").join("rosetta.db");
        let out = move_db_to_local(&src, &dst);
        assert!(out.is_err(), "a source held open must stop the migration");
        assert!(migration_refusal_path(&src).exists(), "and the refusal must stay on disk");
        assert!(!dst.exists(), "no destination may be left behind");
        holder.execute_batch("ROLLBACK;").unwrap();
        drop(holder);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_successful_migration_leaves_no_temporary_file_behind() {
        let dir = temp_dir_for("tempfile");
        let src = dir.join("roaming").join("rosetta.db");
        std::fs::create_dir_all(src.parent().unwrap()).unwrap();
        {
            let c = seeded_db(&src, &["inv-1"], &["ret-1"]);
            drop(c);
        }
        let dst = dir.join("local").join("rosetta.db");
        move_db_to_local(&src, &dst).expect("the migration should succeed");
        let names: Vec<String> = std::fs::read_dir(dst.parent().unwrap())
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(
            !names.iter().any(|n| n.starts_with("rosetta.db.migrating-")),
            "the temporary copy must be gone after the move: {:?}",
            names
        );
        assert!(dst.exists());
        assert!(!migration_refusal_path(&src).exists(), "a success clears the refusal");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_migration_leaves_the_refusal_marker_so_the_next_launch_cannot_forget_it() {
        let base = std::env::temp_dir().join(format!(
            "rikaz-migration-refusal-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let roaming = base.join("roaming");
        std::fs::create_dir_all(&roaming).unwrap();
        let src = roaming.join("rosetta.db"); // does not exist: the migration must fail
        let dst = base.join("local").join("rosetta.db");
        let out = move_db_to_local(&src, &dst);
        assert!(out.is_err(), "a migration from a missing source must fail");
        assert!(
            migration_refusal_path(&src).exists(),
            "the refusal marker must survive the failure - it is what stops the next launch from opening silently"
        );
        assert!(!dst.exists(), "no destination may be left behind by a failed migration");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_database_whose_rows_were_only_in_the_wal_arrives_complete_and_the_source_is_tombstoned() {
        let base = std::env::temp_dir().join(format!(
            "rikaz-migration-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let live = base.join("live");
        let roaming = base.join("roaming");
        let local = base.join("local");
        std::fs::create_dir_all(&live).unwrap();
        std::fs::create_dir_all(&roaming).unwrap();

        // a database left behind by a killed process: the committed row is still only in the -wal file
        {
            let c = Connection::open(live.join("rosetta.db")).unwrap();
            c.pragma_update(None, "journal_mode", "WAL").unwrap();
            c.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
            c.execute_batch(
                "CREATE TABLE IF NOT EXISTS kv_store (store TEXT NOT NULL, id TEXT NOT NULL, data TEXT, PRIMARY KEY (store,id));",
            )
            .unwrap();
            for id in ["inv-1", "inv-2", "inv-3"] {
                c.execute(
                    "INSERT INTO kv_store (store,id,data) VALUES ('invoices', ?1, '{}')",
                    rusqlite::params![id],
                )
                .unwrap();
            }
            // rows in a store that is NOT invoices: a comparison that only counted invoices would pass while
            // these went missing, which is exactly the hole this test exists to catch
            for id in ["ret-1", "ret-2"] {
                c.execute(
                    "INSERT INTO kv_store (store,id,data) VALUES ('returns', ?1, '{}')",
                    rusqlite::params![id],
                )
                .unwrap();
            }
            std::fs::copy(live.join("rosetta.db"), roaming.join("rosetta.db")).unwrap();
            std::fs::copy(live.join("rosetta.db-wal"), roaming.join("rosetta.db-wal")).unwrap();
            let _ = std::fs::copy(live.join("rosetta.db-shm"), roaming.join("rosetta.db-shm"));
        }
        let src = roaming.join("rosetta.db");
        let dst = local.join("rosetta.db");
        assert!(roaming.join("rosetta.db-wal").exists(), "the test needs an uncheckpointed -wal to be meaningful");

        move_db_to_local(&src, &dst).expect("the migration should succeed");

        // the row has to be in the destination's main file on its own - not only in a side file that was copied
        let _ = std::fs::remove_file(local.join("rosetta.db-wal"));
        let _ = std::fs::remove_file(local.join("rosetta.db-shm"));
        let got = Connection::open(&dst).unwrap();
        let n: i64 = got
            .query_row("SELECT COUNT(*) FROM kv_store WHERE store = 'invoices'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 3, "the rows that were only in the -wal file must be in the destination's main file");
        let rets: i64 = got
            .query_row("SELECT COUNT(*) FROM kv_store WHERE store = 'returns'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rets, 2, "a store that is not invoices must arrive too");
        drop(got);

        assert!(!src.exists(), "the old database must not remain readable");
        let names: Vec<String> = std::fs::read_dir(&roaming)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(names.iter().any(|n| n.ends_with(".migration.txt")), "the marker must exist: {:?}", names);
        assert!(
            names.iter().any(|n| n.contains(".migrated-") && !n.ends_with(".migration.txt")),
            "the tombstone must exist: {:?}",
            names
        );
        let marker = names.iter().find(|n| n.ends_with(".migration.txt")).unwrap();
        let body = std::fs::read_to_string(roaming.join(marker)).unwrap();
        assert!(body.contains("sha256="), "the marker must carry the hash: {}", body);
        assert!(body.contains("destination="), "the marker must name the destination: {}", body);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_store_name_over_the_cap_is_refused_and_the_message_names_it() {
        // الحدّ نفسه (64) هو الموضوع، لا قيمة الثابت: لو بُني الاسم من MAX_STORE_LEN لظلّ
        // الاختبار أخضر مهما رُفع الحدّ، لأن الاسم يطول معه والرسالة تسمّي القيمة الجديدة.
        let long = "س".repeat(65);
        let err = check_store(&long).unwrap_err();
        assert!(err.contains("أطول من 64"), "{}", err);
        // وعند الحدّ بالضبط لا يُرفض لطوله (يُرفض لأنه غير مسموح، لا لأنه طويل)،
        // فيُثبَّت الحدّ من الجهتين: رفعه أو خفضه يُسقط الاختبار.
        let at_cap = "س".repeat(64);
        let err = check_store(&at_cap).unwrap_err();
        assert!(!err.contains("أطول من"), "{}", err);
    }

    #[test]
    fn a_store_name_cannot_carry_a_path_separator() {
        assert!(check_store("clients/../settings").is_err());
        assert!(check_store("clients").is_ok());
    }

    #[test]
    fn an_empty_or_over_long_id_is_refused() {
        assert!(check_id("   ").is_err());
        assert!(check_id(&"x".repeat(MAX_ID_LEN + 1)).is_err());
        assert!(check_id("inv-1").is_ok());
    }

    #[test]
    fn a_record_over_the_byte_cap_is_refused_and_the_message_names_the_cap() {
        // Hardcoded cap: deriving from MAX_DATA_BYTES makes the control kill
        // by allocation failure instead of by the assertion.
        assert_eq!(MAX_DATA_BYTES, 32 * 1024 * 1024);
        let big = format!("{{\"x\":\"{}\"}}", "a".repeat(32 * 1024 * 1024));
        let err = check_data(&big).unwrap_err();
        assert!(err.contains("33554432"), "{}", err);
    }

    #[test]
    fn a_record_that_is_not_json_is_refused() {
        assert!(check_data("not json at all").is_err());
        assert!(check_data("{\"a\":1}").is_ok());
    }

    #[test]
    fn a_duplicate_key_inside_one_transaction_is_refused() {
        let ops = vec![put_op("clients", "c1", "{}"), put_op("clients", "c1", "{}")];
        let err = check_ops(&ops).unwrap_err();
        assert!(err.contains("مكرّر"), "{}", err);
        // the same id in a different store is a different key
        assert!(check_ops(&vec![put_op("clients", "c1", "{}"), put_op("products", "c1", "{}")]).is_ok());
    }

    #[test]
    fn more_operations_than_the_cap_are_refused() {
        let ops: Vec<AtomicOp> = (0..MAX_OPS + 1)
            .map(|i| put_op("clients", &format!("c{}", i), "{}"))
            .collect();
        let err = check_ops(&ops).unwrap_err();
        assert!(err.contains(&MAX_OPS.to_string()), "{}", err);
    }

    #[test]
    fn an_unknown_operation_is_refused() {
        let ops = vec![AtomicOp { op: "upsert".to_string(), store: "clients".to_string(), id: "c1".to_string(), data: None }];
        assert!(check_ops(&ops).is_err());
    }

    #[test]
    fn a_put_without_data_is_refused() {
        let ops = vec![AtomicOp { op: "put".to_string(), store: "clients".to_string(), id: "c1".to_string(), data: None }];
        assert!(check_ops(&ops).is_err());
    }

    #[test]
    fn a_sound_batch_passes() {
        let ops = vec![put_op("clients", "c1", "{\"id\":1}"), AtomicOp { op: "delete".to_string(), store: "clients".to_string(), id: "c2".to_string(), data: None }];
        assert!(check_ops(&ops).is_ok());
    }

    // R-065: الترتيب هو الموضوع، لا وجود الفحص. لو كان init_db قبل الفحص لكان المخطط موجودًا هنا،
    // والاختبار يفشل — أي أنه يرى الترتيب فعلًا، لا مجرد أن الفحص جرى.
    #[test]
    fn nothing_is_written_before_the_integrity_check() {
        let mut conn = Connection::open_in_memory().unwrap();
        let verdict = startup_sequence(&mut conn, std::path::Path::new(":memory:"), |_c| {
            Err("قاعدة البيانات تالفة".to_string())
        });
        assert!(verdict.is_err());
        let tables: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            tables, 0,
            "المخطط أُنشئ قبل أن يرفض الفحص — الكتابة سبقت الفحص"
        );
    }

    #[test]
    fn a_database_that_passes_the_check_is_initialised() {
        let mut conn = Connection::open_in_memory().unwrap();
        startup_sequence(&mut conn, std::path::Path::new(":memory:"), |_c| Ok(())).unwrap();
        let tables: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(tables > 0, "الفحص نجح ولم تُنشأ الجداول");
    }

    #[test]
    fn a_refused_check_stops_startup_with_its_own_message() {
        let mut conn = Connection::open_in_memory().unwrap();
        let err = startup_sequence(&mut conn, std::path::Path::new(":memory:"), |_c| {
            Err("الصفحة 7 تالفة".to_string())
        })
        .unwrap_err();
        assert!(err.contains("الصفحة 7"), "{}", err);
    }

    // R-085: الإعدادات تُقرأ بعد ضبطها، لا تُفترض. ملف حقيقي في مجلد مؤقت لأن قاعدة الذاكرة لا تقبل WAL.
    #[test]
    fn the_pragmas_are_read_back_and_not_assumed() {
        let path = std::env::temp_dir().join(format!(
            "rikaz-pragma-test-{}.db",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        let conn = Connection::open(&path).unwrap();
        let mode = apply_pragmas(&conn).unwrap();
        assert_eq!(mode.to_lowercase(), "wal");
        let sync: i64 = conn
            .query_row("PRAGMA synchronous", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sync, 2, "synchronous ليس FULL");
        drop(conn);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }

    // R-075: الحجم حدّ عند الحدود، والمسار الرمزي يُرفض بدل أن يُتبع.
    #[test]
    fn a_file_over_the_cap_is_refused_and_the_message_names_the_cap() {
        // الحدّ نفسه (256 MiB) هو الموضوع، لا قيمة الثابت: إضافة واحد إلى الثابت كانت تجعل
        // طفرة usize::MAX لا تُترجم أصلًا (فيض ثابت وقت الترجمة)، ولو كانت الطفرة قيمة
        // منتهية لظلّ الاختبار أخضر لأن الحجم والرسالة يتحركان مع الثابت.
        let cap: usize = 256 * 1024 * 1024;
        let err = check_file_bytes(cap + 1, MAX_BACKUP_BYTES, "النسخة").unwrap_err();
        assert!(err.contains("268435456"), "{}", err);
        assert!(check_file_bytes(cap, MAX_BACKUP_BYTES, "النسخة").is_ok());
        assert!(check_file_bytes(10, MAX_BACKUP_BYTES, "النسخة").is_ok());
    }

    #[test]
    fn a_plain_missing_path_is_not_a_symlink_refusal() {
        let p = std::env::temp_dir().join("rikaz-nothing-here.json");
        let _ = std::fs::remove_file(&p);
        assert!(reject_symlink(&p, "ملف النسخة").is_ok());
    }

    // نصف هذا الاختبار لينكس فقط: إنشاء مسار رمزي على ويندوز يحتاج صلاحية لا يملكها المشغّل عادةً.
    #[cfg(unix)]
    #[test]
    fn a_symlink_under_a_valid_backup_name_is_refused() {
        let dir = std::env::temp_dir().join(format!("rikaz-link-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let target = dir.join("real.json");
        std::fs::write(&target, b"{}").unwrap();
        let link = dir.join("rikaz_auto_backup_2026-12-16.json");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let err = reject_symlink(&link, "ملف النسخة").unwrap_err();
        assert!(err.contains("رمزي"), "{}", err);
        std::fs::remove_file(&link).unwrap();
        std::fs::write(&link, b"{}").unwrap();
        assert!(reject_symlink(&link, "ملف النسخة").is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    // R-085: الترتيب جزء من النتيجة. المخطط هو مخطط الإنتاج نفسه (create_schema) لا جدول
    // مرسوم يدويًا: بلا فهرس idx_kv_store كان الاستعلام بلا ORDER BY يمشي على فهرس المفتاح
    // الأساسي (store, id) فيرجع مرتّبًا بالمصادفة ويمرّ الاختبار حتى بعد حذف ORDER BY.
    // بفهرس الإنتاج يختار المخطط idx_kv_store ويرجع الصفوف بترتيب إدراجها (c3, c1, c2)،
    // فلا يرجعها مرتّبة إلا ORDER BY نفسه.
    #[test]
    fn rows_come_back_in_a_defined_order() {
        let conn = Connection::open_in_memory().unwrap();
        create_schema(&conn).unwrap();
        for id in ["c3", "c1", "c2"] {
            conn.execute(
                "INSERT INTO kv_store (store, id, data) VALUES ('clients', ?1, ?2)",
                params![id, format!("{{\"id\":\"{}\"}}", id)],
            )
            .unwrap();
        }
        let rows = kv_rows_ordered(&conn, "clients").unwrap();
        assert_eq!(
            rows,
            vec![
                "{\"id\":\"c1\"}".to_string(),
                "{\"id\":\"c2\"}".to_string(),
                "{\"id\":\"c3\"}".to_string(),
            ]
        );
    }
    // note55: page/search/balance reads run inside SQLite. A corrupt row is
    // skipped (never a startup/index failure), totals cover the whole filter,
    // and only the requested page of list fields comes back.
    #[test]
    fn doc_page_searches_and_pages_without_loading_the_book() {
        let conn = Connection::open_in_memory().unwrap();
        create_schema(&conn).unwrap();
        for i in 1..=50 {
            conn.execute(
                "INSERT INTO kv_store (store,id,data) VALUES ('invoices',?1,?2)",
                params![i.to_string(), format!(
                    "{{\"id\":{},\"num\":{},\"refNum\":\"R-{}\",\"date\":\"2026-01-{:02}\",\"clientId\":{},\"delegateId\":1,\"net\":100,\"paid\":40,\"remain\":60,\"items\":[{{\"prodId\":1,\"qty\":1}}]}}",
                    i, 1000 + i, 9000 + i, (i % 28) + 1, i % 5)],
            ).unwrap();
        }
        conn.execute("INSERT INTO kv_store (store,id,data) VALUES ('invoices','bad','{broken')", []).unwrap();
        ensure_perf_indexes(&conn).unwrap(); // corrupt row must not block indexes
        let req = |q: &str, limit: i64, offset: i64| DocPageReq {
            store: "invoices".into(), query: q.into(), from: String::new(), to: String::new(),
            client_ids: vec![], delegate_id: None, exact_ref: None,
            prefix: "INV".into(), limit, offset, skip_count: false,
        };
        let page = kv_doc_page_conn(&conn, &req("", 20, 0)).unwrap();
        assert_eq!(page.total, 50);
        assert_eq!(page.rows.len(), 20);
        assert_eq!(page.rows[0]["num"], serde_json::json!(1050.0));
        assert_eq!(page.rows[0]["net"], serde_json::json!(100.0));
        assert_eq!(page.rows[0]["paid"], serde_json::json!(40.0));
        assert_eq!(page.rows[0]["remain"], serde_json::json!(60.0));
        assert!(page.rows[0].get("items").is_none(), "list page carries no items");
        let by_ref = kv_doc_page_conn(&conn, &req("r-9042", 20, 0)).unwrap();
        assert_eq!(by_ref.total, 1);
        let by_num = kv_doc_page_conn(&conn, &req("inv-1042", 20, 0)).unwrap();
        assert_eq!(by_num.total, 1);
        let mut by_client = req("", 20, 0);
        by_client.query = "عميل".into();
        by_client.client_ids = vec!["2".into()];
        assert_eq!(kv_doc_page_conn(&conn, &by_client).unwrap().total, 10);
        // rikaz216 capped search: no total scan, same capped rows
        let mut capped = req("1", 3, 0); capped.skip_count = true;
        let capped_page = kv_doc_page_conn(&conn, &capped).unwrap();
        assert_eq!(capped_page.total, -1);
        assert_eq!(capped_page.rows.len(), 3);
        let counted = kv_doc_page_conn(&conn, &req("1", 3, 0)).unwrap();
        assert!(counted.total > 3);
        assert_eq!(capped_page.rows, counted.rows);
        let past_end = kv_doc_page_conn(&conn, &req("", 20, 60)).unwrap();
        assert_eq!(past_end.total, 50);
        assert!(past_end.rows.is_empty());
    }

    #[test]
    fn balance_totals_match_the_frontend_rules() {
        let conn = Connection::open_in_memory().unwrap();
        create_schema(&conn).unwrap();
        let put = |store: &str, id: &str, data: &str| {
            conn.execute("INSERT INTO kv_store (store,id,data) VALUES (?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        put("invoices", "1", "{\"clientId\":7,\"net\":1000,\"paid\":300,\"date\":\"2026-12-20\"}");
        put("invoices", "2", "{\"clientId\":7,\"net\":500,\"paid\":0,\"date\":\"2026-12-21\"}");
        put("returns", "1", "{\"clientId\":7,\"total\":200,\"cashRefunded\":50,\"date\":\"2026-12-22\"}");
        put("adjustments", "1", "{\"clientId\":7,\"kind\":\"increase\",\"amount\":100,\"date\":\"2026-12-23\"}");
        put("adjustments", "2", "{\"clientId\":null,\"kind\":\"decrease\",\"amount\":999,\"date\":\"2026-12-23\"}");
        put("collections", "1", "{\"clientId\":7,\"amount\":400,\"date\":\"2026-12-24\"}");
        put("openings", "1", "{\"clientId\":7,\"openingType\":\"client\",\"amount\":250,\"date\":\"2026-12-01\"}");
        put("invoices", "bad", "{broken");
        let rows = kv_balance_totals_as_of(&conn, "2026-12-27").unwrap();
        let r = rows.iter().find(|r| r.client_id == "7").unwrap();
        assert_eq!((r.sales, r.paid, r.returns, r.cash_refunded, r.adjustments, r.opening),
                   (1500.0, 700.0, 150.0, 50.0, -100.0, 250.0));
        // note57: a string amount ("1,234.56" / Arabic digits) refuses the
        // aggregate so the frontend's exact n2 computation decides.
        put("invoices", "3", "{\"clientId\":7,\"net\":\"1,234.56\",\"paid\":0,\"date\":\"2026-12-25\"}");
        assert!(kv_balance_totals_as_of(&conn, "2026-12-27").is_err());
    }

    // B1 (rikaz207): future/unreadable documents never move today's
    // balance, in ANY arm; readable legacy forms (DD-MM-YYYY, Arabic
    // digits) count exactly as isoDate() reads them. Worked numbers:
    // sales 300 (not 300+600 future +600 invalid 2026-02-30 = 1500),
    // paid 0 (future collection 900 excluded), returns 0, adjustments 0,
    // opening 50 (DD-MM-YYYY) + 25 (Arabic digits) = 75.
    #[test]
    fn balance_totals_exclude_future_and_unreadable_dates() {
        let conn = Connection::open_in_memory().unwrap();
        create_schema(&conn).unwrap();
        let put = |store: &str, id: &str, data: &str| {
            conn.execute("INSERT INTO kv_store (store,id,data) VALUES (?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        put("invoices", "1", "{\"clientId\":7,\"net\":300,\"paid\":0,\"date\":\"2027-01-01\"}");
        put("invoices", "2", "{\"clientId\":7,\"net\":600,\"paid\":0,\"date\":\"2027-02-01\"}");
        put("invoices", "3", "{\"clientId\":7,\"net\":600,\"paid\":0,\"date\":\"2026-02-30\"}");
        put("invoices", "4", "{\"clientId\":7,\"net\":600,\"paid\":0}");
        put("returns", "1", "{\"clientId\":7,\"total\":200,\"cashRefunded\":0,\"date\":\"2027-03-01\"}");
        put("collections", "1", "{\"clientId\":7,\"amount\":900,\"date\":\"2027-02-15\"}");
        put("adjustments", "1", "{\"clientId\":7,\"kind\":\"discount\",\"amount\":100,\"date\":\"garbage\"}");
        put("openings", "1", "{\"clientId\":7,\"openingType\":\"client\",\"amount\":50,\"date\":\"01-12-2026\"}");
        put("openings", "2", "{\"clientId\":7,\"openingType\":\"client\",\"amount\":25,\"date\":\"٢٠٢٦-١٢-٠٢\"}");
        put("openings", "3", "{\"clientId\":7,\"openingType\":\"client\",\"amount\":999,\"date\":\"2027-06-01\"}");
        let rows = kv_balance_totals_as_of(&conn, "2027-01-01").unwrap();
        let r = rows.iter().find(|r| r.client_id == "7").unwrap();
        assert_eq!((r.sales, r.paid, r.returns, r.adjustments, r.opening),
                   (300.0, 0.0, 0.0, 0.0, 75.0));
        // On the future collection's own date it counts (900), and the
        // future invoice counts too (300+600); the invalid/undated never do.
        let rows = kv_balance_totals_as_of(&conn, "2027-02-15").unwrap();
        let r = rows.iter().find(|r| r.client_id == "7").unwrap();
        assert_eq!((r.sales, r.paid), (900.0, 900.0));
        // A future string amount does not refuse today's aggregate.
        put("collections", "2", "{\"clientId\":7,\"amount\":\"1,000\",\"date\":\"2028-01-01\"}");
        assert!(kv_balance_totals_as_of(&conn, "2027-01-01").is_ok());
        // A malformed today refuses, never guesses.
        assert!(kv_balance_totals_as_of(&conn, "2027-02-30").is_err());
    }

    // B10 (rikaz207): custody-source rule, worked numbers per stage.
    #[test]
    fn stock_custody_source_rule_matches_acct_inventory() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        ).unwrap();
        let put = |store: &str, id: &str, data: &str| {
            conn.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        let wh = |c: &Connection| kv_stock_events_conn(c, "2027-01-31").unwrap().total_qty;
        // buy 10, sell 3 by delegate 7 who never loaded, sound return 1:
        // warehouse 10-3+1 = 8, custody 0 (old rule: warehouse 7).
        put("purchases", "p1", "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[{\"prodId\":10,\"qty\":10}]}");
        put("clients", "1", "{\"id\":1,\"delegateId\":7}");
        put("invoices", "i1", "{\"id\":\"i1\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-02\",\"createdAt\":2,\"items\":[{\"prodId\":10,\"qty\":3}]}");
        put("returns", "r1", "{\"id\":\"r1\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-03\",\"createdAt\":3,\"items\":[{\"prodId\":10,\"qty\":1,\"condition\":\"ok\"}]}");
        assert_eq!(wh(&conn), 8.0);
        // damaged return with no source: no restock, no custody (still 8).
        put("returns", "r2", "{\"id\":\"r2\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-03\",\"createdAt\":4,\"items\":[{\"prodId\":10,\"qty\":2,\"condition\":\"damaged\"}]}");
        assert_eq!(wh(&conn), 8.0);
        // later load 5: warehouse 3, custody 5 (old rule: warehouse 2).
        put("custodyMoves", "m1", "{\"id\":\"m1\",\"kind\":\"load\",\"delegateId\":7,\"prodId\":10,\"qty\":5,\"date\":\"2027-01-04\",\"createdAt\":5}");
        assert_eq!(wh(&conn), 3.0);
        // now sourced: sale 2 from custody (wh 3), sound return 1 to car,
        // damaged return 1 to damaged custody — warehouse unchanged.
        put("invoices", "i2", "{\"id\":\"i2\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-05\",\"createdAt\":6,\"items\":[{\"prodId\":10,\"qty\":2}]}");
        put("returns", "r3", "{\"id\":\"r3\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-06\",\"createdAt\":7,\"items\":[{\"prodId\":10,\"qty\":1,\"condition\":\"ok\"}]}");
        put("returns", "r4", "{\"id\":\"r4\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-06\",\"createdAt\":8,\"items\":[{\"prodId\":10,\"qty\":1,\"condition\":\"damaged\"}]}");
        assert_eq!(wh(&conn), 3.0);
        // dispose capped: damage 99 consumes damaged 1 + sound 4 only;
        // custody 0, never negative. Next sale 1 is beyond custody: wh 2.
        put("custodyMoves", "m2", "{\"id\":\"m2\",\"kind\":\"damage\",\"delegateId\":7,\"prodId\":10,\"qty\":99,\"date\":\"2027-01-07\",\"createdAt\":9}");
        put("invoices", "i3", "{\"id\":\"i3\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-08\",\"createdAt\":10,\"items\":[{\"prodId\":10,\"qty\":1}]}");
        assert_eq!(wh(&conn), 2.0);
        // negative-qty invoice line with a source returns to custody:
        // custody 2, warehouse still 2; unload 2 restocks to 4.
        put("invoices", "i4", "{\"id\":\"i4\",\"clientId\":1,\"delegateId\":7,\"date\":\"2027-01-09\",\"createdAt\":11,\"items\":[{\"prodId\":10,\"qty\":-2}]}");
        assert_eq!(wh(&conn), 2.0);
        put("custodyMoves", "m3", "{\"id\":\"m3\",\"kind\":\"unload\",\"delegateId\":7,\"prodId\":10,\"qty\":2,\"date\":\"2027-01-10\",\"createdAt\":12}");
        assert_eq!(wh(&conn), 4.0);
        // transfer recipient is sourced; a stranger delegate is not.
        // load 4 (wh 0), transfer 4 to delegate 8, sale by 8 qty 3 from
        // custody (wh 0), sale by 9 qty 1 from warehouse (wh -1, named).
        put("custodyMoves", "m4", "{\"id\":\"m4\",\"kind\":\"load\",\"delegateId\":7,\"prodId\":10,\"qty\":4,\"date\":\"2027-01-11\",\"createdAt\":13}");
        put("custodyMoves", "m5", "{\"id\":\"m5\",\"kind\":\"transfer\",\"delegateId\":7,\"toDelegateId\":8,\"prodId\":10,\"qty\":4,\"date\":\"2027-01-12\",\"createdAt\":14}");
        put("invoices", "i5", "{\"id\":\"i5\",\"clientId\":1,\"delegateId\":8,\"date\":\"2027-01-13\",\"createdAt\":15,\"items\":[{\"prodId\":10,\"qty\":3}]}");
        assert_eq!(wh(&conn), 0.0);
        put("invoices", "i6", "{\"id\":\"i6\",\"clientId\":1,\"delegateId\":9,\"date\":\"2027-01-14\",\"createdAt\":16,\"items\":[{\"prodId\":10,\"qty\":1}]}");
        let out = kv_stock_events_conn(&conn, "2027-01-31").unwrap();
        assert_eq!(out.total_qty, -1.0);
        assert!(out.problems.iter().any(|p| p.contains("مخزون سالب")));
        // correction-positive sources; correction-negative disposes capped.
        let conn2 = Connection::open_in_memory().unwrap();
        conn2.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        ).unwrap();
        let put2 = |store: &str, id: &str, data: &str| {
            conn2.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        put2("purchases", "p1", "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[{\"prodId\":10,\"qty\":10}]}");
        put2("custodyMoves", "c1", "{\"id\":\"c1\",\"kind\":\"correction\",\"delegateId\":7,\"prodId\":10,\"qty\":3,\"date\":\"2027-01-02\",\"createdAt\":2}");
        put2("invoices", "i1", "{\"id\":\"i1\",\"delegateId\":7,\"date\":\"2027-01-03\",\"createdAt\":3,\"items\":[{\"prodId\":10,\"qty\":3}]}");
        assert_eq!(wh(&conn2), 10.0); // correction custody sold, wh untouched
        put2("custodyMoves", "c2", "{\"id\":\"c2\",\"kind\":\"correction\",\"delegateId\":7,\"prodId\":10,\"qty\":-99,\"date\":\"2027-01-04\",\"createdAt\":4}");
        put2("invoices", "i2", "{\"id\":\"i2\",\"delegateId\":7,\"date\":\"2027-01-05\",\"createdAt\":5,\"items\":[{\"prodId\":10,\"qty\":1}]}");
        assert_eq!(wh(&conn2), 9.0); // capped dispose, sale beyond custody
        // transferIn (paired) sources the receiver.
        let conn3 = Connection::open_in_memory().unwrap();
        conn3.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        ).unwrap();
        let put3 = |store: &str, id: &str, data: &str| {
            conn3.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        put3("purchases", "p1", "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[{\"prodId\":10,\"qty\":10}]}");
        put3("custodyMoves", "m1", "{\"id\":\"m1\",\"kind\":\"load\",\"delegateId\":7,\"prodId\":10,\"qty\":5,\"date\":\"2027-01-02\",\"createdAt\":2}");
        put3("custodyMoves", "m2", "{\"id\":\"m2\",\"kind\":\"transferOut\",\"delegateId\":7,\"prodId\":10,\"qty\":5,\"pairId\":\"x1\",\"date\":\"2027-01-03\",\"createdAt\":3}");
        put3("custodyMoves", "m3", "{\"id\":\"m3\",\"kind\":\"transferIn\",\"delegateId\":8,\"fromDelegateId\":7,\"prodId\":10,\"qty\":5,\"pairId\":\"x1\",\"date\":\"2027-01-03\",\"createdAt\":4}");
        put3("invoices", "i1", "{\"id\":\"i1\",\"delegateId\":8,\"date\":\"2027-01-04\",\"createdAt\":5,\"items\":[{\"prodId\":10,\"qty\":5}]}");
        assert_eq!(wh(&conn3), 5.0); // receiver sold from custody
    }


    // Band B (rikaz212): transfer pair order + id normalisation + damaged
    // refusals. Witness: buy 10, load 5 to delegate 7, transfer 5 to 8
    // (in-id 'aaa' sorts before out-id 'zzz', same createdAt), sell 5 by
    // 8 => warehouse 5, not 0. Ids are literal-import shaped throughout:
    // prodId '0012' vs 12, delegate '007'/'008', client '001'.
    #[test]
    fn stock_transfer_pair_order_and_id_normalisation() {
        assert_eq!(norm_stock_id("0012"), "12");
        assert_eq!(norm_stock_id("007"), "7");
        assert_eq!(norm_stock_id(" 001 "), "1");
        assert_eq!(norm_stock_id("+12.00"), "12");
        assert_eq!(norm_stock_id("-0.00"), "0");
        assert_eq!(norm_stock_id("١٢"), "12");
        assert_eq!(norm_stock_id("12.5"), "12.5");
        assert_eq!(norm_stock_id("FIN-1"), "FIN-1");
        assert_eq!(norm_stock_id("99999999999999999999"), "99999999999999999999");
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        ).unwrap();
        let put = |store: &str, id: &str, data: &str| {
            conn.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        put("purchases", "p1", "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[{\"prodId\":12,\"qty\":10}]}");
        put("clients", "001", "{\"id\":\"001\",\"delegateId\":\"008\"}");
        put("custodyMoves", "m1", "{\"id\":\"m1\",\"kind\":\"load\",\"delegateId\":\"007\",\"prodId\":\"0012\",\"qty\":5,\"date\":\"2027-01-02\",\"createdAt\":2}");
        put("custodyMoves", "aaa", "{\"id\":\"aaa\",\"kind\":\"transferIn\",\"delegateId\":\"008\",\"fromDelegateId\":\"007\",\"prodId\":\"0012\",\"qty\":5,\"pairId\":\"x1\",\"date\":\"2027-01-03\",\"createdAt\":3}");
        put("custodyMoves", "zzz", "{\"id\":\"zzz\",\"kind\":\"transferOut\",\"delegateId\":7,\"toDelegateId\":8,\"prodId\":12,\"qty\":5,\"pairId\":\"x1\",\"date\":\"2027-01-03\",\"createdAt\":3}");
        // no header delegate: client 1 (literal '001') -> delegate 8 sells
        put("invoices", "i1", "{\"id\":\"i1\",\"clientId\":1,\"date\":\"2027-01-04\",\"createdAt\":4,\"items\":[{\"prodId\":\"0012\",\"qty\":5}]}");
        let out = kv_stock_events_conn(&conn, "2027-01-31").unwrap();
        assert_eq!(out.total_qty, 5.0, "receiver sold from custody, warehouse keeps 5");
        assert_eq!(out.by_product.len(), 1);
        assert_eq!(out.by_product[0]["prodId"], "12");
        assert_eq!(out.by_product[0]["qty"], 5.0);
        // legacy halves with different createdAt: in stamped earlier than
        // out still runs after its pair (effective createdAt + rank).
        let conn2 = Connection::open_in_memory().unwrap();
        conn2.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        ).unwrap();
        let put2 = |store: &str, id: &str, data: &str| {
            conn2.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        put2("purchases", "p1", "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[{\"prodId\":10,\"qty\":10}]}");
        put2("custodyMoves", "m1", "{\"id\":\"m1\",\"kind\":\"load\",\"delegateId\":7,\"prodId\":10,\"qty\":5,\"date\":\"2027-01-02\",\"createdAt\":2}");
        put2("custodyMoves", "aaa", "{\"id\":\"aaa\",\"kind\":\"transferIn\",\"delegateId\":8,\"fromDelegateId\":7,\"prodId\":10,\"qty\":5,\"pairId\":\"x1\",\"date\":\"2027-01-03\",\"createdAt\":3}");
        put2("custodyMoves", "zzz", "{\"id\":\"zzz\",\"kind\":\"transferOut\",\"delegateId\":7,\"toDelegateId\":8,\"prodId\":10,\"qty\":5,\"pairId\":\"x1\",\"date\":\"2027-01-03\",\"createdAt\":9}");
        put2("invoices", "i1", "{\"id\":\"i1\",\"delegateId\":8,\"date\":\"2027-01-04\",\"createdAt\":10,\"items\":[{\"prodId\":10,\"qty\":5}]}");
        assert_eq!(kv_stock_events_conn(&conn2, "2027-01-31").unwrap().total_qty, 5.0);
    }

    // Band B (rikaz212): damaged shapes and non-text/number ids refuse
    // (frontend falls back to acctInventory, which names the record) —
    // never a silent drop, never prodId:true becoming product 1.
    #[test]
    fn stock_damaged_and_bad_id_refusals() {
        let fresh = |rows: &[(&str, &str, &str)]| {
            let conn = Connection::open_in_memory().unwrap();
            conn.execute_batch(
                "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
            ).unwrap();
            for (store, id, data) in rows {
                conn.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                    params![store, id, data]).unwrap();
            }
            conn
        };
        // items not a list (in window)
        let c = fresh(&[("purchases", "p1",
            "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":{\"prodId\":10,\"qty\":5}}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "items object refuses");
        // same shape after as_of: bounded, no refusal
        let c = fresh(&[("purchases", "p1",
            "{\"id\":\"p1\",\"date\":\"2027-02-01\",\"createdAt\":1,\"items\":{\"prodId\":10,\"qty\":5}}")]);
        assert_eq!(kv_stock_events_conn(&c, "2027-01-31").unwrap().total_qty, 0.0);
        // null item
        let c = fresh(&[("purchases", "p1",
            "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[null,{\"prodId\":10,\"qty\":2}]}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "null item refuses");
        // >2dp qty in openings and custodyMoves
        let c = fresh(&[("openings", "o1",
            "{\"id\":\"o1\",\"openingType\":\"inventory\",\"prodId\":10,\"qty\":1.234,\"date\":\"2027-01-01\",\"createdAt\":1}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "opening >2dp refuses");
        let c = fresh(&[("custodyMoves", "m1",
            "{\"id\":\"m1\",\"kind\":\"load\",\"delegateId\":7,\"prodId\":10,\"qty\":0.555,\"date\":\"2027-01-01\",\"createdAt\":1}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "custody >2dp refuses");
        // prodId:true must not become product 1
        let c = fresh(&[("purchases", "p1",
            "{\"id\":\"p1\",\"date\":\"2027-01-01\",\"createdAt\":1,\"items\":[{\"prodId\":true,\"qty\":5}]}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "prodId:true refuses");
        // bool delegate / toDelegate / client ids refuse
        let c = fresh(&[("custodyMoves", "m1",
            "{\"id\":\"m1\",\"kind\":\"transfer\",\"delegateId\":7,\"toDelegateId\":true,\"prodId\":10,\"qty\":1,\"date\":\"2027-01-01\",\"createdAt\":1}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "toDelegateId:true refuses");
        let c = fresh(&[("clients", "1", "{\"id\":true,\"delegateId\":7}")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "client id:true refuses");
        // non-object record refuses
        let c = fresh(&[("invoices", "i1", "null")]);
        assert!(kv_stock_events_conn(&c, "2027-01-31").is_err(), "null record refuses");
    }

    // Item28 (rikaz207): ancient odd dates no longer refuse the dashboard;
    // an odd date that isoDate() places inside the window still refuses,
    // naming its store.
    #[test]
    fn dashboard_odd_date_refusal_bounded_to_window() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE kv_store(store TEXT,id TEXT,data TEXT,PRIMARY KEY(store,id));",
        ).unwrap();
        ensure_perf_indexes(&conn).unwrap();
        let put = |store: &str, id: &str, data: &str| {
            conn.execute("INSERT INTO kv_store VALUES(?1,?2,?3)",
                params![store, id, data]).unwrap();
        };
        let req = DashboardReq {
            today: "2026-12-27".to_string(),
            days: vec!["2026-12-27".to_string()],
            month_start: "2026-12-01".to_string(),
            frozen_client_ids: vec![],
        };
        // ancient DD-MM-YYYY, ancient Arabic digits, ancient garbage,
        // future odd date: none can change the visible window.
        put("invoices", "a1", "{\"id\":\"a1\",\"clientId\":1,\"date\":\"01-01-2020\",\"net\":10,\"paid\":0,\"items\":[]}");
        put("invoices", "a2", "{\"id\":\"a2\",\"clientId\":1,\"date\":\"٢٠٢٠-٠١-٠١\",\"net\":10,\"paid\":0,\"items\":[]}");
        put("returns", "a3", "{\"id\":\"a3\",\"clientId\":1,\"date\":\"garbage\",\"total\":5,\"items\":[]}");
        put("collections", "a4", "{\"id\":\"a4\",\"clientId\":1,\"date\":\"01-01-2028\",\"amount\":5}");
        let out = kv_dashboard_conn(&conn, &req).unwrap();
        assert_eq!((out.sales, out.count), (0.0, 0));
        // in-window DD-MM-YYYY refuses, naming the store.
        put("invoices", "b1", "{\"id\":\"b1\",\"clientId\":1,\"date\":\"27-12-2026\",\"net\":10,\"paid\":0,\"items\":[]}");
        let err = kv_dashboard_conn(&conn, &req).unwrap_err();
        assert!(err.contains("invoices"), "{}", err);
        conn.execute("DELETE FROM kv_store WHERE id='b1'", []).unwrap();
        // in-window Arabic-digit date refuses, naming the store.
        put("collections", "b2", "{\"id\":\"b2\",\"clientId\":1,\"date\":\"٢٠٢٦-١٢-٢٧\",\"amount\":5}");
        let err = kv_dashboard_conn(&conn, &req).unwrap_err();
        assert!(err.contains("collections"), "{}", err);
        conn.execute("DELETE FROM kv_store WHERE id='b2'", []).unwrap();
        // garbage date text-sorting inside the window refuses (the month
        // aggregates would count it by doc_date range, isoDate() would not).
        put("returns", "b3", "{\"id\":\"b3\",\"clientId\":1,\"date\":\"2026-12-1x\",\"total\":5,\"items\":[]}");
        let err = kv_dashboard_conn(&conn, &req).unwrap_err();
        assert!(err.contains("returns"), "{}", err);
    }

    #[test]
    fn wipe_app_files_removes_only_named_leftovers() {
        let dir = std::env::temp_dir().join(format!("rikaz-wipe57-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("updates")).unwrap();
        for n in ["rikaz_db_before_v1_123.db", "rikaz_db_before_v2_9.db-wal",
                  "rosetta.db.before-repair-42", "crash.log", "startup-error.log",
                  "integrity-warning.log", "rosetta.db", "rikaz_db_before_vX.db"] {
            std::fs::write(dir.join(n), "x").unwrap();
        }
        std::fs::write(dir.join("updates").join("update-install.log"), "x").unwrap();
        let r = wipe_app_files_in(&dir);
        assert_eq!(r.deleted.len(), 7, "{:?}", r.deleted);
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert!(dir.join("rosetta.db").exists());
        assert!(dir.join("rikaz_db_before_vX.db").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
    // ── R-072/R-086 licence gate ────────────────────────────────────────────
    fn lic_test_rec(extra: serde_json::Value) -> serde_json::Value {
        let mut rec = serde_json::json!({
            "installId": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "legacyInstallIds": [],
            "trialStart": 1_700_000_000_000i64,
            "lastSeen": 1_700_000_000_000i64,
            "code": "",
        });
        if let (Some(dst), Some(src)) = (rec.as_object_mut(), extra.as_object()) {
            for (k, v) in src {
                dst.insert(k.clone(), v.clone());
            }
        }
        rec
    }
    fn lic_test_conn(rec: Option<&serde_json::Value>) -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE kv_store (store TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (store, id));",
        )
        .unwrap();
        if let Some(r) = rec {
            conn.execute(
                "INSERT INTO kv_store (store, id, data) VALUES ('license', 'main', ?1)",
                params![r.to_string()],
            )
            .unwrap();
        }
        conn
    }
    const LIC_T0: i64 = 1_700_000_000_000;

    #[test]
    fn lic_gate_bootstrap_trial_and_expiry() {
        // No record = bootstrap (seedDefault writes before licInit).
        let g = lic_gate_evaluate(None, None, None, LIC_T0, &LIC_PUBLIC_KEY);
        assert!(!g.locked && g.bootstrap);
        let rec = lic_test_rec(serde_json::json!({}));
        for (days, locked) in [(0, false), (29, false), (30, true), (31, true)] {
            let g = lic_gate_evaluate(Some(&rec), None, None, LIC_T0 + days * LIC_DAY_MS, &LIC_PUBLIC_KEY);
            assert_eq!(g.locked, locked, "trial day {}", days);
        }
        // Future trialStart cannot grant more than 30 days from now.
        let future = lic_test_rec(serde_json::json!({"trialStart": LIC_T0 + 365 * LIC_DAY_MS, "lastSeen": LIC_T0}));
        let g = lic_gate_evaluate(Some(&future), None, None, LIC_T0, &LIC_PUBLIC_KEY);
        assert!(!g.locked);
        assert_eq!(g.until_ms, Some(LIC_T0 + 30 * LIC_DAY_MS));
        // Clock rollback pinned to lastSeen: rewinding does not extend trial.
        let seen = lic_test_rec(serde_json::json!({"lastSeen": LIC_T0 + 31 * LIC_DAY_MS}));
        let g = lic_gate_evaluate(Some(&seen), None, None, LIC_T0, &LIC_PUBLIC_KEY);
        assert!(g.locked, "rollback must stay locked");
        // Far-future lastSeen is a wrong clock, not believed.
        let wrong = lic_test_rec(serde_json::json!({"lastSeen": LIC_T0 + 365 * LIC_DAY_MS}));
        let g = lic_gate_evaluate(Some(&wrong), None, None, LIC_T0, &LIC_PUBLIC_KEY);
        assert!(!g.locked, "far-future lastSeen ignored");
    }

    #[test]
    fn lic_gate_mismatch_and_degraded_cache() {
        let bound = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
        let rec = lic_test_rec(serde_json::json!({
            "hw": {"fingerprint": bound, "source": "S1", "sources": {}, "at": LIC_T0},
            "verifiedAt": LIC_T0,
            "verifiedExpiresAt": null,
            "verifiedType": "permanent",
            "code": "AGRI2.invalid.invalid",
        }));
        // Hardware readable but different: locked even in trial.
        let other = vec!["CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC".to_string()];
        let g = lic_gate_evaluate(Some(&rec), Some(&other), None, LIC_T0 + LIC_DAY_MS, &LIC_PUBLIC_KEY);
        assert!(g.locked && g.reason == "mismatch");
        // Hardware unreadable + verified cache: degraded-allow.
        let g = lic_gate_evaluate(Some(&rec), None, None, LIC_T0 + LIC_DAY_MS, &LIC_PUBLIC_KEY);
        assert!(!g.locked && g.reason == "degraded");
        // No cache, hardware unreadable, trial over: locked.
        let bare = lic_test_rec(serde_json::json!({"code": "AGRI2.invalid.invalid"}));
        let g = lic_gate_evaluate(Some(&bare), None, None, LIC_T0 + 31 * LIC_DAY_MS, &LIC_PUBLIC_KEY);
        assert!(g.locked);
    }

    #[test]
    fn lic_extra30_one_time_tamper_and_rollback() {
        // Code itself is owner-held; test uses its hash contract via a wrong
        // code refusal and forged-field stripping, plus gate/rollback shape.
        let expired = lic_test_rec(serde_json::json!({"lastSeen": LIC_T0 + 31 * LIC_DAY_MS}));
        let forged = lic_test_rec(serde_json::json!({
            "lastSeen": LIC_T0 + 31 * LIC_DAY_MS,
            "extra30UsedAt": LIC_T0 + 31 * LIC_DAY_MS,
            "extra30Until": LIC_T0 + 999 * LIC_DAY_MS
        }));
        let stored = lic_transition(Some(&expired), &forged, None, None, LIC_T0 + 31 * LIC_DAY_MS, &LIC_PUBLIC_KEY, false, true).unwrap();
        assert_eq!(lic_num(&stored, "extra30UsedAt"), 0, "forged usedAt stripped");
        assert_eq!(lic_num(&stored, "extra30Until"), 0);
        let wrong = lic_test_rec(serde_json::json!({"lastSeen": LIC_T0 + 31 * LIC_DAY_MS, "extra30Code": "WRONG"}));
        assert!(lic_transition(Some(&expired), &wrong, None, None, LIC_T0 + 31 * LIC_DAY_MS, &LIC_PUBLIC_KEY, false, true).is_err());
        // 1.3.26: an edited backup file cannot mint an active period.
        let forged_restore = lic_test_rec(serde_json::json!({
            "lastSeen": LIC_T0 + 31 * LIC_DAY_MS,
            "extra30UsedAt": LIC_T0 + 31 * LIC_DAY_MS,
            "extra30Until": LIC_T0 + 61 * LIC_DAY_MS
        }));
        let stored = lic_transition(Some(&expired), &forged_restore, None, None, LIC_T0 + 31 * LIC_DAY_MS, &LIC_PUBLIC_KEY, true, false).unwrap();
        assert_eq!(lic_num(&stored, "extra30UsedAt"), 0, "active file marker never grants");
        // An already-expired file marker travels as a consumption tombstone.
        let tomb_restore = lic_test_rec(serde_json::json!({
            "lastSeen": LIC_T0 + 31 * LIC_DAY_MS,
            "extra30UsedAt": LIC_T0,
            "extra30Until": LIC_T0 + 30 * LIC_DAY_MS
        }));
        let stored = lic_transition(Some(&expired), &tomb_restore, None, None, LIC_T0 + 31 * LIC_DAY_MS, &LIC_PUBLIC_KEY, true, false).unwrap();
        assert_eq!(lic_num(&stored, "extra30UsedAt"), LIC_T0, "expired tombstone travels");
        // Used marker: gate opens exactly 30d, rollback cannot revive, reuse refused.
        let used_at = LIC_T0 + 31 * LIC_DAY_MS;
        let used = lic_test_rec(serde_json::json!({"extra30UsedAt": used_at, "extra30Until": used_at + 30 * LIC_DAY_MS, "lastSeen": used_at}));
        let g = lic_gate_evaluate(Some(&used), None, None, used_at + 29 * LIC_DAY_MS, &LIC_PUBLIC_KEY);
        assert!(!g.locked && g.reason == "extra30");
        let g = lic_gate_evaluate(Some(&used), None, None, used_at + 30 * LIC_DAY_MS, &LIC_PUBLIC_KEY);
        assert!(g.locked, "extra ends at exactly 30 days");
        let rolled = lic_test_rec(serde_json::json!({"extra30UsedAt": used_at, "lastSeen": used_at + 31 * LIC_DAY_MS, "maxSeen": used_at + 31 * LIC_DAY_MS}));
        let g = lic_gate_evaluate(Some(&rolled), None, None, LIC_T0, &LIC_PUBLIC_KEY);
        assert!(g.locked, "clock rollback cannot revive extra30");
        let again = lic_test_rec(serde_json::json!({"extra30Code": "WRONG"}));
        assert!(lic_transition(Some(&used), &again, None, None, used_at + 40 * LIC_DAY_MS, &LIC_PUBLIC_KEY, false, true).is_err(), "reuse refused");
        // Anchor merge: earliest used wins, until derived exactly +30d.
        let a = LicAnchor { extra30_used_at: Some(used_at), ..Default::default() };
        let b = LicAnchor { extra30_used_at: Some(used_at + 10 * LIC_DAY_MS), ..Default::default() };
        let m = lic_anchor_merge(a, b);
        assert_eq!(m.extra30_used_at, Some(used_at));
        assert_eq!(m.extra30_until, Some(used_at + 30 * LIC_DAY_MS));
    }

    #[test]
    fn lic_payload_entitlement_matrix() {
        let payload = |typ: &str, expiry: &str, issued: &str| LicPayload {
            product_id: "PROD-009".to_string(),
            machine_id: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".to_string(),
            typ: typ.to_string(),
            expiry: expiry.to_string(),
            first_activation: String::new(),
            reissue_count: 0,
            issued_at: issued.to_string(),
        };
        assert_eq!(lic_payload_entitlement(&payload("PERM", "", "")).unwrap(), None);
        assert_eq!(lic_payload_entitlement(&payload("PERM", "PERM", "")).unwrap(), None, "generator PERM placeholder");
        assert_eq!(lic_payload_entitlement(&payload("PERM", "00000000", "")).unwrap(), None);
        assert!(lic_payload_entitlement(&payload("YEAR", "PERM", "")).is_err());
        assert!(lic_payload_entitlement(&payload("DAYS30", "PERM", "")).is_err());
        assert!(lic_payload_entitlement(&payload("PERM", "20261301", "")).is_err());
        assert!(lic_payload_entitlement(&payload("YEAR", "20270230", "")).is_err(), "Feb 30 refused");
        assert!(lic_payload_entitlement(&payload("YEAR", "20280229", "")).is_ok(), "leap Feb 29 ok");
        assert!(lic_payload_entitlement(&payload("YEAR", "20270229", "")).is_err(), "non-leap Feb 29 refused");
        // NEW-L15 DAYS agreement window n-2..n+2, named error outside.
        assert!(lic_payload_entitlement(&payload("DAYS90", "20260330", "20260101")).is_ok());
        assert!(lic_payload_entitlement(&payload("DAYS90", "20260403", "20260101")).is_ok());
        let err = lic_payload_entitlement(&payload("DAYS90", "20260404", "20260101")).unwrap_err();
        assert!(err.contains("DAYS90") && err.contains("20260101"), "{}", err);
        assert!(lic_payload_entitlement(&payload("DAYS90", "20271231", "")).is_ok(), "empty issuedAt skips agreement");
        assert!(lic_payload_entitlement(&payload("DAYS1", "20260102", "20260101")).is_ok());
        assert!(lic_payload_entitlement(&payload("DAYS3660", "", "")).is_err(), "expiry required");
        assert!(lic_payload_entitlement(&payload("DAYS3661", "20360101", "20260101")).is_err());
        assert!(lic_payload_entitlement(&payload("DAYS090", "20260401", "20260101")).is_err(), "leading zero refused");
        // R-086 shape: garbage firstActivation/issuedAt named.
        let mut p = payload("YEAR", "20270101", "2026-01-01");
        assert!(lic_payload_entitlement(&p).unwrap_err().contains("issuedAt"));
        p.issued_at = String::new();
        p.first_activation = "20261301".to_string();
        assert!(lic_payload_entitlement(&p).unwrap_err().contains("firstActivation"));
        p.first_activation = String::new();
        p.product_id = "PROD-001".to_string();
        assert!(lic_payload_entitlement(&p).is_err(), "other product refused");
    }

    #[test]
    fn lic_ed25519_rfc8032_vector_and_b64url() {
        use ed25519_dalek::{Signature, Verifier, VerifyingKey};
        // RFC 8032 test vector 1 (empty message).
        let pub_bytes: [u8; 32] = [
            0xd7, 0x5a, 0x98, 0x01, 0x82, 0xb1, 0x0a, 0xb7, 0xd5, 0x4b, 0xfe, 0xd3,
            0xc9, 0x64, 0x07, 0x3a, 0x0e, 0xe1, 0x72, 0xf3, 0xda, 0xa6, 0x23, 0x25,
            0xaf, 0x02, 0x1a, 0x68, 0xf7, 0x07, 0x51, 0x1a,
        ];
        let sig_bytes: [u8; 64] = [
            0xe5, 0x56, 0x43, 0x00, 0xc3, 0x60, 0xac, 0x72, 0x90, 0x86, 0xe2, 0xcc,
            0x80, 0x6e, 0x82, 0x8a, 0x84, 0x87, 0x7f, 0x1e, 0xb8, 0xe5, 0xd9, 0x74,
            0xd8, 0x73, 0xe0, 0x65, 0x22, 0x49, 0x01, 0x55, 0x5f, 0xb8, 0x82, 0x15,
            0x90, 0xa3, 0x3b, 0xac, 0xc6, 0x1e, 0x39, 0x70, 0x1c, 0xf9, 0xb4, 0x6b,
            0xd2, 0x5b, 0xf5, 0xf0, 0x59, 0x5b, 0xbe, 0x24, 0x65, 0x51, 0x41, 0x43,
            0x8e, 0x7a, 0x10, 0x0b,
        ];
        let key = VerifyingKey::from_bytes(&pub_bytes).unwrap();
        assert!(key.verify(b"", &Signature::from_bytes(&sig_bytes)).is_ok());
        assert!(key.verify(b"x", &Signature::from_bytes(&sig_bytes)).is_err());
        // base64url alphabet + missing padding.
        assert_eq!(b64url_decode("-_8").unwrap(), vec![0xfb, 0xff]);
        assert_eq!(b64url_decode("aGVsbG8").unwrap(), b"hello".to_vec());
    }

    #[test]
    fn band_e_b64url_strict_and_update_version() {
        // RK24: padding, std alphabet, foreign chars, len%4==1, non-canonical
        for bad in ["aGVsbG8=", "ab+c", "ab/c", "abc!", "a", "-_9", "aGVs bG8"] {
            assert!(b64url_decode(bad).is_err(), "{}", bad);
        }
        assert_eq!(b64url_decode("-_8").unwrap(), vec![0xfb, 0xff]);
        // RK27: only strictly newer signed versions pass
        assert!(update_signed_version_newer("rikaz-update-v1\n1.3.49\nx", "1.3.48"));
        assert!(!update_signed_version_newer("rikaz-update-v1\n1.3.48\nx", "1.3.48"));
        assert!(!update_signed_version_newer("rikaz-update-v1\n1.3.47\nx", "1.3.48"));
        assert!(!update_signed_version_newer("bogus\n9.9.9\nx", "1.3.48"));
        assert!(!update_signed_version_newer("rikaz-update-v1\n1.3\nx", "1.3.48"));
    }

    #[test]
    fn lic_transition_immutables_and_forged_cache() {
        let old = lic_test_rec(serde_json::json!({}));
        // trialStart forward is clamped to the stored start.
        let mut new = old.clone();
        new["trialStart"] = serde_json::json!(LIC_T0 + 10 * LIC_DAY_MS);
        let stored = lic_transition(Some(&old), &new, None, None, LIC_T0, &LIC_PUBLIC_KEY, false, false).unwrap();
        assert_eq!(lic_num(&stored, "trialStart"), LIC_T0);
        // installId swap refused on a single write.
        let mut swap = old.clone();
        swap["installId"] = serde_json::json!("CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC");
        assert!(lic_transition(Some(&old), &swap, None, None, LIC_T0, &LIC_PUBLIC_KEY, false, false).is_err());
        // Forged verified cache with no code is wiped.
        let mut forged = old.clone();
        forged["verifiedAt"] = serde_json::json!(LIC_T0);
        forged["verifiedExpiresAt"] = serde_json::Value::Null;
        forged["verifiedType"] = serde_json::json!("permanent");
        let stored = lic_transition(Some(&old), &forged, None, None, LIC_T0, &LIC_PUBLIC_KEY, false, false).unwrap();
        assert_eq!(lic_num(&stored, "verifiedAt"), 0);
        // A changed invalid code is refused with the verifier's message.
        let mut bad_code = old.clone();
        bad_code["code"] = serde_json::json!("AGRI2.invalid.invalid");
        let err = lic_transition(Some(&old), &bad_code, None, None, LIC_T0, &LIC_PUBLIC_KEY, false, true).unwrap_err();
        assert!(err.contains("كود التفعيل لم يُقبل"), "{}", err);
        // Legacy candidate set frozen while locked.
        let mut legacy = old.clone();
        legacy["legacyInstallIds"] = serde_json::json!(["DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD"]);
        assert!(lic_transition(Some(&old), &legacy, None, None, LIC_T0, &LIC_PUBLIC_KEY, false, true).is_err());
        assert!(lic_transition(Some(&old), &legacy, None, None, LIC_T0, &LIC_PUBLIC_KEY, false, false).is_ok());
    }

    #[test]
    fn lic_settings_diff_allowlist() {
        let old = serde_json::json!({"company": "x", "loginFails": 0, "updateLastCheck": 1});
        let ok = serde_json::json!({"company": "x", "loginFails": 3, "updateLastCheck": 2, "annLastCheck": 5});
        assert!(lic_settings_diff_allowed(Some(&old), &ok));
        let bad = serde_json::json!({"company": "y", "loginFails": 0, "updateLastCheck": 1});
        assert!(!lic_settings_diff_allowed(Some(&old), &bad), "company change while locked refused");
        let removed = serde_json::json!({"loginFails": 0, "updateLastCheck": 1});
        assert!(!lic_settings_diff_allowed(Some(&old), &removed), "removing company refused");
        assert!(!lic_settings_diff_allowed(None, &old), "first settings row while locked refused");
    }

    #[test]
    fn lic_prepare_writes_locked_allowlist_and_atomicity() {
        let expired = lic_test_rec(serde_json::json!({
            "trialStart": lic_now_ms() - 31 * LIC_DAY_MS,
            "lastSeen": lic_now_ms() - LIC_DAY_MS,
        }));
        let conn = lic_test_conn(Some(&expired));
        conn.execute(
            "INSERT INTO kv_store (store, id, data) VALUES ('settings', 'main', ?1)",
            params![serde_json::json!({"company": "x", "loginFails": 0}).to_string()],
        )
        .unwrap();
        let cache = LicGateCache::default();
        let put = |store: &str, id: &str, data: &str| AtomicOp {
            op: "put".to_string(), store: store.to_string(), id: id.to_string(),
            data: Some(data.to_string()),
        };
        // Invoice write while locked: refused, named lock message.
        let err = lic_prepare_writes(&conn, &cache, vec![put("invoices", "i1", "{}")], true).unwrap_err();
        assert!(err.contains("انتهت"), "{}", err);
        // Draft allowed; settings bookkeeping allowed; company change refused.
        assert!(lic_prepare_writes(&conn, &cache, vec![put("drafts", "current", "{}")], true).is_ok());
        assert!(lic_prepare_writes(&conn, &cache,
            vec![put("settings", "main", "{\"company\":\"x\",\"loginFails\":2}")], true).is_ok());
        assert!(lic_prepare_writes(&conn, &cache,
            vec![put("settings", "main", "{\"company\":\"y\",\"loginFails\":0}")], true).is_err());
        // One bad op rejects the whole batch (nothing prepared to execute).
        assert!(lic_prepare_writes(&conn, &cache,
            vec![put("drafts", "current", "{}"), put("invoices", "i1", "{}")], false).is_err());
        // Direct revocations write always refused; licence delete refused singly.
        assert!(lic_prepare_writes(&conn, &cache, vec![put("revocations", "main", "{}")], true).is_err());
        let del = AtomicOp { op: "delete".to_string(), store: "license".to_string(), id: "main".to_string(), data: None };
        assert!(lic_prepare_writes(&conn, &cache, vec![del], true).is_err());
        // Batch licence delete becomes a tombstone keeping trial history.
        let del = AtomicOp { op: "delete".to_string(), store: "license".to_string(), id: "main".to_string(), data: None };
        let prepared = lic_prepare_writes(&conn, &cache, vec![del], false).unwrap();
        assert_eq!(prepared[0].op, "put");
        let tomb: serde_json::Value = serde_json::from_str(prepared[0].data.as_ref().unwrap()).unwrap();
        assert_eq!(lic_str(&tomb, "installId"), "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        assert!(lic_num(&tomb, "trialStart") > 0);
        assert_eq!(lic_str(&tomb, "code"), "");
    }

    #[test]
    fn revocation_canonical_shape_and_match() {
        let entries = vec![
            serde_json::json!({"machineId": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "maxReissueCount": 2}),
            serde_json::json!({"codeSha256": "a".repeat(64)}),
        ];
        let canonical = revocation_canonical("2026-12-22T00:00:00.000Z", &entries);
        assert_eq!(
            canonical,
            format!("rikaz-revoke-v1\n2026-12-22T00:00:00.000Z\ncodeSha256:{}\nmachine:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:2", "a".repeat(64))
        );
        let ok = serde_json::json!({"version": 1, "issuedAt": "2026-12-22T00:00:00.000Z", "entries": entries});
        assert!(revocation_validate(&ok).is_ok());
        let dup = serde_json::json!({"version": 1, "issuedAt": "2026-12-22T00:00:00.000Z",
            "entries": [{"codeSha256": "a".repeat(64)}, {"codeSha256": "a".repeat(64)}]});
        assert!(revocation_validate(&dup).is_err());
        let both = serde_json::json!({"version": 1, "issuedAt": "2026-12-22T00:00:00.000Z",
            "entries": [{"codeSha256": "a".repeat(64), "machineId": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "maxReissueCount": 0}]});
        assert!(revocation_validate(&both).is_err());
        // Code-hash match locks; a different code does not.
        let code = "AGRI2.payload.signature";
        let mut h = Sha256::new();
        h.update(code.as_bytes());
        let hash: String = h.finalize().iter().map(|b| format!("{:02x}", b)).collect();
        let rec = lic_test_rec(serde_json::json!({"code": code}));
        let rev = serde_json::json!({"entries": [{"codeSha256": hash}]});
        assert!(lic_revoked(&rec, Some(&rev)));
        let rev_other = serde_json::json!({"entries": [{"codeSha256": "b".repeat(64)}]});
        assert!(!lic_revoked(&rec, Some(&rev_other)));
        let g = lic_gate_evaluate(Some(&rec), None, Some(&rev), LIC_T0, &LIC_PUBLIC_KEY);
        assert!(g.locked && g.reason == "revoked");
    }

    #[test]
    fn wa_url_allowlist() {
        assert!(wa_url_allowed("https://wa.me/201012345678?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7").is_ok());
        assert!(wa_url_allowed("https://wa.me/?text=hello%0Aworld").is_ok());
        for bad in [
            "http://wa.me/201012345678?text=x",
            "https://wa.me.evil.com/201012345678?text=x",
            "https://user@wa.me/201012345678?text=x",
            "https://wa.me:443/201012345678?text=x",
            "https://wa.me/201012345678?text=x#frag",
            "https://wa.me/201012345678?text=x&phone=1",
            "https://wa.me/abc?text=x",
            "https://wa.me/123?text=x",
            "https://wa.me/201012345678",
            "https://wa.me/201012345678?text=",
            "https://wa.me/201012345678?text=مرحبا",
            "https://wa.me/201012345678?text=%zz",
            "whatsapp://send?phone=201012345678",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ] {
            assert!(wa_url_allowed(bad).is_err(), "must refuse {}", bad);
        }
        let long = format!("https://wa.me/201012345678?text={}", "a".repeat(9000));
        assert!(wa_url_allowed(&long).is_err());
    }

    #[test]
    fn binary_save_kind_pdf_and_xlsx() {
        // note 10: a real PDF (magic + EOF) saves as pdf, Excel still xlsx,
        // and extension/magic mismatches are refused before any dialog.
        assert_eq!(binary_save_kind("كشف حساب.pdf", b"%PDF-1.4\n%%EOF\n").unwrap(), "pdf");
        assert_eq!(binary_save_kind("تقرير.xlsx", b"PK\x03\x04rest").unwrap(), "xlsx");
        assert!(binary_save_kind("كشف حساب.pdf", b"PK\x03\x04rest").is_err());
        assert!(binary_save_kind("تقرير.xlsx", b"%PDF-1.4\n%%EOF\n").is_err());
        assert!(binary_save_kind("كشف حساب.pdf", b"%PDF-1.4 no eof").is_err());
        assert!(binary_save_kind("ملف.txt", b"%PDF-1.4\n%%EOF\n").is_err());
        let png: &[u8] = b"\x89PNG\r\n\x1a\n....IEND....";
        assert_eq!(binary_save_kind("فاتورة.png", png).unwrap(), "png");
        assert!(binary_save_kind("فاتورة.png", b"%PDF-1.4\n%%EOF\n").is_err());
        assert!(binary_save_kind("فاتورة.pdf", png).is_err());
        assert!(reveal_path_allowed("C:\\Reports\\كشف حساب.txt").is_err());
        assert!(reveal_path_allowed("C:\\Reports\\غير موجود.pdf").is_err());
    }

    #[test]
    fn email_validate_and_names() {
        assert!(email_validate("owner@example.com").is_ok());
        assert!(email_validate("a.b+tag@sub.domain.co").is_ok());
        for bad in ["", "no-at", "a@b", "a b@c.com", "a@c.com\r\nBcc: x@y.com",
                    "a@-bad.com", ".a@c.com", "a..b@c.com", "a@c.c", "a@@c.com"] {
            assert!(email_validate(bad).is_err(), "{}", bad);
        }
        assert!(is_email_backup_name("rikaz_email_backup_2027-01-01_123456.json"));
        assert!(is_email_backup_name("rikaz_email_backup_2027-01-01_123456_plain.json"));
        assert!(!is_email_backup_name("rikaz_email_backup_2027-13-01_123456.json"));
        assert!(!is_email_backup_name("../rikaz_email_backup_2027-01-01_123456.json"));
        assert_eq!(b64_encode(b"hello"), "aGVsbG8=");
        assert_eq!(b64_encode(b""), "");
    }

    #[test]
    fn email_dns_mx_parse_synthetic() {
        // Hand-built response: question gmail.com MX, two answers with
        // compression pointers, preferences 10 and 5 -> sorted 5 first.
        let mut buf: Vec<u8> = vec![0x12, 0x34, 0x81, 0x80, 0, 1, 0, 2, 0, 0, 0, 0];
        for l in ["gmail", "com"] { buf.push(l.len() as u8); buf.extend_from_slice(l.as_bytes()); }
        buf.push(0); buf.extend_from_slice(&[0, 15, 0, 1]);
        let answer = |buf: &mut Vec<u8>, pref: u16, host: &[&str]| {
            buf.extend_from_slice(&[0xC0, 0x0C, 0, 15, 0, 1, 0, 0, 0, 60]);
            let mut rd: Vec<u8> = pref.to_be_bytes().to_vec();
            for l in host { rd.push(l.len() as u8); rd.extend_from_slice(l.as_bytes()); }
            rd.extend_from_slice(&[0xC0, 0x0C]); // .gmail.com via pointer
            buf.extend_from_slice(&(rd.len() as u16).to_be_bytes());
            buf.extend_from_slice(&rd);
        };
        answer(&mut buf, 10, &["alt2", "gmail-smtp-in", "l"]);
        answer(&mut buf, 5, &["gmail-smtp-in", "l"]);
        let got = dns_parse_mx(&buf, 0x1234, "gmail.com").unwrap();
        assert_eq!(got, vec![(5, "gmail-smtp-in.l.gmail.com".to_string()),
                              (10, "alt2.gmail-smtp-in.l.gmail.com".to_string())]);
        assert!(dns_parse_mx(&buf, 0x9999, "gmail.com").is_err(), "wrong id refused");
        assert!(dns_parse_mx(&buf[..20], 0x1234, "gmail.com").is_err(), "truncated refused");
    }

    #[test]
    fn email_smtp_end_to_end_local_sink() {
        // Real SMTP dialogue against a local sink: greeting/EHLO/MAIL/RCPT/
        // DATA, attachment bytes arrive base64 and decode to the exact file.
        use std::io::{BufRead, BufReader, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let file_bytes: Vec<u8> = (0..5000u32).map(|i| (i % 251) as u8).collect();
        let sha = "a".repeat(64);
        let msg = email_build_message("owner@example.com",
            "rikaz_email_backup_2027-01-01_123456.json", &file_bytes, &sha);
        let server = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            sock.set_read_timeout(Some(std::time::Duration::from_secs(30))).ok();
            let mut rd = BufReader::new(sock.try_clone().unwrap());
            let mut send = |s: &str| { sock.write_all(s.as_bytes()).unwrap(); };
            send("220 sink\r\n");
            let mut transcript = String::new();
            let mut data = String::new();
            let mut in_data = false;
            loop {
                let mut line = String::new();
                if rd.read_line(&mut line).unwrap() == 0 { break; }
                if in_data {
                    if line == ".\r\n" { in_data = false; send("250 queued\r\n"); }
                    else { data.push_str(&line); }
                    continue;
                }
                transcript.push_str(&line);
                if line.starts_with("EHLO") || line.starts_with("HELO") { send("250 sink\r\n"); }
                else if line.starts_with("MAIL FROM") { send("250 ok\r\n"); }
                else if line.starts_with("RCPT TO") { send("250 ok\r\n"); }
                else if line.starts_with("DATA") { in_data = true; send("354 go\r\n"); }
                else if line.starts_with("QUIT") { send("221 bye\r\n"); break; }
                else { send("502 ?\r\n"); }
            }
            (transcript, data)
        });
        smtp_send("127.0.0.1", port, "owner@example.com", &msg).unwrap();
        let (transcript, data) = server.join().unwrap();
        assert!(transcript.contains("MAIL FROM:<owner@example.com>"), "{}", transcript);
        assert!(transcript.contains("RCPT TO:<owner@example.com>"), "{}", transcript);
        assert!(data.contains("Content-Disposition: attachment; filename=\"rikaz_email_backup_2027-01-01_123456.json\""));
        // attachment base64 block decodes back to the exact bytes
        let b64part = data.split("Content-Disposition: attachment").nth(1).unwrap()
            .split("\r\n\r\n").nth(1).unwrap()
            .split("\r\n--").next().unwrap().replace("\r\n", "");
        assert_eq!(b64part, b64_encode(&file_bytes));
        // refusal path: a sink that rejects RCPT must surface as an error
        let listener2 = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port2 = listener2.local_addr().unwrap().port();
        let server2 = std::thread::spawn(move || {
            let (mut sock, _) = listener2.accept().unwrap();
            let mut rd = BufReader::new(sock.try_clone().unwrap());
            sock.write_all(b"220 sink\r\n").unwrap();
            loop {
                let mut line = String::new();
                if rd.read_line(&mut line).unwrap() == 0 { break; }
                if line.starts_with("RCPT") { sock.write_all(b"550 no such user\r\n").unwrap(); }
                else if line.starts_with("QUIT") { break; }
                else { sock.write_all(b"250 ok\r\n").unwrap(); }
            }
        });
        let err = smtp_send("127.0.0.1", port2, "owner@example.com", &msg).unwrap_err();
        assert!(err.contains("550"), "{}", err);
        server2.join().unwrap();
        let _ = Read::read(&mut std::io::empty(), &mut []);
    }

}

// EXT-180 + note 10: binary save (native .xlsx, report .pdf) — base64 in,
// atomic write + read-back hash; extension and magic must agree.
#[tauri::command]
fn save_file_dialog_base64(filename: String, content_base64: String) -> Result<Option<FileWriteResult>, String> {
    check_dialog_filename(&filename)?;
    let bytes = b64_decode(&content_base64)?;
    check_file_bytes(bytes.len(), MAX_DIALOG_BYTES, "الملف المكتوب")?;
    let ext = binary_save_kind(&filename, &bytes)?;
    let path = rfd::FileDialog::new()
        .set_file_name(&filename)
        .add_filter(ext, &[ext])
        .save_file();
    let p = match path { Some(p) => p, None => return Ok(None) };
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = p.with_extension(format!("{}.rikaz-{}.tmp", ext, stamp));
    reject_symlink(&tmp, "الملف المؤقت")?;
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
            .map_err(|e| format!("تعذّر إنشاء الملف المؤقت: {}", e))?;
        f.write_all(&bytes).map_err(|e| format!("تعذّر كتابة الملف: {}", e))?;
        f.sync_all().map_err(|e| format!("تعذّر تثبيت الملف على القرص: {}", e))?;
    }
    if std::fs::metadata(&tmp).map_err(|e| e.to_string())?.len() != bytes.len() as u64 {
        let _ = std::fs::remove_file(&tmp);
        return Err("لم يُكتب الملف كاملاً".to_string());
    }
    std::fs::rename(&tmp, &p).map_err(|e| format!("تعذّر حفظ الملف: {}", e))?;
    if let Some(parent) = p.parent() { sync_dir(parent); }
    let sha = sha256_file(&p)?;
    let read_back = std::fs::metadata(&p).map_err(|e| e.to_string())?.len();
    if read_back != bytes.len() as u64 {
        return Err("قراءة عكسية غير مطابقة بعد الحفظ".to_string());
    }
    Ok(Some(FileWriteResult { path: p.to_string_lossy().to_string(), bytes: read_back, sha256: sha }))
}
