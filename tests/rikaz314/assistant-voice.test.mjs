import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const m=html.match(/function asstVoicePick[\s\S]*?\n\}/); assert.ok(m,'voice pick present');
const pick=new Function(m[0]+';return asstVoicePick;')();
test('Egyptian female voice preferred',()=>{
  const v=[{name:'Microsoft Naayf',lang:'ar-SA',localService:true},
           {name:'Microsoft Hoda',lang:'ar-EG',localService:true},
           {name:'Microsoft Salma',lang:'ar-EG',localService:true}];
  assert.equal(pick(v).lang,'ar-EG'); assert.match(pick(v).name,/Hoda|Salma/); });
test('Arabic female fallback, non-Arabic ignored',()=>{
  assert.equal(pick([{name:'Zira',lang:'en-US'},{name:'Layla',lang:'ar-JO'}]).name,'Layla');
  assert.equal(pick([{name:'Zira',lang:'en-US'}]),null); });
test('toggle buttons and speech wired',()=>{
  assert.match(html,/id="asstVoiceBtn"[^>]*asstVoiceToggle/);
  assert.match(html,/id="asstQuickVoiceBtn"[^>]*asstVoiceToggle/);
  assert.match(html,/speechSynthesis\.speak/); assert.match(html,/rikazAsstVoice/); });
