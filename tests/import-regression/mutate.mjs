// mutate.mjs — prove each guard has teeth.
// For every entry below we break one thing in the app on purpose, run the case
// that is supposed to catch it, and require that the case FAILS. Then we run the
// same case against the untouched app and require that it PASSES.
// Nothing here edits the product file: the mutation lives in memory / a temp copy.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCtx } from './lib/cases.mjs';
import { CASES } from './lib/cases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const APP_DIR = args.app || process.env.APP_DIR || path.resolve(HERE, '..', '..');
const OUT = args.out || path.join(HERE, 'results');
// Case work dirs are named by case id only, so two mutate processes sharing
// one WORK tree delete each other's live case dirs (rmSync in tmpDirFor) and
// corrupt verdicts. Isolate per shard (and per process when unsharded).
const WORK = path.join(OUT, 'tmp-mutations' + (args.shard ? '-shard-' + String(args.shard).split('/')[0] : '-' + process.pid));
fs.mkdirSync(WORK, { recursive: true });

const indexText = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const licenseText = fs.readFileSync(path.join(APP_DIR, 'license.cjs'), 'utf8').replace(/\r\n/g,'\n');
const MARK = '/*__LICENSE_FILE__*/';

// R-034: not every guard lives in index.html. A mutation that targets a build file (version.mjs, the release
// workflow) needs the case to run against a copy of the app that carries the mutated file, the same way
// policyBreak swaps a module. Only the files a case reads are copied: this must not drag results/ or the
// node_modules link into the copy.
function appVariant(file, from, to) {
  const dir = path.join(WORK, 'app-' + Math.random().toString(36).slice(2, 8));
  fs.mkdirSync(path.join(dir, 'src-tauri', 'windows', 'fragments'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  // 1.3.29 (CI M86/M315): carry every file version.mjs --check reads,
  // incl. the legacy fragment Maximum added in 1.3.26, or T17's clean
  // gate fails 'unreadable' inside the variant and mutations MISS.
  const files = ['index.html', 'version.mjs', 'package.json', 'package-lock.json', 'license.cjs',
    path.join('src-tauri', 'tauri.conf.json'), path.join('src-tauri', 'Cargo.toml'), path.join('src-tauri', 'Cargo.lock'),
    path.join('src-tauri', 'windows', 'fragments', 'legacy-upgrade.wxs'),
    path.join('.github', 'workflows', 'tests.yml')];
  for (const rel of files) {
    const src = path.join(APP_DIR, rel);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, rel));
  }
  const target = path.join(dir, file);
  const before = fs.readFileSync(target, 'utf8').replace(/\r\n/g,'\n');
  const after = before.split(from).join(to);
  if (after === before) throw new Error('anchor not found in ' + file + ': ' + from.slice(0, 60));
  fs.writeFileSync(target, after, 'utf8');
  return dir;
}

function htmlWith(transform, licText) {
  const src = transform ? transform(indexText) : indexText;
  if (src.split(MARK).length !== 2) throw new Error('license marker damaged by mutation');
  return src.replace(MARK, () => (licText === undefined ? licenseText : licText));
}
// A guard inside license.cjs cannot be reached by editing index.html: the file is embedded into the
// page at build time by htmlWith, from the tree's own copy. So its mutations replace the embedded text.
function licenseWith(from, to) {
  const after = licenseText.split(from).join(to);
  if (after === licenseText) throw new Error('license anchor not found: ' + from.slice(0, 60));
  return after;
}
// The E32 policy is plain JS in lib/policy.mjs (the Rust side cannot be run here), so its
// mutations are a broken copy of that same file, loaded through POLICY_MODULE.
const POLICY_SRC = path.join(HERE, 'lib', 'policy.mjs');
function policyVariant(id, from, to) {
  const src = fs.readFileSync(POLICY_SRC, 'utf8').replace(/\r\n/g,'\n');
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`policy mutation anchor found ${n} times, expected 1: ${from.slice(0, 60)}`);
  const p = path.join(WORK, 'policy-' + id + '.mjs');
  fs.writeFileSync(p, src.replace(from, () => to));
  return p;
}
// R1/R2 read the Rust sources from RUST_MAIN / RUST_CARGO, so a mutation is a broken copy
// of that file with one anchor replaced — the product file is never edited.
function rustVariant(id, file, from, to) {
  const rel = file === 'cargo' ? 'Cargo.toml' : file === 'readme' ? 'README.md' : path.join('src', 'main.rs');
  const src = fs.readFileSync(file === 'readme' ? path.join(APP_DIR, 'README.md') : path.join(APP_DIR, 'src-tauri', rel), 'utf8').replace(/\r\n/g,'\n');
  // from/to may be [[from,to],...] when one defect is guarded in several places
  // (each anchor still exact-once); a single pair keeps the old shape.
  const pairs = Array.isArray(from) ? from : [[from, to]];
  let out = src;
  for (const [f, t] of pairs) {
    const n = out.split(f).length - 1;
    if (n !== 1) throw new Error(`rust mutation anchor found ${n} times, expected 1: ${f.slice(0, 60)}`);
    out = out.replace(f, () => t);
  }
  const p = path.join(WORK, 'rust-' + id + '-' + path.basename(rel));
  fs.writeFileSync(p, out);
  return p;
}
// every occurrence, for a defect that exists in two places (the same line written twice in one function's
// two branches); a mutation that leaves one copy standing is not the defect it describes
function replaceAll(from, to){
  return src => { if(src.indexOf(from)<0) throw new Error('anchor not found: ' + from.slice(0,60)); return src.split(from).join(to); };
}
// two edits in one mutation, applied in order to the same source
function compose(...fns){ return src => fns.reduce((acc, f) => f(acc), src); }
function replaceOnce(from, to) {
  return text => {
    const n = text.split(from).length - 1;
    if (n !== 1) throw new Error(`mutation anchor found ${n} times, expected 1: ${from.slice(0, 60)}`);
    return text.replace(from, () => to);
  };
}

// Mutations retired by name, with the reason. A retired mutation is not run and does not count as
// defined: merge-mutations.mjs reads the live list from MUTATIONS only, so the record says
// "277 of 277 live mutations" instead of carrying a row that can never be a kill.
export const RETIRED_MUTATIONS = [
  { id: 'M150',
    name: 'the password hash is stripped from the backup again',
    target: 'T41',
    reason: 'R-032 (owner, 16 Dec) made stripping the hash the rule, so this mutation now performs the correct ' +
            'behaviour and T41 passes with it. The opposite direction is M307, which puts the hash back into the ' +
            'backup and kills PW3.' },
  { id: 'MR91',
    name: 'the boot alert counts documents again instead of clients',
    target: 'ST15',
    reason: 'R-083 rewrote the alert to call lateOf, the same function the overdue report uses, so the line this ' +
            'mutation restored («if(age>90) count++») no longer exists. The same defect - the alert counting ' +
            'documents instead of clients - is M281, which restores it on the new code and kills T165.' },
  { id: 'MR80',
    name: 'the monthly balance line goes back to the wrong identity (net minus collections minus adjustments)',
    target: 'ST10',
    reason: 'R-038 removed the caption this mutation restored. The monthly card said «الافتتاحي + المبيعات − ' +
            'المرتجعات − التحصيلات − التسويات» while its figure excluded the opening balance, and it now says ' +
            '«مبيعات الفترة − مرتجعاتها − تحصيلاتها − تسوياتها (بلا رصيد افتتاحي)». ST10 asserts the new caption ' +
            'and the figure under it (400 − 0 − 100 − 0 = 300), so the defect cannot exist and there is no line to ' +
            'mutate back.' },
  { id: 'M112',
    name: 'each customer\'s whole balance is aged into his oldest band',
    target: 'T28',
    reason: 'R-052 removed the weighting by invoice value that this mutation restored: the aging card no longer ' +
            'splits a balance by weights at all, it ages each open invoice by its own date. There is no line left to ' +
            'mutate back. The same defect class is covered by MR99 (a debt added today aged into the oldest bucket).' },
  { id: 'M122',
    name: 'the aging bands split each balance equally instead of by the invoice nets',
    target: 'T28',
    reason: 'R-052 removed the weighted split entirely (see M112). Equal weights have no code to restore; the ' +
            'replacement rule is proven by ST21 and by T28 recomputing it independently.' },
  { id: 'M169',
    name: 'the item report interpolates the client name unescaped again',
    target: 'T58',
    reason: 'owner note20 (2026-12-25) removed the item-names check report entirely; T58 is parked by name and there is no surface left to mutate back.' },
  { id: 'M170',
    name: 'the item report interpolates the linked product name unescaped again',
    target: 'T58',
    reason: 'owner note20 (2026-12-25) removed the item-names check report entirely; T58 is parked by name and there is no surface left to mutate back.' },
  { id: 'M253',
    name: 'the product audit report drops its date guard and scans every period again',
    target: 'T123',
    reason: 'owner note20 (2026-12-25) removed the item-names check report entirely; T123 is parked by name and there is no surface left to mutate back.' },
  { id: 'M330',
    name: 'printed dates stay day-first (print block, T137)',
    target: 'T137',
    reason: 'owner note20 (2026-12-25) removed the item-names check report entirely; T137 is parked by name. The same periodTxt defect stays covered by the sibling print-block mutations (M329/M331 and neighbours).' },
  { id: 'M172',
    name: 'the save-time confirmation for a differing price is removed',
    target: 'T59',
    reason: 'R-002 replaced the save-time confirmation for a price above the invoice with a written reason typed at save, ' +
            'so disabling the old confirm() no longer lets the save through and T59 (re-pointed for R-002) passes under it. ' +
            'The same defect class is covered by MR9 at RC7: a price above the invoice with no written reason is refused.' },
];

const MUTATIONS = [
  {
    id: 'M1', name: 'pre-import validation removed (the file is trusted as-is)',
    target: 'C6', guard: 'a record with no id is refused before anything is written',
    transform: replaceOnce(
      'for(const st of BACKUP_STORES){ if(data[st]!==undefined) check(st,data[st]); }',
      '/* mutation: pre-validation removed */'),
  },
  {
    id: 'M2', name: 'absent stores are cleared instead of kept (old export wipes newer data)',
    target: 'B1', guard: 'stores absent from the file are left untouched',
    transform: replaceOnce(
      'const plan=[...BACKUP_STORES.filter(st=>Array.isArray(data[st])).map(st=>[st,data[st]]), ...Object.entries(extra)];',
      'const plan=[...BACKUP_STORES.map(st=>[st,Array.isArray(data[st])?data[st]:[]]), ...Object.entries(extra)];'),
  },
  {
    id: 'M3', name: 'the delete half of the plan is dropped (records removed from the file stay)',
    target: 'D4', guard: 'records missing from the file are removed',
    transform: replaceOnce(
      'cur[st].forEach(r=>{ if(!keep.has(String(r.id))) ops.push({op:\'delete\',store:st,key:r.id}); });',
      '/* mutation: deletes dropped */'),
  },
  {
    id: 'M6', name: 'duplicate-id rejection removed again (a repeated id is trusted)',
    target: 'C8', guard: 'a file with a repeated id inside one store is refused before anything is written',
    transform: replaceOnce(
      "if(seen.has(k)) throw new Error('يوجد معرّف مكرر ('+k+') في بيانات \"'+lbl(st)+'\" — الملف تالف');",
      '/* mutation: duplicate ids allowed */'),
  },
  {
    id: 'M7', name: 'boot keeps going after a failed settings read (defaults get written again)',
    target: 'G1', guard: 'a failed settings read stops boot and writes nothing',
    // re-pointed for 1.1.75: R-003 put the corrupt-row and missing-row guards between this return
    // and the settings merge, so the old anchor no longer exists. The defect injected is the same
    // one the mutation was written for: the read-failure path no longer stops the boot.
    transform: replaceOnce(
      "      return;\n    }\n    // R-003: \u0635\u0641 \u0625\u0639\u062f\u0627\u062f\u0627\u062a \u062a\u0627\u0644\u0641",
      "    }\n    // R-003: \u0635\u0641 \u0625\u0639\u062f\u0627\u062f\u0627\u062a \u062a\u0627\u0644\u0641"),
  },
  {
    id: 'M9', name: 'the write block after a failed read is removed',
    target: 'G1', guard: 'every write is refused while the read is failed',
    transform: replaceOnce(
      "async function idbPutSettings(obj) {\n  _dbWritable();",
      "async function idbPutSettings(obj) {"),
  },
  {
    id: 'M8', name: 'read commands swallow errors again (empty list looks like no data)',
    target: 'G3', guard: 'a failing store read raises instead of returning an empty list',
    backendOpts: { readContract: 'legacy' },
  },
  {
    id: 'M10', name: 'the atomic write stops being atomic (row-by-row instead of one transaction)',
    target: 'H3', guard: 'no store changed (the whole plan rolled back)',
    transform: replaceOnce(
      "  await invoke('kv_atomic', { ops: rustOps });",
      "  for (const o of rustOps) { if (o.op === 'put') await invoke('kv_put', { store: o.store, id: o.id, data: o.data }); else await invoke('kv_delete', { store: o.store, id: o.id }); }"),
  },
  {
    id: 'M11', name: 'clear-all drops the pre-clear backup',
    target: 'H2', guard: 'no clear without a backup taken first',
    transform: replaceOnce(
      "  const bk=await autoBackupRun(true);\n  if(bk.status!=='ok' && bk.status!=='empty'){",
      "  const bk={status:'ok'};\n  if(false){"),
  },
  {
    id: 'M12', name: 'atomic write accepts unknown ops again (anything is a delete)',
    target: 'H4', guard: 'unknown ops and puts without data are refused',
    backendOpts: { opValidation: 'legacy' },
  },
  {
    id: 'M13', name: 'the app/version gate on import is removed',
    target: 'C12', guard: 'a file from another program is refused',
    transform: replaceOnce(
      "      else throw new Error('الملف مش نسخة ريكاز (app: '+String(data.app)+') — تم رفضه');",
      "      /* mutation: app check removed */"),
  },
  {
    id: 'M14', name: 'the file checksum is no longer verified',
    target: 'C10', guard: 'a file edited after export is refused',
    transform: replaceOnce(
      "      if(data.integrity!==backupIntegrity(data)) throw new Error('بصمة الملف لا تطابق محتواه — الملف تالف أو اتعدّل بعد التصدير. تم الرفض ولم يتغيّر شيء');",
      "      if(false) throw new Error('x');"),
  },
  {
    id: 'M15', name: 'the mandatory pre-import backup is skipped',
    target: 'D5', guard: 'no import without a backup taken first',
    transform: replaceOnce(
      "    try{ preBackup=await writePreImportBackup(); }",
      "    try{ preBackup={filename:''}; }"),
  },
  {
    id: 'M16', name: 'counters are taken from the file settings again',
    target: 'I1', guard: 'counters are recomputed from the data',
    transform: replaceOnce(
      "    newSettings.nextInvNum= await counterFor('invoices','num','nextInvNum');",
      "    newSettings.nextInvNum= Number(newSettings.nextInvNum)||1;"),
  },
  {
    id: 'M17', name: 'a corrupt row throws again instead of being skipped',
    target: 'J1', guard: 'one corrupt row does not take the screens down',
    transform: replaceOnce(
      "  try { return JSON.parse(raw); }\n  catch(e){ _badRows.push({ store:String(store), id:String(id), error:String(e&&e.message||e) }); return null; }",
      "  return JSON.parse(raw);"),
  },
  {
    id: 'M18', name: 'localState from the file is trusted again: every key written as it comes, no cap and no JSON guard',
    target: 'K1', guard: 'only a valid, bounded, known local key is restored',
    transform: replaceOnce(
      "    _localPlan.apply.forEach(([k,v])=>{ try{ localStorage.setItem(k,v); }catch(e){} });",
      "    Object.keys(data.localState||{}).forEach(k=>{ try{ localStorage.setItem(k,String(data.localState[k])); }catch(e){} });"),
  },
  {
    id: 'M19', name: 'the pre-import copy overwrites the daily auto-backup again',
    target: 'D5', guard: 'the pre-import copy is a separate, uniquely named file',
    transform: replaceOnce(
      "  const filename=preImportBackupName(new Date(),!_pwRecord);",
      "  const filename='rikaz_auto_backup_'+localDateStr()+'.json';"),
  },
  {
    id: 'M20', name: 'a failing checksum falls through as if it were a legacy file',
    target: 'C14', guard: 'a file whose checksum fails is refused, not treated as legacy',
    transform: replaceOnce(
      "      if(data.integrity!==backupIntegrity(data)) throw new Error('بصمة الملف لا تطابق محتواه — الملف تالف أو اتعدّل بعد التصدير. تم الرفض ولم يتغيّر شيء');",
      "      if(data.integrity!==backupIntegrity(data)) showToast('⚠️ نسخة قديمة بدون بصمة تحقق — تم قبولها بلا فحص سلامة');"),
  },
  {
    id: 'M21', name: 'the backup stops checking store counts before writing',
    target: 'L1', guard: 'no backup is written from a store read that does not match the database',
    // Three layers check counts now: buildBackupData's readStore cross-check
    // (kv_count vs rows actually read), the streaming writer's recount
    // (seen vs expectCount), and autoBackupRun's badCounts. The defect must
    // remove all of them, where they actually run, or a surviving layer
    // refuses the backup and the guard passes (M21 survived three times:
    // stale anchor, then defense in depth twice).
    transform: (html) => replaceOnce(
      "  if(expectCount!==undefined&&seen!==expectCount)",
      "  if(false) /* mutation: streaming recount removed */")(replaceOnce(
      "      if(typeof n==='number'&&n!==rawCount)",
      "      if(false) /* mutation: buildBackupData count cross-check removed */")(replaceOnce(
      "      if(raw>0 && counts[st]===0) badCounts.push(st+' (قراءة فاضية — '+raw+' صف في القاعدة)');",
      "      if(false) badCounts.push(st+' (mutation: empty-read check removed)');")(replaceOnce(
      "    if(badCounts.length) throw new Error('لم تُكتب النسخة: قراءة المخازن غير متطابقة — '+badCounts.join('، ')\n      +'\\nلو السبب سجلات تالفة، استخدم «إصلاح السجلات التالفة» في تنبيه «بيانات تحتاج مراجعة» (يصدّرها ثم يحذفها) ثم أعد المحاولة');",
      "    /* mutation: count check removed */")(html)))),
  },
  {
    id: 'M22', name: 'the user message names the project file again',
    target: 'M1', guard: 'user messages do not leak project file names',
    transform: replaceOnce(
      "catch(e){ console.error('[AUTO-BACKUP] backup_default_dir unavailable:',e); throw new Error('ميزة النسخ التلقائي غير متاحة في هذه النسخة — حدّث البرنامج ثم أعد المحاولة'); }",
      "catch(e){ throw new Error('ميزة التصدير التلقائي تحتاج تحديث ملف src-tauri/src/main.rs أيضاً'); }"),
  },
  {
    id: 'M23', name: 'a second save press goes back to being silent',
    target: 'M2', guard: 'a second save press is refused with a message',
    transform: replaceOnce(
      "  if(_saving){ showToast('⏳ جارٍ الحفظ — انتظر لحظة، الضغطة دي لم تُحفظ'); return false; }",
      "  if(_saving){ return false; }"),
  },
  {
    id: 'M24', name: 'change-triggered copies go back to the daily file name',
    target: 'N1', guard: 'a copy after a change is a separate, time-named file',
    // re-proven 2026-12-17: R-059 closed this in two places. Dropping the force time alone no longer
    // reproduces the defect, because the taken-name fallback still hands back a timed name. The defect as
    // it would appear if the whole fix were reverted needs both edits.
    transform: compose(
      replaceOnce(
        "    let filename='rikaz_auto_backup_'+localDateTimeStr()+(_plan.mode==='plain-complete'?'_plain':'')+'.json'; // Claude 1.3.48 #5: plain auto copy says so in its name",
        "    let filename='rikaz_auto_backup_'+today+'.json';"),
      replaceOnce(
        "        let n=0;\n        do{\n          n++;\n          const d2=new Date(Date.now()+n*1000);\n          const q2=x=>String(x).padStart(2,'0');\n          filename='rikaz_auto_backup_'+today+'_'+q2(d2.getHours())+q2(d2.getMinutes())+q2(d2.getSeconds())+(_plan.mode==='plain-complete'?'_plain':'')+'.json';\n        }while(existing.includes(filename));",
        "        let n=0;\n        /* mutation: the taken name is kept instead of getting a timed one */")),
  },
  {
    id: 'M25', name: 'the logo is stripped from the backup again (the E73 trade-off, reversed by Abdo)',
    target: 'O1', guard: 'the logo is carried in the backup, so a restore on a new machine brings it back',
    transform: replaceOnce(
      // the anchor moved when the features slice introduced settingsForBackup (it strips the password
      // hash); the guard is unchanged: the logo must still travel in the backup
      "settings:settingsForBackup };",
      "settings:Object.assign({},settingsForBackup,{logo:''}) };"),
  },
  {
    id: 'M48', name: 'clear-all also wipes the license store',
    target: 'W1', guard: 'clear-all wipes business data and leaves the license and activation untouched',
    transform: replaceOnce(
      "const storesToClear=['invoices','clients','products','delegates','returns','adjustments',...unknownStores];",
      "const storesToClear=['invoices','clients','products','delegates','returns','adjustments','license',...unknownStores];"),
  },
  {
    id: 'M26', name: 'the hourly tick is removed again',
    target: 'N1', guard: 'the backup keeps running while the app stays open',
    transform: replaceOnce(
      "    _abTimer=setInterval(autoBackupKickoff, 60*60*1000);   // E39: فحص كل ساعة، والبوابة اليومية lastDate تمنع التكرار",
      "    /* mutation: hourly tick removed */"),
  },
  {
    id: 'M27', name: 'backup names are accepted without checking the calendar date',
    target: 'P1', guard: 'an impossible date is not a backup name',
    backendOpts: { nameDateCheck: 'legacy' },
  },
  {
    id: 'M28', name: 'the export is recorded as done without checking the digest',
    target: 'P3', guard: 'an export only counts when the file verifies',
    transform: compose(
      replaceOnce("      if(!/^[0-9a-f]{64}$/.test(sha)){", "      if(false){ /* mutation: hash shape not checked */"),
      replaceOnce("    if(!res||Number(res.bytes)!==offset||String(res.sha256||'').toLowerCase()!==sha)", "    if(!res||Number(res.bytes)!==offset) /* mutation: digest match not checked */")),
  },
  {
    id: 'M4', name: 'storage layer stops being atomic (op by op, no rollback)',
    target: 'E1', guard: 'a failure mid-import rolls back and leaves nothing partial',
    backendOpts: { atomicMode: 'naive' },
  },
  {
    id: 'M68', name: 'commission is paid on frozen debts again (B2)',
    target: 'T1', guard: 'commission is not paid on a blacklisted customer\'s money',
    transform: replaceOnce(
      "  const paidInvs = filtInvs.filter(i=>!isBl(i.clientId));",
      "  const paidInvs = filtInvs;"),
  },
  {
    id: 'M69', name: 'invoices with no delegate are dropped from the report again (B3)',
    target: 'T2', guard: 'the delegate report shows invoices with no delegate instead of dropping them',
    transform: replaceOnce(
      "    if(uInvs.length || uRets.length){",
      "    if(false){"),
  },
  {
    id: 'M70', name: 'the CSV toast prints the returned object again (F5)',
    target: 'T3', guard: 'the CSV export reports the real file path, and never reports success without a digest',
    transform: replaceOnce(
      "    const savedPath = saved.path || '';",
      "    const savedPath = saved;"),
  },
  {
    id: 'M71', name: 'an emptied company name keeps the old one (F10)',
    target: 'T4', guard: 'a settings field can be cleared, and clearing the commission rate does not silently become 3',
    transform: replaceOnce(
      "  C.settings.company    = document.getElementById('setCompany').value.trim();",
      "  C.settings.company    = document.getElementById('setCompany').value.trim() || C.settings.company;"),
  },
  {
    id: 'M63', name: 'the repair deletes the corrupt rows without exporting them first (A2)',
    target: 'Z1', guard: 'a store where every row is corrupt is repaired by exporting then deleting, and backups resume',
    transform: replaceOnce(
      "    const saved=await invoke('save_file_dialog',{filename, content:JSON.stringify(payload,null,2)});",
      "    const saved={path:'x',sha256:'0'.repeat(64)};"),
  },
  {
    id: 'M64', name: 'clear-all goes back to parsed rows, so unreadable ones survive (A5.2)',
    target: 'Z2', guard: 'clear-all deletes unreadable rows, including in an unknown store',
    transform: replaceOnce(
      "    const rows=await _rawRows(st);\n    rows.forEach(r=>ops.push({op:'delete',store:st,key:r.id}));",
      "    const rows=await idbAll(st);\n    rows.forEach(r=>ops.push({op:'delete',store:st,key:r.id}));"),
  },
  {
    id: 'M65', name: 'the clear confirmation stops naming the unknown stores (A5.3)',
    target: 'Z3', guard: 'the clear confirmation names the unknown stores it will wipe',
    transform: replaceOnce(
      "  const _unknownTxt=_unknown.length?('\\n\\nسيُمسح كذلك (مخازن غير معروفة للواجهة): '+_unknown.join('، ')):'';",
      "  const _unknownTxt='';"),
  },
  {
    id: 'M66', name: 'the draft is restored without asking (A4)',
    target: 'Z5', guard: 'an old draft is offered, not forced, and the newer copy wins',
    transform: replaceOnce(
      "    const _restoreDraft=confirm('📋 توجد مسودة فاتورة غير محفوظة من: '+when+'\\n\\nهل تريد استعادتها إلى شاشة الفاتورة؟');",
      ""),
  },
  {
    id: 'M58', name: 'clearDraft no longer cancels the pending draft write (A4a)',
    target: 'Y5', guard: 'a draft written just before a save does not come back as a draft',
    transform: replaceOnce(
      "  _draftGen++;                                    // A4a: أي كتابة مؤجلة معلّقة تُلغى\n  if(_draftTimer){ clearTimeout(_draftTimer); _draftTimer=null; }\n",
      ""),
  },
  {
    // القرار القديم (المسودة لا تسافر) ألغاه المالك: النسخة تحمل كل شيء. الدفعة الآن هي أن الاستعادة
    // تُسقط المسودة الموجودة في الملف، فيبقى الحارس Y6 قائمًا على القاعدة الجديدة.
    id: 'M59', name: 'a restore quietly skips the draft the file carries (A4b, the carry-everything rule)',
    target: 'Y6', guard: 'the restore brings the draft back',
    transform: replaceOnce(
      "        check(st,data.extraStores[st]); extra[st]=data.extraStores[st];",
      "        if(st==='drafts') continue; check(st,data.extraStores[st]); extra[st]=data.extraStores[st];"),
  },
  {
    id: 'M60', name: 'the similar-name rejection message is dropped (owner note 22)',
    target: 'Y7', guard: 'the visible message is the similar-name rejection',
    transform: replaceOnce(
      "return showToast('❌ '+clientSimilarError(_sim22)+' — اضغط «فتح العميل الآخر»');",
      "return;"),
  },
  {
    id: 'M61', name: 'a taken id is refused instead of walked past (A6b)',
    target: 'Y8', guard: 'an id taken in the database but missing from memory does not block the save',
    transform: replaceOnce(
      "      let hops=0;\n      while(await idbGet(store,id)){\n        id++;\n        if(++hops>100000){ showToast('🚫 تعذّر إيجاد رقم حر في '+label+' — أعد فتح البرنامج'); return null; }\n      }",
      "      if(await idbGet(store,id)){ showToast('🚫 الرقم '+id+' مستخدم بالفعل في '+label+' — لم يُحفظ شيء'); return null; }"),
  },
  {
    id: 'M62', name: 'the unreadable-row warning overwrites the read-back failure again (A3.1)',
    target: 'Y9', guard: 'a read-back failure and an unreadable row are both reported, neither overwrites the other',
    transform: replaceOnce(
      "      ab.lastError=[ab.lastError,",
      "      ab.lastError=['' ,"),
  },
  {
    id: 'M55', name: 'a single unreadable row blocks every backup again (F3)',
    target: 'Y1', guard: 'one unreadable row no longer stops every automatic backup',
    transform: replaceOnce(
      "      if(raw>0 && counts[st]===0) badCounts.push(st+' (قراءة فاضية — '+raw+' صف في القاعدة)');\n      else if(raw!==counts[st]) unreadable.push(st+' ('+(raw-counts[st])+' غير مقروء)');",
      "      if(raw!==counts[st]) badCounts.push(st+' (مختلف)');"),
  },
  {
    id: 'M56', name: 'the draft is only kept in localStorage again (E30)',
    target: 'Y3', guard: 'the invoice draft survives losing localStorage',
    transform: replaceOnce(
      "    localStorage.setItem('rosettaDraft',JSON.stringify(draft));\n    _draftToDb(draft);",
      "    localStorage.setItem('rosettaDraft',JSON.stringify(draft));"),
  },
  {
    id: 'M57', name: 'clear-all leaves the draft behind again (F11)',
    target: 'Y4', guard: 'clear-all removes the invoice draft so a deleted customer does not come back',
    transform: replaceOnce(
      "  ops.push({op:'delete',store:DRAFT_STORE,key:'current'});",
      "  /* mutation: the draft survives the clear */"),
  },
  {
    id: 'M53', name: 'the attribute is written twice again (B1)',
    target: 'R7', guard: 'the Rust source has no duplicate attributes and no identifier from the other function',
    rustBreak: ['main', '#[tauri::command]\nfn kv_count(', '#[tauri::command]\n#[tauri::command]\nfn kv_count('],
  },
  {
    id: 'M54', name: 'the auto-backup guard reads the other function\'s variable again (B2)',
    target: 'R7', guard: 'the Rust source has no duplicate attributes and no identifier from the other function',
    rustBreak: ['main', '    valid_date_parts(date)\n}', '    valid_date_parts(&stamp[..10])\n}'],
  },
  {
    id: 'M50', name: 'the edit builds a fresh record again (blacklist flag lost)',
    target: 'X2', guard: 'editing a blacklisted client keeps the blacklist flag and its reason',
    transform: replaceOnce(
      "    const rec=Object.assign({}, old, fields, {id, name});",
      "    const rec=Object.assign({}, fields, {id, name});"),
  },
  {
    id: 'M51', name: 'the new number comes from the settings counter again',
    target: 'X4', guard: 'a reset counter does not overwrite an existing record',
    transform: replaceOnce(
      "      id=list.reduce((m,r)=>Math.max(m, Number(r&&r.id)||0),0)+1;",
      "      id=Number(C.settings.nextClId++)||1;"),
  },
  {
    id: 'M52', name: 'the save is unlocked again (a double press writes twice)',
    target: 'X1', guard: 'a double press on save creates one record, not two',
    transform: replaceOnce(
      "  if(!_lockSave()) return null;\n  try{",
      "  try{"),
  },
  {
    id: 'M47', name: 'old backups are deleted without reading the new one back (E27 undone)',
    target: 'S3', guard: 'no old backup is deleted until the new one has been read back (E27)',
    transform: replaceOnce(
      "    if(!verifiedNew){ await idbPutSettings(C.settings); return {status:'ok',filename,removed:0,dir,unverified:true,error:ab.lastError}; }\n",
      ""),
  },
  {
    id: 'M44', name: 'the file is never compacted (the wasted pages stay forever)',
    target: 'V1', guard: 'the database is optimised, compacted when it pays off, and checked for integrity',
    backendOpts: { maintenanceMode: 'none' },
  },
  {
    id: 'M45', name: 'startup skips the integrity check',
    target: 'R5', guard: 'the database is optimised, compacted when it pays off, and checked at startup',
    rustBreak: ['main', 'check(conn)?;', '// mutation: no integrity check'], // 1.3.35: single quick_check lives in startup_sequence
  },
  {
    id: 'M46', name: 'the exit path only checkpoints again (no optimize, no compaction)',
    target: 'R5', guard: 'the database is optimised, compacted when it pays off, and checked at startup',
    rustBreak: ['main', 'maintenance_on_exit(&conn);', 'let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");'],
  },
  {
    id: 'M40', name: 'the backup commands trust any folder the interface sends',
    target: 'U1', guard: 'only the default or the picked folder is accepted, and nothing is overwritten',
    backendOpts: { dirValidation: 'legacy' }, dropBackend: true,
  },
  {
    id: 'M41', name: 'the Documents folder is hand-built from USERPROFILE again',
    target: 'R4', guard: 'the backup folder comes from the OS known folder and the commands accept only allowed folders',
    rustBreak: ['main', 'let base = dirs::document_dir()', 'let base = std::env::var("USERPROFILE").ok().map(std::path::PathBuf::from)'],
  },
  {
    id: 'M42', name: 'an existing backup file is overwritten again',
    target: 'R4', guard: 'the backup folder comes from the OS known folder and the commands accept only allowed folders',
    rustBreak: ['main', '    if final_path.exists() {\n        return Err(format!("يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}", filename));\n    }\n', ''],
  },
  {
    id: 'M43', name: 'the picked folder is no longer kept in Rust state',
    target: 'R4', guard: 'the backup folder comes from the OS known folder and the commands accept only allowed folders',
    // re-anchored for R-023: the launch line now carries the folder restored from settings, and the mutation
    // removes the state entirely - the old anchor named the very `None` this cut replaced.
    rustBreak: ['main', '            app.manage(BackupDir(Mutex::new(restored_backup_dir)));', '            // mutation: no backup folder state'],
  },
  {
    id: 'M35', name: 'the moved database is opened without checking the copy',
    target: 'Q10', guard: 'a copy that does not verify stops startup and names both paths',
    policyBreak: ["  const verifyCopy = o.verifyCopy || (() => true);\n\n  // the local file wins", "  const verifyCopy = () => true;\n\n  // the local file wins"],
  },
  {
    id: 'M36', name: 'the copy runs again even when a Local database already exists',
    target: 'Q8', guard: 'when both exist the Local file is used and nothing is copied over it',
    policyBreak: ["  if (o.localExists) return { action: 'used-local', path: local, copied: false };", "  if (o.localExists && !o.roamingExists) return { action: 'used-local', path: local, copied: false };"],
  },
  {
    id: 'M37', name: 'the database goes back to the roaming folder',
    target: 'R3', guard: 'the database lives in Local, moves once, and WAL is folded in on exit',
    rustBreak: ['main', 'app.path().app_local_data_dir()', 'app.path().app_data_dir()'],
  },
  {
    id: 'M38', name: 'the move runs on every launch, overwriting the local database',
    target: 'R3', guard: 'the database lives in Local, moves once, and WAL is folded in on exit',
    rustBreak: ['main', 'if !db_path.exists() {', 'if true {'],
  },
  {
    id: 'M39', name: 'the README tells the user to copy the live file again',
    target: 'R3', guard: 'the database lives in Local, moves once, and WAL is folded in on exit',
    rustBreak: ['readme', '**للنسخ الاحتياطي**: استخدم التصدير من داخل البرنامج، أو انسخ الملف بعد إغلاق البرنامج تمامًا.', 'هذا الملف هو نسخة بياناتك الكاملة — يمكن نسخه احتياطياً مباشرة.'],
  },
  {
    id: 'M31', name: 'the single-instance lock is gone (a second launch opens the same database)',
    target: 'R2', guard: 'one process per database: single-instance lock plus a wait instead of an instant failure',
    rustBreak: ['cargo', 'tauri-plugin-single-instance = "2"   # E20: نافذة واحدة، فمافيش عمليتين على نفس القاعدة\n', ''],
  },
  {
    id: 'M32', name: 'the plugin is a dependency but is never registered',
    target: 'R2', guard: 'one process per database: single-instance lock plus a wait instead of an instant failure',
    rustBreak: ['main', '        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {', '        // mutation: the single-instance plugin is never registered\n        .plugin(tauri::Builder::default()) //'],
  },
  {
    id: 'M33', name: 'the connection fails instantly again when the database is busy',
    target: 'R2', guard: 'one process per database: single-instance lock plus a wait instead of an instant failure',
    rustBreak: ['main', 'if let Err(e) = conn.busy_timeout(std::time::Duration::from_secs(5)) {', 'if let Err(e) = Ok::<(), String>(()) {'],
  },
  {
    id: 'M34', name: 'the startup path panics again on a failure it could report',
    target: 'R1', guard: 'the startup path no longer panics on a failure it can report',
    rustBreak: ['main', '.unwrap_or_else(|e| fail_startup(&std::env::temp_dir(), &format!("تعذّر تشغيل التطبيق: {}", e)));', '.expect("حدث خطأ أثناء تشغيل التطبيق");'],
  },
  {
    id: 'M29', name: 'the pre-migration copy is trusted without reading it back',
    target: 'Q5', guard: 'a copy that does not verify stops the upgrade and names the copy',
    policyBreak: ["  const verifyCopy = o.verifyCopy || (() => true);\n  const v = o.userVersion;", "  const verifyCopy = () => true;\n  const v = o.userVersion;"],
  },
  {
    id: 'M30', name: 'a failed migration step is swallowed and the version moves on',
    target: 'Q6', guard: 'a failing step stops there and points at the pre-upgrade copy',
    policyBreak: ["      runStep(s.sql);\n    } catch (e) {", "      try { runStep(s.sql); } catch (e) { /* mutation: step failure swallowed */ }\n    } catch (e) {"],
  },
  {
    id: 'M5', name: 'balance rebuild ignores customer adjustments',
    target: 'A2', guard: 'per-client balances include returns and adjustments',
    transform: replaceOnce(
      "const allAdjs = idb.objectStoreNames.contains('adjustments') ? await idbAll('adjustments') : [];",
      'const allAdjs = []; /* mutation: adjustments ignored */'),
  },
  {
    id: 'M72', name: 'the dashboard never names the credit total (credits stay invisible)',
    target: 'T5', guard: 'the dashboard names the total credit owed to customers',
    transform: replaceOnce(
      '  { const cr=totalCredit(); const el=document.getElementById(\'dCreditNote\'); if(el) el.textContent = cr>0 ? (\'💠 \'+fmt(cr)+\' ج دائنة للعملاء (فلوس عليك ترجّعها)\') : \'\'; }',
      '  /* mutation: the credit total is not shown anywhere */'),
  },
  {
    id: 'M73', name: 'a credit balance is coloured like a settled one (remCls back to two states)',
    target: 'T5', guard: 'a credit is blue, not the green of a settled balance',
    transform: replaceOnce(
      'function remCls(rem){ const v=n2(rem); return v>0?\'var(--red)\':v<0?\'var(--blue)\':\'var(--gb)\'; }',
      'function remCls(rem){ const v=n2(rem); return v>0?\'var(--red)\':\'var(--gb)\'; }'),
  },
  {
    id: 'M74', name: 'the printed customer list copies the screen rows again (buttons, extra cell)',
    target: 'T6', guard: 'the printed customer list has no buttons and one cell per header',
    transform: replaceOnce(
      '<tbody>${rows}</tbody></table>`);',
      '<tbody>${document.getElementById(\'clTbody\').innerHTML}</tbody></table>`);'),
  },
  {
    id: 'M75', name: 'the header row is not repeated on page two of a print',
    target: 'T7', guard: 'thead repeats on every printed page',
    transform: replaceOnce(
      `
  thead{display:table-header-group}
`,
      `
  /* mutation: headers are not repeated */
`),
  },
  {
    id: 'M76', name: 'the print overlay cannot be closed with Esc',
    target: 'T8', guard: 'Esc closes the overlay',
    transform: replaceOnce(
      `  window.__printEsc = ev => { if(ev.key==='Escape'){ closePrint(); } };
  document.addEventListener('keydown', window.__printEsc);`,
      '  window.__printEsc = null;'),
  },
  {
    id: 'M77', name: 'a failed print render leaves the full-screen overlay in place',
    target: 'T8', guard: 'a failed render removes the overlay (screen is not blocked)',
    transform: replaceOnce(
      '  } catch(e){ closePrint(); showToast(\'❌ تعذّر تجهيز نافذة الطباعة: \'+(e&&e.message||e)); }',
      '  } catch(e){ showToast(\'❌ تعذّر تجهيز نافذة الطباعة: \'+(e&&e.message||e)); }'),
  },
  {
    id: 'M78', name: 'the last-invoice report shows the auto invoice number instead of the manual one',
    target: 'T9', guard: 'manual invoice number shown, auto number never',
    transform: replaceOnce(
      "_refOf(inv)?esc(_refOf(inv)):'—'",
      "inv?esc(inv.num):'—'"),
  },
  {
    id: 'M79', name: 'the printed return shows the live balance instead of the stored one',
    target: 'T10', guard: 'the printed return shows the stored number, not a live one',
    transform: replaceOnce(
      '<b>${ret.clientBalanceAfter===undefined||ret.clientBalanceAfter===null ? \'—\' : fmt(ret.clientBalanceAfter)+\' جنيه\'}</b>',
      '<b>${fmt(clRemain(ret.clientId))+\' جنيه\'}</b>'),
  },
  {
    id: 'M80', name: 'the print document fetches its font from the internet again',
    target: 'T11', guard: 'no external URL survives in the print document',
    transform: replaceOnce(
      '\\n  src:url(fonts/cairo-latin.woff2) format(\'woff2\');',
      '\\n  src:url(https://fonts.gstatic.com/s/cairo/v31/x.woff2) format(\'woff2\');'),
  },
  {
    id: 'M81', name: 'the financier delete goes back to row-by-row deletes (an interruption orphans rows)',
    target: 'T12', guard: 'nothing was deleted when the transaction failed',
    transform: replaceOnce(
      `    const ops=[_trashPutOp('financier',fin,_now),{op:'delete',store:'financiers',key:String(id)}];
    FIN.transactions.filter(t=>String(t.finId)===String(id)).forEach(t=>{ ops.push(_trashPutOp('finTx',t,_now)); ops.push({op:'delete',store:'finTransactions',key:t.id}); });
    FIN.settlements.filter(s=>String(s.finId)===String(id)).forEach(s=>{ ops.push(_trashPutOp('finSettlement',s,_now)); ops.push({op:'delete',store:'finSettlements',key:s.id}); });
    await idbAtomicSingle(ops,'حذف ممول لسلة المحذوفات');`,
      `    await idbDel('financiers',id);
    for(const t of FIN.transactions.filter(t=>t.finId===id)) await idbDel('finTransactions',t.id);
    for(const s of FIN.settlements.filter(s=>s.finId===id)) await idbDel('finSettlements',s.id);`),
  },
  {
    id: 'M82', name: 'the salawat writes into the shared toast and wipes a warning',
    target: 'T13', guard: 'the salawat did not push a second toast',
    transform: replaceOnce(
      '    el.textContent=\'🌙 اللهم صلِّ على سيدنا محمد ﷺ\';',
      '    showToast(\'🌙 اللهم صلِّ على سيدنا محمد ﷺ\');'),
  },
  {
    id: 'M83', name: 'the form keeps the deleted client, so the next save recreates him',
    target: 'T14', guard: 'the edit id is cleared (a later save cannot recreate the client)',
    transform: replaceOnce(
      '  if(parseInt(document.getElementById(\'clEditId\')?.value)===Number(id)) clearCl();',
      '  /* mutation: the form keeps the deleted client */'),
  },
  {
    id: 'M84', name: 'the database lock panics again on a poisoned lock',
    target: 'T15', guard: 'no lock().unwrap() remains',
    rustBreak: ['main', `fn kv_get(state: State<DbState>, store: String, id: String) -> Result<Option<String>, String> {
    let conn = state
        .0
        .lock()
        .map_err(|e| format!("تعذّر الوصول إلى قاعدة البيانات: {}", e))?;`, `fn kv_get(state: State<DbState>, store: String, id: String) -> Result<Option<String>, String> {
    let conn = state.0.lock().unwrap();`],
  },
  {
    id: 'M85', name: 'the company-name hint is removed (an empty name prints nothing, silently)',
    target: 'T16', guard: 'the hint says an empty name is saved empty',
    transform: replaceOnce(
      '<div style="font-size:.7rem;color:var(--td);margin-top:3px">لو سِبته فاضي، هيُحفظ فاضي ومش هيظهر أي اسم على المستندات المطبوعة.</div>',
      ''),
  },
  {
    id: 'M86', name: 'the page version drifts from the version the installer and Rust use',
    target: 'T17', guard: 'the installer config carries the same version',
    // the anchor is the current version, read from the file under test: pinning a literal version
    // made this mutation die with "anchor found 0 times" the first time the version moved
    transform: text => {
      const m = text.match(/const APP_VERSION = '[0-9.]+';/);
      if (!m) throw new Error('no APP_VERSION line to drift');
      return text.replace(m[0], "const APP_VERSION = '9.9.9';");
    },
  },

  {
    id: 'M87', name: 'the print target is not refreshed when an invoice is saved (prints the old one)',
    target: 'T18', guard: 'the printed invoice carries its own number',
    transform: replaceOnce(
      "    _lastSavedInv=newInv;",
      "    /* mutation: the print target is not updated */"),
  },

  {
    id: 'M88', name: 'the reports go back to deducting the whole return, refund included (readings disagree)',
    target: 'T82', guard: 'opening plus the December movements equals the closing figure on the same row',
    transform: replaceOnce(
      "    m.returns = n2(m.returns + retNet(r));",
      "    m.returns = n2(m.returns + n2(r.total));"),
  },
  {
    id: 'M89', name: 'the return is saved without the cash amount handed back',
    target: 'T19', guard: 'the return stored the cash amount handed back',
    transform: replaceOnce(
      "      items, total, cashRefunded, reason,",
      "      items, total, reason,"),
  },
  {
    id: 'M90', name: 'a cash refund larger than the return is accepted instead of refused',
    target: 'T19', guard: 'a cash refund above the return total is refused',
    transform: replaceOnce(
      "if(n2(cashRaw)>total) return showAlert('retAlert','ae',",
      "if(false) return showAlert('retAlert','ae',"),
  },


  {
    id: 'M91', name: 'an upward adjustment is treated as a deduction (the direction is ignored)',
    target: 'T20', guard: 'an increase raises the balance by its amount',
    transform: replaceOnce(
      "function adjNet(a){ const v=n2(a.amount); return a && a.kind==='increase' ? n2(-v) : v; }",
      "function adjNet(a){ return n2(a.amount); }"),
  },
  {
    id: 'M92', name: 'an adjustment is saved with no reason again',
    target: 'T20', guard: 'an adjustment with no reason is refused',
    transform: replaceOnce(
      "if(reason.length<3) return showToast(",
      "if(false) return showToast("),
  },

  {
    id: 'M93', name: 'the shared fresh-balance aggregation rebuilds with the full return total and writes it into the balances',
    target: 'T21', guard: 'the boot health check does not change the balance',
    transform: replaceOnce(
      "counts.returns++;\n    if(!_dated(ret)) return _;\n    const b=ensure(ret.clientId);\n    b.returns=n2(b.returns+retNet(ret));",
      "counts.returns++;\n    if(!_dated(ret)) return _;\n    const b=ensure(ret.clientId);\n    b.returns=n2(b.returns+n2(ret.total));"),
  },
  {
    id: 'M94', name: 'opening a return leaves the cash field empty, so re-saving zeroes the refund',
    target: 'T21', guard: 're-saving an unchanged return keeps the cash refund',
    transform: replaceOnce(
      "const cashEl=document.getElementById('retCash'); if(cashEl) cashEl.value = String(n2(ret.cashRefunded||0));",
      "/* mutation: the cash field is not filled from the record */"),
  },
  {
    id: 'M95', name: 'a missing direction reads as an increase (every old adjustment flips)',
    target: 'T22', guard: 'an old row with no direction subtracts its amount',
    transform: replaceOnce(
      "return a && a.kind==='increase' ? n2(-v) : v; }",
      "return a && a.kind==='deduct' ? v : n2(-v); }"),
  },

  {
    id: 'M96', name: 'the detailed statement map drops the cash refund again (every line deducts in full)',
    target: 'T23', guard: 'the detailed statement closes on the same balance as clRemain',
    transform: replaceOnce(
      "total:r.total,cashRefunded:n2(r.cashRefunded||0),reason:r.reason",
      "total:r.total,reason:r.reason"),
  },
  {
    id: 'M97', name: 'the detailed statement map drops the adjustment direction (an increase deducts)',
    target: 'T24', guard: 'the detailed statement closes on clRemain',
    transform: replaceOnce(
      "amount:a.amount,kind:(a.kind==='increase'?'increase':'deduct'),reason:a.reason",
      "amount:a.amount,reason:a.reason"),
  },

  {
    id: 'M98', name: 'an invoice with no item lines posts no debit again (the statement tells the customer he is in credit)',
    target: 'T25', guard: 'the detailed statement closes on clRemain (not on minus the payment)',
    transform: replaceOnce(
      "} else if(n2(tx.net)!==0){",
      "} else if(false){"),
  },

  {
    id: 'M99', name: 'the itemised return puts its gross in the credit column again (column and footer disagree with the closing)',
    target: 'T23', guard: 'the credit column adds up to the footer credit',
    transform: replaceOnce(
      "            <td class=\"stm-cr\">${fmt(_lineDeduct)}</td>",
      "            <td class=\"stm-cr\">${fmt(it.total)}</td>"),
  },
  {
    id: 'M100', name: 'a return with no item lines posts nothing again',
    target: 'T25', guard: 'the detailed statement closes on clRemain (not on minus the payment)',
    transform: replaceOnce(
      "      if(!tx.items.length){",
      "      if(false){"),
  },

  {
    id: 'M101', name: 'the detailed statement posts a debit one pound off (a reader disagrees with clRemain)',
    target: 'T27', guard: 'every reader of the current balance agrees with clRemain',
    transform: replaceOnce(
      "balance=n2(balance+n2(it.total)); totalDr=n2(totalDr+n2(it.total));",
      "balance=n2(balance+n2(it.total)+1); totalDr=n2(totalDr+n2(it.total)+1);"),
  },
  {
    id: 'M102', name: 'the summary statement closes on net sales instead of debit minus credit',
    target: 'T27', guard: 'every reader of the current balance agrees with clRemain',
    transform: replaceOnce(
      "const ledgerClose = n2(ledgerDr - ledgerCr);",
      "const ledgerClose = n2(netSales);"),
  },

  {
    id: 'M103', name: 'the clients list draws the balance with the opposite sign (a reader shows -650 for 650)',
    target: 'T27', guard: 'every reader of the current balance equals clRemain (numeric, signed)',
    transform: replaceOnce(
      "const rem=clRemain(cl.id), dl=C.delegates.find(d=>d.id===cl.delegateId);",
      "const rem=n2(-clRemain(cl.id)), dl=C.delegates.find(d=>d.id===cl.delegateId);"),
  },

  {
    id: 'M104', name: 'the debt tile counts blacklisted customers again (their frozen debt is promised money)',
    target: 'T27', guard: 'the debt tile equals the sum of the positive balances',
    transform: replaceOnce(
      "    if (cl?.blacklisted) return; // ✅ مستبعد من الإجمالي — رصيده محفوظ بدقة لكن غير محسوب ضمن المديونيات المتوقع تحصيلها",
      "    /* mutation: blacklisted customers are counted in the debt total */"),
  },
  {
    id: 'M105', name: 'the return save writes a zero balance snapshot (a reprint of an old return shows 0)',
    target: 'T27', guard: 'the return snapshot holds the balance at save time (550), written by the save',
    transform: replaceOnce(
      // re-anchored for 1.1.76: R-043 made the snapshot the balance after this return's own deduction
      "      retObj.clientBalanceAfter=n2(clRemain(clId)-_retDeduct);",
      "      retObj.clientBalanceAfter=0; /* mutation: the save writes a zero snapshot */"),
  },
  {
    id: 'M106', name: 'the customers report footer adds one pound to the sales column (the total column still agrees)',
    target: 'T27', guard: 'every footer column equals the sum of its rows',
    // anchor shortened with R-051: the footer gained the cash-refunded and gross-adjustment columns, so a
    // prefix that ran past the returns column stopped matching. This prefix is unique to the customers report
    // footer and still covers the sales cell the mutation moves.
    transform: replaceOnce(
      "<td>${fmt(gOpen)}</td><td>${fmt(gSales)}</td><td style=\"color:var(--org)\">${fmt(gRet)}</td>",
      "<td>${fmt(gOpen)}</td><td>${fmt(n2(gSales+1))}</td><td style=\"color:var(--org)\">${fmt(gRet)}</td>"),
  },
  {
    id: 'M107', name: 'the exported CSV writes a remain nine pounds off the stored invoice',
    target: 'T27', guard: 'the CSV remain column carries the invoice\'s own stored remain',
    transform: replaceOnce(
      "i.net,i.paid,i.remain,",
      "i.net,i.paid,n2(i.remain+9),"),
  },
  {
    id: 'M108', name: 'the clients list sorts the balance ascending while the control says highest first',
    target: 'T27', guard: 'the clients list sorts by balance, highest first (a sequence, not a figure)',
    transform: replaceOnce(
      "if(sortBy==='debt')  list.sort((a,b)=>clRemain(b.id)-clRemain(a.id));",
      "if(sortBy==='debt')  list.sort((a,b)=>clRemain(a.id)-clRemain(b.id));"),
  },
  {
    id: 'M109', name: 'the debt tile reads seven pounds high',
    target: 'T27', guard: 'the debt tile equals the sum of the positive balances',
    transform: replaceOnce(
      "    if (cl?.blacklisted) return; // ✅ مستبعد من الإجمالي — رصيده محفوظ بدقة لكن غير محسوب ضمن المديونيات المتوقع تحصيلها\n    const r = clRemain(cid); if (r > 0) d = n2(d + r);",
      "    if (cl?.blacklisted) return; // ✅ مستبعد من الإجمالي — رصيده محفوظ بدقة لكن غير محسوب ضمن المديونيات المتوقع تحصيلها\n    const r = clRemain(cid); if (r > 0) d = n2(d + r + 7); /* mutation: the tile is seven pounds high */"),
  },
  {
    id: 'M110', name: 'the credit note shows the customers\' credit as a negative figure (the sign flips on the dashboard)',
    target: 'T27', guard: 'the credit note equals the sum of the negative balances',
    transform: replaceOnce(
      "('💠 '+fmt(cr)+' ج دائنة للعملاء",
      "('💠 '+fmt(n2(-cr))+' ج دائنة للعملاء"),
  },

  {
    id: 'M111', name: 'the aging total nets out the customers in credit again (the bands are right, the figure under them is short)',
    target: 'T28', guard: 'the four bands add up to the debt card (AC-12)',
    transform: replaceOnce(
      "const total=n2(aging.reduce((s,a)=>s+a.val,0));",
      "const total=n2(n2(aging.reduce((s,a)=>s+a.val,0))-totalCredit()); /* mutation: the total nets out the credits */"),
  },
  {
    id: 'M113', name: 'the AC-12 defect restored: a customer in credit is subtracted inside the first band and the band is clamped at zero',
    target: 'T28', guard: 'the four bands add up to the debt card (AC-12)',
    transform: replaceOnce(
      "      const rem=clRemain(cid); if(!(rem>0)) return;",
      "      const rem=clRemain(cid); if(rem===0) return;\n      bk[0]=n2(Math.max(0,n2(bk[0]+rem))); return; /* mutation: credits subtract inside a band, then clamp */"),
  },

  {
    id: 'M114', name: 'the invoice export recomputes the remain (net minus paid) instead of carrying the stored one',
    target: 'T27', guard: 'the CSV remain column carries the invoice\'s own stored remain',
    transform: replaceOnce(
      "i.net,i.paid,i.remain,",
      "i.net,i.paid,n2(i.net-i.paid),"),
  },
  {
    id: 'M115', name: 'the adjustment form projects the balance without the direction (an increase previews as a deduct)',
    target: 'T27', guard: 'the adjustment form projects an increase upward',
    transform: replaceOnce(
      "document.getElementById('adjAfterBal').value = fmt(clRemain(parseInt(document.getElementById('adjClId').value)||0) - ((document.getElementById('adjKind')||{}).value==='increase' ? -n2(parseFloat(document.getElementById('adjAmount').value)||0) : n2(parseFloat(document.getElementById('adjAmount').value)||0)));",
      "document.getElementById('adjAfterBal').value = fmt(clRemain(parseInt(document.getElementById('adjClId').value)||0) - n2(parseFloat(document.getElementById('adjAmount').value)||0));"),
  },
  {
    id: 'M116', name: 'the return form shows the balance before the return in the after-return line',
    target: 'T27', guard: 'and the balance after it (2 x 100 with 50 handed back deducts 150)',
    transform: replaceOnce(
      "document.getElementById('retClAfter').textContent=fmt(after)+' جنيه';",
      "document.getElementById('retClAfter').textContent=fmt(before)+' جنيه';"),
  },
  {
    id: 'M117', name: 'the returns export writes a total one pound off the record',
    target: 'T27', guard: 'it carries the return total, the cash handed back and the snapshot',
    transform: replaceOnce(
      "r.total,r.reason||''",
      "n2(r.total+1),r.reason||''"),
  },
  {
    id: 'M118', name: 'the delegate report footer adds one pound to the commission column',
    target: 'T27', guard: 'every footer column equals the sum of its rows',
    transform: replaceOnce(
      "<td style=\"color:var(--gold)\">${fmt(gComm)}</td></tr></tfoot>",
      "<td style=\"color:var(--gold)\">${fmt(n2(gComm+1))}</td></tr></tfoot>"),
  },
  {
    id: 'M119', name: 'the returns report footer adds one pound to its total',
    target: 'T27', guard: 'every footer column equals the sum of its rows',
    transform: replaceOnce(
      "<td colspan=\"5\">الإجمالي (${filt.length} مرتجع)</td><td style=\"color:var(--red);font-size:13pt\">${fmt(total)}</td>",
      "<td colspan=\"5\">الإجمالي (${filt.length} مرتجع)</td><td style=\"color:var(--red);font-size:13pt\">${fmt(n2(total+1))}</td>"),
  },
  {
    id: 'M120', name: 'deleting an adjustment no longer puts the amount back into the balance',
    target: 'T27', guard: 'deleting an adjustment moves the balance and putting it back returns it',
    transform: replaceOnce(
      "updateBAL(rec.clientId, 0, 0, 0, n2(-adjNet(rec))); // MB4: التراجع بإشارة النوع نفسه",
      "/* mutation: the balance is not rebuilt when an adjustment is deleted */"),
  },
  {
    id: 'M121', name: 'deleting a return no longer rebuilds the customer balance',
    target: 'T27', guard: 'deleting a return moves the balance and returns it',
    transform: replaceOnce(
      "  await idbDel('returns',String(id));\n  await rebuildClientBAL(ret.clientId);",
      "  await idbDel('returns',String(id));\n  /* mutation: the balance is not rebuilt after a return is deleted */"),
  },


  {
    id: 'M123', name: 'the debt card walks the invoices instead of the balances (a balance with no sales drops out of the tile)',
    target: 'T27', guard: 'the debt tile equals the sum of the positive balances',
    transform: replaceOnce(
      "function totalDebt() {\n  let d = 0;\n  BAL.forEach((b,cid) => {",
      "function totalDebt() {\n  let d = 0;\n  BAL.forEach((b,cid) => {\n    if(!(n2(b.sales)>0)) return; /* mutation: the card walks the invoices */"),
  },

  {
    id: 'M124', name: 'the first band boundary moves from 30 to 29 days (a 30-day debt is chased a band early)',
    target: 'T28', guard: 'each age band equals the documented formula recomputed from the invoices',
    transform: replaceOnce(
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);",
      "const bi=days<=29?0:days<=60?1:days<=90?2:3;"),
  },
  {
    id: 'M125', name: 'the second band boundary moves from 60 to 59 days',
    target: 'T28', guard: 'each age band equals the documented formula recomputed from the invoices',
    transform: replaceOnce(
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);",
      "      const bi=(days===null)?3:(days<=30?0:days<=59?1:days<=90?2:3);"),
  },
  {
    id: 'M126', name: 'the third band boundary moves from 90 to 89 days',
    target: 'T28', guard: 'each age band equals the documented formula recomputed from the invoices',
    transform: replaceOnce(
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);",
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=89?2:3);"),
  },

  {
    id: 'M127', name: 'the first band boundary widens from 30 to 31 days (a 31-day debt is aged a band late)',
    target: 'T28', guard: 'each age band equals the documented formula recomputed from the invoices',
    transform: replaceOnce(
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);",
      "      const bi=(days===null)?3:(days<=31?0:days<=60?1:days<=90?2:3);"),
  },
  {
    id: 'M128', name: 'the second band boundary widens from 60 to 61 days',
    target: 'T28', guard: 'each age band equals the documented formula recomputed from the invoices',
    transform: replaceOnce(
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);",
      "      const bi=(days===null)?3:(days<=30?0:days<=61?1:days<=90?2:3);"),
  },
  {
    id: 'M129', name: 'the third band boundary widens from 90 to 91 days',
    target: 'T28', guard: 'each age band equals the documented formula recomputed from the invoices',
    transform: replaceOnce(
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);",
      "      const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=91?2:3);"),
  },
  {
    id: 'M130', name: 'the return record and its counter are written in two separate writes again',
    target: 'T29', guard: 'a failure inside the transaction leaves no return behind',
    // re-anchored 17 Dec for the counter-row tree: the counter is its own row now, so the two-writes defect is
    // a record write followed by a counter write, neither in the transaction.
    transform: replaceOnce(
      "    const retOps=[..._invCostOps, {store:'returns',op:'put',data:retObj}];\n    if(!isEdit) retOps.push(counterOp('nextRetNum',retNum+1));\n    await idbAtomic(retOps);\n    if(!isEdit) C.settings.nextRetNum=retNum+1;",
      "    await idbPut('returns',retObj);\n    if(!isEdit) await idbPut('counters',{id:'nextRetNum',value:retNum+1});"),
  },
  {
    id: 'M131', name: 'a return number that already exists in the record is reissued',
    target: 'T29', guard: 'a number already in the record is not reissued',
    transform: replaceOnce(
      "    if(!isEdit) retNum = await _freeDocNum('returns','num', retNum);",
      "    if(false) retNum = await _freeDocNum('returns','num', retNum);"),
  },
  {
    id: 'M132', name: 'the detailed statement runs from zero again, with the previous balance shown but not carried',
    target: 'T30', guard: 'the closing figure is the cumulative balance, not the period movement',
    transform: replaceOnce(
      // re-anchored for 1.1.76: the statement's totals gained a difference column
      "  let balance=opening, totalDr=0, totalCrPay=0, totalCrRet=0, totalCrAdj=0, totalCrCash=0, totalCrDiff=0;",
      "  let balance=0, totalDr=0, totalCrPay=0, totalCrRet=0, totalCrAdj=0, totalCrCash=0, totalCrDiff=0;"),
  },
  {
    id: 'M133', name: 'the previous balance counts every movement, including the ones inside the period',
    target: 'T30', guard: 'with no period there is no previous-balance row',
    transform: replaceOnce(
      "  const _preDate = d => (!!from && String(d) < String(from));",
      "  const _preDate = d => true;"),
  },
  {
    id: 'M134', name: 'the closing line calls the cumulative figure a period movement again',
    target: 'T30', guard: 'the final line names the cumulative figure it is showing',
    transform: replaceOnce(
      "= الرصيد التراكمي حتى ${dTxt(to||td())}",
      "= صافي حركة الفترة حتى ${dTxt(to||td())}"),
  },
  {
    id: 'M135', name: 'a failed adjustment is silent again (no catch around the transaction)',
    target: 'T29', guard: 'and the shopkeeper is told the adjustment was not saved',
    transform: replaceOnce(
      "    try{ await idbAtomic(adjOps); }\n" +
      "    catch(err){",
      "    try{ await idbAtomic(adjOps); }\n" +
      "    catch(err){ if(true) throw err;"),
  },
  {
    id: 'M136', name: 'an invoice line with a zero quantity is accepted again - both the row check and the shared validator are disabled, because S-13 now refuses the same document twice',
    target: 'T31', guard: 'a zero quantity is refused',
    // S-13 added the same rule to validateDoc, so removing only the row check left the document refused and the
    // case green: a mutation that no longer removes the rule is not a kill. Both guards go here, which is the
    // state the mutation means to describe - the product accepting a zero-quantity line.
    transform: compose(
      replaceOnce(
        "    if(!(it.qty>0)) return showAlert('invAlert','ae','❌ الكمية يجب أن تكون أكبر من صفر — صحّح السطر: '+(it.prodName||'(بلا اسم)'));",
        "    if(false) return showAlert('invAlert','ae','❌ الكمية يجب أن تكون أكبر من صفر — صحّح السطر: '+(it.prodName||'(بلا اسم)'));"),
      replaceOnce(
        "    if(q===null||!(q>0)) bad('الكمية','الكمية يجب أن تكون أكبر من صفر (بند '+(ix+1)+')');",
        "")),
  },
  {
    id: 'M137', name: 'an invoice line typed free-hand is accepted again',
    target: 'T32', guard: 'a line typed by hand with no product code is refused',
    transform: replaceOnce(
      "    return !it.prodId || !C.products.some(pr=>pr.id===it.prodId);",
      "    return false;"),
  },
  {
    id: 'M138', name: 'the legacy-line exemption is gone: a stored invoice with a prodId 0 line cannot be saved again',
    target: 'T32', guard: 'a legacy invoice saves unchanged without re-pointing its lines',
    transform: replaceOnce(
      "  try{ _kept=await _legacyLinesKept(_editInvId, items); }",
      "  try{ _kept=new Set(); }"),
  },
  {
    id: 'M139', name: 'a blank price saves the line at zero again, with no alert',
    target: 'T31', guard: 'a blank price is refused',
    transform: replaceOnce(
      "    if(it.priceRaw==='') return showAlert('invAlert','ae','❌ السعر فاضي — اكتب السعر (أو صفر لبند مجاني): '+(it.prodName||'(بلا اسم)'));",
      "    if(false) return showAlert('invAlert','ae','❌ السعر فاضي — اكتب السعر (أو صفر لبند مجاني): '+(it.prodName||'(بلا اسم)'));"),
  },
  {
    id: 'M140', name: 'the invoice counter is written before the record, so a failed write burns the number',
    target: 'T33', guard: 'a failed invoice write does not burn the invoice number',
    // rewritten 17 Dec, not re-anchored. The counter moved into its own row, so 'advances in memory before the
    // write' no longer burns anything: the row is authoritative and the transaction rolls it back. The defect as
    // it can now occur is the counter row written first, outside the transaction, which burns the number when
    // the record write fails. T33 reads the row, so this is the mutation it can see.
    transform: replaceOnce(
      "    const ops=[{store:'invoices',op:'put',data:newInv},\n      counterOp('nextInvNum',invNum+1)];\n    await idbAtomic(ops);\n    C.settings.nextInvNum=invNum+1;",
      "    await idbPut('counters',{id:'nextInvNum',value:invNum+1});   /* mutation: the counter is written before the record, outside the transaction */\n    const ops=[{store:'invoices',op:'put',data:newInv}];\n    await idbAtomic(ops);\n    C.settings.nextInvNum=invNum+1;"),
  },
  {
    id: 'M141', name: 'a return larger than what was sold is accepted again',
    target: 'RC6', guard: 'the confirmation names the over-return it found in the file',
    // re-pointed for 1.1.75: R-001 moved the cap out of the save path into _returnCapProblems, so the
    // inline comparison this mutation disabled no longer exists. The defect injected is the same one:
    // the cap finds nothing to refuse, so an over-return saves.
    transform: replaceOnce(
      "function _returnCapProblems(invoices, returns){\n  const problems=[];",
      "function _returnCapProblems(invoices, returns){\n  return [];\n  const problems=[];"),
  },
  {
    id: 'M142', name: 'a failed read of the stored invoice is silent again and the edit is lost',
    target: 'T35', guard: 'the shopkeeper is told the stored invoice could not be read',
    transform: replaceOnce(
      "    showAlert('invAlert','ae','❌ تعذّر قراءة الفاتورة المحفوظة — لم يُحفظ التعديل. أعد المحاولة');",
      "    return;"),
  },
  {
    id: 'M143', name: 'the factory password value is printed on the login screen again',
    target: 'T36', guard: 'no rendered surface contains the factory value',
    transform: replaceOnce(
      "كلمة المرور تُدار من إعدادات البرنامج</div>",
      "كلمة المرور الافتراضية: 1234</div>"),
  },
  {
    id: 'M144', name: 'a factory password value is reinstated as the default again',
    target: 'T36', guard: 'the shipped source carries no password default and no factory constant',
    transform: replaceOnce(
      "    adminUser:'admin', adminPass:'',   // لا قيمة افتراضية: الحالة «لم تُضبط بعد»",
      "    adminUser:'admin', adminPass:'1234',"),
  },
  {
    id: 'M145', name: 'the profits gate is skipped entirely (the figures render without a password)', target: 'T37', guard: 'opening the profits page on an install with no password asks for one',
    // re-anchored 2026-12-17 after the batch fixes moved this line; re-proven, not just re-pointed
    transform: replaceOnce(
      "  if(_pwUnlocked) return true;\n  pwGateOpen(pwProfitIsSet()?'ask':'set');\n  return false;",
      "  return true;"),
  },
  {
    id: 'M146', name: 'an install that already has a password is asked to set one again (nagged)', target: 'T38', guard: 'a set password opens the ask form, without the confirmation field',
    // re-anchored 2026-12-17 after the batch fixes moved this line; re-proven, not just re-pointed
    transform: replaceOnce(
      "  pwGateOpen(pwProfitIsSet()?'ask':'set');",
      "  pwGateOpen('set');"),
  },
  {
    id: 'M147', name: 'any password opens the gate after a change (the old one still works)', target: 'T40', guard: 'the old password is refused at the gate',
    // re-anchored 2026-12-17 after the batch fixes moved this line; re-proven, not just re-pointed
    transform: replaceOnce(
      "  if(!(await pwProfitVerifyAsync(p))){",
      "  if(!String(p)){"),
  },
  {
    id: 'M151', name: 'the completeness assertion is removed: a short file is written without complaint',
    target: 'T42', guard: 'the build refuses instead of returning a short file',
    transform: replaceOnce(
      "    if(missing.length) throw new Error('\u0645\u062e\u0627\u0632\u0646 \u0646\u0627\u0642\u0635\u0629",
      "    if(false && missing.length) throw new Error('\u0645\u062e\u0627\u0632\u0646 \u0646\u0627\u0642\u0635\u0629"),
  },
  {
    id: 'M152', name: "the file's licence row is applied to this device's activation (the false red card)",
    target: 'T43', guard: 'the device keeps its own licence row',
    transform: replaceOnce(
      "    if(_licPlan!=='none') delete extra.license;",
      "    /* mutation: the file licence is applied */"),
  },
  {
    id: 'M153', name: 'an unreadable password hash is treated as usable instead of dropped',
    target: 'T44', guard: 'the unreadable hash is dropped and this device keeps its own',
    transform: replaceOnce(
      "    if(_fileHash && !pwParse(_fileHash)){ _hashPlan='dropped';",
      "    if(false){ _hashPlan='dropped';"),
  },

  {
    id: 'M155', name: 'a restore lets the file draft overwrite the draft in progress on this device', target: 'T46', guard: 'the draft on the device is still the device draft',
    // re-anchored 2026-12-17 after the batch fixes moved this line; re-proven, not just re-pointed
    transform: replaceOnce(
      "    if(_draftPlan==='kept' || !_fileDrafts.length) delete extra.drafts;   // المخزن لا يُلمس: لا حذف ولا كتابة فوق مسودة الجهاز",
      "    /* mutation: the file draft overwrites the draft in progress */"),
  },
  {
    id: 'M156', name: 'the import demands every store, so a backup from before 1.1.41 is rejected as invalid',
    target: 'T47', guard: 'the old file imports without an error',
    // العيب الحقيقي ليس في المخازن الرئيسية (كل ملف قديم يحملها) بل في مطالبة الاستيراد بمخزن أضافه
    // الإصدار الجديد: المسودة. ملف ما قبل 1.1.41 لا يحملها، فيُرفض ظلمًا.
    transform: replaceOnce(
      "    const extra={};",
      "    const extra={}; if(!(data.extraStores&&data.extraStores.drafts)) throw new Error('ملف ناقص: drafts');"),
  },
  {
    id: 'M157', name: 'the import restores only the two whitelisted local keys, so any other key is lost silently',
    target: 'T48', guard: 'both come back after the restore',
    transform: replaceOnce(
      "    _localPlan.apply.forEach(([k,v])=>{ try{ localStorage.setItem(k,v); }catch(e){} });",
      "    _localPlan.apply.filter(([k])=>BACKUP_LOCAL_KEYS.includes(k)).forEach(([k,v])=>{ try{ localStorage.setItem(k,v); }catch(e){} });"),
  },
  {
    id: 'M158', name: 'a local key dropped for shape is not named in the confirmation',
    target: 'T49', guard: 'the confirmation names the dropped key and why',
    transform: compose(
      replaceOnce("+(_localPlan.dropped.length?'\\nمفاتيح محلية لن تُستعاد: '+_localPlan.dropped.join('، '):'')", "+''"),
      replaceOnce("warn('المفتاح المحلي '+k+' ليس JSON صالحًا — لن يُستعاد، وباقي البيانات تُستعاد');", "/* mutation: dropped key unnamed */")),
  },
  {
    id: 'M159', name: 'the file draft is written into the localStorage mirror even when the device draft is kept',
    target: 'T51', guard: 'the mirror also holds the device draft, not the file one',
    transform: (html) => replaceOnce(
      "    if(_draftPlan==='kept' && _devDrafts && _devDrafts.length){",
      "    if(false){")(replaceOnce(
      "      if(typeof _draftPlan!=='undefined' && _draftPlan==='kept'){",
      "      if(false){")(html)),
  },
  // M160 أُزيل: مفتاح الترخيص المحلي يُعاد كتابته من سجل الجهاز في licInit بعد الاستيراد مباشرة،
  // فإسقاط السطر من الخطة لا يُنتج أثرًا يُقاس. السطر باقٍ كطبقة احتياط، لا كحارس له حالة.
  {
    id: 'M161', name: "a LEGACY plain file's password hash is adopted by a device that has none (only complete files apply secrets, owner 2026-12-24)",
    target: 'T45', guard: 'no password is on the device after the import',
    transform: replaceOnce(
      "    const _san=b1SanitizeSettings(data.settings||{},C.settings,_completeFile,{applySecrets:_applySecrets,applyDeviceSettings:_applySecrets});\n    const newSettings=_san.settings;",
      "    const _san=b1SanitizeSettings(data.settings||{},C.settings,_completeFile,{applySecrets:_applySecrets,applyDeviceSettings:_applySecrets});\n    const newSettings=_san.settings;\n    if(_fileHash) newSettings.adminPassHash=_fileHash; /* mutation: legacy file hash adopted */"),
  },
  {
    id: 'M162', name: "the return screen prices the line from today's product price instead of the sale price",
    target: 'T53', guard: "the line is priced at the sale price, not today's product price",
    transform: replaceOnce(
      "    const row=addRetRow(it.prodId, it.prodName||it.name||'', (left>0?left:0), n2(it.price||0), it.itemType||'', inv.id, ix);",
      "    const row=addRetRow(it.prodId, it.prodName||it.name||'', (left>0?left:0), n2((C.products.find(p=>Number(p.id)===Number(it.prodId))||{}).price||0), it.itemType||'', inv.id, ix);"),
  },
  {
    id: 'M163', name: 'the client name is interpolated into the table unescaped again (the F2 injection)',
    target: 'T54', guard: 'no element is created from the name',
    transform: replaceOnce(
      "<td><b>${cl.blacklisted?'🚫 ':''}${esc(cl.name)}</b></td>",
      "<td><b>${cl.blacklisted?'🚫 ':''}${cl.name}</b></td>"),
  },
  {
    id: 'M164', name: 'the product name is interpolated into the products table unescaped again',
    target: 'T54', guard: 'the same holds for a product name',
    transform: replaceOnce(
      "<td><b>${esc(p.name)}</b>${p.notes?",
      "<td><b>${p.name}</b>${p.notes?")
  },
  {
    id: 'M165', name: 'the delegate name goes back into the delegates table unescaped',
    target: 'T57', guard: 'no injected element in the delegates table',
    transform: replaceOnce(
      "<td><b>${esc(dl.name)}</b></td><td>${esc(dl.phone||'—')}</td>",
      "<td><b>${dl.name}</b></td><td>${esc(dl.phone||'—')}</td>"),
  },
  {
    id: 'M166', name: 'the invoice print interpolates the product unit unescaped',
    target: 'T56', guard: 'no document contains an injected element',
    transform: replaceOnce(
      "${esc(it.unit||(C.products.find(p=>acctSameId(p.id,it.prodId))||{}).unit||'—')}",
      "${it.unit||(C.products.find(p=>acctSameId(p.id,it.prodId))||{}).unit||'—'}"),
  },
  {
    id: 'M167', name: 'the clients print interpolates the delegate name unescaped',
    target: 'T56', guard: 'no document contains an injected element',
    transform: replaceOnce(
      "<td>${dl?esc(dl.name):'—'}</td>",
      "<td>${dl?dl.name:'—'}</td>"),
  },
  {
    id: 'M168', name: 'the returns report interpolates the joined product names unescaped',
    target: 'T56', guard: 'no document contains an injected element',
    transform: replaceOnce(
      "${esc((r.items||[]).map(it=>it.prodName).join('، '))}",
      "${(r.items||[]).map(it=>it.prodName).join('، ')}"),
  },
  {
    id: 'M171', name: 'the row warning for a price that differs from the invoice is removed',
    target: 'T59', guard: 'the warning shows when the price differs',
    transform: replaceOnce(
      "        w.style.display='block'; w.textContent='⚠️ السعر مخالف لسعر الفاتورة ('+fmt(orig)+') — سيُسجَّل بالسعر المكتوب';",
      "        /* mutation: no warning */"),
  },
  {
    id: 'M173', name: 'n2 goes back to Math.round(x*100)/100 with a silent zero for non-numbers',
    target: 'T60', guard: '1.005 rounds up to 1.01',
    transform: replaceOnce(
      "  const scaled=Number((Math.abs(x)*100).toPrecision(12));\n  const out=Math.round(scaled)/100;",
      "  const out=Math.round(x*100)/100;"),
  },
  {
    id: 'M174', name: 'the discount percentage is not clamped to 0..100',
    target: 'T61', guard: 'a 150% discount is clamped to 100',
    transform: replaceOnce(
      "  discPct=Math.min(100,Math.max(0,discPct));",
      "  /* mutation: no clamp */"),
  },
  {
    id: 'M175', name: 'the discount is computed on the raw section net instead of a floor of zero',
    target: 'T61', guard: 'a negative section produces zero discount, not a surcharge',
    transform: replaceOnce(
      "  const mgBase=n2(Math.max(0,mgNet));",
      "  const mgBase=n2(mgNet);"),
  },
  {
    id: 'M176', name: 'the discount base goes back into the statement total, so a negative feed net disappears',
    target: 'T62', guard: 'the printed total for feed-100-200-0 is -100',
    transform: replaceOnce(
      "  const mgAfterDisc=n2(mgNet-discVal);",
      "  const mgAfterDisc=n2(mgBase-discVal);"),
  },
  {
    id: 'M178', name: 'the financier card goes back to the last period profit instead of the cumulative accrued',
    target: 'T63', guard: 'the financiers list prints the cumulative accrued profit',
    transform: replaceOnce(
      "  const profitDue = n2(FIN.settlements.filter(s=>String(s.finId)===String(finId)).reduce((sum,s)=>sum+n2(s.profitDue),0));",
      "  const profitDue = lastSettle ? n2(lastSettle.profitDue) : 0;"),
  },
  {
    id: 'M179', name: 'the date window comes back: only payments inside the period are deducted',
    target: 'T64', guard: 'all three payment dates print the same total due 105000',
    transform: replaceOnce(
      "  const unpaid=n2(accruedTotal-s.totalProfitPaid);\n  if(!confirm(",
      "  const unpaid=n2(accruedTotal-n2(finTxOf(finId).filter(t=>t.type==='profit_paid'&&(!periodFrom||t.date>=periodFrom)&&(!periodTo||t.date<=periodTo)).reduce((a,t)=>a+n2(t.amount),0)));\n  if(!confirm("),
  },
  {
    id: 'M180', name: 'the segment start date goes back to toISOString, one day early in Cairo',
    target: 'T64', guard: 'the segment table prints the entered period dates',
    transform: replaceOnce(
      "segments.push({ from:localDate(cursor), to:toDateStr, principal, days:tailDays, months:n2(tailDays/30.4368), profit });",
      "segments.push({ from:cursor.toISOString().slice(0,10), to:toDateStr, principal, days:tailDays, months:n2(tailDays/30.4368), profit });"),
  },
  {
    id: 'M181', name: 'td() goes back to the UTC date, so a settlement before 2am carries yesterday',
    target: 'T64', guard: 'a settlement approved at 00:30 Cairo',
    transform: replaceOnce(
      "const td  = () => localDate(new Date());",
      "const td  = () => new Date().toISOString().split('T')[0];"),
  },
  {
    id: 'M182', name: 'the overlap guard refuses a period that starts exactly at the last period end',
    target: 'T64', guard: 'a typed period starting exactly at the last period end is accepted',
    transform: replaceOnce(
      "  if(periodFrom && lastTo && periodFrom<lastTo){",
      "  if(periodFrom && lastTo && periodFrom<=lastTo){"),
  },
  {
    id: 'M183', name: 'the preview trusts the stored accrued figure on the last settlement instead of summing the book',
    target: 'T65', guard: 'the preview prints accrued 13000',
    transform: replaceOnce(
      "  // E60: غير المدفوع = كل المستحق المتراكم − كل المصروف حتى تاريخه، بلا فلتر تواريخ\n  const accruedTotal=n2(s.profitDue+profitDue);",
      "  // E60: غير المدفوع = كل المستحق المتراكم − كل المصروف حتى تاريخه، بلا فلتر تواريخ\n  const accruedTotal=n2((s.lastSettle&&s.lastSettle.accruedTotal!==undefined?s.lastSettle.accruedTotal:s.profitDue)+profitDue);"),
  },
  {
    id: 'M184', name: 'the invoice form goes back to claiming the overpayment is not carried',
    target: 'T66', guard: 'the form note no longer says the overpayment is not carried',
    transform: replaceOnce(
      "opNote.textContent=`⚠️ يزيد عن الفاتورة بـ ${fmt(overpaid)} — الزيادة تدخل رصيد العميل`;",
      "opNote.textContent=`⚠️ يزيد عن الفاتورة بـ ${fmt(overpaid)} — سيُسجَّل كتحصيل زائد على هذه الفاتورة فقط (لا يُرحَّل لأي فاتورة أخرى)`;"),
  },
  {
    id: 'M185', name: 'the printed invoice drops the customer credit line',
    target: 'T66', guard: 'the printed invoice five lines: remaining after invoice is -50.00 credit',
    transform: replaceOnce(
      "<div style=\"text-align:center\"><div style=\"font-size:9pt;color:#555\">الرصيد السابق${_prev!==null&&_prev<0?' (دائن له)':''}</div>",
      ""),
  },
  {
    id: 'M186', name: 'the badge ignores unpaid profit, so an ended book with money owed reads settled',
    target: 'T68', guard: 'an ended book with 8000 unpaid reads',
    transform: replaceOnce(
      "    if(ended) return (s.balance>0||s.profitRemaining>0) ? 'مستحق' : 'منتهي';",
      "    if(ended) return (s.balance>0) ? 'مستحق' : 'منتهي';"),
  },
  {
    id: 'M187', name: 'the statement drops the accrued line, so the printed figures no longer add up',
    target: 'T67', guard: 'with two settlements and a partial payment the statement prints 15000 - 7000 = 8000',
    transform: replaceOnce(
      "إجمالي الأرباح المستحقة حتى هذه التصفية (كل التسويات المعتمدة + هذه الفترة): <b>${fmt(st.accruedTotal!==undefined?st.accruedTotal:accruedBySettle.get(st.id))}</b> جنيه |",
      ""),
  },
  {
    id: 'M188', name: 'the missing-accrued fallback prints the period profit, a plausible wrong number',
    target: 'T69', guard: 'with the stored figure missing, the accrued line prints 15000',
    transform: replaceOnce(
      "${fmt(st.accruedTotal!==undefined?st.accruedTotal:accruedBySettle.get(st.id))}",
      "${fmt(st.accruedTotal!==undefined?st.accruedTotal:n2(st.profitDue))}"),
  },
  {
    id: 'M189', name: 'the balances report floors a credit balance at zero, so a customer in credit reads as settled',
    target: 'T70', guard: 'the balances report keeps the customer in credit',
    transform: replaceOnce(
      "    const close=n2(opening+move);",
      "    const close=n2(Math.max(0,opening+move));"),
  },
  {
    id: 'M190', name: 'the overpayment box label claims the excess stays on the invoice again',
    target: 'T71', guard: 'the totals box is the five lines in order',
    transform: replaceOnce(
      "<div class=\"lbl\">الرصيد السابق</div>",
      "<div class=\"lbl\">زيادة محتفظ بها</div>"),
  },
  {
    id: 'M191', name: 'the save confirmation claims the excess is held on this invoice again',
    target: 'T71', guard: 'the save confirmation names the excess entering the client balance',
    transform: replaceOnce(
      "const excessMsg=paidOnNew>net?` | زيادة عن الفاتورة دخلت رصيد العميل: ${fmt(n2(paidOnNew-net))} | رصيد العميل بعد الفاتورة: ${fmt(n2(_prevBal+net-paidOnNew))}`:'';",
      "const excessMsg=paidOnNew>net?` | زيادة محتفظ بها على هذه الفاتورة فقط: ${fmt(n2(paidOnNew-net))}`:'';"),
  },
  {
    id: 'M192', name: 'the statement prints a dd-mm-yyyy settlement date as stored instead of normalising it',
    target: 'T71', guard: 'a settlement stored with a dd-mm-yyyy date prints as yyyy-mm-dd',
    // Printing ${st.date} raw no longer breaks anything: finSummary ->
    // acctFinancierLedger normalises settlement dates in place before the
    // statement is built, so the raw print is already ISO (M192 survived).
    // Break the normaliser every printed date goes through instead: dTxt
    // stops converting dd-mm-yyyy, so the settlement block prints it raw.
    transform: replaceOnce(
      "  const iso=date.replace(/^(\\d{2})-(\\d{2})-(\\d{4})$/, '$3-$2-$1');",
      "  const iso=date; /* mutation: dd-mm-yyyy no longer normalised for print */"),
  },
  {
    id: 'M194', name: 'the mandatory adjustment reason is skipped',
    target: 'T72', guard: 'with an empty reason is still refused',
    transform: replaceOnce(
      "  if(reason.length<3) return showToast('❌ سبب التسوية مطلوب — اكتب سببًا واضحًا (٣ أحرف على الأقل) قبل الحفظ');",
      "  /* mutation: no reason check */"),
  },
  {
    id: 'M195', name: 'the settlement header date is printed without the ltr wrapper again, so bidi reverses it on the page',
    target: 'T73', guard: 'no printed date on the statement sits outside an ltr element',
    transform: replaceOnce(
      "<b>🏁 تصفية بتاريخ ${dTxt(st.date)}</b>",
      "<b>🏁 تصفية بتاريخ ${dTxt(st.date,'text')}</b>"),
  },
  {
    id: 'M196', name: 'the accrued figure goes back to a per-row createdAt filter, so two settlements in one millisecond double count',
    target: 'T73', guard: 'two settlements in the same millisecond do not double count',
    transform: replaceOnce(
      "  const accruedBySettle=accruedRollup(allSettles).byId;",
      "  const accruedBySettle=new Map(); allSettles.forEach(st=>{ accruedBySettle.set(st.id, n2(FIN.settlements.filter(x=>x.finId===st.finId&&(x.createdAt||0)<=(st.createdAt||0)).reduce((sum,x)=>sum+n2(x.profitDue),0))); });"),
  },
  {
    id: 'M198', name: 'the load-time backfill goes back to a per-row createdAt filter, so a tie stores the wrong figure',
    target: 'T74', guard: 'the repair rewrote both derived figures to the running values',
    transform: replaceOnce(
      "    else { g.run=n2(g.run+n2(st.profitDue)); }",
      "    else { g.run=n2(FIN.settlements.filter(x=>x.finId===st.finId&&(x.createdAt||0)<=(st.createdAt||0)).reduce((sum,x)=>sum+n2(x.profitDue),0)); }"),
  },
  {
    id: 'M199', name: 'the repair pass is dropped, so a derived figure written by an older build stays wrong',
    target: 'T74', guard: 'the repair rewrote both derived figures',
    transform: replaceOnce(
      "    const derivedWrong=row.st.accruedDerived===true && n2(row.st.accruedTotal)!==row.run;",
      "    const derivedWrong=false;"),
  },
  {
    id: 'M200', name: 'the rollup adds profitDue on a captured row too, so an edited profitDue leaks into the derived row',
    target: 'T75', guard: 'the captured row keeps its 10000 and the derived row becomes 10000 + 5000',
    transform: replaceOnce(
      "    if(captured){ g.run=n2(st.accruedTotal); }\n    else { g.run=n2(g.run+n2(st.profitDue)); }",
      "    if(false){ g.run=n2(st.accruedTotal); }\n    else { g.run=n2(g.run+n2(st.profitDue)); }"),
  },
  {
    id: 'M201', name: 'an empty product cost is stored as zero again, so an unpriced product reads a 100% margin',
    target: 'T76', guard: 'stores null, not 0',
    transform: replaceOnce(
      "  if(raw==='') return null;",
      "  if(raw==='') return 0;"),
  },
  {
    id: 'M202', name: 'an unpriced line is counted in the profit as if its cost were zero',
    target: 'T76', guard: 'the printed profit is 60',
    transform: replaceOnce(
      "    if(c===null){ unpriced++; names.add(it.prodName||'(بلا اسم)'); return; }",
      "    if(c===null){ unpriced++; names.add(it.prodName||'(بلا اسم)'); profit=n2(profit+n2(n2(it.price)*n2(it.qty))); pricedRev=n2(pricedRev+n2(it.total)); return; }"),
  },
  {
    id: 'M203', name: 'the unpriced lines are hidden instead of named above the profit',
    target: 'T76', guard: 'the unpriced line is named above the printed profit',
    transform: replaceOnce(
      "  const note = (unpriced>0",
      "  const note = (false && unpriced>0"),
  },
  {
    id: 'M204', name: 'a stored code is trusted as an activation even though this device never verified it',
    target: 'T77', guard: 'a hand-written code with no verified record is never an activation',
    // العيب كاملًا: كود مخزَّن يُصدَّق بلا verifiedAt، وقاعدة الانتهاء المتشددة لا تحجبه
    transform: html => replaceOnce(
      "    const vExpOk=vExp===null ? true : (Number.isFinite(Date.parse(vExp)) && Date.parse(vExp)>now);",
      "    const vExpOk=vExp==null ? true : (Number.isFinite(Date.parse(vExp)) && Date.parse(vExp)>now);")(
      replaceOnce("    const vAtValid=vAt>0 && vAt<=now;",
                  "    const vAtValid=(vAt>0||!!rec.code) && vAt<=now;")(html)),
  },
  {
    id: 'M205', name: 'a missing licence module returns early again, so the whole licence check is skipped',
    target: 'T77', guard: 'a previously verified permanent licence keeps working, flagged',
    transform: replaceOnce(
      "    s.verificationUnavailable=true; s.error=LICMOD_ERR||'ملف الترخيص غير مُدمج';",
      "    s.mode='error'; s.error=LICMOD_ERR||'ملف الترخيص غير مُدمج'; return s; s.verificationUnavailable=true;"),
  },
  {
    id: 'M213', name: 'licInit drops verifiedAt again, so the launch erases the record that let a paying shop keep working',
    target: 'T80', guard: 'writes the verification back untouched',
    transform: replaceOnce(
      "      verifiedAt:Number(base.verifiedAt)||0,",
      "      verifiedAt:0,"),
  },
  {
    id: 'M214', name: 'a verifiedAt in the future is trusted, so a rolled-back clock opens a licence',
    target: 'T80', guard: 'a verifiedAt in the future is not trusted',
    transform: replaceOnce(
      "    const vAtValid=vAt>0 && vAt<=now;",
      "    const vAtValid=vAt>0;"),
  },
  {
    id: 'M215', name: 'an expiry that does not parse is treated as permanent instead of expired',
    target: 'T80', guard: 'a verifiedExpiresAt that does not parse locks',
    transform: replaceOnce(
      "    const vExpOk=vExp===null ? true : (Number.isFinite(Date.parse(vExp)) && Date.parse(vExp)>now);",
      "    const vExpOk=vExp===null ? true : (!Number.isFinite(Date.parse(vExp)) || Date.parse(vExp)>now);"),
  },
  {
    id: 'M217', name: 'the period balance report drops the opening position, so the same client reads a different balance for every date range typed',
    target: 'T82', guard: 'opens this client at 400 and closes at -70',
    transform: replaceOnce(
      "    const opening=n2(openMap.get(cid)||0);\n    // batch 60: closing",
      "    const opening=0;\n    // batch 60: closing"),
  },
  {
    id: 'M219', name: 'the client report drops the opening position, so the sheet handed to the customer shows a different balance for every period',
    target: 'T82', guard: 'the client report for December prints the same 400 opening',
    transform: replaceOnce(
      "    const opening=n2(openMap.get(cid)||0);\n    const close=n2(opening+n2(m.remain));",
      "    const opening=0;\n    const close=n2(opening+n2(m.remain));"),
  },
  {
    id: 'M220', name: 'the clear-all confirmation claims everything is gone again, hiding that the financiers stay',
    target: 'T85', guard: 'says what stays: the financiers',
    transform: replaceOnce(
      "  const _survives='\\n\\nيبقى كما هو: الممولون وحركاتهم وتسوياتهم، والإعدادات، والترخيص.';",
      "  const _survives='';"),
  },
  {
    id: 'M218', name: 'logging out leaves the profits page unlocked, so whoever signs in next opens it without the password',
    target: 'T84', guard: 'after logging out it is guarded again',
    transform: replaceOnce(
      "  _pwUnlocked=false;\n  document.getElementById('loginScreen').style.display='flex';",
      "  document.getElementById('loginScreen').style.display='flex';"),
  },
  {
    id: 'M223', name: 'the closing column goes back to today balance, so a past period prints this month figures',
    target: 'T87', guard: 'closes that client at 400, not at today balance 700',
    transform: replaceOnce(
      "    const close=n2(opening+move);",
      "    const close=n2(clRemain(cid));"),
  },
  {
    id: 'M224', name: 'the report header prints the period dates bare, so bidi reverses them on paper',
    target: 'T88', guard: 'wrapped in ltr elements, one per date',
    transform: replaceOnce(
      "👥 تقرير العملاء${from&&to?` (${periodTxt(from,to)})`:''}",
      "👥 تقرير العملاء${from&&to?` (${from} \u2014 ${to})`:''}"),
  },
  {
    id: 'M225', name: 'a future-dated invoice is aged as current again, with no note',
    target: 'T88', guard: 'named above the bands',
    transform: replaceOnce(
      "      if(days!==null && days<0){ fu=n2(fu+r.open); return; }\n",
      ""),
  },
  {
    id: 'M221', name: 'a return takes the product current cost instead of the cost on the original invoice line',
    target: 'T86', guard: 'carries the invoice cost 40, not the product current 70',
    // re-pointed in batch 61: the linked line answers first now, so the walk-back alone is no longer the
    // only source of an invoice cost. Both lookups go, and the product current cost is what is left.
    transform: text => replaceOnce(
      "  if(pid){",
      "  if(false){")(replaceOnce(
      "  if(it&&it.invoiceId){",
      "  if(false){")(text)),
  },
  {
    id: 'M222', name: 'the printed profit stops deducting the profit of the returned lines',
    target: 'T86', guard: 'the printed profit deducts the returned profit',
    transform: replaceOnce(
      "  const profitAfter=n2(profit-retProfit);",
      "  const profitAfter=n2(profit);"),
  },
  {
    id: 'M216', name: 'the aging bands count elapsed hours again, so an invoice reads a day older across a DST change',
    target: 'T81', guard: 'moves the 31-60 band by 100',
    transform: replaceOnce(
      "      const days=daysBetween(r.date, now);",
      "      const days=Math.floor((now-new Date(r.date+'T00:00:00'))/86400000);"),
  },
  {
    id: 'M209', name: 'the profit report parses a stored cost loosely again, so "1,050" contributes as 1.05',
    target: 'T78', guard: 'the printed profit is 1060 from the priced line only',
    transform: replaceOnce(
      "    const c=costStrict(it.cost);   // دفعة 58: تكلفة غير صريحة = مجهولة، لا رقم مخترع",
      "    const c=(it.cost===undefined||it.cost===null)?null:n2(it.cost);"),
  },
  {
    id: 'M210', name: 'the product form accepts a formatted cost and stores it as 1.05 again',
    target: 'T78', guard: 'refuses a formatted cost loudly and writes nothing',
    transform: replaceOnce(
      "  if(costRaw!=='' && costStrict(costRaw)===null)",
      "  if(false)"),
  },
  {
    id: 'M211', name: 'editing an old invoice re-snapshots every line cost from the product, moving historical profit',
    target: 'T79', guard: 'leaves the stored cost at 40',
    transform: replaceOnce(
      "      const same = pid ? Number(b.prodId)===pid : (!b.prodId && String(b.prodName||'').trim()===nm);",
      "      const same = false;"),
  },
  {
    id: 'M212', name: 'editing an old invoice never re-snapshots, so a changed product keeps the old line cost',
    target: 'T79', guard: 're-snapshots the cost to that product current 70',
    transform: replaceOnce(
      "      const same = pid ? Number(b.prodId)===pid : (!b.prodId && String(b.prodName||'').trim()===nm);",
      "      const same = true;"),
  },
  {
    id: 'M208', name: 'the profits password sneaks back onto the over-balance adjustment path',
    target: 'T72', guard: 'no password is asked for on the way',
    transform: replaceOnce(
      "  const ADJ_OVERBALANCE_NEEDS_PASSWORD = false;",
      "  const ADJ_OVERBALANCE_NEEDS_PASSWORD = true;"),
  },
  {
    id: 'M206', name: 'the printed profit report drops the returns line and its deduction',
    target: 'T76', guard: 'the return total printed above the figure equals the returns the store holds',
    transform: replaceOnce(
      "    `<div style=\"color:var(--tm);font-weight:700;margin-bottom:6px\">\u21a9\ufe0f \u0645\u0631\u062a\u062c\u0639\u0627\u062a \u0627\u0644\u0641\u062a\u0631\u0629: ${fmt(retTotal)} \u062c\u0646\u064a\u0647 (${retLines.toLocaleString('ar-EG')} \u0628\u0646\u062f) \u2014 \u0623\u0631\u0628\u0627\u062d\u0647\u0627 ${fmt(retProfit)} \u062c\u0646\u064a\u0647 \u062e\u064f\u0635\u0645\u062a \u0645\u0646 \u0627\u0644\u0631\u0628\u062d</div>`;",
      "    '';"),
  },
  {
    id: 'M226', name: 'the newest matching sale wins again, so the line the return was picked on is ignored',
    target: 'T90', guard: 'carries 60, not the newest line 70',
    transform: replaceOnce(
      "  if(it&&it.invoiceId){",
      "  if(false){"),
  },
  {
    id: 'M227', name: 'editing a return rebuilds its rows without the invoice link, so a no-op edit drops the link and the line number',
    target: 'T93', guard: 'the edit screen shows the link and the line number',
    transform: replaceOnce(
      "it.itemType||'',it.invoiceId||'',(it.itemIndex==null?'':it.itemIndex));",
      "it.itemType||'');"),
  },
  {
    id: 'M228', name: 'saving a return re-resolves the cost every time and never asks before replacing a recorded figure',
    target: 'T95', guard: 'a no-op edit keeps 70, not the new 90',
    // re-pointed in batch 62: keeping the stored cost for an unchanged line and asking before replacing it
    // are two halves of the same old behaviour. The first alone no longer moves the figure, because the
    // question now stops it, so the mutation restores the whole defect the two of them removed.
    transform: text => replaceOnce(
      "    if(prev && prev.cost!==undefined && _sameRetLine(prev, it)){",
      "    if(false){")(replaceOnce(
      "      if(prevCost!==null && src.cost!==null && n2(src.cost)!==n2(prevCost)){",
      "      if(false){")(text)),
  },
  {
    id: 'M229', name: 'a return takes the first line of the picked invoice, ignoring which line the shopkeeper picked',
    target: 'T92', guard: 'carries 80, the cost on the line it was picked from',
    transform: replaceOnce(
      // re-pointed in batch 64: the report-side index is not observable (the deduction uses the return's
      // stored cost), so this mutation targets the save-time resolver, which is where the line is chosen.
      "        const line=(idx>=0&&lines[idx])?lines[idx]:(lines.find(l=>Number(l.prodId)===pid)||null);\n        const c=line?costStrict(line.cost):null;",
      "        const line=(lines.find(l=>Number(l.prodId)===pid)||null);\n        const c=line?costStrict(line.cost):null;"),
  },
  {
    id: 'M230', name: 'the cost source is stored and never shown on the return row',
    target: 'T90', guard: 'the row on screen says the cost came from INV-1001',
    transform: replaceOnce(
      "  const el=row&&row.querySelector?row.querySelector('.rr-srcnote'):null; if(!el) return;",
      "  return;"),
  },
  {
    id: 'M231', name: 'every return is deducted whether or not the report counted a sale behind it',
    // re-pointed in 1.1.76: T96's fixture returns an item whose cost is unknown, which the report catches one
    // branch earlier (costStrict===null), so it never reaches the withheld branch this mutation disables. T106's
    // second reading is a priced return against an unpriced sale in another month: it does reach that branch.
    target: 'T106', guard: 'a return with a cost typed at save, against the same unpriced November sale, is still withheld and still prints 0.00',
    transform: replaceOnce(
      "    if(_take.withheld){",
      "    if(false){"),
  },
  {
    id: 'M232', name: 'the printed total stays in the profit green whatever its sign',
    target: 'T98', guard: 'its total is not printed in the profit green',
    transform: replaceOnce(
      "color:${profitAfter<0?'var(--red)':'var(--gb)'}",
      "color:var(--gb)"),
  },
  {
    id: 'M233', name: 'an unlinked return is matched to any priced sale even when the same product also sold unpriced',
    target: 'T99', guard: 'the printed total is 90.00',
    transform: replaceOnce(
      "    if(pid && qty>0 && !_unpricedProd.has(pid)){",
      "    if(pid && qty>0){"),
  },
  {
    id: 'M234', name: 'a save replaces a recorded cost silently when the line changed',
    target: 'T101', guard: 'the save asked before replacing it',
    transform: replaceOnce(
      "      if(prevCost!==null && src.cost!==null && n2(src.cost)!==n2(prevCost)){",
      "      if(false){"),
  },
  {
    id: 'M235', name: 'a withheld return whose sale sits in another period never says which month counted it',
    target: 'T106', guard: 'the note says the sale was in November and the margin is counted there',
    transform: replaceOnce(
      "      const inv=_allInvs.find(i=>String(i.id)===String(it.invoiceId));",
      "      const inv=null;"),
  },
  {
    id: 'M236', name: 'the report foot drops the line that explains how much of the period returns was withheld for another period',
    target: 'T106', guard: 'and the foot of the report accounts for the withheld 40.00',
    transform: replaceOnce(
      "    (retOtherCount>0",
      "    (false"),
  },
  {
    id: 'M237', name: 'the replace dialog asks the unsafe way round again, so escaping the box overwrites the recorded cost',
    target: 'T101', guard: 'the dialog asks whether to REPLACE',
    transform: replaceOnce(
      "\\n\\nهل تريد استبدال التكلفة المسجّلة؟",
      "\\n\\nهل تريد الاحتفاظ بالتكلفة المسجّلة؟"),
  },
  {
    id: 'M238', name: 'a clamped discount percentage is printed as applied with no word about what was asked',
    target: 'T103', guard: '150% is applied as 100% and the page says so',
    transform: replaceOnce(
      "const discClamped = n2(discRaw)!==n2(discPct);",
      "const discClamped = false;"),
  },
  {
    id: 'M239', name: 'the withheld note counts distinct product names while the amount beside it sums every line',
    target: 'T104', guard: 'both returns were withheld, so the count is 2 lines',
    transform: replaceOnce(
      "${withheldLines.length.toLocaleString('ar-EG')} بند مرتجع لم يُخصم",
      "${withheldNames.size.toLocaleString('ar-EG')} بند مرتجع لم يُخصم"),
  },
  {
    id: 'M240', name: 'a return whose priced sale sits in another period is withheld again, so the months no longer add up to the year',
    target: 'T102', guard: 'December deducts the 40 and prints -40.00',
    transform: replaceOnce(
      "          return { ok:true };",
      "          return invs.some(x=>String(x.id)===String(inv.id)) ? { ok:true } : { withheld:'outside' };"),
  },
  {
    id: 'M241', name: 'a grouped thousands figure is no longer read as thousands, so «1,050» stops being a number',
    target: 'T107', guard: '«1,050» is read as thousands and prints ١٬٠٥٠٫٠٠',
    transform: replaceOnce(
      "  if(/^-?\\d{1,3}(,\\d{3})+(\\.\\d+)?$/.test(t)) return Number(t.replace(/,/g,''));\n",
      ""),
  },
  {
    id: 'M242', name: 'an unreadable figure prints as a zero again instead of «—»',
    target: 'T107', guard: 'garbage prints «—» and the row is named',
    transform: replaceOnce(
      "const fmt = n => { const p=numStrict(n); if(p===null) return '—'; const v=n2(p); return (v===0?0:v).toLocaleString('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2}); }; // never -0.00",
      "const fmt = n => n2(n).toLocaleString('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2});"),
  },
  {
    id: 'M243', name: 'a period whose only activity is a manual credit says nothing happened again',
    target: 'T108', guard: 'the statement prints instead of the empty message',
    transform: replaceOnce(
      "  if(!invs.length && !rets.length && !adjs.length){",
      "  if(!invs.length && !rets.length){"),
  },
  {
    id: 'M244', name: 'the dashboard credit figure goes back to the net, so مدين and دائن stop matching the balance report',
    target: 'T110', guard: 'the dashboard reads 350 / 170 / 180',
    transform: replaceOnce(
      "const ec=document.getElementById('s6credit'); if(ec) ec.innerHTML=fmt(_cred)+'<span> جنيه</span>';",
      "const ec=document.getElementById('s6credit'); if(ec) ec.innerHTML=fmt(n2(_debt-_cred))+'<span> جنيه</span>';"),
  },
  {
    id: 'M245', name: 'the profit report drops its date guard, so an impossible or backwards range covers every invoice again',
    target: 'T111', guard: '31 February is refused on the profit report',
    transform: replaceOnce(
      "  if(_rangeRefusal(from, to, 'rProfitOut')) return;\n",
      ""),
  },
  {
    id: 'M246', name: 'a half-open range widens the report to everything again instead of being refused',
    target: 'T111', guard: 'a half range is refused too',
    transform: replaceOnce(
      "  if(!msg && !from && to) msg='تاريخ البداية فارغ وتاريخ النهاية '+to+' — حدّد الاثنين أو اتركهما فارغين';\n  if(!msg && from && !to) msg='تاريخ النهاية فارغ وتاريخ البداية '+from+' — حدّد الاثنين أو اتركهما فارغين';\n",
      ""),
  },
  {
    id: 'M247', name: 'the unpriced count prints in Latin digits again while the withheld count on the same page is Arabic-Indic',
    target: 'T112', guard: 'neither count uses Latin digits',
    transform: replaceOnce(
      "⚠️ ${unpriced.toLocaleString('ar-EG')} بند بلا تكلفة معروفة",
      "⚠️ ${unpriced} بند بلا تكلفة معروفة"),
  },
  {
    id: 'M248', name: 'the return saves without asking for a cost it does not know, and silently withholds again',
    target: 'T113', guard: 'the warning opens and names the product',
    transform: replaceOnce(
      "  if(_noCost.length){\n    const ans=await askRetCosts(_noCost);",
      "  if(false){\n    const ans=await askRetCosts(_noCost);"),
  },
  {
    id: 'M249', name: 'choosing not to price a sale still writes the cost to the newest sale line',
    target: 'T118', guard: 'the sale line keeps no cost',
    transform: replaceOnce(
      "      const cand=(_cands[k]||[])[ans.picks[k]]; const c=numStrict(ans.costs[k]);",
      "      const cand=(_cands[k]||[])[ans.picks[k]===-1?0:ans.picks[k]]; const c=numStrict(ans.costs[k]);"),
  },
  {
    id: 'M250', name: 'the offer appears for a sale outside the return month, pricing a sale this period never counts',
    target: 'T119', guard: 'but no offer to price a sale from another month',
    transform: replaceOnce(
      "const sameMonth=(a,b)=>String(a||'').slice(0,7)===String(b||'').slice(0,7);",
      "const sameMonth=(a,b)=>true;"),
  },
  {
    id: 'M251', name: 'the dialog offers only the newest sale line, so a return from the older sale prices the wrong invoice',
    target: 'T120', guard: 'every candidate is offered',
    transform: replaceOnce(
      "  if(!out.length) return out;",
      "  out.splice(1); if(!out.length) return out;"),
  },
  {
    id: 'M252', name: 'the customer statement drops its date guard, so a backwards range prints a document again',
    target: 'T121', guard: 'a backwards range is refused and no statement is printed',
    transform: replaceOnce(
      "  if(_rangeRefusal(from, to, 'stmContent')){ const _r=document.getElementById('stmResult'); if(_r) _r.style.display=''; return; }\n",
      ""),
  },
  {
    id: 'M254', name: 'the statement header stops naming the period it used, so the paper leaves the shop without one',
    target: 'T124', guard: 'the ranged statement names both ends',
    transform: replaceOnce(
      "<div class=\"stm-period\">كشف الحساب — ${periodTxt(from,to)}</div>",
      "<div class=\"stm-period\">كشف الحساب</div>"),
  },
  {
    id: 'M255', name: 'the statement header switches to day-first; the rows still use year-first',
    target: 'T125', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "<div class=\"stm-period\">كشف الحساب — ${periodTxt(from,to)}</div>",
      "<div class=\"stm-period\">كشف الحساب — ${from&&to?`من <span dir=\"ltr\" style=\"display:inline-block\">${from.split('-').reverse().join('-')}</span> إلى <span dir=\"ltr\" style=\"display:inline-block\">${to.split('-').reverse().join('-')}</span>`:'كل الفترات'}</div>"),
  },
  {
    id: 'M256', name: 'the ranged all-client statement reads all-time movements',
    target: 'T141', guard: 'printed totals reconcile to 130 + 100 - 30 = 200',
    transform: replaceOnce('    const ranged=Boolean(from&&to);','    const ranged=false;'),
  },
  {
    id: 'M257', name: 'the file handler accepts all invoices even when their two totals conflict',
    target: 'T142', guard: 'the conflicting invoice never lands',
    transform: replaceOnce('    if(conflictingInvoices.length){', '    if(false){'),
  },
  {
    id: 'M258', name:'an unknown invoice total is again rendered as a false zero',
    target:'T146', guard:'prints a dash for the unknown total',
    transform:replaceOnce("const importConflictAmount=v=>v===null?'—':fmt(v);",'const importConflictAmount=v=>fmt(v);'),
  },
  {
    id: 'M259', name:'the recovery export is not offered with the refusal',
    target:'T148', guard:'has an export control and writes exactly one CSV',
    transform:replaceOnce('  btn.onclick=()=>exportImportConflicts(records);','  btn.onclick=()=>{};'),
  },
  {
    id: 'M260', name:'print before Show opens a blank expenses sheet again',
    target:'T149', guard:'no print preview until Show creates a result',
    transform:replaceOnce("function printExpensesRep(){ if(!_printGuard('rExpOut')) return; openPrintWin(document.getElementById('rExpOut').innerHTML); }","function printExpensesRep(){ openPrintWin(document.getElementById('rExpOut').innerHTML); }"),
  },
  // -- R-001: return cap (Muse B-01) ---------------------------------------
  {
    id: 'MR1', name: 'each return row is capped alone again, so 6 + 6 passes a sale of 10',
    target: 'RC1', guard: 'the over-return is not saved',
    transform: replaceOnce(
      "      _docProd.set(Number(it.prodId), n2((_docProd.get(Number(it.prodId))||0)+n2(it.qty)));\n",
      "      _docProd.set(Number(it.prodId), n2(it.qty));\n"),
  },
  {
    id: 'MR2', name: 'a product never sold to the client passes with no cap and no reason',
    target: 'RC3', guard: 'without a reason the return is refused',
    transform: replaceOnce(
      "    if(cap<=0){ _neverSold.push({pid, nm, qty}); continue; }\n",
      "    if(cap<=0) continue;\n"),
  },
  {
    id: 'MR3', name: 'a line with no product code is capped by nothing',
    target: 'RC4', guard: 'a no-code line above the client total sales is refused',
    transform: replaceOnce(
      "  if(_legacyVal>0 && n2(_legacyVal)>n2(_clientSales))",
      "  if(false)"),
  },
  {
    id: 'MR4', name: 'the exception reason is not carried on the return, so the paper cannot say it',
    target: 'RC3', guard: 'the reason is stored on the return',
    transform: replaceOnce(
      "      exceptionReason: _excReason||'',\n",
      "      exceptionReason:'',\n"),
  },
  {
    id: 'MR5', name: 'the import confirmation stops naming the over-returns it found',
    target: 'RC6', guard: 'the confirmation names the over-return it found in the file',
    transform: replaceOnce(
      "+(_capProblems.length?'",
      "+(false?'"),
  },
  {
    id: 'MR6', name: 'a line linked to an invoice is capped by the product instead of the invoice line',
    target: 'RC2', guard: 'the same 10 units against one invoice line of 6 are refused',
    transform: replaceOnce(
      // re-anchored for 1.1.76: the block now also records the line's value (_docLineVal)
      "    if(it.invoiceId && it.itemIndex!==null && it.itemIndex!==undefined){\n      const k=String(it.invoiceId)+'#'+Number(it.itemIndex);\n      _docLine.set(k, n2((_docLine.get(k)||0)+n2(it.qty)));\n      _docLineVal.set(k, n2((_docLineVal.get(k)||0)+n2(it.total)));",
      "    if(false){\n      const k=String(it.invoiceId)+'#'+Number(it.itemIndex);\n      _docLine.set(k, n2((_docLine.get(k)||0)+n2(it.qty)));\n      _docLineVal.set(k, n2((_docLineVal.get(k)||0)+n2(it.total)));"),
  },
  // -- R-002: value cap and the cash refund (Muse B-02) --------------------
  {
    id: 'MR7', name: 'the refund cap ignores what was already refunded against the invoice',
    target: 'RC9', guard: 'the second return is refused 600 because only 400 was left',
    transform: replaceOnce(
      "    for(const id of ids) refunded.set(id, n2((refunded.get(id)||0)+share));\n",
      "    for(const id of ids) refunded.set(id, 0);\n"),
  },
  {
    id: 'MR8', name: 'the cash refund is capped by nothing again, so 10,000 leaves the drawer',
    target: 'RC7', guard: 'with a reason the price passes but the 10,000 cash refund is refused',
    transform: replaceOnce(
      "  if(n2(cashRaw)>n2(_refundCap))",
      "  if(false)"),
  },
  {
    id: 'MR9', name: 'a price above the invoice saves with no written reason',
    target: 'RC7', guard: 'a price above the invoice without a reason is refused',
    transform: replaceOnce(
      "  if(_above.length){",
      "  if(false){"),
  },
  {
    id: 'MR10', name: 'the refund cap is not recorded on the document, so the paper cannot show it',
    target: 'RC8', guard: 'the document records the cap it was checked against',
    transform: replaceOnce(
      "      refundCap: n2(_refundCap||0),\n",
      "      refundCap:0,\n"),
  },
  {
    id: 'MR11', name: 'a corrupt settings row is no longer caught, so the app boots on it and writes over it',
    target: 'RC10', guard: 'the screen says the settings row is unreadable',
    transform: replaceOnce(
      "    if (settings && settings.__corrupt) { prog(0,''); await showSettingsRepair('corrupt'); return; }\n",
      ""),
  },
  {
    id: 'MR12', name: 'a missing settings row seeds over existing data again, treating the shop as a new install',
    target: 'RC14', guard: 'the screen says the row is missing while data exists',
    transform: replaceOnce(
      "      if (anyData) { prog(0,''); await showSettingsRepair('missing'); return; }",
      "      if (false) { prog(0,''); await showSettingsRepair('missing'); return; }"),
  },
  {
    id: 'MR13', name: 'the return counter is reset to 1 instead of being read from the stored returns',
    target: 'RC13', guard: 'the return counter is above the highest stored return',
    transform: replaceOnce(
      "  await _fix('returns','num','nextRetNum');\n",
      "  st.nextRetNum = 1;\n"),
  },
  {
    id: 'MR14', name: 'the restore button on the repair screen is drawn but does nothing',
    target: 'RC15', guard: 'the settings row is repaired',
    transform: replaceOnce(
      "  if(rb) rb.onclick=async()=>{",
      "  if(false) rb.onclick=async()=>{"),
  },
  {
    id: 'MR15', name: 'the statement sums adjustments unsigned again, so an increase is subtracted like a deduction',
    target: 'RS1', guard: 'an increase of 50 prints 1,050.00',
    transform: replaceOnce(
      "adjs.filter(a=>numStrict(a.amount)!==null).reduce((s,a)=>s+adjNet(a),0)",
      "adjs.filter(a=>numStrict(a.amount)!==null).reduce((s,a)=>s+n2(a.amount),0)"),
  },
  {
    id: 'MR16', name: 'the final total adds a pound instead of مغذي بعد الخصم + حشري وفطري (owner order)',
    target: 'RS1', guard: 'owner order: إجمالي المغذي, نسبة الخصم, بعد الخصم, الحشري والفطري, الإجمالي النهائي = 1000',
    transform: replaceOnce(
      "+_splitRow('الإجمالي النهائي:',fmt(n2(mgAfterDisc+split.hs.net)),'#14532d','#ffffff','1.35rem')",
      "+_splitRow('الإجمالي النهائي:',fmt(n2(mgAfterDisc+split.hs.net+1)),'#14532d','#ffffff','1.35rem')"),
  },
  {
    id: 'MR17', name: 'an unconfigured build says nothing about updates again',
    target: 'RU1', guard: 'the boot raises a notice saying the in-app updates are stopped in this build',
    transform: replaceOnce(
      "function updateNoticeUnconfigured(){\n  if(UPDATE_CONFIG.feedUrl){ notifyClose('update-unconfigured'); return false; }",
      "function updateNoticeUnconfigured(){\n  return false;\n  if(UPDATE_CONFIG.feedUrl){ notifyClose('update-unconfigured'); return false; }"),
  },
  {
    id: 'MR18', name: 'the line is raised on a build that does have a feed, so every shop sees a false warning',
    target: 'RU1', guard: 'a build with a feed raises nothing and clears the line',
    transform: replaceOnce(
      "  if(UPDATE_CONFIG.feedUrl){ notifyClose('update-unconfigured'); return false; }",
      "  if(false){ notifyClose('update-unconfigured'); return false; }"),
  },
  {
    id: 'MR19', name: 'a settlement whose period no longer computes the same profit prints no correction line',
    target: 'RV1', guard: 'and carries a correction line',
    transform: replaceOnce(
      // re-anchored for 1.1.76: R-016 made the correction line cover every method, so the guard is now
      // the period test alone
      "    if(!st || !st.periodFrom || !st.periodTo) return null;",
      "    return null;\n    if(!st || !st.periodFrom || !st.periodTo) return null;"),
  },
  {
    id: 'MR20', name: 'financier transactions are matched by strict id again, so a numeric id computes nothing',
    target: 'RV2', guard: 'and shows its balance 20,000',
    transform: replaceOnce(
      "  const _k=String(finId);\n  return FIN.transactions.filter(t=>String(t.finId)===_k)",
      "  const _k=String(finId);\n  return FIN.transactions.filter(t=>t.finId===finId)"),
  },
  {
    id: 'MR21', name: 'the print frame loses its sandbox, so the printed document can run script again',
    target: 'RW1', guard: 'the print document is sandboxed',
    transform: replaceOnce(
      "  iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');\n",
      ""),
  },
  {
    id: 'MR22', name: 'any string is accepted as the logo again and injected into src raw',
    target: 'RW1', guard: 'a logo that is not an embedded image never reaches the document',
    transform: replaceOnce(
      "  const logo = /^data:image\\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\\s]+$/i.test(_logoRaw) ? _logoRaw : '';",
      "  const logo = _logoRaw;"),
  },
  {
    id: 'MR23', name: 'the company name goes into the printed document unescaped again',
    target: 'RW1', guard: 'a payload stored as the company name prints as text',
    transform: replaceOnce(
      '<div style="font-size:1.1rem;font-weight:900;color:#0a3d2e">${esc(coName())}</div>\n      <div style="font-size:1rem;font-weight:700;margin-top:6px">\u{1F4BC} \u0643\u0634\u0641 \u062d\u0633\u0627\u0628 \u0645\u0645\u0648\u0644</div>',
      '<div style="font-size:1.1rem;font-weight:900;color:#0a3d2e">${coName()}</div>\n      <div style="font-size:1rem;font-weight:700;margin-top:6px">\u{1F4BC} \u0643\u0634\u0641 \u062d\u0633\u0627\u0628 \u0645\u0645\u0648\u0644</div>'),
  },
  {
    id: 'MR24', name: 'the blacklist reason goes into the table unescaped again',
    target: 'RW2', guard: 'and builds no element on the blacklist screen',
    transform: replaceOnce(
      "${esc(cl.blacklistedReason||'—')}",
      "${cl.blacklistedReason||'—'}"),
  },
  {
    id: 'MR25', name: 'the product type goes into the products table unescaped again',
    target: 'RW2', guard: 'and builds no element on the products screen',
    transform: replaceOnce(
      "${esc(p.itemType||'غير محدد')}",
      "${p.itemType||'غير محدد'}"),
  },
  {
    id: 'MR26', name: 'a file carrying markup in a product type is imported again instead of refused',
    target: 'RW3', guard: 'a file carrying markup in a product type is refused',
    transform: replaceOnce(
      "    if(_badTypes.length) throw new Error('الملف يحمل نوع صنف غير صالح في '",
      "    if(false) throw new Error('الملف يحمل نوع صنف غير صالح في '"),
  },
  {
    id: 'MR27', name: 'a logo that is not an embedded image is imported again instead of dropped and named',
    target: 'RW3', guard: 'and the confirmation says the logo was dropped',
    transform: replaceOnce(
      "      if(_lg && !/^data:image\\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\\s]+$/i.test(_lg)){ _logoDropped=true; delete data.settings.logo; }",
      "      if(false){ _logoDropped=true; delete data.settings.logo; }"),
  },
  {
    id: 'MR30', name: 'dropdown option values and labels are inserted raw again, so a stored name becomes markup there',
    target: 'RW4', guard: 'drawn as text: delegate name on a dropdown option',
    transform: replaceOnce(
      'arr.map(i=>`<option value="${esc(i[vk])}">${esc(i[lk])}</option>`)',
      'arr.map(i=>`<option value="${i[vk]}">${i[lk]}</option>`)'),
  },
  {
    id: 'MR31', name: 'the return cap counts invoices dated after the return again, so a return can precede its sale',
    target: 'RT1', guard: 'a return dated before the invoice is refused and the message names both dates',
    transform: replaceOnce(
      "  const _rInvs=_rInvsAll.filter(inv=>String(inv.date||'')<=String(date||''));",
      "  const _rInvs=_rInvsAll;"),
  },
  {
    id: 'MR32', name: 'the invoice picker offers invoices dated after the return again',
    target: 'RT1', guard: 'the picker on 2026-11-01 offers no invoice',
    transform: replaceOnce(
      "if(_rd&&d>_rd){_future++;return false;}",
      "if(false){_future++;return false;} /* mutation: picker offers future invoices */"),
  },
  {
    id: 'MR33', name: '«مرتجع جديد» leaves the cash refund as the last return left it',
    target: 'RT2', guard: 'after «مرتجع جديد» the cash field is empty',
    transform: replaceOnce(
      "  const _cash=document.getElementById('retCash'); if(_cash) _cash.value='';\n",
      ""),
  },
  {
    id: 'MR35', name: 'the sale line cost is written before the cash check and the return save again',
    target: 'RT3', guard: 'and the sale line cost is still unset after the refusal',
    transform: replaceOnce(
      "line.costSource='manual'; _invCostOps.push({store:'invoices',op:'put',data:inv}); }",
      "line.costSource='manual'; await idbPut('invoices', inv); }"),
  },
  {
    id: 'MR36', name: 'the save accepts a row linked to another client invoice again',
    target: 'RT4', guard: 'a row linked to another client invoice is refused',
    transform: replaceOnce(
      "      if(_iid && !_own.has(_iid))",
      "      if(false)"),
  },
  {
    id: 'MR37', name: 'changing the product on a return row keeps the old invoice link and original price again',
    target: 'RT4', guard: 'changing the product clears the invoice link',
    transform: replaceOnce(
      "  if(_oldPid && String(prodId)!==_oldPid){",
      "  if(false){"),
  },
  {
    id: 'MR38', name: 'the return edit preview subtracts the edited document from a balance that already has the stored return in it',
    target: 'RT5', guard: 'opening the same return for edit previews 1,500 before it',
    transform: replaceOnce(
      "    if(_retEditId && _old && Number(_old.clientId)===clId){",
      "    if(false){"),
  },
  {
    id: 'MR39', name: 'an edit that changes the amounts leaves the balance at time of entry untouched',
    target: 'RT5', guard: 'and moves the stored balance at entry by the 50 alone',
    transform: replaceOnce(
      "      retObj.clientBalanceAfter=n2(n2(_prevRet.clientBalanceAfter)+_oldDeduct-_newDeduct);",
      "      retObj.clientBalanceAfter=_prevRet.clientBalanceAfter;"),
  },
  {
    id: 'MR40', name: 'every save rewrites the balance at time of entry with the balance of the day',
    target: 'RT5', guard: 'an edit that changes only the reason leaves the stored balance',
    transform: replaceOnce(
      "      retObj.clientBalanceAfter=n2(n2(_prevRet.clientBalanceAfter)+_oldDeduct-_newDeduct);",
      "      retObj.clientBalanceAfter=n2(clRemain(clId));"),
  },
  {
    id: 'MR41', name: 'the return is capped by quantity only, so a line re-priced to 100,000 saves a million',
    target: 'RT6', guard: 'a line re-priced to 100,000 is refused by value',
    transform: replaceOnce(
      "  for(const [k,val] of _docLineVal){",
      "  for(const [k,val] of new Map()){"),
  },
  {
    id: 'MR42', name: 'an unlinked line is capped by quantity only, so its value is never compared to what the product sold for',
    target: 'RT6', guard: 'an unlinked line is capped by the product sold value',
    transform: replaceOnce(
      "  for(const [pid,val] of _docProdVal){",
      "  for(const [pid,val] of new Map()){"),
  },
  {
    id: 'MR43', name: 'the import pre-check keeps the quantity cap only and never names a value problem',
    target: 'RT6', guard: 'the import names the same value problem',
    transform: replaceOnce(
      "      if(n2(beforeV+val)>n2(capV)+0.004) problems.push('مرتجع '",
      "      if(false) problems.push('مرتجع '"),
  },
  {
    id: 'MR44', name: 'a price above the invoice saves with no written reason',
    target: 'RT6', guard: 'a price above the invoice with no written reason is refused inside the line value',
    transform: replaceOnce(
      "    if(!_priceReason) return showAlert(",
      "    if(false) return showAlert("),
  },
  {
    id: 'MR45', name: 'the typed reason for a higher price is asked for and then thrown away',
    target: 'T59', guard: 'and the higher price carries the written reason',
    transform: replaceOnce(
      "      priceExceptionReason: _priceReason||'',",
      "      priceExceptionReason: '',"),
  },
  {
    id: 'MR46', name: 'the numeric keys are never migrated, so a financier keeps a numeric id in the store',
    target: 'RV3', guard: 'the cache carries the id as a string and the stored key was rewritten once',
    transform: replaceOnce(
      "  try{ await finMigrateStringKeys(fins, txs, setts); }catch(e){ console.warn('[FIN] key migration deferred:',e); }",
      "  await Promise.resolve();"),
  },
  {
    id: 'MR47', name: 'the profit total filters settlements with a strict id comparison again',
    target: 'RV3', guard: 'a cache holding numeric ids still computes the profit total',
    transform: replaceOnce(
      "  const profitDue = n2(FIN.settlements.filter(s=>String(s.finId)===String(finId)).reduce((sum,s)=>sum+n2(s.profitDue),0));",
      "  const profitDue = n2(FIN.settlements.filter(s=>s.finId===finId).reduce((sum,s)=>sum+n2(s.profitDue),0));"),
  },
  {
    id: 'MR48', name: 'the load keeps the raw ids in the cache instead of the string form',
    target: 'RV3', guard: 'the cache carries the id as a string',
    transform: replaceOnce(
      "  FIN.financiers = fins.map(f=>Object.assign({},f,{id:String(f.id)}));",
      "  FIN.financiers = fins;"),
  },
  {
    id: 'MR49', name: 'a linked return line with no cost on its own line takes a cost from another sale again',
    target: 'RT7', guard: 'the save asks for the cost instead of substituting one',
    transform: replaceOnce(
      "    }catch(e){}\n    return { cost:null, source:'unknown' };",
      "    }catch(e){}"),
  },
  {
    id: 'MR50', name: 'the cost source is only drawn at save, never when the invoice line is picked',
    target: 'RT7', guard: 'at pick time the row says the cost is unknown',
    transform: replaceOnce(
      "      if(row) await retSrcNote(row, src.source, inv.id);",
      "      if(false) await retSrcNote(row, src.source, inv.id);"),
  },
  {
    id: 'MR51', name: 'a return accepts a delegate that belongs to neither the client nor the invoice again',
    target: 'RT8', guard: 'a delegate belonging to neither the client nor the invoice is refused',
    transform: replaceOnce(
      "      if(dlId!==_invDl && dlId!==_clDl){",
      "      if(false){"),
  },
  {
    id: 'MR52', name: 'deleting a delegate leaves the returns and adjustments that name it orphaned again',
    target: 'RT8', guard: 'a delegate a return names cannot be deleted',
    transform: replaceOnce(
      "  if(_rets.length || _adjs.length){",
      "  if(false){"),
  },
  {
    id: 'MR53', name: 'an invoice is deleted with no confirmation at all',
    target: 'BK1', guard: 'deleting a frozen client invoice asks first',
    transform: replaceOnce(
      "  if(!confirm(_msg)) return;",
      "  if(false) return;"),
  },
  {
    id: 'MR54', name: 'the frozen balance is not captured, so the blacklist row prints the balance of the day',
    target: 'BK1', guard: 'a later invoice moves today balance to 700 and leaves the frozen figure at 500',
    transform: replaceOnce(
      "  cl.freezeBalance=_freezeBal; cl.freezeAt=td();",
      "  cl.freezeBalance=null; cl.freezeAt=null;"),
  },
  {
    id: 'MR55', name: 'a client can be frozen with no written reason',
    target: 'BK1', guard: 'freezing without a written reason is refused',
    transform: replaceOnce(
      "  if(!reason) return showToast(",
      "  if(false) return showToast("),
  },
  {
    id: 'MR56', name: 'the detailed statement closes on the line sum and says nothing about the gap to the header net',
    target: 'ST1', guard: 'the detail sheet names the gap between the lines and the header',
    transform: replaceOnce(
      "          if(Math.abs(_diff)>0.004){",
      "          if(false){"),
  },
  {
    id: 'MR57', name: 'the print button keeps the pre-edit invoice after an update',
    target: 'ST2', guard: 'the print button prints the stored figures (paid 700, remaining 300), not the stale copy',
    transform: replaceOnce(
      "  await printInvoiceById(inv.id); // rikaz318: recomputed prev balance, never the stamp",
      "  prOpen({kind:'invoice',header:'none',title:'فاتورة',bodyHtml:invoicePrintHtml(inv,null)});"),
  },
  {
    id: 'MR58', name: 'a deleted invoice can still be printed from the stale variable',
    target: 'ST2', guard: 'after deleting the invoice, pressing print prints nothing',
    transform: replaceOnce(
      "  if(_lastSavedInv && String(_lastSavedInv.id)===String(id)) _lastSavedInv=null;",
      "  if(false) _lastSavedInv=null;"),
  },
  {
    id: 'MR59', name: 'the summary statement opens at zero whatever came before the period',
    target: 'ST3', guard: 'the December sheet opens on the November balance',
    transform: replaceOnce(
      "    const _openingBal=n2(_openMap.get(clId)||0);",
      "    const _openingBal=0;"),
  },
  {
    id: 'MR60', name: 'an invoice pointing at a deleted delegate falls in no row of the delegates report again',
    target: 'ST4', guard: 'the orphaned invoice lands in a named bucket',
    transform: replaceOnce(
      "    const uInvs=invs.filter(i=>(!i.delegateId||_orphan(i.delegateId)));",
      "    const uInvs=invs.filter(i=>!i.delegateId);"),
  },
  {
    id: 'MR61', name: 'a withdrawal above the balance saves with no reason again',
    target: 'RV4', guard: 'a withdrawal above the balance is refused',
    transform: replaceOnce(
      "      if(type==='withdraw' && n2(amount)>n2(_sum.balance) && !_reason)",
      "      if(false)"),
  },
  {
    id: 'MR62', name: 'a negative settlement rate is accepted again',
    target: 'RV4', guard: 'a negative rate is refused',
    transform: replaceOnce(
      "  if(!(pct>=0)) return showToast(",
      "  if(false) return showToast("),
  },
  {
    id: 'MR63', name: 'a negative balance is labelled closed again',
    target: 'RV4', guard: 'the financier reads as owed to the shop',
    transform: replaceOnce(
      "  if(s.balance<0) return 'مدين للمحل';",
      "  if(false) return 'مدين للمحل';"),
  },
  {
    id: 'MR64', name: 'time_weighted is computed to today instead of the settlement period',
    target: 'RV5', guard: 'time_weighted settles 10,000 for Jan-Jun',
    transform: replaceAll(
      "    const tw=finTimeWeightedIn(finId, periodFrom, periodTo);",
      "    const tw=finTimeWeighted(finId, td());"),
  },
  {
    id: 'MR65', name: 'final_balance multiplies today balance instead of the balance at the period end',
    target: 'RV5', guard: 'final_balance settles 20,000 on the 200,000 held at the end of August',
    transform: replaceAll(
      "    profitDue=n2(finPrincipalAt(finId, periodTo)*pct/100);",
      "    profitDue=n2(s.balance*pct/100);"),
  },
  {
    id: 'MR66', name: 'a settlement stores no period unless the method is annual_rate',
    target: 'RV5', guard: 'and stores the period it was computed on',
    transform: replaceOnce(
      "      periodFrom: periodFrom||'', periodTo: periodTo||td(),",
      "      periodFrom: method==='annual_rate'?(periodFrom||''):'', periodTo: method==='annual_rate'?(periodTo||td()):td(),"),
  },
  {
    id: 'MR67', name: 'the settlement total due adds today balance to a past period again',
    target: 'RV5', guard: 'the stored total due is the period-end figure',
    transform: replaceOnce(
      "      totalDue:n2(n2(finPrincipalAt(finId, periodTo||td()))+n2(accruedTotal-n2(finTxOf(finId).filter(t=>t.type==='profit_paid' && String(t.date||'')<=String(periodTo||td())).reduce((a,t)=>a+n2(t.amount),0)))),",
      "      totalDue:n2(s.balance+unpaid),"),
  },
  {
    id: 'MR68', name: 'the reason field shows on every movement again',
    target: 'RV5', guard: 'the reason field stays hidden until a ceiling is crossed',
    transform: replaceOnce(
      "  row.style.display=over?'':'none';",
      "  row.style.display='';"),
  },
  {
    id: 'MR69', name: 'the commissions sheet labels its period figure as the client balance again',
    target: 'ST5', guard: 'the commissions report names the figure as the period remainder',
    transform: replaceOnce(
      "color:var(--red)\">المتبقي على فواتير الفترة (بلا رصيد افتتاحي)</td>",
      "color:var(--red)\">الرصيد القائم (المتبقي)</td>"),
  },
  {
    id: 'MR70', name: 'the daily report card labels its period figure as the client balance again',
    target: 'ST5', guard: 'the daily and monthly reports carry the same label',
    // the daily and monthly cards carry the same label text, so this replaces the first one (the daily card)
    transform: text => {
      const from = "margin-bottom:4px\">المتبقي على فواتير الفترة (بلا رصيد افتتاحي)</div>";
      const i = text.indexOf(from);
      if (i < 0) throw new Error('anchor not found: the daily card label');
      return text.slice(0, i) + "margin-bottom:4px\">الرصيد القائم</div>" + text.slice(i + from.length);
    },
  },
  {
    id: 'MR71', name: 'the stored invoice remainder is clamped at zero again, so an overpayment disappears',
    target: 'ST6', guard: 'the overpaid invoice stores net 1,000, paid 1,200 and a signed remainder of -200',
    transform: replaceOnce(
      "    const remainOnNew=n2(net-paidOnNew);",
      "    const remainOnNew=n2(Math.max(0,net-paidOnNew));"),
  },
  {
    id: 'MR72', name: 'the routes report groups rows by the client route today again, so moving a client rewrites past periods',
    target: 'ST7', guard: 'an invoice written on route A stays under route A after the client moved to route B',
    transform: replaceOnce(
      "const routeMap=groupLedgerBy(filtInvs, filtRets, filtAdjs, rec=>_docRoute(rec));",
      "const routeMap=groupLedgerBy(filtInvs, filtRets, filtAdjs, rec=>C.clients.find(c=>c.id===rec.clientId)?.route||'غير محدد');"),
  },
  {
    id: 'MR73', name: 'the routes report filter compares the client route today again',
    target: 'ST7', guard: 'filtering to route B shows only the document that belongs to route B',
    transform: replaceOnce(
      "if(route&&_docRoute(i)!==route)return false;",
      "if(route&&cl?.route!==route)return false;"),
  },
  {
    id: 'MR74', name: 'the commission is back on the gross collected, with the cash refunded never subtracted',
    target: 'ST8', guard: 'the commission is 49 (800 x 3% + 500 x 5%), not 75',
    transform: replaceOnce(
      "    comm=n2(comm + n2(n2(paid-back)*rate/100));",
      "    comm=n2(comm + n2(paid*rate/100));"),
  },
  {
    id: 'MR75', name: 'the commission uses the delegate rate today again, ignoring the rate stored on the invoice',
    target: 'ST8', guard: 'each invoice stores the rate in force when it was written (3% then 5%)',
    transform: replaceOnce(
      "  const rateOf=d=>{ const r=_commRateStored(d); if(r===null){ fallback++; return curRate; } return r; };",
      "  const rateOf=d=>{ const r=null; if(r===null){ fallback++; return curRate; } return r; };"),
  },
  {
    id: 'MR76', name: 'the commissions sheet stops printing the rule it is computed by',
    target: 'ST8', guard: 'the sheet prints the rule line',
    transform: text => {
      const i = text.indexOf('<div id="commRuleLine"');
      if (i < 0) throw new Error('anchor not found: the commissions rule line');
      const j = text.indexOf('</div>', i);
      if (j < 0) throw new Error('anchor not closed: the commissions rule line');
      return text.slice(0, i) + text.slice(j + 6);
    },
  },
  {
    id: 'MR77', name: 'quantities are added as text again in the items report, so 2 and 3 print 23',
    target: 'ST9', guard: 'two text quantities of 2 and 3 print as a quantity of 5',
    transform: replaceOnce(
      "    const m=map.get(key); m.qty=n2(m.qty+n2(it.qty)); m.total=n2(m.total+n2(it.total)); m.cnt++;",
      "    const m=map.get(key); m.qty=n2(m.qty+it.qty); m.total=n2(m.total+it.total); m.cnt++;"),
  },
  {
    id: 'MR78', name: 'the monthly report builds its month end by appending -31 again, so February is refused as a missing date',
    target: 'ST10', guard: 'February ends on the 28th, so an invoice dated 2026-02-28 is in the month',
    transform: replaceOnce(
      "  const from=mFrom+'-01', to=_monthEnd(mTo);",
      "  const from=mFrom+'-01', to=mTo+'-31';"),
  },
  {
    id: 'MR79', name: 'the monthly report drops the range refusal again, so an inverted month prints a reversed zero period',
    target: 'ST10', guard: 'an inverted month refuses with the named message',
    transform: replaceOnce(
      "  if(_rangeRefusal(from, to, 'rMonthOut')) return;",
      "  "),
  },
  {
    id: 'MR81', name: 'the settlement report adds positive balances only again, so a creditor vanishes from the header',
    target: 'ST11', guard: 'the header prints debit 400, credit 200 and net 200',
    transform: replaceOnce(
      "    if(rem>0) totalDebit=n2(totalDebit+rem); else if(rem<0) totalCredit=n2(totalCredit+rem);",
      "    if(rem>0) totalDebit=n2(totalDebit+rem);"),
  },
  {
    id: 'MR82', name: 'the settlement report drops blacklisted clients silently again, with no frozen line',
    target: 'ST11', guard: 'the blacklisted client is named as frozen with its own 500',
    transform: replaceOnce(
      "    const r=clRemain(cl.id); if(!r) return; frozenSum=n2(frozenSum+r); frozenN++;",
      "    const r=clRemain(cl.id); if(!r) return; frozenSum=n2(frozenSum+r);"),
  },
  {
    id: 'MR83', name: 'the balance report drops a client whose period movement nets to zero again',
    target: 'ST12', guard: 'the client whose November return was refunded in cash keeps a row',
    transform: replaceOnce(
      "    .filter(r=>r.close!==0||r.m.sales!==0||r.m.returns!==0||r.m.paid!==0||(r.m.adjustments||0)!==0||(rawCount.get(r.cid)||0)>0);",
      "    .filter(r=>r.close!==0||r.m.sales!==0||r.m.returns!==0||r.m.paid!==0||(r.m.adjustments||0)!==0);"),
  },
  {
    id: 'MR84', name: 'the balance report prints the net adjustment instead of the gross movement in its new column',
    target: 'ST12', guard: 'the client whose adjustments cancel keeps a row, with net 0 and gross movement 100',
    transform: replaceOnce(
      "<td style=\"color:#c9a227\">${fmt(m.adjustments||0)}</td><td style=\"color:#c9a227\">${fmt(grossAdj.get(cid)||0)}</td>",
      "<td style=\"color:#c9a227\">${fmt(m.adjustments||0)}</td><td style=\"color:#c9a227\">${fmt(m.adjustments||0)}</td>"),
  },
  {
    id: 'MR85', name: 'the items report ignores returns again, so a fully returned product still shows its gross',
    target: 'ST13', guard: 'the sold product prints 10 sold for 1,000, 10 returned for (1,000) and a net of 0',
    transform: replaceOnce(
      "    const m=map.get(key); m.retQty=n2(m.retQty+n2(it.qty)); m.retTotal=n2(m.retTotal+n2(it.total));",
      "    const m=map.get(key);"),
  },
  {
    id: 'MR86', name: 'the least-sold list leaves out the products that had no sales in the period',
    target: 'ST13', guard: 'the least-sold list names the registered product with no sales in the period',
    transform: replaceOnce(
      "  }).sort((a,b)=>(a.net-b.net)||String(a.name).localeCompare(String(b.name),'ar')).slice(0,5);",
      "  }).filter(x=>x.sold).sort((a,b)=>(a.net-b.net)||String(a.name).localeCompare(String(b.name),'ar')).slice(0,5);"),
  },
  {
    id: 'MR87', name: 'the items report resolves a line by its stored name before its product code again',
    target: 'ST13', guard: 'a line carrying one product code and another product name lands on the code',
    transform: text => {
      // the same line appears in the invoice loop and the return loop; the invoice loop is the target
      const from = "    const prod=(pid>0&&byId.get(pid))||byName.get(nm)||null;";
      const at = text.indexOf(from);
      if (at < 0) throw new Error('anchor not found: the invoice line identity resolution');
      return text.slice(0, at) + "    const prod=byName.get(nm)||(pid>0&&byId.get(pid))||null;" + text.slice(at + from.length);
    },
  },
  {
    id: 'MR88', name: 'the client card header drops the adjustments again, so the balance cannot be explained',
    target: 'ST14', guard: 'the header shows the 30 adjustment and a 270 balance',
    transform: replaceOnce(
      "    <span style=\"color:#c9a227\">التسويات: <b>${fmt(bAdj)}</b></span>\n",
      ""),
  },
  {
    id: 'MR89', name: 'the client card lists its returns in storage order again instead of newest first',
    target: 'ST14', guard: 'the returns are printed newest first',
    transform: replaceOnce(
      "  rets.sort((a,b)=>(String(b.date||'').localeCompare(String(a.date||'')))||((b.createdAt||0)-(a.createdAt||0))||((b.num||0)-(a.num||0)));",
      "  "),
  },
  {
    id: 'MR90', name: 'a blacklisted client is no longer named on the card',
    target: 'ST14', guard: 'a blacklisted client is named on the card',
    transform: replaceOnce(
      "  ${cl?.blacklisted?`<div id=\"liFrozenLine\" style=\"font-size:.78rem;font-weight:700;color:var(--red);margin-bottom:12px\">🚫 عميل في القائمة السوداء — رصيده مجمّد: يظهر موسومًا باسمه ومبلغه في تقارير الفترات، ويُستثنى من الرصيد الحالي</div>`:''}`;",
      "  `;"),
  },
  {
    id: 'MR92', name: 'the boot alert counts blacklisted clients again, disagreeing with the report',
    target: 'ST15', guard: 'the total and the count exclude the blacklisted 400',
    // two edits: the alert's own skip and the shared lateOf's skip. Removing only one leaves the client out
    // anyway, and a mutation that no longer changes the answer is not the defect it describes.
    transform: compose(
      replaceOnce(
        "    if(cl.blacklisted){\n      if(n2(clRemain(cl.id))>0){ frozenN++; frozenAmt=n2(frozenAmt+n2(clRemain(cl.id))); }\n      return;\n    }\n",
        ""),
      replaceOnce(
        "  if(cl.blacklisted) state=null;                                  // frozen: excluded everywhere, named by the screen",
        "  if(false) state=null;                                          // mutation: the frozen client is classified like any other")),
  },
  {
    id: 'MR93', name: 'the daily report prints without checking that it was shown or that its filters still match',
    target: 'ST18', guard: 'printing before Show refuses with a named message',
    transform: replaceOnce(
      "function printDailyRep(){ if(!_printGuard('rDailyOut')) return; openPrintWin(document.getElementById('rDailyOut').innerHTML); }",
      "function printDailyRep(){ openPrintWin(document.getElementById('rDailyOut').innerHTML); }"),
  },
  {
    id: 'MR94', name: 'the invoice range query compares the stored date as a string again, so a legacy date falls out of every period',
    target: 'ST19', guard: 'the January report counts both invoices and both values (300)',
    transform: replaceOnce(
      "  return all.filter(r => { const d=isoDate(r.date); return d!==null && d>=f && d<=t; });\n}\nasync function idbInvByClient",
      "  return all.filter(r => r.date >= f && r.date <= t);\n}\nasync function idbInvByClient"),
  },
  {
    id: 'MR95', name: 'the audit stops naming the records whose date cannot be read',
    target: 'ST19', guard: 'the audit names the one unreadable date',
    transform: replaceOnce(
      "    for(const r of await idbAll(st)) if(!isoDate(r.date)) out.push({store:st, id:r.id, num:r.num, date:r.date, clientId:r.clientId});",
      "    for(const r of await idbAll(st)) void r;"),
  },
  {
    id: 'MR96', name: 'the printed invoice uses the program prefix today again, so a reprint renumbers an old document',
    target: 'ST20', guard: 'reprinting it after the program prefix changed prints its own prefix',
    transform: replaceOnce(
      "  const co=C.settings; const prefix=(inv&&inv.prefix)||co.invPrefix||'INV';",
      "  const co=C.settings; const prefix=co.invPrefix||'INV';"),
  },
  {
    id: 'MR97', name: 'the invoice stops storing the prefix it was written under',
    target: 'ST20', guard: 'the invoice stores the prefix in force when it was written',
    transform: replaceOnce(
      "    const newInv={id:uid(),num:invNum,prefix:prefix,date,",
      "    const newInv={id:uid(),num:invNum,date,"),
  },
  {
    id: 'MR98', name: 'manual debt increases stop being aged by their own date again',
    target: 'ST21', guard: 'today\'s 100 raises the 0-30 bucket by 100',
    transform: replaceOnce(
      "    ...(adjs||[]).filter(a=>n2(adjNet(a))<0).map(a=>({id:a.id, date:a.date, amt:n2(-adjNet(a)), kind:'adjustment', createdAt:a.createdAt||0})),",
      "    ...(adjs||[]).filter(a=>n2(adjNet(a))>9e9).map(a=>({id:a.id, date:a.date, amt:n2(-adjNet(a)), kind:'adjustment', createdAt:a.createdAt||0})),"),
  },
  {
    id: 'MR99', name: 'a debt added today is aged into the oldest bucket instead of the current one',
    target: 'ST21', guard: 'today\'s 100 raises the 0-30 bucket by 100 and leaves the +90 bucket alone',
    transform: replaceOnce(
      "        const bi=(days===null)?3:(days<=30?0:days<=60?1:days<=90?2:3);\n        bk[bi]=n2(bk[bi]+r.open); aged=n2(aged+r.open);",
      "        const bi=(days===null)?3:(days<=30?3:days<=60?1:days<=90?2:3);\n        bk[bi]=n2(bk[bi]+r.open); aged=n2(aged+r.open);"),
  },
  {
    id: 'MN15', name: 'every password hash uses the same empty salt', target: 'PW2',
    guard: 'every hash carries its own random salt',
    transform: replaceOnce(
      "function pwHash(pw){\n  const salt=new Uint8Array(16); crypto.getRandomValues(salt);",
      "function pwHash(pw){\n  const salt=new Uint8Array(16);"),
  },
  {
    id: 'MN17', name: 'an empty source URL still starts an update check', target: 'UP1',
    guard: 'with the source URL empty nothing is fetched',
    transform: replaceOnce(
      "  if(!UPDATE_CONFIG.feedUrl) return {status:'unconfigured'};",
      "  if(false) return {status:'unconfigured'};"),
  },
  {
    id: 'MN18', name: 'the 24-hour window is ignored, so every boot checks again', target: 'UP6',
    guard: 'one check per 24 hours',
    transform: replaceOnce(
      "  if(last&&(Date.now()-last)<UPDATE_EVERY) return {status:'not-due'};",
      "  if(false) return {status:'not-due'};"),
  },
  {
    id: 'MN19', name: 'the signed text leaves out the package digest, so a signature over another digest fits', target: 'UP8',
    guard: 'a signature over another manifest is refused when only the digest differs',
    transform: replaceOnce(
      "  return 'rikaz-update-v1\\n'+String(m&&m.version||'')+'\\n'+String(m&&m.sha256||'').toLowerCase()+'\\n'",
      "  return 'rikaz-update-v1\\n'+String(m&&m.version||'')+'\\n'"),
  },
  {
    id: 'MN16', name: 'the shipped PBKDF2 runs one iteration instead of the stated count', target: 'PW7',
    guard: 'the iteration count and salt size are the stated ones',
    transform: replaceOnce("const PW_ITER=60000;", "const PW_ITER=1;"),
  },  {
    id: 'M261', name: 'the settlement preview computes the two non-annual methods to today again, so the owner approves one figure and the record stores another',
    target: 'T151', guard: 'time weighted: the preview profit is the profit the record stores',
    transform: text => replaceOnce(
      "      const tw=finTimeWeightedIn(finId, periodFrom, periodTo);\n      profitDue=n2(tw.weightedAvg*pct/100);",
      "      const tw=finTimeWeighted(finId, td());\n      profitDue=n2(tw.weightedAvg*pct/100);")(replaceOnce(
      "      profitDue=n2(finPrincipalAt(finId, periodTo)*pct/100);",
      "      profitDue=n2(s.balance*pct/100);")(text)),
  },
  {
    id: 'M262', name: 'the profit report loses its tile again, so the panel that carries the whole profit UI cannot be opened',
    target: 'T150', guard: 'the reports page carries a tile whose text names the profit report',
    transform: replaceOnce(
      "          <div class=\"qb\" onclick=\"showRep('profitrep')\" style=\"padding:16px\"><span class=\"qi\">💹</span>أرباح الأصناف</div>\n",
      ""),
  },
  {
    id: 'M263', name: 'a return linked to a sale line stops consuming that line, so two returns against one sale are both deducted and the period prints a loss',
    target: 'T152', guard: 'the second return is withheld and named as a return on a sale that is already fully returned',
    transform: replaceOnce(
      "          if(n2(n2(_priorReturnedQty(inv.id, li, _retId))+qty) > n2(line.qty)) return { withheld:'exhausted' };\n          const p=_pool.find(e=>e.invId===String(inv.id) && e.idx===li);\n          if(p && p.left>=qty){ p.left=n2(p.left-qty); }\n          deductedMonths.add(_monthOf(inv.date));\n          return { ok:true };",
      "          deductedMonths.add(_monthOf(inv.date));\n          return { ok:true };"),
  },
  {
    id: 'M264', name: 'a return saved with no item lines is folded into the period total silently again',
    target: 'T153', guard: 'the period names the return that has no item lines, with its amount',
    transform: replaceOnce(
      "    (emptyRets.length\n    ? `<div style=\"color:var(--org);font-weight:700;margin-bottom:6px\">⚠️ ${emptyRets.length.toLocaleString('ar-EG')} مرتجع بلا بنود",
      "    (false\n    ? `<div style=\"color:var(--org);font-weight:700;margin-bottom:6px\">⚠️ ${emptyRets.length.toLocaleString('ar-EG')} مرتجع بلا بنود"),
  },
  {
    id: 'M265', name: 'the profit report stops naming the frozen client whose profit it counts, so one word means two things again',
    target: 'T154', guard: 'and the report names him and his amount under the total',
    transform: replaceOnce(
      "    (_frozenProfit.size",
      "    (false"),
  },
  {
    id: 'M266', name: 'the caption under the period outstanding goes back to naming an opening balance the figure does not include',
    target: 'T155', guard: 'the caption does not claim an opening balance, which the figure does not include',
    // the same caption sits in the daily and the monthly card; T155 reads the monthly one, so this flips the
    // last occurrence and leaves the daily card alone: one case, one reader.
    transform: text => {
      const good = 'بطاقات الفترة:';
      const bad = 'بطاقات الفترة: الافتتاحي + المبيعات − المرتجعات − التحصيلات − التسويات';
      const i = text.lastIndexOf(good);
      if (i < 0) throw new Error('mutation anchor missing: period caption');
      return text.slice(0, i) + bad + text.slice(i + good.length);
    },
  },
  {
    id: 'M267', name: 'the withheld-return note prints even when nothing was withheld, so a clean month carries a warning that means nothing',
    target: 'T102', guard: 'with no withheld note, because the sale line it reverses was priced',
    transform: replaceOnce(
      "    (withheldLines.length\n    ? (n2(retWithheldAmt-retOtherAmt)<0",
      "    (true\n    ? (n2(retWithheldAmt-retOtherAmt)<0"),
  },
  {
    id: 'M268', name: 'the withheld-return note prints even when nothing was withheld, in the three-month reading',
    target: 'T105', guard: 'and nothing is withheld in December, because both sale lines were priced',
    transform: replaceOnce(
      "    (withheldLines.length\n    ? (n2(retWithheldAmt-retOtherAmt)<0",
      "    (true\n    ? (n2(retWithheldAmt-retOtherAmt)<0"),
  },
  {
    id: 'M269', name: 'the return is silently dropped: not deducted and not named, so the period simply ignores it',
    target: 'T102', guard: 'December deducts the 40 and prints -40.00',
    transform: replaceOnce(
      "    retProfit=n2(retProfit+n2((n2(it.price)-c)*n2(it.qty)));",
      "    retProfit=n2(retProfit);"),
  },
  {
    id: 'M270', name: 'the return is silently dropped: not deducted and not named, in the three-month reading',
    target: 'T105', guard: 'the three months reported separately agree with the same three months in one shot',
    transform: replaceOnce(
      "    retProfit=n2(retProfit+n2((n2(it.price)-c)*n2(it.qty)));",
      "    retProfit=n2(retProfit);"),
  },
  {
    id: 'M271', name: 'the clients report drops a client whose period nets to zero again, so a cash-refunded return and opposing adjustments disappear',
    target: 'T156', guard: 'the cash-refunded client is printed instead of vanishing into «لا توجد بيانات»',
    transform: replaceOnce(
      ".filter(r=>r.close!==0||r.m.sales!==0||r.m.returns!==0||r.m.paid!==0||(r.m.adjustments||0)!==0||r.cash!==0||r.adjGross!==0);",
      ".filter(r=>r.close!==0||r.m.sales!==0||r.m.returns!==0||r.m.paid!==0||(r.m.adjustments||0)!==0);"),
  },
  {
    id: 'M272', name: 'the clients report loses the cash-refunded and gross-adjustment columns, so a zero-net client prints with nothing to explain him',
    target: 'T156', guard: 'and his row carries the 100.00 cash refunded in its own column',
    // anchored on the clients report's own header. R-039 renamed the returns column to «صافي المرتجعات» and
    // R-051 added the two columns this mutation removes, so the anchor names the current header exactly.
    transform: replaceOnce(
      "<th>العميل</th><th>خط السير</th><th>الفواتير</th><th>الرصيد الافتتاحي</th><th>المبيعات</th><th>صافي المرتجعات</th><th>النقد المردود</th><th>التحصيلات</th><th>التسويات</th><th>حركة التسويات (إجمالي)</th><th>الرصيد الختامي</th>",
      "<th>العميل</th><th>خط السير</th><th>الفواتير</th><th>الرصيد الافتتاحي</th><th>المبيعات</th><th>صافي المرتجعات</th><th>التحصيلات</th><th>التسويات</th><th>الرصيد الختامي</th>"),
  },
  {
    id: 'M273', name: 'the invoice form clamps the remainder at zero again, so an overpaid invoice reads 0.00 on the form and -100.00 everywhere else',
    target: 'T157', guard: 'the form prints the signed -100.00 the record holds',
    transform: replaceOnce(
      "  const remain=n2(net-paid);\n  const overpaid=n2(Math.max(0,paid-net));",
      "  const remain=n2(Math.max(0,net-paid));\n  const overpaid=n2(Math.max(0,paid-net));"),
  },
  {
    id: 'M274', name: 'deleting the invoice leaves its print frame on screen again, over a page whose print button then refuses',
    target: 'T158', guard: 'and deleting the invoice takes it off the screen',
    transform: replaceOnce(
      "  if(typeof window.__printClose==='function') window.__printClose();\n",
      ""),
  },
  {
    id: 'M275', name: 'the CSV export loses the adjustments again, so a balance cannot be reconciled from the files',
    target: 'T159', guard: 'the adjustments export exists and carries the adjustment with its amount and direction',
    transform: replaceOnce(
      "  } else if (type==='adjustments') {",
      "  } else if (false) {"),
  },
  {
    id: 'M276', name: 'the CSV export writes a leading = + - or @ straight into the cell again, so the file carries a live formula',
    target: 'T160', guard: 'no cell still starts with = + - or @',
    transform: replaceOnce(
      "  const safeCell=v=>{ const str=String(v); return /^[=+\\-@\\t\\r]/.test(str) ? \"'\"+str : str; };",
      "  const safeCell=v=>String(v);"),
  },
  {
    id: 'M277', name: 'an unreadable createdAt throws out of the export again, so the file is never written and nothing is said',
    target: 'T161', guard: 'the export still wrote a file, and both invoices are in it',
    transform: replaceOnce(
      "  const isoTime=t=>{ if(!t) return ''; const d=new Date(t); return isNaN(d.getTime()) ? '' : d.toISOString().replace('T',' ').slice(0,19); };",
      "  const isoTime=t=> t ? new Date(t).toISOString().replace('T',' ').slice(0,19) : '';"),
  },
  {
    id: 'M278', name: 'the ledger columns call the net return figure plain «المرتجعات» again, so one word carries two numbers',
    target: 'T162', guard: 'the clients report has a «صافي المرتجعات» column and no plain «المرتجعات» column',
    // anchored on the clients report's own header, which is the table T162 reads
    transform: replaceOnce(
      "<th>العميل</th><th>خط السير</th><th>الفواتير</th><th>الرصيد الافتتاحي</th><th>المبيعات</th><th>صافي المرتجعات</th>",
      "<th>العميل</th><th>خط السير</th><th>الفواتير</th><th>الرصيد الافتتاحي</th><th>المبيعات</th><th>المرتجعات</th>"),
  },
  {
    id: 'M279', name: 'the mix calculator takes a negative percentage as typed and hides it, so the row looks empty while the total loses money',
    target: 'T163', guard: 'the negative row is marked on the screen, not silently ignored',
    transform: replaceOnce(
      "    const pct=(isFinite(pctRaw)&&pctRaw>0)?pctRaw:0;",
      "    const pct=isFinite(pctRaw)?pctRaw:0;"),
  },
  {
    id: 'M280', name: 'the ratio is rounded to one decimal again, so 12.35 prints 12.4 and the line does not add up to what was typed',
    target: 'T163', guard: 'the ratio prints 12.35%, not 12.4%',
    transform: replaceOnce(
      "  const pctStr=Number(totalPct.toFixed(2))+'%';",
      "  const pctStr=Number.isInteger(totalPct)?totalPct+'%':totalPct.toFixed(1)+'%';"),
  },
  {
    id: 'M281', name: 'the boot alert goes back to counting invoices older than 90 days with a remainder, including frozen clients - so it no longer matches the report it is drawn from',
    target: 'T165', guard: 'the alert and the report print the same count',
    transform: replaceOnce(
      "    if(lateOf(cl, iC, rC, aC, 90, now).state==='overdue') count++;",
      "    (iC[cl.id]||[]).forEach(i=>{ if(n2(i.remain)>0 && daysBetween(i.date,now)>90) count++; });"),
  },
  {
    id: 'M282', name: 'the alert dates lateness on the newest activity instead of the last invoice, so a debtor who paid something yesterday drops out',
    target: 'T165', guard: 'a debtor whose oldest invoice is 120 days old is late even though his newest invoice is 10 days old',
    transform: replaceOnce(
      "    if(lateOf(cl, iC, rC, aC, 90, now).state==='overdue') count++;",
      "    { const L=lateOf(cl, iC, rC, aC, 90, now); if(L.state==='overdue' && L.lastAge!==null && L.lastAge>90) count++; }"),
  },
  {
    id: 'M283', name: 'the alert leaves the frozen client out of its count without saying so, so the shop sees one number in the alert and a larger one in the report with no way to tell why',
    target: 'T165', guard: 'the frozen client is out of the alert count and named with his amount, as the balance report does',
    transform: replaceOnce(
      "    const excl=frozenN>0?` · مستثنى: ${frozenN} عميل مجمّد برصيد ${fmt(frozenAmt)} جنيه (قائمة سوداء)`:'';",
      "    const excl='';"),
  },
  {
    id: 'M284', name: 'deleting a frozen client\'s invoice goes quiet again - no sentence saying the client is frozen, so the shop deletes history without being told it is history',
    target: 'T166', guard: 'and it says the client is frozen',
    transform: replaceOnce(
      "    +(_cl&&_cl.blacklisted?'⚠️ هذا العميل مجمّد (قائمة سوداء) — حذف فاتورته يغيّر أرقامه التاريخية.\\n\\n':'')",
      "    +''"),
  },
  {
    id: 'M285', name: 'the program refuses to delete a frozen client\'s invoice - it turns the shop\'s own decision into a rule of its own and blocks the deletion',
    target: 'T166', guard: 'the shop said yes, so the invoice is gone',
    transform: replaceOnce(
      "  if(!confirm(_msg)) return;",
      "  if(!confirm(_msg)) return; if(_cl&&_cl.blacklisted) return;"),
  },
  {
    id: 'M286', name: 'the returns report keeps a frozen client\'s return and says nothing about it - the same client is marked in the profit report and unmarked here',
    target: 'T164', guard: 'the returns report keeps the frozen client\'s return and names him with the amount',
    transform: replaceOnce(
      "</div>${repDlLabel(did)}${blLine}",
      "</div>${repDlLabel(did)}"),
  },
  {
    id: 'M287', name: 'the dashboard cards count a frozen client\'s sale again, so the same day reads 1,300 on the dashboard and 400 in the daily report',
    target: 'T167', guard: 'the sales card prints 400, the day\'s sales without the frozen client',
    transform: replaceOnce(
      "  const ti=_tiAll.filter(i=>!blIsFrozen(i.clientId));",
      "  const ti=_tiAll.slice();"),
  },
  {
    id: 'M288', name: 'the dashboard leaves the frozen client out of the figure and says nothing, so the shop sees a number it cannot reconcile with the day\'s documents',
    target: 'T167', guard: 'and the card names what it left out',
    transform: replaceOnce(
      "  const _blNote=(_blTi||_blTr)",
      "  const _blNote=false&&(_blTi||_blTr)"),
  },
  {
    id: 'M289', name: 'the invoice takes the counter as its number again, so a counter behind the book prints a number that is already on a paper in the shop',
    target: 'T168', guard: 'the new invoice takes a number above every number already in the book',
    transform: replaceOnce(
      "    const invNum=await _freeDocNum('invoices','num', C.settings.nextInvNum);",
      "    const invNum=C.settings.nextInvNum;"),
  },
  {
    id: 'M290', name: 'a repeated manual reference is saved without a word, so two papers in the shop carry the same reference and nothing says which is which',
    target: 'T168', guard: 'the repeated reference is named before the save',
    transform: replaceOnce(
      "      if(_dup && !confirm(",
      "      if(false && _dup && !confirm("),
  },
  {
    id: 'M291', name: 'the profit report keeps a period default of its own, so two reports shown one after the other cover different windows and nothing says which',
    target: 'T169', guard: 'the profit report opens on the same window as the balance report',
    transform: replaceOnce(
      "    ['rProfitFrom','rProfitTo'],['rSplitFrom','rSplitTo'],['rOverdueFrom','rOverdueTo']];",
      "    ['rSplitFrom','rSplitTo'],['rOverdueFrom','rOverdueTo']];"),
  },
  {
    id: 'M292', name: 'the report ranges open on today alone again instead of the month, so a report shown without touching the dates covers one day and looks empty',
    target: 'T169', guard: 'every report range opens on the first of the month up to today',
    transform: replaceOnce(
      "  const _p=defaultPeriod(), t=_p.to, m=_p.month;",
      "  const _p=defaultPeriod(), t=_p.to, m=_p.month; _p.from=_p.to;"),
  },
  {
    id: 'M293', name: 'a negative paid value passes the save again, so a sale can be booked as if the shop had paid the customer',
    target: 'T170', guard: 'a negative paid is refused',
    transform: replaceOnce(
      "    if(paid!==null&&paid<0) bad('المدفوع','المدفوع لا يكون سالباً');",
      ""),
  },
  {
    id: 'M294', name: 'a negative cost on a sale line passes the save again, so the invoice prints a profit the shop never made',
    target: 'T170', guard: 'a negative cost is refused',
    transform: replaceOnce(
      "    if(c!==null&&c<0) bad('التكلفة','التكلفة لا تكون سالبة (بند '+(ix+1)+')');",
      ""),
  },
  {
    id: 'M295', name: 'a commission rate of 300 passes the save again, so the delegate is paid three times the sale',
    target: 'T170', guard: 'a commission rate of 300 is refused',
    transform: replaceOnce(
      "    if(rate!==null&&(rate<0||rate>100)) bad('نسبة العمولة','نسبة العمولة بين 0 و100');",
      ""),
  },
  {
    id: 'M296', name: 'picking the client leaves the delegate blank again, so the shop types it on every document and a missed field books the sale to nobody',
    target: 'T171', guard: 'picking the client fills his delegate',
    transform: replaceOnce(
      "textContent=route?'خط السير: '+route:''; inheritDelegate('invDl', id); _invPrevKey=''; refreshInvPrevBal();  saveDraft(); }",
      "textContent=route?'خط السير: '+route:''; _invPrevKey=''; refreshInvPrevBal();  saveDraft(); }"),
  },
  {
    id: 'M297', name: 'the print guard ignores the book and only checks the filters again, so a sheet is printed from figures the shop has already changed',
    target: 'T173', guard: 'after a sale is entered the same print is refused',
    transform: replaceOnce(
      "  if(Number(st.ver)!==Number(DATA_VER)){ showToast('❌ تغيّرت البيانات بعد عرض التقرير — اضغط «عرض» مرة أخرى قبل '+act); return false; }",
      ""),
  },
  {
    id: 'M298', name: 'the dashboard cards go back to summing their own day, with no ledger call in the surface at all - the matrix check in CI is what has to catch a surface that stops reading the one ledger',
    target: 'T174', guard: 'every report surface named in the matrix reads the one ledger',
    transform: replaceOnce(
      "  const _dashL=sumLedger(ti,tr,[]);",
      "  const _dashL={sales:n2(ti.reduce((s,i)=>s+n2(i.net),0)),paid:n2(ti.reduce((s,i)=>s+n2(i.paid),0)),returns:n2(tr.reduce((s,r)=>s+n2(r.total),0))}; void 0;"),
  },
  {
    id: 'M299', name: 'the returns report totals itself again with no ledger call, so a new surface can print a period total without ever being declared',
    target: 'T174', guard: 'every report surface named in the matrix reads the one ledger',
    transform: replaceOnce(
      "  const total=n2(sumLedger([],filt,[]).returns);   // S-02: the ledger owns the returns total",
      "  const total=n2(filt.reduce((s,r)=>s+n2(r.total),0));   // S-02 removed: the ledger owns the returns total"),
  },

  {
    id: 'M300', name: 'best sellers goes quiet about the frozen client again - his 800 sits inside the product totals and nothing on the page says whose it is',
    target: 'T175', guard: 'best sellers marks the frozen client by name and his 700 net (800 sold less 100 returned)',
    transform: replaceOnce(
      "  const _blMarks=blFrozenMarks([...invs.map(i=>({clientId:i.clientId,amt:i.net})),...rets.map(r=>({clientId:r.clientId,amt:-n2(r.total)}))],'مبيعاته','أصنافه محسوبة في أرقام هذا التقرير');",
      "  const _blMarks='';"),
  },
  {
    id: 'M301', name: 'the daily report drops the frozen client again and says so only in the title - the day reads 200 while the documents for that day add to 1,000',
    target: 'T175', guard: 'daily report sales include his 800 (1,000.00 on 5 Nov)',
    transform: replaceOnce(
      "  const invs=invsAll.filter(i=>!did||i.delegateId===did);\n  const rets=retsAll.filter(r=>!did||r.delegateId===did);\n  const adjsAll=adjsAllRaw.filter(a=>!did||a.delegateId===did);\n  const adjs=adjsAll.filter(a=>a.date===date);",
      "  const invs=invsAll.filter(i=>!C.clients.find(c=>c.id===i.clientId)?.blacklisted&&(!did||i.delegateId===did));\n  const rets=retsAll.filter(r=>!C.clients.find(c=>c.id===r.clientId)?.blacklisted&&(!did||r.delegateId===did));\n  const adjsAll=adjsAllRaw.filter(a=>!C.clients.find(c=>c.id===a.clientId)?.blacklisted&&(!did||a.delegateId===did));\n  const adjs=adjsAll.filter(a=>a.date===date);"),
  },
  {
    id: 'M302', name: 'the monthly report drops the frozen client again, so November reads 200 on the report and 1,000 in the invoices',
    target: 'T175', guard: 'monthly report sales include his 800 (1,000.00 for November)',
    transform: replaceOnce(
      "  const invs=invsAll.filter(i=>!did||i.delegateId===did);\n  const rets=retsAll.filter(r=>!did||r.delegateId===did);\n  const adjsAll=adjsAllRaw.filter(a=>!did||a.delegateId===did);\n  const adjs=adjsAll.filter(a=>a.date>=from&&a.date<=to);",
      "  const invs=invsAll.filter(i=>!C.clients.find(c=>c.id===i.clientId)?.blacklisted&&(!did||i.delegateId===did));\n  const rets=retsAll.filter(r=>!C.clients.find(c=>c.id===r.clientId)?.blacklisted&&(!did||r.delegateId===did));\n  const adjsAll=adjsAllRaw.filter(a=>!C.clients.find(c=>c.id===a.clientId)?.blacklisted&&(!did||a.delegateId===did));\n  const adjs=adjsAll.filter(a=>a.date>=from&&a.date<=to);"),
  },
  {
    id: 'M303', name: 'the items statement prints a frozen client with no word that he is frozen, so the shop reads his figures as live ones',
    target: 'T175', guard: 'items statement prints the frozen client and marks him',
    transform: replaceOnce(
      "      ${_blSplitMark}\n",
      ""),
  },
  {
    id: 'M304', name: 'the delegates report keeps the frozen client out of the commission but prints no line saying so, so the row shows 1,000 of sales and a commission that silently ignores 15.00',
    target: 'T175', guard: 'delegates report prints the commission it did not charge: 15.00 on his 300 collected',
    transform: replaceOnce(
      "      _rows.filter(f=>n2(f.comm)>0).map(f=>`<div class=\"bl-comm-excluded\" style=\"color:var(--org);font-weight:700;margin-bottom:4px\">🚫 عمولات غير محسوبة: ${fmt(f.comm)} جنيه — عميل مجمّد ${esc(f.name)} (العمولة لا تُحسب على دين مجمّد)</div>`).join('')+\n",
      ""),
  },
  {
    id: 'M305', name: 'the delegates report drops the frozen client out of the delegate row again, so it disagrees with every other period report',
    target: 'T175', guard: 'delegates report total includes his 800 (1,000.00 sold by that delegate)',
    transform: replaceOnce(
      "    const dInvs=invs.filter(i=>i.delegateId===dl.id);\n    const dRets=rets.filter(r=>r.delegateId===dl.id);",
      "    const dInvs=invs.filter(i=>i.delegateId===dl.id && !isBlD(i.clientId));\n    const dRets=rets.filter(r=>r.delegateId===dl.id && !isBlD(r.clientId));"),
  },
  {
    id: 'M306', name: 'the freeze panel prints the frozen balance and the balance of today with nothing between them, so a balance that moved after the freeze is invisible',
    target: 'T176', guard: 'and the difference between them: 200.00, printed as «الفرق»',
    transform: replaceOnce(
      "<div class=\"bl-diff\" style=\"font-size:.68rem;color:${_diff>0?'var(--red)':_diff<0?'var(--gb)':'var(--td)'};font-weight:700\">الفرق: ${fmt(_diff)}</div>",
      ""),
  },
  {
    id: 'M307', name: 'owner 2026-12-24 inverted: the complete backup strips the password hashes again, so a restore silently loses the program password',
    target: 'PW3', guard: 'the password hash IS in the file (complete plain export, owner 2026-12-24)',
    transform: replaceOnce(
      "  if(includeSecrets) settingsForBackup.backupKey=C.settings.backupKey;",
      "  if(includeSecrets){ for(const k of B1_SECRET_SETTINGS) delete settingsForBackup[k]; settingsForBackup.backupKey=C.settings.backupKey; } /* mutation: secrets stripped from complete backup */"),
  },
  {
    id: 'M308', name: 'the return form stays bound to the document it just saved, so the next return typed in the same screen is saved as an edit and overwrites it',
    target: 'T177', guard: 'the second return is a second document, not an overwrite of the first',
    transform: replaceOnce(
      "    if(btn){ btn.textContent='💾 حفظ المرتجع'; btn.onclick=saveReturn; }\n    _retEditId=null;",
      "    if(btn){ btn.textContent='💾 حفظ المرتجع'; btn.onclick=saveReturn; }\n    _retEditId=retObj.id;"),
  },
  {
    id: 'M309', name: 'the overdue report drops the frozen client in silence again, while the boot alert names him - two pages, two stories about the same client',
    target: 'T178', guard: 'and it says so in a named line that carries his amount',
    transform: replaceOnce(
      "    if(cl.blacklisted){ if(!did||cl.delegateId===did){ const b=n2(clRemain(cl.id)); if(b>0) _frozenOut.push({cl,bal:b}); } return; }",
      "    if(cl.blacklisted){ return; }"),
  },
  {
    id: 'M310', name: 'the README says the password is stored as it is inside the database again - the lie R-087 is about, in the file a support conversation reads',
    target: 'T179', guard: 'the README no longer says the password is stored as it is',
    rustBreak: ['readme',
      'كلمة السر **مُهشَّرة بملح (PBKDF2-SHA256) ولا تُحفظ كما هي في أي مكان**',
      'كلمة السر محفوظة كما هي داخل قاعدة البيانات'],
  },
  {
    id: 'M311', name: 'the delegate row goes back to counting collections on the commission basis, so the row shows 1,030 of sales and 450 of collections where the book says 500 - the frozen client disclosed on the commission side and silent on the collections side',
    target: 'T175', guard: 'delegates report collections include his 300, so the row adds up against the book',
    transform: replaceOnce(
      "    const _dlAll=sumLedger(dInvs,dRets,[]);\n    const collect=n2(_dlAll.paid), cashBack=n2(_dlAll.cashRefund), netCollect=n2(collect-cashBack);",
      "    const _dlAll=sumLedger(dInvs.filter(i=>!isBlD(i.clientId)),dRets.filter(r=>!isBlD(r.clientId)),[]);\n    const collect=n2(_dlAll.paid), cashBack=n2(_dlAll.cashRefund), netCollect=n2(collect-cashBack);"),
  },
  {
    id: 'M312', name: 'the adjustments export prints the raw pair again, so a record without it writes the word undefined into a support file',
    target: 'T180', guard: 'and no cell says "undefined"',
    transform: replaceOnce(
      "              cell(a.balanceBefore),cell(a.balanceAfter),isoTime(a.createdAt),",
      "              a.balanceBefore,a.balanceAfter,isoTime(a.createdAt),"),
  },
  {
    id: 'M313', name: 'the seventh counter goes back to `||1` while the six keep recomputing, so an imported file whose financier ids are higher than its counter hands out an id that already exists',
    target: 'I1', guard: 'next financier id = highest financier + 1',
    transform: replaceOnce(
      "    newSettings.nextFinId = await counterFor('financiers','id','nextFinId');",
      "    newSettings.nextFinId = newSettings.nextFinId||1;"),
  },
  {
    id: 'M315', name: 'the version gate prints the disagreement but never fails the build (the bad list is emptied), so a release ships an installer whose ProductVersion lags the page',
    target: 'T17', guard: 'the gate exits non-zero when the installer manifest lags the page',
    fileBreak: ['version.mjs',
      "const bad = found.filter(([, v]) => v !== version);",
      "const bad = [];"],
  },
  {
    id: 'M316', name: 'storeAfter honours an extraStores copy of a backup store again, so the financier counter reads rows the import discarded and hands out id 18 while the book stops at 4',
    target: 'I2', guard: 'the financier counter stays on the rows that landed',
    transform: replaceOnce(
      "(!BACKUP_STORES.includes(st)&&data.extraStores&&Array.isArray(data.extraStores[st])",
      "(data.extraStores&&Array.isArray(data.extraStores[st])"),
  },
  {
    id: 'M317', name: 'the refused backup folder is rethrown instead of falling back to the default, so the day\'s backup stops silently after a relaunch - the row R-023 describes',
    target: 'N23', guard: 'after the relaunch the day\'s backup still happens, in the default folder',
    transform: replaceOnce(
      "      if(!/غير مسموح/.test(m)) throw e;",
      "      throw e;"),
  },
  {
    id: 'M318', name: 'the return cap checks each line of one invoice line on its own instead of summing them, so 1 + 1 against a sold 1 is accepted - the S-03 defect',
    target: 'T172', guard: 'two lines of one sale line are checked together',
    // Both aggregates have to go, not one: with the invoice-line sum removed the per-product sum still
    // refuses 1 + 1 against a sold 1, so a single-map mutation passed and proved nothing. The defect S-03
    // names is that the cap is per line and bypassable, which is what removing both maps restores.
    transform: text => replaceOnce(
      "      _docProd.set(Number(it.prodId), n2((_docProd.get(Number(it.prodId))||0)+n2(it.qty)));",
      "      _docProd.set(Number(it.prodId), n2(it.qty));")(
      replaceOnce(
        "      _docLine.set(k, n2((_docLine.get(k)||0)+n2(it.qty)));",
        "      _docLine.set(k, n2(it.qty));")(text)),
  },
  {
    id: 'M319', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T126)",
    target: 'T126', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M320', name: "printed dates stay day-first, so the sheet reads 05-12-2026 where the record reads 2026-12-05 (print block, T127)",
    target: 'T127', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M321', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T128)",
    target: 'T128', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M322', name: "printed dates stay day-first, so the sheet reads 05-12-2026 where the record reads 2026-12-05 (print block, T129)",
    target: 'T129', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M323', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T130)",
    target: 'T130', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M324', name: "printed dates stay day-first, so the sheet reads 05-12-2026 where the record reads 2026-12-05 (print block, T131)",
    target: 'T131', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M325', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T132)",
    target: 'T132', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M326', name: "printed dates stay day-first, so the sheet reads 05-12-2026 where the record reads 2026-12-05 (print block, T133)",
    target: 'T133', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M327', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T134)",
    target: 'T134', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M328', name: "printed dates stay day-first, so the sheet reads 05-12-2026 where the record reads 2026-12-05 (print block, T135)",
    target: 'T135', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M329', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T136)",
    target: 'T136', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },
  {
    id: 'M331', name: "the printed period names only its start, so the sheet covers a range it never states (print block, T138)",
    target: 'T138', guard: 'the printed period names both selected endpoints, start on the right',
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)} \u0625\u0644\u0649 ${dTxt(to)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';",
      "const periodTxt=(from,to)=>from&&to?`\u0645\u0646 ${dTxt(from)}`:'\u0643\u0644 \u0627\u0644\u0641\u062a\u0631\u0627\u062a';"),
  },


  {
    id: 'M334', name: "the daily report header drops the date it covers, so the printed sheet names a day it never states",
    target: 'T139', guard: 'the printed date is in year-first order',
    transform: replaceOnce(
      "\ud83d\udcc5 \u062a\u0642\u0631\u064a\u0631 \u064a\u0648\u0645 ${dTxt(date)}",
      "\ud83d\udcc5 \u062a\u0642\u0631\u064a\u0631 \u064a\u0648\u0645"),
  },
  {
    id: 'M335', name: "the overdue report prints a dash where the last invoice date belongs, so no date reaches the paper",
    target: 'T140', guard: 'the printed date is in year-first order',
    transform: replaceOnce(
      "${oldest?dTxt(oldest):'\u2014'}",
      "${'\u2014'}"),
  },
  {
    id: 'M336', name: "printed dates come out day-first for every date the app holds, so the sheet reads 12-11-2026 where the record reads 2026-11-12",
    target: 'T126', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "  const iso=date.replace(/^(\\d{2})-(\\d{2})-(\\d{4})$/, '$3-$2-$1');",
      "  const iso=/^(\\d{4})-(\\d{2})-(\\d{2})$/.test(date)?date.replace(/^(\\d{4})-(\\d{2})-(\\d{2})$/, '$3-$2-$1'):date;"),
  },
  {
    id: 'M337', name: "the returns report prints each return date day-first in the body while the period header stays correct, so only the sheet-wide date check can see it",
    target: 'T135', guard: 'no day-first date anywhere on the printed sheet',
    transform: replaceOnce(
      "<td style=\"color:var(--org);font-weight:700\">RET-${r.num}</td><td>${dTxt(r.date)}</td>",
      "<td style=\"color:var(--org);font-weight:700\">RET-${r.num}</td><td>${String(r.date).replace(/^(\\d{4})-(\\d{2})-(\\d{2})$/,'$3-$2-$1')}</td>"),
  },




  {
    id: 'M342', name: "pre-import validation removed, so the malformed file is trusted as-is (R-027, C5)",
    target: 'C5', guard: 'a malformed file is refused before anything is written',
    transform: replaceOnce(
      "for(const st of BACKUP_STORES){ if(data[st]!==undefined) check(st,data[st]); }",
      "/* mutation: pre-validation removed */"),
  },
  {
    id: 'M343', name: "pre-import validation removed, so the malformed file is trusted as-is (R-027, C7)",
    target: 'C7', guard: 'a malformed file is refused before anything is written',
    transform: replaceOnce(
      "for(const st of BACKUP_STORES){ if(data[st]!==undefined) check(st,data[st]); }",
      "/* mutation: pre-validation removed */"),
  },








  {
    id: 'M352', name: "the file-shape check is gone, so a JSON array is treated as a backup and refused for the wrong reason (R-027, C4)",
    target: 'C4', guard: 'error names the actual problem',
    transform: replaceOnce(
      "    if(!data || typeof data!=='object' || Array.isArray(data)) throw new Error('\u0645\u0644\u0641 \u063a\u064a\u0631 \u0635\u0627\u0644\u062d');",
      "    /* mutation: the file-shape check is gone */"),
  },
  {
    id: 'M353', name: "the picker path adopts a file input even when nothing was chosen, so an import starts with no file (R-027, C1)",
    target: 'C1', guard: "the app does not adopt a file input when nothing was chosen, so no import starts",
    transform: replaceOnce(
      "  const file=event.target.files[0]; if(!file)return;",
      "  const file=event.target.files[0]; if(!file){ _importInput=event.target; return; }"),
  },
  {
    id: 'M354', name: "an unreadable file falls back to the current data and is imported as if it were a backup (R-027, C2)",
    target: 'C2', guard: "error names the actual problem",
    transform: replaceOnce(
      "    const data=JSON.parse(fileText);",
      "    let data; try{ data=JSON.parse(fileText); }catch(_e){ data={app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; }"),
  },
  {
    id: 'M355', name: "a truncated file falls back to the current data and is imported as if it were a backup (R-027, C3)",
    target: 'C3', guard: "error names the actual problem",
    transform: replaceOnce(
      "    const data=JSON.parse(fileText);",
      "    let data; try{ data=JSON.parse(fileText); }catch(_e){ data={app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; }"),
  },
  {
    id: 'M356', name: "binary garbage falls back to an empty valid backup and is refused for the wrong reason (R-027, C9)",
    target: 'C9', guard: "error names the actual problem",
    transform: replaceOnce(
      "    const data=JSON.parse(fileText);",
      "    let data; try{ data=JSON.parse(fileText); }catch(_e){ data={app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; }"),
  },
  {
    id: 'M357', name: "the newer-version check is gone, so a file from a newer program is not told to update (R-027, C11)",
    target: 'C11', guard: "the message tells the user to update",
    transform: replaceOnce(
      "    if(fileVer>BACKUP_FORMAT_VERSION) throw new Error('\u0627\u0644\u0645\u0644\u0641 \u0645\u0646 \u0625\u0635\u062f\u0627\u0631 \u0623\u062d\u062f\u062b \u0645\u0646 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062c (version: '+fileVer+') \u2014 \u062d\u062f\u0651\u062b \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062c \u062b\u0645 \u0623\u0639\u062f \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629');",
      "    if(false&&fileVer>BACKUP_FORMAT_VERSION) throw new Error('\u0627\u0644\u0645\u0644\u0641 \u0645\u0646 \u0625\u0635\u062f\u0627\u0631 \u0623\u062d\u062f\u062b \u0645\u0646 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062c (version: '+fileVer+') \u2014 \u062d\u062f\u0651\u062b \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062c \u062b\u0645 \u0623\u0639\u062f \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629');"),
  },
  {
    id: 'M358', name: "the import ignores the shopkeeper cancelling the replace confirmation and replaces the data anyway (R-027, D1)",
    target: 'D1', guard: 'existing data is untouched',
    transform: replaceOnce(
      "\u0647\u0644 \u062a\u0631\u064a\u062f \u0627\u0644\u0645\u062a\u0627\u0628\u0639\u0629\u061f')){ return; }",
      "\u0647\u0644 \u062a\u0631\u064a\u062f \u0627\u0644\u0645\u062a\u0627\u0628\u0639\u0629\u061f')){ }"),
  },
  {
    id: 'M359', name: "the import plan drops the extra-store half, so every store that travels in extraStores is silently lost (R-027, A1)",
    target: 'A1', guard: "extra store priceHistory imported",
    transform: replaceOnce(
      "const plan=[...BACKUP_STORES.filter(st=>Array.isArray(data[st])).map(st=>[st,data[st]]), ...Object.entries(extra)];",
      "const plan=[...BACKUP_STORES.filter(st=>Array.isArray(data[st])).map(st=>[st,data[st]])];"),
  },
  {
    id: 'M360', name: "the today-sales tile shows what was collected instead of what was sold (R-027, A3)",
    target: 'A3', guard: "tile s1 today sales",
    transform: replaceOnce(
      "  const todaySales  = n2(_dashL.sales);",
      "  const todaySales  = n2(_dashL.paid);"),
  },
  {
    id: 'M361', name: "a NEW client with a similar name is allowed again (owner note 22, X3)",
    target: 'X3', guard: "the new client is NOT created (similar name rejected, any delegate)",
    transform: replaceOnce(
      "function clientSimilarName(list,name,isNew){\n  if(!isNew) return null;",
      "function clientSimilarName(list,name,isNew){\n  return null; /* mutation: similar new client allowed */"),
  },
  {
    id: 'M362', name: "the db info line keeps showing the counts the device had before the import instead of what landed",
    target: 'A1', guard: "db info line shows the imported invoice count",
    transform: replaceOnce(
      "  if(el) el.textContent=`SQLite | \u0641\u0648\u0627\u062a\u064a\u0631: ${ic.toLocaleString('ar-EG')} | \u0645\u0631\u062a\u062c\u0639\u0627\u062a: ${rc.toLocaleString('ar-EG')} | \u0639\u0645\u0644\u0627\u0621: ${C.clients.length} | \u0623\u0635\u0646\u0627\u0641: ${C.products.length}`;",
      "  if(el) el.textContent=`SQLite | \u0641\u0648\u0627\u062a\u064a\u0631: ${(ic-1).toLocaleString('ar-EG')} | \u0645\u0631\u062a\u062c\u0639\u0627\u062a: ${(rc-1).toLocaleString('ar-EG')} | \u0639\u0645\u0644\u0627\u0621: ${C.clients.length} | \u0623\u0635\u0646\u0627\u0641: ${C.products.length}`;"),
  },
  {
    id: 'M363', name: "the similar-name message no longer opens the other client (owner note 22, X3)",
    target: 'X3', guard: "the message is clickable and opens the other client",
    transform: replaceOnce(
      "data-fn-click=\"editClient\" data-args-click=\\'['+jsStr(_sim22.id)+']\\'",
      "data-fn-click=\"editClient\" data-args-click=\\'['+jsStr(0)+']\\'"),
  },
  {
    id: 'M364', name: "the boot alert counts the frozen clients it says it left out, so the alert and the report it is drawn from disagree (R-083)",
    target: 'R83', guard: "the alert counts the overdue clients",
    transform: replaceOnce(
      "      if(n2(clRemain(cl.id))>0){ frozenN++; frozenAmt=n2(frozenAmt+n2(clRemain(cl.id))); }\n      return;",
      "      if(n2(clRemain(cl.id))>0){ frozenN++; frozenAmt=n2(frozenAmt+n2(clRemain(cl.id))); count++; }\n      return;"),
  },  {
    id: 'M365', name: 'the statement period prints only its start date, so a settlement reads as a one-sided range',
    target: 'T71B', guard: 'the statement period prints both ends of the period, normalised to yyyy-mm-dd',
    // written 17 Dec with T71B: this is the transform the old M192 carried while it was pointed at T71,
    // where it killed nothing because T71 never asserted the period header.
    transform: replaceOnce(
      "const periodTxt=(from,to)=>from&&to?`من ${dTxt(from)} إلى ${dTxt(to)}`:'كل الفترات';",
      "const periodTxt=(from,to)=>from&&to?`من ${dTxt(from)}`:'كل الفترات';"),
  },
  {
    id: 'M366', name: 'the debounced scheduler forces a copy with auto-backup switched off',
    target: 'R058', guard: 'no copy is written while it is off',
    // written 17 Dec with the R-058 re-proof: the pre-fix guard ignored fromScheduler, so the scheduler's
    // force=true wrote a copy the shop had switched off.
    transform: replaceOnce(
      "    if(!ab.enabled && (fromScheduler || !force)) return {status:'disabled'};",
      "    if(!ab.enabled && !force) return {status:'disabled'};"),
  },
  {
    id: 'M367', name: 'failed attempts are counted in memory, so nothing is stored and the lock does not survive a restart',
    target: 'R031', guard: 'the profit password counts wrong attempts in settings, locks after ten, and the lock survives a restart',
    // written 17 Dec for the R-031 re-proof. This reintroduces the defect the row names - the count living in
    // memory instead of settings - rather than breaking the function: pwNoteFail still returns a count and the
    // submit path still runs, so a red here is the lock and its persistence, not an undefined reference.
    transform: replaceOnce(
      "async function pwNoteFail(){\n  const fails=Math.max(0,Number(C.settings.pwFails)||0)+1;\n  C.settings.pwFails=fails;\n  if(fails>=PW_LOCK_FROM) C.settings.pwLockUntil=Date.now()+PW_LOCK_MS;\n  try{ await idbPutSettings(C.settings); }catch(e){}\n  return fails;\n}",
      "async function pwNoteFail(){\n  window.__pwFails=(window.__pwFails||0)+1;\n  return window.__pwFails;\n}"),
  },
  {
    id: 'M368', name: 'the restore treats every file as written by this device, so an unsigned or foreign file reads as genuine',
    target: 'R064', guard: 'an edited backup cannot be shown as genuine, and the confirmation says which kind of unverifiable it is',
    // rewritten 17 Dec: the first attempt removed the writer's signature, which the case cannot see because it
    // deletes the signature itself before restoring. This one is the pre-fix reader - no signature check - and it
    // is the defect the row names.
    transform: replaceOnce(
      "      const _sig=String(data.integritySig||'');\n      _stampState = !_sig ? 'unsigned'\n        : (_sig===backupSignStamp(data.integrity) ? 'own' : 'foreign');",
      "      const _sig=String(data.integritySig||'');\n      _stampState = 'own';   /* mutation: every file is treated as written by this device */"),
  },
  {
    id: 'M369', name: 'a current-format file that omits a store keeps the device rows, so a restore leaves a mix',
    target: 'R062', guard: 'a current-version file that omits a store restores a point in time, not a mix',
    // written 17 Dec for the R-062 re-proof: the pre-fix branch, where the version never made a store empty.
    transform: replaceOnce(
      "    if(fileVer===BACKUP_FORMAT_VERSION){\n      const inPlan=new Set(plan.map(([st])=>st));",
      "    if(false){   /* mutation: a store the file omits keeps the device's rows */\n      const inPlan=new Set(plan.map(([st])=>st));"),
  },
  {
    id: 'M370', name: 'the empty test ignores the extra stores, so a draft-only book is called no data',
    target: 'R067D', guard: 'a book whose only unsaved work is a running draft is not called "no data" before a clear',
    // written 17 Dec for the R-067D re-proof: the pre-fix question, asked of the business stores only.
    transform: replaceOnce(
      "      let extra=0;\n      for(const k of Object.keys(counts)) if(k.indexOf('extra:')===0) extra+=Number(counts[k])||0;\n      return extra;",
      "      /* mutation: the extra stores do not count, so a draft-only book reads as empty */\n      return 0;"),
  },
  {
    id: 'M371', name: 'an empty licence or draft array in the file is written over the device, wiping both',
    target: 'R026', guard: 'an empty licence or draft array in the import file does not wipe the device licence or its running draft',
    // written 17 Dec for the R-026 re-proof: the pre-fix write plan, where an empty array in the file counted as
    // data. Two edits, because the licence and the draft are two separate guards.
    transform: compose(
      replaceOnce(
        "    if(!_fileLic.length) delete extra.license;\n",
        "    /* mutation: an empty licence array in the file is written over the device row */\n"),
      replaceOnce(
        "    if(_draftPlan==='kept' || !_fileDrafts.length) delete extra.drafts;   // المخزن لا يُلمس: لا حذف ولا كتابة فوق مسودة الجهاز",
        "    if(_draftPlan==='kept') delete extra.drafts;   /* mutation: an empty draft array overwrites the device draft */")),
  },
  {
    id: 'M372', name: 'the invoice-number repair writes the settings row only, so the next boot puts the counter row back over it',
    target: 'R072', guard: 'the invoice-number repair sticks after a restart',
    // written with R072: the shape this repair had before the counter row existed.
    transform: replaceOnce(
      "      await idbAtomic([{store:'settings',op:'put',key:'main',data:C.settings}, counterOp('nextInvNum',C.settings.nextInvNum)]);\n      fixes.push('✅ تصحيح عداد ترقيم الفواتير');",
      "      await idbPutSettings(C.settings);\n      fixes.push('✅ تصحيح عداد ترقيم الفواتير');"),
  },
  {
    id: 'M373', name: 'the boot load reads the counter row but does not seed it when it is missing',
    target: 'R073', guard: 'after clear-all the numbering starts at 1001 again and the counter row comes back',
    // written with R073: a counter that only lives in the settings cache after a clear-all.
    transform: replaceOnce(
      "    try{ const row=await idbGet('counters',name); if(!row) await idbPut('counters',{id:name,value:v}); }catch(e){}",
      "    /* mutation: the missing row is not seeded */"),
  },
  {
    id: 'M374', name: 'the save path does not ask about the licence, so an expired trial keeps writing invoices',
    target: 'R072L', guard: 'with the licence expired the save is refused rather than written',
    // written with the R-072 fix: the state of the save path before it.
    transform: replaceOnce(
      "  if(licLocked()){\n    showAlert('invAlert','ae','🔒 انتهت الفترة التجريبية — لم تُحفظ الفاتورة. بياناتها كما هي على الشاشة. فعّل البرنامج من صفحة الإعدادات ثم احفظ.');\n    try{ showToast('🔒 لم تُحفظ الفاتورة — انتهت الفترة التجريبية'); }catch(e){}\n    return;\n  }\n",
      "  /* mutation: the save path does not ask about the licence */\n"),
  },
  {
    id: 'M375', name: 'the day key is the UTC day again, so the bars split on the wrong midnight',
    target: 'R082L', guard: 'two sales either side of local midnight land in different local days',
    // written with R082L: the toISOString form the chart used before the local-day change.
    transform: replaceOnce(
      "function localDayStr(d){ const x=d||new Date(); const p=n=>String(n).padStart(2,'0'); return x.getFullYear()+'-'+p(x.getMonth()+1)+'-'+p(x.getDate()); }",
      "function localDayStr(d){ const x=d||new Date(); return x.toISOString().slice(0,10); }   /* mutation: the UTC day */"),
  },
  {
    id: 'M376', name: 'the banner counts reads instead of rows again, so one bad invoice reads as two',
    target: 'R029C',
    transform: replaceOnce(
      "  const byStore={}; const _seenBad=new Set();\n  _badRows.forEach(b=>{ const k=b.store+'|'+b.id; if(_seenBad.has(k)) return; _seenBad.add(k); byStore[b.store]=(byStore[b.store]||0)+1; });",
      "  const byStore={};\n  _badRows.forEach(b=>{ byStore[b.store]=(byStore[b.store]||0)+1; });   /* mutation: one per read */"),
  },
  {
    id: 'M377', name: 'the import accepts two rows with the same document number again',
    target: 'R027D',
    transform: replaceOnce(
      "    for(const st of ['invoices','returns','adjustments']){\n      const arr=Array.isArray(data[st])?data[st]:[];\n      const seenNum=new Set();\n      for(const r of arr){\n        const n=Number(r&&r.num);\n        if(!Number.isFinite(n)) continue;\n        if(seenNum.has(n)) throw new Error('الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');\n        seenNum.add(n);\n      }\n    }",
      "    /* mutation: duplicate document numbers are not checked */"),
  },
  {
    id: 'M430', name: 'the old record is not consulted at all when the hardware read fails, so an update strands a paying shop',
    target: 'R030D', guard: 'the legacy code still verifies and the app is activated, not locked out',
    // the stop pair, old half: a verify path reachable only through the new machinery.
    transform: replaceOnce(
      "  const cands=licCandidates();\n  if(rec.code){",
      "  const cands=licCandidates();\n  if(rec.code && !(LICHW && !LICHW.ok)){   /* mutation: no fallback to the old record */"),
  },
  {
    id: 'M431', name: 'the hardware binding is dropped by the record rebuild, so it exists for one session and is gone at the next start',
    target: 'R030B', guard: 'the binding survives a relaunch in the row itself, not only in memory',
    // the stop pair, new half: the documented F7 defect, repeated on the new field.
    transform: replaceOnce(
      "      hw:(base.hw&&typeof base.hw==='object')?{fingerprint:String(base.hw.fingerprint||''),source:String(base.hw.source||''),\n            sources:(base.hw.sources&&typeof base.hw.sources==='object')?base.hw.sources:{},at:Number(base.hw.at)||0}:null",
      "      hw:null   /* mutation: the new field is dropped by the record rebuild */"),
  },
  {
    id: 'M427', name: 'a lastSeen in the future pins the effective clock again, so a wrong clock locks the shop for years',
    target: 'R089A', guard: 'when the clock returns the check resumes: the trial is live again with its own days, not locked',
    // written with the R-089 fix: the unconditional max the tree carried before it.
    transform: replaceOnce(
      "  const sys=Date.now(), last=Number(rec&&rec.lastSeen)||0;\n  if(last<=sys) return sys;\n  return (last-sys<=LIC_MAX_SKEW) ? last : sys;",
      "  return Math.max(Date.now(), Number(rec&&rec.lastSeen)||0);   /* mutation: a future lastSeen pins the clock */"),
  },
  {
    id: 'M428', name: 'the anti-rollback clamp is removed, so setting the clock back hands out trial days again',
    target: 'R089B', guard: 'rolling the clock back a day does not give the trial that day back',
    // written with the R-089 fix: no clamp at all, which is the other way to get this wrong.
    transform: replaceOnce(
      "  const sys=Date.now(), last=Number(rec&&rec.lastSeen)||0;\n  if(last<=sys) return sys;\n  return (last-sys<=LIC_MAX_SKEW) ? last : sys;",
      "  return Date.now();   /* mutation: no clamp at all */"),
  },
  {
    id: 'M429', name: 'an expiry date that does not exist slides to the next month again',
    target: 'R086A', guard: 'a code whose expiry is 30 February is refused',
    // written with the R-086 fix: the isNaN-only check the tree carried before it.
    licenseBreak: [
      "  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;\n",
      "  /* mutation: an impossible date slides to the next month */\n"],
  },
  {
    id: 'M423', name: 'the panel and the copy button go back to the random install id, so the label claims hardware again',
    target: 'R030A', guard: 'the panel shows the hardware fingerprint the command returned',
    // written with the R-030 fix: the value the panel rendered before it.
    transform: replaceOnce(
      "  if(LICREC && LICREC.hw && /^[0-9A-F]{32}$/.test(String(LICREC.hw.fingerprint||''))) return String(LICREC.hw.fingerprint);\n  return (LICHW && LICHW.ok) ? LICHW.fingerprint : '';",
      "  return LICREC ? String(LICREC.installId||'') : '';   /* mutation: the random install id as the fingerprint */"),
  },
  {
    id: 'M424', name: 'the verify path only ever compares the install id, so a hardware code can never be honoured',
    target: 'R030B', guard: 'the same code the shop already paid for activates again after the wipe',
    // written with the R-030 fix: the single-candidate check the tree carried before it.
    transform: replaceOnce(
      "  if(LICHW && LICHW.ok){ for(const v of [LICHW.fingerprint].concat(LICHW.usable||[])) if(v && out.indexOf(v)<0) out.push(v); }",
      "  /* mutation: only the install id is ever compared */"),
  },
  {
    id: 'M425', name: 'a changed fingerprint is not detected, so a copied record keeps working on another machine',
    target: 'R030C', guard: 'the same record on that machine reads a hardware mismatch, and the app stops',
    // written with the R-030 fix: no mismatch state at all.
    transform: replaceOnce(
      "function licHwMismatch(){                    // العتاد تغيّر عن البصمة التي وُقّع عليها الكود القائم\n  if(!(LICHW && LICHW.ok)) return false;                       // غير مقروء ≠ تغيّر",
      "function licHwMismatch(){                    /* mutation: a changed fingerprint is never a mismatch */\n  return false;\n  if(!(LICHW && LICHW.ok)) return false;"),
  },
  {
    id: 'M426', name: 'the copy button copies the stored install id again instead of what the panel shows',
    target: 'N08', guard: 'with a hardware fingerprint on screen the clipboard holds that value',
    // written with the N-08 fix: the line the tree carried before it.
    transform: replaceOnce(
      "  const _el=document.getElementById(cid+'_fp');\n  const v=(_el&&_el.value)||licHwValue()||(LICREC?LICREC.installId:''); let ok=false;",
      "  const v=LICREC?LICREC.installId:''; let ok=false;   /* mutation: copies the record, not the panel */"),
  },
  {
    id: 'M432', name: 'licEvaluate falls back to the install id as the fingerprint again when hardware is pending/failed (1.3.48 root)',
    target: 'R030E', guard: 'legacy code with hardware unreadable shows no fingerprint, never the install id',
    transform: replaceOnce(
      "  const s={ fingerprint:licHwValue(), hwState:licHwState(), trialEnd,",
      "  const s={ fingerprint:(licHwValue()||rec.installId), hwState:licHwState(), trialEnd,   /* mutation: install id displayed as fingerprint */"),
  },
  {
    id: 'M420', name: 'a new password hash is written at the old 120,000 iterations again',
    target: 'R073A', guard: 'the iteration count written is the shipped 600000',
    // written with the R-073 fix: the count the tree carried before it.
    transform: replaceOnce(
      "const PW_ITER=600000;",
      "const PW_ITER=120000;   /* mutation: the count the tree shipped before Band E RK21 */"),
  },
  {
    id: 'M421', name: 'a three-character password is accepted again at both places one is set',
    target: 'R073B', guard: 'a three-character password is refused at both places one is set',
    // owner note 9 set the minimum to 4; the mutation drops it below that.
    transform: replaceOnce(
      "const PW_MIN_LEN=4;",
      "const PW_MIN_LEN=3;   /* mutation: the three-character minimum */"),
  },
  {
    id: 'M422', name: 'a password record with 1,000 iterations is accepted again',
    target: 'R073C', guard: 'a 1,000-iteration record is not a password record',
    // written with the R-073 fix: the parser floor the tree carried before it.
    transform: replaceOnce(
      "if(!(it>=PW_ITER_FLOOR&&it<=1000000)) return null;",
      "if(!(it>=1000&&it<=1000000)) return null;   /* mutation: 1000 iterations accepted */"),
  },
  {
    id: 'M378', name: 'a failed balance refresh after the commit leaves the screen stale again',
    target: 'R066L',
    transform: replaceOnce(
      "    try{ updateBAL(clId, 0, 0, 0, signed); }\n    catch(e){ try{ await rebuildClientBAL(clId); showToast('⚠️ حُفظت التسوية، وأُعيد حساب الرصيد من السجلات'); }catch(_){} }",
      "    updateBAL(clId, 0, 0, 0, signed);   /* mutation: no recompute when the refresh throws */"),
  },
  {
    id: 'M393', name: 'a press waiting on the zero-payment modal does not hold the operation, so a second press overwrites it',
    target: 'R024P',
    transform: replaceOnce(
      "  if(_invPress){ showToast('⏳ فاتورة قيد الحفظ — انتظر لحظة، الضغطة دي لم تُحفظ'); return; }\n",
      "  /* mutation: the press holds nothing while the modal is open */\n"),
  },
  {
    id: 'M394', name: 'the import does not ask whether another operation is running, so it writes over a save in flight',
    target: 'R024L',
    transform: replaceOnce(
      "  const _impOp=opBegin('import'); if(_impOp===null) return;",
      "  const _impOp=opBegin('import'); /* mutation: the import never checks the holder */"),
  },
  {
    id: 'M395', name: 'the backup write is verified by the shape of the hash that comes back, not by hashing what was written',
    target: 'R068V',
    transform: replaceOnce(
      "    if(!res||Number(res.bytes)!==offset||String(res.sha256||'').toLowerCase()!==sha)",
      "    if(!res||Number(res.bytes)!==offset) /* mutation: returned hash shape trusted, content hash not compared */"),
  },
  {
    id: 'M396', name: 'the backup carries the settings on screen instead of the settings that were saved',
    target: 'R063A',
    transform: replaceOnce(
      "  const settingsForBackup=Object.assign({},_savedSettings);",
      "  const settingsForBackup=Object.assign({},C.settings);   /* mutation: the file carries what is on screen */"),
  },
  {
    id: 'M397', name: 'a large local key is dropped from the complete backup in silence again (owner 2026-12-24: every key travels)',
    target: 'R063B',
    transform: replaceOnce(
      "      data.localState[k]=v; }",
      "      if(v.length<=200000) data.localState[k]=v; }   /* mutation: large key dropped, not named */"),
  },
  {
    id: 'M398', name: 'a failure after the import committed is reported as "nothing changed" again',
    target: 'R061I',
    transform: replaceOnce(
      "    if(_importCommitted){",
      "    if(false){   /* mutation: the message ignores whether the rows landed */"),
  },
  {
    id: 'M387', name: 'a failed update check returns its value and pushes no notice, so the settings screen says nothing',
    target: 'R088C',
    transform: replaceOnce(
      "      notifyPush({key:'update-channel',kind:'update',sev:'warn',title:'تعذّر فحص التحديثات — '+String(msg),\n        detail:(detail?String(detail)+'. ':'')+'النسخة الحالية تعمل كما هي، وستُعاد المحاولة تلقائيًا.',\n        target:{type:'settings',label:'فتح الإعدادات'}});",
      "      /* mutation: the failure path pushes nothing */"),
  },
  {
    id: 'M384', name: 'the package request carries no abort signal again, so a hung download cannot be released',
    target: 'R078S',
    transform: replaceOnce(
      "    const res=await fetch(m.url,{cache:'no-store',signal:_ctl?_ctl.signal:undefined});",
      "    const res=await fetch(m.url,{cache:'no-store'});   /* mutation: no signal on the request */"),
  },
  {
    id: 'M385', name: 'the stream is read to the end however far past the declared size it goes, so the oversize chunk reaches the writer',
    target: 'R078W',
    transform: replaceOnce(
      "      if(total && (UPD.bytes+chunk.length)>total){\n        return await fail('الملف المنزَّل أكبر من الحجم المعلن — أُوقف التنزيل','تجاوز الحجم المعلن '+total);\n      }",
      "      /* mutation: no cap while streaming */"),
  },
  {
    id: 'M386', name: 'the progress item carries no action, so a download in flight cannot be stopped from it',
    target: 'R078C',
    transform: replaceOnce(
      "    target:{type:'update-cancel',label:'إلغاء التنزيل'}});   // R-078: a download the shop can stop from its own item",
      "    });   /* mutation: nothing to press */"),
  },
  {
    id: 'M388', name: 'any positive number is accepted as the size again, fractions included',
    target: 'R090C',
    transform: replaceOnce("  if(!Number.isInteger(m.size)||m.size<=0) return false;",
      "  if(!(Number(m.size)>0)) return false;   /* mutation: a fraction is a size */"),
  },
  {
    id: 'M389', name: 'http is accepted for the package url again',
    target: 'R090C',
    transform: replaceOnce("  if(!_u||_u.protocol!=='https:') return false;",
      "  if(!_u||!(_u.protocol==='https:'||_u.protocol==='http:')) return false;   /* mutation: http allowed */"),
  },
  {
    id: 'M390', name: 'any extension is accepted for the package url again',
    target: 'R090C',
    transform: replaceOnce("  if(!_p.endsWith('.msi')&&!_p.endsWith('.exe')) return false;",
      "  /* mutation: the extension is not checked */"),
  },
  {
    id: 'M391', name: 'a signature that does not decode to 64 bytes is accepted again',
    target: 'R090C',
    transform: replaceOnce("  if(_sigLen!==64) return false;",
      "  /* mutation: no 64-byte check on the signature */"),
  },
  {
    id: 'M392', name: 'upper-case sha256 is accepted again',
    target: 'R090C',
    transform: replaceOnce("  if(!/^[0-9a-f]{64}$/.test(String(m.sha256||''))) return false;",
      "  if(!/^[0-9a-fA-F]{64}$/.test(String(m.sha256||''))) return false;   /* mutation: any case */"),
  },
  {
    id: 'M399', name: 'the rebuilt notice answers «no update ready» while the notice still says an update is available',
    target: 'R037N',
    transform: replaceOnce(
      "    if(!UPD.manifest){ if(typeof updateCheckNow==='function') updateCheckNow(); return; }",
      "    /* mutation: no re-check when the manifest is gone */"),
  },
  {
    id: 'M400', name: 'a skipped version is recorded but not suppressed, so it is offered again on the next check',
    target: 'R077K',
    transform: replaceOnce(
      "  return !!skipped && String(version||'')===skipped;",
      "  return false;   /* mutation: the skip is stored and ignored */"),
  },
  {
    id: 'M401', name: 'the lateness boundary moves inside lateOf itself - a client becomes overdue on the day, not after it',
    target: 'R083L',
    transform: replaceOnce(
      "    if(age!==null && age>days) state='overdue';",
      "    if(age!==null && age>=days) state='overdue';   /* mutation: on the boundary counts */"),
  },
  {
    id: 'M402', name: 'the invoice list prints the client cumulative balance under the column headed «المتبقي» again',
    target: 'D1L',
    transform: replaceOnce(
      "<td style=\"color:${remCls(i.remain)}\" title=\"متبقي هذه الفاتورة\">${fmt(i.remain)}</td>",
      "<td style=\"color:${remCls(clRemain(i.clientId))}\" title=\"الرصيد التراكمي\">${fmt(clRemain(i.clientId))}</td>"),
  },
  {
    id: 'M403', name: 'note14 reversed: the performance report asks for the owner password again',
    target: 'D2P',
    transform: replaceOnce(
      "  // note14 (owner 2026-12-24): تقييم الأداء opens with NO password — no pwGuard here.",
      "  if(!pwGuard(genPerfRep)) return;   /* mutation: password gate returns */"),
  },
  {
    id: 'M404', name: 'note14 reversed: the settlement report asks for the owner password again',
    target: 'D2S',
    transform: replaceOnce(
      "  // note14 (owner 2026-12-24): تصفية العملاء opens with NO password — no pwGuard here.",
      "  if(!pwGuard(genClientSettleRep)) return;   /* mutation: password gate returns */"),
  },
  {
    id: 'M405', name: 'the invoice list formats each row with the current prefix setting again, re-labelling issued documents',
    target: 'D1P',
    transform: replaceOnce(
      "const pfx=i.prefix||prefix;",
      "const pfx=prefix; /* mutation: current setting */"),
  },
  {
    id: 'M406', name: 'the unit is not frozen on the invoice line, so a reprint loses it once the product is deleted',
    target: 'D2U',
    transform: replaceOnce(
      "unit:prod?prod.unit||'':'',",
      "unit:'', /* mutation: unit not frozen */"),
  },
  {
    id: 'M408', name: 'the first-run unit backfill does nothing, so invoices issued before the fix still print a dash',
    target: 'D2B',
    transform: replaceOnce(
      "  const invs=await idbAll('invoices');\n  const ops=[]; let filled=0, kept=0;",
      "  const invs=[]; /* mutation: nothing is backfilled */\n  const ops=[]; let filled=0, kept=0;"),
  },
  {
    id: 'M407', name: 'the form stays attached to the edited invoice until the 1500 ms timer, so a save inside the window overwrites it',
    target: 'D1E',
    transform: replaceOnce(
      "    _editInvId=null; _invEditBase=null;\n    showAlert('invOk','as','✅ تم تحديث الفاتورة بنجاح');",
      "    /* mutation: the form keeps holding the edited invoice until the timer */\n    showAlert('invOk','as','✅ تم تحديث الفاتورة بنجاح');"),
  },

];

// ── 1.2.3 mutation-anchor audit ─────────────────────────────────────────────
// Every stale anchor was repointed to the current equivalent guard (exactly
// one occurrence) or retired below with a written reason. Survivor mutations
// were strengthened by composing removal of the second validation layer.
const REPOINTED_123 = {
  "MR93": { transform: replaceOnce("function printDailyRep(){ if(!_printGuard('rDailyOut')) return; openPrintWin(document.getElementById('rDailyOut').innerHTML,'report','التقرير اليومي'); }", "function printDailyRep(){ openPrintWin(document.getElementById('rDailyOut').innerHTML,'report','التقرير اليومي'); }") },
  "M260": { transform: replaceOnce("function printExpensesRep(){ if(!_printGuard('rExpOut')) return; openPrintWin(document.getElementById('rExpOut').innerHTML,'report','تقرير المصروفات'); }", "function printExpensesRep(){ openPrintWin(document.getElementById('rExpOut').innerHTML,'report','تقرير المصروفات'); }") },
  "M3": { transform: replaceOnce("(curRaw[st]||[]).forEach(r=>{ if(!keep.has(String(r.id))) ops.push({op:'delete',store:st,key:r.id}); });", "/* mutation: deletes dropped */") },
  "M7": { transform: replaceOnce("      return;\n    }\n    if (settings && settings.__corrupt)", "    }\n    if (settings && settings.__corrupt)") },
  "M11": { transform: replaceOnce("  const bk=await autoBackupRun(true,false,'clear');\n  if((bk.status!=='ok' && bk.status!=='empty') || bk.unverified){", "  const bk={status:'ok'};\n  if(false){") },
  "M16": { transform: replaceOnce("      Object.assign(newSettings,b1Counters(_eff)); }", "      /* mutation: counters taken from the file settings */ }") },
  "M17": { transform: replaceOnce("  try { const v=JSON.parse(raw);\n    if(!v||typeof v!=='object'||Array.isArray(v)){ _badRows.push({store:String(store),id:String(id),error:'سجل ليس كائنًا'}); return null; }\n    return v; }\n  catch(e){ _badRows.push({ store:String(store), id:String(id), error:String(e&&e.message||e) }); return null; }", "  return JSON.parse(raw);") },
  "M18": { transform: replaceOnce("    _localPlan.apply.forEach(([k,v])=>{ try{ localStorage.setItem(k,v);", "    Object.keys(data.localState||{}).forEach(k=>{ try{ localStorage.setItem(k,String(data.localState[k]));") },
  "M21": { transform: compose(
      replaceOnce("      if(typeof n==='number'&&n!==raw.length)\n        throw new Error('مخزن «'+st+'» فيه '+n+' صف لكن القراءة رجّعت '+raw.length+' — أُوقف بناء النسخة بدل نسخة ناقصة');", "      if(false) throw new Error('mutation: store count cross-check removed');"),
      replaceOnce("      if(raw>0 && counts[st]===0) badCounts.push(st+' (قراءة فاضية — '+raw+' صف في القاعدة)');", "      if(false) badCounts.push(st+' (mutation: empty-read check removed)');"),
      replaceOnce("    if(badCounts.length) throw new Error('لم تُكتب النسخة: قراءة المخازن غير متطابقة — '+badCounts.join('، ')", "    if(false) throw new Error('mutation: count check removed — '+badCounts.join('، ')")) },
  "M25": { transform: replaceOnce("    settings:settingsForBackup, extraStores:{}, localState:{}, localStateSkipped:[],", "    settings:Object.assign({},settingsForBackup,{logo:''}), extraStores:{}, localState:{}, localStateSkipped:[],") },
  "M48": { transform: replaceOnce("const WIPE_KEEP_STORES=['license','revocations'];", "const WIPE_KEEP_STORES=['revocations']; /* mutation: clear-all also wipes the license store */") },
  "M26": { transform: replaceOnce("    _abTimer=setInterval(()=>_externalEntry(()=>autoBackupKickoff()), 60*60*1000);", "    /* mutation: hourly tick removed */") },
  "M68": { transform: replaceOnce("    r.comm=n2(comm.comm-fComm.comm); r.commPeriod=r.comm;", "    r.comm=comm.comm; r.commPeriod=r.comm; /* mutation: commission paid on frozen debts */") },
  "M69": { transform: replaceOnce("  const list=[...rows.values()].map(r=>{\n    _acctFinishLedger(r); r.routes=[...r.routes.values()];", "  const list=[...rows.values()].filter(r=>r.key).map(r=>{\n    _acctFinishLedger(r); r.routes=[...r.routes.values()]; /* mutation: no-delegate row dropped */") },
  "M71": { transform: replaceOnce("    company: document.getElementById('setCompany').value.trim(),", "    company: document.getElementById('setCompany').value.trim() || C.settings.company,") },
  "M64": { transform: replaceOnce("  for(const st of storesToClear) rowsByStore[st]=await _rawRows(st);   // A5.2: بالمعرّف الخام، التالف يُحذف كذلك", "  for(const st of storesToClear) rowsByStore[st]=(await idbAll(st)).map(r=>({id:r.id})); /* mutation: parsed rows only, unreadable survive */") },
  "M65": { transform: replaceOnce("  const _unknownTxt=_unknown.length?('\\n\\nسيُمسح كذلك (مخازن إضافية في القاعدة): '+_unknown.join('، ')):'';", "  const _unknownTxt='';") },
  "M60": { transform: replaceOnce("return showToast('❌ '+clientSimilarError(_sim22)+' — اضغط «فتح العميل الآخر»');", "return;") },
  "M56": { transform: replaceOnce("  try{ _draftToDb(draft); }catch(e){ console.warn('[DRAFT] تعذّر جدولة مسودة القاعدة:',e); }", "  /* mutation: draft kept only in localStorage */") },
  "M57": { transform: replaceOnce("  return [...new Set([...(knownStores||[]),...(allStores||[])].map(String))]", "  return [...new Set([...(knownStores||[]),...(allStores||[])].map(String))].filter(st=>st!==DRAFT_STORE) /* mutation: draft survives clear */") },
  "M47": { transform: replaceOnce("    if(!verifiedNew){ await settingsPatch(latest=>({autoBackup:Object.assign({},latest.autoBackup,ab)})); return {status:'ok',filename,removed:0,dir,unverified:true,error:ab.lastError}; }\n", "") },
  "M43": { rustBreak: ["main", "            handle.manage(BackupDir(Mutex::new(restored_backup_dir)));", "            // mutation: no backup folder state"] },
  "M37": { rustBreak: ["main", "            let app_dir = match handle.path().app_local_data_dir() {", "            let app_dir = match handle.path().app_data_dir() {"] },
  "M5": { transform: replaceOnce("  (await idbAll('adjustments')).forEach(a=>{\n    if(a.clientId===null||a.clientId===undefined||a.clientId==='') return;\n    const b=ensure(a.clientId);\n    b.adjustments=n2(b.adjustments+adjNet(a)); });", "  /* mutation: balance rebuild ignores adjustments */") },
  "M72": { name: "the credit total is invisible again (totalCredit reads zero)", guard: "totalCredit() grows by exactly the credit", transform: replaceOnce("function totalCredit(){ return _balTotals().credit; }", "function totalCredit(){ return 0; } /* mutation: credit total invisible */") },
  "M74": { transform: replaceOnce("<th>المبيعات</th><th>مرتجعات مخصومة من الرصيد</th><th>الرصيد</th></tr></thead><tbody>${rows}</tbody></table>`;", "<th>المبيعات</th><th>مرتجعات مخصومة من الرصيد</th><th>الرصيد</th></tr></thead><tbody>${document.getElementById('clTbody').innerHTML}</tbody></table>`;") },
  "M76": { transform: replaceOnce("  window.__printEsc=ev=>{ if(ev.key==='Escape') closePrint(); };", "  window.__printEsc=null;") },
  "M77": { transform: replaceOnce("  catch(e){ closePrint(); showToast('❌ تعذّر تجهيز نافذة الطباعة: '+(e&&e.message||e)); }", "  catch(e){ showToast('❌ تعذّر تجهيز نافذة الطباعة: '+(e&&e.message||e)); }") },
  "M78": { transform: replaceOnce("_refOf(inv)?esc(_refOf(inv)):'—'", "inv?esc(inv.num):'—'") },
  "M80": { transform: replaceOnce("@font-face{font-family:'Cairo';font-style:normal;font-weight:400 900;font-display:swap;src:url(fonts/cairo-latin.woff2) format('woff2');}", "@font-face{font-family:'Cairo';font-style:normal;font-weight:400 900;font-display:swap;src:url(https://fonts.gstatic.com/s/cairo/v31/x.woff2) format('woff2');}") },
  "M83": { transform: replaceOnce("  if(acctSameId(document.getElementById('clEditId')?.value,id)) clearCl();", "  /* mutation: the form keeps the deleted client */") },
  "M84": { rustBreak: ["main", "fn kv_get(state: State<DbState>, store: String, id: String) -> Result<Option<String>, String> {\n    check_store(&store)?;\n    check_id(&id)?;\n    let conn = state\n        .0\n        .lock()\n        .map_err(|e| format!(\"تعذّر الوصول إلى قاعدة البيانات: {}\", e))?;", "fn kv_get(state: State<DbState>, store: String, id: String) -> Result<Option<String>, String> {\n    check_store(&store)?;\n    check_id(&id)?;\n    let conn = state.0.lock().unwrap();"] },
  "M85": { transform: replaceOnce("<label>اسم الشركة</label>", "<label>اسم الشركة فاضي = بلا اسم في المطبوعات</label>") },
  "M89": { transform: replaceOnce("      items:items.map(({priceRaw,...x})=>Object.assign({lineId:x.lineId||('L'+uid())},x)), total, cashRefunded, reason,", "      items:items.map(({priceRaw,...x})=>Object.assign({lineId:x.lineId||('L'+uid())},x)), total, reason,") },
  "M91": { transform: compose(
      replaceOnce("function adjNet(a){ const v=n2(a.amount); if(a&&a.kind==='reversal') return a.reversalOrigKind==='increase'?n2(-v):v; return a && a.kind==='increase' ? n2(-v) : v; }", "function adjNet(a){ return n2(a.amount); }"),
      replaceOnce("    const delta=n2(-adjNet(a)); // discount -, increase + (reversals signed)", "    const delta=n2(-n2(a.amount));"),
      replaceOnce("  const adjIncrease= n2(adjustments.filter(_adjInc).reduce((s,a)=>s+n2(a.amount),0));", "  const adjIncrease=0;"),
      replaceOnce("    if(a.kind==='increase'||(a.kind==='reversal'&&a.reversalOrigKind==='increase')){ r.adjIncrease=n2(r.adjIncrease+n2(a.amount)); r.adjIncCount++; }\n    else { r.adjDeduct=n2(r.adjDeduct+n2(a.amount)); r.adjDeductCount++; }\n    return 0; }));", "    r.adjDeduct=n2(r.adjDeduct+n2(a.amount)); r.adjDeductCount++;\n    return 0; }));"),
      replaceOnce("    if(a.kind==='increase'||(a.kind==='reversal'&&a.reversalOrigKind==='increase')){ r.adjIncrease=n2(r.adjIncrease+n2(a.amount)); r.adjIncCount++; }\n    else { r.adjDeduct=n2(r.adjDeduct+n2(a.amount)); r.adjDeductCount++; }\n    return n2(-adjNet(a)); }));", "    r.adjDeduct=n2(r.adjDeduct+n2(a.amount)); r.adjDeductCount++;\n    return n2(-adjNet(a)); }));")) },
  "M96": { transform: replaceOnce("          const deducted=n2(n2(it.total)-splits[ix]);", "          const deducted=n2(it.total); /* mutation: cash refund dropped, every line deducts in full */") },
  "M97": { transform: compose(
      replaceOnce("      rows+=sline(dTxt(d.date),_manualNo(d.manualInvoiceRef),label,'—','—','—','—',n2(-adjNet(d)));", "      rows+=sline(dTxt(d.date),_manualNo(d.manualInvoiceRef),label,'—','—','—','—',n2(-n2(d.amount)));"),
      replaceOnce("        +(inc?'زيادة':(d.kind==='discount'?'خصم (قديم)':'خصم'))", "        +('خصم') /* mutation: increase labelled as deduction */")) },
  "M98": { transform: replaceOnce("      }else rows+=saleLine(dTxt(d.date),billNo,_stmDocLabel('invoice',d),'—','—','—','—',n2(d.net),true);", "      }else rows+=saleLine(dTxt(d.date),billNo,_stmDocLabel('invoice',d),'—','—','—','—',0,true);") },
  "M99": { transform: replaceOnce("        const splits=acctSplitExact(cash,items.map(it=>n2(it.total)));", "        const splits=items.map(()=>0); /* mutation: gross in the credit column */") },
  "M100": { transform: replaceOnce("          cash?'مسترد نقدًا '+fmt(cash):'—','—','—','—',n2(-retNet(d)));", "          cash?'مسترد نقدًا '+fmt(cash):'—','—','—','—',0);") },
  "M101": { transform: replaceOnce("          ix===0?_stmDocLabel('invoice',d):'',esc(it.prodName||'—'),fmtQty(it.qty),fmt(it.price),fmt(it.total),\n          n2(it.total),ix===items.length-1); });", "          ix===0?_stmDocLabel('invoice',d):'',esc(it.prodName||'—'),fmtQty(it.qty),fmt(it.price),fmt(it.total),\n          n2(n2(it.total)+1),ix===items.length-1); });") },
  "M102": { transform: replaceOnce("      +'</tbody><tfoot><tr><td>الرصيد الختامي كما في نهاية الفترة</td><td colspan=\"2\"><b>'+fmt(row.closing)+' جنيه</b> ('+remLabel(row.closing)+')</td></tr></tfoot></table>'", "      +'</tbody><tfoot><tr><td>الرصيد الختامي كما في نهاية الفترة</td><td colspan=\"2\"><b>'+fmt(row.netSales)+' جنيه</b> ('+remLabel(row.closing)+')</td></tr></tfoot></table>'") },
  "M103": { transform: replaceOnce("    const rem=clRemain(cl.id), dl=C.delegates.find(d=>acctSameId(d.id,cl.delegateId));", "    const rem=n2(-clRemain(cl.id)), dl=C.delegates.find(d=>acctSameId(d.id,cl.delegateId));") },
  "M104": { transform: replaceOnce("    if(cl&&cl.blacklisted){ if(r>0)frozenDebit=n2(frozenDebit+r); else frozenCredit=n2(frozenCredit-r); }", "    if(cl&&cl.blacklisted){ if(r>0){frozenDebit=n2(frozenDebit+r);debt=n2(debt+r);} else {frozenCredit=n2(frozenCredit-r);credit=n2(credit-r);} }") },
  "M106": { transform: replaceOnce("    +'افتتاحي <b>'+fmt(t.opening)+'</b> + مبيعات <b>'+fmt(t.sales)+'</b>'", "    +'افتتاحي <b>'+fmt(t.opening)+'</b> + مبيعات <b>'+fmt(n2(t.sales+1))+'</b>'") },
  "M107": { transform: replaceOnce("      const _rem=n2(n2(i.net)-n2(i.paid));", "      const _rem=n2(n2(i.net)-n2(i.paid)+9);") },
  "M109": { transform: replaceOnce("    else if(r>0) debt=n2(debt+r); else credit=n2(credit-r);\n  });\n  return {debt,credit,frozenDebit,frozenCredit,orphanDebit,orphanCredit};", "    else if(r>0) debt=n2(debt+r+7); else credit=n2(credit-r);\n  });\n  return {debt,credit,frozenDebit,frozenCredit,orphanDebit,orphanCredit};") },
  "M110": { transform: replaceOnce("function totalCredit(){ return _balTotals().credit; }", "function totalCredit(){ return n2(-_balTotals().credit); }") },
  "M111": { transform: replaceOnce("  const shownDebit=n2(live.reduce((s,r)=>s+r.debit,0)),shownCredit=n2(live.reduce((s,r)=>s+r.credit,0));", "  const shownCredit=n2(live.reduce((s,r)=>s+r.credit,0)),shownDebit=n2(n2(live.reduce((s,r)=>s+r.debit,0))-shownCredit); /* mutation: aging total nets out credits */") },
  "M113": { transform: compose(
      replaceOnce("    const dates=[...invs,...rets,...adjs,...cols,...opens].map(r=>isoDate(r.date)).filter(d=>d&&d<=as).sort();", "    if(fifo.balance<0){ buckets.d0_30=n2(Math.max(0,n2(buckets.d0_30+fifo.balance))); buckets.d31_60=0; buckets.d61_90=0; buckets.d90p=0; }\n    const dates=[...invs,...rets,...adjs,...cols,...opens].map(r=>isoDate(r.date)).filter(d=>d&&d<=as).sort();"),
      replaceOnce("  live.forEach(r=>Object.keys(buckets).forEach(k=>buckets[k]=n2(buckets[k]+r.buckets[k])));", "  live.forEach(r=>Object.keys(buckets).forEach(k=>buckets[k]=n2(buckets[k]+r.buckets[k]))); buckets.d0_30=n2(Math.max(0,n2(buckets.d0_30+live.reduce((s,r)=>s+Math.min(0,r.balance),0))));")) },
  "M114": { name: "the invoice export carries the stored remain instead of recomputing net minus paid", guard: "the CSV remain column carries net minus paid (recomputed in export)", transform: replaceOnce("      const _rem=n2(n2(i.net)-n2(i.paid));", "      const _rem=n2(i.remain);") },
  "M115": { transform: replaceOnce("  document.getElementById('adjAfterBal').value = fmt(clRemain(acctId(document.getElementById('adjClId').value)||0) - ((document.getElementById('adjKind')||{}).value==='increase' ? -n2(parseFloat(document.getElementById('adjAmount').value)||0) : n2(parseFloat(document.getElementById('adjAmount').value)||0)));", "  document.getElementById('adjAfterBal').value = fmt(clRemain(acctId(document.getElementById('adjClId').value)||0) - n2(parseFloat(document.getElementById('adjAmount').value)||0));") },
  "M117": { transform: replaceOnce("return [(r.prefix||'RET')+'-'+r.num,r.manualInvoiceRef||'',r.date,cl?cl.name:('عميل يتيم ('+r.clientId+')'),r.route||'—',acctDelegateLabel(r,cl,C.delegates),r.total,retNet(r),", "return [(r.prefix||'RET')+'-'+r.num,r.manualInvoiceRef||'',r.date,cl?cl.name:('عميل يتيم ('+r.clientId+')'),r.route||'—',acctDelegateLabel(r,cl,C.delegates),n2(r.total+1),retNet(r),") },
  "M118": { transform: replaceOnce("    +'<td>'+fmt(shown.comm)+'</td><td>'+fmt(shown.payable)+'</td></tr></tfoot></table>'\n    +'<div>النسبة بلقطة المستند", "    +'<td>'+fmt(n2(shown.comm+1))+'</td><td>'+fmt(shown.payable)+'</td></tr></tfoot></table>'\n    +'<div>النسبة بلقطة المستند") },
  "M119": { transform: replaceOnce("    +'<div>مرتجعات إجمالية <b>'+fmt(led.total.returnsGross)+'</b> = مرتجعات مخصومة من الرصيد <b>'+fmt(led.total.retDeducted)", "    +'<div>مرتجعات إجمالية <b>'+fmt(n2(led.total.returnsGross+1))+'</b> = مرتجعات مخصومة من الرصيد <b>'+fmt(led.total.retDeducted) /* mutation: report total one pound high */") },
  "M120": { transform: replaceOnce("  await idbAtomicSingle([_trashPutOp('adjustment',rec),\n    {op:'delete',store:'adjustments',key:String(rec.id)}],'حذف تسوية لسلة المحذوفات');\n  await rebuildClientBAL(rec.clientId);", "  await idbAtomicSingle([_trashPutOp('adjustment',rec),\n    {op:'delete',store:'adjustments',key:String(rec.id)}],'حذف تسوية لسلة المحذوفات');\n  /* mutation: balance not rebuilt */") },
  "M121": { transform: replaceOnce("  await rebuildClientBAL(ret.clientId);\n  showToast('✅ تم حذف المرتجع — تم استعادة الرصيد');", "  /* mutation: balance not rebuilt */\n  showToast('✅ تم حذف المرتجع — تم استعادة الرصيد');") },
  "M123": { transform: replaceOnce("  BAL.forEach((b,cid)=>{\n    if(cid===null||cid===undefined||cid==='') return; // ACCT184-1 standalone other income", "  BAL.forEach((b,cid)=>{\n    if(!(n2(b.sales)>0)) return; /* mutation: card walks invoices */\n    if(cid===null||cid===undefined||cid==='') return; // ACCT184-1 standalone other income") },
  "M124": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=29?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';") },
  "M125": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=30?'d0_30':age<=59?'d31_60':age<=90?'d61_90':'d90p';") },
  "M126": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=89?'d61_90':'d90p';") },
  "M127": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=31?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';") },
  "M128": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=30?'d0_30':age<=61?'d31_60':age<=90?'d61_90':'d90p';") },
  "M129": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=91?'d61_90':'d90p';") },
  "M130": { transform: replaceOnce("    const retOps=[{store:'returns',op:'put',data:retObj}];", "    await idbPut('returns',retObj); const retOps=[]; /* mutation: separate writes */") },
  "M132": { transform: replaceOnce("  let balance=row.opening,totalDr=0,totalCr=0;", "  let balance=0,totalDr=0,totalCr=0;") },
  "M133": { transform: replaceOnce("    if(from&&d<from){ r.opening=n2(r.opening+fn(r,true)); }", "    if(from){ r.opening=n2(r.opening+fn(r,true)); }") },
  "M134": { transform: replaceOnce("    +' = ختامي كما في نهاية الفترة: <span id=\"stmClose\">'", "    +' = صافي حركة الفترة: <span id=\"stmClose\">'") },
  "M136": { transform: compose(
    replaceOnce("    if(!(it.qty>0)) return showAlert('invAlert','ae','❌ الكمية يجب أن تكون أكبر من صفر — صحّح السطر: '+(it.prodName||'(بلا اسم)'));", "    if(false) return showAlert('invAlert','ae','❌ الكمية يجب أن تكون أكبر من صفر — صحّح السطر: '+(it.prodName||'(بلا اسم)'));"),
    replaceOnce("    if(q===null||!Number.isFinite(q)||!(q>0)) bad('الكمية','الكمية يجب أن تكون أكبر من صفر (بند '+(ix+1)+')');", "    if(false) bad('الكمية','الكمية يجب أن تكون أكبر من صفر (بند '+(ix+1)+')'); /* mutation: shared validator qty check removed */")) },
  "M137": { transform: replaceOnce("    return acctId(it.prodId)===null || !C.products.some(pr=>acctSameId(pr.id,it.prodId));", "    return false;") },
  "M141": { transform: replaceOnce("function _returnCapProblems(invoices, returns, collections){", "function _returnCapProblems(invoices, returns, collections){ return [];") },
  "M143": { transform: replaceOnce("<div class=\"fg\"><label>كلمة المرور</label><input class=\"fc\" type=\"password\" id=\"pwGate1\"></div>", "<div class=\"fg\"><label>كلمة المرور الافتراضية: 1234</label><input class=\"fc\" type=\"password\" id=\"pwGate1\"></div>") },
  "M145": { transform: replaceOnce("function pwGuard(_after){\n  if(_pwUnlocked) return true;\n  _pwPending=(typeof _after==='function')?_after:null;\n  pwGateOpen(pwProfitIsSet()?'ask':'set');\n  return false;\n}", "function pwGuard(_after){ return true; }") },
  "M151": { transform: replaceOnce("      if(typeof n==='number'&&n!==raw.length)", "      if(false) /* mutation: completeness assertion removed */") },
  "M152": { transform: replaceOnce("      extra.license=[_licRow];", "      extra.license=_fileLic; /* mutation: file licence row applied as-is */") },
  "M153": { transform: replaceOnce("    else if(_fileHash && !pwParse(_fileHash)){ _hashPlan='dropped';", "    else if(false){ _hashPlan='dropped';") },
  "M157": { transform: replaceOnce("    _localPlan.apply.forEach(([k,v])=>{ try{ localStorage.setItem(k,v);", "    _localPlan.apply.filter(([k])=>['rosettaDraft','rikazLic_v1'].includes(k)).forEach(([k,v])=>{ try{ localStorage.setItem(k,v);") },
  "M161": { transform: replaceOnce("    const _san=b1SanitizeSettings(data.settings||{},C.settings,_completeFile,{applySecrets:_applySecrets,applyDeviceSettings:_applySecrets});\n    const newSettings=_san.settings;", "    const _san=b1SanitizeSettings(data.settings||{},C.settings,_completeFile,{applySecrets:_applySecrets,applyDeviceSettings:_applySecrets});\n    const newSettings=_san.settings;\n    if(_fileHash) newSettings.adminPassHash=_fileHash; /* mutation: legacy file hash adopted */") },
  "M162": { transform: replaceOnce("    addRetRow(it.prodId, it.prodName||it.name||'', (left>0?left:0), n2(it.price||0), it.itemType||'', inv.id, ix, '', 'ok', it.lineId||('L'+inv.id+'-'+(ix+1)));", "    addRetRow(it.prodId, it.prodName||it.name||'', (left>0?left:0), n2((C.products.find(p=>acctSameId(p.id,it.prodId))||{}).price||0), it.itemType||'', inv.id, ix, '', 'ok', it.lineId||('L'+inv.id+'-'+(ix+1)));") },
  "M164": { transform: compose(
      replaceOnce("function esc(v){ return String(v==null?'':v).replace(/[\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;'); }", "function esc(v){ return String(v==null?'':v); } /* mutation: escaping removed */"),
      replaceOnce("    return '<tr><td>'+esc(pr.id)+'</td><td><b>'+esc(pr.name)+'</b></td><td>'+esc(pr.itemType||'—')+'</td><td>'+esc(pr.unit||'—')+'</td>'", "    return '<tr><td>'+esc(pr.id)+'</td><td><b>'+pr.name+'</b></td><td>'+esc(pr.itemType||'—')+'</td><td>'+esc(pr.unit||'—')+'</td>'")) },
  "M165": { transform: replaceOnce("    return`<tr><td style=\"color:var(--td);font-size:.78rem\">${esc(dl.id)}</td><td><b>${esc(dl.name)}</b>", "    return`<tr><td style=\"color:var(--td);font-size:.78rem\">${esc(dl.id)}</td><td><b>${dl.name}</b>") },
  "M166": { transform: replaceOnce("<td class=\"pr-hide-narrow\">${esc(it.unit||(C.products.find(p=>acctSameId(p.id,it.prodId))||{}).unit||'—')}</td>", "<td class=\"pr-hide-narrow\">${it.unit||(C.products.find(p=>acctSameId(p.id,it.prodId))||{}).unit||'—'}</td>") },
  "M168": { transform: replaceOnce("      +'<td>'+(r.items||[]).map(it=>esc(it.prodName)+' ×'+fmtQty(it.qty)+' ('+({damaged:'إتلاف',sample:'عينة',ok:'سليم'}[acctCondition(it,r)])+')').join('، ')+'</td>'", "      +'<td>'+(r.items||[]).map(it=>it.prodName+' ×'+fmtQty(it.qty)+' ('+({damaged:'إتلاف',sample:'عينة',ok:'سليم'}[acctCondition(it,r)])+')').join('، ')+'</td>'") },
  "M174": { transform: replaceOnce("  disc=Math.min(100,Math.max(0,disc));", "  /* mutation: discount percentage not clamped */") },
  "M175": { transform: replaceOnce("  const _mgNeg=split.mg.net<0; const effDisc=_mgNeg?0:disc;   // a discount on a negative net would raise the total", "  const _mgNeg=split.mg.net<0; const effDisc=disc; /* mutation: discount on raw negative net */") },
  "M176": { transform: replaceOnce("  const mgAfterDisc=n2(split.mg.net*(1-effDisc/100));", "  const mgAfterDisc=n2(Math.max(0,split.mg.net)*(1-effDisc/100));") },
  "M178": { transform: compose(
      replaceOnce("  const _accruedBefore=n2(FIN.settlements.filter(x=>String(x.finId)===String(finId)&&isoDate(x.periodTo)&&isoDate(x.periodTo)<=periodTo).reduce((a,x)=>a+n2(x.profitDue),0));\n  const accruedTotal=n2(_accruedBefore+profitDue);\n  const unpaid=n2(accruedTotal-s.totalProfitPaid);\n  // R-016 (المذكرة الثانية): الإجمالي المستحق كان يجمع رصيد اليوم على فترة انتهت في الماضي", "  const accruedTotal=n2(profitDue); /* mutation: last period only, cumulative dropped */\n  const unpaid=n2(accruedTotal-s.totalProfitPaid);\n  // R-016 (المذكرة الثانية): الإجمالي المستحق كان يجمع رصيد اليوم على فترة انتهت في الماضي"),
      replaceOnce("    profitDue:row.profitDue,profitRemaining:row.profitRemaining,advance:row.advanceLeft,", "    profitDue:lastSettle?n2(lastSettle.profitDue):0,profitRemaining:row.profitRemaining,advance:row.advanceLeft,")) },
  "M182": { transform: replaceOnce("      if(sf&&st&&((from<st&&sf<to)||(from===to&&sf<=from&&from<=st)))", "      if(sf&&st&&((from<=st&&sf<to)||(from===to&&sf<=from&&from<=st)))") },
  "M183": { transform: replaceOnce("  const _accruedBefore=n2(FIN.settlements.filter(x=>String(x.finId)===String(finId)&&isoDate(x.periodTo)&&isoDate(x.periodTo)<=periodTo).reduce((a,x)=>a+n2(x.profitDue),0));\n  const accruedTotal=n2(_accruedBefore+profitDue);\n  const unpaid=n2(accruedTotal-s.totalProfitPaid);\n  // R-016 (المذكرة الثانية): الإجمالي المستحق كان يجمع رصيد اليوم على فترة انتهت في الماضي\n  const _to=periodTo||td();", "  const _accruedBefore=n2((s.lastSettle&&s.lastSettle.accruedTotal!==undefined?s.lastSettle.accruedTotal:0));\n  const accruedTotal=n2(_accruedBefore+profitDue);\n  const unpaid=n2(accruedTotal-s.totalProfitPaid);\n  // R-016 (المذكرة الثانية): الإجمالي المستحق كان يجمع رصيد اليوم على فترة انتهت في الماضي\n  const _to=periodTo||td();") },
  "M187": { transform: replaceOnce("        ربح الممول المستحق حتى نهاية هذه التصفية: <b>${fmt(st.accruedTotal!==undefined?st.accruedTotal:accruedBySettle.get(st.id))}</b> جنيه |", "") },
  "M189": { transform: replaceOnce("  r.closing=n2(r.opening+r.movement);", "  r.closing=n2(Math.max(0,r.opening+r.movement));") },
  "M204": { transform: compose(
      replaceOnce("    const vAtValid=vAt>0 && vAt<=now;\n    const vExpOk=vExp===null ? true : (Number.isFinite(Date.parse(vExp)) && Date.parse(vExp)>now);\n    const vOk=vAtValid && vExpOk;\n    if(vOk){\n      s.mode='activated'; s.type=rec.verifiedType||null; s.expiresAt=(vExp===undefined?null:vExp);", "    const vAtValid=(vAt>0||!!rec.code) && vAt<=now;\n    const vExpOk=vExp==null ? true : (Number.isFinite(Date.parse(vExp)) && Date.parse(vExp)>now);\n    const vOk=vAtValid && vExpOk;\n    if(vOk){\n      s.mode='activated'; s.type=rec.verifiedType||null; s.expiresAt=(vExp===undefined?null:vExp);")) },
  "M213": { transform: replaceOnce("      verifiedAt:Number(base.verifiedAt)||Number(other&&other.verifiedAt)||0,", "      verifiedAt:0,") },
  "M215": { transform: replaceOnce("    const vAtValid=vAt>0 && vAt<=now;\n    const vExpOk=vExp===null ? true : (Number.isFinite(Date.parse(vExp)) && Date.parse(vExp)>now);", "    const vAtValid=vAt>0 && vAt<=now;\n    const vExpOk=vExp===null ? true : (!Number.isFinite(Date.parse(vExp)) || Date.parse(vExp)>now);") },
  "M217": { name: "the period ledger drops the opening position, so the same client reads a different balance for every date range typed", transform: replaceOnce("    if(from&&d<from){ r.opening=n2(r.opening+fn(r,true)); }", "    if(false){ r.opening=n2(r.opening+fn(r,true)); }") },
  "M219": { name: "the client report drops the period opening position (reads from all-time instead)", transform: replaceOnce("  const led=acctClientLedger(book,{from,to,delegateId:dlId,bl:'current'});\n  document.getElementById('rClOut')", "  const led=acctClientLedger(book,{from:null,to,delegateId:dlId,bl:'current'});\n  document.getElementById('rClOut')") },
  "M220": { name: "the clear-all confirmation claims the financiers stay again, hiding that they are wiped", guard: "says financiers are wiped and only the license + one pre-wipe backup stay", transform: replaceOnce("كل البيانات (والممولين وحركاتهم وتسوياتهم)", "كل البيانات") },
  "M218": { transform: replaceOnce("  _pwUnlocked=false; _adminAuthed=false;\n  document.getElementById('loginScreen').style.display='flex';", "  _adminAuthed=false;\n  document.getElementById('loginScreen').style.display='flex';") },
  "M223": { transform: replaceOnce("  r.closing=n2(r.opening+r.movement);", "  r.closing=n2(typeof clRemain==='function'?clRemain(r.clientId):r.opening+r.movement);") },
  "M224": { transform: replaceOnce("const periodTxt=(from,to)=>from&&to?`من ${dTxt(from)} إلى ${dTxt(to)}`:'كل الفترات';", "const periodTxt=(from,to)=>from&&to?`${from} — ${to}`:'كل الفترات';") },
  "M225": { transform: replaceOnce("  const upto=d=>{ const x=isoDate(d); return !!x&&(!limit||x<=limit); };", "  const upto=d=>{ const x=isoDate(d); return !!x; }; /* mutation: future-dated aged as current, unnamed */") },
  "M216": { transform: replaceOnce("function acctAgeDays(fromDate,asOf){\n  const a=isoDate(fromDate),b=isoDate(asOf); if(!a||!b) return null;\n  return Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000);\n}", "function acctAgeDays(fromDate,asOf){\n  const a=isoDate(fromDate),b=isoDate(asOf); if(!a||!b) return null;\n  return Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000)+1; /* mutation: elapsed-hours DST day */\n}") },
  "M238": { transform: compose(
      replaceOnce("  let disc=n2(parseFloat(_repVal('rSplitDiscount'))||0);", "  let disc=n2(parseFloat(_repVal('rSplitDiscount'))||0); const _discRaw=disc;"),
      replaceOnce("    +'<div>صافي بعد خصم افتراضي '+effDisc+'%: <b>'+fmt(hypothetical)+' جنيه</b></div>'", "    +'<div>صافي بعد خصم افتراضي '+_discRaw+'%: <b>'+fmt(hypothetical)+' جنيه</b></div>'")) },
  "M241": { transform: replaceOnce("function acctNumStrict(v){", "function acctNumStrict(v){ if(typeof v==='string'&&/^-?\\d{1,3}(,\\d{3})+(\\.\\d+)?$/.test(v.trim())) return null;") },
  "M243": { transform: replaceOnce("  const led=acctClientLedger(scoped,{from,to,delegateId:dlId,bl:'history'});\n  const prod=acctProductLedger(scoped,from,to,dlId);", "  const led=acctClientLedger(scoped,{from,to,delegateId:dlId,bl:'history'});\n  if(!led.total.count&&!led.total.retCount){ document.getElementById('rSplitOut').innerHTML='لا توجد فواتير أو مرتجعات في الفترة'; return; }\n  const prod=acctProductLedger(scoped,from,to,dlId);") },
  "M244": { name: "the balance report credit figure goes back to the net, so مدين and دائن stop matching", transform: replaceOnce("    t.credit=n2(rs.reduce((s,r)=>s+Math.max(0,-r.closing),0));", "    t.credit=n2(t.debit-n2(rs.reduce((s,r)=>s+Math.max(0,-r.closing),0)));") },
  "M255": { transform: replaceOnce("    +'<div class=\"stm-period\">الفترة: '+periodTxt(from,to)+'</div>'+repDlLabel(stmDid)+'</div>';", "    +'<div class=\"stm-period\">الفترة: '+(from&&to?('من <span dir=\"ltr\" style=\"display:inline-block\">'+from.split('-').reverse().join('-')+'</span> إلى <span dir=\"ltr\" style=\"display:inline-block\">'+to.split('-').reverse().join('-')+'</span>'):periodTxt(from,to))+'</div>'+repDlLabel(stmDid)+'</div>';") },
  "M256": { transform: replaceOnce("    const led=acctClientLedger(book,{from,to,delegateId:stmDid,bl:'current'});", "    const led=acctClientLedger(book,{from:null,to:null,delegateId:stmDid,bl:'current'});") },
  "MR1": { transform: replaceOnce("      docQty.set(k,n2((docQty.get(k)||0)+q)); docVal.set(k,n2((docVal.get(k)||0)+val));", "      docQty.set(k,n2(q)); docVal.set(k,n2(val)); /* mutation: each row capped alone */") },
  "MR2": { transform: compose(
      replaceOnce("        if(!String(ret.exceptionReason||'').trim())\n          problems.push(label+': صنف '+pid+' لم يُبع لهذا العميل بلا سبب استثناء مكتوب');", "        if(false)\n          problems.push(label+': صنف '+pid+' لم يُبع لهذا العميل بلا سبب استثناء مكتوب');"),
      replaceOnce("  if(_neverSold.length&&!_excReason){", "  if(false){ /* mutation: never-sold needs no reason */")) },
  "MR3": { transform: compose(
      replaceOnce("        else if(n2(before+val)>n2(cap)+0.004)\n          problems.push((ret.legacyReturn?'حجر مرتجع قديم: ':'')+label+': بنود بلا كود تراكميًا '", "        else if(false)\n          problems.push((ret.legacyReturn?'حجر مرتجع قديم: ':'')+label+': بنود بلا كود تراكميًا '"),
      replaceOnce("    if(!it.prodId&&!_keptRetLines.has(_ix)) return showAlert('retAlert','ae','❌ اختر الصنف من القائمة — «'+it.prodName+'» بلا صنف مسجّل في صفحة الأصناف');", "    /* mutation: no-code line accepted */")) },
  "MR5": { transform: replaceOnce("    const _capProblems=_returnCapProblems(Array.isArray(data.invoices)?data.invoices:[], Array.isArray(data.returns)?data.returns:[],", "    const _capProblems=[]; const _capProblemsUnused=_returnCapProblems(Array.isArray(data.invoices)?data.invoices:[], Array.isArray(data.returns)?data.returns:[],") },
  "MR6": { transform: replaceOnce("            if(n2(beforeL+q)>n2(line.qty)+0.0004){\n              _lineCapNamed.add(acctKey(it.prodId)); problems.push(label+': بند «'+String(it.prodName||'')+'» مربوط بسطر فاتورة كميته '", "            if(false){\n              _lineCapNamed.add(acctKey(it.prodId)); problems.push(label+': بند «'+String(it.prodName||'')+'» مربوط بسطر فاتورة كميته '") },
  "MR7": { transform: replaceOnce("    const paidCap=paidAsOf(cid,date), outBefore=n2(cashOut.get(acctKey(cid))||0);", "    const paidCap=paidAsOf(cid,date), outBefore=0; /* mutation: already-refunded ignored */") },
  "MR9": { transform: compose(
    replaceOnce("          if(line&&n2(it.price)>n2(line.price)+0.004&&!String(ret.priceExceptionReason||'').trim())", "          if(false)"),
    replaceOnce("  if(_above.length||(_candidate&&_candidate._priceProbs))", "  if(false) /* mutation: no written reason required */")) },
  "MR15": { transform: replaceOnce("  r.adjNet=n2(r.adjDeduct-r.adjIncrease); r.adjGross=n2(r.adjDeduct+r.adjIncrease);", "  r.adjNet=r.adjGross=n2(r.adjDeduct+r.adjIncrease);") },
  "MR21": { transform: replaceOnce("  iframe.setAttribute('sandbox','allow-same-origin allow-modals');\n", "") },
  "MR22": { transform: replaceOnce("  return /^data:image\\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\\s]+$/i.test(raw)?raw:'';", "  return raw;") },
  "MR25": { transform: replaceOnce("    return '<tr><td>'+esc(pr.id)+'</td><td><b>'+esc(pr.name)+'</b></td><td>'+esc(pr.itemType||'—')+'</td><td>'+esc(pr.unit||'—')+'</td>'", "    return '<tr><td>'+esc(pr.id)+'</td><td><b>'+esc(pr.name)+'</b></td><td>'+(pr.itemType||'—')+'</td><td>'+esc(pr.unit||'—')+'</td>'") },
  "MR27": { transform: replaceOnce("  if(s.logo!==undefined&&s.logo!==null&&s.logo!==''){\n    if(typeof s.logo!=='string') errs.push('شعار الإعدادات يجب أن يكون نصًا');", "  if(false){\n    if(typeof s.logo!=='string') errs.push('شعار الإعدادات يجب أن يكون نصًا');") },
  "MR31": { guard: "a return dated before the invoice is refused, naming the invoice dated after the return", transform: compose(
      replaceOnce("  const _at=(pfx,date)=>{ if(!pfx||!pfx.dates.length) return [0,0,0];\n    if(!date){ const i=pfx.dates.length-1; return [pfx.A[i],pfx.B[i],pfx.C[i]]; }", "  const _at=(pfx,date)=>{ if(!pfx||!pfx.dates.length) return [0,0,0];\n    if(true){ const i=pfx.dates.length-1; return [pfx.A[i],pfx.B[i],pfx.C[i]]; } /* mutation: cap counts invoices after the return */"),
      replaceOnce("          if(!idate||idate>date) problems.push(label+': بند مربوط بفاتورة بتاريخ بعد المرتجع');", "          /* mutation: linked future invoice not named/refused */")) },
  "MR36": { transform: replaceOnce("        else if(!acctSameId(inv.clientId,cid)) problems.push(label+': بند «'+String(it.prodName||'')+'» مربوط بفاتورة عميل آخر');", "        else if(false) problems.push(label+': بند «'+String(it.prodName||'')+'» مربوط بفاتورة عميل آخر');") },
  "MR37": { transform: replaceOnce("  { const _inv=row.querySelector('.rr-invid'); if(_inv) _inv.value='';", "  { const _inv=row.querySelector('.rr-invid'); if(false) _inv.value=''; /* mutation: old invoice link kept */") },
  "MR38": { transform: replaceOnce("    if(_retEditId && _old && acctSameId(_old.clientId,clId)){", "    if(false){ /* mutation: edited return not added back in preview */") },
  "MR41": { transform: replaceOnce("        if(!lineNamed&&n2(beforeV+val)>n2(sold.val)+0.004)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '+sold.val+'، وقيمة المرتجع التراكمية '+n2(beforeV+val));", "        if(false)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '+sold.val+'، وقيمة المرتجع التراكمية '+n2(beforeV+val));") },
  "MR42": { transform: replaceOnce("        if(!lineNamed&&n2(beforeV+val)>n2(sold.val)+0.004)", "        if(false) /* mutation: unlinked value cap removed */") },
  "MR43": { transform: replaceOnce("        if(!lineNamed&&n2(beforeV+val)>n2(sold.val)+0.004)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '", "        if(false)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '") },
  "MR47": { transform: replaceOnce("    const profitDue=n2(settRows.reduce((s,x)=>s+x.due,0));", "    const profitDue=0; /* mutation: settlement profit total zeroed (strict-id equivalent) */") },
  "MR51": { name: "a return delegate belonging to neither client nor invoice is silently replaced and never named", guard: "the manual delegate assignment is recorded on the document (delegateManual)", transform: replaceOnce("      var _dlManual=_manual&&!acctSameId(dlId,_invDl)&&!acctSameId(dlId,_clDl);", "      var _dlManual=false; if(_manual&&!acctSameId(dlId,_invDl)&&!acctSameId(dlId,_clDl)) dlId=_clDl||_invDl||dlId; /* mutation: foreign delegate silently replaced, never named/refused */") },
  "MR52": { transform: replaceOnce("  name(b.returns,'مرتجعات',r=>'مرتجع '+(r.num===undefined?'—':r.num));\n  name(b.adjustments,'تسويات',r=>'تسوية بتاريخ '+(r.date||'—'));", "  /* mutation: returns/adjustments no longer block delegate deletion */") },
  "MR54": { transform: replaceOnce("    freezeBalance:_freezeBal,freezeAt:td()});   // R-066: clone, memory after commit", "    freezeBalance:null,freezeAt:null});   // mutation: frozen balance not captured") },
  "MR55": { transform: replaceOnce("  if(!reason) return showToast('❌ اكتب سبب التجميد — يُحفظ ويُطبع على شاشة القائمة السوداء');", "  if(false) return showToast('❌ اكتب سبب التجميد — يُحفظ ويُطبع على شاشة القائمة السوداء');") },
  "MR56": { transform: replaceOnce("        const diff=n2(n2(d.net)-lineSum);\n        if(diff!==0) rows+=line(dTxt(d.date),billNo,", "        const diff=n2(n2(d.net)-lineSum);\n        if(false) rows+=line(dTxt(d.date),'<b>'+billNo+'</b>',") },
  "MR59": { transform: replaceOnce("    {key:'opening',sign:'',label:'رصيد افتتاحي',count:null,value:v('opening')},", "    {key:'opening',sign:'',label:'رصيد افتتاحي',count:null,value:0}, /* mutation: summary opens at zero */") },
  "MR60": { transform: replaceOnce("  const list=[...rows.values()].map(r=>{\n    _acctFinishLedger(r); r.routes=[...r.routes.values()];", "  const list=[...rows.values()].filter(r=>!r.orphan).map(r=>{\n    _acctFinishLedger(r); r.routes=[...r.routes.values()]; /* mutation: orphan delegate row dropped */") },
  "MR61": { transform: replaceOnce("  if(candidate.type==='withdraw'&&n2(candidate.amount)>balance&&!String(candidate.reason||'').trim())", "  if(false)") },
  "MR63": { transform: replaceOnce("  if(s.balance<0||s.totalDue<0) return 'مدين للمحل';", "  if(false) return 'مدين للمحل';") },
  "MR66": { transform: replaceOnce("      periodFrom, periodTo,\n      balanceAtEnd: n2(finPrincipalAt(finId, periodTo||td())),", "      periodFrom: method==='annual_rate'?periodFrom:'', periodTo: method==='annual_rate'?periodTo:td(),\n      balanceAtEnd: n2(finPrincipalAt(finId, periodTo||td())),") },
  "MR69": { name: "the commissions sheet labels itself as the client balance again", transform: replaceOnce("عمولات مندوبي الشركة/الموزّع ('+periodTxt(from,to)+')", "الرصيد القائم (المتبقي) ('+periodTxt(from,to)+')") },
  "MR70": { name: "the daily report card labels its period figure as the client balance again", transform: replaceOnce("    +_ledgerCards(led.total,'بطاقات اليوم:')", "    +_ledgerCards(led.total,'الرصيد القائم:')") },
  "MR72": { transform: compose(
    replaceOnce("    const route=doc.route?String(doc.route):((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط');\n    // ACCT184-5:", "    const route=((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط'); /* mutation: route today */\n    // ACCT184-5:"),
    replaceOnce("    const route=doc.route?String(doc.route):((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط');\n    const rt=r.routes.get(route)||{route,sales:0,returnsGross:0,retDeducted:0,cashRefund:0,paid:0,movement:0,count:0};", "    const route=((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط'); /* mutation: route today (detail) */\n    const rt=r.routes.get(route)||{route,sales:0,returnsGross:0,retDeducted:0,cashRefund:0,paid:0,movement:0,count:0};")) },
  "MR73": { transform: replaceOnce("  dled.rows.forEach(r=>r.routes.forEach(rt=>{\n    if(dlId!==null&&!acctSameId(r.delegateId,dlId)) return;\n    if(route&&rt.route!==route) return;", "  dled.rows.forEach(r=>r.routes.forEach(rt=>{\n    if(dlId!==null&&!acctSameId(r.delegateId,dlId)) return;\n    if(false) return; /* mutation: route filter ignored */") },
  "MR74": { transform: replaceOnce("      const retained=keptCap>=0?Math.max(0,Math.min(n2(collected-cash),keptCap))\n        :Math.min(0,Math.max(n2(collected-cash),keptCap));", "      const retained=n2(collected); /* mutation: gross collected, cash refund never subtracted */") },
  "MR75": { transform: replaceOnce("          if(rate===null){ fallback++; rate=curRate; } // legacy, named on surface", "          rate=curRate; if(rate===null){ fallback++; rate=curRate; } // mutation: stored rate ignored") },
  "MR76": { name: "the commissions sheet drops the commission-base column label", transform: replaceOnce("<th>أساس العمولة</th>", "<th>الأساس</th>") },
  "MR77": { transform: replaceOnce("      r.soldQty=n2(r.soldQty+n2(it.qty)); r.soldValue=n2(r.soldValue+v); r.lines++;", "      r.soldQty=n2(r.soldQty+it.qty); r.soldValue=n2(r.soldValue+v); r.lines++; /* mutation: text qty concatenated */") },
  "MR78": { transform: replaceOnce("  if(mt){ const [y,m]=mt.split('-').map(Number); to=mt+'-'+String(new Date(y,m,0).getDate()).padStart(2,'0'); }", "  if(mt){ to=mt+'-31'; } /* mutation: month end -31 */") },
  "MR79": { transform: replaceOnce("  if(_rangeRefusal(from,to,'rMonthOut')) return;", "  /* mutation: monthly range refusal dropped */") },
  "MR81": { guard: "the footer (debit/credit ticked) prints debit 400, credit 200 and net 200 (the old total was 400 alone)", transform: replaceOnce("    credit:n2(shown.reduce((s,r)=>s+Math.max(0,-r.closing),0))};", "    credit:0}; /* mutation: creditor vanishes from settlement footer */") },
  "MR82": { transform: replaceOnce("    +_frozenNamed({frozenRows:frozenDue},'رصيده المستثنى')", "    +'' /* mutation: frozen client not named in settlement */") },
  "MR83": { name: "the monthly/balance report drops a client whose period movement nets to zero again", transform: replaceOnce("  document.getElementById('rBalOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">تقرير الأرصدة — '+periodTxt(from,to)+' (بدون مجمّد)</div>'\n    +_ledgerCards(led.total,'الإجمالي بدون مجمّد:')\n    +_clientRowsTable(led.rows,true)", "  document.getElementById('rBalOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">تقرير الأرصدة — '+periodTxt(from,to)+' (بدون مجمّد)</div>'\n    +_ledgerCards(led.total,'الإجمالي بدون مجمّد:')\n    +_clientRowsTable(led.rows.filter(r=>r.closing),true)") },
  "MR84": { name: "the client rows table prints the net adjustment instead of the closing/gross figure", transform: replaceOnce("        +'<td>'+fmt(r.adjNet)+'</td><td><b>'+fmt(r.closing)+'</b> ('+remLabel(r.closing)+')</td></tr>';", "        +'<td>'+fmt(r.adjNet)+'</td><td><b>'+fmt(r.cashRefund)+'</b> ('+remLabel(r.closing)+')</td></tr>';") },
  "MR85": { transform: replaceOnce("      r.retQty=n2(r.retQty+n2(it.qty)); r.retValue=n2(r.retValue+v); r.retLines++;", "      r.retLines++; /* mutation: returns ignored in items report */") },
  "MR86": { transform: replaceOnce("  const least=led.rows.slice().sort((a,b)=>a.netQty-b.netQty).slice(0,20);", "  const least=led.rows.filter(r=>r.lines).slice().sort((a,b)=>a.netQty-b.netQty).slice(0,20);") },
  "MR87": { transform: compose(
    replaceOnce("    const reg=k?products.get(k):null;", "    const reg=[...products.values()].find(p=>p.name===String((it&&it.prodName)||''))||(k?products.get(k):null); /* mutation: name before code */"),
    replaceOnce("    const key=reg?('id:'+k):(k?('orphan:'+k):('nocode:'+String((it&&it.prodName)||'بلا اسم')));", "    const key=reg?('id:'+acctKey(reg.id)):(k?('orphan:'+k):('nocode:'+String((it&&it.prodName)||'بلا اسم'))); /* mutation: keyed by named product */")) },
  "MR88": { transform: replaceOnce("    +_ledgerCards(row,'رأس الدفتر:')", "    +_ledgerCards(Object.assign({},row,{adjNet:0,adjIncrease:0,adjDeduct:0}),'رأس الدفتر:')") },
  "MR89": { transform: replaceOnce("  const rets=(book.returns||[]).filter(r=>acctSameId(r.clientId,clId))\n    .sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||((b.createdAt||0)-(a.createdAt||0)));", "  const rets=(book.returns||[]).filter(r=>acctSameId(r.clientId,clId)); /* mutation: storage order */") },
  "MR90": { transform: replaceOnce("    +(row.frozen?'<div style=\"color:var(--red);font-weight:700;margin-bottom:12px\">🚫 عميل مجمّد</div>':'')", "    +''") },
  "MR92": { transform: replaceOnce("      overdue:!frozen&&balance>0&&overdueAge!==null&&overdueAge>days,", "      overdue:balance>0&&overdueAge!==null&&overdueAge>days, /* mutation: frozen counted overdue */") },
  "MR97": { transform: compose(
    replaceOnce("    const newInv=acctSnapshots({id:uid(),num:invNum,clientBalanceBefore:_prevBal,prefix:prefix,date,", "    const newInv=acctSnapshots({id:uid(),num:invNum,clientBalanceBefore:_prevBal,date,"),
    replaceOnce("C.delegates.find(d=>acctSameId(d.id,dlId)),prefix);", "C.delegates.find(d=>acctSameId(d.id,dlId)),null); /* mutation: prefix not stored */")) },
  "MR98": { transform: replaceOnce("  (adjs||[]).forEach(a=>{ if(upto(a.date)) movs.push({id:a.id,num:a.num,date:isoDate(a.date),amt:n2(-adjNet(a)),kind:'adjustment',createdAt:a.createdAt||0}); });", "  (adjs||[]).forEach(a=>{ if(false) movs.push({id:a.id,num:a.num,date:isoDate(a.date),amt:n2(-adjNet(a)),kind:'adjustment',createdAt:a.createdAt||0}); });") },
  "MR99": { transform: replaceOnce("  const bucketOf=age=>age<=30?'d0_30':age<=60?'d31_60':age<=90?'d61_90':'d90p';", "  const bucketOf=age=>age<=30?'d90p':age<=60?'d31_60':age<=90?'d61_90':'d90p';") },
  "MN17": { transform: replaceOnce("async function updateCheck(reason){\n  if(!UPDATE_CONFIG.feedUrl) return {status:'unconfigured'};   // N-35: لا fetch('')", "async function updateCheck(reason){\n  if(false) return {status:'unconfigured'};   // mutation: empty URL still fetches") },
  "MN19": { transform: replaceOnce("  const base='rikaz-update-v1\\n'+String(m&&m.version||'')+'\\n'+String(m&&m.sha256||'').toLowerCase()+'\\n'", "  const base='rikaz-update-v1\\n'+String(m&&m.version||'')+'\\n'") },
  "MN16": { transform: replaceOnce("const PW_ITER=600000;", "const PW_ITER=1;") },
  "M266": { name: "the ledger caption claims an opening balance inside the period figure again", transform: replaceOnce("    +'افتتاحي <b>'+fmt(t.opening)+'</b> + مبيعات <b>'+fmt(t.sales)+'</b>'", "    +'مبيعات الفترة − مرتجعاتها − تحصيلاتها − تسوياتها (الافتتاحي + المبيعات) <b>'+fmt(t.sales)+'</b>'") },
  "M271": { name: "the clients/monthly report drops a client whose period nets to zero again", transform: replaceOnce("  document.getElementById('rClOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">تقرير العملاء — '+periodTxt(from,to)+' (بدون مجمّد)</div>'\n    +_ledgerCards(led.total,'الإجمالي بدون مجمّد:')\n    +_clientRowsTable(led.rows,true)", "  document.getElementById('rClOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">تقرير العملاء — '+periodTxt(from,to)+' (بدون مجمّد)</div>'\n    +_ledgerCards(led.total,'الإجمالي بدون مجمّد:')\n    +_clientRowsTable(led.rows.filter(r=>r.closing),true) /* mutation: zero-closing client dropped */") },
  "M272": { transform: replaceOnce("    +'<th>افتتاحي</th><th>مبيعات</th><th>مرتجعات إجمالية</th><th>مرتجعات مخصومة من الرصيد</th><th>مسترد نقدًا</th>'", "    +'<th>افتتاحي</th><th>مبيعات</th><th>مرتجعات إجمالية</th><th>مرتجعات مخصومة من الرصيد</th>'") },
  "M274": { transform: replaceOnce("  if(typeof window.__printClose==='function') window.__printClose();\n  showToast('✅ تم حذف الفاتورة'); renderInvoices(); refreshDash();", "  showToast('✅ تم حذف الفاتورة'); renderInvoices(); refreshDash();") },
  "M276": { transform: replaceOnce("  return /^[=+\\-@|\\t\\r]/.test(stripped)?\"'\"+s:s;", "  return s; /* mutation: live formula cell */") },
  "M278": { transform: replaceOnce("    +'<th>افتتاحي</th><th>مبيعات</th><th>مرتجعات إجمالية</th><th>مرتجعات مخصومة من الرصيد</th><th>مسترد نقدًا</th>'", "    +'<th>افتتاحي</th><th>مبيعات</th><th>المرتجعات</th><th>المرتجعات</th><th>مسترد نقدًا</th>'") },
  "M281": { transform: replaceOnce("  const count=aging.overdueRows.length;", "  const count=aging.rows.filter(r=>r.balance>0&&r.overdueAge!==null&&r.overdueAge>90).length; /* mutation: frozen counted */") },
  "M282": { transform: replaceOnce("      overdue:!frozen&&balance>0&&overdueAge!==null&&overdueAge>days,", "      overdue:!frozen&&balance>0&&lastAge!==null&&lastAge>days, /* mutation: newest activity dates lateness */") },
  "M283": { transform: replaceOnce("    const excl=(aging.frozenDebit||aging.frozenCredit)", "    const excl=false") },
  "M284": { transform: replaceOnce("  if(_cl&&_cl.blacklisted) return showToast('🚫 عميل مجمّد — لا تُحذف فاتورته حتى يُفكّ تجميده');", "  if(false) return showToast('🚫 عميل مجمّد — لا تُحذف فاتورته حتى يُفكّ تجميده');") },
  "M287": { name: "the dashboard cards use current/frozen-excluded policy instead of the daily history policy", transform: replaceOnce("    led=acctClientLedger(book,{from:t,to:t,bl:'history'});\n    frozenToday=led.frozenRows.filter(r=>r.docCount);", "    led=acctClientLedger(book,{from:t,to:t,bl:'current'});\n    frozenToday=led.frozenRows.filter(r=>r.docCount);") },
  "M288": { transform: replaceOnce("  const _blNote=frozenToday.length", "  const _blNote=false") },
  "M293": { transform: replaceOnce("    const paid=num(rec.paid); if(paid!==null&&(!Number.isFinite(paid)||paid<0)) bad('المدفوع','المدفوع لا يكون سالبًا'); decBad('المدفوع','المدفوع',paid); capBad('المدفوع','المدفوع',paid);", "    const paid=num(rec.paid); decBad('المدفوع','المدفوع',paid); capBad('المدفوع','المدفوع',paid);") },
  "M295": { transform: replaceOnce("    const rate=num(rec.commRate); if(rate!==null&&(rate<0||rate>100)) bad('نسبة العمولة','نسبة العمولة بين 0 و100 — لا تُقصّ بصمت'); decBad('نسبة العمولة','نسبة العمولة',rate);", "    const rate=num(rec.commRate); decBad('نسبة العمولة','نسبة العمولة',rate);") },
  "M307": { transform: replaceOnce("  if(includeSecrets) settingsForBackup.backupKey=C.settings.backupKey;", "  if(includeSecrets){ for(const k of B1_SECRET_SETTINGS) delete settingsForBackup[k]; settingsForBackup.backupKey=C.settings.backupKey; } /* mutation: secrets stripped from complete backup */") },
  "M309": { transform: replaceOnce("    +(shownFrozenDebit||shownFrozenCredit?'<div style=\"color:var(--org);font-weight:700\">🚫 مجمّد خارج المتأخرات: مدين '+fmt(shownFrozenDebit)+' / دائن '+fmt(shownFrozenCredit)\n      +(froz.length?' — '+froz.map(r=>esc(r.name)+' ('+fmt(r.balance)+')').join('، '):'')+'</div>':'')", "    +''") },
  "M313": { transform: replaceOnce("    nextFinId:Math.max(finCode+1,top(rows('financiers'),'id'),(typeof s.nextFinId==='number'&&Number.isSafeInteger(s.nextFinId))?s.nextFinId:0,1),", "    nextFinId:(typeof s.nextFinId==='number'&&Number.isSafeInteger(s.nextFinId))?s.nextFinId:1,") },
  "M318": { transform: replaceOnce("            const beforeL=n2(lineQty.get(lk)||0);", "            const beforeL=0; /* mutation: each return line checked alone */") },
  "M334": { transform: replaceOnce("  document.getElementById('rDailyOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">التقرير اليومي — '+dTxt(date)+'</div>'", "  document.getElementById('rDailyOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">التقرير اليومي</div>'") },
  "M335": { transform: replaceOnce("      +'<td>'+fmt(r.debit)+'</td><td>'+(r.lastInvoice?dTxt(r.lastInvoice):'—')+'</td><td>'+r.overdueAge+'</td><td>'+dTxt(r.lastActivity)+'</td></tr>').join('')", "      +'<td>'+fmt(r.debit)+'</td><td>—</td><td>'+r.overdueAge+'</td><td>'+dTxt(r.lastActivity)+'</td></tr>').join('')") },
  "M337": { transform: replaceOnce("    +rets.map(r=>'<tr><td>RET-'+esc(r.num)+'</td><td>'+esc(r.manualInvoiceRef||'—')+'</td><td>'+dTxt(r.date)+'</td><td>'+esc(clientName(r.clientId))+'</td>'", "    +rets.map(r=>'<tr><td>RET-'+esc(r.num)+'</td><td>'+esc(r.manualInvoiceRef||'—')+'</td><td>'+String(r.date).split('-').reverse().join('-')+'</td><td>'+esc(clientName(r.clientId))+'</td>'") },
  "M354": { transform: replaceOnce("    throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')", "    return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')") },
  "M355": { transform: replaceOnce("    throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')", "    return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')") },
  "M356": { transform: replaceOnce("    throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')", "    return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')") },
  "M360": { transform: replaceOnce("  document.getElementById('s1').innerHTML=fmt(led.total.sales)+'<span> جنيه</span>'+_blNote;", "  document.getElementById('s1').innerHTML=fmt(led.total.paid)+'<span> جنيه</span>'+_blNote;") },
  "M362": { transform: replaceOnce("    const txt='فواتير: '+ic+' | مرتجعات: '+rc+' | عملاء: '+C.clients.length+' | أصناف: '+C.products.length;", "    const txt='فواتير: '+(ic-1)+' | مرتجعات: '+(rc-1)+' | عملاء: '+C.clients.length+' | أصناف: '+C.products.length;") },
  "M364": { transform: replaceOnce("  const count=aging.overdueRows.length;", "  const count=aging.overdueRows.length+aging.frozenRows.filter(r=>r.balance>0&&r.overdueAge>90).length;") },
  "M367": { transform: replaceOnce("async function pwNoteFail(){\n  try{\n    const next=await settingsPatch(latest=>{", "async function pwNoteFail(){\n  window.__pwFails=(window.__pwFails||0)+1; return window.__pwFails;\n  try{\n    const next=await settingsPatch(latest=>{") },
  "M368": { transform: replaceOnce("      }else _stampState = !_sig ? 'unsigned'\n        : (_sig===backupSignStamp(data.integrity) ? 'own' : 'foreign');", "      }else _stampState = 'own';") },
  "M369": { transform: compose(
      replaceOnce("    if(_completeFile){\n      const _missing=", "    if(false){\n      const _missing="),
      replaceOnce("    if(missing.length) err('ملف جزئي من التنسيق الحالي — ناقص: '+missing.join('، '));", "    /* mutation: partial file accepted */")) },
  "M370": { transform: compose(
      replaceOnce("  if(drafts>0||quarantine>0||qStores>0) return drafts+quarantine+qStores;", "  if(quarantine>0||qStores>0) return quarantine+qStores;"),
      replaceOnce("  const ls=data.localState||{};", "  const ls={};"),
      replaceOnce("  if(settingsWork) return 1;", "  if(false) return 1; /* mutation: settings/draft work ignored */")) },
  "M371": { transform: compose(
      replaceOnce("    else if(_completeFile){ _licPlan='kept'; delete extra.license;", "    else if(_completeFile){ _licPlan='kept'; extra.license=[];"),
      replaceOnce("    if(_draftPlan==='kept' || !_fileDrafts.length) delete extra.drafts;", "    if(_draftPlan==='kept') delete extra.drafts;")) },
  "M372": { transform: compose(
    replaceOnce("      await saveDoc({settingsPatch:{nextInvNum:maxNum+1},counterOps:[counterOp('nextInvNum',maxNum+1)]}); }", "      await saveDoc({settingsPatch:{nextInvNum:maxNum+1}}); } /* mutation: light-check repair settings only */"),
    replaceOnce("      await saveDoc({settingsPatch:{nextInvNum:maxI+1},counterOps:[counterOp('nextInvNum',maxI+1)]});", "      await saveDoc({settingsPatch:{nextInvNum:maxI+1}}); /* mutation: health-check repair settings only */")) },
  "M431": { transform: replaceOnce("      hw:(()=>{ const h=(base.hw&&base.hw.fingerprint)?base.hw:((other&&other.hw)||null);", "      hw:(()=>{ const h=null;") },
  "M427": { transform: replaceOnce("  return {now,sys,maxSeen,lastSeen:forwardJump?sys:maxSeen,trialStart,", "  return {now:Math.max(sys,prevMax),sys,maxSeen,lastSeen:maxSeen,trialStart, /* mutation: future lastSeen pins clock */") },
  "M428": { transform: replaceOnce("  }else if(behind>0){ rollback=behind>0; now=Math.max(sys,prevMax); }", "  }else if(behind>0){ rollback=false; now=sys; } /* mutation: no anti-rollback clamp */") },
  "M423": { transform: replaceOnce("function licHwValue(){                       // 1.3.48: بصمة عتاد مقروءة الآن فقط — لا installId ولا قيمة مخزّنة قديمة", "function licHwValue(){ return LICREC?String(LICREC.installId||''):''; // mutation: install id as fingerprint\n  // 1.3.48: بصمة عتاد مقروءة الآن فقط") },
  "M426": { transform: replaceOnce("async function licCopyFp(cid){\n  const v=await licFreshHwFp(cid);", "async function licCopyFp(cid){\n  const v=LICREC?LICREC.installId:''; // mutation: copies install id, no fresh hw read") },
  "M422": { transform: replaceOnce("  if(!(it>=PW_ITER_FLOOR&&it<=600000)) return null;   // RK21 cap = current count; a planted 1M-iter hash froze login", "  if(!(it>=1000&&it<=600000)) return null;") },
  "M394": { transform: replaceOnce("  const _impOp=opBegin('import',{nestedOf:null}); // import/restore are external entries, never inner nestings\n  if(_impOp===null) return;", "  const _impOp=opBegin('import',{nestedOf:null}); // mutation: holder never checked") },
  "M396": { transform: replaceOnce("  const settingsForBackup=Object.assign({},savedSettings);", "  const settingsForBackup=Object.assign({},C.settings);") },
  "M397": { transform: replaceOnce("      data.localState[k]=v; }", "      if(v.length<=200000) data.localState[k]=v; } /* mutation: large local key dropped silently */") },
  "M401": { transform: replaceOnce("      overdue:!frozen&&balance>0&&overdueAge!==null&&overdueAge>days,", "      overdue:!frozen&&balance>0&&overdueAge!==null&&overdueAge>=days,") },
  "M405": { transform: replaceOnce("      return`<tr><td style=\"font-weight:700;color:var(--gb)\">${esc(pfx)}-${esc(i.num)}${_edited}</td>", "      return`<tr><td style=\"font-weight:700;color:var(--gb)\">${esc(C.settings.invPrefix||'INV')}-${esc(i.num)}${_edited}</td>") },
  "M406": { transform: replaceOnce("      itemType:row.querySelector('.ir-itype')?.value||'',\n      unit,", "      itemType:row.querySelector('.ir-itype')?.value||'',\n      unit:'', /* mutation: unit not frozen on line */") },
  "M407": { transform: replaceOnce("    _editInvId=null; _invEditBase=null; _invEditStamp=null;\n    showAlert('invOk','as','✅ تم تحديث الفاتورة بنجاح');", "    showAlert('invOk','as','✅ تم تحديث الفاتورة بنجاح');") },
  "M1": { transform: compose(
      replaceOnce("for(const st of BACKUP_STORES){ if(data[st]!==undefined) check(st,data[st]); }", "/* mutation: pre-validation removed */"),
      replaceOnce("    if(_validation.errors.length) throw new Error('رُفض الملف ولم يتغيّر شيء:\\n'+_validation.errors.slice(0,12).join('\\n'));", "    if(false) throw new Error('رُفض الملف ولم يتغيّر شيء'); /* mutation: hard-fail gate removed */")) },
  "M342": { transform: compose(
      replaceOnce("for(const st of BACKUP_STORES){ if(data[st]!==undefined) check(st,data[st]); }", "/* mutation: pre-validation removed */"),
      replaceOnce("    if(_validation.errors.length) throw new Error('رُفض الملف ولم يتغيّر شيء:\\n'+_validation.errors.slice(0,12).join('\\n'));", "    if(false) throw new Error('رُفض الملف ولم يتغيّر شيء'); /* mutation: hard-fail gate removed */")) },
  "M343": { transform: compose(
      replaceOnce("for(const st of BACKUP_STORES){ if(data[st]!==undefined) check(st,data[st]); }", "/* mutation: pre-validation removed */"),
      replaceOnce("    if(_validation.errors.length) throw new Error('رُفض الملف ولم يتغيّر شيء:\\n'+_validation.errors.slice(0,12).join('\\n'));", "    if(false) throw new Error('رُفض الملف ولم يتغيّر شيء'); /* mutation: hard-fail gate removed */")) },
  "M88": { transform: compose(
      replaceOnce("    m.returns = n2(m.returns + retNet(r));", "    m.returns = n2(m.returns + n2(r.total));"),
      replaceOnce("function retNet(ret){ const t=n2(ret.total),cash=n2(ret.cashRefunded||0); const c=t>=0?Math.min(Math.max(cash,0),t):Math.max(Math.min(cash,0),t); return n2(t-c); }", "function retNet(ret){ return n2(ret.total); } /* mutation: refund deducted everywhere */")) },
  "M92": { transform: compose(
      replaceOnce("  if(reason.length<3) return showToast('❌ سبب التسوية مطلوب — اكتب سببًا واضحًا (٣ أحرف على الأقل) قبل الحفظ');", "  /* mutation: no reason check */"),
      replaceOnce("    if(!String(rec.reason||'').trim()) bad('السبب','سبب التسوية مطلوب');", "    /* mutation: validator reason check removed */")) },
  "M194": { transform: compose(
      replaceOnce("  if(reason.length<3) return showToast('❌ سبب التسوية مطلوب — اكتب سببًا واضحًا (٣ أحرف على الأقل) قبل الحفظ');", "  /* mutation: no reason check */"),
      replaceOnce("    if(!String(rec.reason||'').trim()) bad('السبب','سبب التسوية مطلوب');", "    /* mutation: validator reason check removed */")) },
  "M180": { transform: replaceOnce("segments.push({ from:localDate(cursor), to:toDateStr, principal, days:tailDays, months:n2(tailDays/30.4368), profit });", "segments.push({ from:localDate(new Date(cursor.getTime()-86400000)), to:toDateStr, principal, days:tailDays, months:n2(tailDays/30.4368), profit }); /* mutation: UTC-shifted segment start */") },
  "M181": { transform: replaceOnce("const td  = () => localDate(new Date());", "const td  = () => localDate(new Date(Date.now()-86400000)); /* mutation: UTC yesterday before 2am Cairo */") },
  "M257": { transform: compose(
      replaceOnce("    if(conflictingInvoices.length){", "    if(false){"),
      replaceOnce("      if(net===null||sum===null||n2(net)!==sum)\n        conflictingInvoices.push({id:String(inv.id),num:inv.num,net,sum,", "      if(false)\n        conflictingInvoices.push({id:String(inv.id),num:inv.num,net,sum,"),
      replaceOnce("    if(_validation.errors.length) throw new Error('رُفض الملف ولم يتغيّر شيء:\\n'+_validation.errors.slice(0,12).join('\\n'));", "    if(false) throw new Error('رُفض الملف ولم يتغيّر شيء');")) },
  "M28": { transform: compose(
      replaceOnce("      if(!/^[0-9a-f]{64}$/.test(sha)){", "      if(false){ /* mutation: hash shape not checked */"),
      replaceOnce("    if(!res||Number(res.bytes)!==offset||String(res.sha256||'').toLowerCase()!==sha)", "    if(!res||Number(res.bytes)!==offset) /* mutation: digest match not checked */")) },
  "M90": { transform: compose(
      replaceOnce("  if(n2(cashRaw)>total) return showAlert('retAlert','ae','❌ المبلغ المسترد نقدًا ('+fmt(n2(cashRaw))+') أكبر من إجمالي المرتجع ('+fmt(total)+') — صحّح الرقم أولاً');", "  /* mutation: cash>total allowed */"),
      replaceOnce("  if(n2(cashRaw)>n2(_refundCap))", "  if(false)"),
      replaceOnce("    if(cash>n2(ret.total)+0.004) problems.push(label+': النقد المردود أكبر من إجمالي المرتجع');", "    /* mutation: consumption cash cap removed */")) },
  "M158": { transform: compose(replaceOnce("+(_localPlan.dropped.length?'\\nمفاتيح محلية لن تُستعاد: '+_localPlan.dropped.join('، '):'')", "+''"), replaceOnce("warn('المفتاح المحلي '+k+' ليس JSON صالحًا — لن يُستعاد، وباقي البيانات تُستعاد');", "/* mutation: dropped key unnamed */")) },
  "M6": { transform: compose(
      replaceOnce("        if(seen.has(k)) throw new Error('يوجد معرّف مكرر ('+k+') في بيانات \"'+lbl(st)+'\" — الملف تالف');", "        /* mutation: duplicate ids allowed */"),
      replaceOnce("      const k=String(r.id); if(seen.has(k)) err('معرّف مكرر ('+k+') في '+st); seen.add(k);", "      const k=String(r.id); seen.add(k);"),
      replaceOnce("        if(seenNum.has(n)) throw new Error('الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "        /* mutation: duplicate document numbers allowed */"),
      replaceOnce("      else { const n=r.num; const key=n+(r.kind==='reversal'?':rev':''); if(nums.has(key)) err('رقم مستند مكرر ('+n+') في '+st); nums.add(key); } // reversal shares original num by design", "      else { const n=r.num; const key=n+(r.kind==='reversal'?':rev':''); nums.add(key); }")) },
  "M214": { transform: compose(
      replaceOnce("    const vAtValid=vAt>0 && vAt<=now;", "    const vAtValid=vAt>0;"),
      replaceOnce("  const prevMax=Math.max(pos(r.maxSeen),pos(r.lastSeen));", "  const prevMax=0; /* mutation: future seen ignored */")) },
  "M242": { transform: compose(
      replaceOnce("const fmt = n => { const p=numStrict(n); if(p===null) return '—'; const v=n2(p); return (v===0?0:v).toLocaleString('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2}); }; // never -0.00", "const fmt = n => n2(n).toLocaleString('ar-EG',{minimumFractionDigits:2,maximumFractionDigits:2});"),
      replaceOnce("function acctCsvMoney(v){", "function acctCsvMoney(v){ if(v!==null&&v!==undefined&&v!==''&&typeof v!=='number'&&Number.isNaN(Number(v))) return '0.00';")) },
  "M308": { transform: compose(
      replaceOnce("    if(btn){ btn.textContent='💾 حفظ المرتجع'; btn.dataset.actClick='53'; btn.onclick=null; }\n    _retEditId=null;", "    if(btn){ btn.textContent='💾 حفظ المرتجع'; btn.dataset.actClick='53'; btn.onclick=null; }\n    _retEditId=retObj.id;"),
      replaceOnce("    _lastSavedRet=retObj;", "    _lastSavedRet=retObj; _retEditId=retObj.id;")) },
  "M312": { transform: compose(
      replaceOnce("              cell(a.balanceBefore),cell(a.balanceAfter),isoTime(a.createdAt),cell(a.id),cell(a.clientId),cell(a.delegateId),...extra.map(k=>extraCell(a,k))];", "              String(a.balanceBefore),String(a.balanceAfter),isoTime(a.createdAt),cell(a.id),cell(a.clientId),cell(a.delegateId),...extra.map(k=>cell(a[k]))];")) },
  "M315": { fileBreak: ["version.mjs", "  const bad = found.filter(([, v]) => v !== version);\n  for (const [rel, v] of found) console.log((v === version ? '✅ ' : '❌ ') + rel + ': ' + v + (v === version ? '' : ' ≠ ' + version));\n  if (bad.length) {", "  const bad = [];\n  for (const [rel, v] of found) console.log((v === version ? '✅ ' : '❌ ') + rel + ': ' + v + (v === version ? '' : ' ≠ ' + version));\n  if (false) {"] },
  "M357": { transform: compose(
      replaceOnce("    if(fileVer>BACKUP_FORMAT_VERSION) throw new Error('الملف من إصدار أحدث من البرنامج (version: '+fileVer+') — حدّث البرنامج ثم أعد المحاولة');", "    if(false) throw new Error('الملف من إصدار أحدث من البرنامج');"),
      replaceOnce("      if(data.version>BACKUP_FORMAT_VERSION) throw new Error('الملف من إصدار أحدث — حدّث البرنامج أولًا');", "      if(false) throw new Error('الملف من إصدار أحدث');"),
      replaceOnce("    const _completeFile=fileVer>=11&&!_rawRepair; // rikaz216 forensic: absent stores/localState keep device rows, never wiped", "    const _completeFile=fileVer>=11&&!_rawRepair&&fileVer<=BACKUP_FORMAT_VERSION;"),
      replaceOnce("    else if(typeof data.integrity==='string'){", "    else if(fileVer>BACKUP_FORMAT_VERSION){ data.version=BACKUP_FORMAT_VERSION; }\n    else if(typeof data.integrity==='string'){")) },
  "M373": { transform: compose(
      replaceOnce("  for(const cn of counters)\n    ops.push({store:'counters',op:'put',key:cn,data:{id:cn,value:cn==='nextInvNum'?1001:1}});", "  /* mutation: counter rows not restored after wipe */"),
      replaceOnce("async function counterGet(name){\n  try{ const row=await idbGet('counters',name); if(row && Number.isFinite(Number(row.value))) return Number(row.value); }catch(e){}\n  return Number(C.settings[name])||1;\n}", "async function counterGet(name){ return 1; }")) },
  "M375": { transform: replaceOnce("function localDayStr(d){ const x=d||new Date(); const p=n=>String(n).padStart(2,'0'); return x.getFullYear()+'-'+p(x.getMonth()+1)+'-'+p(x.getDate()); }", "function localDayStr(d){ const x=d||new Date(); return x.toISOString().slice(0,10); } /* mutation: UTC day key */") },
  "M377": { transform: compose(
      replaceOnce("        if(seenNum.has(n)) throw new Error('الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "        /* mutation: duplicate document numbers allowed */"),
      replaceOnce("      else { const n=r.num; const key=n+(r.kind==='reversal'?':rev':''); if(nums.has(key)) err('رقم مستند مكرر ('+n+') في '+st); nums.add(key); } // reversal shares original num by design", "      else { const n=r.num; const key=n+(r.kind==='reversal'?':rev':''); nums.add(key); }"),
      replaceOnce("    if(_validation.errors.length) throw new Error('رُفض الملف ولم يتغيّر شيء:\\n'+_validation.errors.slice(0,12).join('\\n'));", "    if(false) throw new Error('رُفض الملف ولم يتغيّر شيء');")) },
  "M393": { transform: compose(
      replaceOnce("  if(_invPress){ showToast('⏳ فاتورة قيد الحفظ — انتظر لحظة، الضغطة دي لم تُحفظ'); return; }\n", "  /* mutation: press holds nothing */\n"),
      replaceOnce("  _invPress=opBegin('save',{nestedOf:_opContext}); if(_invPress===null) return;", "  _invPress=null; /* mutation: modal press not held */")) },
  "MR8": { transform: compose(
      replaceOnce("  if(n2(cashRaw)>n2(_refundCap))", "  if(false)"),
      replaceOnce("  if(n2(cashRaw)>total) return showAlert('retAlert','ae','❌ المبلغ المسترد نقدًا ('+fmt(n2(cashRaw))+') أكبر من إجمالي المرتجع ('+fmt(total)+') — صحّح الرقم أولاً');", "  /* mutation: cash cap removed */"),
      replaceOnce("    if(cash>n2(ret.total)+0.004) problems.push(label+': النقد المردود أكبر من إجمالي المرتجع');", "    /* mutation: consumption cash cap removed */"),
      replaceOnce("    if(n2(outBefore+cash)>n2(paidCap)+0.004)", "    if(false)")) },
  "MR23": { transform: compose(
      replaceOnce("function esc(v){ return String(v==null?'':v).replace(/[\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\uFEFF]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;'); }", "function esc(v){ return String(v==null?'':v); } /* mutation: company name unescaped */")) },
  "MR53": { transform: compose(
      replaceOnce("  if(_cl&&_cl.blacklisted) return showToast('🚫 عميل مجمّد — لا تُحذف فاتورته حتى يُفكّ تجميده');", "  /* mutation: frozen guard removed */"),
      replaceOnce("  if(!confirm(_msg)) return;", "  if(false) return;")) },
  "MR94": { transform: compose(
      replaceOnce("async function idbInvByDate(f, t) {\n  const all = await idbAll('invoices');\n  return all.filter(r => { const d=isoDate(r.date); return d!==null && d>=f && d<=t; });\n}", "async function idbInvByDate(f, t) {\n  const all = await idbAll('invoices');\n  return all.filter(r => r.date >= f && r.date <= t);\n}"),
      replaceOnce("async function idbRetByDate(f, t) {\n  const all = await idbAll('returns');\n  return all.filter(r => { const d=isoDate(r.date); return d!==null && d>=f && d<=t; });\n}", "async function idbRetByDate(f, t) {\n  const all = await idbAll('returns');\n  return all.filter(r => r.date >= f && r.date <= t);\n}")) },
};
const RETIRED_123 = [
  { id: "M201", name: "an empty product cost is stored as zero again, so an unpriced product reads a 100% margin", target: "T76", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M202", name: "an unpriced line is counted in the profit as if its cost were zero", target: "T76", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M203", name: "the unpriced lines are hidden instead of named above the profit", target: "T76", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M221", name: "a return takes the product current cost instead of the cost on the original invoice line", target: "T86", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M222", name: "the printed profit stops deducting the profit of the returned lines", target: "T86", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M209", name: "the profit report parses a stored cost loosely again, so \"1,050\" contributes as 1.05", target: "T78", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M210", name: "the product form accepts a formatted cost and stores it as 1.05 again", target: "T78", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M211", name: "editing an old invoice re-snapshots every line cost from the product, moving historical profit", target: "T79", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M212", name: "editing an old invoice never re-snapshots, so a changed product keeps the old line cost", target: "T79", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M206", name: "the printed profit report drops the returns line and its deduction", target: "T76", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M226", name: "the newest matching sale wins again, so the line the return was picked on is ignored", target: "T90", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M227", name: "editing a return rebuilds its rows without the invoice link, so a no-op edit drops the link and the line number", target: "T93", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M228", name: "saving a return re-resolves the cost every time and never asks before replacing a recorded figure", target: "T95", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M229", name: "a return takes the first line of the picked invoice, ignoring which line the shopkeeper picked", target: "T92", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M230", name: "the cost source is stored and never shown on the return row", target: "T90", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M231", name: "every return is deducted whether or not the report counted a sale behind it", target: "T106", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M232", name: "the printed total stays in the profit green whatever its sign", target: "T98", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M233", name: "an unlinked return is matched to any priced sale even when the same product also sold unpriced", target: "T99", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M234", name: "a save replaces a recorded cost silently when the line changed", target: "T101", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M235", name: "a withheld return whose sale sits in another period never says which month counted it", target: "T106", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M236", name: "the report foot drops the line that explains how much of the period returns was withheld for another period", target: "T106", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M237", name: "the replace dialog asks the unsafe way round again, so escaping the box overwrites the recorded cost", target: "T101", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M239", name: "the withheld note counts distinct product names while the amount beside it sums every line", target: "T104", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M240", name: "a return whose priced sale sits in another period is withheld again, so the months no longer add up to the year", target: "T102", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M245", name: "the profit report drops its date guard, so an impossible or backwards range covers every invoice again", target: "T111", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M247", name: "the unpriced count prints in Latin digits again while the withheld count on the same page is Arabic-Indic", target: "T112", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M248", name: "the return saves without asking for a cost it does not know, and silently withholds again", target: "T113", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M249", name: "choosing not to price a sale still writes the cost to the newest sale line", target: "T118", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M250", name: "the offer appears for a sale outside the return month, pricing a sale this period never counts", target: "T119", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M251", name: "the dialog offers only the newest sale line, so a return from the older sale prices the wrong invoice", target: "T120", reason: "owner decision 2026-12-22: no costs / no profits page in Rikaz this version — case asserts the removed cost surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M254", name: "the statement header stops naming the period it used, so the paper leaves the shop without one", target: "T124", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "MR49", name: "a linked return line with no cost on its own line takes a cost from another sale again", target: "RT7", reason: "owner decision 2026-12-22: no costs in Rikaz this version — case asserts the removed cost-asking surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "MR50", name: "the cost source is only drawn at save, never when the invoice line is picked", target: "RT7", reason: "owner decision 2026-12-22: no costs in Rikaz this version — case asserts the removed cost-asking surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M262", name: "the profit report loses its tile again, so the panel that carries the whole profit UI cannot be opened", target: "T150", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M263", name: "a return linked to a sale line stops consuming that line, so two returns against one sale are both deducted and the period prints a loss", target: "T152", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M264", name: "a return saved with no item lines is folded into the period total silently again", target: "T153", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M265", name: "the profit report stops naming the frozen client whose profit it counts, so one word means two things again", target: "T154", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M267", name: "the withheld-return note prints even when nothing was withheld, so a clean month carries a warning that means nothing", target: "T102", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M268", name: "the withheld-return note prints even when nothing was withheld, in the three-month reading", target: "T105", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M269", name: "the return is silently dropped: not deducted and not named, so the period simply ignores it", target: "T102", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M270", name: "the return is silently dropped: not deducted and not named, in the three-month reading", target: "T105", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M279", name: "the mix calculator takes a negative percentage as typed and hides it, so the row looks empty while the total loses money", target: "T163", reason: "mix calculator surface removed from the program (no calc page/initCalc in index.html) — case asserts the removed surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M280", name: "the ratio is rounded to one decimal again, so 12.35 prints 12.4 and the line does not add up to what was typed", target: "T163", reason: "mix calculator surface removed from the program (no calc page/initCalc in index.html) — case asserts the removed surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M286", name: "the returns report keeps a frozen client's return and says nothing about it - the same client is marked in the profit report and unmarked here", target: "T164", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M291", name: "the profit report keeps a period default of its own, so two reports shown one after the other cover different windows and nothing says which", target: "T169", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M298", name: "the dashboard cards go back to summing their own day, with no ledger call in the surface at all - the matrix check in CI is what has to catch a surface that stops reading the one ledger", target: "T174", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M299", name: "the returns report totals itself again with no ledger call, so a new surface can print a period total without ever being declared", target: "T174", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M300", name: "best sellers goes quiet about the frozen client again - his 800 sits inside the product totals and nothing on the page says whose it is", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M301", name: "the daily report drops the frozen client again and says so only in the title - the day reads 200 while the documents for that day add to 1,000", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M302", name: "the monthly report drops the frozen client again, so November reads 200 on the report and 1,000 in the invoices", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M303", name: "the items statement prints a frozen client with no word that he is frozen, so the shop reads his figures as live ones", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M304", name: "the delegates report keeps the frozen client out of the commission but prints no line saying so, so the row shows 1,000 of sales and a commission that silently ignores 15.00", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M305", name: "the delegates report drops the frozen client out of the delegate row again, so it disagrees with every other period report", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "M311", name: "the delegate row goes back to counting collections on the commission basis, so the row shows 1,030 of sales and 450 of collections where the book says 500 - the frozen client disclosed on the commission side and silent on the collections side", target: "T175", reason: "owner decision 2026-12-22: no profits page / no cost in Rikaz this version — case asserts the removed profit surface; stale anchor in 1.2.2 tree, retired in 1.2.3 mutation audit instead of repointing to a removed surface" },
  { id: "MR35", name: "the sale line cost is written before the cash check and the return save again", target: "RT3", reason: "owner decision 2026-12-22: no costs in Rikaz this version; the sale-line cost write this mutation broke no longer exists (RT3 now asserts cost stays unset), so there is no equivalent guard to break" },
  { id: "M294", name: "a negative cost on a sale line passes the save again, so the invoice prints a profit the shop never made", target: "T170", reason: "owner decision 2026-12-22: no costs in Rikaz this version; a negative sale-line cost guard no longer exists to break" },
  { id: "M285", name: "the program refuses to delete a frozen client's invoice - it turns the shop's own decision into a rule of its own and blocks the deletion", target: "T166", reason: "reversed rule: a frozen client invoice now cannot be deleted until unfrozen (ACCT184-10, same as return/adjustment); the old mutation added a refusal that is now correct behaviour and its guard asserts the superseded shop-choice policy. The current guard is broken by M284/MR53 instead" },
];
for (const [id, patch] of Object.entries(REPOINTED_123)) {
  const m = MUTATIONS.find(x => x.id === id);
  if (!m) throw new Error('REPOINTED_123: no such mutation ' + id);
  for (const k of ['transform','rustBreak','licenseBreak','fileBreak','policyBreak']) delete m[k];
  Object.assign(m, patch);
}
for (const r of RETIRED_123) {
  const ix = MUTATIONS.findIndex(x => x.id === r.id);
  if (ix < 0) throw new Error('RETIRED_123: no such mutation ' + r.id);
  MUTATIONS.splice(ix, 1);
  RETIRED_MUTATIONS.push(r);
}
// ── 1.3.6 mutation-anchor audit ─────────────────────────────────────────────
// CI shards: ANCHOR_THREW / UNPARSEABLE / PASS rows repointed to the current
// equivalent guard (exactly one occurrence, script-verified) or strengthened
// by composing removal of the second validation layer. No mutation removed.
const REPOINTED_136 = {
  "M3": { transform: replaceOnce("        for(const r of (curRaw[st]||[]))\n          if(!keep.has(String(r.id))&&!_knownCounter(r))\n            await _pushOp({op:'delete',store:st,key:r.id});", "        /* mutation: deletes dropped */") },
  "M4": { name: "the staged atomic write is replaced by row-by-row writes (the naive backend mode no longer reaches the import path)", guard: "every data store is byte-identical to before the import", transform: replaceOnce("  const token=await invoke('kv_atomic_begin',{});", "  for(const o of ops){ if(o.op==='put') await invoke('kv_put',{store:o.store,id:String(o.key!==undefined?o.key:o.data.id),data:JSON.stringify(o.data)}); else await invoke('kv_delete',{store:o.store,id:String(o.key)}); } _bumpData(ops.map(o=>o.store)); _bookCachePatch(ops); return; /* mutation: row-by-row, no transaction */\n  const token=await invoke('kv_atomic_begin',{});") },
  "M5": { name: "balance rebuild ignores customer adjustments (SQL aggregate path and the fallback alike)", transform: compose(
      replaceOnce("BAL.set(k,{sales:n2(r.sales),paid:n2(r.paid),returns:n2(r.returns),\n          adjustments:n2(r.adjustments),cashRefunded:n2(r.cashRefunded)", "BAL.set(k,{sales:n2(r.sales),paid:n2(r.paid),returns:n2(r.returns),\n          adjustments:0,cashRefunded:n2(r.cashRefunded)"),
      replaceOnce("    b.adjustments=n2(b.adjustments+adjNet(a)); });", "    /* mutation: adjustments ignored */ });")) },
  // M6/M377 (1.3.6 survivor fix): a duplicated invoice row is refused by EVERY
  // layer at once — b1ValidateBackup (id, document number, financier code),
  // the staged pre-write checks in importText (number, reversal, id), the
  // book check (duplicate id / duplicate reversal naming) and the staged
  // atomic write itself (duplicate key in the transaction). Removing only
  // the id layers left the number layers refusing the C8 file by name, so
  // the guard passed and the mutation survived. The compose below removes
  // ALL of them; the staged-write dedupe (last wins) is what a backend
  // that trusts a repeated key would do. NOTE: REPOINTED_123 also carries
  // M6/M377 keys — this later override wins, so this is the effective one.
  "M6": { transform: compose(
      replaceOnce("      const k=String(r.id); if(seen.has(k)) err('معرّف مكرر ('+k+') في '+st); seen.add(k);", "      const k=String(r.id); seen.add(k); /* mutation: duplicate ids allowed (validator) */"),
      replaceOnce("      else { const n=r.num; const key=r.kind==='reversal'?('rev:'+String(r.reversalOf==null?n:r.reversalOf)):String(n); if(nums.has(key)) err('رقم مستند مكرر ('+n+') في '+st); nums.add(key); }", "      else { const n=r.num; const key=r.kind==='reversal'?('rev:'+String(r.reversalOf==null?n:r.reversalOf)):String(n); nums.add(key); } /* mutation: duplicate numbers allowed (validator) */"),
      replaceOnce("    if(c){ if(finCodes.has(c)) err('كود ممول مكرر: '+c); finCodes.add(c); } });", "    if(c){ finCodes.add(c); } }); /* mutation: duplicate financier codes allowed (validator) */"),
      replaceOnce("        if(seenNum.has(n)) throw new Error('الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "        /* mutation: duplicate numbers allowed (staged check) */"),
      replaceOnce("          if(seenRevOf.has(k)) throw new Error('الملف يحمل مستندًا عكسيًا مكررًا لنفس الأصل ('+k+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "          /* mutation: duplicate reversals allowed (staged check) */"),
      replaceOnce("        if(seen.has(k)) throw new Error('يوجد معرّف مكرر ('+k+') في بيانات \"'+lbl(st)+'\" — الملف تالف');", "        /* mutation: duplicate ids allowed (staged check) */"),
      replaceOnce("      for(const k of dup) out.push('معرّف مكرر ('+k+') في '+st+' — سجلان بنفس المعرّف يُدمجان في الأسطح، صحّح أحدهما');", "      /* mutation: duplicate ids not named (book check) */"),
      replaceOnce("      if(revCount.get(k)>1)\n        out.push(label+': مستند عكسي مكرر لنفس الأصل ('+String(r.reversalOf)+') — الأصل أُلغي أكثر من مرة، احذف التكرار يدويًا من النسخة');", "      /* mutation: duplicate reversals not named (book check) */"),
      replaceOnce("async function idbAtomic(ops) {\n  _dbWritable();", "async function idbAtomic(ops) {\n  ops=[...new Map(ops.map(o=>[o.store+'|'+String(o.op==='put'?(o.key!==undefined?o.key:o.data.id):o.key),o])).values()]; /* mutation: duplicate keys in the transaction trusted, last wins */\n  _dbWritable();"),
      replaceOnce("async function idbAtomicSingle(ops,label){\n  if(!ops.length) return;", "async function idbAtomicSingle(ops,label){\n  ops=[...new Map(ops.map(o=>[o.store+'|'+String(o.op==='put'?(o.key!==undefined?o.key:o.data.id):o.key),o])).values()]; /* mutation: duplicate keys in the staged write trusted, last wins */\n  if(!ops.length) return;")) },
  // The staged import (idbStage*) bypasses both app transforms below: its
  // ops live in the Rust stage, so row-by-row there is the backend's naive
  // commit (no transaction). Without it H3's failure hook still rolls back
  // and M10 survives (1.3.49).
  "M10": { name: "both atomic writes stop being atomic (row-by-row instead of one transaction, incl. the staged import path)", backendOpts: { atomicMode: 'naive' }, transform: compose(
      replaceOnce("  await invoke('kv_atomic', { ops: rustOps });", "  for (const o of rustOps) { if (o.op === 'put') await invoke('kv_put', { store: o.store, id: o.id, data: o.data }); else await invoke('kv_delete', { store: o.store, id: o.id }); }"),
      replaceOnce("  const token=await invoke('kv_atomic_begin',{});", "  for(const o of ops){ if(o.op==='put') await invoke('kv_put',{store:o.store,id:String(o.key!==undefined?o.key:o.data.id),data:JSON.stringify(o.data)}); else await invoke('kv_delete',{store:o.store,id:String(o.key)}); } _bumpData(ops.map(o=>o.store)); _bookCachePatch(ops); return; /* mutation: row-by-row, no transaction */\n  const token=await invoke('kv_atomic_begin',{});")) },
  "M18": { transform: compose(
      replaceOnce("        if(typeof v!=='string'){ dropped.push(k+' (نوع غير صالح)'); continue; }", "        /* mutation: non-string local values trusted */"),
      replaceOnce("        if(B1_LOCAL_KEYS.includes(k)){", "        if(false){ /* mutation: known-key shape check removed */")) },
  "M28": { name: "the export is recorded as done without checking the streamed finish or the digest shape", transform: compose(
      replaceOnce("    if(!res||Number(res.bytes)!==offset||String(res.sha256||'').toLowerCase()!==sha)", "    if(false) /* mutation: streamed finish not verified at all */"),
      replaceOnce("      if(!/^[0-9a-f]{64}$/.test(sha)){", "      if(false){ /* mutation: hash shape not checked */")) },
  "M42": { name: "an existing backup file is overwritten again (all three no-overwrite guards removed)", rustBreak: ['main', [["    if final_path.exists() {\n        return Err(format!(\"يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}\", filename));\n    }\n", ""], ["    if no_overwrite && final_path.exists() {\n        return Err(format!(\"يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}\", final_path.display()));\n    }\n", ""], ["    if sess.no_overwrite && sess.final_path.exists() {\n        return Err(fail(&sess, format!(\"يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}\", sess.final_path.display())));\n    }\n", ""]]] },
  "M63": { transform: replaceOnce("    const saved=await saveDialogStreamed(filename,payload,null);", "    const saved={path:'x',sha256:'0'.repeat(64)}; /* mutation: no export before delete */") },
  "M64": { transform: replaceOnce("  try{ for(const st of storesToClear) rowsByStore[st]=await _rawRowsStrict(st); }", "  try{ for(const st of storesToClear) rowsByStore[st]=(await idbAll(st)).map(r=>({id:r.id})); } /* mutation: parsed rows only */") },
  "M78": { name: "the last-invoice report shows the auto invoice number instead of the manual one", transform: replaceOnce("_refOf(inv)?esc(_refOf(inv)):'—'", "inv?esc(inv.num):'—'") },
  "M90": { transform: compose(
      replaceOnce("  if(n2(cashRaw)>total) return showAlert('retAlert','ae','❌ المبلغ المسترد نقدًا ('+fmt(n2(cashRaw))+') أكبر من إجمالي المرتجع ('+fmt(total)+') — صحّح الرقم أولاً');", "  /* mutation: cash above the return total allowed */"),
      replaceOnce("  if(n2(cashRaw)>n2(_refundCap))", "  if(false) /* mutation: refund cap removed */"),
      replaceOnce("    if(!isRev&&cash>n2(ret.total)+0.004) problems.push(label+': النقد المردود أكبر من إجمالي المرتجع');", "    /* mutation: consumption cash cap removed */"),
      replaceOnce("    else if(!isRev&&n2(outBefore+cash)>n2(paidCap)+0.004)", "    else if(false) /* mutation: paid cap removed */")) },
  "M102": { transform: replaceOnce("      +'</tbody><tfoot><tr><td>الرصيد الختامي</td><td colspan=\"2\"><b>'+fmt(row.closing)+' جنيه</b> ('+remLabel(row.closing)+')</td></tr></tfoot></table>'", "      +'</tbody><tfoot><tr><td>الرصيد الختامي</td><td colspan=\"2\"><b>'+fmt(row.netSales)+' جنيه</b> ('+remLabel(row.closing)+')</td></tr></tfoot></table>'") },
  "M105": { transform: replaceOnce("      retObj.clientBalanceAfter=n2(acctClientBalanceAsOf(_bookB,clId,date)-retNet(retObj));", "      retObj.clientBalanceAfter=0; /* mutation: zero snapshot */") },
  "M106": { name: "the client rows table adds one pound to every sales cell (the report has no footer total any more)", guard: "every reader of the current balance agrees with clRemain", transform: replaceOnce("    +(show('opening')?'<td>'+fmt(r.opening)+'</td>':'')+'<td>'+fmt(r.sales)+'</td>'", "    +(show('opening')?'<td>'+fmt(r.opening)+'</td>':'')+'<td>'+fmt(n2(r.sales+1))+'</td>'") },
  "M118": { transform: replaceOnce("    +'<td>'+fmt(shown.paid)+'</td><td></td><td><b>'+fmt(shown.comm)+'</b></td></tr></tfoot></table>'", "    +'<td>'+fmt(shown.paid)+'</td><td></td><td><b>'+fmt(n2(shown.comm+1))+'</b></td></tr></tfoot></table>'") },
  "M121": { transform: replaceOnce("  if(typeof window.__printClose==='function') window.__printClose();\n  await rebuildClientBAL(ret.clientId);", "  if(typeof window.__printClose==='function') window.__printClose();\n  /* mutation: balance not rebuilt after return delete */") },
  "M134": { transform: replaceOnce("    +' = ختامي نهاية الفترة: <span id=\"stmClose\">'", "    +' = صافي حركة الفترة: <span id=\"stmClose\">'") },
  "M143": { transform: replaceOnce("<div class=\"fg\"><label>كلمة المرور</label><input inputmode=\"numeric\" class=\"fc\" type=\"password\" id=\"pwGate1\"></div>", "<div class=\"fg\"><label>كلمة المرور الافتراضية: 1234</label><input inputmode=\"numeric\" class=\"fc\" type=\"password\" id=\"pwGate1\"></div>") },
  "M157": { name: "local keys outside the old whitelist neither travel nor restore (owner: everything travels)", guard: "a local key outside the old whitelist survives a round trip through the backup", transform: compose(
      replaceOnce("      data.localState[k]=v; }", "      if(B1_LOCAL_KEYS.includes(k)) data.localState[k]=v; } /* mutation: whitelist only */"),
      replaceOnce("        apply.push([k,v]);", "        if(B1_LOCAL_KEYS.includes(k)) apply.push([k,v]); /* mutation: whitelist only */")) },
  "M168": { transform: replaceOnce("      +(_tc.has('items')?'<td>'+(r.items||[]).map(it=>esc(it.prodName)+' ×'+fmtQty(it.qty)+' ('+({damaged:'إتلاف',sample:'عينة',ok:'سليم'}[acctCondition(it,r)])+')').join('، ')+'</td>':'')", "      +(_tc.has('items')?'<td>'+(r.items||[]).map(it=>it.prodName+' ×'+fmtQty(it.qty)+' ('+({damaged:'إتلاف',sample:'عينة',ok:'سليم'}[acctCondition(it,r)])+')').join('، ')+'</td>':'')") },
  "M187": { transform: replaceOnce("        مستحق متراكم: <b>${fmt(st.accruedTotal!==undefined?st.accruedTotal:accruedBySettle.get(st.id))}</b> جنيه |", "") },
  "M190": { transform: replaceOnce("<div class=\"lbl\">الرصيد السابق</div>", "<div class=\"lbl\">زيادة محتفظ بها</div>") },
  "M266": { transform: replaceOnce("  document.getElementById('rMonthOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">التقرير الشهري الإجمالي — '+periodTxt(from,to)+'</div>'", "  document.getElementById('rMonthOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">التقرير الشهري الإجمالي — '+periodTxt(from,to)+'</div>'\n    +'<div>بطاقات الفترة: الافتتاحي + المبيعات − المرتجعات − التحصيلات − التسويات</div>'") },
  "M271": { transform: replaceOnce("    +_clientRowsByDelegate(led.rows,dlId,_repCols('rClOut'))", "    +_clientRowsByDelegate(led.rows.filter(r=>r.closing!==0||r.movement!==0),dlId,_repCols('rClOut'))") },
  "M272": { transform: replaceOnce("  const show=k=>!cols||cols.has(k);", "  const show=k=>(k==='cashRefund'||k==='adjNet')?false:(!cols||cols.has(k)); /* mutation: cash/adjustment columns removed */") },
  "M274": { transform: replaceOnce("  await rebuildClientBAL(inv.clientId);\n  // the print frame that was showing this invoice stays on screen after the delete, over a page whose print\n  // button then refuses a new document. Deleting closes it.\n  if(typeof window.__printClose==='function') window.__printClose();", "  await rebuildClientBAL(inv.clientId);\n  /* mutation: print frame left on screen after delete */") },
  "M278": { transform: replaceOnce("    +(show('retDeducted')?'<th>مرتجعات مخصومة من الرصيد</th>':'')+(show('cashRefund')?'<th>مسترد نقدًا</th>':'')", "    +(show('retDeducted')?'<th>المرتجعات</th>':'')+(show('cashRefund')?'<th>مسترد نقدًا</th>':'')") },
  "M335": { transform: replaceOnce("      +'<td>'+fmt(r.debit)+'</td><td>'+(r.lastInvoice?dTxt(r.lastInvoice):'—')+'</td><td>'+r.overdueAge+'</td><td>'+dTxt(r.lastActivity)+'</td></tr>').join('')", "      +'<td>'+fmt(r.debit)+'</td><td>—</td><td>'+r.overdueAge+'</td><td>'+dTxt(r.lastActivity)+'</td></tr>').join('')") },
  "M337": { transform: replaceOnce("      +'<td>'+dTxt(r.date)+'</td><td>'+esc(clientName(r.clientId))+'</td>'", "      +'<td>'+String(r.date).replace(/^(\\d{4})-(\\d{2})-(\\d{2})$/,'$3-$2-$1')+'</td><td>'+esc(clientName(r.clientId))+'</td>'") },
  // M377: same all-layers compose as M6 above (validator id/number/code,
  // staged number/reversal/id, book-check naming, staged-write duplicate
  // key) — the document-number defect must not be masked by any other
  // duplicate-rejection layer still standing. Later override wins over
  // the REPOINTED_123 M377 key.
  "M377": { transform: compose(
      replaceOnce("      const k=String(r.id); if(seen.has(k)) err('معرّف مكرر ('+k+') في '+st); seen.add(k);", "      const k=String(r.id); seen.add(k); /* mutation: duplicate ids allowed (validator) */"),
      replaceOnce("      else { const n=r.num; const key=r.kind==='reversal'?('rev:'+String(r.reversalOf==null?n:r.reversalOf)):String(n); if(nums.has(key)) err('رقم مستند مكرر ('+n+') في '+st); nums.add(key); }", "      else { const n=r.num; const key=r.kind==='reversal'?('rev:'+String(r.reversalOf==null?n:r.reversalOf)):String(n); nums.add(key); } /* mutation: duplicate numbers allowed (validator) */"),
      replaceOnce("    if(c){ if(finCodes.has(c)) err('كود ممول مكرر: '+c); finCodes.add(c); } });", "    if(c){ finCodes.add(c); } }); /* mutation: duplicate financier codes allowed (validator) */"),
      replaceOnce("        if(seenNum.has(n)) throw new Error('الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "        /* mutation: duplicate numbers allowed (staged check) */"),
      replaceOnce("          if(seenRevOf.has(k)) throw new Error('الملف يحمل مستندًا عكسيًا مكررًا لنفس الأصل ('+k+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "          /* mutation: duplicate reversals allowed (staged check) */"),
      replaceOnce("        if(seen.has(k)) throw new Error('يوجد معرّف مكرر ('+k+') في بيانات \"'+lbl(st)+'\" — الملف تالف');", "        /* mutation: duplicate ids allowed (staged check) */"),
      replaceOnce("      for(const k of dup) out.push('معرّف مكرر ('+k+') في '+st+' — سجلان بنفس المعرّف يُدمجان في الأسطح، صحّح أحدهما');", "      /* mutation: duplicate ids not named (book check) */"),
      replaceOnce("      if(revCount.get(k)>1)\n        out.push(label+': مستند عكسي مكرر لنفس الأصل ('+String(r.reversalOf)+') — الأصل أُلغي أكثر من مرة، احذف التكرار يدويًا من النسخة');", "      /* mutation: duplicate reversals not named (book check) */"),
      replaceOnce("async function idbAtomic(ops) {\n  _dbWritable();", "async function idbAtomic(ops) {\n  ops=[...new Map(ops.map(o=>[o.store+'|'+String(o.op==='put'?(o.key!==undefined?o.key:o.data.id):o.key),o])).values()]; /* mutation: duplicate keys in the transaction trusted, last wins */\n  _dbWritable();"),
      replaceOnce("async function idbAtomicSingle(ops,label){\n  if(!ops.length) return;", "async function idbAtomicSingle(ops,label){\n  ops=[...new Map(ops.map(o=>[o.store+'|'+String(o.op==='put'?(o.key!==undefined?o.key:o.data.id):o.key),o])).values()]; /* mutation: duplicate keys in the staged write trusted, last wins */\n  if(!ops.length) return;")) },
  "M403": { transform: replaceOnce("async function genPerfRep(){\n  // note14 (owner 2026-12-24): تقييم الأداء opens with NO password — no pwGuard here.", "async function genPerfRep(){\n  if(!pwGuard(genPerfRep)) return; /* mutation: password gate returns */\n  // note14 (owner 2026-12-24): تقييم الأداء opens with NO password — no pwGuard here.") },
  "MR6": { transform: compose(
      replaceOnce("            else if(!isRev&&n2(beforeL+q)>n2(line.qty)+0.0004){", "            else if(false){ /* mutation: invoice-line cap removed, product cap only */"),
      replaceOnce("            if(!isRev&&n2(b2+q)>n2(lx.qty)+0.0004){ _lineCapNamed.add(acctKey(it.prodId));", "            if(false){ _lineCapNamed.add(acctKey(it.prodId)); /* mutation: invoice-line cap removed */")) },
  "MR8": { transform: compose(
      replaceOnce("  if(n2(cashRaw)>total) return showAlert('retAlert','ae','❌ المبلغ المسترد نقدًا ('+fmt(n2(cashRaw))+') أكبر من إجمالي المرتجع ('+fmt(total)+') — صحّح الرقم أولاً');", "  /* mutation: cash above the return total allowed */"),
      replaceOnce("  if(n2(cashRaw)>n2(_refundCap))", "  if(false) /* mutation: refund cap removed */"),
      replaceOnce("    if(!isRev&&cash>n2(ret.total)+0.004) problems.push(label+': النقد المردود أكبر من إجمالي المرتجع');", "    /* mutation: consumption cash cap removed */"),
      replaceOnce("    else if(!isRev&&n2(outBefore+cash)>n2(paidCap)+0.004)", "    else if(false) /* mutation: paid cap removed */")) },
  "MR9": { transform: compose(
      replaceOnce("  if(_above.length||(_candidate&&_candidate._priceProbs)){ if(!_above.length) _above.push(..._candidate._priceProbs);", "  if(false){ /* mutation: no written reason asked */"),
      replaceOnce("      priceExceptionReason: _priceReason||'',", "      priceExceptionReason: 'سبب', /* mutation: reason invented */")) },
  "MR69": { name: "the delegates sheet labels its commission column as the client balance again", transform: replaceOnce("    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد</th><th>نسبة العمولة</th><th>عمولة المندوب</th></tr></thead><tbody>'", "    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد</th><th>نسبة العمولة</th><th>الرصيد القائم (المتبقي)</th></tr></thead><tbody>'") },
  // _ledgerCards is stubbed to '' (filler removed), so its title argument is
  // invisible: repointed to the daily report's visible title, the only
  // daily-specific label left; ST5 asserts it and bans «الرصيد القائم».
  "MR70": { name: "the daily report labels its period figures as the client balance again", guard: "the daily and monthly reports carry their own titles and never label the period figure «الرصيد القائم»", transform: replaceOnce("  document.getElementById('rDailyOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">التقرير اليومي — '+dTxt(date)+'</div>'", "  document.getElementById('rDailyOut').innerHTML='<div style=\"font-weight:700;margin-bottom:8px\">الرصيد القائم — '+dTxt(date)+'</div>'") },
  "MR72": { transform: compose(
      replaceOnce("    const route=src.route?String(src.route)", "    const route=false?String(src.route)"),
      replaceOnce("    const {did,fb}=over||attr(doc); const r=ensure(did); const d=isoDate(doc.date); if(!d) return;\n    const route=(over&&over.route)||(doc.route?String(doc.route):((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط'));", "    const {did,fb}=over||attr(doc); const r=ensure(did); const d=isoDate(doc.date); if(!d) return;\n    const route=((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط'); /* mutation: client route today */"),
      replaceOnce("    const {did}=over||attr(doc); const r=ensure(did);\n    const route=(over&&over.route)||(doc.route?String(doc.route):((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط'));", "    const {did}=over||attr(doc); const r=ensure(did);\n    const route=((clients.get(acctKey(doc.clientId))||{}).route||'بلا خط'); /* mutation: client route today */")) },
  "MR74": { transform: replaceOnce("      const retained=keptCap>=0?Math.max(0,Math.min(n2(collected-cash),n2(keptCap+_overExcess)))\n        :Math.min(0,Math.max(n2(collected-cash),keptCap));", "      const retained=keptCap>=0?Math.max(0,Math.min(collected,n2(keptCap+_overExcess+cash)))\n        :Math.min(0,Math.max(collected,keptCap)); /* mutation: cash refunded never subtracted */") },
  "MR75": { transform: compose(
      replaceOnce("        let rate=part.rate;", "        let rate=null; /* mutation: stored rate ignored */"),
      replaceOnce("        if(rate===null&&part.src==='inv'&&n2(colRateAmt.get(k)||0)>0)", "        if(false) /* mutation: collection rate ignored too */")) },
  "MR76": { name: "the delegates sheet drops the commission column label", transform: replaceOnce("    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد</th><th>نسبة العمولة</th><th>عمولة المندوب</th></tr></thead><tbody>'", "    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد</th><th>نسبة العمولة</th></tr></thead><tbody>'") },
  "MR83": { transform: replaceOnce("    +_clientRowsTable(led.rows,true,_repCols('rBalOut'))", "    +_clientRowsTable(led.rows.filter(r=>r.closing!==0||r.movement!==0),true,_repCols('rBalOut'))") },
  "MR84": { name: "the client rows table prints gross adjustment movement in the net-adjustments column", transform: replaceOnce("        +(show('adjNet')?'<td>'+fmt(r.adjNet)+'</td>':'')+'<td><b>'+fmt(r.closing)+'</b> ('+remLabel(r.closing)+')</td></tr>';", "        +(show('adjNet')?'<td>'+fmt(n2((r.adjIncrease||0)+(r.adjDeduct||0)))+'</td>':'')+'<td><b>'+fmt(r.closing)+'</b> ('+remLabel(r.closing)+')</td></tr>';") },
  // _ledgerCards(row) on the client card is stubbed to '' (filler removed),
  // so zeroing its adjustments was invisible: repointed to the visible
  // تسويات صافية cell ST14 now reads (all optional columns ticked there).
  "MR88": { name: "the balance explanation drops the adjustments again, so the balance cannot be explained", guard: "the header shows the 30 adjustment and a 270 balance", transform: replaceOnce("        +(show('adjNet')?'<td>'+fmt(r.adjNet)+'</td>':'')+'<td><b>'+fmt(r.closing)+'</b> ('+remLabel(r.closing)+')</td></tr>';", "        +(show('adjNet')?'<td>'+fmt(0)+'</td>':'')+'<td><b>'+fmt(r.closing)+'</b> ('+remLabel(r.closing)+')</td></tr>';") },
  "MR89": { transform: replaceOnce("  const rets=(book.returns||[]).filter(r=>acctSameId(r.clientId,clId))\n    .sort((a,b)=>acctDocSort(b,a));", "  const rets=(book.returns||[]).filter(r=>acctSameId(r.clientId,clId)); /* mutation: storage order */") },
};
for (const [id, patch] of Object.entries(REPOINTED_136)) {
  const m = MUTATIONS.find(x => x.id === id);
  if (!m) throw new Error('REPOINTED_136: no such mutation ' + id);
  for (const k of ['transform','rustBreak','licenseBreak','fileBreak','policyBreak']) delete m[k];
  Object.assign(m, patch);
}
// ── held 1.3.48 mutation-anchor repair (2027-01-01, NO version) ─────────────
// Verifier found 389/422 anchors, 33 broken: bands A–E changed code
// (appConfirm, adjNet unknown-kind, BAL fold, VAL_TOL, paidNet, stmDid,
// hypothetical one-total, hard_link publish, rawCount paging, …) without
// repointing anchors. Each entry below repoints the SAME defect to the
// current equivalent guard; none retired. قاعدة اليقين: anchors-only is
// not proof — every one of the 33 was run (--only=…) and must KILL its
// guard case while the untouched control PASSes (see anchors.md).
const _dupAllLayers148 = () => compose(
  replaceOnce("      if(seen.has(k)) err('معرّف مكرر ('+String(r.id)+') في '+st); seen.add(k);", "      seen.add(k); /* mutation: duplicate ids allowed (validator) */"),
  replaceOnce("      else { const n=r.num; const key=r.kind==='reversal'?('rev:'+String(r.reversalOf==null?n:r.reversalOf)):String(n); if(nums.has(key)) err('رقم مستند مكرر ('+n+') في '+st); nums.add(key); } // note47: reversal shares original num by design; duplicate = same original twice", "      else { const n=r.num; const key=r.kind==='reversal'?('rev:'+String(r.reversalOf==null?n:r.reversalOf)):String(n); nums.add(key); } /* mutation: duplicate numbers allowed (validator) */"),
  replaceOnce("    if(c){ if(finCodes.has(c)) err('كود ممول مكرر: '+c); finCodes.add(c); } });", "    if(c){ finCodes.add(c); } }); /* mutation: duplicate financier codes allowed (validator) */"),
  replaceOnce("        if(seenNum.has(n)){ const _m='الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء';", "        if(false){ const _m='mutation: duplicate numbers allowed (staged check)';"),
  replaceOnce("          if(seenRevOf.has(k)){ const _m='الملف يحمل مستندًا عكسيًا مكررًا لنفس الأصل ('+k+') في '+st+' — تم رفض الملف ولم يتغيّر شيء';", "          if(false){ const _m='mutation: duplicate reversals allowed (staged check)';"),
  replaceOnce("        if(seen.has(k)) throw new Error('يوجد معرّف مكرر ('+k+') في بيانات \"'+lbl(st)+'\" — الملف تالف');", "        /* mutation: duplicate ids allowed (staged check) */"),
  replaceOnce("          if(seenRev.has(k)) out.add('الملف يحمل مستندًا عكسيًا مكررًا لنفس الأصل ('+k+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "          /* mutation: duplicate reversals not named (own-export check) */"),
  replaceOnce("        if(seen.has(n)) out.add('الملف يحمل رقم مستند مكرر ('+n+') في '+st+' — تم رفض الملف ولم يتغيّر شيء');", "        /* mutation: duplicate numbers not named (own-export check) */"),
  replaceOnce("      for(const k of dup) out.push('معرّف مكرر ('+k+') في '+st+' — سجلان بنفس المعرّف يُدمجان في الأسطح، صحّح أحدهما');", "      /* mutation: duplicate ids not named (book check) */"),
  replaceOnce("      if(revCount.get(k)>1)\n        out.push(label+': مستند عكسي مكرر لنفس الأصل ('+String(r.reversalOf)+') — الأصل أُلغي أكثر من مرة، احذف التكرار يدويًا من النسخة');", "      /* mutation: duplicate reversals not named (book check) */"),
  replaceOnce("async function idbAtomic(ops) {\n  _dbWritable();", "async function idbAtomic(ops) {\n  ops=[...new Map(ops.map(o=>[o.store+'|'+String(o.op==='put'?(o.key!==undefined?o.key:o.data.id):o.key),o])).values()]; /* mutation: duplicate keys in the transaction trusted, last wins */\n  _dbWritable();"),
  replaceOnce("async function idbAtomicSingle(ops,label){\n  if(!ops.length) return;", "async function idbAtomicSingle(ops,label){\n  ops=[...new Map(ops.map(o=>[o.store+'|'+String(o.op==='put'?(o.key!==undefined?o.key:o.data.id):o.key),o])).values()]; /* mutation: duplicate keys in the staged write trusted, last wins */\n  if(!ops.length) return;"));
const REPOINTED_148 = {
  // BAL is now folded from SQL totals (foldBalanceTotals) or the fallback scan
  "M5": { name: "balance rebuild ignores customer adjustments (SQL fold and fallback alike)", transform: compose(
      replaceOnce("function foldBalanceTotals(rows){\n  const out=new Map();\n  const fields=['sales','paid','returns','adjustments','cashRefunded','opening'];", "function foldBalanceTotals(rows){\n  const out=new Map();\n  const fields=['sales','paid','returns','cashRefunded','opening']; /* mutation: adjustments dropped from the fold */"),
      replaceOnce("    b.adjustments=n2(b.adjustments+adjNet(a)); });", "    /* mutation: adjustments ignored (fallback) */ });")) },
  "M6": { transform: _dupAllLayers148() },
  // paged raw read: rawCount replaces raw.length; the streaming writer's
  // recount (seen vs expectCount) is a third layer and must go too, or it
  // refuses the backup and M21 survives (1.3.49)
  "M21": { transform: compose(
      replaceOnce("  if(expectCount!==undefined&&seen!==expectCount)", "  if(false) /* mutation: streaming recount removed */"),
      replaceOnce("      if(typeof n==='number'&&n!==rawCount)\n        throw new Error('مخزن «'+st+'» فيه '+n+' صف لكن القراءة رجّعت '+rawCount+' — أُوقف بناء النسخة بدل نسخة ناقصة');", "      if(false) throw new Error('mutation: store count cross-check removed');"),
      replaceOnce("      if(raw>0 && counts[st]===0) badCounts.push(st+' (قراءة فاضية — '+raw+' صف في القاعدة)');", "      if(false) badCounts.push(st+' (mutation: empty-read check removed)');"),
      replaceOnce("    if(badCounts.length) throw new Error('لم تُكتب النسخة: قراءة المخازن غير متطابقة — '+badCounts.join('، ')", "    if(false) throw new Error('mutation: count check removed — '+badCounts.join('، ')")) },
  // RK26: publish is hard_link now; removing the two exists() early guards
  // alone leaves the atomic guarantee standing, so rename (overwrite) too
  "M42": { name: "an existing backup file is overwritten again (both exists guards removed, publish renames over it)", rustBreak: ['main', [
      ["    if final_path.exists() {\n        return Err(format!(\"يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}\", filename));\n    }\n", ""],
      ["    if no_overwrite && final_path.exists() {\n        return Err(format!(\"يوجد ملف بنفس الاسم — لم يُكتب فوقه: {}\", final_path.display()));\n    }\n", ""],
      ["    match std::fs::hard_link(tmp, final_path) {", "    match std::fs::rename(tmp, final_path) { /* mutation: publish overwrites */"]]] },
  "M66": { transform: replaceOnce("    const _restoreDraft=await appConfirm('📋 توجد مسودة فاتورة غير محفوظة من: '+when+'\\n\\nهل تريد استعادتها إلى شاشة الفاتورة؟');", "    const _restoreDraft=true; /* mutation: draft restored without asking */") },
  // adjNet gained the RK06 unknown-kind guard; both ledger branches are
  // now identical, so that branch pair is replaceAll (exactly the two)
  "M91": { transform: compose(
      replaceOnce("function adjNet(a){ const v=n2(a&&a.amount); if(!a) return 0;\n  // RK06: legacy adjustment with unknown kind is preserved unknown — it moves\n  // no balance (0) until the owner classifies it; deduct is never invented.\n  if(a.legacyKindUnknown||!['deduct','increase','discount','reversal'].includes(String(a.kind||''))) return 0;\n  if(a.kind==='reversal') return a.reversalOrigKind==='increase'?n2(-v):(a.reversalOrigKind==='deduct'||a.reversalOrigKind==='discount'?v:0);\n  return a.kind==='increase' ? n2(-v) : v; }", "function adjNet(a){ return n2(a&&a.amount); } /* mutation: direction ignored */"),
      replaceOnce("    const delta=n2(-adjNet(a)); // discount -, increase + (reversals signed)", "    const delta=n2(-n2(a.amount));"),
      replaceOnce("  const adjIncrease= n2(adjustments.filter(_adjInc).reduce((s,a)=>s+n2(a.amount),0));", "  const adjIncrease=0;"),
      replaceAll("    if(a.kind==='increase'||(a.kind==='reversal'&&a.reversalOrigKind==='increase')){ r.adjIncrease=n2(r.adjIncrease+n2(a.amount)); r.adjIncCount++; }\n    else if(['deduct','discount','reversal'].includes(String(a.kind||''))){ r.adjDeduct=n2(r.adjDeduct+n2(a.amount)); r.adjDeductCount++; } // RK06 unknown kind moves no balance\n    return n2(-adjNet(a)); }));", "    r.adjDeduct=n2(r.adjDeduct+n2(a.amount)); r.adjDeductCount++;\n    return n2(-adjNet(a)); }));")) },
  // RK06/D06 superseded T22: unknown kind moves NO balance (named), it is
  // neither deduct nor increase. T22 now asserts that; the defect is
  // inventing an increase for it.
  "M95": { name: "a missing/unknown direction reads as an increase again (RK06 unknown invented)", guard: "an old row with no direction moves no balance until classified", transform: replaceOnce("  if(a.legacyKindUnknown||!['deduct','increase','discount','reversal'].includes(String(a.kind||''))) return 0;", "  if(a.legacyKindUnknown||!['deduct','increase','discount','reversal'].includes(String(a.kind||''))) return n2(-v); /* mutation: unknown kind invented as increase */") },
  "M100": { transform: replaceOnce("      }else{\n        rows+=sline(dTxt(d.date),_manualNo(d.manualInvoiceRef),_stmDocLabel('return',d),\n          '—','—','—','—',n2(-retNet(d)));", "      }else{\n        rows+=sline(dTxt(d.date),_manualNo(d.manualInvoiceRef),_stmDocLabel('return',d),\n          '—','—','—','—',0); /* mutation: no-line return posts nothing */") },
  "M102": { transform: replaceOnce("      +'</tbody><tfoot><tr><td>الرصيد الختامي'+(stmDid!==null?' (منسوب للمندوب)':'')+'</td><td colspan=\"2\"><b>'+fmt(row.closing)+' جنيه</b> ('+remLabel(row.closing)+')</td></tr></tfoot></table>'", "      +'</tbody><tfoot><tr><td>الرصيد الختامي'+(stmDid!==null?' (منسوب للمندوب)':'')+'</td><td colspan=\"2\"><b>'+fmt(row.netSales)+' جنيه</b> ('+remLabel(row.closing)+')</td></tr></tfoot></table>'") },
  "M118": { transform: replaceOnce("    +'<td>'+fmt(shown.paidNet)+'</td><td></td><td><b>'+fmt(shown.comm)+'</b></td></tr></tfoot></table>'", "    +'<td>'+fmt(shown.paidNet)+'</td><td></td><td><b>'+fmt(n2(shown.comm+1))+'</b></td></tr></tfoot></table>'") },
  // client-ledger apply() gained isFrozen; M133 counts in-period too,
  // M217 drops the opening entirely — same current line, opposite defects
  "M133": { transform: replaceOnce("    if(from&&d<from){ const delta=fn(r,true,isFrozen); r.opening=n2(r.opening+delta);", "    if(from){ const delta=fn(r,true,isFrozen); r.opening=n2(r.opening+delta); /* mutation: opening counts in-period movements too */") },
  "M134": { transform: replaceOnce("    +' = ختامي نهاية الفترة'+(stmDid!==null?' (منسوب للمندوب)':'')+': <span id=\"stmClose\">'", "    +' = صافي حركة الفترة: <span id=\"stmClose\">'") },
  "M143": { transform: replaceOnce("    <div class=\"fg\"><label>كلمة المرور</label><input class=\"fc\" type=\"password\" id=\"pwGate1\"></div>", "    <div class=\"fg\"><label>كلمة المرور الافتراضية: 1234</label><input class=\"fc\" type=\"password\" id=\"pwGate1\"></div>") },
  "M151": { transform: replaceOnce("      if(typeof n==='number'&&n!==rawCount)", "      if(false) /* mutation: completeness assertion removed */") },
  "M179": { transform: replaceOnce("  const unpaid=n2(accruedTotal-s.totalProfitPaid);\n  if(!await appConfirm(", "  const unpaid=n2(accruedTotal-n2(finTxOf(finId).filter(t=>t.type==='profit_paid'&&(!periodFrom||t.date>=periodFrom)&&(!periodTo||t.date<=periodTo)).reduce((a,t)=>a+n2(t.amount),0)));\n  if(!await appConfirm(") },
  "M217": { name: "the period ledger drops the opening position, so the same client reads a different balance for every date range typed", transform: replaceOnce("    if(from&&d<from){ const delta=fn(r,true,isFrozen); r.opening=n2(r.opening+delta);", "    if(false){ const delta=fn(r,true,isFrozen); r.opening=n2(r.opening+delta); /* mutation: opening dropped */") },
  // PDF11 one-total: the hypothetical line is gone; the clamp itself is
  // the guard T103 now reads (applied % printed, final total follows it)
  "M238": { name: "the discount clamp is removed, so 150% is applied and printed as typed", guard: "150% is applied as 100% and the page prints the applied 100%", transform: replaceOnce("  disc=Math.min(100,Math.max(0,disc));", "  /* mutation: discount percentage not clamped */") },
  "M257": { transform: compose(
      replaceOnce("    if(conflictingInvoices.length){", "    if(false){"),
      replaceOnce("      if(net===null||sum===null||n2(net)!==n2(sum-disc))\n        conflictingInvoices.push({id:String(inv.id),num:inv.num,net,sum:sum===null?null:n2(sum-disc),", "      if(false)\n        conflictingInvoices.push({id:String(inv.id),num:inv.num,net,sum:sum===null?null:n2(sum-disc),"),
      replaceOnce("    if(_validation.errors.length) throw new Error('رُفض الملف ولم يتغيّر شيء:\\n'+_validation.errors.slice(0,12).join('\\n'));", "    if(false) throw new Error('رُفض الملف ولم يتغيّر شيء');")) },
  "M290": { transform: replaceOnce("      if(_dup && !await appConfirm(", "      if(false && _dup && !await appConfirm(") },
  // localDayStr is defined twice (identical); breaking one copy leaves
  // the other standing, so both copies are broken
  "M375": { transform: replaceAll("function localDayStr(d){ const x=d||new Date(); const p=n=>String(n).padStart(2,'0'); return x.getFullYear()+'-'+p(x.getMonth()+1)+'-'+p(x.getDate()); }", "function localDayStr(d){ const x=d||new Date(); return x.toISOString().slice(0,10); } /* mutation: UTC day key */") },
  "M377": { transform: _dupAllLayers148() },
  "M402": { transform: replaceOnce("<td style=\"color:${remCls(_rem)}\" title=\"متبقي الفاتورة الآن: التحصيلات والمرتجعات والتسويات تُخصَّص على الأقدم أولًا (FIFO)\">${fmt(_rem)}</td>", "<td style=\"color:${remCls(clRemain(i.clientId))}\" title=\"الرصيد التراكمي\">${fmt(clRemain(i.clientId))}</td>") },
  "MR2": { transform: compose(
      replaceOnce("        else if(!String(ret.exceptionReason||'').trim())\n          problems.push(label+': صنف '+pid+' لم يُبع لهذا العميل بلا سبب استثناء مكتوب');", "        else if(false)\n          problems.push(label+': صنف '+pid+' لم يُبع لهذا العميل بلا سبب استثناء مكتوب');"),
      replaceOnce("  if(_neverSold.length&&!_excReason){", "  if(false){ /* mutation: never-sold needs no reason */")) },
  "MR3": { transform: compose(
      replaceOnce("        else if(n2(before+val)>n2(cap)+VAL_TOL)\n          problems.push((ret.legacyReturn?'حجر مرتجع قديم: ':'')+label+': بنود بلا كود تراكميًا '", "        else if(false)\n          problems.push((ret.legacyReturn?'حجر مرتجع قديم: ':'')+label+': بنود بلا كود تراكميًا '"),
      replaceOnce("    if(!it.prodId&&!_keptRetLines.has(_ix)) return showAlert('retAlert','ae','❌ اختر الصنف من القائمة — «'+it.prodName+'» بلا صنف مسجّل في صفحة الأصناف');", "    /* mutation: no-code line accepted */")) },
  "MR16": { transform: replaceOnce("    +_splitRow('الإجمالي النهائي:',fmt(hypothetical),'#14532d','#ffffff','1.35rem')", "    +_splitRow('الإجمالي النهائي:',fmt(n2(hypothetical+1)),'#14532d','#ffffff','1.35rem')") },
  "MR41": { transform: replaceOnce("        if(!lineNamed&&n2(beforeV+val)>n2(sold.val)+VAL_TOL)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '+sold.val+'، وقيمة المرتجع التراكمية '+n2(beforeV+val));", "        if(false)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '+sold.val+'، وقيمة المرتجع التراكمية '+n2(beforeV+val));") },
  "MR42": { transform: replaceOnce("        if(!lineNamed&&n2(beforeV+val)>n2(sold.val)+VAL_TOL)", "        if(false) /* mutation: unlinked value cap removed */") },
  "MR43": { transform: replaceOnce("        if(!lineNamed&&n2(beforeV+val)>n2(sold.val)+VAL_TOL)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '", "        if(false)\n          problems.push(label+': صنف '+pid+' — قيمة المبيع '") },
  "MR53": { transform: compose(
      replaceOnce("  if(_cl&&_cl.blacklisted) return showToast('🚫 عميل مجمّد — لا تُحذف فاتورته حتى يُفكّ تجميده');", "  /* mutation: frozen guard removed */"),
      replaceOnce("  if(!await appConfirm(_msg)) return;", "  if(false) return; /* mutation: delete confirmation removed */")) },
  "MR67": { transform: replaceOnce("      totalDue:n2(n2(finPrincipalAt(finId, periodTo||td()))+n2(accruedTotal-n2(finTxOf(finId).filter(t=>t.type==='profit_paid' && isoDate(t.date)&&isoDate(t.date)<=isoDate(periodTo||td())).reduce((a,t)=>a+n2(t.amount),0)))),", "      totalDue:n2(s.balance+unpaid), /* mutation: today balance added to a past period */") },
  "MR69": { name: "the delegates sheet labels its commission column as the client balance again", transform: replaceOnce("    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد الصافي</th><th>نسبة العمولة</th><th>عمولة المندوب</th></tr></thead><tbody>'", "    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد الصافي</th><th>نسبة العمولة</th><th>الرصيد القائم (المتبقي)</th></tr></thead><tbody>'") },
  "MR76": { name: "the delegates sheet drops the commission column label", transform: replaceOnce("    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد الصافي</th><th>نسبة العمولة</th><th>عمولة المندوب</th></tr></thead><tbody>'", "    +'<table><thead><tr><th>المندوب</th><th>إجمالي المبيعات</th><th>إجمالي المرتجعات</th><th>إجمالي المسدد الصافي</th><th>نسبة العمولة</th><th>العمولة</th></tr></thead><tbody>'") },
  "MR83": { transform: replaceOnce("    +_clientRowsTable(led.rows,true,_repCols('rBalOut'),dlId!==null?'ختامي منسوب للمندوب':'ختامي')", "    +_clientRowsTable(led.rows.filter(r=>r.closing!==0||r.movement!==0),true,_repCols('rBalOut'),dlId!==null?'ختامي منسوب للمندوب':'ختامي')") },
  // CI230/M354-M356: the picker path parses chunked (importData -> b1ParseBackupChunked);
  // breaking only b1ParseBackupText left the real path refusing correctly, so the mutation
  // survived. Break BOTH parse paths: a corrupt file falls back to an empty valid backup.
  // C2 is the empty file now: importData refuses size 0 by name before any
  // parse, so that guard must break too or M354 survives (1.3.49)
  "M354": { transform: compose(
      replaceOnce("  const file=event.target.files[0]; if(!file)return; if(file.size===0){ showToast('❌ الملف فارغ — لا توجد بيانات لاستيرادها، ولم يتغيّر شيء'); event.target.value=''; return; }", "  const file=event.target.files[0]; if(!file)return; /* mutation: empty file no longer refused at the picker */"),
      replaceOnce("    throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')", "    return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')"),
      replaceOnce("  }catch(e){ throw b1ChunkedParseError(e); }", "  }catch(e){ return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; } /* mutation: corrupt file falls back to an empty backup (chunked path) */")) },
  "M355": { transform: compose(
      replaceOnce("    throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')", "    return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')"),
      replaceOnce("  }catch(e){ throw b1ChunkedParseError(e); }", "  }catch(e){ return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; } /* mutation: truncated file falls back to an empty backup (chunked path) */")) },
  "M356": { transform: compose(
      replaceOnce("    throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')", "    return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; throw new Error((cut?'الملف مقطوع وغير مكتمل':'الملف تالف أو ليس JSON صالحًا')"),
      replaceOnce("  }catch(e){ throw b1ChunkedParseError(e); }", "  }catch(e){ return {app:BACKUP_APP,version:BACKUP_FORMAT_VERSION}; } /* mutation: binary garbage falls back to an empty backup (chunked path) */")) },
};
for (const [id, patch] of Object.entries(REPOINTED_148)) {
  const m = MUTATIONS.find(x => x.id === id);
  if (!m) throw new Error('REPOINTED_148: no such mutation ' + id);
  for (const k of ['transform','rustBreak','licenseBreak','fileBreak','policyBreak']) delete m[k];
  Object.assign(m, patch);
}
async function runCase(caseId, html, backendOpts = {}, runOpts = {}) {
  const c = CASES.find(x => x.id === caseId);
  if (!c) throw new Error('no such case ' + caseId);
  const sc = c.scenario || {};
  // a case that pins a backend option in its own scenario would override the mutation,
  // so such a mutation drops the case's backend block instead
  const scBackend = runOpts.dropBackend ? {} : (sc.backend || {});
  const ctx = makeCtx({ appDir: runOpts.appDir || APP_DIR, workRoot: WORK, html });
  try {
    const r = await ctx.scenario('mut-' + caseId + '-' + Math.random().toString(36).slice(2, 7),
      { html, ...sc, backend: { ...backendOpts, ...scBackend } },
      async sctx => ({ checks: sctx.checks, extra: await c.run(sctx) || {} }));
    const failed = r.checks.filter(x => !x.ok);
    return { status: failed.length ? 'FAIL' : 'PASS', failed: failed.map(f => f.name + ' [' + f.detail + ']') };
  } catch (e) {
    return { status: 'ERROR', failed: [String(e && e.message || e)] };
  }
}

// ── the runner ─────────────────────────────────────────────────────────────
// Six rules this file follows, all of them learned from a record that lied:
//   1. every mutation in the run produces a row, whatever happens to it (try/catch per mutation);
//   2. a row count that does not equal the mutation count fails the run;
//   3. the record is written after every row, so an aborted sweep leaves a partial record that says so;
//   4. FAIL (the case ran and named a failing check) is the only kill; ERROR, ANCHOR_THREW and
//      UNPARSEABLE are their own verdicts and are never counted as teeth;
//   5. a mutated file is parsed before the case runs, so a broken replacement string cannot score;
//   6. the version comes from the tree under test and the counts come from the run, not from typing.
// --only=M1,M2 runs just those mutations; --tag=half1 writes mutations.half1.* so a split sweep
// leaves a record per half. Neither writes the canonical mutations.csv.
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ONLY = args.only ? String(args.only).split(',').map(x => x.trim().toUpperCase()) : null;
// 1.3.1 CI timeout fix: the full sweep in one job exceeded the 150-minute
// job timeout (cases green, sweep cut). --shard=i/n runs a deterministic
// interleaved slice (index % n === i) so CI runs n shards in parallel and
// merge-mutations.mjs proves the union is every live mutation exactly once.
const SHARD = (() => {
  if (!args.shard) return null;
  const mm = String(args.shard).match(/^(\d+)\/(\d+)$/);
  if (!mm) { console.error('bad --shard, want i/n: ' + args.shard); process.exit(2); }
  const i = Number(mm[1]), n = Number(mm[2]);
  if (!(n >= 1 && i >= 0 && i < n)) { console.error('bad --shard range: ' + args.shard); process.exit(2); }
  return { i, n };
})();
// A run of one or two mutations is a probe, not a sweep: it gets its own file name so it can
// never overwrite the canonical record (on a copy it did, taking 119 rows down to 1).
const TAG = args.tag ? String(args.tag).replace(/[^a-z0-9_-]/gi, '')
          : (SHARD ? 'shard-' + SHARD.i
          : (args.only ? 'only-' + String(args.only).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) : null));
const _parkedTargets = new Set(CASES.filter(c => c.parkedSkip).map(c => c.id));
const _liveMutations = MUTATIONS.filter(m => !_parkedTargets.has(m.target));
if (_liveMutations.length !== MUTATIONS.length) console.log('parked-target mutations excluded by name: ' + MUTATIONS.filter(m => _parkedTargets.has(m.target)).map(m => m.id + '->' + m.target).join(', '));
let list = ONLY ? _liveMutations.filter(m => ONLY.includes(String(m.id).toUpperCase())) : _liveMutations;
if (SHARD) list = list.filter((m, ix) => ix % SHARD.n === SHARD.i);
const EXPECTED_ROWS = list.length;
// 1.3.6 preventive: --anchors-only proves every live mutation anchor still
// matches the shipped tree exactly once (and mutated inline script parses)
// in seconds, before any case runs. CI runs this first; a stale anchor can
// never again surface as 100+ MISS rows after an hour of shards.
if (args['anchors-only']) {
  const bad = [];
  for (const m of list) {
    try {
      if (m.policyBreak) policyVariant(m.id, m.policyBreak[0], m.policyBreak[1]);
      else if (m.fileBreak) appVariant(m.fileBreak[0], m.fileBreak[1], m.fileBreak[2]);
      else if (m.licenseBreak) licenseWith(m.licenseBreak[0], m.licenseBreak[1]);
      else if (m.rustBreak) rustVariant(m.id, m.rustBreak[0], m.rustBreak[1], m.rustBreak[2]);
      else if (m.transform) { const h = htmlWith(m.transform); const pp = parseProblem(h); if (pp) bad.push(m.id + ': ' + pp); }
    } catch (e) { bad.push(m.id + ': ' + String((e && e.message) || e)); }
  }
  if (bad.length) { console.error('ANCHORS BROKEN ' + bad.length + '/' + list.length + '\n' + bad.join('\n')); process.exit(1); }
  console.log('anchors OK: ' + list.length + ' live mutations, every anchor matches exactly once and parses');
  process.exit(0);
}
const treeVersion = (indexText.match(/const APP_VERSION = '([0-9.]+)';/) || [])[1] || 'unknown';
// The tree's identity, not the path it happened to live at: name@version#sha256(index.html).
// A record that says /downloads/... cannot be tied to the archive a reader actually holds, and
// the features team's own record carries this form — so the merged record now speaks one language.
const TREE = path.basename(APP_DIR) + '@' + treeVersion + '#' +
  crypto.createHash('sha256').update(indexText).digest('hex').slice(0, 8);
// CI230: the tree hash covers index.html only. A row measured before a case or
// mutation definition changed is stale even on the same tree, so resume also
// keys on a fingerprint of this file + the case/backend libraries.
const SWEEP = (() => {
  const h = crypto.createHash('sha256');
  const files = [fileURLToPath(import.meta.url),
    ...fs.readdirSync(path.join(HERE, 'lib')).filter(n => /^(cases.*|backend)\.mjs$/.test(n)).sort()
      .map(n => path.join(HERE, 'lib', n))];
  for (const f of files) h.update(fs.readFileSync(f));
  return h.digest('hex').slice(0, 16);
})();
// Resumable chunks: a chunk cut by the shell limit costs that chunk, not the run. The part file is written
// after every row (rule 3), so re-running the same command skips the rows already recorded there.
// CI230 root: a prior row counts ONLY if it was measured on THIS tree (same version + index
// hash) and belongs to THIS run's list. A stale record left in results/ (an older tree, or ids
// that interleaving has since moved to another shard) used to be carried unfiltered: its kills
// were credited without running, and the row count overshot EXPECTED_ROWS so the shard exited 1
// with every mutation "killed". Stale rows are now dropped by name and re-run.
const _priorRows = [];
if (TAG) {
  const partPath = path.join(OUT, 'mutations.' + TAG + '.json');
  if (fs.existsSync(partPath)) {
    let prior = [];
    try { prior = JSON.parse(fs.readFileSync(partPath, 'utf8').replace(/\r\n/g,'\n')); } catch (e) { prior = []; }
    if (Array.isArray(prior) && prior.length) {
      const wantIds = new Set(list.map(m => String(m.id)));
      const seenIds = new Set();
      for (const r of prior) {
        if (!r || !r.id || seenIds.has(String(r.id))) continue;
        if (!wantIds.has(String(r.id)) || r.tree !== TREE || r.version !== treeVersion || r.sweep !== SWEEP) continue;
        seenIds.add(String(r.id));
        _priorRows.push(r);
      }
      const dropped = prior.length - _priorRows.length;
      if (dropped) console.log(`resume ${TAG}: dropped ${dropped} stale row(s) from ${path.basename(partPath)} (other tree/version or not in this run) — they will be re-run, never credited`);
      if (_priorRows.length) {
        const before = list.length;
        list = list.filter(m => !seenIds.has(String(m.id)));
        console.log(`resuming ${TAG}: ${before - list.length} of ${before} rows already in ${path.basename(partPath)}, ${list.length} to run`);
      }
    }
  }
}
const missing = ONLY ? ONLY.filter(id => !MUTATIONS.some(m => m.id === id)) : [];
if (missing.length) console.error('no such mutation: ' + missing.join(', '));

function parseProblem(html) {
  const blocks = [...String(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let n = 0;
  for (const b of blocks) {
    const attrs = b[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (/type\s*=\s*["']text\/plain["']/i.test(attrs)) continue;
    n++;
    // vm.Script compiles it as a classic script, which is what the page runs: new Function
    // would compile it as a function body and let a top-level `return` through, and jsdom does not.
    try { new vm.Script(b[2], { filename: 'inline-script-' + n + '.js' }); }
    catch (e) { return `inline script ${n} does not parse: ${String((e && e.message) || e)}`; }
  }
  return n ? null : 'no inline script found to parse';
}
async function moduleProblem(file) {
  try { await import(pathToFileURL(file).href + '?t=' + Date.now()); return null; }
  catch (e) {
    if (e instanceof SyntaxError) return 'module does not parse: ' + String(e.message || e);
    return null;   // failing at import for any other reason is not a syntax problem
  }
}

const sfx = TAG ? '.' + TAG : '';
if (args.only && !args.tag) console.log('probe run: writing mutations.' + TAG + '.* — the canonical record is untouched');
const CSV_PATH = path.join(OUT, 'mutations' + sfx + '.csv');
const JSON_PATH = path.join(OUT, 'mutations' + sfx + '.json');
const META_PATH = path.join(OUT, 'mutations' + sfx + '.meta.json');
const meta = {
  started_at: new Date().toISOString(), finished_at: null, tree: TREE, version: treeVersion, sweep: SWEEP,
  mutations_defined: MUTATIONS.length, mutations_in_run: EXPECTED_ROWS, only: ONLY, tag: TAG,
  shard: SHARD, excluded_parked: MUTATIONS.filter(m => _parkedTargets.has(m.target)).map(m => m.id),
  partial: !!ONLY || !!SHARD, rows_written: 0, complete: false, killed: 0, verdicts: {},
  note: 'written row by row; complete:false means this file is a partial record, not a finished sweep',
};
const rows = [];
// Resume: the validated prior rows (this tree, this run's ids — see _priorRows above) are
// carried into this run, so re-running a cut chunk rewrites the same record plus the new rows
// instead of replacing it with an empty one. (The first cut of this feature lost three rows
// exactly that way - caught by running it twice before believing it.)
rows.push(..._priorRows);
const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
function writeRecord() {
  const counts = {};
  for (const r of rows) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
  meta.verdicts = counts;
  meta.rows_written = rows.length;
  meta.killed = rows.filter(r => r.ok).length;
  const csv = ['mutation,what_was_broken,guard_case,guard_meaning,guard_result_with_defect,guard_result_without_defect,verdict,named_failing_checks,tree_version,tree']
    .concat(rows.map(r => [r.id, esc(r.name), r.target, esc(r.guard), r.verdict, r.control_status,
      r.ok ? 'guard has teeth' : (r.verdict === 'FAIL' ? 'GUARD DID NOT CATCH IT (control failed too)' : 'NOT A KILL: ' + r.verdict),
      esc((r.failures || []).join(' | ')), esc(r.version || ''), esc(r.tree || '')].join(',')));
  fs.writeFileSync(CSV_PATH, '\ufeff' + csv.join('\n') + '\n');
  fs.writeFileSync(JSON_PATH, JSON.stringify(rows, null, 2));
  fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2));
}

const _controlCache = new Map();
for (const m of list) {
  let mutated;
  try {
    if (m.policyBreak) {
      const p = policyVariant(m.id, m.policyBreak[0], m.policyBreak[1]);
      const mp = await moduleProblem(p);
      if (mp) mutated = { status: 'UNPARSEABLE', failed: [], detail: mp };
      else {
        process.env.POLICY_MODULE = p;
        mutated = await runCase(m.target, htmlWith(null), {}, { dropBackend: !!m.dropBackend });
        delete process.env.POLICY_MODULE;
      }
    } else if (m.fileBreak) {
      const [file, from, to] = m.fileBreak;
      let dir = null;
      try { dir = appVariant(file, from, to); }
      catch (e) { mutated = { status: 'ANCHOR_THREW', failed: [], detail: String((e && e.message) || e) }; }
      if (!mutated) mutated = await runCase(m.target, htmlWith(null), {}, { appDir: dir });
    } else if (m.licenseBreak) {
      let lic = null;
      try { lic = licenseWith(m.licenseBreak[0], m.licenseBreak[1]); }
      catch (e) { mutated = { status: 'ANCHOR_THREW', failed: [], detail: String((e && e.message) || e) }; }
      if (!mutated) mutated = await runCase(m.target, htmlWith(null, lic), m.backendOpts || {}, { dropBackend: !!m.dropBackend });
    } else if (m.rustBreak) {
      const [file, from, to] = m.rustBreak;
      const v = rustVariant(m.id, file, from, to);
      if (file === 'cargo') process.env.RUST_CARGO = v;
      else if (file === 'readme') process.env.RUST_README = v;
      else process.env.RUST_MAIN = v;
      mutated = await runCase(m.target, htmlWith(null), {});
      delete process.env.RUST_MAIN;
      delete process.env.RUST_CARGO;
      delete process.env.RUST_README;
    } else {
      let html = null;
      try { html = htmlWith(m.transform); }
      catch (e) { mutated = { status: 'ANCHOR_THREW', failed: [], detail: String((e && e.message) || e) }; }
      if (!mutated) {
        const pp = parseProblem(html);
        mutated = pp ? { status: 'UNPARSEABLE', failed: [], detail: pp }
                     : await runCase(m.target, html, m.backendOpts || {}, { dropBackend: !!m.dropBackend });
      }
    }
  } catch (e) {
    mutated = { status: 'ERROR', failed: [], detail: 'the mutation itself threw: ' + String((e && e.message) || e) };
  }
  let control;
  // Control cache per target: the untouched-tree run is identical for every
  // mutation guarding the same case, so CI pays for it once per target.
  if (_controlCache.has(m.target)) control = _controlCache.get(m.target);
  else {
    try { control = await runCase(m.target, htmlWith(null), {}); }
    catch (e) { control = { status: 'ERROR', failed: [], detail: String((e && e.message) || e) }; }
    _controlCache.set(m.target, control);
  }
  const verdict = mutated.status;
  // a kill: the case ran, at least one named check failed, and the untouched tree passes
  const ok = verdict === 'FAIL' && control.status === 'PASS' && (mutated.failed || []).length > 0;
  const row = { id: m.id, name: m.name, target: m.target, guard: m.guard, verdict, ok, version: treeVersion, tree: TREE, sweep: SWEEP,
    failures: mutated.failed || [], detail: mutated.detail || '',
    control_status: control.status, control_failures: control.failed || [] };
  rows.push(row);
  console.log(`${ok ? 'KILL' : 'MISS'} ${String(m.id).padEnd(5)} ${verdict.padEnd(12)} control=${control.status} guard=${m.target}  ${m.name}`);
  if (verdict === 'UNPARSEABLE' || verdict === 'ANCHOR_THREW') console.log('     ' + row.detail.slice(0, 300));
  else if (ok) console.log('     caught by: ' + row.failures.join(' ; ').slice(0, 300));
  else console.log('     ' + ((row.failures.join(' ; ') || row.detail || '(the case passed: no failing check)').slice(0, 300)));
  writeRecord();
}

meta.finished_at = new Date().toISOString();
meta.complete = rows.length === EXPECTED_ROWS && (!ONLY || ONLY.length === MUTATIONS.length);
writeRecord();

// CSV rows, counted as records and not as lines: a mutation name can contain a newline,
// and a naive line count then reports a false mismatch (it did, on half1 of this very sweep).
function csvRecordCount(txt) {
  const t = String(txt).replace(/^\uFEFF/, '');
  let n = 0, q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '"') { if (q && t[i + 1] === '"') i++; else q = !q; }
    else if (ch === '\n' && !q) n++;
  }
  return n - 1;   // minus the header
}
const csvLines = csvRecordCount(fs.readFileSync(CSV_PATH, 'utf8').replace(/\r\n/g,'\n'));
if (rows.length !== EXPECTED_ROWS) {
  console.error(`❌ the sweep wrote ${rows.length} rows for ${EXPECTED_ROWS} mutations — the record is PARTIAL`);
  process.exitCode = 1;
} else if (csvLines !== rows.length) {
  console.error(`❌ the CSV holds ${csvLines} rows for ${rows.length} mutations`);
  process.exitCode = 1;
}
if (missing.length) process.exitCode = 1;
if (!rows.every(r => r.ok)) process.exitCode = 1;
const notKills = rows.filter(r => !r.ok);
console.log(`\n${rows.filter(r => r.ok).length}/${rows.length} killed (defined ${MUTATIONS.length}, this run ${EXPECTED_ROWS}, in the part ${rows.length}), record ${meta.complete ? 'COMPLETE' : 'PARTIAL'} v${treeVersion}: ${CSV_PATH}`);
if (notKills.length) console.log('not kills: ' + notKills.map(r => r.id + '=' + r.verdict).join(', '));

// 1.3.1: exit explicitly — hundreds of jsdom windows leave app timers
// (announcement/backup intervals) that can hold the process (and the CI
// job) open long after the record is written. The record is already on disk.
process.exit(process.exitCode || 0);
