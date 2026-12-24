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

struct DbState(Mutex<Connection>);

// B8/N-27 window-first: heavy startup runs on a worker thread; the loading
// window paints immediately and a second click can show it. Timings are
// reported to diagnostics via startup_status.
struct StartupState(Mutex<StartupInfo>);
#[derive(Clone, serde::Serialize)]
struct StartupInfo { ready: bool, error: String, timings: Vec<(String, u128)> }
#[tauri::command]
fn startup_status(state: State<StartupState>) -> StartupInfo {
    state.0.lock().map(|g| g.clone()).unwrap_or(StartupInfo{ready:false,error:String::new(),timings:vec![]})
}

// E38: مجلد النسخ يُحدَّد في Rust فقط — الافتراضي المحسوب هنا أو اللي اختاره المستخدم من نافذة النظام
struct BackupDir(Mutex<Option<std::path::PathBuf>>);

// مجلد التحديثات يُشتق مرة واحدة في setup من نفس مجلد بيانات التطبيق،
// فلا يوجد نداء ثانٍ لمجلد البيانات ولا مصدر ثانٍ للمسار.
struct UpdatesDir(std::path::PathBuf);

// الملف الذي تحقّقت منه الواجهة في هذه الجلسة: (المسار القانوني، البصمة). التثبيت لا يُشغّل
// إلا ملفًا مطابقًا لهذا السجل.
struct UpdateVerified(std::sync::Mutex<Option<(String, String)>>);

// E32: إنشاء المخطط ووسم الإصدار انتقلا إلى init_db(db_path) في قسم الترقية أدناه
// E18: قراءة فاشلة ليست «مفيش بيانات». كل أمر قراءة يرجّع Result، والفشل يوصل للواجهة كخطأ
// بدل قائمة فاضية أو None، حتى لا تُكتب قيم افتراضية فوق بيانات موجودة.
// E28/E29: بصمة الملف بعد كتابته — الواجهة تتحقق منها قبل ما تعتبر الحفظ ناجحاً
// A2: صف خام بمعرّفه — القراءة العادية تُسقط الصف التالف ولا تعرف مفتاحه، فلا يمكن حذفه بعد تصديره
#[derive(serde::Serialize)]
struct RawRow {
    id: String,
    data: String,
}

#[derive(serde::Serialize)]
struct FileReadResult {
    content: String,
    bytes: u64,
    sha256: String,
}

#[derive(serde::Serialize)]
struct FileWriteResult {
    path: String,
    bytes: u64,
    sha256: String,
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
    "expenses","expenseItems","collections","supplierPayments","commissionPayments","openings","custodyMoves",
    "settings","license","drafts","counters","priceHistory","revocations"];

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

const LIC_PRODUCT_ID: &str = "PROD-009";
// Owner generator ID not visible; Rikaz likely PROD-003. Accept both, reject others.
const LIC_ACCEPTED_PRODUCT_IDS: [&str; 2] = ["PROD-003", "PROD-009"];
const LIC_TRIAL_DAYS: i64 = 30;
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
struct LicGateState(Mutex<LicGateCache>);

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
    v.get(key).and_then(|x| x.as_f64()).map(|n| n as i64).unwrap_or(0)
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
    let expiry_ms = match rec.get("verifiedExpiresAt").and_then(|v| v.as_str()) {
        Some(s) if s.len() >= 10 => {
            let compact = s.replace('-', "");
            match lic_parse_yyyymmdd(&compact[..8.min(compact.len())]) {
                Some(days) => lic_expiry_until_ms(days),
                None => trial_start + LIC_TRIAL_DAYS * LIC_DAY_MS,
            }
        }
        _ => trial_start + LIC_TRIAL_DAYS * LIC_DAY_MS,
    };
    if prev_max > expiry_ms && prev_max - expiry_ms <= 180 * LIC_DAY_MS && now_ms < expiry_ms {
        prev_max // rollback past expiry: stay locked
    } else if behind > 180 * LIC_DAY_MS && now_ms >= trial_start - 2 * LIC_DAY_MS {
        now_ms // absurd forward jump corrected
    } else {
        prev_max
    }
}
fn b64url_decode(s: &str) -> Result<Vec<u8>, String> {
    let std_alphabet: String = s.chars().map(|c| match c { '-' => '+', '_' => '/', _ => c }).collect();
    b64_decode(&std_alphabet)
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
            if !p.expiry.is_empty() && p.expiry != "00000000" && lic_parse_yyyymmdd(&p.expiry).is_none() {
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
        return false;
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
    locked("expired")
}
// Settings whole-row writes while locked: only bookkeeping fields may change
// (login lockout persistence + update/announcement stamps). Anything else —
// company, passwords, logo, print settings — is a settings change and waits
// for activation, matching the JS lock.
const LIC_SETTINGS_ALLOWLIST: &[&str] = &[
    "loginFails", "loginLockUntil", "pwFails", "pwLockUntil",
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
    let new_code = lic_str(&out, "code");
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
                    let tombstone = serde_json::json!({
                        "installId": lic_str(old_rec, "installId"),
                        "legacyInstallIds": old_rec.get("legacyInstallIds").cloned().unwrap_or(serde_json::json!([])),
                        "trialStart": lic_num(old_rec, "trialStart"),
                        "lastSeen": lic_num(old_rec, "lastSeen").max(lic_now_ms()),
                        "code": "",
                        "activatedAt": 0,
                        "verifiedAt": 0,
                        "verifiedExpiresAt": null,
                        "verifiedType": "",
                        "hw": lic_sanitize_hw(old_rec.get("hw")),
                        "codeReissueCount": 0,
                        "codeMachineId": "",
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
fn kv_get_all(state: State<DbState>, store: String) -> Result<Vec<String>, String> {
    check_store(&store)?;
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
    kv_rows_ordered(&conn, &store)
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
fn kv_atomic(state: State<DbState>, gate: State<LicGateState>, ops: Vec<AtomicOp>) -> Result<(), String> {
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

fn startup_integrity_guard(conn: &Connection, db_path: &std::path::Path, app_dir: &std::path::Path) -> Option<String> {
    let res: Result<String, _> = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0));
    match res {
        Ok(v) if v == "ok" => None,
        Ok(v) => {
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
        Err(e) => {
            let msg = format!("تعذّر فحص سلامة قاعدة البيانات: {}", e);
            let _ = std::fs::write(app_dir.join("integrity-warning.log"), &msg);
            Some(msg)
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
#[tauri::command]
fn update_verify_sha256(app: tauri::AppHandle, path: String, signed_text: String, signature: String, expected_sha256: String) -> Result<String, String> {
    check_len("النص الموقّع", signed_text.len(), MAX_SIGNED_TEXT)?;
    check_len("التوقيع", signature.len(), MAX_SIGNATURE_B64)?;
    check_len("البصمة المتوقعة", expected_sha256.len(), MAX_EXPECTED_SHA)?;
    update_verify_signature(&signed_text, &signature)?;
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
// محرك llama.cpp sidecar غير مدمج في 1.1.92: infer يرفض بصراحة والواجهة
// ترجع للمساعد المدمج. خطوة التشغيل المتبقية في docs/assistant-pack.md.
struct AssistantPackDir(std::path::PathBuf);
const MAX_PACK_BYTES: u64 = 320 * 1000 * 1000;
#[derive(serde::Serialize)]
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
#[tauri::command]
fn assistant_pack_begin(app: tauri::AppHandle, file_name: String, sha256: String, size: u64) -> Result<AssistantPackStatus, String> {
    pack_args_ok(&file_name, &sha256, size)?;
    let dir = assistant_pack_dir(&app)?;
    let part = dir.join(format!("{}.part", file_name));
    // جزء أكبر من الحجم المعلن لا يُستأنف منه — يُحذف ويبدأ التنزيل نظيفًا
    if std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) > size {
        let _ = std::fs::remove_file(&part);
    }
    Ok(pack_status_in(&dir, &file_name, &sha256, size))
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
#[tauri::command]
fn assistant_pack_finalize(app: tauri::AppHandle, file_name: String, sha256: String, size: u64) -> Result<AssistantPackStatus, String> {
    pack_args_ok(&file_name, &sha256, size)?;
    let dir = assistant_pack_dir(&app)?;
    let part = dir.join(format!("{}.part", file_name));
    let part_len = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if part_len != size {
        return Err(format!("حجم حزمة المساعد المنزّلة {} لا يطابق المعلن {} — لم تُفعَّل", part_len, size));
    }
    let digest = sha256_file(&part)?;
    if digest != sha256 {
        return Err("بصمة حزمة المساعد لا تطابق المعلنة — لم تُفعَّل، والجزء باقٍ للاستئناف أو الحذف اليدوي".to_string());
    }
    let final_path = dir.join(&file_name);
    let _ = std::fs::remove_file(&final_path);
    std::fs::rename(&part, &final_path).map_err(|e| format!("تعذّر تفعيل حزمة المساعد: {}", e))?;
    let meta = serde_json::json!({"fileName": file_name, "sha256": sha256, "size": size});
    std::fs::write(pack_meta_path(&dir), meta.to_string())
        .map_err(|e| format!("تعذّر حفظ بيانات حزمة المساعد: {}", e))?;
    Ok(pack_status_in(&dir, &file_name, &sha256, size))
}
#[tauri::command]
fn assistant_pack_infer(app: tauri::AppHandle, file_name: String, prompt: String) -> Result<String, String> {
    if !pack_file_name_ok(&file_name) {
        return Err("اسم ملف حزمة المساعد غير مسموح".to_string());
    }
    check_len("نص المساعد", prompt.len(), 64 * 1024)?;
    let dir = assistant_pack_dir(&app)?;
    if !dir.join(&file_name).is_file() {
        return Err("حزمة المساعد غير منزّلة".to_string());
    }
    // 1.1.92: آلية التنزيل/التحقق/البقاء كاملة، ومحرك llama.cpp sidecar
    // خطوة تشغيل لاحقة مسمّاة — لا ادعاء تشغيل بلا محرك مدمج ومختبَر.
    Err("محرك المساعد الاختياري (llama.cpp sidecar) غير مدمج في هذه النسخة بعد".to_string())
}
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
}

// ═══ B6/R-030 + NEW-L5: real hardware fingerprint ═══════════════════════════
// Sources, in order: S1 SMBIOS UUID -> S2 baseboard serial -> S3 system-disk serial.
// CPU id (old "S4") is deliberately NOT used: identical CPUs would share a licence.
// Raw serials never leave this function and are never stored/exported: only
// sha256("rikaz-hw-v1|<source>|<normalized>") truncated to 32 uppercase hex —
// the same shape as the legacy installId, so code format/signature are unchanged.
// Same hardware after reinstall/format => same fingerprint => same PERM works.
// Placeholder values shipped by OEMs are rejected, or many machines would share one.
#[derive(serde::Serialize, Clone)]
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
    static CACHE: OnceLock<Mutex<Option<(std::time::Instant, HwFingerprint)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cache.lock() {
        if let Some((at, v)) = &*g {
            if at.elapsed() < std::time::Duration::from_secs(60) { return Ok(v.clone()); }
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
        let mut child = cmd.spawn().map_err(|e| format!("تعذّر قراءة بصمة العتاد: {}", e))?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        let out = loop {
            match child.try_wait() {
                Ok(Some(_)) => break child.wait_with_output()
                    .map_err(|e| format!("تعذّر قراءة بصمة العتاد: {}", e))?,
                Ok(None) => {
                    if std::time::Instant::now() > deadline {
                        let _ = child.kill();
                        return Err("انتهت مهلة قراءة بصمة العتاد".to_string());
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
        let result = hw_from_pairs(&[("S1", &s1), ("S2", &s2), ("S3", &s3)])?;
        if let Ok(mut g) = cache.lock() { *g = Some((std::time::Instant::now(), result.clone())); }
        Ok(result)
    }
}


// ═══ Licence anchor outside app data ═══════════════════════════════════════
// %PROGRAMDATA%\RikazPro\license-anchor.json (fallback: per-user app data).
// Wiping/uninstalling app data must not reset the 30-day trial or lose the
// activation code/installId. Only these four fields live here — no business
// data, no passwords. Merge is monotonic on both sides: trialStart keeps
// the EARLIER value, maxSeen keeps the LATER value, so no write (and no
// restored old copy) can move the trial clock in the owner's favour.
#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct LicAnchor {
    trial_start: Option<i64>,
    max_seen: Option<i64>,
    code: String,
    install_id: String,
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
    LicAnchor {
        trial_start: earlier,
        max_seen: later,
        code: if next.code.trim().is_empty() { base.code } else { next.code },
        install_id: if next.install_id.trim().is_empty() { base.install_id } else { next.install_id },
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
        || !a.code.trim().is_empty() || !a.install_id.trim().is_empty())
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
    trial_start: Option<i64>,
    max_seen: Option<i64>,
    code: String,
    install_id: String,
) -> Result<bool, String> {
    if code.len() > 8192 || install_id.len() > 128 {
        return Err("بيانات مرساة الترخيص أكبر من المسموح".to_string());
    }
    let incoming = LicAnchor {
        trial_start: lic_anchor_sane_ts(trial_start),
        max_seen: lic_anchor_sane_ts(max_seen),
        code,
        install_id,
    };
    // Monotonic merge with whatever is already anchored on this machine.
    let merged = match lic_anchor_read_merged(&app) {
        Some(existing) => lic_anchor_merge(existing, incoming),
        None => incoming,
    };
    let text = serde_json::to_string(&merged)
        .map_err(|e| format!("تعذّر تجهيز مرساة الترخيص: {}", e))?;
    let mut last_err = String::from("لا يوجد مسار متاح لمرساة الترخيص");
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
                if lic_anchor_read_one(&path).is_some() { return Ok(true); }
                last_err = "قراءة عكسية لمرساة الترخيص غير مطابقة".to_string();
            }
            Err(e) => { let _ = std::fs::remove_file(&tmp); last_err = e; }
        }
    }
    Err(last_err)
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
            let startup = startup_sequence(&mut conn, &db_path, integrity_check);
            let _ = startup_integrity_guard(&conn, &db_path, &app_dir);   // E92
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
            handle.manage(DbState(Mutex::new(conn)));
            {
                let bg = handle.clone();
                std::thread::spawn(move || {
                    let hw = hw_read_blocking();
                    if let Some(gate) = bg.try_state::<LicGateState>() {
                        if let Ok(mut cache) = gate.0.lock() {
                            match &hw {
                                Ok(h) => { cache.hw_ok = true; cache.hw_usable = h.usable.clone(); }
                                Err(_) => { cache.hw_ok = false; cache.hw_usable.clear(); }
                            }
                        }
                        if let Some(db) = bg.try_state::<DbState>() {
                            if let Ok(conn) = db.0.lock() {
                                lic_refresh_cache(&conn, &gate);
                            }
                        }
                    }
                });
            }
            handle.manage(BackupDir(Mutex::new(restored_backup_dir)));
            // نفس app_dir المشتق مرة واحدة أعلاه — لا اشتقاق ثانٍ للمجلد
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
            handle.manage(UpdateVerified(std::sync::Mutex::new(None)));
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
            app.manage(LicGateState(Mutex::new(LicGateCache::default())));
            app.manage(StartupState(Mutex::new(StartupInfo{
                ready:false, error:String::new(),
                timings:vec![("setup".to_string(), 0)],
            })));
            if let Some(w) = app.get_webview_window("loading") { let _ = w.show(); let _ = w.set_focus(); }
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
                if let Some(w) = handle.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
                if let Some(w) = handle.get_webview_window("loading") { let _ = w.close(); }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            kv_get, kv_put, kv_delete, kv_get_all, kv_count, kv_atomic, kv_list_stores, kv_raw_rows,
            save_file_dialog, save_file_dialog_base64,
            backup_pick_folder, backup_default_dir, backup_write, backup_read, backup_list, backup_delete,
            update_temp_file, update_write_chunk, update_abort, update_verify_sha256, update_cleanup, update_apply,
            hw_fingerprint, lic_anchor_read, lic_anchor_write, clipboard_write_text, startup_status, revocation_apply, open_whatsapp,
            assistant_pack_status, assistant_pack_begin, assistant_pack_truncate, assistant_pack_write_chunk, assistant_pack_finalize, assistant_pack_infer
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
fn kv_raw_rows(state: State<DbState>, store: String) -> Result<Vec<RawRow>, String> {
    check_store(&store)?;
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;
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
fn is_pre_import_name(name: &str) -> bool {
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
fn backup_write(state: State<BackupDir>, dir: String, filename: String, content: String) -> Result<FileWriteResult, String> {
    // R-075: لا كتابة بلا حد للحجم
    check_file_bytes(content.len(), MAX_BACKUP_BYTES, "النسخة المكتوبة")?;
    // نسخة تلقائية يومية أو نسخة ما قبل استيراد — ولا اسم آخر
    if !is_auto_backup_name(&filename) && !is_pre_import_name(&filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(&state, &dir)?;   // E38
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
    std::fs::rename(&tmp_path, &final_path).map_err(|e| format!("تعذّر حفظ الملف: {}", e))?;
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
fn backup_read(state: State<BackupDir>, dir: String, filename: String) -> Result<FileReadResult, String> {
    if !is_auto_backup_name(&filename) && !is_pre_import_name(&filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(&state, &dir)?;
    let p = d.join(&filename);
    reject_symlink(&p, "ملف النسخة")?;
    if !p.is_file() {
        return Err(format!("الملف غير موجود: {}", filename));
    }
    let meta_len = std::fs::metadata(&p).map_err(|e| format!("تعذّر فحص الملف: {}", e))?.len();
    check_file_bytes(meta_len as usize, MAX_BACKUP_BYTES, "النسخة المقروءة")?;
    let content = std::fs::read_to_string(&p).map_err(|e| format!("تعذّرت قراءة الملف: {}", e))?;
    check_file_bytes(content.len(), MAX_BACKUP_BYTES, "النسخة المقروءة")?;
    let bytes = std::fs::metadata(&p).map_err(|e| format!("تعذّر فحص الملف: {}", e))?.len();
    let sha256 = sha256_file(&p)?;
    Ok(FileReadResult { content, bytes, sha256 })
}

// قائمة النسخ التلقائية فقط (مرتبة تصاعدياً بالتاريخ) — لا تُرجع أي ملف آخر
// R-060: البرنامج بيكتب نسخة قبل الاستيراد باسم rikaz_before_import_…، وbackup_read بيقبلها، لكن القائمة
// كانت بتقبل rikaz_auto_backup_ بس — فالنسخة تتكتب وتتسمّى في توست ومفيش شاشة تقدر ترجّعها.
fn is_listable_backup(name: &str) -> bool {
    is_auto_backup_name(name) || is_pre_import_name(name)
}

#[tauri::command]
fn backup_list(state: State<BackupDir>, dir: String) -> Result<Vec<String>, String> {
    let d = allowed_backup_dir(&state, &dir)?;   // E38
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
fn backup_delete(state: State<BackupDir>, db: State<DbState>, gate: State<LicGateState>, dir: String, filename: String) -> Result<(), String> {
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
    if !is_auto_backup_name(&filename) && !is_pre_import_name(&filename) {
        return Err("اسم ملف غير مسموح".to_string());
    }
    let d = allowed_backup_dir(&state, &dir)?;   // E38
    let p = d.join(&filename);
    reject_symlink(&p, "ملف النسخة")?;
    if !p.is_file() {
        return Ok(());
    }
    std::fs::remove_file(&p).map_err(|e| format!("تعذر حذف الملف: {}", e))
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

    #[test]
    fn the_restore_list_offers_the_pre_import_copy_too() {
        assert!(is_listable_backup("rikaz_before_import_2026-12-20_193000.json"));
        assert!(is_listable_backup("rikaz_auto_backup_2026-12-20.json"));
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

}

// EXT-180: binary save (native .xlsx) — base64 in, atomic write + read-back hash, .xlsx only
#[tauri::command]
fn save_file_dialog_base64(filename: String, content_base64: String) -> Result<Option<FileWriteResult>, String> {
    check_dialog_filename(&filename)?;
    if !filename.to_lowercase().ends_with(".xlsx") {
        return Err("الحفظ الثنائي لملفات Excel ‏(.xlsx) فقط".to_string());
    }
    let bytes = b64_decode(&content_base64)?;
    check_file_bytes(bytes.len(), MAX_DIALOG_BYTES, "الملف المكتوب")?;
    if bytes.len() < 4 || &bytes[0..2] != b"PK" {
        return Err("محتوى Excel غير صالح — لم يُكتب شيء".to_string());
    }
    let path = rfd::FileDialog::new()
        .set_file_name(&filename)
        .add_filter("xlsx", &["xlsx"])
        .save_file();
    let p = match path { Some(p) => p, None => return Ok(None) };
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = p.with_extension(format!("xlsx.rikaz-{}.tmp", stamp));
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
