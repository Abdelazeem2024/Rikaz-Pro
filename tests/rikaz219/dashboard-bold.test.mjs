// rikaz219 held: dashboard card words + numbers bold (owner 2027-01-01).
// قاعدة اليقين: shipped CSS segment + negative controls; computed weights
// proven by running the program in Chromium (sim screenshot).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(process.env.RIKAZ219_INDEX||path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
const css=seg('/*RK218-CSS-START*/','/*RK218-CSS-END*/');
const WORDS=/#page-dashboard \.sc \.sl,#page-dashboard \.sc \.sv span,#page-dashboard \.qb\{font-weight:800\}/;
const NUM=/#page-dashboard \.sc \.sv\{font-weight:900\}/;

test('labels, units, shortcut words 800; numbers 900; dashboard-scoped',()=>{
  assert.match(css,WORDS);
  assert.match(css,NUM);
  // no unscoped bold leak onto .sl/.sv/.qb elsewhere
  assert.doesNotMatch(css,/(^|\n)\.sl\{[^}]*font-weight/);
  assert.doesNotMatch(css,/(^|\n)\.qb\{[^}]*font-weight/);
});
test('negative controls: removing/weakening bold fails the same checks',()=>{
  assert.doesNotMatch(css.replace('font-weight:800','font-weight:400'),WORDS);
  assert.doesNotMatch(css.replace('#page-dashboard .sc .sv{font-weight:900}','#page-dashboard .sc .sv{font-weight:400}'),NUM);
  assert.doesNotMatch(css.replaceAll('#page-dashboard .sc .sl','.sc .sl'),WORDS);
});
test('no later override in segment: font-weight declarations exactly [800,900]',()=>{
  const decls=s=>[...s.matchAll(/font-weight:(\d+)/g)].map(m=>m[1]);
  assert.deepEqual(decls(css),['800','900']);
  // certainty-agent mutant: same-specificity later rule weakening to 400
  assert.notDeepEqual(decls(css+'\n#page-dashboard .sc .sl,#page-dashboard .qb{font-weight:400}'),['800','900']);
  // dynamic frozen note inside s1 card must not inline-weaken below 800
  assert.match(html,/font-weight:800;margin-top:2px">🚫 شامل مجمّد موسوم/);
  assert.doesNotMatch(html,/font-weight:700;margin-top:2px">🚫 شامل مجمّد موسوم/);
});
test('dashboard markup: 6 labels + 6 values + 4 shortcuts to be bold',()=>{
  const dash=seg('id="page-dashboard"','id="page-invoice"');
  assert.equal((dash.match(/class="sl"/g)||[]).length,6);
  assert.equal((dash.match(/class="sv"/g)||[]).length,6);
  assert.equal((dash.match(/class="qb" data-act-click=/g)||[]).length,4);
});
