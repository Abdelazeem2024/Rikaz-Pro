// cases-docs.mjs — items about files that are not the page: the README a support conversation reads.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const APP_FOR_DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function docCases() {
  return [
    {
      id: 'T179', group: 'T',
      title: 'R-087: the README tells the truth about the password and the database, says the backup carries no password, and lists what the program needs to run on Windows',
      run: async ctx => {
        const p = process.env.RUST_README || path.join(ctx.appDir || APP_FOR_DOCS, 'README.md');
        const readme = fs.readFileSync(p, 'utf8').replace(/\r\n/g,'\n');
        ctx.check('the README no longer says the password is stored as it is',
          !/محفوظة كما هي/.test(readme), JSON.stringify({ found: (readme.match(/.{0,40}محفوظة كما هي.{0,40}/) || [])[0] || null }));
        ctx.check('it says the password is hashed with a salt',
          /PBKDF2/.test(readme) && /مُهشَّرة|هاش|بملح/.test(readme), 'PBKDF2 + salt');
        ctx.check('it still says the database is not encrypted, because that is true and it matters',
          /غير مشفّرة/.test(readme), 'unencrypted stated');
        // wording moved with the encrypted-export exception: the ORDINARY backup carries
        // no password/hash/signing key; only the encrypted full export does
        ctx.check('it says the ordinary backup carries no password',
          /لا تحمل كلمة السر/.test(readme) && /ولا هاشات كلمات السر/.test(readme) && /التصدير المشفّر الكامل/.test(readme), 'ordinary backup carries no password');
        ctx.check('it lists the run requirements: WebView2, a Windows version, and working offline after install',
          /WebView2/.test(readme) && /Windows 10|Windows 11/.test(readme) && /تعمل دون إنترنت|بدون إنترنت|بدون أي اتصال/.test(readme), 'requirements section');
        return { path: p, bytes: readme.length };
      },
    },
    {
      id: 'T180', group: 'T',
      title: 'R-022 (reviewer, 16 Dec): an adjustment with no before/after pair exports an empty cell, never the literal word undefined',
      run: async ctx => {
        await ctx.app.run(`
          await idbPut('clients',{ id:9946, name:'عميل تسوية بلا زوج R-022', phone:'', address:'', delegateId:null, route:'', notes:'', settlementMonths:[], createdAt:1 });
          // a record written before the pair existed: no balanceBefore, no balanceAfter
          await idbPut('adjustments',{ id:'adj-nopair', num:99461, clientId:9946, delegateId:null, date:'2026-12-08', amount:75, kind:'deduct', reason:'خصم قديم', createdAt:2 });
          C.clients=await idbAll('clients');
          return { ok:true };
        `);
        ctx.be.dialog = { mode: 'accept', dir: ctx.be.dialogDir };
        await ctx.app.run(`await exportCSV('adjustments'); return null;`);
        const dir = ctx.be.dialogDir;
        const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.startsWith('rikaz_adjustments_') && f.endsWith('.csv'))
          .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t) : [];
        const text = files.length ? fs.readFileSync(path.join(dir, files[0].f), 'utf8').replace(/\r\n/g,'\n') : '';
        const line = text.split('\r\n').find(l => l.includes('خصم قديم')) || '';
        ctx.check('the adjustment exported', line !== '', JSON.stringify({ files: files.map(x => x.f), head: text.slice(0, 120) }));
        ctx.check('and no cell says "undefined"', !/undefined/.test(text), JSON.stringify({ line }));
        return { line, bytes: text.length };
      },
    },
  ];
}
