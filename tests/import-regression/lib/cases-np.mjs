// cases-np.mjs — the four items of this slice, each proven through the app's own code.
//   N = notification strip + bell        U = in-app update flow        P = admin password
// Every case drives the real page (index.html) against the real SQLite mirror, and the
// update cases run against a real local HTTP server serving a real package file.
// Nothing here re-implements the app: the page's own functions do the work.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// the version the tree under test declares — cases must not hardcode a build number
function treeVersion(appDir) {
  const m = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8').replace(/\r\n/g,'\n').match(/const APP_VERSION = '([0-9]+\.[0-9]+\.[0-9]+)';/);
  return m ? m[1] : '';
}
const b64 = b => Buffer.from(b).toString('base64');
const sha256hex = b => crypto.createHash('sha256').update(b).digest('hex');

// ── update test rig: a real local HTTPS server standing in for the release host ──
// The page accepts only an https installer URL whose path ends .msi/.exe (index.html's updateManifestValid, the same
// rules tools/update/lib/manifest.mjs enforces on the release side), so the rig serves real https from loopback with
// a certificate generated for this process. The trust relaxation lives here, in the test process, and nowhere in the
// page: a fixture that routed around the page's rules would leave the rules unexercised.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
let _tls = null;
function tlsMaterial() {
  if (_tls) return _tls;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rikaz-tls-'));
  const key = path.join(dir, 'k.pem'), cert = path.join(dir, 'c.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  _tls = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  return _tls;
}
function startServer(routes) {
  return new Promise(resolve => {
    const counts = {};
    const srv = https.createServer(tlsMaterial(), (req, res) => {
      const p = String(req.url || '/').split('?')[0];
      counts[p] = (counts[p] || 0) + 1;
      const r = routes[p];
      if (!r) { res.statusCode = 404; res.end('not found'); return; }
      try { r(req, res); } catch (e) { try { res.destroy(); } catch (_) {} }
    });
    srv.listen(0, '127.0.0.1', () => {
      resolve({ base: 'https://127.0.0.1:' + srv.address().port, counts, close: () => new Promise(r => srv.close(r)) });
    });
  });
}
// streams the package in real chunks, so the percentage comes from real bytes;
// abortAfter cuts the socket mid-file, the way a dropped line does.
function pkgRoute(bytes, opts = {}) {
  const chunk = opts.chunk || 16384;
  const delay = opts.delay === undefined ? 2 : opts.delay;
  const abortAfter = opts.abortAfter === undefined ? null : opts.abortAfter;
  return (req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) });
    let off = 0;
    const tick = () => {
      if (abortAfter !== null && off >= abortAfter) { try { res.destroy(); } catch (_) {} return; }
      if (off >= bytes.length) { res.end(); return; }
      res.write(bytes.subarray(off, Math.min(off + chunk, bytes.length)));
      off += chunk;
      setTimeout(tick, delay);
    };
    tick();
  };
}
function signText(m) {
  return 'rikaz-update-v1\n' + String(m.version) + '\n' + String(m.sha256).toLowerCase() + '\n' + String(Number(m.size) || 0) + '\n' + String(m.url);
}
function keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
  return { pubB64: b64(raw), privateKey };
}
function sign(m, privateKey) {
  return b64(crypto.sign(null, Buffer.from(signText(m), 'utf8'), privateKey));
}
function pkgBytes(n) {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 0xff;
  return b;
}
// one rig per case: live server + the manifest it serves (mutated in place, served fresh each request)
async function rig(bytes, pkgOpts) {
  const manifest = { version: '9.9.9', url: '', size: bytes.length, sha256: sha256hex(bytes), signature: '' };
  const srv = await startServer({
    '/manifest.json': (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(manifest)); },
    '/pkg.msi': pkgRoute(bytes, pkgOpts || {}),
  });
  manifest.url = srv.base + '/pkg.msi';
  return {
    srv, manifest, bytes,
    signWith(kp) { manifest.signature = sign(manifest, kp.privateKey); return manifest; },
  };
}
async function setConfig(app, feedUrl, publicKey) {
  await app.run(`UPDATE_CONFIG.feedUrl=${JSON.stringify(feedUrl)}; UPDATE_CONFIG.publicKey=${JSON.stringify(publicKey)}; return null;`);
}
async function waitState(app, want, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const st = await app.run('return {state:UPD.state,pct:UPD.pct,bytes:UPD.bytes};');
    if (want.includes(st.state)) return st;
    if (Date.now() - t0 > ms) return st;
    await sleep(40);
  }
}

export function notificationPasswordUpdateCases() {
  return [
    // ══════════════════ 1 + 2. the strip and the bell ══════════════════
    {
      id: 'NS1', group: 'NS', title: 'the strip is a strip inside the app: not a dialog, not an overlay, nothing blocked',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          notifyPush({key:'n1',sev:'err',title:'حفظ فشل',detail:'تفصيل'});
          const strip=document.getElementById('notifyStrip');
          const css=[...document.querySelectorAll('style')].map(s=>s.textContent).join('\\n');
          const rule=(css.match(/#notifyStrip\\{[^}]*\\}/)||[''])[0];
          return {
            parent: strip.parentElement ? strip.parentElement.id : null,
            firstChild: document.getElementById('app').firstElementChild ? document.getElementById('app').firstElementChild.id : null,
            display: strip.style.display,
            inline: strip.getAttribute('style')||'',
            fixed: /position\\s*:\\s*fixed/.test(rule),
            modals: document.querySelectorAll('.modal-overlay.open').length,
            items: strip.querySelectorAll('.ns-item').length,
            dialogs: (window.__dialogs||[]).length,
          };`);
        ctx.check('the strip is the first thing inside the app shell', r.parent === 'app' && r.firstChild === 'notifyStrip', JSON.stringify(r));
        ctx.check('it takes its own height in the page flow, not a fixed overlay', r.fixed === false && !/position\s*:\s*fixed/.test(r.inline), String(r.fixed));
        ctx.check('no dialog and no modal was opened for the item', r.modals === 0 && r.dialogs === 0, JSON.stringify({ modals: r.modals, dialogs: r.dialogs }));
        ctx.check('the item is visible in the strip', r.display === 'flex' && r.items === 1, JSON.stringify({ display: r.display, items: r.items }));
        return r;
      },
    },
    {
      id: 'NS2', group: 'NS', title: 'a routine success never appears in the strip',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          window.__toasts=[]; const o=window.showToast; window.showToast=m=>{ window.__toasts.push(String(m)); o(m); };
          document.getElementById('setCompany').value='شركة الاختبار';
          await saveSettings();
          window.showToast=o;
          return { items: NOTIFY_LIST.length, strip: document.getElementById('notifyStrip').style.display, toasts: window.__toasts.slice() };`);
        ctx.check('saving settings succeeds without adding anything to the strip', r.items === 0, String(r.items));
        ctx.check('the strip stays hidden when there is nothing that needs action', r.strip === 'none', r.strip);
        ctx.check('the routine success still shows the usual toast', r.toasts.some(t => t.includes('تم حفظ الإعدادات')), JSON.stringify(r.toasts));
        return r;
      },
    },
    {
      id: 'NS3', group: 'NS', title: 'a few items at a time, and the rest collapse into a count that expands',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; NOTIFY_EXPANDED=false; notifyRender();
          for(let i=1;i<=5;i++) notifyPush({key:'cap'+i,sev:'warn',title:'عنصر رقم '+i});
          const strip=document.getElementById('notifyStrip');
          const before={items:strip.querySelectorAll('.ns-item').length, more:(strip.querySelector('.ns-more')||{}).textContent||''};
          notifyToggle();
          const after={items:strip.querySelectorAll('.ns-item').length, more:(strip.querySelector('.ns-more')||{}).textContent||''};
          return {before,after,total:NOTIFY_LIST.length};`);
        ctx.check('only three items are shown at once', r.before.items === 3, JSON.stringify(r.before));
        ctx.check('the remaining count is stated, not hidden', r.before.more.includes('+2'), r.before.more);
        ctx.check('expanding shows every item', r.after.items === 5, JSON.stringify(r.after));
        ctx.check('all five are really there', r.total === 5, String(r.total));
        return r;
      },
    },
    {
      id: 'NS4', group: 'NS', title: 'every item has a close control and a way to its detail',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; NOTIFY_EXPANDED=false; notifyRender();
          notifyPush({key:'a',sev:'err',title:'أ',detail:'تفصيل أ'});
          notifyPush({key:'b',sev:'warn',title:'ب',detail:'تفصيل ب'});
          const strip=document.getElementById('notifyStrip');
          const first=strip.querySelector('.ns-item');
          const firstKey=first.getAttribute('data-key');
          const hasX=!!first.querySelector('.ns-x');
          const hasDetail=[...first.querySelectorAll('.ns-btn')].some(b=>b.textContent.includes('التفاصيل'));
          first.querySelector('.ns-x').click();
          const afterClose={items:strip.querySelectorAll('.ns-item').length,list:NOTIFY_LIST.map(x=>x.key)};
          const second=strip.querySelector('.ns-item');
          const secondKey=second.getAttribute('data-key');
          second.querySelector('.ns-btn').click();
          const panel=document.getElementById('notifyPanel');
          return {hasX,hasDetail,firstKey,secondKey,afterClose,panelOpen:panel.classList.contains('open'),
                  panelText:panel.textContent,read:NOTIFY_LIST.filter(x=>x.read).map(x=>x.key)};`);
        ctx.check('the item has a close control', r.hasX === true, String(r.hasX));
        ctx.check('the item has a route to its detail', r.hasDetail === true, String(r.hasDetail));
        ctx.check('closing removes exactly that item', r.afterClose.items === 1 && r.afterClose.list.length === 1 && !r.afterClose.list.includes(r.firstKey) && r.afterClose.list[0] === r.secondKey, JSON.stringify(r.afterClose));
        ctx.check('the detail opens the panel with the item text', r.panelOpen === true && r.panelText.includes('تفصيل'), String(r.panelText).slice(0, 80));
        ctx.check('opening the detail marks the item read', r.read.includes(r.secondKey), JSON.stringify(r.read));
        return r;
      },
    },
    {
      id: 'NS5', group: 'NS', title: 'the bell counts new update/announcement items only, clears when they are read, and shows no zero',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          const badge=document.getElementById('notifyBadge');
          const start={display:badge.style.display,text:badge.textContent};
          // owner rule: the red count is only for a genuinely new update/announcement;
          // an ordinary strip item (low stock, a failure) carries no badge
          notifyPush({key:'b0',kind:'low-stock',sev:'warn',badge:false,title:'مخزون منخفض'});
          const plain={display:badge.style.display,text:badge.textContent};
          notifyPush({key:'b1',kind:'announcement',sev:'info',badge:true,title:'إعلان واحد'});
          const one={display:badge.style.display,text:badge.textContent};
          notifyPush({key:'b2',kind:'update',sev:'info',badge:true,title:'تحديث اتنين'});
          const two={display:badge.style.display,text:badge.textContent};
          notifyPush({key:'b2',kind:'update',sev:'info',badge:true,title:'تحديث اتنين تاني'});
          const dup={display:badge.style.display,text:badge.textContent,list:NOTIFY_LIST.length};
          notifyTogglePanel();
          const read={display:badge.style.display,text:badge.textContent};
          notifyClosePanel();
          notifyClose('b0'); notifyClose('b1'); notifyClose('b2');
          const cleared={display:badge.style.display,strip:document.getElementById('notifyStrip').style.display};
          return {start,plain,one,two,dup,read,cleared};`);
        ctx.check('with nothing to read the badge is gone, not a zero', r.start.display === 'none', JSON.stringify(r.start));
        ctx.check('an ordinary strip item puts nothing on the bell', r.plain.display === 'none', JSON.stringify(r.plain));
        ctx.check('a new announcement puts 1 on the bell in red', r.one.text === '1' && r.one.display === 'flex', JSON.stringify(r.one));
        ctx.check('a new update makes it 2', r.two.text === '2', JSON.stringify(r.two));
        ctx.check('the same cause again does not inflate the count', r.dup.text === '2' && r.dup.list === 3, JSON.stringify(r.dup));
        ctx.check('reading clears the badge', r.read.display === 'none', JSON.stringify(r.read));
        ctx.check('closing everything empties the strip too', r.cleared.strip === 'none', JSON.stringify(r.cleared));
        return r;
      },
    },
    {
      id: 'NS6', group: 'NS', title: 'a real failed save reaches the strip through the real save path',
      run: async ctx => {
        ctx.be.hooks.cmdFault = { cmd: 'kv_put', times: 1 };
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          let threw=false;
          try{ await idbPutSettings(C.settings); }catch(e){ threw=true; }
          const it=NOTIFY_LIST.find(x=>x.key==='save-failed');
          return {threw,has:!!it,title:it&&it.title,detail:it&&it.detail,target:it&&it.target,
                  strip:document.getElementById('notifyStrip').textContent};`);
        ctx.check('the save really failed (the error still travels to the caller)', r.threw === true, String(r.threw));
        ctx.check('the failure is an item in the strip', r.has === true, JSON.stringify(r).slice(0, 200));
        ctx.check('the item says what failed and carries the reason', /فشل/.test(String(r.title)) && String(r.detail).includes('kv_put'), String(r.detail));
        ctx.check('the item has a route to the detail (settings)', !!r.target && r.target.type === 'settings', JSON.stringify(r.target));
        return r;
      },
    },
    {
      id: 'NS7', group: 'NS', title: 'a balance the health check corrected is reported, not silently fixed',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          const cid=C.clients[0].id;
          BAL.set(cid,{sales:999999,paid:0,returns:0,adjustments:0});
          const before=clRemain(cid);
          const entry=await runHealthCheck(true);
          const after=clRemain(cid);
          const it=NOTIFY_LIST.find(x=>x.key==='health-balance');
          return {before,after,fixes:entry.fixes,has:!!it,title:it&&it.title,strip:document.getElementById('notifyStrip').textContent};`);
        ctx.check('the wrong balance really was corrected', r.before !== r.after, JSON.stringify({ before: r.before, after: r.after }));
        ctx.check('the health check reports the correction in its log', (r.fixes || []).some(f => f.includes('تصحيح أرصدة')), JSON.stringify(r.fixes));
        ctx.check('the same correction is an item in the strip', r.has === true, String(r.has));
        ctx.check('the strip says how many accounts changed', /1/.test(String(r.title)), String(r.title));
        return r;
      },
    },
    {
      id: 'NS8', group: 'NS', title: 'a failed backup is an item in the strip',
      run: async ctx => {
        ctx.be.hooks.cmdFault = { cmd: 'backup_default_dir', times: 1 };
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          C.settings.autoBackup={enabled:true,dir:'',lastDate:'',lastAt:0,lastFile:'',lastError:'',lastCount:0};
          const res=await autoBackupRun(true);
          const it=NOTIFY_LIST.find(x=>x.key==='backup-failed');
          return {status:res.status,error:res.error,has:!!it,title:it&&it.title,detail:it&&it.detail};`);
        ctx.check('the backup really failed', r.status === 'error', JSON.stringify(r).slice(0, 160));
        ctx.check('the failure is an item in the strip', r.has === true, String(r.has));
        ctx.check('the item carries the reason, not just "failed"', String(r.detail || '').length > 10, String(r.detail).slice(0, 120));
        return r;
      },
    },
    {
      id: 'NS9', group: 'NS', title: 'an import that rejected the file is an item in the strip, and nothing changed',
      run: async ctx => {
        const before = await ctx.app.pageState();
        await ctx.app.importText(JSON.stringify({ app: 'NotRikaz', version: 9 }), { confirm: [true] });
        const after = await ctx.app.pageState();
        const r = await ctx.app.run(`
          const it=NOTIFY_LIST.find(x=>x.key==='import-rejected');
          return {has:!!it,title:it&&it.title,detail:it&&it.detail,strip:document.getElementById('notifyStrip').textContent};`);
        ctx.check('the rejection is an item in the strip', r.has === true, JSON.stringify(r).slice(0, 160));
        ctx.check('the item carries the reason the file was refused', String(r.detail).includes('نسخة ريكاز'), String(r.detail).slice(0, 120));
        ctx.check('the data is untouched by the rejected import', JSON.stringify(before.counts) === JSON.stringify(after.counts), JSON.stringify({ before: before.counts, after: after.counts }));
        return r;
      },
    },
    {
      id: 'NS10', group: 'NS', title: 'items survive a restart inside their window, closed ones stay closed, old ones expire',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          notifyPush({key:'keep',sev:'err',title:'لسه مفتوح'});
          notifyPush({key:'gone',sev:'warn',title:'اتقفل'});
          notifyClose('gone');
          notifyPush({key:'old',sev:'warn',title:'قديم'});
          const it=NOTIFY_LIST.find(x=>x.key==='old'); it.at=Date.now()-8*86400000; notifyPersist();
          const raw=JSON.parse(localStorage.getItem('rikazNotify_v1'));
          NOTIFY_LIST=[]; notifyLoad();
          const after=NOTIFY_LIST.map(x=>x.key);
          return {stored:raw.map(x=>x.key),after,unread:notifyUnread()};`);
        ctx.check('the open item is stored', r.stored.includes('keep'), JSON.stringify(r.stored));
        ctx.check('the closed item is not stored', !r.stored.includes('gone'), JSON.stringify(r.stored));
        ctx.check('a restarted session still shows the open item', r.after.includes('keep'), JSON.stringify(r.after));
        ctx.check('the item older than a week is dropped', !r.after.includes('old'), JSON.stringify(r.after));
        return r;
      },
    },
    {
      id: 'NS11', group: 'NS', title: 'text from a file cannot inject markup into the strip or the panel',
      run: async ctx => {
        await ctx.app.importText(JSON.stringify({ app: '<img src=x onerror="window.__xss=1">', version: 9 }), { confirm: [true] });
        const r = await ctx.app.run(`
          notifyTogglePanel();
          const strip=document.getElementById('notifyStrip'), panel=document.getElementById('notifyPanel');
          return {xss:typeof window.__xss, imgs:document.querySelectorAll('#notifyStrip img,#notifyPanel img').length,
                  html:(strip.innerHTML+panel.innerHTML).slice(0,600),
                  hasEscaped:panel.innerHTML.includes('&lt;img')||strip.innerHTML.includes('&lt;img'),
                  rawHasTag:panel.innerHTML.includes('<img')||strip.innerHTML.includes('<img')};`);
        ctx.check('no element was created from the file text', r.imgs === 0, String(r.imgs));
        ctx.check('no handler ran', r.xss === 'undefined', String(r.xss));
        ctx.check('the text is shown as text, never as a tag', r.hasEscaped === true && r.rawHasTag === false, String(r.html).slice(0, 200));
        return r;
      },
    },

    {
      id: 'NS12', group: 'NS', title: 'the one entry point another team builds against: push before login, stable shape, dedupe, resolve, and a page target',
      run: async ctx => {
        // 1 + 2 + 4: the app is booted but nobody is signed in yet
        const before = await ctx.app.run(`
          return {appHidden:document.getElementById('app').style.display!=='flex',
                  hasApi:typeof window.RikazNotify==='object'&&typeof window.RikazNotify.push==='function'};`);
        ctx.check('the entry point exists after boot and before login', before.hasApi === true, JSON.stringify(before));
        ctx.check('nobody is signed in at this point', before.appHidden === true, String(before.appHidden));

        const pushed = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          for(let i=0;i<5;i++){                                  // a daily run firing five times
            window.RikazNotify.push({id:'disc-'+i, key:'discrepancy:2026-12-14', kind:'discrepancy',
              sev:'err', title:'فرق في رصيد عميل', number:750, at:Date.now(),
              detail:'الفرق 750 بين الرصيد والحركة', target:{type:'page',page:'discrepancy',label:'فتح صفحة الفروق'}});
          }
          return {list:window.RikazNotify.list(), unread:window.RikazNotify.unread()};`);
        const it = pushed.list[0] || {};
        ctx.check('five runs of the same discrepancy stack as one item', pushed.list.length === 1, String(pushed.list.length));
        ctx.check('one item, and no red badge for a discrepancy (badge is update/announcement only)', pushed.list.length === 1 && pushed.unread === 0 && it.badge === false, JSON.stringify({ unread: pushed.unread, badge: it.badge }));
        ctx.check('the item carries id, key, kind, title, severity, the changed number and a timestamp',
          !!it.id && it.key === 'discrepancy:2026-12-14' && it.kind === 'discrepancy' && /فرق/.test(it.title) && it.sev === 'err' && it.number === 750 && it.at > 0,
          JSON.stringify(it).slice(0, 220));
        ctx.check('the item carries a destination other than a settings screen', it.target && it.target.type === 'page' && it.target.page === 'discrepancy', JSON.stringify(it.target));

        // 5: no permission filtering — the item reaches the strip as-is
        const shown = await ctx.app.run(`
          document.getElementById('loginUser').value=C.settings.adminUser||'admin';
          document.getElementById('loginPass').value='1234'; await doLogin();
          const strip=document.getElementById('notifyStrip');
          const el=strip.querySelector('[data-key="discrepancy:2026-12-14"]');
          return {display:strip.style.display, items:strip.querySelectorAll('.ns-item').length,
                  mine:!!el, kind:el?el.getAttribute('data-kind'):null,
                  go:!!(el&&el.querySelector('.ns-go'))};`);
        ctx.check('the item is in the strip once the owner opens the app', shown.display === 'flex' && shown.mine === true, JSON.stringify(shown));
        ctx.check('it keeps its own kind, and it is not filtered by any permission', shown.kind === 'discrepancy', String(shown.kind));
        ctx.check('the strip offers its page route', shown.go === true, String(shown.go));

        // 6: a page the other team owns — routed when it exists, and never a dead click when it does not
        const routed = await ctx.app.run(`
          const p=document.createElement('div'); p.className='page'; p.id='page-discrepancy';
          p.textContent='صفحة الفروق'; document.querySelector('.main-content').appendChild(p);
          notifyAction('discrepancy:2026-12-14');
          const opened=document.getElementById('page-discrepancy').classList.contains('active');
          p.remove();
          return {opened};`);
        ctx.check('the click opens their page, not a generic detail', routed.opened === true, String(routed.opened));

        const fallback = await ctx.app.run(`
          notifyTogglePanel(); notifyClosePanel();
          const panel=document.getElementById('notifyPanel');
          notifyAction('discrepancy:2026-12-14');
          return {panelOpen:panel.classList.contains('open')};`);
        ctx.check('with the page still missing the click opens the detail instead of dying', fallback.panelOpen === true, String(fallback.panelOpen));

        // 6b: or a callback id they register themselves
        const cb = await ctx.app.run(`
          window.__got=null;
          window.RikazNotify.onAction('disc-cb', function(item){ window.__got=item.key; });
          window.RikazNotify.push({id:'disc-cb', key:'disc-cb', kind:'discrepancy', sev:'warn', title:'فرق', number:12,
            target:{type:'callback',id:'disc-cb',label:'فتح'}});
          notifyAction('disc-cb');
          return {got:window.__got};`);
        ctx.check('a registered callback id receives the click with the item', cb.got === 'disc-cb', JSON.stringify(cb));

        // 3: resolving the condition makes the count fall
        const resolved = await ctx.app.run(`
          const n=window.RikazNotify.resolve('discrepancy:2026-12-14');
          const badge=document.getElementById('notifyBadge');
          return {removed:n, unread:window.RikazNotify.unread(), badge:badge.style.display, keys:window.RikazNotify.list().map(x=>x.key)};`);
        ctx.check('resolving removes the item', resolved.removed === 1 && !resolved.keys.includes('discrepancy:2026-12-14'), JSON.stringify(resolved));
        ctx.check('the count falls with it', resolved.badge === 'none', JSON.stringify(resolved));
        return { pushed: pushed.list, shown, routed, fallback, cb, resolved };
      },
    },
    {
      id: 'NS13', group: 'NS', title: 'an item with no destination offers no dead button, and its details still open',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          notifyPush({key:'plain',kind:'restore',sev:'ok',title:'تم استرجاع النسخة',detail:'تفصيل بلا وجهة'});
          const strip=document.getElementById('notifyStrip');
          const el=strip.querySelector('[data-key="plain"]');
          const buttons=[...el.querySelectorAll('button')].map(b=>b.textContent.trim());
          el.querySelector('.ns-btn').click();
          const panel=document.getElementById('notifyPanel');
          const opened=panel.classList.contains('open');
          document.body.click();   // a genuine outside click still closes it
          return {buttons, goButtons:el.querySelectorAll('.ns-go').length,
                  panelOpen:opened, panelText:panel.textContent,
                  panelAfterOutside:panel.classList.contains('open'),
                  read:NOTIFY_LIST[0].read};`);
        ctx.check('no action button is rendered when there is no destination', r.goButtons === 0, JSON.stringify(r.buttons));
        ctx.check('the only controls are the detail route and the close', r.buttons.length === 2 && r.buttons.includes('✕'), JSON.stringify(r.buttons));
        ctx.check('the details control still opens the panel with the text', r.panelOpen === true && r.panelText.includes('تفصيل بلا وجهة'), String(r.panelText).slice(0, 80));
        ctx.check('opening the details marks it read', r.read === true, String(r.read));
        ctx.check('a genuine outside click still closes the panel', r.panelAfterOutside === false, String(r.panelAfterOutside));
        return r;
      },
    },
    // ══════════════════ 3. the update flow ══════════════════
    {
      id: 'UP1', group: 'UP', title: 'with the source URL empty (the shipped state) nothing is fetched and nothing is raised',
      run: async ctx => {
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          const before=window.__fetchCalls.length;
          const res=await updateTick('boot');
          const direct=await updateCheck('manual');
          return {status:res.status,directStatus:direct.status,feed:UPDATE_CONFIG.feedUrl,key:UPDATE_CONFIG.publicKey,fetches:window.__fetchCalls.length-before,items:NOTIFY_LIST.length};`);
        ctx.check('the source is one configuration value, empty in this build', r.feed === '' && r.key === '', JSON.stringify({ feed: r.feed, key: r.key }));
        ctx.check('an empty source means no check at all', r.status === 'unconfigured', r.status);
        ctx.check('a direct check with an empty source is also unconfigured, fetching nothing', r.directStatus === 'unconfigured', String(r.directStatus));
        ctx.check('no network request is made', r.fetches === 0, String(r.fetches));
        ctx.check('nothing is raised to the user', r.items === 0, String(r.items));
        return r;
      },
    },
    {
      id: 'UP2', group: 'UP', title: 'a newer version with no public key is never offered and nothing downloads',
      run: async ctx => {
        const g = await rig(pkgBytes(120000));
        const kp = keypair();
        g.signWith(kp);
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', '');
          const r = await ctx.app.run(`return await updateTick('boot');`);
          const st = await ctx.app.run(`
            return {avail:!!NOTIFY_LIST.find(x=>x.key==='update-available'),
                    unv:!!NOTIFY_LIST.find(x=>x.key==='update-unverified'),
                    title:(NOTIFY_LIST.find(x=>x.key==='update-unverified')||{}).title||'',
                    state:UPD.state, manifest:!!UPD.manifest};`);
          ctx.check('the check sees the newer version', r.status === 'unverified', JSON.stringify(r));
          ctx.check('no update is offered for pressing', st.avail === false, String(st.avail));
          ctx.check('the user is told why it is not offered', st.unv === true && /توقيع/.test(st.title), st.title);
          ctx.check('the package is never requested', (g.srv.counts['/pkg.msi'] || 0) === 0, String(g.srv.counts['/pkg.msi'] || 0));
          ctx.check('nothing is applied', !ctx.be.applied, JSON.stringify(ctx.be.applied || null));
          return { ...st, counts: g.srv.counts };
        } finally { await g.srv.close(); }
      },
    },
    {
      id: 'UP3', group: 'UP', title: 'the whole sequence against a local file served as remote: agree, real percentage, verify, install',
      run: async ctx => {
        const bytes = pkgBytes(160000);
        const g = await rig(bytes, { chunk: 20000, delay: 3 });
        const kp = keypair();
        g.signWith(kp);
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', kp.pubB64);
          await ctx.app.run(`window.__pcts=[]; const o=updateProgressRender; updateProgressRender=function(){ window.__pcts.push(UPD.pct); return o.apply(this,arguments); }; return null;`);
          const check = await ctx.app.run(`return await updateTick('boot');`);
          const offered = await ctx.app.run(`
            const it=NOTIFY_LIST.find(x=>x.key==='update-available');
            const strip=document.getElementById('notifyStrip');
            return {has:!!it,title:it&&it.title,action:it&&it.target&&it.target.label,
                    stripText:strip.textContent, goBtn:!!strip.querySelector('.ns-go')};`);
          ctx.check('a new version is announced as a notification', check.status === 'available' && offered.has, JSON.stringify(check));
          ctx.check('the notification carries the agree button', offered.goBtn === true && offered.action === 'موافق' && offered.title === 'يوجد تحديث، هل تريد التحديث الآن؟', JSON.stringify({ action: offered.action, title: offered.title }));
          ctx.check('nothing is downloaded before the press', (g.srv.counts['/pkg.msi'] || 0) === 0, String(g.srv.counts['/pkg.msi'] || 0));

          // the customer presses the agree button in the strip — the real UI element
          await ctx.app.run(`document.querySelector('#notifyStrip [data-key="update-available"] .ns-go').click(); return null;`);
          const st = await waitState(ctx.app, ['done', 'failed']);
          const pcts = await ctx.app.run('return window.__pcts.slice();');
          const applied = ctx.be.applied;
          const fileBytes = applied && fs.existsSync(applied.path) ? fs.readFileSync(applied.path) : null;
          const calls = ctx.be.calls.map(c => c.cmd).filter(c => c.startsWith('update_'));
          const uniq = [...new Set(pcts)];

          ctx.check('the download ran to the end and installed', st.state === 'done', JSON.stringify(st));
          ctx.check('the package was requested exactly once', (g.srv.counts['/pkg.msi'] || 0) === 1, String(g.srv.counts['/pkg.msi'] || 0));
          ctx.check('the percentage moved on screen in real steps', uniq.length >= 3 && uniq[0] < uniq[uniq.length - 1], JSON.stringify(uniq));
          ctx.check('it ended at 100%', uniq[uniq.length - 1] === 100, JSON.stringify(uniq));
          ctx.check('every step was a real byte fraction of the size', pcts.every(p => Number.isInteger(p) && p >= 0 && p <= 100), JSON.stringify(uniq));
          ctx.check('the file that was applied is the package, byte for byte', !!fileBytes && fileBytes.length === bytes.length && sha256hex(fileBytes) === sha256hex(bytes), fileBytes ? String(fileBytes.length) : 'missing');
          ctx.check('the package was verified before it was applied', calls.indexOf('update_verify_sha256') >= 0 && calls.indexOf('update_verify_sha256') < calls.indexOf('update_apply'), calls.join(','));
          ctx.check('the first write happened only after the press', calls.indexOf('update_write_chunk') >= 0, calls.join(','));
          return { check, offered, state: st, pcts: uniq, applied: applied && { bytes: applied.bytes }, calls };
        } finally { await g.srv.close(); }
      },
    },
    {
      id: 'UP4', group: 'UP', title: 'a package that does not match the signed digest is refused and the running version is untouched',
      run: async ctx => {
        const good = pkgBytes(120000);
        const evil = Buffer.from(good); evil[5000] ^= 0xff;      // one byte changed in transit
        const g = await rig(evil);
        g.manifest.sha256 = sha256hex(good);                      // the signed digest is the good file's
        const kp = keypair();
        g.signWith(kp);
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', kp.pubB64);
          const check = await ctx.app.run(`return await updateTick('boot');`);
          await ctx.app.run(`await updateAgree(); return null;`);
          const st = await ctx.app.run(`
            const it=NOTIFY_LIST.find(x=>x.key==='update-failed');
            return {state:UPD.state,failed:!!it,title:it&&it.title,detail:it&&it.detail,version:APP_VERSION};`);
          const up = path.join(ctx.dir, 'updates');
          const leftovers = fs.existsSync(up) ? fs.readdirSync(up) : [];
          const declared = treeVersion(ctx.appDir);
          ctx.check('the check itself accepted the signed manifest', check.status === 'available', JSON.stringify(check));
          ctx.check('the download ends in failure, not in an install', st.state === 'failed', JSON.stringify(st));
          ctx.check('the user is told the digest did not match', /بصمة/.test(String(st.detail)), String(st.detail).slice(0, 120));
          ctx.check('nothing was applied', !ctx.be.applied, JSON.stringify(ctx.be.applied || null));
          ctx.check('the half-written package is deleted', leftovers.length === 0, JSON.stringify(leftovers));
          ctx.check('the running version is unchanged', st.version === declared && !!declared, st.version + ' vs ' + declared);
          return { ...st, leftovers };
        } finally { await g.srv.close(); }
      },
    },
    {
      id: 'UP5', group: 'UP', title: 'an interrupted download leaves no partial file and installs nothing',
      run: async ctx => {
        const bytes = pkgBytes(200000);
        const g = await rig(bytes, { chunk: 20000, delay: 3, abortAfter: 60000 });
        const kp = keypair();
        g.signWith(kp);
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', kp.pubB64);
          await ctx.app.run(`return await updateTick('boot');`);
          await ctx.app.run(`await updateAgree(); return null;`);
          const st = await ctx.app.run(`
            const it=NOTIFY_LIST.find(x=>x.key==='update-failed');
            return {state:UPD.state,failed:!!it,retry:!!(it&&it.target&&it.target.label),bytes:UPD.bytes,version:APP_VERSION};`);
          const up = path.join(ctx.dir, 'updates');
          const leftovers = fs.existsSync(up) ? fs.readdirSync(up) : [];
          const declared = treeVersion(ctx.appDir);
          ctx.check('the interrupted download is reported as failed', st.state === 'failed' && st.failed === true, JSON.stringify(st));
          ctx.check('it stopped before the whole file arrived', st.bytes < bytes.length, String(st.bytes));
          ctx.check('nothing was applied', !ctx.be.applied, JSON.stringify(ctx.be.applied || null));
          ctx.check('no partial package is left behind', leftovers.length === 0, JSON.stringify(leftovers));
          ctx.check('the item offers a retry', st.retry === true, JSON.stringify(st));
          ctx.check('the running version is unchanged', st.version === declared && !!declared, st.version + ' vs ' + declared);
          return { ...st, leftovers };
        } finally { await g.srv.close(); }
      },
    },
    {
      id: 'UP6', group: 'UP', title: 'one check per 24 hours, and a second check only after the window passes',
      run: async ctx => {
        const g = await rig(pkgBytes(2000));
        g.manifest.version = '0.0.1';                 // older than any build of this tree
        const kp = keypair();
        g.signWith(kp);
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', kp.pubB64);
          const first = await ctx.app.run(`return await updateTick('boot');`);
          const second = await ctx.app.run(`return await updateTick('timer');`);
          const afterFirst = g.srv.counts['/manifest.json'] || 0;
          const third = await ctx.app.run(`C.settings.updateLastCheck=Date.now()-25*3600*1000; return await updateTick('timer');`);
          const afterThird = g.srv.counts['/manifest.json'] || 0;
          const items = await ctx.app.run('return NOTIFY_LIST.map(x=>x.key);');
          ctx.check('the first check runs and records itself', first.status === 'current' && afterFirst === 1, JSON.stringify({ first, afterFirst }));
          ctx.check('a second tick inside 24 hours does not check again', second.status === 'not-due' && afterFirst === 1, JSON.stringify({ second, afterFirst }));
          ctx.check('after 24 hours it checks again', third.status === 'current' && afterThird === 2, JSON.stringify({ third, afterThird }));
          ctx.check('an older version on the feed raises nothing', !items.includes('update-available'), JSON.stringify(items));
          return { first, second, third, afterFirst, afterThird, items };
        } finally { await g.srv.close(); }
      },
    },
    {
      id: 'UP7', group: 'UP', title: 'an offline failure is not a check: no time recorded and nothing raised',
      run: async ctx => {
        const dead = await startServer({});
        const url = dead.base + '/manifest.json';
        await dead.close();                                  // the port is now closed
        await setConfig(ctx.app, url, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
        const r = await ctx.app.run(`
          NOTIFY_LIST.length=0; notifyRender();
          const before=C.settings.updateLastCheck;
          const res=await updateTick('boot');
          const _it=NOTIFY_LIST.find(x=>x.key==='update-channel')||{};
          return {status:res.status,before,after:C.settings.updateLastCheck,items:NOTIFY_LIST.map(x=>x.key),
                  noticeTitle:String(_it.title||''), noticeDetail:String(_it.detail||''),
                  attempts:window.__fetchCalls.filter(u=>u.indexOf('/manifest.json')>=0).length};`);
        ctx.check('the attempt really happened', r.attempts >= 1, String(r.attempts));
        ctx.check('the failure is reported as offline, not as a check', r.status === 'offline', JSON.stringify(r));
        ctx.check('no successful check time was recorded', r.after === r.before, JSON.stringify({ before: r.before, after: r.after }));
        // R-088 changed this on purpose: a check that could not reach the channel now leaves a readable notice
        // instead of failing silently. UP7 keeps the part that is its own - no check time recorded, offline not
        // counted as a check, and a retry next time - and requires the notice to be that notice, not a scare.
        ctx.check('the failure leaves exactly one update notice and it says the current version still works',
          r.items.length === 1 && r.items[0] === 'update-channel' && /تعمل كما هي/.test(String(r.noticeDetail||''))
            && /تعذّر فحص التحديثات/.test(String(r.noticeTitle||'')),
          JSON.stringify({ items: r.items, title: r.noticeTitle, detail: r.noticeDetail }));
        const again = await ctx.app.run(`const res=await updateTick('timer'); return {status:res.status,attempts:window.__fetchCalls.filter(u=>u.indexOf('/manifest.json')>=0).length};`);
        ctx.check('it tries again next time instead of waiting 24 hours', again.status === 'offline', JSON.stringify(again));
        return { ...r, again };
      },
    },
    {
      id: 'UP8', group: 'UP', title: 'a valid signature over a different manifest does not authorise this one',
      run: async ctx => {
        const g = await rig(pkgBytes(60000));
        const kp = keypair();
        g.signWith(kp);                                       // a genuine signature for THIS manifest
        g.manifest.size = g.manifest.size + 1;                 // the payload that was signed is not the one served
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', kp.pubB64);
          const r = await ctx.app.run(`
            NOTIFY_LIST.length=0; notifyRender();
            const res=await updateTick('boot');
            return {status:res.status,reason:res.reason,avail:!!NOTIFY_LIST.find(x=>x.key==='update-available')};`);
          ctx.check('the manifest is refused', r.status === 'unverified', JSON.stringify(r));
          ctx.check('the reason is a signature mismatch, not a missing key', r.reason === 'signature-mismatch', String(r.reason));
          ctx.check('no update is offered', r.avail === false, String(r.avail));
          ctx.check('nothing is downloaded', (g.srv.counts['/pkg.msi'] || 0) === 0, String(g.srv.counts['/pkg.msi'] || 0));
          // and each field of the signed text on its own: a signature for manifest A presented with B must be
          // refused whichever field B changes. The served-manifest case above only moves the size, so before
          // this the digest, the URL and the version were never exercised by any case.
          // the case above tampered with size after signing, so the signed manifest is restored here
          const one = {...g.manifest, size: Number(g.manifest.size) - 1};
          const fields = {
            digest: {...one, sha256: 'b'.repeat(64)},
            url: {...one, url: 'http://127.0.0.1:1/other'},
            size: {...one, size: Number(one.size) + 1},
            version: {...one, version: '0.0.1'},
          };
          const verdicts = await ctx.app.run(`
            UPDATE_CONFIG.publicKey=${JSON.stringify(kp.pubB64)};
            const sig=${JSON.stringify(g.manifest.signature || '')};
            const F=${JSON.stringify(fields)};
            const out={baseline:updateVerify({...${JSON.stringify(one)}, signature:sig})};
            for(const k of Object.keys(F)) out[k]=updateVerify({...F[k], signature:sig});
            return out;`);
          ctx.check('the exact signed manifest still verifies (the control)',
            verdicts.baseline && verdicts.baseline.ok === true, JSON.stringify(verdicts.baseline));
          for (const field of ['digest', 'url', 'size', 'version']) {
            ctx.check('a signature over another manifest is refused when only the ' + field + ' differs',
              verdicts[field] && verdicts[field].ok === false && verdicts[field].reason === 'signature-mismatch',
              JSON.stringify(verdicts[field]));
          }
          return r;
        } finally { await g.srv.close(); }
      },
    },
    {
      id: 'UP9', group: 'UP', title: 'pressing agree twice does not start a second download',
      run: async ctx => {
        const g = await rig(pkgBytes(120000), { chunk: 20000, delay: 4 });
        const kp = keypair();
        g.signWith(kp);
        try {
          await setConfig(ctx.app, g.srv.base + '/manifest.json', kp.pubB64);
          await ctx.app.run(`return await updateTick('boot');`);
          await ctx.app.run(`updateAgree(); updateAgree(); return null;`);
          await waitState(ctx.app, ['done', 'failed']);
          ctx.check('the package is requested once, not twice', (g.srv.counts['/pkg.msi'] || 0) === 1, String(g.srv.counts['/pkg.msi'] || 0));
          ctx.check('it still finished and applied once', !!ctx.be.applied, JSON.stringify(ctx.be.applied || null));
          return { counts: g.srv.counts, applied: ctx.be.applied && ctx.be.applied.bytes };
        } finally { await g.srv.close(); }
      },
    },

    // ══════════════════ 4. the admin password ══════════════════
    {
      id: 'PW1', group: 'PW', title: 'the clear password on an existing install is migrated to a salted hash at boot and still logs in',
      run: async ctx => {
        const r = await ctx.app.run(`
          const clear=C.settings.adminPass, hash=C.settings.adminPassHash;
          const stored=await idbGetSettings();
          document.getElementById('loginUser').value=C.settings.adminUser||'admin';
          document.getElementById('loginPass').value='1234'; await doLogin();
          const ok=document.getElementById('loginScreen').style.display==='none';
          doLogout();
          document.getElementById('loginPass').value='wrong-pass'; await doLogin();
          const bad=document.getElementById('loginErr').textContent;
          return {clear,hash,storedClear:stored.adminPass,storedHash:stored.adminPassHash,ok,bad};`);
        ctx.check('no clear password is left in memory', r.clear === undefined, String(r.clear));
        ctx.check('no clear password is left in the database', r.storedClear === undefined, String(r.storedClear));
        // R-073 moved the count from 60000 to 120000: this check keeps its subject (a salted PBKDF2
        // record, the one in the database being the one in memory) and takes the count from the app.
        const _pw=String(r.hash).match(/^pbkdf2-sha256\$(\d+)\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}$/);
        ctx.check('the stored value is a salted PBKDF2 hash at the count the app writes',
          !!_pw && Number(_pw[1]) >= 120000 && r.hash === r.storedHash, String(r.hash).slice(0, 40));
        ctx.check('the same password still logs in (nobody is locked out)', r.ok === true, String(r.ok));
        ctx.check('a wrong password is still refused', String(r.bad).includes('غير صحيحة'), String(r.bad));
        return r;
      },
    },
    {
      id: 'PW8', group: 'PW', title: 'the login gate itself refuses: a wrong password, an empty one and the right one, driven through doLogin',
      run: async ctx => {
        // no unit call: doLogin() is the shipped handler, driven the way the login screen drives it
        const r = await ctx.app.run(`
          const tryLogin=async(u,p)=>{ document.getElementById('loginScreen').style.display='flex';
            document.getElementById('app').style.display='none';
            document.getElementById('loginErr').textContent='';
            document.getElementById('loginUser').value=u; document.getElementById('loginPass').value=p;
            await doLogin();   // async now: lockout persistence/delay precede the refusal text
            return {onLogin:document.getElementById('loginScreen').style.display==='flex',
                    appOpen:document.getElementById('app').style.display==='flex',
                    err:document.getElementById('loginErr').textContent};
          };
          const user=C.settings.adminUser||'admin';
          const wrong=await tryLogin(user,'not-the-password');
          const empty=await tryLogin(user,'');
          const hashAsText=await tryLogin(user,String(C.settings.adminPassHash||''));
          const right=await tryLogin(user,'1234');
          return {wrong,empty,hashAsText,right};`);
        ctx.check('a wrong password is refused and the login screen stays up', r.wrong.onLogin === true && r.wrong.appOpen === false, JSON.stringify(r.wrong));
        ctx.check('the refusal is shown to the user', String(r.wrong.err).includes('غير صحيحة'), r.wrong.err);
        ctx.check('an empty password is refused', r.empty.onLogin === true && r.empty.appOpen === false, JSON.stringify(r.empty));
        ctx.check('the stored hash cannot be used as the password', r.hashAsText.onLogin === true && r.hashAsText.appOpen === false, JSON.stringify(r.hashAsText).slice(0, 160));
        ctx.check('the right password opens the program', r.right.appOpen === true && r.right.onLogin === false, JSON.stringify(r.right));
        return r;
      },
    },
    {
      id: 'PW9', group: 'PW', title: 'after migration the clear password is gone from what was actually written to the database',
      run: async ctx => {
        // read the stored row straight out of SQLite, outside the page
        const row = ctx.be.rows('settings').find(x => x.id === 'main') || {};
        const raw = JSON.stringify(row);
        const r = await ctx.app.run(`return {hash:!!pwParse(C.settings.adminPassHash), memClear:C.settings.adminPass};`);
        ctx.check('the settings row on disk has no adminPass field', row.adminPass === undefined, JSON.stringify(Object.keys(row)).slice(0, 200));
        ctx.check('the plain factory password appears nowhere in the stored row', !raw.includes('"1234"') && !raw.includes(':"1234"'), raw.slice(0, 160));
        // R-073 moved the count; this check's subject is hash-instead-of-clear-text, so it takes any count
        ctx.check('the stored row carries a PBKDF2 hash instead', /^pbkdf2-sha256\$\d+\$/.test(String(row.adminPassHash)), String(row.adminPassHash).slice(0, 28));
        ctx.check('memory has no clear password either', r.memClear === undefined && r.hash === true, JSON.stringify(r));
        return { keys: Object.keys(row), hashPrefix: String(row.adminPassHash).slice(0, 20) };
      },
    },
    {
      id: 'PW2', group: 'PW', title: 'every hash carries its own random salt: the same password never produces the same value twice',
      run: async ctx => {
        const r = await ctx.app.run(`
          const a=pwHash('1234'), b=pwHash('1234');
          const pa=pwParse(a), pb=pwParse(b);
          return {a,b,diff:a!==b,
                  saltA:pwB64(pa.salt), saltB:pwB64(pb.salt),
                  verA:pwEqual(pwDerive('1234',pa.salt,pa.iter),pa.hash),
                  verB:pwEqual(pwDerive('1234',pb.salt,pb.iter),pb.hash),
                  wrongA:pwEqual(pwDerive('1235',pa.salt,pa.iter),pa.hash)};`);
        ctx.check('two hashes of the same password differ', r.diff === true, String(r.diff));
        ctx.check('the difference is a fresh salt each time', r.saltA !== r.saltB, JSON.stringify({ a: r.saltA, b: r.saltB }));
        ctx.check('both hashes still verify their own password', r.verA === true && r.verB === true, JSON.stringify({ a: r.verA, b: r.verB }));
        ctx.check('a wrong password does not verify', r.wrongA === false, String(r.wrongA));
        return r;
      },
    },
    {
      id: 'PW3', group: 'PW', title: 'owner 2026-12-24: the plain JSON backup carries literally everything - the password HASH and the licence travel (never a clear password)',
      run: async ctx => {
        // the device has a real password and a real licence before the file is written, or "absent" proves nothing
        const seeded = await ctx.app.run(`
          C.settings.adminPassHash = pwHash('1234');
          await idbPut('settings', C.settings);
          await idbPut('license', { id:'main', name:'مؤسسة ترخيص PW3', key:'LIC-PW3-4C21-9A0F', expiry:'2027-12-31', device:'DEV-PW3' });
          C.license = await idbAll('license');
          return { hash: String(C.settings.adminPassHash||'') };`);
        await ctx.app.run(`await exportData(); return null;`);
        const dir = ctx.be.dialog.dir;
        const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')) : [];
        ctx.check('a backup file was written', files.length === 1, JSON.stringify(files));
        const text = files.length ? fs.readFileSync(path.join(dir, files[0]), 'utf8').replace(/\r\n/g,'\n') : '';
        const clearFound = /"adminPass"\s*:\s*"[^"]/.test(text);
        ctx.check('the device really had a password when the file was written', /^pbkdf2-sha256\$/.test(String(seeded.hash)), String(seeded.hash).slice(0, 24));
        ctx.check('the password hash IS in the file (complete plain export, owner 2026-12-24)', text.includes('"adminPassHash"') && text.includes(String(seeded.hash)), JSON.stringify({ field: text.includes('"adminPassHash"'), hash: text.includes(String(seeded.hash)) }));
        ctx.check('and no clear password is in it', clearFound === false, JSON.stringify(clearFound));
        ctx.check('the licence still travels, as the owner decided', text.includes('LIC-PW3-4C21-9A0F') && text.includes('مؤسسة ترخيص PW3'), 'licence present');
        ctx.check('the rest of the settings is still in the file', text.includes('"invPrefix"') && text.includes('"company"'), 'settings present');
        const after = await ctx.app.run('return String(C.settings.adminPassHash||"");');
        ctx.check("the device's own password is untouched by the export", String(after) === String(seeded.hash), 'device hash unchanged');
        return { files, clearFound, size: text.length, seeded };
      },
    },
    {
      id: 'PW4', group: 'PW', title: 'owner 2026-12-24: restoring a COMPLETE plain file applies its password hash (literally everything round-trips)',
      run: async ctx => {
        const before = await ctx.app.run('return C.settings.adminPassHash;');
        const file = await ctx.app.run(`
          const {data}=await buildBackupData();
          data.settings=Object.assign({},data.settings,{adminPassHash:pwHash('evil')});
          data.integrity=backupIntegrity(data);
          return JSON.stringify(data);`);
        await ctx.app.importText(file, { confirm: [true, false] });
        const r = await ctx.app.run(`
          const after=C.settings.adminPassHash, clear=C.settings.adminPass;
          document.getElementById('loginUser').value=C.settings.adminUser||'admin';
          document.getElementById('loginPass').value='evil'; await doLogin();
          const evilWorks=document.getElementById('loginScreen').style.display==='none';
          if(evilWorks) doLogout();
          document.getElementById('loginPass').value='1234'; await doLogin();
          const deviceWorks=document.getElementById('loginScreen').style.display==='none';
          return {after,clear,evilWorks,deviceWorks};`);
        ctx.check("the file's hash is applied", String(r.after) !== String(before) && /^pbkdf2-sha256\$/.test(String(r.after)), JSON.stringify({ before: String(before).slice(0, 20), after: String(r.after).slice(0, 20) }));
        ctx.check('the file did not put a clear password back', r.clear === undefined, String(r.clear));
        ctx.check("the file's password now opens the program", r.evilWorks === true, String(r.evilWorks));
        ctx.check('and the old device password no longer does', r.deviceWorks === false, String(r.deviceWorks));
        // …but a LEGACY plain file (no completeSecrets) still never plants its password
        const legacy = await ctx.app.run(`
          const {data}=await buildBackupData();
          delete data.completeSecrets;
          data.settings=Object.assign({},data.settings,{adminPassHash:pwHash('legacy-plant')});
          data.integrity=backupIntegrity(data);
          return JSON.stringify(data);`);
        await ctx.app.importText(legacy, { confirm: [true, false] });
        const r2 = await ctx.app.run(`
          doLogout();
          document.getElementById('loginUser').value=C.settings.adminUser||'admin';
          document.getElementById('loginPass').value='legacy-plant'; await doLogin();
          const legacyWorks=document.getElementById('loginScreen').style.display==='none';
          if(legacyWorks) doLogout();
          document.getElementById('loginPass').value='evil'; await doLogin();
          const evilStill=document.getElementById('loginScreen').style.display==='none';
          return {legacyWorks,evilStill};`);
        ctx.check('a legacy plain file does not plant its password', r2.legacyWorks === false && r2.evilStill === true, JSON.stringify(r2));
        return { ...r, ...r2 };
      },
    },
    {
      id: 'PW5', group: 'PW', title: 'a short password is refused and a long one replaces the old one for real',
      run: async ctx => {
        const r = await ctx.app.run(`
          window.__toasts=[]; const o=window.showToast; window.showToast=m=>{ window.__toasts.push(String(m)); o(m); };
          const before=C.settings.adminPassHash;
          document.getElementById('setPass').value='123'; await saveSettings();
          const afterShort=C.settings.adminPassHash;
          document.getElementById('setPass').value='20261234'; await saveSettings();
          const afterLong=C.settings.adminPassHash;
          window.showToast=o;
          document.getElementById('loginUser').value=C.settings.adminUser||'admin';
          document.getElementById('loginPass').value='1234'; await doLogin();
          const oldWorks=document.getElementById('loginScreen').style.display==='none';
          if(oldWorks) doLogout();
          document.getElementById('loginPass').value='20261234'; await doLogin();
          const newWorks=document.getElementById('loginScreen').style.display==='none';
          return {before,afterShort,afterLong,toasts:window.__toasts.slice(),oldWorks,newWorks,min:PW_MIN_LEN,
                  field:document.getElementById('setPass').value};`);
        ctx.check('the minimum length is stated and is four (owner note 9)', r.min === 4, String(r.min));
        ctx.check('a three-character password is refused with a reason', r.afterShort === r.before && r.toasts.some(t => t.includes('4 أرقام على الأقل')), JSON.stringify(r.toasts));
        ctx.check('a longer password is accepted', r.afterLong !== r.before && String(r.afterLong).length > 20, String(r.afterLong).slice(0, 24));
        ctx.check('the old password stops working', r.oldWorks === false, String(r.oldWorks));
        ctx.check('the new password works', r.newWorks === true, String(r.newWorks));
        ctx.check('the field does not keep the typed password', r.field === '', r.field);
        return r;
      },
    },
    {
      id: 'PW6', group: 'PW', title: 'there is no factory password: boot raises no strip item for one, no banner exists, and nothing is blocked',
      run: async ctx => {
        // Read the state a boot leaves, without clearing anything first: a case that deletes the
        // state it then asserts is absent cannot fail on its own subject.
        const r = await ctx.app.run(`
          pwRefreshNotice(); notifyRender();
          const it=NOTIFY_LIST.find(x=>x.key==='password-default');
          const bannerEl=document.querySelector('.pw-banner');
          const bannerShown=!!bannerEl && bannerEl.style.display!=='none';
          document.getElementById('loginUser').value=C.settings.adminUser||'admin';
          document.getElementById('loginPass').value=C.settings.adminPass||''; await doLogin();
          const locked=licLocked();
          const dialogs=document.querySelectorAll('.modal-overlay.open').length;
          document.getElementById('setPass').value='20261234'; await saveSettings();
          pwRefreshNotice(); notifyRender();
          return {item:!!it,title:it&&it.title,bannerShown,locked,dialogs,
                  after:!!NOTIFY_LIST.find(x=>x.key==='password-default'),
                  bannerAfter:!!document.querySelector('.pw-banner')};`);
        ctx.check('no strip item is raised for a default password', r.item === false, String(r.item));
        ctx.check('and no password banner exists in the page at all', r.bannerShown === false, String(r.bannerShown));
        ctx.check('nothing is blocked: the licence is not locked and no dialog is forced', r.locked === false && r.dialogs === 0, JSON.stringify({ locked: r.locked, dialogs: r.dialogs }));
        ctx.check('and setting a password raises neither', r.after === false && r.bannerAfter === false, JSON.stringify({ after: r.after, bannerAfter: r.bannerAfter }));
        return r;
      },
    },
    {
      id: 'PW7', group: 'PW', title: 'the shipped PBKDF2 produces exactly the standard value (cross-checked against node crypto)',
      run: async ctx => {
        const salt = Buffer.alloc(16); salt.fill(3);
        const got = await ctx.app.run(`return pwB64(pwDerive('abc', new Uint8Array(16).fill(3), 1000));`);
        const want = crypto.pbkdf2Sync('abc', salt, 1000, 32, 'sha256').toString('base64');
        ctx.check('the derived key matches the reference implementation', got === want, JSON.stringify({ got, want }));
        const round = await ctx.app.run(`
          const h=pwHash('shop-2026'); const rec=pwParse(h);
          // a stored hash the parser rejects is a failed check, not a thrown case: the guard is the point
          if(!rec) return {ok:false, iter:null, saltLen:null, unparsable:h};
          return {ok:pwEqual(pwDerive('shop-2026',rec.salt,rec.iter),rec.hash), iter:rec.iter, saltLen:rec.salt.length};`);
        ctx.check('a stored hash verifies with its own salt and iteration count', round.ok === true, JSON.stringify(round));
        ctx.check('the iteration count is at or above the current floor and the salt is 16 bytes', round.iter >= 120000 && round.saltLen === 16, JSON.stringify(round));
        return { got, want, round };
      },
    },
  ];
}
