// app.mjs
// Loads the app's real index.html in a DOM (jsdom), with window.__TAURI_INTERNALS__.invoke
// wired to the SQLite backend. Everything the page runs is the shipped code:
// importData(), idbAtomic(), buildBackupData(), autoBackupRun(), refreshDash() ...
// The only things replaced are the OS surfaces a headless test cannot have:
// the file pickers, the WebView chrome, and the confirm/prompt dialogs (answered
// by the test, exactly as a user would).
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

// Same merge copy-dist.js does before the app is packaged.
export function buildHtml(indexPath, licensePath) {
  let html = fs.readFileSync(indexPath, 'utf8').replace(/\r\n/g,'\n');
  const lic = fs.readFileSync(licensePath, 'utf8').replace(/\r\n/g,'\n');
  const MARK = '/*__LICENSE_FILE__*/';
  if (html.split(MARK).length !== 2) throw new Error('license marker missing or duplicated in index.html');
  return html.replace(MARK, () => lic);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function loadApp({ html, backend, bootTimeoutMs = 25000, allowBootFailure = false }) {
  const logs = { errors: [], console: [] };
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => logs.errors.push('jsdomError: ' + (e && e.message)));
  vc.on('error', (...a) => logs.console.push('console.error: ' + a.map(String).join(' ')));
  vc.on('warn', (...a) => logs.console.push('console.warn: ' + a.map(String).join(' ')));

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'https://rikaz.local/',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(win) {
      win.__TAURI_INTERNALS__ = { invoke: (cmd, args) => backend.invoke(cmd, args || {}) }; // Band E RK22: withGlobalTauri off
      // WebView2 has fetch and a web ReadableStream; jsdom does not. The download path
      // under test is the page's own, over a real HTTP server, so the runtime surface is
      // supplied here (same WHATWG API) instead of being re-implemented in the page.
      win.AbortController = AbortController; // same realm as Node fetch, as in WebView2
      // WebView2 has WebCrypto (crypto.subtle) + TextEncoder; jsdom does not. Since
      // 1.3.4 the auto/pre-import backups are encrypted with the program password,
      // so the page's own encryption path needs the same surface here.
      Object.defineProperty(win, 'crypto', { configurable: true, value: globalThis.crypto });
      win.TextEncoder = TextEncoder;
      win.TextDecoder = TextDecoder;
      win.fetch = (input, init) => fetch(input, init);
      win.__fetchCalls = [];
      const _f = win.fetch;
      win.fetch = (input, init) => { win.__fetchCalls.push(String(input && input.url ? input.url : input)); return _f(input, init); };
      win.__dialogs = [];
      win.__toasts = [];
      win.__confirmQueue = [];
      win.__promptQueue = [];
      Object.defineProperty(win, 'confirm', {
        configurable: true, writable: true,
        value: msg => {
          win.__dialogs.push({ type: 'confirm', msg: String(msg) });
          return win.__confirmQueue.length ? win.__confirmQueue.shift() : true;
        },
      });
      Object.defineProperty(win, 'prompt', {
        configurable: true, writable: true,
        value: msg => {
          win.__dialogs.push({ type: 'prompt', msg: String(msg) });
          return win.__promptQueue.length ? win.__promptQueue.shift() : null;
        },
      });
      Object.defineProperty(win, 'alert', { configurable: true, writable: true, value: () => {} });
    },
  });

  const win = dom.window;

  // boot() runs at parse time and hides the splash when it finishes; wait for that.
  const t0 = Date.now();
  let booted = false;
  let bootFailed = false;
  while (Date.now() - t0 < bootTimeoutMs) {
    try {
      if (win.eval('!!(document.getElementById("loginScreen") && document.getElementById("loginScreen").style.display === "flex")')) {
        booted = true;
        break;
      }
      // boot() writes a ❌ status into the splash when it stops with an error
      if (win.eval('((document.getElementById("spSt")||{}).textContent||"").indexOf("❌") === 0')) {
        bootFailed = true;
        break;
      }
    } catch (_) {}
    await sleep(25);
  }
  if (!booted && !allowBootFailure) {
    let splash = '';
    try { splash = win.eval('(document.getElementById("spSt")||{}).textContent || ""'); } catch (_) {}
    throw new Error('app boot did not complete in ' + bootTimeoutMs + 'ms. splash=' + splash + ' errors=' + logs.errors.join(' | '));
  }

  // 1.3.30 direct open shows login before deferred financiers/balances/stock
  // and the background health check finish. Cases bypass the login gate, so
  // wait for both here — otherwise a case seeding/importing immediately races
  // boot work that can overwrite balances/counters from a stale snapshot.
  if (booted) {
    try {
      await Promise.race([
        win.eval('(async()=>{ try{ await _bootDeferred; }catch(e){} try{ await _bootHealth; }catch(e){} return true; })()'),
        sleep(bootTimeoutMs),
      ]);
    } catch (_) {}
  }

  // Band D replaced confirm() with the in-page appConfirm modal; the modal
  // exists in the DOM, so an unanswered appConfirm hangs a case forever.
  // Answer it exactly as confirm is answered (queue + dialog record), so a
  // case stubbing window.confirm still sees the message it was asked.
  win.appConfirm = async msg => !!win.confirm(String(msg == null ? 'متابعة؟' : msg));

  // capture the app's own user-visible toasts (they carry the import result text)
  win.showToast = msg => {
    win.__toasts.push(String(msg));
    try {
      const t = win.document.getElementById('toast');
      if (t) { t.textContent = String(msg); t.style.opacity = '1'; }
    } catch (_) {}
  };

  const ev = code => win.eval(code);
  // run an async body inside the page and bring the value back as plain JSON
  const run = async body => {
    const v = await win.eval('(async () => { ' + body + ' })()');
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  };

  const setFileText = text => { win.__fileText = text; };

  // Drive the app's real import handler exactly as the file input does.
  async function importText(text, { confirm = [], prompt = [], dialog = 'cancel', filename = 'backup.json' } = {}) {
    win.__confirmQueue.length = 0;
    win.__confirmQueue.push(...confirm);
    win.__promptQueue.length = 0;
    win.__promptQueue.push(...prompt);
    win.__dialogs.length = 0;
    win.__toasts.length = 0;
    backend.dialog.mode = dialog;
    win.__fileText = text;
    win.__fileName = filename;
    await run(`
      const file = new File([window.__fileText], window.__fileName, { type: 'application/json' });
      const evt = { target: { files: [file], value: 'x' } };
      await importData(evt);
      return { valueAfter: evt.target.value };
    `);
    return { dialogs: [...win.__dialogs], toasts: [...win.__toasts] };
  }

  // No file selected at all (user pressed import then cancelled the picker).
  async function importNoFile() {
    win.__dialogs.length = 0;
    win.__toasts.length = 0;
    await run(`await importData({ target: { files: [], value: '' } });`);
    return { dialogs: [...win.__dialogs], toasts: [...win.__toasts] };
  }

  const pageState = () => run(`
    const bal = [...BAL.entries()].map(([id, b]) => ({ id, sales: b.sales, paid: b.paid, returns: b.returns||0, adjustments: b.adjustments||0, remain: clRemain(id) }));
    const stores = {};
    for (const st of ['clients','products','delegates','invoices','returns','adjustments','financiers','finTransactions','finSettlements','priceHistory']) {
      try { stores[st] = await idbCount(st); } catch (e) { stores[st] = 'ERR:' + e.message; }
    }
    return {
      counts: stores,
      clients: C.clients.length,
      products: C.products.length,
      delegates: C.delegates.length,
      bal,
      totalDebt: totalDebt(),
      totalFrozenDebt: totalFrozenDebt(),
      settings: {
        company: C.settings.company, nextInvNum: C.settings.nextInvNum,
        nextRetNum: C.settings.nextRetNum, invPrefix: C.settings.invPrefix,
        nextClId: C.settings.nextClId, nextPrId: C.settings.nextPrId, nextDlId: C.settings.nextDlId,
        nextAdjId: C.settings.nextAdjId, nextFinId: C.settings.nextFinId,
        adminUser: C.settings.adminUser, seeded: !!C.settings.seeded,
        autoBackupEnabled: !!(C.settings.autoBackup && C.settings.autoBackup.enabled),
      },
      dbInfoText: (document.getElementById('dbInfo')||{}).textContent || '',
    };
  `);

  // Dashboard tiles after a real refreshDash() render.
  const dashboard = async () => {
    await run(`await refreshDash(); return null;`);
    return run(`
      const g = id => (document.getElementById(id)||{}).innerHTML || '';
      return { s1:g('s1'), s2:g('s2'), s3:g('s3'), s5:g('s5'), s6:g('s6'), s7:g('s7'),
               recentInv:g('recentInv'), topDebtors:g('topDebtors') };
    `);
  };

  const close = () => { try { win.close(); } catch (_) {} };

  return { dom, win, ev, run, importText, importNoFile, pageState, dashboard, close, logs, setFileText, booted, bootFailed };
}

export function tmpDirFor(root, name) {
  const p = path.join(root, name);
  fs.rmSync(p, { recursive: true, force: true });
  fs.mkdirSync(p, { recursive: true });
  return p;
}
