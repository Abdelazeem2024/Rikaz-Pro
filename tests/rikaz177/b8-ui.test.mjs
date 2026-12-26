// B8 (1.1.77): assistant greetings/shop queries, no long in-program text,
// window-first startup order, contrast, print CSS self-contained, privacy.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g,'\n');
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8').replace(/\r\n/g,'\n'));

const coreSrc = html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0];
const { asstAnswer, asstNorm } = new Function(coreSrc + ';return {asstAnswer,asstNorm};')();
const data = {
  todaySales: 1500, todayInvoices: 3, totalDebt: 900,
  topDebtor: { name: 'أحمد', remain: 600 },
  clients: [{ name: 'أحمد', remain: 600 }, { name: 'سارة', remain: -50 }],
  products: [{ name: 'سماد', price: 300, stock: 2, minStock: 5 }, { name: 'مبيد', price: 100, stock: 40, minStock: 5 }],
  delegates: [{ name: 'خالد' }],
};

test('greetings/small-talk matrix — never unanswered', () => {
  const cases = [
    ['السلام عليكم', /وعليكم السلام/], ['السلام عليكم ورحمة الله وبركاته', /وعليكم السلام/],
    ['سلام عليكم', /وعليكم السلام/], ['صباح الخير', /صباح النور/], ['صباح الفل', /صباح النور/],
    ['مساء الخير', /مساء النور/], ['مساء النور', /مساء النور/],
    ['أخبارك إيه؟', /الحمد لله/], ['اخبارك ايه', /الحمد لله/], ['عامل إيه', /الحمد لله/],
    ['إزيك', /الحمد لله/], ['كيف حالك', /الحمد لله/], ['أهلًا', /أهلًا/], ['مرحبا', /أهلًا/],
    ['شكرًا', /العفو/], ['متشكر جدًا', /العفو/], ['مع السلامة', /مع السلامة/],
    ['إنت مين؟', /^مساعدك الشخصي من ريكاز$/], ['الحمد لله تمام', /دايمًا/], ['', /أهلًا/],
    ['كلام عشوائي مالوش معنى', /مش فاهم قصدك/],
  ];
  for (const [q, re] of cases) {
    const a = asstAnswer(q, data);
    assert.ok(a && a.length > 3, 'empty answer for ' + q);
    assert.match(a, re, q + ' -> ' + a);
  }
  assert.equal(asstNorm('السَّلامُ عليكم!'), 'السلام عليكم');
});

test('shop queries from data', () => {
  assert.match(asstAnswer('مبيعات اليوم كام؟', data), /1,500\.00/);
  assert.match(asstAnswer('عدد العملاء كام؟', data), /2 عميل/);
  assert.match(asstAnswer('عدد الأصناف', data), /2 صنف/);
  assert.match(asstAnswer('رصيد أحمد كام؟', data), /600\.00.*مدين/);
  assert.match(asstAnswer('رصيد سارة', data), /دائن/);
  assert.match(asstAnswer('سعر سماد كام؟', data), /300\.00/);
  assert.match(asstAnswer('إيه الأصناف اللي قربت تخلص؟', data), /سماد/);
  assert.match(asstAnswer('أكبر مدين مين؟', data), /أحمد/);
  assert.match(asstAnswer('المصروفات فين؟', data), /إضافة صنف/);
  // assistant page wired
  assert.ok(html.includes('id="page-assistant"') && html.includes('id="sb-assistant"'));
  assert.ok(html.includes("assistant: ()=>{ asstInit(); }"));
});

test('no long static explanations; no false claims', () => {
  const stat = html.split('<script')[0].replace(/<style[\s\S]*?<\/style>/g, '');
  const long = [...stat.matchAll(/>([^<>]{91,})</g)].map(m => m[1].trim()).filter(Boolean);
  assert.deepEqual(long, [], 'long visible text: ' + long.join(' | ').slice(0, 300));
  assert.ok(!html.includes('Smart Cache'));
  assert.ok(!html.includes('raw.githubusercontent')); // N-37 external fetch gone
  assert.ok(html.includes('id="setSalawat"') && html.includes('salawatEnabled'));
});

test('startup window-first order (static)', () => {
  const wins = conf.app.windows;
  assert.equal(wins.find(w => w.label === 'loading').visible, true); // 1.3.35: tiny loading paints first, no black main
  assert.equal(wins.find(w => w.label === 'main').visible, false); // shown by frontend_ready + 20s watchdog
  assert.ok(fs.existsSync(path.join(root, 'loading.html')));
  // heavy work off main thread; setup returns immediately
  assert.match(rust, /std::thread::spawn\(move \|\| \{\s*heavy_startup/);
  assert.ok(rust.indexOf('fn heavy_startup') < rust.indexOf('fn main()'));
  assert.match(rust, /get_webview_window\("loading"\)/); // second click shows it
  assert.ok(rust.includes('startup_status') && rust.includes('heavyStartup'));
  assert.ok(!html.includes('setTimeout(r,600)')); // artificial splash gone
  assert.match(html, /requestAnimationFrame\(\(\)=>requestAnimationFrame/);
  assert.ok(html.includes('startupDiagnostics') && html.includes('rustReady'));
});

test('contrast --td and focus visible', () => {
  const vars = {};
  for (const m of html.matchAll(/--(\w+):(#[0-9a-f]{6})/gi)) vars[m[1]] ??= m[2];
  const lum = hex => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const bg of ['bg', 'bgc', 'bgc2']) assert.ok(ratio(vars.td, vars[bg]) >= 4.5, `--td on --${bg}: ${ratio(vars.td, vars[bg])}`);
  assert.ok(html.includes(':focus-visible{outline:3px solid var(--gb)'));
  assert.ok(html.includes("setAttribute('role','button')") && html.includes("ev.key==='Enter'"));
  assert.ok(!html.includes('var(--card)')); // NEW-U1 (print :root defines --card, screen must not use undefined)
});

test('print CSS self-contained + stale guards', () => {
  const printDoc = html.split('function openPrintWin')[1].split('function printSection')[0];
  for (const v of ['--gb', '--tm', '--td', '--red', '--org', '--brd', '--tx', '--bgc2'])
    assert.ok(printDoc.includes(v + ':'), 'print var ' + v);
  assert.ok(printDoc.includes('.lightbox .stm-final') && printDoc.includes('@font-face'));
  assert.ok(!printDoc.includes('\\n@font-face') && !printDoc.includes('<style>\\n'));
  assert.ok(html.includes("liContent:['liDl','liClId','liCount']"));
  assert.ok(html.includes("showStatement:'stmContent',showLastInv:'liContent'"));
});

test('dashboard privacy + no formulation calculator + dates + expenses UI', () => {
  const dash = html.split('id="page-dashboard"')[1].split('id="page-invoice"')[0];
  assert.ok(dash.includes('لوحة التحكم'));
  for (const bad of ['أكبر المدينين', 'topDebtors', 'agingDash', 'صافي الربح', 'مدين', 'دائن', 'الصافي'])
    assert.ok(!dash.includes(bad), 'dashboard still shows ' + bad);
  assert.ok(!html.includes('topDebtors') && !html.includes('agingDash'));
  for (const bad of ['page-calc','sb-calc','حاسبة التركيبات','حاسبة تكلفة','initCalc','calcUpdate']) assert.ok(!html.includes(bad), 'formulation calculator still reachable: '+bad);
  assert.ok(html.includes("_csvStripCost") && html.includes("['cost','costPrice','unitCost']")); // legacy cost never a CSV column
  assert.ok(!html.includes("toLocaleDateString('ar-EG',{weekday:'short',year"));
  assert.ok((html.match(/type="date"[^>]*lang="ar-EG" dir="ltr"/g) || []).length >= 20);
  assert.ok(/data-act-click="\d+">إضافة صنف<\/button>/.test(html)); // B2 expenses, R-074 delegated
  assert.ok(html.includes('function(event){acctAddExpenseItem()}'));
});

test('WebView2 editions config + docs, version untouched', () => {
  const light = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.light.conf.json'), 'utf8').replace(/\r\n/g,'\n'));
  const full = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.full.conf.json'), 'utf8').replace(/\r\n/g,'\n'));
  assert.equal(light.bundle.windows.webviewInstallMode.type, 'downloadBootstrapper');
  assert.equal(full.bundle.windows.webviewInstallMode.type, 'offlineInstaller');
  assert.equal(conf.bundle.windows.webviewInstallMode.type, 'downloadBootstrapper');
  const doc = fs.readFileSync(path.join(root, 'docs/webview2-editions.md'), 'utf8').replace(/\r\n/g,'\n');
  assert.match(doc, /النسخة الصغيرة فقط/); assert.match(doc, /لا يُبنى/); // owner: light only, full deferred
  const wf = fs.readFileSync(path.join(root, '.github/workflows/tests.yml'), 'utf8').replace(/\r\n/g,'\n');
  assert.match(wf, /edition: \[light\]/); // owner: small edition only now
  assert.equal(conf.version, APP_VERSION);
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
});
