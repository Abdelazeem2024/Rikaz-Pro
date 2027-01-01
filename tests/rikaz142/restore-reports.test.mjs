import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const rust=fs.readFileSync(new URL('../../src-tauri/src/main.rs',import.meta.url),'utf8');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const core=new Function(seg('/*B67-CORE-START*/','/*B67-CORE-END*/')+';return{licRestorePlan,licMonotonicOk};')();
const DAY=86400000,NOW=Date.UTC(2026,11,27),HW='A'.repeat(32);
const fields=(type,expiry,reissueCount=0)=>({type,expiry,issuedAt:'20250101',reissueCount});
const plan=(devCode,fileCode,devF,fileF)=>core.licRestorePlan(
 {installId:'C'.repeat(32),trialStart:NOW-400*DAY,code:devCode,activatedAt:NOW-DAY,verifiedAt:NOW-DAY,hw:{fingerprint:HW}},
 {trialStart:NOW-400*DAY,code:fileCode,activatedAt:NOW-300*DAY},
 {now:NOW,codeOkHw:true,matchedHw:HW,codeType:'yearly',deviceCodeFields:devF,fileCodeFields:fileF});

test('restore old expired same-device code does not overwrite higher device activation',()=>{
 const p=plan('AGRI2.new.code','AGRI2.old.code',fields('YEAR','20271231'),fields('YEAR','20251231'));
 assert.equal(p.codeDowngrade,true); assert.equal(p.codeApplied,false);
 assert.equal(p.row.code,'AGRI2.new.code'); assert.equal(p.keptDeviceCode,true);
 assert.match(html,/كود الملف منتهٍ أو أقل من تفعيل هذا الجهاز/);
 assert.match(rust,/restore carrying an expired\/lower code/);
});
test('restore higher/equal file code still applies; no device code applies',()=>{
 assert.equal(plan('AGRI2.old.code','AGRI2.new.code',fields('YEAR','20261231'),fields('YEAR','20271231')).codeApplied,true);
 assert.equal(plan('AGRI2.a.code','AGRI2.b.code',fields('YEAR','20271231'),fields('YEAR','20271231')).codeApplied,true);
 assert.equal(plan('AGRI2.perm.code','AGRI2.year.code',fields('PERM','00000000',1),fields('YEAR','20271231',2)).codeApplied,false,'restore strict: reissue does not downgrade');
 assert.equal(plan('','AGRI2.old.code',null,fields('YEAR','20251231')).codeApplied,true,'fresh device');
});
test('import/write/read limit unified at 4GB',()=>{
 assert.match(html,/B1_MAX_FILE_BYTES=4\*1024\*1024\*1024/);
 assert.match(rust,/MAX_STREAM_TOTAL: u64 = 4 \* 1024 \* 1024 \* 1024/);
 assert.doesNotMatch(html,/B1_MAX_FILE_BYTES=2\*1024/);
});
test('monthly summary totals only, detail keeps client names',()=>{
 const monthly=seg('async function genMonthly()','function printMonthlyRep');
 assert.match(monthly,/_monthlyTotalsTable\(led\.total,led\.nonFrozen,dlId\)/);
 assert.match(monthly,/type==='detail'[\s\S]*_clientRowsTable/);
 assert.doesNotMatch(monthly.split("type==='detail'")[1].split('_waMonthlySnap')[1],/_clientRowsTable|_frozenNamed|_orphanNamed/);
 // worked example labels/values are totals, no client row in helper
 const helper=seg('function _monthlyTotalsTable','async function genMonthly');
 for(const x of ['repFiveHtml','افتتاحي','ختامي بدون مجمّد','مجمّد']) assert.ok(helper.includes(x));
 assert.ok(html.includes('إجمالي المبيعات')&&html.includes('القائم'));
 assert.doesNotMatch(helper,/العميل|name/);
});
test('returns blacklist marked and frozen total is period returns included in total',()=>{
 const ret=seg('async function genReturnsRep()','function printReturnsRep');
 assert.match(ret,/🚫 قائمة سوداء/);
 assert.match(ret,/acctReturnAllocations/); // PDF3 allocated rows
 assert.match(ret,/منها مرتجعات عملاء مجمّدين:.*محسوبة في الإجمالي/);
 assert.doesNotMatch(ret,/_frozenNamed\(led,'مرتجعاته في الفترة'\)/);
});
test('statement items ordered summary final = mg after discount + hs',()=>{
 const split=seg('async function genSplitRep()','function printSplitRep');
 const order=['إجمالي المغذي:','نسبة الخصم على المغذي:','إجمالي المغذي بعد الخصم:','الحشري والفطري:','الإجمالي النهائي:'];
 let at=-1; for(const x of order){ const i=split.indexOf(x); assert.ok(i>at,x); at=i; }
 assert.match(split,/hypothetical=n2\(mgAfterDisc\+split\.hs\.net\+split\.untyped\.net/); // PDF11 one total
 assert.match(split,/الإجمالي النهائي:.*hypothetical/);
 assert.match(split,/بلا نوع/); assert.doesNotMatch(split,/خارج الإجمالي النهائي أعلاه/);
 assert.match(split,/text-align:center;font-size:1\.7rem;font-weight:900.*custDisplayName\(cl\.name\)/);
 assert.ok(split.indexOf('custDisplayName(cl.name)')<split.indexOf('إجمالي المغذي:'),'customer name first');
 assert.match(split,/mgDiscAmt=n2\(split\.mg\.net-mgAfterDisc\)/);
 assert.match(split,/خصم المغذي:/);
 for(const c of ['#dcfce7','#ffe4e6','#ccfbf1','#fef3c7','#14532d']) assert.ok(split.includes(c),c);
});
