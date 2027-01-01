// Rikaz 1.3.5 — owner UI request 2026-12-24: right pages sidebar fixed with
// its own scroll; opening any page shows it from the top.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');

test('app fills viewport; sidebar and main scroll independently', () => {
  assert.match(html, /#app\{[^}]*height:100dvh[^}]*overflow:hidden\}/);
  assert.match(html, /\.app-body\{[^}]*min-height:0[^}]*overflow:hidden\}/);
  assert.match(html, /\.sidebar\{[^}]*overflow-y:auto[^}]*overscroll-behavior:contain[^}]*min-height:0/);
  assert.match(html, /\.main-content\{[^}]*overflow-y:auto[^}]*overscroll-behavior:contain[^}]*min-height:0/);
  // the old growing layout that let the whole window scroll is gone
  assert.doesNotMatch(html, /#app\{[^}]*min-height:100vh/);
  assert.doesNotMatch(html, /\.app-body\{[^}]*min-height:calc\(100vh/);
});

test('go() scrolls main content to top on every page open', () => {
  const go = html.slice(html.indexOf('function go(name,btn)'));
  const body = go.slice(0, go.indexOf('\nfunction showRep'));
  // note 54: page paints (active + scroll top) BEFORE the heavy render runs
  assert.match(body, /pg\.classList\.add\('active'\);[\s\S]*?_mc\.scrollTop=0; window\.scrollTo\(0,0\);[\s\S]*?requestAnimationFrame\(\(\)=>requestAnimationFrame\(_goRender\)\)/);
  // licence redirect still lands on the activation card afterwards
  assert.ok(body.indexOf('_mc.scrollTop=0') < body.indexOf("licCardSettings')?.scrollIntoView"));
});

test('route mandatory for new customer, legacy warned not blocked', () => {
  const m = html.match(/function clientRouteRequirement\(isNew,route\)\{[\s\S]*?\n\}/);
  assert.ok(m);
  const fn = new Function(m[0] + ';return clientRouteRequirement;')();
  assert.match(fn(true, '').error, /خط السير إلزامي للعميل الجديد/);
  assert.match(fn(true, '   ').error, /إلزامي/);
  assert.deepEqual(fn(true, 'خط الجيزة'), { error: '', warning: '' });
  const legacy = fn(false, '');
  assert.equal(legacy.error, '');
  assert.match(legacy.warning, /بلا خط سير/);
  assert.match(html, /const _rtReq=clientRouteRequirement\(!editId,document\.getElementById\('clRoute'\)\.value\);\s*\n\s*if\(_rtReq\.error\) return showToast/);
  assert.match(html, /خط السير ✱.*إلزامي للعميل الجديد/);
});

test('invoice item smart search: first letters show registered only', () => {
  const norm = html.match(/function arNormName\(v\)\{[\s\S]*?\n\}/)[0];
  const match = html.match(/function arNameMatch\(name,query\)\{[\s\S]*?\n\}/)[0];
  const arNameMatch = new Function(norm + match + ';return arNameMatch;')();
  const products = [{ name: 'كالسيوم سائل' }, { name: 'مبيد حشري' }, { name: 'سماد ورقي' }];
  assert.deepEqual(products.filter(p => arNameMatch(p.name, 'كا')).map(p => p.name), ['كالسيوم سائل']);
  assert.deepEqual(products.filter(p => arNameMatch(p.name, 'سم')).map(p => p.name), ['سماد ورقي']);
  assert.deepEqual(products.filter(p => arNameMatch(p.name, 'غير موجود')), []);
  const drop = html.slice(html.indexOf('function renderInvProdDrop'), html.indexOf('function filterInvProd'));
  assert.doesNotMatch(drop, /quickAdd|كصنف جديد/);
  assert.match(html, /function closeInvProdDrop[\s\S]*?الصنف غير مسجّل/);
});

test('item type shows on selection in new invoice', () => {
  const sel = html.slice(html.indexOf('function selectInvProd'), html.indexOf('function calcTotals'));
  // type falls back to the registered product, then paints the type column
  assert.match(sel, /if\(!itemType\)\{ const _pr=C\.products\.find\(pr=>acctSameId\(pr\.id,prodId\)\); if\(_pr\) itemType=_pr\.itemType\|\|''; \}/);
  assert.match(sel, /typeDisp\.textContent=itemType\|\|'—'/);
  assert.match(sel, /row\.querySelector\('\.ir-itype'\)\.value=itemType\|\|''/);
  // dropdown itself names the type beside each registered item
  const drop = html.slice(html.indexOf('function renderInvProdDrop'), html.indexOf('function filterInvProd'));
  assert.match(drop, /esc\(p\.itemType\|\|''\)/);
  // typing a new search clears the stale type instead of showing the old one
  const filt = html.slice(html.indexOf('function filterInvProd'), html.indexOf('function openInvProdDrop'));
  assert.match(filt, /_td\.textContent='—'/);
});

test('invoice accepts zero or insufficient available stock', () => {
  assert.doesNotMatch(html, /الكمية أكبر من المخزون المتاح|سيصير المخزون سالبًا\. متابعة الحفظ/);
  assert.match(html, /no available-stock requirement; invoice saves even at zero\/insufficient stock/);
});

test('smart search in every non-dropdown entity field', () => {
  // ranking + exact-unique helpers behave
  const norm = html.match(/function arNormName\(v\)\{[\s\S]*?\n\}/)[0];
  const match = html.match(/function arNameMatch\(name,query\)\{[\s\S]*?\n\}/)[0];
  const rank = html.match(/function arNameRank\(name,query\)\{[\s\S]*?\n\}/)[0];
  const sort = html.match(/function ssRankSort\(list,query,nameFn\)\{[\s\S]*?\n\}/)[0];
  const exact = html.match(/function ssExactUnique\(list,text,nameFn\)\{[\s\S]*?\n\}/)[0];
  const fns = new Function(norm + match + rank + sort + exact + ';return {ssRankSort,ssExactUnique};')();
  const pool = [{name:'محمد علي الكبير'},{name:'علي محمد'},{name:'محمد'}];
  assert.equal(fns.ssRankSort(pool.filter(p=>true),'محمد',p=>p.name)[0].name,'محمد');
  assert.equal(fns.ssExactUnique(pool,'محمد علي الكبير',p=>p.name).name,'محمد علي الكبير');
  assert.equal(fns.ssExactUnique([{name:'أحمد'},{name:'احمد'}],'أحمد',p=>p.name),null);
  // all 7 client fields resolve typed full name on blur
  for (const fn of ['selectInvCl','selectRetCl','selectStmCl','selectAdjCl','selectBlCl','selectLiCl','selectSplitCl'])
    assert.match(html, new RegExp("ssResolveClient\\('[^']+','[^']+',"+fn+"\\)"), fn);
  // return + custody item blur resolvers, registered-only message
  assert.match(html, /function closeRetProdDrop[\s\S]*?ssExactUnique\(C\.products,typed/);
  assert.match(html, /function custodyProdClose[\s\S]*?ssExactUnique\(C\.products,sEl\.value/);
  // list/global filters use Arabic-normalized match, not raw includes on names
  assert.match(html, /arNameMatch\(cl\.name\|\|'',q\)/);
  assert.match(html, /arNameMatch\(pr\.name\|\|'',q\)/);
  assert.match(html, /arNameMatch\(fin\.name\|\|'',q\)/);
  assert.match(html, /arNameMatch\(c\.name\|\|'',q\)/);
  assert.doesNotMatch(html, /\(c\.name\|\|''\)\.toLowerCase\(\)\.includes\(q\)/);
  // free-value fields suggest existing values from first letters
  for (const [fid,dl] of [['clRoute','dlRoutes'],['prUnit','dlUnits'],['expNewItem','dlExpItems'],['clName','dlClientNames'],['prName','dlProdNames'],['dlName','dlDelegateNames'],['supName','dlSupplierNames'],['finName','dlFinNames']]) {
    assert.match(html, new RegExp('id="'+fid+'" list="'+dl+'"'), fid);
    assert.match(html, new RegExp('<datalist id="'+dl+'">'), dl);
  }
  assert.match(html, /function ssFillSuggest\(\)/);
});

test('startup: loading-first — tiny window paints, main on frontend_ready, heavy work behind login', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8').replace(/\r\n/g, '\n'));
  const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g, '\n');
  const wins = conf.app.windows;
  const loading = wins.find(w => w.label === 'loading');
  const main = wins.find(w => w.label === 'main');
  // 1.3.35 owner: ~40s startup, 10s black. The 259-byte loading window
  // paints instantly; main (1.5MB page) stays hidden until its splash is
  // parsed (frontend_ready), with a 3s watchdog — never a black main.
  assert.equal(main.visible, false, 'main hidden until splash parsed');
  assert.equal(loading.visible, true, 'tiny loading window shown first');
  const bg = (html.match(/--bg:(#[0-9a-f]{6})/i) || [])[1];
  assert.ok(bg, 'theme --bg present');
  assert.equal(main.backgroundColor, bg);
  assert.match(html, /id="splash"/, 'in-page splash present');
  assert.match(rust, /std::thread::spawn\(move \|\| \{\s*heavy_startup/, 'heavy init off main thread');
  assert.match(rust, /fn frontend_ready\(app: tauri::AppHandle/, 'frontend_ready shows main');
  assert.ok(rust.includes('Duration::from_secs(3)'), '3s watchdog shows main if signal never arrives');
  // login shows before financiers/balances/stock/health; doLogin awaits
  // the deferred work so no half-built figures ever show.
  const bootAt = html.indexOf('async function boot()');
  const loginAt = html.indexOf("document.getElementById('loginScreen').style.display='flex';", bootAt);
  const balAt = html.indexOf('await rebuildAllBalances()', bootAt);
  assert.ok(loginAt > -1 && balAt > loginAt, 'login shown before balance rebuild');
  assert.match(html, /if\(_bootDeferred&&!_bootDeferredDone\)\{[^}]*await _bootDeferred/, 'doLogin gates on deferred boot only while pending');
  assert.match(html, /if\(_loginBusy\) return; _loginBusy=true;/, 'login re-entrancy guard');
});

test('password minimum: program 4 digits; profits >=4 alnum, 1234 accepted (owner 2027-01-01)', () => {
  assert.match(html, /const PW_MIN_LEN=4;/);
  assert.match(html, /function pwDigitsOk\(p\)/);
  assert.match(html, /if\(p&&!pwDigitsOk\(p\)\)\{/);
  assert.doesNotMatch(html, /1234 كلمة معروفة ومرفوضة/);
  assert.match(html, /if\(!pwDigitsOk\(p1\)\)\{ err\.textContent='كلمة المرور '/);
  assert.doesNotMatch(html, /length<PW_MIN_LEN/);
  assert.match(html, /أرقام على الأقل — أرقام فقط/);
  // verify paths never enforce digits: existing passwords still open
  assert.doesNotMatch(html, /pwDigitsOk\(adm\)|pwDigitsOk\(document/);
});
test('WhatsApp everywhere sends a real report PDF file, not text (owner note 10)', () => {
  // Inventory: 16 report buttons + statement + custody + settlements/lists/financier = 23 surfaces, and
  // every one funnels into the same PDF flow (waShareReport/Statement ->
  // waOpenConfirm -> save PDF -> open WhatsApp). No other WhatsApp surface.
  const outs = [...html.matchAll(/data-fn-click="waShareReport" data-args-click='\["([A-Za-z]+)"\]'/g)]
    .map(m => m[1]).sort();
  assert.deepEqual(outs, ['acctSummary','liContent','rBalOut','rBsOut','rClOut','rDailyOut','rDlOut',
    'rExpOut','rLiOut','rMonthOut','rOverdueOut','rPerfOut','rRetOut','rRtOut',
    'rSettleOut','rSplitOut']);
  assert.equal((html.match(/data-fn-click="waShareStatement"/g) || []).length, 1);
  assert.equal((html.match(/data-fn-click="custodyWaReport"/g) || []).length, 1);
  assert.match(html, /function custodyWaReport\(\)\{ waShareReport\('custRepOut'\); \}/);
  assert.equal((html.match(/💬 واتساب/g) || []).length, 26); // 24 buttons (incl. invoice) + modal title x2 (owner 2027-01-01)
  for (const fn of ['waSettlements','waListClients','waListProducts','waListDelegates','waFinStatement'])
    assert.ok(html.includes('data-fn-click="'+fn+'"'), fn+' button on its page');
  // The old text flow is gone everywhere: no message textarea, no copy-text.
  assert.doesNotMatch(html, /id="waText"|waCopyText|نسخ النص|waPdfHint/);
  assert.match(html, /إرسال واتساب — الملف مرفق/);
  assert.match(html, /أرفق ملف PDF من 📎/);
  // Pure core: filename is the report name (+ customer/delegate), sanitized.
  const core = html.slice(html.indexOf('/*WA-CORE-START*/'), html.indexOf('/*WA-CORE-END*/'));
  const wa = new Function(core + ';return {waPdfFileName,waPdfBuild,waBytesToB64,waB64ToBytes,waBuildUrl};')();
  assert.equal(wa.waPdfFileName({ title: 'كشف حساب', name: 'أحمد' }), 'كشف حساب_أحمد.pdf');
  assert.equal(wa.waPdfFileName({ title: 'تقرير العهد', name: 'محمود', nameKind: 'delegate', fileSubject: 'محمود' }), 'تقرير العهد_محمود.pdf');
  assert.equal(wa.waPdfFileName({ title: 'التقرير اليومي' }), 'التقرير اليومي.pdf');
  assert.equal(wa.waPdfFileName({ title: 'a/b:c*d?e' }), 'a b c d e.pdf');
  assert.equal(wa.waPdfFileName({}), 'تقرير.pdf');
  assert.ok(!/[\\/:*?"<>|]/.test(wa.waPdfFileName({ title: 'x/y', name: 'a:b' })));
  // PDF builder: real bytes, xref offsets point at their objects, Arabic
  // title in /Title, one DCTDecode image per page, %%EOF terminator.
  const jpeg = new Uint8Array([0xFF,0xD8,0xFF,0xE0,1,2,3,0xFF,0xD9]);
  const pdf = wa.waPdfBuild([{ jpeg, w: 1240, h: 1754 }, { jpeg, w: 1240, h: 1754 }], 'كشف حساب');
  const txt = Buffer.from(pdf).toString('latin1');
  assert.ok(txt.startsWith('%PDF-1.4'));
  assert.ok(txt.trimEnd().endsWith('%%EOF'));
  assert.equal((txt.match(/\/DCTDecode/g) || []).length, 2);
  assert.match(txt, /\/Count 2/);
  const titleHex = txt.match(/\/Title <([0-9A-F]+)>/)[1];
  assert.ok(titleHex.startsWith('FEFF'));
  let title = '';
  for (let i = 4; i < titleHex.length; i += 4)
    title += String.fromCharCode(parseInt(titleHex.slice(i, i + 4), 16));
  assert.equal(title, 'كشف حساب');
  const xrefAt = Number(txt.match(/startxref\n(\d+)\n/)[1]);
  assert.equal(txt.slice(xrefAt, xrefAt + 4), 'xref');
  const entries = txt.slice(xrefAt).split('\n').slice(3, 3 + 9);
  entries.forEach((line, i) => {
    const off = Number(line.slice(0, 10));
    assert.equal(txt.slice(off, off + String(i + 1).length + 6), (i + 1) + ' 0 obj', 'xref ' + (i + 1));
  });
  assert.throws(() => wa.waPdfBuild([], 'x'));
  assert.throws(() => wa.waPdfBuild([{ jpeg: new Uint8Array([1,2,3]), w: 1, h: 1 }], 'x'));
  assert.deepEqual([...wa.waB64ToBytes(wa.waBytesToB64(pdf))], [...pdf]);
  // Flow: PDF is generated from the full rendered report DOM and saved
  // BEFORE WhatsApp opens; a cancelled save never opens WhatsApp; wa.me
  // carries only the short caption, never the report text/lines.
  assert.match(html, /waPdfBlocksFromDom\(_pdfSrcEl\)/);
  assert.match(html, /invoke\('save_file_dialog_base64',\s*\n?\s*\{filename:_waCurrent\.filename,contentBase64:waBytesToB64\(pdf\)\}\)/);
  const openNow = html.slice(html.indexOf('async function waSaveAndOpenWhatsApp()'),
    html.indexOf('async function waRevealPdf()'));
  assert.ok(openNow.indexOf('waSavePdfFile()') < openNow.indexOf("invoke('open_whatsapp'"),
    'save before open');
  assert.match(openNow, /if\(!saved\)\{ showToast\('❌ لم يُحفظ ملف PDF — لم يفتح واتساب'\); return false; \}/);
  assert.match(openNow, /waBuildUrl\(_waCurrent\.phone\.ok\?_waCurrent\.phone\.digits:null,_waCurrent\.caption\)/);
  assert.doesNotMatch(openNow, /_waCurrent\.text|snap\.text|waReportText/);
  assert.match(html, /تم فتح واتساب — أرفق ملف PDF من 📎 ثم اضغط إرسال/);
  assert.ok(!html.includes('تم الإرسال'), 'never claims sent');
  // Custody snapshot now carries its report title for the filename.
  assert.match(html, /waSnapSet\('custRepOut',\{kind:'custody',title:'تقرير العهد'/);
  // Rust: PDF accepted beside Excel with magic check; reveal registered.
  const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(rust, /fn binary_save_kind/);
  assert.match(rust, /&bytes\[0\.\.5\] != b"%PDF-"/);
  assert.match(rust, /let ext = binary_save_kind\(&filename, &bytes\)\?;/);
  assert.match(rust, /fn reveal_saved_file/);
  assert.match(rust, /revocation_apply, open_whatsapp, reveal_saved_file,/);
  assert.match(html, /invoke\('reveal_saved_file',\{path:_waCurrent\.savedPath\}\)/);
});

test('last-invoice-by-route total = sum of balance column = total customer debt (owner note 11)', async () => {
  // Execute the shipped generator itself with a stub ledger/book.
  const seg = html.slice(html.indexOf('async function genLastInvRep()'),
    html.indexOf('function printLastInvRep()'));
  const frozen = html.slice(html.indexOf('function _frozenNamed('),
    html.indexOf('function _ledgerCards('));
  const run = async (ledgerRows, invoices) => {
    const out = { innerHTML: '' };
    let snap = null;
    const led = { rows: ledgerRows, total: { debit: 0, credit: 0, closing: 0 },
      frozenRows: ledgerRows.filter(r => r.frozen), orphanRows: ledgerRows.filter(r => r.orphan) };
    const fn = new Function('deps', `
      const {acctId,_repVal,acctLoadBook,acctAging,td,acctClientLedger,acctKey,
        acctAgeDays,n2,esc,fmt,dTxt,remLabel,waSnapSet,C,document,isoDate,acctDocDelegate,_repCols} = deps;
      ${frozen}
      ${seg}
      return genLastInvRep;`)({
      acctId: v => v || null, _repVal: () => '',
      acctLoadBook: async () => ({ invoices }),
      acctAging: () => ({ rows: [] }), td: () => '2026-12-24',
      acctClientLedger: () => led, acctKey: id => String(id),
      acctAgeDays: () => 3,
      n2: v => Math.round((Number(v) || 0) * 100) / 100,
      esc: s => String(s), fmt: v => String(Math.round((Number(v) || 0) * 100) / 100),
      dTxt: d => d,
      remLabel: rem => { const v = Math.round((Number(rem) || 0) * 100) / 100;
        return v > 0 ? 'مدين' : v < 0 ? 'دائن (له)' : 'مسدد'; },
      waSnapSet: (id, s) => { snap = s; },
      isoDate: d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : null,
      acctDocDelegate: (doc, cd) => (doc && doc.delegateId != null && doc.delegateId !== '')
        ? doc.delegateId : (doc && doc.delegateFrozenNone ? null : cd),
      C: { settings: { invPrefix: 'INV' } }, _repCols: () => new Set(['route','since','overdue']),
      document: { getElementById: () => out },
    });
    await fn();
    return { html: out.innerHTML, snap };
  };
  const row = (key, name, closing, extra = {}) =>
    ({ key, name, closing, route: 'الجيزة', frozen: false, orphan: false, movement: closing, ...extra });
  const inv = (clientId, num) => ({ clientId, num, date: '2026-12-20' });
  // Hand example: مدين 500 + دائن -200 + مسدد 0 + مجمّد مدين 1,250.50
  // = 1,550.50 total customer debt, frozen included and named as included.
  let r = await run(
    [row('1', 'أ', 500), row('2', 'ب', -200), row('3', 'ج', 0),
     row('4', 'د', 1250.50, { frozen: true })],
    [inv(1, 1), inv(2, 2), inv(3, 3), inv(4, 4)]);
  assert.match(r.html, /<tfoot>.*الإجمالي \(شامل المجمّد\)<\/b><\/td><td><b>1550\.5 \(مدين\)<\/b>/);
  assert.match(r.html, /رصيده المشمول في الإجمالي 1250\.5/);
  assert.match(r.html, /مجمّد داخل الإجمالي/);
  assert.doesNotMatch(r.html, /مستثنى|يستثني المجمّد من الإجمالي/);
  assert.equal(r.snap.closing, 1550.50);
  assert.deepEqual(r.snap.lines.slice(1).map(l => [l.label, l.value]),
    [['مدين', 1750.50], ['دائن', 200], ['إجمالي عمود الرصيد (شامل المجمّد)', 1550.50]]);
  // Credit-only: total is negative and labelled دائن (له), never flipped.
  r = await run([row('1', 'أ', -300), row('2', 'ب', -50.25)], [inv(1, 1), inv(2, 2)]);
  assert.match(r.html, /<tfoot>.*<b>الإجمالي<\/b><\/td><td><b>-350\.25 \(دائن \(له\)\)<\/b>/);
  assert.equal(r.snap.closing, -350.25);
  // Empty: total 0 مسدد, no NaN, snapshot closing 0.
  r = await run([], []);
  assert.match(r.html, /<tfoot>.*<b>الإجمالي<\/b><\/td><td><b>0 \(مسدد\)<\/b>/);
  assert.doesNotMatch(r.html, /NaN/);
  assert.equal(r.snap.closing, 0);
  // Balance with no invoice still counts (debt is debt); zero/no-invoice adds nothing.
  r = await run([row('1', 'أ', 700), row('2', 'ب', 0)], []);
  assert.match(r.html, /<tfoot>.*<b>700 \(مدين\)<\/b>/);
  assert.equal(r.snap.lines[0].value, 1);
});

test('assistant understands Egyptian client-debt phrasings (owner note 12)', () => {
  const core = html.slice(html.indexOf('/*B8-CORE-START*/'), html.indexOf('/*B8-CORE-END*/'));
  const A = new Function(core + ';return{asstAnswer,asstAnswerCtx};')();
  const data = { todaySales: 1500, todayInvoices: 3, yesterdaySales: 900, yesterdayInvoices: 2,
    totalDebt: 1450.50, topDebtor: { name: 'أحمد', remain: 1250.50 },
    clients: [{ name: 'أحمد', phone: '0100', remain: 1250.50 }, { name: 'سارة', phone: '', remain: -200 },
      { name: 'خالد', phone: '', remain: 0 }, { name: 'محمد', phone: '', remain: 200 }],
    products: [{ name: 'سماد ورقي', price: 300, stockDerived: 2, minStock: 5 }],
    delegates: [{ name: 'محمود' }],
    custody: [{ name: 'محمود', loadedToday: [], rows: [{ name: 'سماد ورقي', qty: 6 }], deductions: [], warnings: [] }],
    expensesToday: 10, expensesTotal: 90 };
  // named client, every Egyptian shape — number always from the program
  for (const q of ['مديونية أحمد كام؟', 'الفلوس اللي على أحمد كام؟', 'أحمد عليه كام؟',
    'أحمد مديون بكام؟', 'ديون أحمد كام؟', 'باقي على أحمد كام؟', 'لينا عند أحمد كام؟',
    'حساب أحمد كام؟', 'صباح الخير، مديونية أحمد كام؟', 'شكرًا، الفلوس اللي على أحمد كام؟'])
    assert.match(A.asstAnswer(q, data), /أحمد.*1,250\.50/, q);
  assert.match(A.asstAnswer('صباح الخير، مديونية أحمد كام؟', data), /صباح النور/);
  // credit / settled are never shown as a negative debt
  assert.match(A.asstAnswer('مديونية سارة كام؟', data), /لا شيء.*له عندنا 200\.00/);
  assert.doesNotMatch(A.asstAnswer('مديونية سارة كام؟', data), /-200/);
  assert.match(A.asstAnswer('الفلوس اللي على خالد؟', data), /مصفّى.*0\.00/);
  // plural / total shapes, with the top debtor named from the program
  for (const q of ['مديونية العملاء كام؟', 'الفلوس اللي على العملاء كام؟',
    'إجمالي المديونيات كام؟', 'ديون كام؟', 'الفلوس اللي لينا بره كام؟'])
    assert.match(A.asstAnswer(q, data), /إجمالي مديونيات العملاء.*1,450\.50.*أكبر مدين أحمد/, q);
  for (const q of ['مين عليه أكتر؟', 'أكتر عميل مديون مين؟', 'أكبر مدين مين؟'])
    assert.match(A.asstAnswer(q, data), /أكبر مدين: أحمد — 1,250\.50/, q);
  // bare singular: asks who, still gives the total; with context it answers it
  assert.match(A.asstAnswer('مديونية العميل', data), /مديونية مين؟.*1,450\.50/);
  assert.match(A.asstAnswer('الفلوس اللي على العميل', data), /مديونية مين؟/);
  assert.match(A.asstAnswerCtx('مديونية العميل', data, { clientName: 'محمد', topic: 'client' }).text,
    /الفلوس اللي على محمد: 200\.00/);
  // sequential conversation: balance -> his debt -> another client -> all -> biggest
  let r = A.asstAnswerCtx('رصيد أحمد كام؟', data, {});
  r = A.asstAnswerCtx('ومديونيته؟', data, r.ctx);
  assert.match(r.text, /الفلوس اللي على أحمد: 1,250\.50/);
  r = A.asstAnswerCtx('والفلوس اللي على سارة؟', data, r.ctx);
  assert.match(r.text, /سارة.*200\.00/);
  r = A.asstAnswerCtx('طب والعملاء كلهم؟', data, r.ctx);
  assert.match(r.text, /1,450\.50/);
  r = A.asstAnswerCtx('ومين أكبر واحد فيهم؟', data, r.ctx);
  assert.match(r.text, /أكبر مدين: أحمد/);
  // figures re-read from the program, context stores names only
  const d2 = JSON.parse(JSON.stringify(data)); d2.clients[0].remain = 777;
  r = A.asstAnswerCtx('مديونية أحمد كام؟', data, {});
  assert.match(A.asstAnswerCtx('والفلوس اللي عليه؟', d2, r.ctx).text, /777\.00/);
  // no hijacks: phone, custody, supplier/delegate debt, sales stay theirs
  assert.match(A.asstAnswer('موبايل أحمد كام؟', data), /0100/);
  assert.match(A.asstAnswer('عهدة محمود ايه؟', data), /عهدة محمود/);
  assert.doesNotMatch(A.asstAnswer('مديونية المورد كام؟', data), /1,450\.50/);
  assert.match(A.asstAnswer('مديونية المورد كام؟', data), /المورد كيان منفصل/);
  assert.doesNotMatch(A.asstAnswer('الفلوس اللي على المندوب كام؟', data), /1,450\.50/);
  assert.match(A.asstAnswer('مبيعات اليوم كام؟', data), /1,500\.00/);
});

test('why-this-number pill far-left top beside name, no raw span leak (owner note 13)', () => {
  // Execute the shipped functions themselves, with the REAL periodTxt
  // (its <span> date markup is what leaked raw into the card before).
  const grab = re => html.match(re)[0];
  const n2 = v => Math.round((Number(v) || 0) * 100) / 100;
  const fmt = v => n2(v).toFixed(2);
  const core = html.slice(html.indexOf('/*BAND183B-CORE-START*/'),
    html.indexOf('/*BAND183B-CORE-END*/'));
  const waCore = html.slice(html.indexOf('/*WA-CORE-START*/'),
    html.indexOf('/*WA-CORE-END*/'));
  const F = new Function('n2', `
    ${grab(/function esc\(v\)\{[^\n]*\}/)}
    ${grab(/function dTxt\(value, mode='html'\)\{[\s\S]*?\n\}/)}
    ${grab(/const periodTxt=[^\n]*/)}
    ${grab(/function waPeriodLabel\(from,to\)\{[\s\S]*?\n\}/)}
    ${waCore}
    ${core}
    return {esc,periodTxt,waPeriodLabel,stmBreakdown,stmWaLines,waReportText};`)(n2);
  const bd = F.stmBreakdown({ opening: 100, sales: 500, count: 1, collections: 200,
    colCount: 1, closing: 400, returnsGross: 0, retDeducted: 0, cashRefund: 0, retCount: 0 });
  assert.equal(bd.ok, true);
  // the leak source is real: periodTxt carries span markup for the header
  assert.match(F.periodTxt('2026-01-01', '2026-01-31'), /<span dir="ltr"/);
  assert.equal(F.waPeriodLabel('2026-01-01', '2026-01-31'), 'من 2026-01-01 إلى 2026-01-31');
  assert.ok(!html.includes('function stmWhyHtml'));
  assert.ok(!html.includes('stm-why'));
  assert.ok(!html.includes('whyCard'));
  assert.equal((html.match(/stmHeadOne\+clientInfo(?!\+whyCard)/g) || []).length, 2);
  const printStm = html.slice(html.indexOf('function printStm()'),
    html.indexOf('async function showLastInv()'));
  assert.ok(!printStm.includes('stm-why'));
  const pdfBlocks = html.slice(html.indexOf('function waPdfBlocksFromDom'),
    html.indexOf('async function waPdfMake'));
  assert.ok(!pdfBlocks.includes('stm-why'));
  assert.match(pdfBlocks, /waPdfHidden\(child\)/);
  // WhatsApp text surface: same breakdown, plain period, no span leak
  const text = F.waReportText({ title: 'كشف حساب', name: 'أحمد سامي',
    periodLabel: 'الفترة: ' + F.waPeriodLabel('2026-01-01', '2026-01-31'),
    lines: F.stmWaLines(bd) }, fmt);
  assert.match(text, /م \/ أحمد سامي/);
  assert.match(text, /الفترة: من 2026-01-01 إلى 2026-01-31/);
  assert.match(text, /الرصيد الختامي: 400\.00 جنيه \(مدين\)/);
  assert.doesNotMatch(text, /<span|&lt;/);
});

test('liquidation + performance reports open with NO password (owner note 14)', () => {
  // Both report generators: no owner-password gate at all — not pwGuard,
  // not the gate modal, not a prompt. They render on the first press even
  // when an owner password is set and the session is locked (cases D2P/D2S
  // execute exactly that; mutations M403/M404 re-add the gate and must die).
  const perf = html.slice(html.indexOf('async function genPerfRep(){'),
    html.indexOf('function printPerfRep()'));
  const settle = html.slice(html.indexOf('async function genClientSettleRep(){'),
    html.indexOf('function printClientSettleRep()'));
  for (const [name, body] of [['genPerfRep', perf], ['genClientSettleRep', settle]]) {
    assert.ok(body.length > 200, name + ' body found');
    assert.doesNotMatch(body, /pwGuard\(|pwGate|pwProfit|prompt\(/, name);
    assert.match(body, /note14 \(owner 2026-12-24\): .* opens with NO password/, name);
  }
  // entry points carry no password either: panel open, period shortcuts, print
  const showRep = html.slice(html.indexOf('function showRep(type)'),
    html.indexOf('// ═', html.indexOf('function showRep(type)')));
  assert.doesNotMatch(showRep, /pwGuard\(|pwGate|prompt\(/);
  assert.match(html, /function settleShortcut\(kind\)\{[\s\S]*?genClientSettleRep\(\);\n\}/);
  assert.doesNotMatch(html.slice(html.indexOf('function printPerfRep()'),
    html.indexOf('function printPerfRep()') + 200), /pwGuard\(/);
  assert.doesNotMatch(html.slice(html.indexOf('function printClientSettleRep()'),
    html.indexOf('function printClientSettleRep()') + 200), /pwGuard\(/);
  // the owner-password gate itself is untouched where it still belongs:
  // financiers + profits page (owner 2026-12-26): definition + financiers
  // + profits entry/render/tab/customer + financier-statement save/WhatsApp = 14
  assert.equal((html.match(/pwGuard\(/g) || []).length, 16); // +financier notification/open gate
  for (const fn of ['function refreshFinStats(){', 'function renderFinanciers(){',
                    'function renderFinDetail(finId){', 'function printFinStatement(finId){'])
    assert.match(html.slice(html.indexOf(fn), html.indexOf(fn) + 120),
      /if\(!pwGuard\(\)\) return;/, fn);
});

test('reports fit screen and page: wrap everywhere, no wider than page (owner note 15)', () => {
  // inventory: every stamped report surface (14 reports + statement +
  // custody + commissions + treasury + client history = 19 outputs; note20)
  const specs = html.slice(html.indexOf('const _REPORT_SPECS={'),
    html.indexOf('};', html.indexOf('const _REPORT_SPECS={')));
  const outs = [...specs.matchAll(/^\s{2}(\w+):\[/gm)].map(m => m[1]);
  assert.deepEqual(outs.sort(), ['acctSummary','custRepOut','liContent',
    'rBalOut','rBsOut','rClOut','rDailyOut','rDlOut','rExpOut','rLiOut',
    'rMonthOut','rOverdueOut','rPerfOut','rRetOut','rRtOut','rSettleOut','rSplitOut',
    'stmContent'].sort());
  for (const id of outs) assert.ok(html.includes('id="' + id + '"'), id + ' on screen');
  // every print entry point routes through the one print path (prOpen);
  // the only .print() in the program is the preview toolbar's
  assert.equal((html.match(/\.print\(\)/g) || []).length, 1);
  for (const fn of ['printDailyRep','printMonthlyRep','printClRep','printDlRep',
      'printRouteRep','printLastInvRep','printBsRep','printPerfRep',
      'printOverdueRep','printClientSettleRep','printBalanceRep','printReturnsRep',
      'printExpensesRep','printSplitRep','printAcctSummary',
      'custodyPrintReport','printStm','printClientHistory','printClients',
      'printProducts','printDelegates','printFinStatement','printClientSettlements'])
    assert.match(html, new RegExp('function ' + fn + '\\('), fn);
  // screen fit: headers/cells wrap (one long word too), report children may
  // not force a min-width past the card, narrow windows tighten cells
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /th\{white-space:normal;overflow-wrap:anywhere\}/);
  assert.match(head, /td\{overflow-wrap:anywhere\}/);
  assert.match(head, /\[id\$="Out"\] \*[^}]*\{min-width:0;max-width:100%\}/);
  assert.match(head, /@media\(max-width:1200px\)\{\s*th\{padding:7px 6px/);
  assert.match(head, /@media\(max-width:800px\)\{\s*th\{padding:5px 4px[^}]*\}\s*td\{padding:5px 4px/);
  assert.doesNotMatch(html, /th\{[^}]*white-space:nowrap/);
  assert.doesNotMatch(html, /\.lightbox th\{[^}]*white-space:nowrap/);
  // print fit: same wrap inside the page, inline min-width/nowrap defeated,
  // printed width is the content width (thermal 48/72mm printable, not
  // page-minus-margin 54/76mm), preview inner width equals printed width
  const pr = html.split('function prCss')[1].split('function prOpen')[0];
  assert.match(pr, /th,td\{[\s\S]*?overflow-wrap:anywhere/); assert.match(pr,/table-layout:fixed/);
  assert.match(pr, /th \*,td \*\{white-space:normal!important;overflow-wrap:anywhere\}/);
  assert.match(pr, /\.pcontent \*\{min-width:0!important;max-width:100%\}/);
  assert.match(pr, /\.pcontent\{margin:0 auto;padding:0;width:\$\{Number\(prContentWidthMm\(cfg\)\)\}mm;max-width:100%/);
  assert.match(pr, /width:calc\(\$\{Number\(prContentWidthMm\(cfg\)\)\}mm \+ \$\{Number\(thermal\?4:12\)\}mm\)/);
  assert.match(pr, /\.pr-dense th,\.pr-dense td\{padding:3px 4px\}/);
  assert.match(pr, /\.pr-compact th,\.pr-compact td\{padding:4px 5px\}/);
  // column-count density executes: widest row decides, all sizes
  const core = html.slice(html.indexOf('/*PRINT-CORE-START*/'),
    html.indexOf('/*PRINT-CORE-END*/'));
  const F = new Function(core + ';return {prMaxCols,prContentWidthMm,prSanitizeCfg};')();
  const row = n => '<table><thead><tr>' + '<th>عنوان طويل</th>'.repeat(n) +
    '</tr></thead><tbody><tr>' + '<td>1,234,567.89</td>'.repeat(n) + '</tr></tbody></table>';
  assert.equal(F.prMaxCols(row(11)), 11);   // delegate report, widest
  assert.equal(F.prMaxCols(row(6)), 6);
  assert.equal(F.prMaxCols(''), 0);
  assert.match(html, /prMaxCols\(docHtml\)>=9\?' pr-dense':prMaxCols\(docHtml\)>=7\?' pr-compact'/);
  for (const [size, mm] of [['t58',48],['t80',72],['a5',124],['a4',186],['letter',192]])
    assert.equal(F.prContentWidthMm(F.prSanitizeCfg({size})), mm, size);
  assert.equal(F.prContentWidthMm(F.prSanitizeCfg({size:'a5',orient:'landscape'})), 186);
  // WhatsApp PDF surface: long company/title shrink to the page, never past it
  assert.match(html, /ctx\.fillText\(company,W\/2,hy,CW\)/);
  assert.match(html, /ctx\.fillText\(String\(snap\.title\|\|'تقرير'\),W\/2,hy,CW\)/);
});

test('no long explanatory paragraphs in any report: short labels only (owner note 16)', () => {
  // inventory: 19 stamped outputs + lists/financier/settlements/invoice/
  // return/collection print + custody + expenses CSV/XLSX + WA PDF/text +
  // CSV/XLSX exports — screen, print and export share these generators
  const inv = html.slice(html.indexOf('const REPORT_PRINT_INVENTORY=['),
    html.indexOf('];', html.indexOf('const REPORT_PRINT_INVENTORY=[')));
  assert.equal((inv.match(/\{key:/g) || []).length, 25); // note57: commissions page deleted
  for (const fn of ['genDaily','genMonthly','genClRep','genDlRep',
      'genRouteRep','genLastInvRep','genBs','genPerfRep','genOverdue',
      'genClientSettleRep','genBalance','genReturnsRep','genExpensesRep',
      'genSplitRep','showStatement','showLastInv','acctRenderSummary',
      'custodyReportHtml','custodyReportText','renderFinDetail',
      'printFinStatement','printClients','printProducts','printDelegates',
      'printClientSettlements','invoicePrintHtml','printReturn',
      'printCollection','csvExpensesRep','exportCSV','waReportText','stmWaLines'])
    assert.match(html, new RegExp('function ' + fn + '\\('), fn);
  // every long explanatory paragraph / sentence is gone entirely
  for (const banned of [
    'المعادلة: أساس العمولة', 'قاعدة القائمة السوداء', 'توضيحي فقط',
    'ليس تعريف تأخر', 'تعريف واحد: رصيد FIFO', 'للعرض فقط',
    'الإرجاع السليم يزيد مخزون المخزن', 'على المحصّل المحتفظ به فقط',
    'عمولتها داخلة في أرقام', 'تغيير النسبة لاحقًا لن يعيد كتابتها',
    'يسري من تاريخ التجميد', 'غطّى رصيدًا افتتاحيًا',
    'مسمّى في الجدول — لا يسقط', 'تاريخ موسوم، شامل المجمّد',
    'رصيد حالي: المجمّد مستثنى ومسمّى', 'وقت المستند)؛ افتتاحي بلا لقطة نُسب',
    'ظاهر رغم الفلتر حتى لا يسقط', 'بلقطة المستند، تاريخ موسوم',
    'كل المسجل شامل صفر الفترة', 'لا تُدمج بالاسم مع صنف مسجل',
    'بالمفتاح (كود/بلا كود) لا بالاسم', 'حسب خط السير (لقطة المستند)',
    'افتتاحي بلا لقطة نُسب لمندوب العميل الحالي',
    'لا رصيد مدين وآخر نشاط أقدم', 'مجمّد خارج المتأخرات وبلا حركة',
    'افتتاحي + حركة الفترة = ختامي، ومدين ودائن منفصلان',
    'حالي: مجمّد مستثنى ومسمّى مدينًا ودائنًا', 'لا يُحسب مغذيًا بصمت',
    'به يجمع الكشف مع', 'لا يغيّر الرصيد إلا بتسوية',
    'لم يُطبَّق أي خصم', 'خزينة بطريقة دفعه، لا ذمة عميل',
    'تفصيلها في تقرير المصروفات', 'غير نقدي (لا يدخل الخزينة)',
    'مستندات قديمة بلا طريقة دفع', 'لم تُحذف ولم تُخفَ من الإجماليات',
    'لا مخالفات محاسبية مسمّاة', 'القديمة + الجديدة − صافي بيع اليوم',
    'بتاريخ غير مقروء لم تدخل العهدة', 'الحركات بعد اليوم لا تُحسب',
    'يرجى إجراء التسوية النهائية', 'توزيع ربح الممول المدفوع بالأقدمية',
    'انحراف مسمّى غير مُرحَّل', 'داخل فترة هذه التصفية: ربح الفترة وقت الاعتماد',
    'سُجّلت قبل هذا الإصدار', 'الربح المستحق لهذه التصفية',
    'حركات بعد الفترة (لا تدخل الإجمالي أعلاه)', 'توزيع بالأقدمية',
    'مجموع أرباح الفترات', 'متوسط مرجّح داخل الفترة',
    'تسويات تنتهي حتى', 'مخصوم منه ربح ممول مصروف',
    'غير المدفوع كما في نهاية الفترة', 'الإجمالي المستحق للممول كما في',
    'سجل تسويات العميل الكامل', 'صافي التسويات (خصم − زيادة)',
    'لا يوجد سجل مبيعات له', 'المدفوع القابل للرد على هذه الفاتورة:',
    'رصيد العميل بعد المرتجع (وقت التسجيل):', 'وثيقة محاسبية معتمدة',
    'افتتاحي + حركة = ختامي، وسندات التحصيل',
    'مستبعد بالفلتر/يتيم مسمّى أعلاه لا يسقط بصمت',
    'تاريخه موسوم في هذا الكشف', 'رأس الدفتر (يجمع إلى الرصيد)',
    'مفتوح عليها FIFO بعد السندات', 'فرق مرتجعات قديم مسمّى',
    'لا تعتمد الرقم قبل المراجعة', 'أعد الإسناد، لم يُحذف',
    'سيُحفظ التقرير ملف PDF باسم التقرير ثم يفتح واتساب',
    '— أعد الإسناد',
    'مستقبلي — لا يُحسب اليوم', 'خارج الإجمالي النهائي أعلاه',
    'صافي مبيعات الفترة بعد خصم افتراضي', 'مجموع الشرائح = المدين',
  ]) assert.ok(!html.includes(banned), 'banned paragraph still present: ' + banned);
  // figures and named exceptions stay, under short labels
  for (const kept of ['أرقام اليوم', 'بطاقات الفترة:', 'رأس الدفتر:',
    'مجمّد موسوم', 'مجمّد مستثنى من الإجمالي', 'مجمّد داخل الإجمالي',
    'بلا مندوب محفوظ:', 'بلا نسبة محفوظة:', 'تحصيل غير موزّع:',
    'الأقل مبيعاً',
    'المتأخرات — آخر فاتورة منذ أكثر من', 'مجمّد خارج المتأخرات:',
    'حجر:', 'الحجر فارغ', 'اللي في العربية دلوقتي',
    'تصحيح بعد تغيّر حركة:', 'ربح التصفية:', 'تسويات العميل — ',
    'بند بلا كود صنف', 'الملف مرفق جاهز — اختر واتساب ثم الشخص ثم إرسال'])
    assert.ok(html.includes(kept), 'short label missing: ' + kept);
  // executed: why-card + WA lines carry labels/figures, no sentence
  const why = html.slice(html.indexOf('function stmWaLines'),
    html.indexOf('// note18'));
  const count = html.match(/function stmCountTxt\([^)]*\)\{[^}]*\}/)[0];
  const F = new Function(count + why + ';return {stmWaLines};')();
  const bd = { lines: [{ sign: '', label: 'رصيد افتتاحي', count: null, value: 100 }],
    closing: 100, retCount: 1, returnsGross: 600, retDeducted: 400,
    cashRefund: 200, returnsDiff: 5, ok: false, computed: 95 };
  assert.ok(!html.includes('stm-why'));
  const wa = F.stmWaLines(bd).map(l => l.label).join('|');
  assert.doesNotMatch(wa, /\(توضيحي\)/); assert.doesNotMatch(wa, /لا تُخصم مرة أخرى|لا يخصم من الرصيد/);
  // export surfaces: CSV/XLSX headers are short labels only
  const exp = html.slice(html.indexOf('async function exportCSV'),
    html.indexOf('// ═══════════════════════════════════════════════════════════\n//  BOOT'));
  for (const h of [...exp.matchAll(/headers=\[([^\]]*)\]/g)])
    for (const label of h[1].matchAll(/'([^']*)'/g))
      assert.ok(label[1].length <= 28, 'long export header: ' + label[1]);
});

test('daily report: useless columns hidden by default, optional left-side checkboxes (owner note 17)', () => {
  // panel structure: output first, checkbox rail second => in RTL the rail is
  // the LEFT side; rail is outside #rDailyOut so print/WhatsApp never carry it
  const panel = html.slice(html.indexOf('id="rpanel-daily"'), html.indexOf('id="rpanel-monthly"'));
  assert.ok(panel.indexOf('id="rDailyOut"') < panel.indexOf('id="rDailyCols"'));
  assert.match(panel, /class="daily-wrap"><div id="rDailyOut"><\/div><div class="daily-cols" id="rDailyCols">/);
  assert.match(html, /\.daily-wrap,\.monthly-wrap,\.rep-wrap\{display:flex;gap:12px;align-items:flex-start/);
  assert.match(html, /\.daily-wrap #rDailyOut,\.monthly-wrap #rMonthOut,\.rep-wrap>div:first-child\{flex:1 1 auto;min-width:0\}/);
  assert.match(html, /\.daily-cols,\.monthly-cols,\.rep-cols\{display:flex;flex-direction:column/);
  // 7 optional columns, every checkbox unchecked by default, wired to re-render
  const boxes = [...panel.matchAll(/<input type="checkbox" class="rDailyCol" id="(rDailyCol\w+)" value="(\w+)" data-fn-change="dailyColsChanged"> ([^<]+)<\/label>/g)];
  assert.deepEqual(boxes.map(b => b[2]),
    ['route', 'delegate', 'opening', 'returnsGross', 'retDeducted', 'cashRefund', 'adjNet']);
  assert.deepEqual(boxes.map(b => b[3].trim()),
    ['خط السير', 'مندوب مبيعات', 'افتتاحي', 'مرتجعات إجمالية', 'مرتجعات مخصومة من الرصيد', 'مسترد نقدًا', 'تسويات صافية']);
  assert.doesNotMatch(panel, /rDailyCol[^>]*checked/);
  assert.match(html, /'dailyColsChanged','monthlyColsChanged','repColsChanged','tasksOpen'/); // dispatch allowlist
  // daily + monthly opt in; every other caller keeps all columns
  assert.match(html, /_clientRowsTable\(rows,true,_dailyCols\(\),dlId!==null\?'ختامي منسوب للمندوب':'ختامي بدون مجمّد'\)/); // Muse13/14
  assert.equal((html.match(/_clientRowsTable\(rows,true,_dailyCols\(\),/g) || []).length, 1);
  assert.equal((html.match(/_clientRowsTable\([^)]*,true\)/g) || []).length, 0); // note51: statement-all also optional columns
  // print/WhatsApp read #rDailyOut only => shown columns only, fit by default
  assert.match(html, /function printDailyRep\(\)\{ if\(!_printGuard\('rDailyOut'\)\) return; openPrintWin\(document\.getElementById\('rDailyOut'\)\.innerHTML,'report','التقرير اليومي'\); \}/);
  // executed shipped code
  const seg = html.slice(html.indexOf('function _clientRowsTable'),
    html.indexOf('// 1.1.83 Band B items 3/14'));
  const checked = {};
  const F = new Function('document', 'C', 'esc', 'fmt', 'remLabel', 'acctSameId', 'genDaily',
    seg + ';return {_clientRowsTable,_dailyCols,dailyColsChanged};')(
    { getElementById: id => ({ checked: !!checked[id], innerHTML: '' }) },
    { delegates: [{ id: 5, name: 'مندوب أ' }] },
    s => String(s), n => Number(n).toFixed(2), () => 'مدين', (a, b) => a === b, () => {});
  const row = { name: 'أحمد', route: 'خط الجيزة', delegateId: 5, opening: 400, sales: 300,
    returnsGross: 90, retDeducted: 60, cashRefund: 30, paid: 200, adjNet: 10, closing: 650 };
  const heads = t => [...t.matchAll(/<th>([^<]+)<\/th>/g)].map(m => m[1]);
  // default (nothing checked): core only, fits screen/print
  assert.deepEqual(heads(F._clientRowsTable([row], true, F._dailyCols())),
    ['العميل', 'مبيعات', 'تحصيلات', 'ختامي']);
  const def = F._clientRowsTable([row], true, new Set());
  for (const gone of ['خط الجيزة', 'مندوب أ', '400.00', '90.00', '60.00', '30.00', '10.00'])
    assert.ok(!def.includes(gone), 'hidden by default: ' + gone);
  for (const kept of ['أحمد', '300.00', '200.00', '650.00']) assert.ok(def.includes(kept), kept);
  assert.match(F._clientRowsTable([], true, new Set()), /colspan="4"/);
  // checking opening+route shows exactly those, in column order, values intact
  checked.rDailyColOpening = true; checked.rDailyColRoute = true;
  const some = F._clientRowsTable([row], true, F._dailyCols());
  assert.deepEqual(heads(some), ['العميل', 'خط السير', 'افتتاحي', 'مبيعات', 'تحصيلات', 'ختامي']);
  assert.ok(some.includes('خط الجيزة') && some.includes('400.00'));
  assert.ok(!some.includes('مندوب أ') && !some.includes('30.00'));
  // all checked = the full old 11-column table
  for (const id of ['rDailyColDelegate', 'rDailyColReturnsGross', 'rDailyColRetDeducted',
    'rDailyColCashRefund', 'rDailyColAdjNet']) checked[id] = true;
  const all = F._clientRowsTable([row], true, F._dailyCols());
  assert.deepEqual(heads(all), ['العميل', 'خط السير', 'مندوب مبيعات', 'افتتاحي', 'مبيعات',
    'مرتجعات إجمالية', 'مرتجعات مخصومة من الرصيد', 'مسترد نقدًا', 'تحصيلات', 'تسويات صافية', 'ختامي']);
  assert.match(F._clientRowsTable([], true, F._dailyCols()), /colspan="11"/);
  // legacy callers (no cols arg) unchanged: all columns, delegate optional as before
  assert.deepEqual(heads(F._clientRowsTable([row], true)), heads(all));
  assert.equal(heads(F._clientRowsTable([row], false)).length, 10);
  assert.ok(!heads(F._clientRowsTable([row], false)).includes('مندوب مبيعات'));
});

test('monthly report: optional columns left checkboxes like daily (owner note 17/49)', () => {
  const panel = html.slice(html.indexOf('id="rpanel-monthly"'), html.indexOf('id="rpanel-client"'));
  assert.ok(panel.indexOf('id="rMonthOut"') < panel.indexOf('id="rMonthCols"'));
  assert.match(panel, /class="monthly-wrap"><div id="rMonthOut"><\/div><div class="monthly-cols" id="rMonthCols">/);
  const boxes = [...panel.matchAll(/<input type="checkbox" class="rMonthCol" id="(rMonthCol\w+)" value="(\w+)" data-fn-change="monthlyColsChanged"> ([^<]+)<\/label>/g)];
  assert.deepEqual(boxes.map(b => b[2]),
    ['route', 'delegate', 'opening', 'returnsGross', 'retDeducted', 'cashRefund', 'adjNet']);
  assert.deepEqual(boxes.map(b => b[3].trim()),
    ['خط السير', 'مندوب مبيعات', 'افتتاحي', 'مرتجعات إجمالية', 'مرتجعات مخصومة من الرصيد', 'مسترد نقدًا', 'تسويات صافية']);
  assert.doesNotMatch(panel, /rMonthCol[^>]*checked/);
  // summary + detail both use the selected set; rail outside #rMonthOut (print/WhatsApp clean)
  assert.match(html, /_monthlyTotalsTable\(led\.total,led\.nonFrozen,dlId\)/); // Muse13 closing excl frozen
  assert.match(html, /_clientRowsTable\(led\.rows\.filter\(r=>\(r\.docCount\|\|r\.opening\)&&!r\.frozen\),true,_monthlyCols\(\),dlId!==null\?'ختامي منسوب للمندوب':'ختامي بدون مجمّد'\)/);
  assert.match(html, /function printMonthlyRep\(\)\{ if\(!_printGuard\('rMonthOut'\)\) return; openPrintWin\(document\.getElementById\('rMonthOut'\)\.innerHTML,'report','التقرير الشهري'\); \}/);
  // executed shipped code: default core only, checked appear, all = 11 columns
  const seg = html.slice(html.indexOf('function _clientRowsTable'),
    html.indexOf('// 1.1.83 Band B items 3/14'));
  const checked = {};
  const F = new Function('document', 'C', 'esc', 'fmt', 'remLabel', 'acctSameId', 'genDaily', 'genMonthly',
    seg + ';return {_clientRowsTable,_monthlyCols,monthlyColsChanged};')(
    { getElementById: id => ({ checked: !!checked[id], innerHTML: '' }) },
    { delegates: [{ id: 5, name: 'مندوب أ' }] },
    s => String(s), n => Number(n).toFixed(2), () => 'مدين', (a, b) => a === b, () => {}, () => {});
  const row = { name: 'أحمد', route: 'خط الجيزة', delegateId: 5, opening: 400, sales: 300,
    returnsGross: 90, retDeducted: 60, cashRefund: 30, paid: 200, adjNet: 10, closing: 650 };
  const heads = t => [...t.matchAll(/<th>([^<]+)<\/th>/g)].map(m => m[1]);
  assert.deepEqual(heads(F._clientRowsTable([row], true, F._monthlyCols())),
    ['العميل', 'مبيعات', 'تحصيلات', 'ختامي']);
  checked.rMonthColOpening = true; checked.rMonthColCashRefund = true;
  const some = F._clientRowsTable([row], true, F._monthlyCols());
  assert.deepEqual(heads(some), ['العميل', 'افتتاحي', 'مبيعات', 'مسترد نقدًا', 'تحصيلات', 'ختامي']);
  assert.ok(some.includes('400.00') && some.includes('30.00') && !some.includes('خط الجيزة'));
  for (const id of ['rMonthColRoute', 'rMonthColDelegate', 'rMonthColReturnsGross',
    'rMonthColRetDeducted', 'rMonthColAdjNet']) checked[id] = true;
  assert.equal(heads(F._clientRowsTable([row], true, F._monthlyCols())).length, 11);
});

test('period shortcuts: no duplicate 90-days vs 3-months, one kept (owner note 18)', () => {
  // inventory: the only period-shortcut surface is تصفية العملاء
  // (settleShortcut buttons + settlePeriod); exactly one of the pair remains
  assert.ok(!html.includes('آخر 90 يوم'), '90-day shortcut label gone everywhere');
  assert.ok(!html.includes(`data-args-click='["d90"]'`), '90-day button gone');
  assert.ok(!html.includes("case 'd90'"), '90-day logic gone');
  assert.equal((html.match(/آخر 3 شهور/g) || []).length, 3, 'kept: button + label + assistant period hint (B4)');
  assert.ok(html.includes(`data-fn-click="settleShortcut" data-args-click='["m3"]'>آخر 3 شهور</button>`));
  // every other shortcut untouched, in order
  const panel = html.slice(html.indexOf('id="rpanel-clientsettle"'), html.indexOf('id="rpanel-perf"'));
  const btns = [...panel.matchAll(/settleShortcut" data-args-click='\["(\w+)"\]'>([^<]+)<\/button>/g)]
    .map(m => [m[1], m[2]]);
  assert.deepEqual(btns, [['d30', 'آخر 30 يوم'], ['m3', 'آخر 3 شهور'],
    ['m6', 'آخر 6 شهور'], ['y1', 'آخر سنة'], ['year', 'السنة الحالية'], ['month', 'الشهر الحالي']]);
  // executed shipped settlePeriod: kept one exact, removed one null, rest intact
  const seg = html.slice(html.indexOf('function settlePeriod'),
    html.indexOf('// Invoice-list filter'));
  const F = new Function(seg + ';return {settlePeriod};')();
  assert.deepEqual(F.settlePeriod('m3', '2026-02-15'),
    { from: '2025-11-15', to: '2026-02-15', label: 'آخر 3 شهور' });
  assert.equal(F.settlePeriod('m3', '2026-05-31').from, '2026-02-28', 'month-end clamp kept');
  assert.equal(F.settlePeriod('d90', '2026-02-15'), null);
  assert.equal(F.settlePeriod('d30', '2026-02-15').from, '2026-01-17');
  assert.equal(F.settlePeriod('m6', '2026-02-15').from, '2025-08-15');
  assert.equal(F.settlePeriod('y1', '2026-02-15').from, '2025-02-15');
  assert.equal(F.settlePeriod('year', '2026-02-15').from, '2026-01-01');
  assert.equal(F.settlePeriod('month', '2026-02-15').from, '2026-02-01');
});

test('adding items: smart-Arabic duplicate detection, duplicate item cannot be saved (owner note 19)', () => {
  const grab = re => html.match(re)[0];
  // acctSameId is shipped before the core; supply its exact semantics
  const G = new Function('acctSameId',
    grab(/function arNormName\(v\)\{[\s\S]*?\n\}/)
    + grab(/function itemNameKey\(v\)\{[\s\S]*?\n\}/)
    + grab(/function duplicateItemName\(list,name,excludeId\)\{[\s\S]*?\n\}/)
    + grab(/function itemDuplicateError\(list,name,excludeId,label\)\{[\s\S]*?\n\}/)
    + ';return {itemNameKey,duplicateItemName,itemDuplicateError};')(
    (a, b) => a !== null && a !== undefined && a !== '' && b !== null && b !== undefined && b !== '' && String(a) === String(b));
  const key = G.itemNameKey;
  // every smart-Arabic variant pair is the SAME item
  const same = [
    ['أسمدة ورقية', 'اسمدة ورقيه'],          // أ/ا + ة/ه
    ['إنتاج حيواني', 'انتاج حيوانى'],        // إ/ا + ي/ى
    ['آلات رش', 'الات رش'],                  // آ/ا
    ['ٱلسماد', 'السماد'],
    ['مبيد حشرى', 'مبيد حشري'],              // ى/ي
    ['يوريا مخصبة', 'يوريا مخصبه'],          // ة/ه
    ['مؤشر نمو', 'موشر نمو'],                // ؤ/و
    ['كالسيوم سائل', 'كالسيوم سايل'],        // ئ/ي
    ['سماء صافية', 'سما صافيه'],            // ء dropped
    ['سَمَادٌ وَرَقِيّ', 'سماد ورقي'],       // diacritics
    ['سمـــاد ورقي', 'سماد ورقي'],           // tatweel
    ['يوريا ٤٦٪', 'يوريا 46%'],              // Arabic digits + ٪/%
    ['سماد-ورقي', 'سماد ورقي'],              // punctuation/spacing
    ['سماد ورقي', 'سمادورقي'],               // spacing dropped
    ['السماد الورقي', 'سماد ورقي'],          // leading ال
    ['NPK 20-20', 'npk2020'],                // latin case/spacing
    ['  سماد   ورقي  ', 'سماد ورقي'],        // stray spaces
  ];
  for (const [a, b] of same) assert.equal(key(a), key(b), a + ' = ' + b);
  // genuinely different items stay different (numbers in the name count)
  const diff = [
    ['يوريا 46', 'يوريا 33'], ['سماد ورقي', 'سماد أرضي'],
    ['مبيد حشري', 'مبيد فطري'], ['كالسيوم سائل 1 لتر', 'كالسيوم سائل 5 لتر'],
  ];
  for (const [a, b] of diff) assert.notEqual(key(a), key(b), a + ' != ' + b);
  const products = [
    { id: 1, name: 'سماد ورقي' }, { id: 2, name: 'يوريا 46' },
    { id: 3, name: 'سماد ورقي' }, // legacy duplicate already in the book
  ];
  // NEW duplicate: refused, message names the existing item + code
  const err = G.itemDuplicateError(products, 'السماد الورقى', 0, 'صنف');
  assert.match(err, /صنف مكرر/);
  assert.match(err, /«سماد ورقي» \(كود 1\)/);
  assert.match(err, /لا يُحفظ صنف مكرر/);
  assert.match(G.itemDuplicateError(products, 'يوريا ٤٦', 0, 'صنف'), /كود 2/);
  // new genuinely different item: allowed
  assert.equal(G.itemDuplicateError(products, 'يوريا 33', 0, 'صنف'), '');
  assert.equal(G.itemDuplicateError(products, 'مبيد فطري', 0, 'صنف'), '');
  assert.equal(G.itemDuplicateError([], 'سماد ورقي', 0, 'صنف'), '');
  // editing an item keeping its own name (even a legacy duplicate): allowed
  assert.equal(G.itemDuplicateError(products, 'سماد ورقي', 1, 'صنف'), '');
  assert.equal(G.itemDuplicateError(products, 'السماد الورقى', 3, 'صنف'), '');
  // renaming INTO another item's name: refused
  assert.match(G.itemDuplicateError(products, 'يوريا ٤٦٪', 1, 'صنف'), /كود 2/);
  // expense-item label wording
  assert.match(G.itemDuplicateError([{ id: 7, name: 'إيجار' }], 'ايجار', 0, 'صنف مصروف'),
    /صنف مصروف مكرر.*«إيجار» \(كود 7\)/);
  // wiring: saveProd refuses before _masterSave; _masterSave hard-blocks
  // products on the FRESH store list before any write; delegates warn-only
  // (new clients: owner note 22 below)
  const sp = html.slice(html.indexOf('async function saveProd()'), html.indexOf('function clearPr()'));
  assert.ok(sp.indexOf('itemDuplicateError(C.products,name,editId') > -1
    && sp.indexOf('itemDuplicateError(C.products,name,editId') < sp.indexOf('_masterSave('), 'saveProd check first');
  assert.match(sp, /if\(_dupErr19\) return showToast\('❌ '\+_dupErr19\);/);
  const ms = html.slice(html.indexOf('async function _masterSave'), html.indexOf('async function saveClient()'));
  assert.match(ms, /if\(store==='products'\)\{[\s\S]*?await idbAll\('products'\)[\s\S]*?itemDuplicateError\(_fresh,name,editId,'صنف'\)[\s\S]*?return null;/);
  assert.ok(ms.indexOf("store==='products'") < ms.indexOf('await saveDoc('), 'block before write');
  assert.match(ms, /const warn=dup\?/, 'delegate duplicate stays warn-only');
  // expense item add + rename both refuse a smart duplicate
  const ea = html.slice(html.indexOf('async function acctAddExpenseItem()'), html.indexOf('async function acctRenameExpenseItem'));
  assert.match(ea, /itemDuplicateError\(\(await acctLoadBook\(\)\)\.expenseItems,name,0,'صنف مصروف'\)/);
  assert.ok(ea.indexOf('itemDuplicateError') < ea.indexOf('await saveDoc('), 'expense add blocked before write');
  const er = html.slice(html.indexOf('async function acctRenameExpenseItem'), html.indexOf('async function acctDeleteExpenseItem'));
  assert.match(er, /itemDuplicateError\(book\.expenseItems,name,id,'صنف مصروف'\)/);
  assert.ok(er.indexOf('itemDuplicateError') < er.indexOf("idbPut('expenseItems'"), 'expense rename blocked before write');
});

test('item-names check report removed entirely, every surface (owner note 20)', () => {
  // no trace in the shipped program: tile, panel, inputs, generator,
  // details/open-invoice helpers, print, WhatsApp, specs, inventory, acts
  for (const gone of ['فحص أسماء الأصناف', 'rpanel-itemaudit', 'rAuditQ', 'rAuditFrom',
      'rAuditTo', 'rAuditOut', 'rAuditDetail', 'auditBuild', 'auditRun', 'auditDetails',
      'auditOpenInvoice', 'auditJump', 'printAudit', 'genAudit', 'item-audit',
      "showRep('itemaudit')", '_auditRows', '_auditGroups', '_auditCtx',
      'كل الأصناف غير المسجّلة'])
    assert.ok(!html.includes(gone), gone + ' still present');
  // reports tile row keeps the other 14 reports, in order, expenses last
  const tiles = [...html.matchAll(/<div class="qb" data-act-click="(\d+)"[^>]*><span class="qi">[^<]*<\/span>([^<]+)<\/div>/g)]
    .map(m => m[2]).filter(t => t !== 'التقارير');
  assert.deepEqual(tiles.slice(-14), ['تقرير يومي', 'تقرير شهري', 'تقرير العملاء',
    'تقرير المندوبين', 'خطوط السير', 'آخر فاتورة بالخط', 'الأكثر مبيعاً', 'تقرير الأرصدة',
    'الفواتير المتأخرة', 'تقرير المرتجعات', 'كشف حساب بالأصناف', 'تصفية العملاء',
    'تقييم الأداء', 'تقرير المصروفات']);
  // stamped outputs / print inventory / WhatsApp buttons all drop to the
  // post-removal counts and stay mutually consistent
  const specs = html.slice(html.indexOf('const _REPORT_SPECS={'),
    html.indexOf('};', html.indexOf('const _REPORT_SPECS={')));
  assert.equal([...specs.matchAll(/^\s{2}(\w+):\[/gm)].length, 18); // note57
  const inv = html.slice(html.indexOf('const REPORT_PRINT_INVENTORY=['),
    html.indexOf('];', html.indexOf('const REPORT_PRINT_INVENTORY=[')));
  assert.equal((inv.match(/\{key:/g) || []).length, 25); // note57: commissions page deleted
  assert.equal((html.match(/data-fn-click="waShareReport"/g) || []).length, 16);
  assert.equal((html.match(/class="card rep-panel"/g) || []).length, 14);
  // best-sellers (the neighbouring report) is untouched
  assert.match(html, /async function genBs\(\)\{/);
  assert.match(html, /function printBsRep\(\)\{ if\(!_printGuard\('rBsOut'\)\) return;/);
  assert.ok(html.includes('id="rpanel-bs"') || html.includes("showRep('bs')"));
});

test('invoice cannot be entered for blacklisted customer (owner 2026-12-25)', () => {
  const save = html.slice(html.indexOf('async function saveInvoice()'), html.indexOf('async function proceedZeroPay'));
  // block sits before date/items/modals and before any write path
  const block = save.indexOf("if(clCheck?.blacklisted) return showAlert('invAlert','ae','🚫 هذا العميل داخل القائمة السوداء — يجب إخراجه من القائمة أولاً قبل إدخال أي فاتورة له');");
  assert.ok(block > 0, 'blacklist block with remove-first message');
  assert.ok(block < save.indexOf('const date='), 'blocked before reading the rest of the form');
  assert.ok(block < save.indexOf('_realSaveInvoice'), 'blocked before any save');
  // client resolved from the registered clients list by id, not typed name
  assert.match(save, /const clCheck=C\.clients\.find\(c=>acctSameId\(c\.id,clId\)\);/);
  // the only invoice-creation write is behind saveInvoice's modal flow
  assert.equal((html.match(/store:'invoices',op:'put',data:newInv/g) || []).length, 1);
});

test('new customer similar name rejected any delegate, click opens other, old exempt (owner note 22)', () => {
  const norm = html.match(/function arNormName\(v\)\{[\s\S]*?\n\}/)[0];
  const key = html.match(/function itemNameKey\(v\)\{[\s\S]*?\n\}/)[0];
  const sim = html.match(/function clientSimilarName\(list,name,isNew\)\{[\s\S]*?\n\}/)[0];
  const err = html.match(/function clientSimilarError\(dup\)\{[\s\S]*?\n\}/)[0];
  const G = new Function('acctSameId', norm + key + sim + err +
    ';return {clientSimilarName,clientSimilarError};')((a,b)=>String(a)===String(b));
  const clients=[{id:1,name:'أحمد مسعود',delegateId:10},{id:2,name:'سارة علي',delegateId:20}];
  // similar spellings rejected for a NEW customer, whatever delegate chosen
  for (const n of ['احمد مسعود','أحمد  مسعود','احمد المسعود','أحمد مسعود '])
    assert.equal(G.clientSimilarName(clients,n,true)?.id,1,n);
  assert.equal(G.clientSimilarName(clients,'أحمد حسن',true),null);
  assert.equal(G.clientSimilarName(clients,'محمود مسعود',true),null);
  // old customers exempt: editing existing never blocks
  assert.equal(G.clientSimilarName(clients,'احمد مسعود',false),null);
  assert.match(G.clientSimilarError(clients[0]),/هذا الاسم يوجد لعميل آخر «أحمد مسعود» \(كود 1\)/);
  assert.match(G.clientSimilarError(clients[0]),/حتى لو كان لمندوب مختلف/);
  // wiring: saveClient checks before _masterSave, clickable alert opens other
  const sc=html.slice(html.indexOf('async function saveClient()'),html.indexOf('function clearCl()'));
  assert.ok(sc.indexOf('clientSimilarName(C.clients,name,!editId)')>-1
    && sc.indexOf('clientSimilarName(C.clients,name,!editId)')<sc.indexOf('_masterSave('),'check before save');
  assert.match(sc,/id="clDupAlert"|getElementById\('clDupAlert'\)/);
  assert.match(sc,/data-fn-click="editClient" data-args-click=\\'\['\+jsStr\(_sim22\.id\)\+'\]\\'>فتح العميل الآخر/);
  assert.ok(html.includes('<div id="clDupAlert"'),'alert host in client form');
  // hard block in _masterSave: new clients only, fresh list, before write
  const ms=html.slice(html.indexOf('async function _masterSave'),html.indexOf('async function saveClient()'));
  assert.match(ms,/if\(store==='clients'&&!editId\)\{[\s\S]*?await idbAll\('clients'\)[\s\S]*?clientSimilarName\(_freshCl,name,true\)[\s\S]*?return null;/);
  assert.ok(ms.indexOf("store==='clients'")<ms.indexOf('await saveDoc('),'block before write');
});

test('no filler anywhere, short labels only (owner note 25)', () => {
  for (const banned of [
    'يجلب سعر وقت البيع ويربط المرتجع','بيان استرشادي فقط','المجمّد مستثنى من الإجماليات',
    'وحدة مستقلة','فاضي = بلا اسم','علامة مائية في المطبوعات','يحتفظ بآخر 15 نسخة',
    'اسألني عن مبيعات اليوم، عدد العملاء','حسابه في «إدارة مندوبي','بلا صفحة أرباح وبلا تكلفة صنف — لا يُحسب ربح هنا',
    'لم تُنفَّذ أي نسخة تلقائية بعد','الجدول: نسخة يومية عند الفتح','معاينة فقط — لم يُحوَّل شيء بعد. لكل صنف اختر',
    'كل الفواتير والمرتجعات والعملاء والأصناف ومندوبي المبيعات والممولين',
    'ملف JSON غير مشفّر يحمل كل شيء مكشوفًا: كل بيانات',
    'لتصحيح رصيد أقل من الحقيقة','صفر = خصم كامل من الرصيد',
  ]) assert.ok(!html.includes(banned), 'filler still present: ' + banned);
  assert.ok(html.includes('JSON مكشوف: كل شيء حرفيًا'));
  assert.ok(html.includes('يبقى فقط: التفعيل/الترخيص'));
});

test('new invoice warns amount-no-items / items-no-cash, continue saves (owner note 26)', () => {
  assert.ok(html.includes('<h3>⚠️ لم يتم إدخال أصناف</h3>'));
  assert.ok(html.includes("if(items.length===0&&paid>0) return openModal('noItemsModal');"));
  assert.ok(html.includes("async function proceedNoItems()  { closeModal('noItemsModal');"));
  assert.ok(html.includes('<h3>⚠️ لم يتم إدخال مبلغ نقدي</h3>'));
  assert.ok(html.includes("if(paid<=0&&net>0) return openModal('zpModal');"));
  assert.ok(html.includes("async function proceedZeroPay()  { closeModal('zpModal');"));
  assert.ok((html.match(/نعم، استمر/g)||[]).length>=2);
  assert.ok(html.includes('لا، أريد إضافة أصناف') && html.includes('لا، أريد إدخال مبلغ'));
  assert.ok(html.includes("if(items.length===0&&paid<=0)"));
});

test('notifications list closes on click anywhere in program screen (owner note 27)', () => {
  // bell + panel live inside one .nbell-wrap; everything else is "outside"
  assert.match(html, /<div class="nbell-wrap">\s*\n\s*<button id="notifyBell"/);
  assert.match(html, /<div id="notifyPanel" class="npanel" data-act-click="11"><\/div>\s*\n\s*<\/div>/);
  // outside-click listener registered exactly once on document
  assert.equal((html.match(/document\.addEventListener\('click',notifyOutsideClick\)/g) || []).length, 1);
  assert.match(html, /if\(typeof document!=='undefined'&&!document\._notifyOutsideClick\)/);
  // execute the shipped functions against a fake panel/targets
  const close = html.match(/function notifyClosePanel\(\)\{[\s\S]*?\n\}/)[0];
  const outside = html.match(/function notifyOutsideClick\(e\)\{[\s\S]*?\n\}/)[0];
  const classes = new Set(['open']);
  const fakeDoc = { getElementById: id => id === 'notifyPanel'
    ? { classList: { remove: c => classes.delete(c) } } : null };
  const G = new Function('document','classes', 'let NOTIFY_OPEN=true;' + close + outside +
    ';return {notifyOutsideClick, isOpen:()=>NOTIFY_OPEN, reopen:()=>{NOTIFY_OPEN=true;classes.add("open");}};')
    (fakeDoc, classes);
  const inWrap = { target: { closest: sel => sel === '.nbell-wrap' ? {} : null } };
  const inScreen = { target: { closest: () => null } };
  // click on bell/panel: list stays (bell toggles, panel buttons work)
  G.notifyOutsideClick(inWrap);
  assert.equal(G.isOpen(), true);
  assert.ok(classes.has('open'));
  // click anywhere else in the program screen: list disappears
  G.notifyOutsideClick(inScreen);
  assert.equal(G.isOpen(), false);
  assert.ok(!classes.has('open'));
  // already closed: outside click is a no-op, and the click itself is
  // never swallowed (no preventDefault/stopPropagation in the handler)
  G.notifyOutsideClick(inScreen);
  assert.equal(G.isOpen(), false);
  assert.doesNotMatch(outside, /preventDefault|stopPropagation/);
  // target without closest (text node etc.) still closes
  G.reopen();
  G.notifyOutsideClick({ target: {} });
  assert.equal(G.isOpen(), false);
});


test('last invoice: no sidebar button, glowing button atop Clients opens it (owner note 24)', () => {
  assert.ok(!html.includes('sb-lastinv'), 'sidebar last-invoice button returned');
  const clients = html.slice(html.indexOf('id="page-clients"'), html.indexOf('id="page-products"'));
  // owner 2027-01-01: SPACE button shape (tests/rikaz203 guards it fully)
  assert.match(clients, /<div class="page-title">👥 إدارة العملاء<\/div>\s*\n\s*<button class="rk-space-btn" id="clLastInvBtn" data-act-click="19">/);
  assert.match(clients, /<strong>🔍 آخر فاتورة للعميل<\/strong>/);
  assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{\.rk-space-btn\{transition:none\}/);
  // action 19 + global search open page-lastinv keeping Clients sidebar active
  assert.equal((html.match(/go\('lastinv',document\.getElementById\('sb-clients'\)\)/g)||[]).length, 2);
  assert.ok(html.includes('id="page-lastinv"'));
});

test('commission only on actually collected amounts, never sales (owner note 29)', async () => {
  const { C } = await import('../rikaz188/lib.mjs');
  const book = (paid, collections, returns = []) => ({
    delegates: [{ id: 7, name: 'أ', commRate: 10 }],
    clients: [{ id: 1, name: 'عميل', delegateId: 7 }],
    products: [{ id: 100, name: 'سماد', unit: 'شيكارة' }],
    invoices: [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05',
      commRate: 10, net: 10000, paid, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 1000, total: 10000 }] }],
    returns, adjustments: [], openings: [], commissionPayments: [], collections,
  });
  const col = amount => [{ id: 1, num: 1, clientId: 1, delegateId: 7,
    date: '2026-01-10', amount, method: 'cash', commRate: 10, allocations: [], createdAt: 7 }];
  const row = b => C.acctDelegateLedger(b, null, null).rows.find(r => r.delegateId === 7);
  // sale 10,000 collected nothing: commission 0, not 1,000 on sales
  let r = row(book(0, []));
  assert.equal(r.sales, 10000); assert.equal(r.commBase, 0); assert.equal(r.comm, 0);
  // collected 3,000 of 10,000: 10% of 3,000 only
  r = row(book(0, col(3000)));
  assert.equal(r.commBase, 3000); assert.equal(r.comm, 300);
  // paid on invoice is collected money: 2,000 + 1,000 voucher = 3,000 base
  r = row(book(2000, col(1000)));
  assert.equal(r.commBase, 3000); assert.equal(r.comm, 300);
  // owner 2026-12-25: over-collection past the invoice earns commission too
  r = row(book(0, col(12000)));
  assert.equal(r.commBase, 12000); assert.equal(r.comm, 1200);
  // both surfaces read the one ledger row figure, no sales-based recompute
  const dlRep = html.slice(html.indexOf('async function genDlRep()'),
    html.indexOf('function printDlRep()'));
  for (const seg of [dlRep]) {
    assert.match(seg, /acctDelegateLedger\(book,from,to\)/);
    assert.match(seg, /r\.comm/);
    assert.doesNotMatch(seg, /sales\s*\*|commRate\s*\*|\*\s*commRate/);
  }
});

test('note 30: delegates report shows only name/sales/returns/paid/rate/commission', () => {
  const seg = html.slice(html.indexOf('async function genDlRep()'),
    html.indexOf('function printDlRep()'));
  for (const h of ['المندوب','إجمالي المبيعات','إجمالي المرتجعات','إجمالي المسدد الصافي','نسبة العمولة','عمولة المندوب']) // PDF4 net
    assert.ok(seg.includes('<th>'+h+'</th>'), h);
  assert.match(seg, /r\.commRate/);
  for (const gone of ['افتتاحي منسوب','مرتجعات مخصومة','مسترد نقدًا','تسويات صافية','ختامي منسوب','متبقٍ مستحق','عمولة الفترة'])
    assert.ok(!seg.includes(gone), gone);
});

test('note 31: commissions page removed from main menu, delegates report enough', () => {
  assert.ok(!html.includes('sb-commissions'), 'sidebar commissions button returned');
  assert.ok(!html.includes("go('commissions'"), 'commissions navigation returned');
  assert.ok(!html.includes('data-act-click="25"'), 'action 25 reused in markup');
  assert.match(html, /removed commissions page from main menu \(owner note 31/);
  // delegates report still present as the commission source
  assert.ok(html.includes('id="sb-reports"'));
  assert.match(html, /async function genDlRep\(\)/);
  assert.ok(html.includes('متبقي العمولة يظهر في تقرير المندوبين'));
  assert.ok(!html.includes('متبقي العمولة يظهر في تقرير العمولات'));
});

test('note 32: delegates report bottom center large paid-out and remaining', async () => {
  const seg = html.slice(html.indexOf('async function genDlRep()'),
    html.indexOf('function printDlRep()'));
  // bottom, centered, large type, from commission-payment entries
  assert.match(seg, /text-align:center;font-size:1\.6rem;font-weight:800/);
  assert.match(seg, /المصروف للمندوب: '\+fmt\(shown\.paidCommissionAll\)/);
  // rikaz213 (ب3): payable is accrued-to-period-end minus ALL payments,
  // so the label says cumulative-to-period-end, not bare «متبقي العمولة:».
  assert.match(seg, /متبقي العمولة المتراكم حتى نهاية الفترة: '\+fmt\(shown\.payable\)/);
  assert.ok(seg.indexOf('</tfoot></table>') < seg.indexOf('المصروف للمندوب'),
    'paid/remaining must be below the table');
  // owner example: commission 100,000, paid out 70,000 -> remaining 30,000
  const { C } = await import('../rikaz188/lib.mjs');
  const book = {
    delegates: [{ id: 7, name: 'أ', commRate: 10 }],
    clients: [{ id: 1, name: 'عميل', delegateId: 7 }],
    products: [{ id: 100, name: 'سماد', unit: 'شيكارة' }],
    invoices: [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05',
      commRate: 10, net: 1000000, paid: 1000000, method: 'cash', createdAt: 5,
      items: [{ prodId: 100, prodName: 'سماد', qty: 10, price: 100000, total: 1000000 }] }],
    returns: [], adjustments: [], openings: [], collections: [],
    commissionPayments: [{ id: 1, delegateId: 7, amount: 70000, date: '2026-01-20', method: 'cash' }],
  };
  const r = C.acctDelegateLedger(book, null, null).rows.find(x => x.delegateId === 7);
  assert.equal(r.comm, 100000);
  assert.equal(r.paidCommissionAll, 70000);
  assert.equal(r.payable, 30000);
});

test('note 33: performance report delegate+route+period, six columns only', async () => {
  const seg = html.slice(html.indexOf('async function genPerfRep()'),
    html.indexOf('function printBsRep()'));
  for (const col of ['المندوب','إجمالي المبيعات','إجمالي المرتجعات','صافي المبيعات','إجمالي المسدد الصافي','غير مسدد من مبيعات الفترة']) // PDF4 net
    assert.ok(seg.includes('<th>'+col+'</th>'), 'missing column '+col);
  // rikaz213: «الرصيد الافتتاحي» appears ONLY in the named allocation lines
  // below the table (openingPaid/openingSettled), never as a column — the
  // six-<th> count below pins that. Other extras stay banned everywhere.
  for (const gone of ['مخصومة','مسترد','ختامي','عمولة','حسب خط السير','بلا لقطة','مجمّد']) // B2: تسويات مخصصة line below table only, never a column
    assert.ok(!seg.includes(gone), 'extra in performance report: '+gone);
  assert.ok(!/<th>[^<]*افتتاحي/.test(seg), 'opening is never a performance column');
  assert.match(seg, /تحصيل مخصص للرصيد الافتتاحي/, 'opening allocation named below table');
  assert.match(seg, /if\(route&&rt\.route!==route\) return;/);
  assert.match(seg, /a\.netSales=n2\(a\.sales-a\.returnsGross\);/);
  assert.match(seg, /a\.remaining=n2\(a\.netSales-a\.paid-a\.settled\);/); // B2 settled foots
  assert.match(seg, /تسويات مخصصة لمبيعات الفترة/);
  assert.equal((seg.match(/<th>/g) || []).length, 6, 'six columns only');
  // hand example on shipped ledger: route A sales 1000 returns 200 paid 300+100
  const { C } = await import('../rikaz188/lib.mjs');
  const book={delegates:[{id:7,name:'أ',commRate:10}],
    clients:[{id:1,name:'ع1',delegateId:7,route:'الأحد'},{id:2,name:'ع2',delegateId:7,route:'الاثنين'}],
    products:[],invoices:[
      {id:1,clientId:1,delegateId:7,route:'الأحد',date:'2026-01-05',net:1000,paid:300,items:[]},
      {id:2,clientId:2,delegateId:7,route:'الاثنين',date:'2026-01-06',net:500,paid:500,items:[]}],
    returns:[{id:1,clientId:1,delegateId:7,route:'الأحد',date:'2026-01-07',total:200,net:200,cashRefunded:0,items:[]}],
    collections:[{id:1,clientId:1,delegateId:7,route:'الأحد',date:'2026-01-08',amount:100}],
    adjustments:[],openings:[],commissionPayments:[]};
  const r=C.acctPerfLedger(book,'2026-01-01','2026-01-31').rows.find(x=>x.delegateId===7);
  const agg=route=>{const a={sales:0,returnsGross:0,paid:0};
    r.routes.forEach(rt=>{if(route&&rt.route!==route)return;
      a.sales+=rt.sales;a.returnsGross+=rt.returnsGross;a.paid+=rt.paid;});
    a.netSales=a.sales-a.returnsGross;a.remaining=a.netSales-a.paid;return a;};
  assert.deepEqual(agg('الأحد'),{sales:1000,returnsGross:200,paid:400,netSales:800,remaining:400});
  assert.deepEqual(agg(null),{sales:1500,returnsGross:200,paid:900,netSales:1300,remaining:400});
  assert.deepEqual(agg('الاثنين'),{sales:500,returnsGross:0,paid:500,netSales:500,remaining:0});
});

test('note 34: prepayment before invoice earns commission when invoice appears', async () => {
  const { C } = await import('../rikaz188/lib.mjs');
  const book = {
    delegates: [{ id: 7, name: 'أ', commRate: 5 }, { id: 8, name: 'ب', commRate: 5 }],
    clients: [{ id: 1, name: 'عميل', delegateId: 7, route: 'الأحد' }],
    products: [], returns: [], adjustments: [], openings: [], commissionPayments: [],
    invoices: [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-02-05',
      net: 1000, paid: 0, items: [], createdAt: 2 }],
    collections: [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10',
      amount: 1000, method: 'cash', commRate: 5, allocations: [], createdAt: 1 }],
  };
  const jan = C.acctDelegateLedger(book, '2026-01-01', '2026-01-31')
    .rows.find(r => r.delegateId === 7);
  assert.equal(jan.comm, 0);
  const feb = C.acctDelegateLedger(book, '2026-02-01', '2026-02-28')
    .rows.find(r => r.delegateId === 7);
  assert.equal(feb.comm, 50); // 5% of the 1000 actually collected in January
  const all = C.acctDelegateLedger(book, null, null).rows.find(r => r.delegateId === 7);
  assert.equal(all.comm, 50); assert.equal(all.commUnallocated, 0);
  // no "before invoice" problem is named any more
  assert.deepEqual(C.acctCollectionAllocationProblems(book), []);
  // partial prepayment by A + rest collected later by B: each earns his part
  const book2 = JSON.parse(JSON.stringify(book));
  book2.collections[0].amount = 400;
  book2.collections.push({ id: 2, num: 2, clientId: 1, delegateId: 8,
    date: '2026-02-10', amount: 600, method: 'cash', commRate: 5, allocations: [], createdAt: 3 });
  const rows2 = C.acctDelegateLedger(book2, null, null).rows;
  assert.equal(rows2.find(r => r.delegateId === 7).comm, 20);
  assert.equal(rows2.find(r => r.delegateId === 8).comm, 30);
  // reversal of the prepayment before the invoice cancels it: no commission
  const book3 = JSON.parse(JSON.stringify(book));
  book3.collections.push({ id: 2, num: 2, clientId: 1, delegateId: 7,
    date: '2026-01-20', amount: -1000, method: 'cash', commRate: 5, allocations: [], createdAt: 3 });
  assert.equal(C.acctDelegateLedger(book3, null, null)
    .rows.find(r => r.delegateId === 7).comm, 0);
});

test('note 35: delegate report selected-only; orphan/null paid included in all', async () => {
  const seg = html.slice(html.indexOf('async function genDlRep()'),
    html.indexOf('function printDlRep()'));
  assert.doesNotMatch(seg, /\|\|r\.orphan/);
  assert.match(seg, /commRates/); // stamped rate display
  const { C } = await import('../rikaz188/lib.mjs');
  const book = {
    delegates: [{ id: 7, name: 'أ', commRate: 10 }],
    clients: [{ id: 1, name: 'عميل', delegateId: 7 }],
    products: [], returns: [], adjustments: [], openings: [], collections: [],
    invoices: [{ id: 1, clientId: 1, delegateId: 7, date: '2026-01-05',
      net: 10000, paid: 10000, method: 'cash', commRate: 5, items: [] }],
    commissionPayments: [
      { id: 1, delegateId: 7, amount: 100, date: '2026-01-20', method: 'cash' },
      { id: 2, delegateId: 999, amount: 200, date: '2026-01-20', method: 'cash' },
      { id: 3, delegateId: null, amount: 300, date: '2026-01-20', method: 'cash' }],
  };
  const led = C.acctDelegateLedger(book, null, null);
  const a = led.rows.find(r => r.delegateId === 7);
  assert.equal(a.comm, 500); // stamped 5%, not current 10%
  assert.deepEqual(a.commRates, [5]);
  assert.equal(led.rows.find(r => r.delegateId === 999).paidCommissionAll, 200);
  assert.equal(led.rows.find(r => r.delegateId === null).paidCommissionAll, 300);
  assert.equal(led.total.paidCommissionAll, 600);
  assert.equal(led.total.payable, -100); // 500 - 600, orphan/null not vanished
});

test('note 36: performance remaining foots sale attribution, cash refund once', async () => {
  const seg = html.slice(html.indexOf('async function genPerfRep()'),
    html.indexOf('function printBsRep()'));
  assert.match(seg, /acctPerfLedger\(book,from,to\)/);
  assert.match(seg, /dlId!==null\|\|r\.sales\|\|r\.returnsGross\|\|r\.paid/); // zero rows hidden
  const { C } = await import('../rikaz188/lib.mjs');
  const base = { delegates: [{ id: 7, name: 'أ', commRate: 10 },
      { id: 8, name: 'ب', commRate: 10 }, { id: 9, name: 'صفر', commRate: 10 }],
    clients: [{ id: 1, name: 'ع1', delegateId: 7, route: 'الأحد' }],
    products: [], adjustments: [], openings: [], commissionPayments: [] };
  // sale 1000 paid 1000, return 200 cash-refunded 200: remaining 0, not -200
  let book = { ...base,
    invoices: [{ id: 1, clientId: 1, delegateId: 7, route: 'الأحد',
      date: '2026-01-05', net: 1000, paid: 1000, items: [] }],
    returns: [{ id: 1, clientId: 1, delegateId: 7, route: 'الأحد', invoiceId: 1,
      date: '2026-01-07', total: 200, cashRefunded: 200, items: [] }],
    collections: [] };
  let r = C.acctPerfLedger(book, null, null).rows.find(x => x.delegateId === 7);
  assert.deepEqual([r.sales, r.returnsGross, r.netSales, r.paid, r.remaining],
    [1000, 200, 800, 800, 0]);
  // A sells, B collects on another route: paid follows the sale
  book = { ...base,
    invoices: [{ id: 1, clientId: 1, delegateId: 7, route: 'الأحد',
      date: '2026-01-05', net: 1000, paid: 0, items: [] }],
    returns: [],
    collections: [{ id: 1, clientId: 1, delegateId: 8, route: 'الاثنين',
      date: '2026-01-08', amount: 1000, allocations: [] }] };
  const rows = C.acctPerfLedger(book, null, null).rows;
  r = rows.find(x => x.delegateId === 7);
  assert.deepEqual([r.paid, r.remaining], [1000, 0]);
  assert.equal(r.routes.find(x => x.route === 'الأحد').paid, 1000);
  const b = rows.find(x => x.delegateId === 8);
  assert.deepEqual([b.sales, b.paid, b.remaining], [0, 0, 0]);
  const z = rows.find(x => x.delegateId === 9);
  assert.deepEqual([z.sales, z.paid], [0, 0]); // hidden by the UI filter above
});

test('note 37: custody load deducts warehouse, unload adds, damage never', async () => {
  const { C, CUST } = await import('../rikaz188/lib.mjs');
  const book = { openings: [{ openingType: 'inventory', prodId: 100, qty: 100, date: '2026-01-01' }],
    purchases: [], purchaseReturns: [], returns: [],
    invoices: [{ id: 1, clientId: 1, delegateId: 7, date: '2026-01-03',
      items: [{ prodId: 100, qty: 10 }] }],
    custodyMoves: [
      { id: 1, kind: 'load', delegateId: 7, prodId: 100, qty: 20, date: '2026-01-02' },
      { id: 2, kind: 'unload', delegateId: 7, prodId: 100, qty: 10, date: '2026-01-04' }] };
  // owner: 100 -20 load (sale from custody, no 2nd warehouse deduct) +10 unload = 90
  assert.equal(C.acctInventory(book).byProduct.get('100').qty, 90);
  book.custodyMoves[1] = { id: 2, kind: 'damage', delegateId: 7, prodId: 100,
    qty: 10, date: '2026-01-04', note: 'تلف' };
  assert.equal(C.acctInventory(book).byProduct.get('100').qty, 80); // damage stays out of warehouse
  // legacy single-record transfer moves custody sender -> receiver
  const moves = [
    { id: 1, kind: 'load', delegateId: 7, prodId: 100, prodName: 'سماد', qty: 20, date: '2026-01-02' },
    { id: 2, kind: 'transfer', delegateId: 7, toDelegateId: 8, prodId: 100,
      prodName: 'سماد', qty: 6, date: '2026-01-03' }];
  const q = dl => (CUST.custodyCompute({ moves, invoices: [], returns: [],
    delegateId: dl, cutoff: '2026-01-31' }).rows[0] || {}).qty;
  assert.equal(q(7), 14); assert.equal(q(8), 6);
  assert.deepEqual(C.acctValidateDoc('custody', moves[1], { today: '2026-02-01' }), []);
  // closed-period guard
  assert.match(CUST.custodyValidateMove(
    { kind: 'load', delegateId: 7, prodId: 100, qty: 1, date: '2026-01-02' },
    { today: '2026-02-01', closedThrough: '2026-01-31' }).join(' '), /الفترة مقفلة/);
  const seg = html.slice(html.indexOf('async function custodyDelete'),
    html.indexOf('async function custodyGenReport'));
  assert.match(seg, /closedThrough/);
});

test('note 38: last invoice respects delegate/route, reversal and createdAt', async () => {
  const seg = html.slice(html.indexOf('async function genLastInvRep()'),
    html.indexOf('function printLastInvRep()'));
  const frozen = html.slice(html.indexOf('function _frozenNamed('),
    html.indexOf('function _ledgerCards('));
  const run = async (dl, route, invoices, clients) => {
    const out = { innerHTML: '' };
    const led = { rows: [{ key: '1', name: 'أ', closing: 500, route: 'الأحد',
        frozen: false, orphan: false }],
      total: { debit: 500, credit: 0, closing: 500 }, frozenRows: [], orphanRows: [] };
    const fn = new Function('deps', `
      const {acctId,_repVal,acctLoadBook,acctAging,td,acctClientLedger,acctKey,
        acctAgeDays,n2,esc,fmt,dTxt,remLabel,waSnapSet,C,document,isoDate,acctDocDelegate,_repCols} = deps;
      ${frozen}
      ${seg}
      return genLastInvRep;`)({
      acctId: v => v || null,
      _repVal: id => id === 'rLiDl' ? dl : route,
      acctLoadBook: async () => ({ invoices, clients }),
      acctAging: () => ({ rows: [] }), td: () => '2026-12-24',
      acctClientLedger: () => led, acctKey: id => String(id ?? ''),
      acctAgeDays: () => 3,
      n2: v => Math.round((Number(v) || 0) * 100) / 100,
      esc: s => String(s), fmt: v => String(v), dTxt: d => d,
      remLabel: () => 'مدين', waSnapSet: () => {},
      isoDate: d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : null,
      acctDocDelegate: (doc, cd) => (doc && doc.delegateId != null && doc.delegateId !== '')
        ? doc.delegateId : (doc && doc.delegateFrozenNone ? null : cd),
      C: { settings: { invPrefix: 'INV' } }, _repCols: () => new Set(['route','since','overdue']),
      document: { getElementById: () => out } });
    await fn(); return out.innerHTML;
  };
  const clients = [{ id: 1, delegateId: 7, route: 'الأحد' }];
  const invs = [
    { id: 1, clientId: 1, num: 11, delegateId: 7, route: 'الأحد', date: '2026-01-05', createdAt: 100 },
    { id: 2, clientId: 1, num: 12, refNum: 'يدوي-77', delegateId: 7, route: 'الأحد', date: '2026-01-05', createdAt: 200 },
    { id: 3, clientId: 1, num: 13, delegateId: 7, route: 'الأحد', date: '2026-01-09', createdAt: 300, kind: 'reversal' },
    { id: 4, clientId: 1, num: 14, refNum: 'يدوي-88', delegateId: 8, route: 'الاثنين', date: '2026-01-10', createdAt: 400 }];
  // same-day tie by createdAt (12), reversal 13 and other delegate 14 ignored
  const h7 = await run(7, 'الأحد', invs, clients);
  assert.match(h7, /<td>77<\/td>/); assert.doesNotMatch(h7, /يدوي/); assert.doesNotMatch(h7, /INV-12/); // owner 2026-12-25: number only, no «يدوي» beside it
  assert.match(h7, /<th>اسم العميل<\/th><th>خط السير<\/th><th>رقم الفاتورة<\/th><th>تاريخ آخر فاتورة<\/th>/);
  assert.match(await run(8, null, invs, clients), /<td>88<\/td>/);
  assert.doesNotMatch(await run(7, 'الاثنين', invs, clients), /<td>88<\/td>/);
});

test('note 39: statement same-filter later diff; all-clients frozen footing', async () => {
  const seg = html.slice(html.indexOf('async function showStatement()'),
    html.indexOf('function printStm()'));
  assert.match(seg, /acctClientLedger\(book,\{delegateId:stmDid,bl:'history'\}\)/);
  assert.match(seg, /نفس المندوب/);
  assert.doesNotMatch(seg, /const todayBal=clRemain/);
  assert.match(seg, /led\.rows\.filter\(r=>!r\.frozen&&/);
  const { C } = await import('../rikaz188/lib.mjs');
  const book = { delegates: [{ id: 7, name: 'أ' }, { id: 8, name: 'ب' }],
    clients: [{ id: 1, name: 'ع1', delegateId: 7 },
      { id: 2, name: 'مجمّد', delegateId: 7, blacklisted: true }],
    products: [], returns: [], adjustments: [], openings: [], collections: [],
    commissionPayments: [],
    invoices: [
      { id: 1, clientId: 1, delegateId: 7, date: '2026-01-05', net: 1000, paid: 0, items: [] },
      { id: 2, clientId: 1, delegateId: 8, date: '2026-01-06', net: 400, paid: 0, items: [] },
      { id: 3, clientId: 1, delegateId: 7, date: '2026-02-05', net: 200, paid: 0, items: [] },
      { id: 4, clientId: 2, delegateId: 7, date: '2026-01-05', net: 900, paid: 0, items: [] }] };
  const period = C.acctClientLedger(book,
    { from: '2026-01-01', to: '2026-01-31', delegateId: 7, bl: 'history' });
  const today = C.acctClientLedger(book, { delegateId: 7, bl: 'history' });
  const p1 = period.rows.find(r => r.clientId === 1).closing;
  const t1 = today.rows.find(r => r.clientId === 1).closing;
  assert.equal(p1, 1000); assert.equal(t1, 1200);
  assert.equal(t1 - p1, 200); // only the February invoice, not delegate 8's 400
  const all = C.acctClientLedger(book,
    { from: '2026-01-01', to: '2026-01-31', delegateId: null, bl: 'current' });
  const shown = all.rows.filter(r => !r.frozen &&
    (r.docCount || r.opening || r.closing || !r.orphan));
  assert.equal(shown.reduce((s, r) => s + r.closing, 0), all.total.closing);
  assert.equal(all.frozen.closing, 900);
});

test('critic: WhatsApp PDF center-large, hidden excluded, dedupe, widths', () => {
  const seg = html.slice(html.indexOf('function waPdfHidden'),
    html.indexOf('async function waPdfMake'));
  const F = new Function(seg +
    ';return {waPdfBlocksFromDom,waPdfDedupeBlocks,waPdfColWidths,waPdfHidden};')();
  const txt = t => ({ nodeType: 3, textContent: t });
  const el = (tag, children, attrs = {}, classes = []) => ({
    nodeType: 1, tagName: tag, childNodes: children, children: children.filter(c => c.nodeType === 1),
    hidden: !!attrs.hidden,
    getAttribute: k => attrs[k] ?? null,
    classList: { contains: c => classes.includes(c) },
    querySelectorAll: () => [] });
  const root = el('DIV', [
    el('DIV', [txt('شركة النور')]),
    el('DIV', [txt('تقرير المندوبين — الفترة: يناير')]),
    el('DIV', [txt('مخفي')], { style: 'display:none' }),
    el('DIV', [txt('لا طباعة')], {}, ['np']),
    el('DIV', [txt('المصروف للمندوب: 70'), el('BR', []), txt('المتبقي: 30')],
      { style: 'text-align:center;font-size:1.6rem;font-weight:800' })]);
  const blocks = F.waPdfDedupeBlocks(F.waPdfBlocksFromDom(root),
    { title: 'تقرير المندوبين' }, 'شركة النور');
  assert.deepEqual(blocks.map(b => b.text),
    ['الفترة: يناير', 'المصروف للمندوب: 70', 'المتبقي: 30']);
  assert.equal(blocks[1].align, 'center');
  assert.ok(blocks[1].size >= 40, 'bottom line large: ' + blocks[1].size);
  assert.equal(blocks[2].align, 'center');
  // many columns: widths sum exactly, none crushed
  const w = F.waPdfColWidths([460, 460, 460, 460, 460, 460, 460, 460, 460, 460], 1112);
  assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1112) < 1e-6);
  assert.ok(Math.min(...w) > 100);
  const w2 = F.waPdfColWidths([460, 70, 70], 1112);
  assert.ok(Math.abs(w2.reduce((a, b) => a + b, 0) - 1112) < 1e-6);
  assert.ok(w2[0] > w2[1] && w2[1] >= 52);
  const make = html.slice(html.indexOf('async function waPdfMake'),
    html.indexOf('function waShareReport'));
  assert.match(make, /block\.align==='center'/);
  assert.match(make, /waPdfColWidths\(desired,CW\)/);
  assert.match(make, /waPdfDedupeBlocks\(/);
});

test('critic: program password digits only, profits alnum, route in masterSave, filler gone', () => {
  const m = html.match(/function pwDigitsOk\(p\)\{[^\n]*\}/);
  assert.ok(m);
  const ok = new Function(m[0] + ';return pwDigitsOk;')();
  assert.equal(ok('123'), false);
  assert.equal(ok('1234'), true);
  assert.equal(ok('abcd'), false);
  assert.equal(ok('12a4'), false);
  assert.equal(ok('١٢٣٤'), true);
  assert.equal((html.match(/pwDigitsOk\(/g) || []).length, 3); // def + program set points (profits moved to pwProfitPasswordOk, Band E)
  assert.doesNotMatch(html, /كلمة المرور قصيرة|كلمة المرور ' \+ PW_MIN_LEN \+ ' أحرف/);
  const master = html.slice(html.indexOf('async function _masterSave'),
    html.indexOf('async function saveClient'));
  assert.match(master, /store==='clients'&&!editId[\s\S]*?خط السير إلزامي للعميل الجديد/);
  for (const gone of ['البصمة تكشف التلف ولا تكشف التعديل المتعمّد',
    'حزمة المساعد الذكي الاختيارية إن كانت منزّلة',
    'الرصيد في الذاكرة كان مختلفًا عن مجموع الفواتير',
    'اطلب من المطوّر نسخة قابلة للتحديث قبل الاعتماد'])
    assert.ok(!html.includes(gone), 'filler remains: ' + gone);
  assert.ok(html.includes('يبقى فقط: التفعيل/الترخيص'));
});

test('strong sim fixes: reversal import, revocations, good-rows warning, filler, print bump',()=>{
 assert.match(html,/reversalOrigKind/); // note47: legacy kind normalized in b1 mirror
 assert.match(html,/seenRev/);
 assert.match(html,/delete extra\.revocations/);
 assert.match(html,/exportGoodRows\(\)\{\s*if\(!await appConfirm\('⚠️ ملف كامل مكشوف/);
 assert.match(html,/function _ledgerCards\(t,title\)\{ return ''; \}/);
 assert.match(html,/_printOnly/);
});

test('note 41: tasks/reminders center beside bell, note+date/time, fires into notifications, export/import', () => {
  // medium glowing button beside the bell in the topbar
  const btn = html.indexOf('id="tasksBtn"');
  const bell = html.indexOf('class="nbell-wrap"');
  assert.ok(btn > 0 && bell > btn && bell - btn < 300, 'tasks button beside bell');
  assert.match(html, /#tasksBtn\{[^}]*padding:9px 18px[^}]*animation:tasksGlow/);
  assert.match(html, /@keyframes tasksGlow/);
  // beautiful note modal: text + date + time
  assert.match(html, /id="tasksModal"[\s\S]*?id="remText"[\s\S]*?type="date" id="remDate"[\s\S]*?type="time" id="remTime"/);
  assert.match(html, /\.rem-note\{[^}]*#fffdf0[^}]*repeating-linear-gradient\(180deg,transparent 0 31px/); // cream ruled paper
  assert.match(html, /\.rem-note::before\{[^}]*width:38px[^}]*repeat-y/); // spiral rings
  assert.match(html, /\.rem-note::after\{[^}]*#f7c489[^}]*#6d8a4f/); // peach flowers + leaves
  for (const c of ['c1','c2','c3','c4','c5']) assert.ok(html.includes('.rem-note.' + c), 'paper colour ' + c);
  assert.match(html, /#tasksModal \.modal\{[^}]*linear-gradient[^}]*border-radius:22px/);
  assert.match(html, /backdrop-filter:blur\(6px\)/);
  for (const q of ['hour','evening','tomorrow','week'])
    assert.ok(html.includes('data-args-click=\'["' + q + '"]\''), 'quick chip ' + q);
  const rel = html.match(/function remRelText\(at,now\)\{[\s\S]*?\n\}/)[0];
  const remRelText = new Function(rel + ';return remRelText;')();
  assert.match(remRelText(7200000, 0), /بعد 2 ساعة/);
  assert.match(remRelText(0, 86400000), /فات من 1 يوم/);
  // pure helpers behave: input parsing + due selection
  const norm = html.match(/function remNorm\(r\)\{[\s\S]*?\n\}/)[0];
  const due = html.match(/function remDueList\(list,now\)\{[\s\S]*?\n\}/)[0];
  const inp = html.match(/function remInputAt\(dateStr,timeStr\)\{[\s\S]*?\n\}/)[0];
  const fns = new Function(norm + due + inp + ';return {remDueList,remInputAt};')();
  const at = fns.remInputAt('2026-12-26', '09:30');
  assert.equal(new Date(at).getHours(), 9);
  assert.equal(new Date(at).getMinutes(), 30);
  assert.equal(fns.remInputAt('2026-02-31', '09:30'), null);
  assert.equal(fns.remInputAt('', '09:30'), null);
  const now = at + 1000;
  const list = [
    { id: 'rem-a', text: 'اتصل بالمورد', at: at, done: false, firedAt: null },
    { id: 'rem-b', text: 'قادم', at: at + 3600000, done: false, firedAt: null },
    { id: 'rem-c', text: 'تم', at: at, done: true, firedAt: null },
    { id: 'rem-d', text: 'ظهر', at: at, done: false, firedAt: at },
  ];
  assert.deepEqual(fns.remDueList(list, now).map(r => r.id), ['rem-a']);
  // firing pushes a badged reminder notification and stamps firedAt once
  const chk = html.slice(html.indexOf('async function remCheckDue'), html.indexOf('let _remTimer'));
  assert.match(chk, /notifyPush\(\{key:'reminder-'\+r\.id,kind:'reminder',sev:'info',badge:true/);
  assert.match(chk, /rec\.firedAt=now; try\{ await idbPut\('reminders',rec\)/);
  assert.match(html, /_remTimer=setInterval\([\s\S]*?30000\)/);
  assert.match(html, /try\{ remStart\(\); \}catch\(e\)\{\}/);
  // export/import: reminders is a business store everywhere, old files keep device rows
  assert.match(html, /const B1_STORES=\[[^\]]*'reminders'\]/);
  assert.match(html, /const BACKUP_STORES = \[[^\]]*'reminders'\]/);
  assert.match(html, /reminders:'تذكير'/);
  assert.match(html, /st!=='reminders'\)/);
  assert.match(html, /if\(st==='reminders'\) continue; \/\/ pre-reminders file/);
  assert.ok(html.includes("وقت عرضه غير صالح"));
  // allowlist wiring
  for (const n of ['tasksOpen','tasksClose','tasksSave','tasksToggle','tasksDelete','tasksColor','tasksQuick'])
    assert.ok(html.includes("'" + n + "'"), n + ' allowlisted');
});

test('item 42: logo watermark visible on every report + company name/phone professional head', () => {
  // watermark sits above the opaque report sheet, faint, never blocks text
  assert.match(html, /\.watermark\{position:fixed;[^}]*pointer-events:none;z-index:5\}/);
  assert.match(html, /\.watermark img\{max-width:55%;max-height:55%;object-fit:contain;opacity:\.07;print-color-adjust:exact/);
  // every print kind incl. thermal 58/80 gets it when logo+setting present
  assert.ok(html.includes('const watermarkHtml=(all.watermark&&logo)'));
  assert.ok(!html.includes('all.watermark&&logo&&!thermal'));
  // WhatsApp PDF: watermark drawn faint on every page + phone in header
  assert.match(html, /const wmLogo=\(prAllSettings\(\)\.watermark&&prLogoData\(\)\)\?prLogoData\(\):'';/);
  assert.match(html, /c\.globalAlpha=0\.07;\s*\n\s*c\.drawImage\(wmImg,\(W-w\)\/2,\(H-h\)\/2,w,h\);/);
  assert.ok(html.includes("[coAddress,coPhone?'☎ '+coPhone:'']"));
  // company head sub: phone shows even with no address, LTR number
  const fn = html.match(/function coHeadSubHtml\(cls\)\{[\s\S]*?\n\}/)[0];
  const esc = x => String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;');
  const run = settings => new Function('C','esc', fn + ';return coHeadSubHtml;')({settings}, esc)();
  assert.match(run({phone:'01001234567'}), /☎ <span dir="ltr">01001234567<\/span>/);
  assert.match(run({address:'القاهرة',phone:'0100'}), /القاهرة — ☎/);
  assert.equal(run({}), '');
  assert.equal(run({address:123,phone:null}), '');
  // header-none surfaces all carry it: invoice, return, statement, financier,
  // batch cover, clients/products/delegates lists
  assert.ok((html.match(/coHeadSubHtml\(/g)||[]).length >= 9, 'all header-none surfaces');
  assert.ok(!html.includes("co.address?`<div"), 'phone no longer hidden without address');
  // central print head: logo + company + address + phone
  assert.match(html, /phone\?'☎ <span dir="ltr">'/);
});

test('note 43: assistant compound questions — top clients, overdue, month vs month, stagnant (rules only)', () => {
  const seg = html.slice(html.indexOf('/*B8-CORE-START*/'), html.indexOf('/*B8-CORE-END*/'));
  const A = new Function(seg + ';return{asstAnswer,asstAnswerCtx};')();
  const data = {
    clients: [{name:'أحمد',remain:1250.5},{name:'سارة',remain:900},{name:'محمود',remain:3000},
      {name:'خالد',remain:100},{name:'منى',remain:2000},{name:'عمر',remain:500},{name:'ليلى',remain:-50}],
    products: [{name:'سماد',price:10,stockDerived:40,lastSaleDays:120},
      {name:'مبيد',price:5,stockDerived:3,lastSaleDays:null},
      {name:'يوريا',price:7,stockDerived:20,lastSaleDays:5},
      {name:'كالسيوم',price:9,stockDerived:0,lastSaleDays:null}],
    overdue: {days:90,invoices:3,clients:2,amount:4500,
      rows:[{name:'محمود',debit:3000,oldestAge:140},{name:'منى',debit:1500,oldestAge:95}]},
    monthCompare: {curSales:12000,curCount:30,prevSales:10000,prevCount:25},
    topSalesClients: [{name:'سارة',sales:8000},{name:'أحمد',sales:6000}],
  };
  // top 5 debtors, ranked, creditor excluded; digit, word and Arabic-digit forms
  for (const q of ['مين أكبر 5 عملاء؟','اكبر خمسه عملاء مديونيه','مين أكبر ٥ عملاء؟']) {
    const a = A.asstAnswer(q, data);
    assert.match(a, /أكبر 5 عملاء مديونية: 1\) محمود — 3,000\.00 جنيه؛ 2\) منى — 2,000\.00/);
    assert.match(a, /5\) عمر — 500\.00 جنيه/);
    assert.ok(!a.includes('ليلى') && !a.includes('خالد'));
  }
  assert.match(A.asstAnswer('مين أكبر 2 عملاء مبيعات؟', data), /أكبر 2 عملاء مبيعات: 1\) سارة — 8,000\.00/);
  assert.match(A.asstAnswer('أكبر مدين مين؟', data), /أكبر مدين: محمود — 3,000\.00/);
  // overdue: same 90-day definition as the report, count + clients + amount
  assert.match(A.asstAnswer('كام فاتورة متأخرة؟', data),
    /3 فاتورة مفتوحة أكثر من 90 يوم عند 2 عميل، بمبلغ مفتوح 4,500\.00 جنيه — محمود/);
  assert.match(A.asstAnswer('مين العملاء المتأخرين؟', data), /منى \(1,500\.00 جنيه، آخر فاتورة منذ 95 يوم\)/);
  assert.match(A.asstAnswer('كام فاتورة متأخرة؟', {...data, overdue:{days:90,invoices:0,clients:0,amount:0,rows:[]}}),
    /مفيش فواتير متأخرة/);
  // month vs month: same elapsed days, diff and percent from program numbers
  assert.match(A.asstAnswer('قارن الشهر بالشهر', data),
    /الشهر الحالي حتى اليوم: 12,000\.00 جنيه \(30 فاتورة\) \| نفس الفترة الشهر اللي فات: 10,000\.00 جنيه \(25 فاتورة\) \| الفرق: \+2,000\.00 جنيه \(\+20\.0%\)/);
  assert.match(A.asstAnswer('مبيعات الشهر كام؟', data), /مبيعات الشهر الحالي حتى اليوم: 12,000\.00/);
  // stagnant: stock>0 and no sale in 90 days; fresh and zero-stock excluded
  const stag = A.asstAnswer('إيه الأصناف الراكدة؟', data);
  assert.match(stag, /سماد \(مخزون 40، آخر بيع منذ 120 يوم\)؛ مبيد \(مخزون 3، لم يُبع قبل كده\)/);
  assert.ok(!stag.includes('يوريا') && !stag.includes('كالسيوم'));
  // no hijack of existing answers
  assert.match(A.asstAnswer('مديونية أحمد كام؟', data), /الفلوس اللي على أحمد: 1,250\.50/);
  // asstData wiring: aging/month/top-sales/last-sale computed from the book
  assert.match(html, /const _aging=acctAging\(book,td\(\),90\);/);
  assert.match(html, /monthCompare=\{curSales:_curLed\.total\.sales/);
  assert.match(html, /_clientRows=acctClientLedger\(book,\{to:td\(\),bl:'history'\}\)\.rows/);
  assert.match(html, /lastSaleDays:_ls\?acctAgeDays\(_ls,td\(\)\):null/);
});

test('note 45: spiral notebook floral lined note (owner image) + date/time at bottom', () => {
  // cream ruled paper, peach lace top/bottom, leather edge
  assert.match(html, /\.rem-note\{[^}]*border-right:7px solid #a86438[^}]*rgba\(243,201,141/);
  assert.match(html, /\.rem-note\{[^}]*padding:58px 22px 16px 56px/); // room for flowers + spiral
  // spiral binding down the left, floral corner top-left, both pure CSS (no image weight)
  assert.match(html, /\.rem-note::before\{[^}]*left:0;width:38px[^}]*background-size:38px 34px/);
  assert.match(html, /\.rem-note::after\{[^}]*top:2px;left:34px;width:168px;height:118px[^}]*pointer-events:none/);
  assert.ok(!/rem-note[^}]*url\(/.test(html), 'no external note image');
  // text sits on the ruled lines
  assert.match(html, /\.rem-text\{[^}]*line-height:32px/);
  // date/time is the LAST thing in the note, after text and actions
  const render = html.match(/function tasksRender\(\)\{[\s\S]*?\n\}/)[0];
  const iText = render.indexOf('rem-text'), iActs = render.indexOf('rem-acts'), iFoot = render.indexOf('rem-foot');
  assert.ok(iText > 0 && iActs > iText && iFoot > iActs, 'date/time at bottom of note');
  assert.match(render, /rem-foot"><span class="rem-when">📅 '\+esc\(remWhenText\(r\.at\)\)/);
  assert.match(html, /\.rem-foot\{text-align:center/);
});

test('note 46: up to 50 notes, new-note button, edit any note anytime', () => {
  assert.match(html, /const REM_MAX=50;/);
  assert.match(html, /data-fn-click="tasksNew"[^>]*>➕ تذكير جديد</);
  assert.match(html, /id="remCount"/);
  assert.match(html, /REM_LIST\.length\+' \/ '\+REM_MAX\+' نوته'/);
  // cap blocks a NEW note at 50 but never an edit
  assert.match(html, /if\(!editing&&REM_LIST\.length>=REM_MAX\)\{ showToast\('❌ وصلت لحد '\+REM_MAX\+' نوته/);
  // edit fills the form and save updates the same id, reopens and re-arms the reminder
  assert.match(html, /data-fn-click="tasksEdit"/);
  assert.match(html, /function tasksEdit\(id\)\{[\s\S]*?REM_EDIT_ID=r\.id;[\s\S]*?حفظ التعديل/);
  assert.match(html, /editing\?\{id:editing\.id,text:text\.slice\(0,2000\),at:at,done:false,color:REM_COLOR,firedAt:null,createdAt:editing\.createdAt/);
  assert.match(html, /if\(editing\) notifyClose\('reminder-'\+editing\.id\);/);
  for (const n of ['tasksNew','tasksEdit'])
    assert.ok(html.includes("'" + n + "'"), 'allowlisted ' + n);
});

test('note 50: every report checked one by one — optional columns rail on all wide reports', () => {
  // panels with a left rail, core columns only by default
  const rails = {
    'rpanel-client': ['route','delegate','opening','returnsGross','retDeducted','cashRefund','adjNet'],
    'rpanel-balance': ['route','delegate','opening','returnsGross','retDeducted','cashRefund','adjNet'],
    'rpanel-route': ['route','delegate','opening','returnsGross','retDeducted','cashRefund','adjNet','movement'],
    'rpanel-lastinvrep': ['since','overdue'],
    'rpanel-bs': ['itemType','retQty','returnsGross'],
    'rpanel-returnsrep': ['manualRef','items','retDeducted','cashRefund'],
    'rpanel-clientsettle': ['route','debit','credit'],
  };
  const panelIds = [...html.matchAll(/id="(rpanel-[a-z]+)"/g)].map(m => m[1]);
  for (const [panel, cols] of Object.entries(rails)) {
    const start = html.indexOf('id="' + panel + '"');
    const next = panelIds.map(id => html.indexOf('id="' + id + '"')).filter(i => i > start).sort((a,b)=>a-b)[0];
    const seg = html.slice(start, next || start + 4000);
    assert.match(seg, /class="rep-wrap"><div id="r\w+Out"><\/div><div class="rep-cols">/, panel + ' rail outside output');
    const boxes = [...seg.matchAll(/<input type="checkbox" class="repCol" value="(\w+)" data-fn-change="repColsChanged"/g)];
    assert.deepEqual(boxes.map(b => b[1]), cols, panel + ' optional columns');
    assert.doesNotMatch(seg, /class="repCol"[^>]*checked/, panel + ' unchecked by default');
  }
  // generators read the rail; no wide report renders all columns unconditionally
  for (const call of ["_repCols('rClOut')","_repCols('rBalOut')","_repCols('rRtOut')","_repCols('rLiOut')",
    "_repCols('rBsOut')","_repCols('rRetOut')","_repCols('rSettleOut')"])
    assert.ok(html.includes(call), call);
  // filler diagnostics only when actually nonzero (bestsellers + split)
  assert.match(html, /\(led\.headerDiff\|\|led\.noLineCount\|\|led\.untypedLines\)/);
  assert.match(html, /\(prod\.headerDiff\|\|prod\.noLineCount\)/);
  // owner-specified reports stay exactly as specified, no rail, no extra columns
  assert.match(html, /<th>المندوب<\/th><th>إجمالي المبيعات<\/th><th>إجمالي المرتجعات<\/th><th>إجمالي المسدد الصافي<\/th><th>نسبة العمولة<\/th><th>عمولة المندوب<\/th>/);
  assert.match(html, /<th>المندوب<\/th><th>إجمالي المبيعات<\/th><th>إجمالي المرتجعات<\/th><th>صافي المبيعات<\/th><th>إجمالي المسدد الصافي<\/th><th>غير مسدد من مبيعات الفترة<\/th>/);
});

test('note 51: customer statement verified — zero lines hidden, all-clients optional columns', () => {
  assert.match(html, /id="stmCols"/);
  assert.ok(html.includes("_clientRowsTable(rows,true,_repCols('stmContent'))"));
  assert.match(html, /_sumLines=bd\.lines\.filter/);
  assert.match(html, /bd\.lines\.filter\(l=>Number\(l\.value\)!==0\)/);
  assert.ok(!html.includes('stmWhy') && !html.includes('whyCard'));
});

test('note 52: WhatsApp PDF already attached via Windows share sheet', () => {
  // Owner: file already attached, only pick the person and press send.
  // Primary route shares the finished PDF file itself (share sheet ->
  // WhatsApp -> person -> send); wa.me save+attach stays fallback only.
  assert.match(html, /الملف مرفق جاهز — اختر واتساب ثم الشخص ثم إرسال/);
  assert.match(html, /إرسال واتساب — الملف مرفق/);
  const openNow = html.slice(html.indexOf('async function waSaveAndOpenWhatsApp()'),
    html.indexOf('async function waRevealPdf()'));
  assert.match(openNow, /new File\(\[pdf\],_waCurrent\.filename,\{type:'application\/pdf'\}\)/);
  assert.match(openNow, /navigator\.canShare\(\{files:\[file\]\}\)/);
  assert.match(openNow, /navigator\.share\(\{files:\[file\]/);
  assert.ok(openNow.indexOf('navigator.share') < openNow.lastIndexOf('await waSaveAndOpenWhatsApp()'),
    'share sheet first, wa.me fallback after');
  assert.match(openNow, /AbortError/); // owner closed the sheet: no fallback nag
  // PDF prebuilt when the modal opens, so the click keeps user activation
  const confirm = html.slice(html.indexOf('function waOpenConfirm('),
    html.indexOf('function waSetBusy('));
  assert.match(confirm, /_waCurrent\.pdfPromise=waPdfMake\(snap,outId\)/);
  assert.ok(!html.includes('تم الإرسال'), 'never claims sent');
});

test('note 54: first click paints page, heavy render deferred, stale render superseded', () => {
  const go = html.slice(html.indexOf('function go(name,btn)'));
  const body = go.slice(0, go.indexOf('\nfunction showRep'));
  // no heavy work before the page switch paints
  const beforePaint = body.slice(0, body.indexOf("pg.classList.add('active')"));
  assert.doesNotMatch(beforePaint, /ssFillSuggest\(\)|acts\[name\]\(\)/);
  // render deferred past paint, guarded by the navigation token
  assert.match(body, /const _goToken=\+\+_goSeq;/);
  assert.match(body, /const _goRender=\(\)=>\{ if\(_goToken!==_goSeq\) return;/);
  assert.match(body, /requestAnimationFrame\(\(\)=>requestAnimationFrame\(_goRender\)\)/);
  // instant press feedback, no double-tap delay
  assert.match(html, /\.sidebar-btn,\.qb,button\{touch-action:manipulation\}/);
  assert.match(html, /\.sidebar-btn:active,\.qb:active\{/);
});
