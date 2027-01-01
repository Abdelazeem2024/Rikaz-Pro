// Rikaz 1.3.44 — «حفظ PDF» on every report/statement: native Save dialog
// (owner chooses the location) with the ready report_subject filename
// (تقرير العملاء_محمد), customer OR delegate, on all surfaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const seg = (a, b) => {
  const i = html.indexOf(a), j = html.indexOf(b, i);
  assert.ok(i >= 0 && j > i, 'segment ' + a);
  return html.slice(i, j);
};
const core = seg('/*WA-CORE-START*/', '/*WA-CORE-END*/');
const wa = new Function(core + ';return {waPdfFileName,snapDisplayName,waReportText};')();

test('filename is report_subject with underscore (owner example)', () => {
  // customers report for delegate محمد — the owner example verbatim
  assert.equal(wa.waPdfFileName({ title: 'تقرير العملاء', fileSubject: ['محمد'] }),
    'تقرير العملاء_محمد.pdf');
  // delegate report: delegate name too, clean file title (no slash)
  assert.equal(wa.waPdfFileName({ title: 'تقرير مندوبي الشركة/الموزّع',
    fileTitle: 'تقرير المندوبين', fileSubject: ['محمد'] }), 'تقرير المندوبين_محمد.pdf');
  // customer statement: customer name, «م /» never in the filename
  assert.equal(wa.waPdfFileName({ title: 'كشف حساب', name: 'محمد', fileSubject: 'محمد' }),
    'كشف حساب_محمد.pdf');
  assert.equal(wa.waPdfFileName({ title: 'كشف حساب', name: 'م / محمد' }), 'كشف حساب_محمد.pdf');
  // custody delegate
  assert.equal(wa.waPdfFileName({ title: 'تقرير العهد', name: 'محمود',
    nameKind: 'delegate', fileSubject: 'محمود' }), 'تقرير العهد_محمود.pdf');
  // all / no subject: report name only
  assert.equal(wa.waPdfFileName({ title: 'تقرير العملاء', fileSubject: [] }), 'تقرير العملاء.pdf');
  assert.equal(wa.waPdfFileName({ title: 'التقرير اليومي' }), 'التقرير اليومي.pdf');
  // delegate + route both named
  assert.equal(wa.waPdfFileName({ title: 'تقرير خطوط السير', fileSubject: ['محمد', 'خط الجيزة'] }),
    'تقرير خطوط السير_محمد_خط الجيزة.pdf');
  // illegal Windows chars and trailing dots never survive
  const bad = wa.waPdfFileName({ title: 'تقرير', fileSubject: 'محمد/علي: *?' });
  assert.ok(!/[\\/:*?"<>|]/.test(bad), bad);
  assert.equal(wa.waPdfFileName({ title: 'تقرير', fileSubject: 'محمد...' }), 'تقرير_محمد.pdf');
  assert.equal(wa.waPdfFileName({ title: 'con' }), 'تقرير_con.pdf');
  // long subject capped, report + underscore + subject start kept
  const long = wa.waPdfFileName({ title: 'تقرير العملاء', fileSubject: 'م'.repeat(300) });
  assert.ok(long.length <= 124 && long.startsWith('تقرير العملاء_ممم'), long);
  assert.equal(wa.waPdfFileName({}), 'تقرير.pdf');
});

test('delegate is never displayed as a customer «م /»', () => {
  assert.equal(wa.snapDisplayName({ name: 'محمود', nameKind: 'delegate' }), 'محمود');
  assert.equal(wa.snapDisplayName({ name: 'أحمد' }), 'م / أحمد');
  const txt = wa.waReportText({ title: 'تقرير العهد', name: 'محمود', nameKind: 'delegate', lines: [] }, v => v);
  assert.ok(txt.includes('محمود') && !txt.includes('م /'), txt);
});

const REPORT_OUTS = ['rDailyOut', 'rMonthOut', 'rClOut', 'rDlOut', 'rRtOut', 'rLiOut',
  'rBsOut', 'rOverdueOut', 'rBalOut', 'rRetOut', 'rSplitOut', 'rSettleOut', 'rPerfOut', 'rExpOut'];

test('every report/statement surface has a direct save button', () => {
  const saveOuts = [...html.matchAll(/data-fn-click="saveReportPdf" data-args-click='\["([A-Za-z]+)"\]'>💾 حفظ PDF<\/button>/g)]
    .map(m => m[1]).sort();
  assert.deepEqual(saveOuts, [...REPORT_OUTS, 'stmContent', 'custRepOut', 'liContent', 'acctSummary'].sort(),
    '14 reports + statement + custody + client history + treasury');
  // each save button sits beside its WhatsApp/print button for the same out
  for (const out of REPORT_OUTS)
    assert.ok(html.includes(`data-fn-click="waShareReport" data-args-click='["${out}"]'>💬 واتساب</button>`
      + `<button class="btn bb" data-fn-click="saveReportPdf" data-args-click='["${out}"]'>💾 حفظ PDF</button>`), out);
  for (const fn of ['saveListClientsPdf', 'saveListProductsPdf', 'saveListDelegatesPdf',
                    'saveFinStatementPdf', 'saveSettlementsPdf'])
    assert.equal((html.match(new RegExp(`data-fn-click="${fn}"`, 'g')) || []).length, 1, fn + ' button');
  assert.equal((html.match(/💾 حفظ PDF/g) || []).length, 23, '23 save surfaces, no more no less');
  // dispatcher allowlist carries every save entry
  const allow = seg('const _ACT_ALLOW_NAMES=', '];');
  for (const fn of ['saveReportPdf', 'saveListClientsPdf', 'saveListProductsPdf',
                    'saveListDelegatesPdf', 'saveFinStatementPdf', 'saveSettlementsPdf'])
    assert.ok(allow.includes(`'${fn}'`), fn + ' allowlisted');
});

test('every generator stamps its filename subject from its own locals', () => {
  for (const out of REPORT_OUTS) {
    const i = html.indexOf(`waSnapLedger('${out}'`) >= 0
      ? html.indexOf(`waSnapLedger('${out}'`) : html.indexOf(`waSnapSet('${out}'`);
    assert.ok(i >= 0, out + ' snapshot');
    assert.ok(/fileSubject:|fileDelegateId:/.test(html.slice(i, i + 320)), out + ' file subject');
  }
  // delegate-filtered reports name the delegate; «الكل» adds nothing
  assert.match(html, /function repDelegateSubject\(dlId\)\{/);
  assert.match(html, /مندوب يتيم \(/);
  assert.equal((html.match(/fileDelegateId:dlId[,}]/g) || []).length, 12); // monthly summary+detail share _waMonthlySnap (Muse13)
  assert.equal((html.match(/fileDelegateId:dlId,fileSubject:route\?\[route\]:\[\]/g) || []).length, 3);
  // customer surfaces name the customer; split falls back to the delegate
  assert.match(html, /fileDelegateId:cl\?null:dlId,fileSubject:cl\?cl\.name:\[\]/);
  assert.equal((html.match(/name:custName,fileSubject:custName/g) || []).length, 2);
  assert.match(html, /fileTitle:'كشف حساب جميع العملاء',fileDelegateId:stmDid/);
  assert.match(html, /nameKind:'delegate',fileSubject:dl\?dl\.name:''/);
  assert.match(html, /waSnapSet\('liContent',\{kind:'statement',title:'سجل العميل'/);
  assert.match(html, /waSnapSet\('acctSummary',\{kind:'report',title:'الخزينة والمخزون',/);
  // expenses: the chosen item names the file
  assert.match(html, /fileSubject:_expItemName/);
});

test('lists/financier/settlements: print and save share one body builder', () => {
  for (const [printFn, saveFn, builder] of [
    ['printClients', 'saveListClientsPdf', 'clientsListHtml'],
    ['printProducts', 'saveListProductsPdf', 'productsListHtml'],
    ['printDelegates', 'saveListDelegatesPdf', 'delegatesListHtml'],
    ['printFinStatement', 'saveFinStatementPdf', 'finStatementHtml'],
    ['printClientSettlements', 'saveSettlementsPdf', 'clientSettlementsHtml'],
  ]) {
    assert.ok(html.includes(`function ${builder}(`) || html.includes(`async function ${builder}(`), builder);
    const pSeg = seg(`function ${printFn}(`.replace('function printProducts', 'async function printProducts')
      .replace('function printDelegates', 'async function printDelegates')
      .replace('function printClientSettlements', 'async function printClientSettlements'),
      `function ${builder}(`.replace('function productsListHtml', 'async function productsListHtml')
      .replace('function delegatesListHtml', 'async function delegatesListHtml')
      .replace('function clientSettlementsHtml', 'async function clientSettlementsHtml'));
    assert.ok(pSeg.includes(builder + '('), printFn + ' uses ' + builder);
    assert.ok(pSeg.includes(saveFn), saveFn + ' beside ' + printFn);
    assert.ok(pSeg.includes('savePdfSnapshot('), saveFn + ' saves a snapshot');
    assert.ok(pSeg.includes('bodyHtml:'), saveFn + ' bodyHtml');
  }
  // financier save keeps the owner-password gate, same as its print
  const finSeg = seg('function printFinStatement(finId){', 'function finStatementHtml(finId){');
  assert.equal((finSeg.match(/if\(!pwGuard\(\)\) return;/g) || []).length, 2);
  assert.match(finSeg, /fileSubject:built\.fin\.name/);
  // clients list names the filtered delegate; products the chosen type
  assert.match(html, /fileDelegateId:acctId\(\(document\.getElementById\('clFilterDl'\)/);
  assert.match(html, /title:'قائمة الأصناف',fileSubject:ft/);
  // PDF builder accepts a data-built body (detached), same blocks path
  assert.match(html, /if\(snap\.bodyHtml\)\{/);
  assert.match(html, /waPdfBlocksFromDom\(_pdfSrcEl\)/);
});

test('save flow: guard, ready filename, native dialog, cancel, sha', async () => {
  const guardSeg = seg('const _REPORT_SPECS={', 'function _wrapReportGens(){');
  const snapSeg = seg('const _waSnap={};', 'function waLedgerLines(');
  const saveSeg = seg('let _savePdfBusy=false;', 'function waOpenConfirm(snap,outId){');
  const toasts = [], calls = [];
  let invokeResult = { path: 'D:\\Reports\\x.pdf', sha256: 'a'.repeat(64) };
  const els = { rClOut: { innerHTML: '<div>تقرير</div>', value: '' },
                rClFrom: { value: '' }, rClTo: { value: '' }, rClDl: { value: '7' } };
  const F = new Function('document', 'showToast', 'invoke', 'waPdfMake', '_waBusy', 'DATA_VER', 'C', 'acctSameId',
    core + guardSeg + snapSeg + saveSeg +
    ';return {saveReportPdf,_stampReport,waSnapSet,_waSnap};')(
    { getElementById: id => els[id] || { innerHTML: '', value: '' } },
    m => toasts.push(m),
    async (cmd, args) => { calls.push([cmd, args]); return invokeResult; },
    async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    false, 5,
    { delegates: [{ id: 7, name: 'محمد' }] },
    (a, b) => String(a) === String(b));
  // not displayed yet: refused before any dialog
  await F.saveReportPdf('rClOut');
  assert.equal(calls.length, 0);
  assert.ok(toasts.at(-1).includes('قبل الحفظ'), toasts.at(-1));
  // displayed + snapshot: dialog preset with تقرير العملاء_محمد.pdf
  F.waSnapSet('rClOut', { kind: 'report', title: 'تقرير العملاء', fileDelegateId: 7, lines: [] });
  F._stampReport('rClOut');
  await F.saveReportPdf('rClOut');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'save_file_dialog_base64');
  assert.equal(calls[0][1].filename, 'تقرير العملاء_محمد.pdf');
  assert.ok(calls[0][1].contentBase64.length > 0);
  assert.ok(toasts.at(-1).includes('✅ حُفظ تقرير العملاء_محمد.pdf'), toasts.at(-1));
  // filter changed after display: refused, no stale file
  els.rClDl.value = '8';
  await F.saveReportPdf('rClOut');
  assert.equal(calls.length, 1);
  assert.ok(toasts.at(-1).includes('الفلاتر اتغيّرت'), toasts.at(-1));
  els.rClDl.value = '7';
  // cancel is a choice, not an error
  invokeResult = null;
  await F.saveReportPdf('rClOut');
  assert.ok(toasts.at(-1).includes('تم إلغاء الحفظ'), toasts.at(-1));
  // missing sha is never claimed as saved
  invokeResult = { path: 'D:\\x.pdf' };
  await F.saveReportPdf('rClOut');
  assert.ok(toasts.at(-1).includes('لم ترجع بصمة تحقق'), toasts.at(-1));
});

test('Rust save dialog presets the ready filename (choose location)', () => {
  const rust = read('src-tauri/src/main.rs');
  const i = rust.indexOf('fn save_file_dialog_base64');
  assert.ok(i >= 0);
  const body = rust.slice(i, i + 700);
  assert.match(body, /rfd::FileDialog::new\(\)\s*\n\s*\.set_file_name\(&filename\)/);
  assert.match(body, /\.save_file\(\)/);
});
