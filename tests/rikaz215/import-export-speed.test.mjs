// rikaz215 held 1.3.48: import/export sheet errors + speed roots.
// قاعدة اليقين: shipped pure core extracted and run, worked numbers,
// negative controls reintroduce defects in-test.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(process.env.RIKAZ215_INDEX||path.join(root,'index.html'),'utf8');
const rust=fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8');
const seg=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const build=src=>new Function(src+';return{b1MoneyRound,b1LineSum,b1HeadCheck,b1DocErrors,b1ValidateBackup,b1Retention,b1ExceptionGate,b1QuarantineReviewRows,b1DedupeQuarantineReview,b1ParseBackupText,b1ChunkedParseError,b1EmailDailyPlan,b1EncErrorKind,b1ApplySecretsGate,b1CsvReportName,b1PlainBackupName};')();
const B=build(seg('/*B1-CORE-START*/','/*B1-CORE-END*/'));

test('half-piastre return: shared rounding accepts owner totals, preserves head',()=>{
  // worked: 2.5 x 435.71 = 1089.275 -> 1089.28 half away from zero
  assert.equal(B.b1MoneyRound(1089.275),1089.28);
  assert.equal(B.b1MoneyRound(-1.005),-1.01);
  const items=[{prodId:1,qty:2.5,price:435.71}];
  const chk=B.b1HeadCheck(1089.28,items,0);
  assert.equal(chk.ok,true); assert.equal(chk.sum,1089.28);
  const w=[]; const errs=B.b1DocErrors('return',{date:'2026-01-01',total:1089.28,items},{warnings:w});
  assert.deepEqual(errs,[]);
  // 0.01 explained by half line = named warning, head unchanged
  const w2=[]; const e2=B.b1DocErrors('return',{date:'2026-01-01',total:1089.27,items},{warnings:w2});
  assert.deepEqual(e2,[]); assert.equal(w2.length,1); assert.match(w2[0],/نصف قرش/);
  // real mismatch still hard error
  const e3=B.b1DocErrors('return',{date:'2026-01-01',total:1000,items},{warnings:[]});
  assert.ok(e3.some(m=>/لا يساوي مجموع بنوده/.test(m)));
  // negative control: raw Math.round disagrees on this class
  assert.equal(Math.round((2.5*435.71)*100)/100,1089.27); // old raw validator
});

test('quarantineReview dedupe: cycles do not grow',()=>{
  let rows=B.b1QuarantineReviewRows({quarantine:{rows:[{store:'invoices',id:1,data:'{"id":1}'}],stores:{}}});
  for(let i=0;i<6;i++){
    const again=B.b1QuarantineReviewRows({quarantine:{rows:[{store:'invoices',id:1,data:'{"id":1}'}],stores:{}}});
    rows=B.b1DedupeQuarantineReview([...rows,...again]);
  }
  assert.equal(rows.length,1);
});

test('retention clamps + email pool',()=>{
  const names=[]; for(let i=1;i<=20;i++) names.push('rikaz_auto_backup_2026-01-'+String(i).padStart(2,'0')+'_120000.json');
  for(let i=1;i<=8;i++) names.push('rikaz_email_backup_2026-01-0'+i+'_120000.json');
  for(let i=1;i<=8;i++) names.push('rikaz_before_import_2026-01-0'+i+'_120000000.json');
  const r=B.b1Retention(names,0,0);
  assert.ok(r.keptAuto>=15); assert.equal(r.keptPre,5); assert.equal(r.keptEmail,5);
  assert.equal(r.deleteEmail.length,3);
  const r2=B.b1Retention(names,5000,5000); assert.ok(r2.keptAuto<=1000);
});

test('exception gate: orphan/duplicate hard even if marked+trusted; rounding legacy accepted',()=>{
  const marked=['invoices رقم 1 يشير لعميل غير موجود في الملف (999)','معرّف مكرر (5) في invoices','تنبيه قديم موسوم'];
  const g=B.b1ExceptionGate(marked,marked,true);
  assert.equal(g.hard.length,2); assert.deepEqual(g.accepted,['تنبيه قديم موسوم']);
  const g2=B.b1ExceptionGate(marked,marked,false); assert.equal(g2.hard.length,3);
});

test('secrets gate, email once/day, enc kinds, names, empty/deep',()=>{
  assert.equal(B.b1ApplySecretsGate(10,true,false,false),false);
  assert.equal(B.b1ApplySecretsGate(7,true,false,true),false);
  assert.equal(B.b1ApplySecretsGate(12,true,false,false),true);
  assert.equal(B.b1ApplySecretsGate(13,false,true,false),true);
  assert.equal(B.b1EmailDailyPlan({lastEmailDailyFailDate:'2027-01-01'},'2027-01-01').action,'failed-today-named');
  assert.equal(B.b1EncErrorKind('الملف مقطوع'),'truncated');
  assert.equal(B.b1EncErrorKind('ترتيب خاطئ'),'reordered');
  assert.match(B.b1CsvReportName('تقرير',new Date(2027,0,1,3,4,5)),/2027-01-01_030405\.csv$/);
  assert.equal(B.b1PlainBackupName('x.json',true),'x_plain.json');
  assert.throws(()=>B.b1ParseBackupText('  '),/فارغ/);
  assert.match(B.b1ChunkedParseError(new Error('تداخل أعمق من الحد المسموح')).message,/متداخل بعمق/);
  assert.doesNotMatch(B.b1ChunkedParseError(new Error('تداخل أعمق من الحد المسموح')).message,/CSV أو تقريرًا، والاستيراد يقبل/);
});

test('validate: v13 absent trash named warning not refusal; huge counter/future close warned',()=>{
  const d={app:'Rikaz Pro',version:13,settings:{closedThrough:'2999-01-01',nextInvNum:99999999},extraStores:{},localState:{}};
  const v=B.b1ValidateBackup(d,{});
  assert.ok(v.warnings.some(m=>/trashInvoices/.test(m)));
  assert.ok(v.warnings.some(m=>/عدّاد/.test(m)));
  assert.ok(v.warnings.some(m=>/مستقبلي/.test(m)));
});

test('rust wiring: async heavy commands, email listable, plain pre-import, tmp cleanup',()=>{
  assert.match(rust,/async fn backup_stat/);
  assert.match(rust,/async fn stream_write_finish/);
  assert.match(rust,/async fn email_send_backup/);
  assert.match(rust,/is_email_backup_name\(name\) \/\/ rikaz215/);
  assert.match(rust,/cleanup_orphan_tmp/);
  assert.match(rust,/doc_amount/);
  // negative control pattern absent in old sync form
  assert.doesNotMatch(rust,/\nfn email_send_backup\(state/);
});
