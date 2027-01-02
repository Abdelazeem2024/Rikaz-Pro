// rikaz218 held: dashboard 3D tilt+glow (owner choice #5). قاعدة اليقين:
// behavioral run of the shipped segment + negative controls.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(process.env.RIKAZ218_INDEX||path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
const css=seg('/*RK218-CSS-START*/','/*RK218-CSS-END*/');
const js=seg('/*RK218-TILT-START*/','/*RK218-TILT-END*/');

function fakeEl(rect){
  const el={_cls:new Set(),_vars:{},_rect:rect,
    classList:{add:c=>el._cls.add(c),remove:c=>el._cls.delete(c),contains:c=>el._cls.has(c)},
    style:{setProperty:(k,v)=>{el._vars[k]=v;},removeProperty:k=>{delete el._vars[k];}},
    getBoundingClientRect:()=>el._rect,
    closest:sel=>(sel==='.sc,.qb'?el:null),
    contains:n=>n===el||!!(n&&n.__child)};
  return el;
}
function run({reduced=false,fine=true,contains=true}={}){
  const listeners={};
  const page={addEventListener:(t,f)=>{listeners[t]=f;},contains:()=>contains};
  const win={matchMedia:q=>({matches:q.includes('reduced-motion')?reduced:fine})};
  const doc={getElementById:id=>id==='page-dashboard'?page:null};
  new Function('window','document',js)(win,doc);
  return {win,listeners};
}

test('vars: center flat, corners max 10deg toward cursor, clamped',()=>{
  const {win}=run(); const v=win.rkDashTiltVars; const r={left:100,top:50,width:200,height:100};
  assert.deepEqual(v(r,200,100),{'--rx':'0.00deg','--ry':'0.00deg','--gx':'50.0%','--gy':'50.0%'});
  assert.deepEqual(v(r,300,50),{'--rx':'10.00deg','--ry':'10.00deg','--gx':'100.0%','--gy':'0.0%'});
  assert.deepEqual(v(r,100,150),{'--rx':'-10.00deg','--ry':'-10.00deg','--gx':'0.0%','--gy':'100.0%'});
  // far outside clamps, never exceeds max tilt
  assert.deepEqual(v(r,9999,-9999),{'--rx':'10.00deg','--ry':'10.00deg','--gx':'100.0%','--gy':'0.0%'});
  // zero-size rect never NaN
  assert.deepEqual(v({left:0,top:0,width:0,height:0},5,5),
    {'--rx':'0.00deg','--ry':'0.00deg','--gx':'50.0%','--gy':'50.0%'});
});

test('pointermove tilts card + glow vars; pointerout resets; child move keeps',()=>{
  const {listeners}=run();
  const el=fakeEl({left:0,top:0,width:200,height:100});
  listeners.pointermove({pointerType:'mouse',target:el,clientX:160,clientY:20});
  assert.equal(el._vars['--ry'],'6.00deg'); assert.equal(el._vars['--rx'],'6.00deg');
  assert.equal(el._vars['--gx'],'80.0%'); assert.equal(el._vars['--gy'],'20.0%');
  assert.ok(el.classList.contains('rk-tilt-on'));
  // moving onto a child of the same card must not reset
  listeners.pointerout({target:el,relatedTarget:{nodeType:1,__child:true}});
  assert.ok(el.classList.contains('rk-tilt-on'));
  // leaving the card resets everything
  listeners.pointerout({target:el,relatedTarget:null});
  assert.ok(!el.classList.contains('rk-tilt-on'));
  assert.deepEqual(el._vars,{});
});

test('touch pointer and non-card targets are ignored',()=>{
  const {listeners}=run();
  const el=fakeEl({left:0,top:0,width:200,height:100});
  listeners.pointermove({pointerType:'touch',target:el,clientX:160,clientY:20});
  assert.deepEqual(el._vars,{}); assert.ok(!el.classList.contains('rk-tilt-on'));
  listeners.pointermove({pointerType:'pen',target:el,clientX:160,clientY:20});
  assert.equal(el._vars['--gx'],'80.0%'); assert.ok(el.classList.contains('rk-tilt-on'));
  const other={closest:()=>null};
  const before={...el._vars};
  listeners.pointermove({pointerType:'mouse',target:other,clientX:10,clientY:10});
  assert.deepEqual(el._vars,before);
});

test('reduced-motion: listener still registers (owner 2027-01-02); coarse-primary hybrid still registers (mouse-only handler)',()=>{
  assert.deepEqual(Object.keys(run({reduced:true}).listeners).sort(),['pointermove','pointerout']);
  assert.deepEqual(Object.keys(run({fine:false}).listeners).sort(),['pointermove','pointerout']);
  assert.deepEqual(Object.keys(run().listeners).sort(),['pointermove','pointerout']);
});

test('CSS scoped to dashboard only; glow never eats clicks; reduced-motion off',()=>{
  assert.match(css,/#page-dashboard \.sc:hover/);
  assert.match(css,/#page-dashboard \.qb:hover/);
  assert.match(css,/perspective\(700px\) rotateX\(var\(--rx,0deg\)\) rotateY\(var\(--ry,0deg\)\)/);
  assert.match(css,/radial-gradient\(240px circle at var\(--gx,50%\) var\(--gy,50%\)/);
  assert.match(css,/pointer-events:none/);
  assert.match(css,/dashboard motion always on/); // owner 2027-01-02
  // the rejected proposal must not leak: no bare .card tilt anywhere in segment
  assert.doesNotMatch(css,/\.card:hover/);
  // negative controls: mutants must fail the same checks
  assert.doesNotMatch(css.replaceAll('pointer-events:none','pointer-events:auto'),/pointer-events:none/);
  assert.doesNotMatch(css.replaceAll('#page-dashboard ',''),/#page-dashboard \.sc:hover/);
});

test('dashboard markup intact: 6 stat cards + 4 shortcuts with click actions',()=>{
  const dash=seg('id="page-dashboard"','id="page-invoice"');
  assert.equal((dash.match(/class="sc /g)||[]).length,6);
  assert.equal((dash.match(/class="qb" data-act-click=/g)||[]).length,4);
  assert.equal((dash.match(/class="si"/g)||[]).length,6);
  assert.equal((dash.match(/class="qi"/g)||[]).length,4);
});

function scopeViolations(cssText){
  const clean=cssText.replace(/\/\*[\s\S]*?\*\//g,'');
  const bad=[];
  for(const m of clean.matchAll(/([^{}]+)\{/g)){
    const head=m[1].trim();
    if(!head||head.startsWith('@media'))continue;
    for(const sel of head.split(',')){
      const t=sel.trim();
      if(t&&!t.startsWith('#page-dashboard ')&&!t.startsWith('#page-reports '))bad.push(t);
    }
  }
  return bad;
}
test('scope class: every selector dashboard-scoped; 4 scope mutants caught',()=>{
  assert.deepEqual(scopeViolations(css),[]);
  assert.ok(scopeViolations(css+'\n.sc:hover{transform:rotate(3deg)}').length>0);
  assert.ok(scopeViolations(css.replace('#page-dashboard .sc:hover .si','.sc:hover .si')).length>0);
  assert.ok(scopeViolations(css.replace('#page-dashboard .qb:hover,','.qb:hover,')).length>0);
  assert.ok(scopeViolations(css.replaceAll('#page-dashboard ','')).length>0);
});
test('card outside dashboard page is ignored (page.contains gate)',()=>{
  const {listeners}=run({contains:false});
  const el=fakeEl({left:0,top:0,width:200,height:100});
  listeners.pointermove({pointerType:'mouse',target:el,clientX:160,clientY:20});
  assert.deepEqual(el._vars,{}); assert.ok(!el.classList.contains('rk-tilt-on'));
});
test('rect cached per hover: transformed rect cannot drift the angle',()=>{
  const {listeners}=run();
  const el=fakeEl({left:0,top:0,width:200,height:100});
  listeners.pointermove({pointerType:'mouse',target:el,clientX:164,clientY:18});
  const first={...el._vars};
  el._rect={left:-6,top:-4,width:212,height:108}; // post-transform rect
  listeners.pointermove({pointerType:'mouse',target:el,clientX:164,clientY:18});
  assert.deepEqual(el._vars,first);
  listeners.pointerout({target:el,relatedTarget:{nodeType:1}});
  assert.deepEqual(el._vars,{});
  // non-Node relatedTarget never throws, treated as leaving
  listeners.pointermove({pointerType:'mouse',target:el,clientX:164,clientY:18});
  listeners.pointerout({target:el,relatedTarget:{}});
  assert.deepEqual(el._vars,{});
});
