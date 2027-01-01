import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { resolveChrome, resolvePdftotext } from '../../chrome-bin.mjs';
import { normalizeSubprocessText } from '../../subprocess-lines.mjs';

// Use the exact print iframe produced by the app. The base only resolves its bundled fonts.
// 1.3.12: headless Chrome print-to-pdf is the one external process in the mutation
// sweep, and a single transient failure (slow runner, profile lock, 20s timeout)
// turned a whole shard red with ERROR/control=ERROR even though the case itself
// was green in the cases job. Retry with a fresh profile per attempt and a
// longer timeout; a real print defect still fails every attempt and is reported.
export function readPrinted(ctx, name, html) {
  if (!/class="pcontent[ "]/.test(html)) throw Error('No application print document: ' + name);
  const input = path.join(ctx.dir, name+'.html'), pdf = path.join(ctx.dir, name+'.pdf');
  const base = pathToFileURL(ctx.appDir + path.sep).href;
  fs.writeFileSync(input, html.replace('<head>', '<head><base href="'+base+'">'));
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      fs.rmSync(pdf, { force: true });
      execFileSync(resolveChrome(), [
        '--headless=new', '--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-pdf-header-footer',
        '--user-data-dir='+path.join(ctx.dir,'chrome-'+attempt), '--print-to-pdf='+pdf, pathToFileURL(input).href,
      ], {timeout:60000, stdio:'pipe'});
      if (fs.existsSync(pdf) && fs.statSync(pdf).size > 0) { lastErr = null; break; }
      lastErr = Error('Chrome produced no PDF: ' + name);
    } catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;
  const out = normalizeSubprocessText(execFileSync(resolvePdftotext(), ['-layout', pdf, '-'], {encoding:'utf8', timeout:15000}));
  if(!out.trim()) throw Error('Empty text from printed PDF: '+name);
  const text = out.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
  const coords=normalizeSubprocessText(execFileSync(resolvePdftotext(),['-bbox-layout',pdf,'-'],{encoding:'utf8',timeout:15000}));
  return {text,coords};
}

export const yearFirst = /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g;
export const dayFirst = /(?<![\d-])\d{2}-\d{2}-\d{4}(?![\d-])/; // adjacent year-first dates (2026-10-012026-12-31) must not match as 10-01-2026
export function printedPeriod(printed, from, to) {
  // On RTL sheets the start date sits to the right of the end date. Read PDF word coordinates
  // instead of assuming Poppler will return adjacent RTL runs in source order.
  const words=[...printed.coords.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>([^<]*)<\/word>/g)]
    .map(w=>({x:Number(w[1]),y:Number(w[2]),text:w[3].replace(/[^\d-]/g,'')}));
  return words.some(a=>a.text===from && words.some(b=>b.text===to &&
    Math.abs(a.y-b.y)<2 && a.x>b.x));
}
