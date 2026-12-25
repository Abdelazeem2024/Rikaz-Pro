// Band C — print system + WhatsApp core/wiring. Device proof (real printers,
// WhatsApp login/send) is named in bandC-report.md, not claimed here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const rust = fs.readFileSync(path.join(APP, 'src-tauri', 'src', 'main.rs'), 'utf8').replace(/\r\n/g,'\n');
const tauriConf = fs.readFileSync(path.join(APP, 'src-tauri', 'tauri.conf.json'), 'utf8').replace(/\r\n/g,'\n');
const cspTool = fs.readFileSync(path.join(APP, 'tools', 'update', 'csp.cjs'), 'utf8').replace(/\r\n/g,'\n');
const cargo = fs.readFileSync(path.join(APP, 'src-tauri', 'Cargo.toml'), 'utf8').replace(/\r\n/g,'\n');

function core(start, end, returns) {
  const a = html.indexOf(start); const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return new Function(html.slice(a, b) + ';return {' + returns + '};')();
}
const pr = core('/*PRINT-CORE-START*/', '/*PRINT-CORE-END*/',
  'prDefaults,prSanitizeCfg,prSanitizeAll,prPageCss,prDensity,prContentWidthMm,prEffectiveBw,prFontPt,prCopiesHtml');
const wa = core('/*WA-CORE-START*/', '/*WA-CORE-END*/',
  'waNormalizePhone,waBuildUrl,waReportText,waBalanceText,WA_FALLBACK_BASE');

test('print page CSS exact per size/orientation/margin', () => {
  const cfg = (o) => pr.prSanitizeCfg(Object.assign(pr.prDefaults(), o));
  assert.equal(pr.prPageCss(cfg({})), '@page{size:210mm 297mm;margin:12mm}', 'default = old behaviour');
  assert.equal(pr.prPageCss(cfg({ orient: 'landscape' })), '@page{size:297mm 210mm;margin:12mm}');
  assert.equal(pr.prPageCss(cfg({ size: 'a5' })), '@page{size:148mm 210mm;margin:12mm}');
  assert.equal(pr.prPageCss(cfg({ size: 'a5', orient: 'landscape', margin: 'small' })),
    '@page{size:210mm 148mm;margin:5mm}');
  assert.equal(pr.prPageCss(cfg({ size: 'letter', margin: 'none' })), '@page{size:216mm 279mm;margin:0mm}');
  assert.equal(pr.prPageCss(cfg({ size: 't58' })), '@page{size:58mm auto;margin:2mm}');
  assert.equal(pr.prPageCss(cfg({ size: 't80', margin: 'none' })), '@page{size:80mm auto;margin:0mm}');
  assert.equal(pr.prPageCss(cfg({ size: 'custom', customW: 100, customH: 0 })),
    '@page{size:100mm auto;margin:12mm}', 'custom roll');
  assert.equal(pr.prPageCss(cfg({ size: 'custom', customW: 100, customH: 150, margin: 'custom', marginMm: 7 })),
    '@page{size:100mm 150mm;margin:7mm}');
  assert.equal(pr.prContentWidthMm(cfg({ size: 't58' })), 48);
  assert.equal(pr.prContentWidthMm(cfg({ size: 't80' })), 72);
  assert.equal(pr.prDensity(cfg({ size: 't58' })), 'narrow');
  assert.equal(pr.prDensity(cfg({ size: 'a5' })), 'mid');
  assert.equal(pr.prDensity(cfg({})), 'wide');
  assert.equal(pr.prEffectiveBw(cfg({ size: 't80' })), true, 'thermal B&W default on');
  assert.equal(pr.prEffectiveBw(cfg({})), false, 'paper B&W default off');
  assert.equal(pr.prEffectiveBw(cfg({ bw: true })), true);
  assert.equal(pr.prFontPt(cfg({})), 11);
  assert.equal(pr.prFontPt(cfg({ size: 't58', font: 'small' })), 9);
  assert.equal(pr.prCopiesHtml('<p>x</p>', 1), '<p>x</p>');
  assert.equal((pr.prCopiesHtml('<p>x</p>', 3).match(/pr-copy-sep/g) || []).length, 2);
});

test('print sanitize clamps/drops, per-kind settings, legacy flat migrates', () => {
  const bad = pr.prSanitizeCfg({ size: 'huge', copies: 99, customW: 9999, marginMm: -5, evil: 1 });
  assert.equal(bad.size, 'a4'); assert.equal(bad.copies, 10);
  assert.equal(bad.customW, 420); assert.equal(bad.marginMm, 0);
  assert.equal('evil' in bad, false);
  const all = pr.prSanitizeAll({ invoice: { size: 't80' }, footer: 'x'.repeat(200), logo: false });
  assert.equal(all.invoice.size, 't80');
  assert.equal(all.report.size, 'a4');
  assert.equal(all.footer.length, 120);
  assert.equal(all.logo, false); assert.equal(all.watermark, true);
  const legacy = pr.prSanitizeAll({ size: 't58', copies: 2 });
  assert.equal(legacy.invoice.size, 't58'); assert.equal(legacy.statement.copies, 2);
  assert.deepEqual(pr.prSanitizeAll(null).invoice, pr.prDefaults());
  // Settings card + preview bar short labels.
  for (const label of ['مقاس الفاتورة', 'مقاس المرتجع', 'مقاس التقارير', 'مقاس الكشف',
      'عرض مخصص مم', 'طول مخصص مم', 'الشعار', 'علامة مائية', 'نص أسفل الورقة', 'معاينة تجريبية',
      'المقاس', 'الاتجاه', 'الهوامش', 'نسخ', 'الخط', 'أبيض وأسود', 'حراري 58', 'حراري 80']) {
    assert.ok(html.includes(label), 'label ' + label);
  }
  // Export: print travels (not secret/device), normalized on sanitize.
  assert.ok(!/B1_(SECRET|DEVICE)_SETTINGS=\[[^\]]*'print'/.test(html));
  assert.match(html, /out\.print=prSanitizeAll\(out\.print\)/);
  assert.match(html, /settingsPatch\(\{print:all\}\)/);
});

test('print guard gaps fixed: expenses + stmType + split element', () => {
  assert.match(html, /rExpOut:\['rExpFrom','rExpTo','rExpItem','rExpMode'\]/);
  assert.match(html, /genExpensesRep:'rExpOut'/);
  assert.match(html, /stmContent:\['stmDl','stmClId','stmFrom','stmTo','stmType'\]/);
  assert.ok(!html.includes('splitRepPrint'), 'split print uses rSplitOut');
  assert.match(html, /getElementById\('rSplitOut'\)/);
  // tfoot must not repeat on every page; thead repeats.
  const printCss = html.split('function prCss')[1].split('function prOpen')[0];
  assert.ok(printCss.includes('thead{display:table-header-group}'));
  assert.ok(!printCss.includes('tfoot{display:table-footer-group}'));
  assert.ok(printCss.includes('print-color-adjust:exact'));
  assert.ok(printCss.includes('overflow:visible!important'));
  // Header duplication: invoice/return/statement/financier/clients pass header none.
  assert.ok((html.match(/header:'none'/g) || []).length >= 4);
  assert.match(html, /header:id==='stmContent'\?'none'/);
  assert.match(html, /pr-hide-narrow/);
  // Class inventory: classes used in printable templates are defined in print CSS.
  for (const cls of ['badge', 'bgg', 'bggo', 'bgr', 'bgb', 'info-tbl', 'alert', 'stat-card',
      'stm-head', 'stm-final', 'pr-head', 'pr-foot', 'pr-copy-sep']) {
    assert.ok(printCss.includes('.' + cls), 'print CSS defines .' + cls);
  }
  // Scriptless iframe preserved.
  assert.match(html, /setAttribute\('sandbox','allow-same-origin allow-modals'\)/);
});

test('WhatsApp phone normalization matrix (Egypt + Arabic digits)', () => {
  const ok = (raw, digits) => {
    const r = wa.waNormalizePhone(raw);
    assert.equal(r.ok, true, raw + ' ' + JSON.stringify(r));
    assert.equal(r.digits, digits, raw);
  };
  ok('01012345678', '201012345678');
  ok('010 1234 5678', '201012345678');
  ok('010-1234-5678', '201012345678');
  ok('(010) 12345678', '201012345678');
  ok('+201012345678', '201012345678');
  ok('00201012345678', '201012345678');
  ok('1012345678', '201012345678');
  ok('٠١٠١٢٣٤٥٦٧٨', '201012345678');
  ok('01112345678', '201112345678');
  ok('01212345678', '201212345678');
  ok('01512345678', '201512345678');
  ok('+966512345678', '966512345678');
  ok('01012345678 / 01112345678', '201012345678');
  assert.equal(wa.waNormalizePhone('01312345678').ok, false, '013 invalid prefix');
  assert.equal(wa.waNormalizePhone('0223456789').reason, 'landline');
  assert.equal(wa.waNormalizePhone('034567890').reason, 'landline');
  assert.equal(wa.waNormalizePhone('').reason, 'empty');
  assert.equal(wa.waNormalizePhone(null).reason, 'empty');
  assert.equal(wa.waNormalizePhone('abc').ok, false);
  assert.equal(wa.waNormalizePhone('010123').ok, false);
  assert.equal(wa.waNormalizePhone('+201312345678').ok, false);
});

test('WhatsApp URL encoding round-trip + caps + fallback', () => {
  const text = 'كشف حساب\nالرصيد: ١٬٠٠٠ & + % / # ?';
  const built = wa.waBuildUrl('201012345678', text);
  assert.equal(built.ok, true);
  assert.ok(built.url.startsWith('https://wa.me/201012345678?text='));
  assert.ok(!/[\s\u0600-\u06FF]/.test(built.url), 'no raw space/Arabic in URL');
  assert.equal(decodeURIComponent(built.url.split('?text=')[1]), text);
  const fb = wa.waBuildUrl(null, 'مرحبا');
  assert.ok(fb.url.startsWith(wa.WA_FALLBACK_BASE));
  assert.equal(wa.waBuildUrl('201012345678', 'x'.repeat(1501)).ok, false, 'over-cap refused, never truncated');
});

test('WhatsApp text: totals identity, balance wording, no profit', () => {
  const fmt = (n) => Number(n).toFixed(2);
  const snap = { company: 'شركة', title: 'كشف حساب', name: 'أحمد',
    periodLabel: 'من 2026-01-01 إلى 2026-01-31',
    lines: [{ label: 'مبيعات الفترة', value: 5000 },
      { label: 'الرصيد الختامي', value: 600, balance: true }] };
  const text = wa.waReportText(snap, fmt);
  assert.ok(text.includes('مبيعات الفترة: 5000.00 جنيه'));
  assert.ok(text.includes('الرصيد الختامي: 600.00 جنيه (مدين)'));
  assert.ok(!text.includes('ربح'), 'no profit in WhatsApp text');
  assert.equal(wa.waBalanceText('الرصيد', -250, fmt), 'الرصيد: 250.00 جنيه (دائن — لكم)');
  assert.equal(wa.waBalanceText('الرصيد', 0, fmt), 'الرصيد: مسدد');
  // Snapshot wiring: every report output + statement set from generator locals.
  for (const out of ['rDailyOut', 'rMonthOut', 'rClOut', 'rDlOut', 'rRtOut', 'rLiOut',
      'rBsOut', 'rPerfOut', 'rOverdueOut', 'rSettleOut', 'rBalOut',
      'rRetOut', 'rExpOut', 'rSplitOut', 'stmContent']) {
    assert.ok(html.includes("'" + out + "'"), 'snapshot ' + out);
    assert.ok(html.includes('waSnap'), 'waSnap present');
  }
  assert.match(html, /delete _waSnap\[outId\]/, 'wrapper clears stale snapshot');
  assert.match(html, /snap\.ver\)!==Number\(DATA_VER\)/);
  // Buttons in Reports + statement; note 10 (1.3.5): the report travels
  // as a real PDF file named by the report name, never as message text.
  assert.ok((html.match(/waShareReport/g) || []).length >= 14); // note20: one report removed
  assert.ok(html.includes('waShareStatement'));
  assert.ok(html.includes('id="waModal"') && html.includes('id="waPdfName"'));
  assert.ok(!html.includes('id="waText"'), 'no message-text textarea');
  assert.ok(html.includes('إرسال واتساب — الملف مرفق'));
  assert.ok(html.includes('تم فتح واتساب — أرفق ملف PDF من 📎 ثم اضغط إرسال'));
  assert.ok(!html.includes('تم الإرسال'), 'never claims sent');
});

test('WhatsApp Rust opener allowlist + no window.open/CSP/plugin', () => {
  assert.match(rust, /fn wa_url_allowed/);
  assert.match(rust, /strip_prefix\("https:\/\/wa\.me\/"\)/);
  assert.match(rust, /async fn open_whatsapp/);
  assert.match(rust, /RIKAZ_WA_URL/);
  assert.match(rust, /Start-Process \$env:RIKAZ_WA_URL/);
  assert.ok(!/window\.open\([^)]*wa\.me/.test(html));
  assert.ok(!html.includes("location.href='https://wa.me"));
  assert.ok(!tauriConf.includes('wa.me'), 'no wa.me in CSP');
  assert.ok(!cspTool.includes('wa.me'), 'no wa.me in CSP tool');
  assert.ok(!/opener|shell/.test(cargo), 'no opener/shell plugin');
  assert.match(html, /invoke\('open_whatsapp',\{url:built\.url\}\)/);
});
