import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const core=new Function(seg('/*PRINT-CORE-START*/','/*PRINT-CORE-END*/')
  +';return{prStampApplies,prStampText,prStampHtml,prCopiesHtml};')();
const NOW=new Date(2026,11,27,20,8,59); // local: 2026-12-27 20:08

test('stamp text is print date + time, local, zero-padded',()=>{
  assert.equal(core.prStampText(NOW),'تاريخ الطباعة: 2026-12-27 — الساعة: 20:08');
  assert.equal(core.prStampText(new Date(2027,0,3,4,5)),'تاريخ الطباعة: 2027-01-03 — الساعة: 04:05');
  assert.match(core.prStampText(new Date('junk')),/^تاريخ الطباعة: \d{4}-\d{2}-\d{2} — الساعة: \d{2}:\d{2}$/);
});
test('only reports/statements get the stamp; invoice/return keep own date',()=>{
  for(const k of ['report','statement']) assert.equal(core.prStampApplies(k),true,k);
  for(const k of ['invoice','return','custody','',undefined]) assert.equal(core.prStampApplies(k),false,String(k));
  assert.match(core.prStampHtml('report','<p>x</p>',NOW),/pr-print-stamp.*2026-12-27.*20:08/);
  assert.match(core.prStampHtml('statement','<p>x</p>',NOW),/pr-print-stamp/);
  assert.equal(core.prStampHtml('invoice','<p>x</p>',NOW),'');
  assert.equal(core.prStampHtml('return','<p>x</p>',NOW),'');
});
test('no duplicates: already-stamped body never gets a second stamp',()=>{
  const once=core.prStampHtml('report','<p>x</p>',NOW)+'<p>x</p>';
  assert.equal(core.prStampHtml('report',once,NOW),'');
  assert.equal(core.prStampHtml('statement','<div>تاريخ الطباعة: 2026-01-01</div>',NOW),'');
  // copies: exactly one stamp per copy, not two in one copy
  const two=core.prCopiesHtml(once,2);
  assert.equal(two.split('pr-print-stamp').length-1,2);
});
test('central path: prOpen freezes stamp once, openPrintWin delegates, no bypass',()=>{
  const prOpen=seg('function prOpen(job){','function printAcctSummary');
  assert.match(prOpen,/const stampHtml=prStampHtml\(kind,bodyHtml,new Date\(\)\)/);
  assert.ok(prOpen.indexOf('stampHtml=prStampHtml')<prOpen.indexOf('const render='),'frozen outside render');
  assert.equal(prOpen.split('prStampHtml(').length-1,1,'computed once');
  assert.match(prOpen,/prCopiesHtml\(headHtml\+stampHtml\+bodyHtml\+prFootHtml\(all\),cfg\.copies\)/);
  assert.match(html,/function openPrintWin\(html,kind,title\)\{\s*prOpen\(\{kind:kind\|\|'report'/);
  // the only .print() in the app is the preview iframe inside prOpen
  assert.equal(html.split('.print()').length-1,1);
  assert.match(prOpen,/iframe\.contentWindow\.print\(\)/);
  // every report/statement print entry goes through the central kinds
  // 16 mentions = definition + comment + 14 call sites, all kind 'report'
  // (13 same-line + printAcctSummary multi-line); statements call prOpen directly
  assert.equal(html.split('openPrintWin(').length-1,16);
  assert.equal((html.match(/,'report',/g)||[]).length>=13,true);
  assert.ok(!/openPrintWin\([^;]*?'(invoice|return)'/.test(html));
  assert.ok(!/prOpen\(\{kind:'(invoice|return)'[^}]*stamp/.test(html));
});
test('screen/PDF/WhatsApp same stamp: preview CSS + waPdfMake header, deduped',()=>{
  assert.match(html,/\.pr-print-stamp\{text-align:center/);
  const wa=seg('async function waPdfMake(snap,outId){','function waShareReport');
  assert.match(wa,/const stampText=prStampText\(new Date\(\)\)/);
  assert.equal(wa.split('prStampText(').length-1,1,'computed once per PDF');
  assert.match(wa,/stampShown=!blocks\.some\([\s\S]*?تاريخ الطباعة/,'deduped vs body blocks');
  assert.match(wa,/if\(first&&stampShown\)\{[\s\S]*?ctx\.fillText\(stampText/,'first page header only');
  // generators/screen DOM do not stamp themselves (would go stale + duplicate)
  assert.equal(html.split('تاريخ الطباعة').length-1,5,
    'label only in prStampText, prStampHtml LTR line, dedupe checks (print+wa)');
});
