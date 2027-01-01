// rikaz220 held: golden-glow tasks/reminders button (owner choice 2027-01-01).
// قاعدة اليقين: shipped CSS segment + negative controls; real hover/click/badge
// proven by running the program in Chromium (sim screenshot + CDP probe).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(process.env.RIKAZ220_INDEX||path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
const css=seg('/*RK220 golden-glow','#tasksModal{');

test('metallic gold + glow, scoped to #tasksBtn only, padding/animation kept',()=>{
  assert.match(css,/#tasksBtn\{[^}]*padding:9px 18px[^}]*animation:tasksGlow/);
  assert.match(css,/radial-gradient\(ellipse farthest-corner at right bottom,#fdd832/);
  assert.match(css,/radial-gradient\(ellipse farthest-corner at left top,#fff8d6/);
  assert.match(css,/@keyframes tasksGlow\{0%,100%\{box-shadow:0 0 8px rgba\(247,180,47,\.55\)/);
  assert.match(css,/50%\{box-shadow:0 0 16px rgba\(247,180,47,\.9\),0 0 42px/);
  // every selector in the segment is tasks-scoped: no leak to generic buttons/cards
  const sels=[...css.matchAll(/(^|\n)([^{}@]+)\{/g)].map(m=>m[2].trim()).filter(s=>s&&!s.startsWith('/*'));
  for(const s of sels) assert.ok(s.includes('#tasksBtn')||s.includes('#tasksBadge')||s.startsWith('0%')||s.startsWith('50%'), 'unscoped selector: '+s);
});

test('hover shine+lift, active press, focus ring, reduced motion',()=>{
  assert.match(css,/#tasksBtn:hover\{transform:translateY\(-1px\) scale\(1\.03\);background-position:-60% 0/);
  assert.match(css,/#tasksBtn:hover\{[^}]*drop-shadow\(0 0 14px rgba\(247,180,47,\.75\)\)/);
  assert.match(css,/#tasksBtn:active\{transform:translateY\(0\) scale\(\.98\)/);
  assert.match(css,/#tasksBtn:focus-visible\{outline:2px solid #ffe98a;outline-offset:2px\}/);
  assert.match(css,/@media \(prefers-reduced-motion:reduce\)\{#tasksBtn\{animation:none;transition:none\}#tasksBtn:hover\{transform:none;background-position:120% 0,0 0,0 0;filter:none\}#tasksBtn:active\{transform:none\}\}/);
  // badge inside viewport: top:-2px (was -6px, clipped by screen edge — certainty agent)
  assert.match(css,/#tasksBadge\{position:absolute;top:-2px;left:-6px;z-index:2/);
  assert.doesNotMatch(css,/#tasksBtn\{[^}]*overflow:hidden/);
  // bevel overlay never eats clicks; badge paints above it
  assert.match(css,/#tasksBtn::before\{[^}]*pointer-events:none\}/);
  assert.match(css,/#tasksBadge\{[^}]*z-index:2/);
});

test('readable dark text on gold; markup single button beside bell with badge',()=>{
  assert.match(css,/#tasksBtn\{[^}]*color:#2e2103/);
  assert.equal((html.match(/id="tasksBtn"/g)||[]).length,1);
  assert.match(html,/<button id="tasksBtn" data-fn-click="tasksOpen"[^>]*>📝 مهام وتذكيرات<span id="tasksBadge">0<\/span><\/button>/);
});

// Whole-file scope: a later override anywhere must be caught, not only inside
// the RK220 segment (certainty-agent break: segment-only guard passed mutants).
const violations=src=>{
  const i=src.indexOf('/*RK220 golden-glow'), j=src.indexOf('#tasksModal{',i);
  const segm=src.slice(i,j), out=[];
  const count=(s,sub)=>s.split(sub).length-1;
  if(count(src,'#tasksBtn')!==count(segm,'#tasksBtn')) out.push('tasksBtn rule outside segment');
  if(count(src,'#tasksBadge')!==count(segm,'#tasksBadge')) out.push('tasksBadge rule outside segment');
  if(count(src,'animation:tasksGlow')!==1) out.push('tasksGlow animation leak');
  if(/#tasksBtn\{[^}]*overflow:hidden/.test(src)) out.push('badge clipped by overflow');
  if(!/#tasksBadge\{position:absolute;top:-2px/.test(src)) out.push('badge position moved');
  return out;
};
test('no override/leak anywhere in file; appended mutants are caught',()=>{
  assert.deepEqual(violations(html),[]);
  for(const mutant of [
    '<style>#tasksBtn{background:#111;color:#fff;animation:none}</style>',
    '<style>.btn{background:gold;animation:tasksGlow}</style>',
    '<style>#tasksBtn:focus-visible{outline:none}</style>',
    '<style>#tasksBadge{display:none!important}</style>',
    '<style>#tasksBtn:hover{transform:none}</style>',
  ]) assert.ok(violations(html+mutant).length>0, mutant);
  assert.ok(violations(html.replace('#tasksBtn{position:relative','#tasksBtn{overflow:hidden;position:relative')).length>0);
  assert.ok(violations(html.replace('top:-2px;left:-6px','top:20px;left:-6px')).length>0);
});

test('negative controls: removing glow/hover/scope fails the same checks',()=>{
  assert.doesNotMatch(css.replace('animation:tasksGlow','animation:none'),/#tasksBtn\{[^}]*animation:tasksGlow/);
  assert.doesNotMatch(css.replace('#tasksBtn:hover{transform:translateY(-1px) scale(1.03)','#tasksBtn:hover{transform:none'),/scale\(1\.03\)/);
  assert.doesNotMatch(css.replaceAll('#tasksBtn','.btn'),/#tasksBtn\{[^}]*padding:9px 18px/);
  assert.doesNotMatch(css.replace('pointer-events:none','pointer-events:auto'),/#tasksBtn::before\{[^}]*pointer-events:none\}/);
});
