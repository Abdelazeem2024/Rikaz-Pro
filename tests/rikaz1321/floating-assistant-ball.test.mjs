// Rikaz 1.3.21 — floating animated assistant ball on every page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

test('ball exists once inside #app with design 10 astronaut robot', () => {
  assert.equal((html.match(/id="asstBall"/g) || []).length, 1);
  assert.match(html, /<button id="asstBall"[^>]*aria-label="المساعد الذكي"[^>]*><span aria-hidden="true"><svg[^>]*aria-label="روبوت رائد الفضاء">/);
  assert.match(html, /data-helmet="asstHelmet"/, 'blue astronaut helmet');
  assert.match(html, /fill="#ffb51e"/, 'yellow antenna ball');
  assert.match(html, /fill="#7fe7ff"/, 'cyan eyes');
  assert.ok(html.indexOf('id="asstBall"') > html.indexOf('id="app"'), 'hidden before login with #app');
});

test('ball itself is animated: float, glow and expanding ring', () => {
  assert.match(html, /#asstBall\{[^}]*position:fixed[^}]*border-radius:50%[^}]*animation:asstBallFloat 2\.6s ease-in-out infinite,asstBallGlow 1\.8s ease-in-out infinite/);
  assert.match(html, /@keyframes asstBallFloat\{0%,100%\{transform:translateY\(0\) scale\(1\)\}50%\{transform:translateY\(-8px\) scale\(1\.05\)\}\}/);
  assert.match(html, /@keyframes asstBallGlow\{/);
  assert.match(html, /#asstBall::after\{[^}]*animation:asstBallRing 1\.8s ease-out infinite/);
  assert.match(html, /@keyframes asstBallRing\{0%\{transform:scale\(1\);opacity:\.85\}100%\{transform:scale\(1\.45\);opacity:0\}\}/);
});

test('draggable Messenger-style, click opens, drag does not open', () => {
  for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
    assert.ok(html.includes("ball.addEventListener('" + ev + "'"), ev);
  assert.match(html, /setPointerCapture\(e\.pointerId\)/);
  assert.match(html, /Math\.hypot\(dx,dy\)<6/);
  assert.match(html, /suppressClickUntil=Date\.now\(\)\+350/);
  assert.match(html, /ball\.addEventListener\('click'[\s\S]{0,220}asstQuickOpen\(\)/);
  assert.match(html, /edgeX=\(r\.left\+r\.width\/2<window\.innerWidth\/2\)\?16:/, 'snaps to nearest edge');
  assert.match(html, /ASST_BALL_KEY='rikazAsstBallPos'/, 'position saved');
  assert.match(html, /window\.addEventListener\('resize'/, 'clamped on resize');
});

test('ball never bypasses licence lock and never prints', () => {
  assert.match(html, /body\.lic-locked #asstBall\{display:none!important\}/);
  assert.match(html, /@media print\{#asstBall\{display:none!important\}\}/);
});
