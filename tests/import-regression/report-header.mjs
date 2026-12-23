// report-header.mjs — the status line in results/report.md, generated from the run and never typed.
// It reads the version from the tree under test, the case and check counts from summary.json and
// cases.csv, and the mutation counts from mutations.meta.json and mutations.csv, then replaces the
// block between the HEADER markers. A mismatch between those files is written into the line instead
// of being smoothed over.
//   node --no-warnings report-header.mjs [--app=..] [--write]
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  return m ? [m[1], m[2] || true] : [a, true];
}));
const APP = args.app || path.resolve(HERE, '..', '..');
const OUT = args.out || path.join(HERE, 'results');

const indexHtml = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const version = (indexHtml.match(/const APP_VERSION = '([0-9.]+)';/) || [])[1] || 'unknown';

const read = f => fs.existsSync(path.join(OUT, f)) ? fs.readFileSync(path.join(OUT, f), 'utf8').replace(/\r\n/g,'\n') : null;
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
const csvRows = txt => txt == null ? null : csvRecordCount(txt);

const summary = JSON.parse(read('summary.json') || '{}');
const casesCsv = csvRows(read('cases.csv'));
// The merged record has exactly one name. A stale file left beside it is how a reader ends up auditing the
// wrong rows - it happened once with mutations-176-merged.json from an earlier cut, and the header named it.
const strayMerged = fs.readdirSync(OUT).filter(f => /^mutations[-.].*merged.*\.json$/i.test(f));
const earlyBlocking = [];
if (strayMerged.length) earlyBlocking.push('more than one merged-mutation record in results/: ' + strayMerged.join(', '));
const mutMeta = JSON.parse(read('mutations.meta.json') || '{}');
const mutJson = JSON.parse(read('mutations.json') || '[]');
const mutCsv = csvRows(read('mutations.csv'));

// batch 65: the registry and the evidence folder must agree, and the header refuses to be written when
// they do not. A generator that prints a number it cannot account for is how a cut claimed 247 cases while
// the tree registered 251 - the folder had been made to agree with the count instead of the other way round.
const { CASES } = await import('./lib/cases.mjs');
// A parked case is in the tree but not in this set: it has no evidence for this tree, it does not count in the
// case total, and the header names it on its own line. Excluding it here is what makes the count honest rather
// than a number with an exception everyone has to remember.
const parked = CASES.filter(c => c.parked).map(c => String(c.id));
const registered = CASES.filter(c => !c.parked).map(c => String(c.id));
const evidIds = fs.existsSync(path.join(OUT, 'evidence'))
  ? fs.readdirSync(path.join(OUT, 'evidence')).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''))
  : [];
const noEvidence = registered.filter(id => !evidIds.includes(id));
const notRegistered = evidIds.filter(id => !registered.includes(id));

// blocking: the registry and the evidence folder must agree, or nothing is written at all
const blocking = [...earlyBlocking];
if (noEvidence.length) blocking.push(`حالات مسجّلة بلا ملف إثبات (${noEvidence.length}): ${noEvidence.slice(0, 8).join('، ')}`);
if (notRegistered.length) blocking.push(`ملفات إثبات لحالات غير مسجّلة (${notRegistered.length}): ${notRegistered.slice(0, 8).join('، ')}`);
if (summary.cases !== undefined && summary.cases !== registered.length) blocking.push(`الملخص يعدّ ${summary.cases} حالة والسجل يعرف ${registered.length}`);
// a mutation row recorded on another tree is not a measurement of this one: it blocks the header, and the
// message names the rows and the tree they came from
const indexHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(APP,'index.html'))).digest('hex');
const curTree = `${path.basename(APP)}@${version}#${indexHash.slice(0,8)}`;
const validTime=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
const caseEvidence=evidIds.map(id=>({id, record:JSON.parse(read('evidence/'+id+'.json'))}));
if(summary.index_sha256!==indexHash||!validTime(summary.ran_at)) blocking.push('ملخص الحالات لا يخص هذه الشجرة أو بلا وقت تشغيل.');
const badCases=caseEvidence.filter(({id,record})=>record.id!==id||record.index_sha256!==indexHash||!validTime(record.ran_at));
if(badCases.length) blocking.push('ملفات إثبات لا تخص هذه الشجرة أو بلا وقت تشغيل: '+badCases.map(({id,record})=>id+' ('+(record.index_sha256||'بلا بصمة')+')').join('، '));
if(caseEvidence.length&&summary.ran_at!==caseEvidence.map(({record})=>record.ran_at).sort().at(-1))
  blocking.push('وقت الملخص لا يطابق آخر ملف إثبات.');
// Read logical CSV records, including quoted fields with embedded commas or newlines.
function csvFields(input){
  const out=[]; let row=[], field='', quoted=false;
  const text=String(input||'').replace(/^\uFEFF/, '');
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"') {
      if(quoted&&text[i+1]==='"'){ field+='"';i++; } else quoted=!quoted;
    } else if(!quoted&&(c===','||c==='\n')){
      row.push(field.replace(/\r$/, ''));field='';
      if(c==='\n'){out.push(row);row=[];}
    } else field+=c;
  }
  if(field||row.length) out.push([...row,field.replace(/\r$/, '')]);
  return out;
}
const [mutNames=[],...mutFields]=csvFields(read('mutations.csv'));
const csvEntries=mutFields.map(row=>({id:row[mutNames.indexOf('mutation')],tree:row[mutNames.indexOf('tree')]}));
for(const [origin,records] of [['JSON',mutJson],['CSV',csvEntries]]){
  const foreign=records.filter(r=>r.tree!==curTree);
  if(foreign.length) {
    const byTree=new Map();
    for(const row of foreign){const k=row.tree||'(بلا شجرة)';if(!byTree.has(k)) byTree.set(k,[]);byTree.get(k).push(row.id||'?');}
    blocking.push(`طفرات ${origin} لا تخصّ الشجرة ${curTree}: `+[...byTree].map(([tree,ids])=>tree+': '+ids.join('، ')).join(' · '));
  }
}
if(!mutMeta.complete || !mutJson.length || csvEntries.length!==mutJson.length || mutMeta.rows_written!==mutJson.length || mutMeta.version!==version)
  blocking.push('سجل الطفرات لهذه الشجرة غير مكتمل أو لا يطابق ملفاته.');
if (summary.checks !== Object.values(Object.fromEntries(evidIds.map(id=>[id, JSON.parse(read('evidence/'+id+'.json')).checks.length]))).reduce((a,b)=>a+b,0))
  blocking.push('عدد تحققات الملخص لا يطابق مجموع التحققات في ملفات الإثبات.');
const problems = [...blocking];
if (summary.cases !== undefined && casesCsv !== summary.cases) problems.push(`cases.csv holds ${casesCsv} rows, summary says ${summary.cases}`);
if (mutMeta.rows_written !== undefined && mutCsv !== mutMeta.rows_written) problems.push(`mutations.csv holds ${mutCsv} rows, the run wrote ${mutMeta.rows_written}`);
if (mutMeta.mutations_defined !== undefined && mutJson.length !== mutMeta.mutations_defined) problems.push(`the record holds ${mutJson.length} rows for ${mutMeta.mutations_defined} defined mutations`);
if (mutMeta.version && mutMeta.version !== version) problems.push(`سجل الطفرات أُنتج على v${mutMeta.version} وهذه الشجرة v${version}`);

const killed = mutJson.filter(r => r.ok).length;
// the two suites are counted apart: theirs is NS + UP + PW, everything else is the money tree's
const FEATURE_GROUPS = ['NS', 'UP', 'PW'];
const evid = path.join(OUT, 'evidence');
let mineCases = 0, mineChecks = 0, featCases = 0, featChecks = 0;
if (fs.existsSync(evid)) {
  for (const f of fs.readdirSync(evid).filter(f => f.endsWith('.json'))) {
    const r = JSON.parse(fs.readFileSync(path.join(evid, f), 'utf8').replace(/\r\n/g,'\n'));
    const n = (r.checks || []).length;
    if (FEATURE_GROUPS.includes(r.group)) { featCases++; featChecks += n; } else { mineCases++; mineChecks += n; }
  }
}
const mutMine = mutJson.filter(r => (r.suite || 'money') !== 'features');
const mutFeat = mutJson.filter(r => r.suite === 'features');
const line = [
  '<!--HEADER:START-->',
  `- **الحالة الآن (مُولَّدة من التشغيل، لا مكتوبة بيد)**: النسخة **${version}**`
    + ` · حالات شجرة المال: ${mineCases} حالة / ${mineChecks} تحققًا`
    + ` · حالات فريق الميزات (NS, UP, PW): ${featCases} حالة / ${featChecks} تحققًا`
    + ` (ناجحة ${summary.pass ?? '?'}، فاشلة ${summary.fail ?? '?'}، أخطاء ${summary.error ?? '?'})`
    + ` · التحققات **${summary.checks ?? '?'}** (فاشلة ${summary.failed_checks ?? '?'})`
    + ` · الطفرات المسجّلة على شجرة ${mutMeta.version ? 'v' + mutMeta.version : '(غير معروفة)'}: ${mutMine.length} لشجرة المال + ${mutFeat.length} لفريق الميزات = ${mutJson.length} صفًا، ${killed} قتلت`
    + ` · الشجرة \`${path.basename(APP)}@${version}#${crypto.createHash('sha256').update(indexHtml).digest('hex').slice(0,8)}\``,
  problems.length ? `- **تنبيه اتساق (يخصّ سجل الطفرات أعلاه لا حالات هذه الشجرة)**: ${problems.join(' · ')}` : '- **الاتساق**: الملف الحامل للطابع هو `results/mutations.json` (عمود `tree`)، وعدد صفوف CSV يطابق الملخص، وعدد صفوف الطفرات يطابق المعرَّف، وكل ملف إثبات وكل صف طفرة يخصّ الشجرة أعلاه، وعدد حالات السجل يطابق عدد ملفات الإثبات.',
  '- **حالة معروفة الحُمرة، خارج المجموعة بانتظار قرار**: الحالة **R030** (R-030: مسح سجل الترخيص لا يمنح الجهاز فترة تجربة جديدة) **حمراء على هذه الشجرة، 2 من 3 تحققات**: مسح السجل يبدأ فترة تجربة جديدة ويستبدل البصمة. هي ليست حالة تقيس لا شيء، وهي ليست ناجحة: خارج المجموعة لأن قرار البصمة العتادية لم يُتخذ (قرار 17 ديسمبر). العدد من الجهتين: حالات هذه الشجرة **دونها**، والواحدة تجري في مجموعة مرحلة الترخيص.',
  '- **حالات R-071 الثلاث**: **حمراء في المجموعة، لا مؤجَّلة** — كل واحدة تُظهر أن حفظًا في أثناء العمل يكتب نسخة الإعدادات التي بناها قبل التغيير، فالتغيير يُفقد من صفّ التخزين. إصلاح R-071 لم يبدأ بعد.',
  '- **بوابة الأرباح**: عرض التقرير وطباعته يتطلبان فتح الجلسة بكلمة مرور الأرباح.',
  '<!--HEADER:END-->',
].join('\n');

if (args.write && blocking.length) {
  console.error('REFUSED: the header was not written — ' + blocking.join(' · '));
  process.exit(2);
}
if (args.write) {
  const rp = path.join(OUT, 'report.md');
  let md = fs.readFileSync(rp, 'utf8').replace(/\r\n/g,'\n');
  if (md.includes('<!--HEADER:START-->')) {
    md = md.replace(/<!--HEADER:START-->[\s\S]*?<!--HEADER:END-->/, line);
  } else {
    // first time: replace the hand-typed status bullet under "## الحالة الآن"
    const anchor = /- \*\*الهارنس\*\*:.*\n/;
    if (anchor.test(md)) md = md.replace(anchor, line + '\n');
    else md = md.replace(/\n## /, '\n' + line + '\n\n## ');
  }
  md = md.replace(/^تاريخ التشغيل:.*$/m, `تاريخ التشغيل: ${new Date().toISOString().slice(0,10)} · الشجرة: \`${path.basename(APP)}\` (نسخة \`${version} / ${crypto.createHash('sha256').update(indexHtml).digest('hex').slice(0,8)}\`)`);
  fs.writeFileSync(rp, md);
  // the archive's identity card is generated from this same run, so it can never describe an older tree
  // Which harness produced the numbers, not only which product tree. Two archives can carry the same
  // index.html and different runners, and six months later "which archive is the real one" has no answer
  // unless the identity card says what ran.
  const harnessLine = () => {
    const h = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(HERE, f))).digest('hex').slice(0, 12); } catch { return 'missing'; } };
    return ['run.mjs ' + h('run.mjs'), 'sweep.mjs ' + h('sweep.mjs'), 'mutate.mjs ' + h('mutate.mjs'), 'sweep-progress.json ' + h('results/sweep-progress.json')].join(', ');
  };
  const idPath = path.join(APP, 'ARCHIVE-IDENTITY.txt');
  const idLines = [
    'Rikaz Pro - archive identity (generated by tests/import-regression/report-header.mjs --write)',
    'version: ' + version,
    'tree: ' + path.basename(APP) + '@' + version + '#' + crypto.createHash('sha256').update(indexHtml).digest('hex').slice(0, 8),
    'index.html sha256: ' + crypto.createHash('sha256').update(indexHtml).digest('hex'),
    'cases: ' + (summary.cases ?? '?') + ' run, ' + (summary.pass ?? '?') + ' pass, ' + (summary.fail ?? '?') + ' fail, ' + (summary.error ?? '?') + ' error',
    'checks: ' + (summary.checks ?? '?') + ' (' + (summary.failed_checks ?? '?') + ' failed)',
    'mutations: ' + mutMine.length + ' money-tree rows + ' + mutFeat.length + ' feature rows = ' + mutJson.length + ' rows, ' + killed + ' killed, complete ' + String(mutMeta.complete),
    'harness: ' + harnessLine(),
    'source of these numbers: results/report.md header, results/summary.json, results/mutations.json (+ mutations.meta.json, mutations.csv)',
  ];
  fs.writeFileSync(idPath, idLines.join('\n') + '\n');
  console.log('identity written to ARCHIVE-IDENTITY.txt');
}
console.log(line);
if (problems.length) process.exitCode = 1;
