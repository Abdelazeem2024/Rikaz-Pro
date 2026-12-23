// policy.mjs — the schema-version rules for E32, written once so the rules can be
// tested even though the real implementation lives in Rust setup code that the
// page-level harness cannot reach.
//
// THIS IS NOT THE APP. It is the written policy from the report, encoded. The Rust
// side (init_db in main.rs) must match it; only the built app on Windows proves that.

export const SCHEMA_VERSION = 1;

/**
 * @param {object} o
 * @param {number} o.userVersion   PRAGMA user_version of the file
 * @param {boolean} o.hasTables    whether kv_store already exists
 * @param {number} [o.schemaVersion]
 * @param {Array<{to:number, sql:string}>} [o.migrations]
 * @param {(copyPath:string)=>boolean} [o.verifyCopy]  read-back check of the pre-migration copy
 * @param {(sql:string)=>void} [o.runStep]             executes one migration step (may throw)
 * @param {string} [o.dbPath]
 */
export function openDatabase(o) {
  const dbPath = o.dbPath || 'C:\\Users\\user\\AppData\\Local\\com.rosetta.erp\\rosetta.db';
  const schema = o.schemaVersion === undefined ? SCHEMA_VERSION : o.schemaVersion;
  const migrations = o.migrations || [];
  const runStep = o.runStep || (() => {});
  const verifyCopy = o.verifyCopy || (() => true);
  const v = o.userVersion;

  if (v > schema) {
    return {
      action: 'refused',
      message: `قاعدة البيانات من إصدار أحدث (${v}) والبرنامج أقدم (${schema}).\nلم يُلمس الملف.\nمسار القاعدة: ${dbPath}`,
    };
  }
  if (!o.hasTables) return { action: 'created', version: schema, backup: null };

  const from = v === 0 ? 1 : v;
  if (from >= schema) return { action: 'opened', version: from, backup: null, stamped: v === 0 };

  // a copy is required before the first step, and it must verify
  const copyPath = `${dbPath}.before_v${from}`;
  if (!verifyCopy(copyPath)) {
    return {
      action: 'refused',
      message: `النسخة قبل الترقية لا تطابق الأصل — أُوقفت الترقية. النسخة: ${copyPath}`,
    };
  }
  const steps = migrations.filter(m => m.to > from).sort((a, b) => a.to - b.to);
  let current = from;
  for (const s of steps) {
    try {
      runStep(s.sql);
    } catch (e) {
      return {
        action: 'refused',
        message: `فشلت خطوة الترقية إلى ${s.to}: ${e && e.message ? e.message : e}\nالنسخة قبل الترقية: ${copyPath}`,
      };
    }
    current = s.to;
  }
  return { action: 'migrated', version: current, backup: copyPath };
}

/**
 * E22: where the database lives, and the one-time move from Roaming to Local.
 * POLICY-LEVEL ONLY — the real code is in Rust setup (app_local_data_dir + move_db_to_local).
 * @param {object} o
 * @param {boolean} o.localExists    a database already sits in AppData\\Local
 * @param {boolean} o.roamingExists  an older database sits in AppData\\Roaming
 * @param {(from:string,to:string)=>boolean} [o.verifyCopy]  read-back + SHA-256 check of the copy
 * @param {string} [o.localPath]
 * @param {string} [o.roamingPath]
 */
export function openLocalDatabase(o) {
  const local = o.localPath || 'C:\\Users\\user\\AppData\\Local\\com.rosetta.erp\\rosetta.db';
  const roaming = o.roamingPath || 'C:\\Users\\user\\AppData\\Roaming\\com.rosetta.erp\\rosetta.db';
  const verifyCopy = o.verifyCopy || (() => true);

  // the local file wins: a second launch never copies again and never overwrites it
  if (o.localExists) return { action: 'used-local', path: local, copied: false };
  if (!o.roamingExists) return { action: 'fresh', path: local, copied: false };

  if (!verifyCopy(roaming, local)) {
    return {
      action: 'refused',
      path: local,
      copied: false,
      message: `نسخة قاعدة البيانات لا تطابق الأصل — لم يُفتح البرنامج.\nالأصل: ${roaming}\nالنسخة: ${local}`,
    };
  }
  return { action: 'copied', path: local, copied: true, source: roaming, keptSource: true };
}
