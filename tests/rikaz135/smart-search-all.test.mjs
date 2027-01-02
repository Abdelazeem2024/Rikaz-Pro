// Rikaz 1.3.5 note 53 — owner 2026-12-25: smart search in EVERY
// non-dropdown input field, verified field by field. Native datalist
// matching is literal, so free-value fields use the Arabic-normalized
// suggestion list; entity fields use ssRender/ssExactUnique; list filters
// use arNameMatch. Numbers/dates/passwords/checkbox/file/dropdown excluded.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');

test('smart suggestion matching is Arabic-normalized, not literal', () => {
  const grab = (re) => html.match(re)[0];
  const src = grab(/function arNormName\(v\)\{[\s\S]*?\n\}/)
    + grab(/function arNameMatch\(name,query\)\{[\s\S]*?\n\}/)
    + grab(/function arNameRank\(name,query\)\{[\s\S]*?\n\}/)
    + grab(/function ssRankSort\(list,query,nameFn\)\{[\s\S]*?\n\}/);
  const f = new Function(src + ';return {arNameMatch,ssRankSort};')();
  assert.equal(f.arNameMatch('أحمد سمير', 'احمد'), true);   // hamza
  assert.equal(f.arNameMatch('مدرسة النور', 'مدرسه'), true); // ة/ه
  assert.equal(f.arNameMatch('على حسن', 'علي'), true);       // ى/ي
  assert.equal(f.arNameMatch('خط ٥', 'خط 5'), true);         // Arabic digits
  assert.equal(f.arNameMatch('أحمد', 'محمود'), false);
  const ranked = f.ssRankSort(['محمد علي الكبير', 'علي محمد', 'محمد'], 'محمد', v => v);
  assert.equal(ranked[0], 'محمد');
});

test('every free-value/repeatable field is wired to smart suggestions', () => {
  const m = html.match(/const SS_SUGGEST_FIELDS=\{([\s\S]*?)\};/);
  assert.ok(m, 'SS_SUGGEST_FIELDS present');
  const fields = [...m[1].matchAll(/(\w+):'(\w+)'/g)].map(x => x[1]);
  for (const id of ['clName','clRoute','clPhone','clAddr','prName','prUnit','dlName','dlPhone',
    'supName','supPhone','finName','finCode','finPhone','finAddress','finDuration',
    'expNewItem','remText','setCompany','loginUser','setUser'])
    assert.ok(fields.includes(id), id + ' wired');
  // dynamic expense-note rows attach on focus
  assert.match(html, /classList\.contains\('exp-note'\)\) ssAttachSuggest\(el,'expNotes'\)/);
  // native literal datalist matching is switched off when smart list attaches
  assert.match(html, /if\(input\.getAttribute\('list'\)\) input\.removeAttribute\('list'\)/);
  // attached on page navigation (go -> ssFillSuggest -> ssAttachAllSuggest)
  assert.match(html, /function ssFillSuggest\(\)\{\s*\n\s*try\{ ssAttachAllSuggest\(\); \}/);
});

test('no unclassified text input: entity, filter, suggest, or free-by-nature', () => {
  const entity = new Set(['invClSearch','retClSearch','stmClSearch','adjClSearch','blClSearch','liClSearch','rSplitClSearch','custProdSearch','profClSearch','profCostSearch']);
  const filter = new Set(['globalSearch','invSearch','retSearch','clSearch','prSearch','finSearch','profCostListSearch']);
  const suggest = new Set([...html.match(/const SS_SUGGEST_FIELDS=\{([\s\S]*?)\};/)[1].matchAll(/(\w+):'/g)].map(x => x[1]));
  // free writing / unique values: reasons, notes, manual refs, doc numbers,
  // assistant questions, single-value settings — no list to search in
  const free = new Set(['invNum','retNum','invRefNum','retManualRef','adjManualRef','retReason',
    'adjReason','blReason','finTxNotes','finTxReason','finSettleNotes','custNote','clNotes',
    'prNotes','oiNote','asstInput','asstQuickInput','setAddress','setPhone','setInvPrefix',
    'prFooter','abDir','adjCurrentBal','adjAfterBal','pwRecCode','pwRecShowCode','routeNameInput']); // Band E recovery code fields: unique secret values, no list
  const unclassified = [];
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    const type = (tag.match(/type\s*=\s*["']?([\w-]+)/i) || [])[1];
    if (type && !['text','search','tel'].includes(type.toLowerCase())) continue;
    const id = (tag.match(/id\s*=\s*["']([^"']+)["']/) || [])[1];
    if (!id || id.includes('${')) continue; // dynamic templates: ir-pname/rr-pname entity, exp-note suggest, lic fields
    if (!entity.has(id) && !filter.has(id) && !suggest.has(id) && !free.has(id)) unclassified.push(id);
  }
  assert.deepEqual(unclassified, []);
});
