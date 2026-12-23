// By-eye ledger: for a list of cases, print each assertion as it is written in the source, with its file and
// line, so the keeper can audit a row without opening the whole tree. Run:
//   node by-eye-ledger.mjs T164 T165 ... > ../../RIKAZ-1.1.76-by-eye-ledger.md
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(path.join(HERE, 'lib')).filter(f => /^cases.*\.mjs$/.test(f));
const want = process.argv.slice(2);
const out = [];

for (const f of files) {
  const lines = fs.readFileSync(path.join(HERE, 'lib', f), 'utf8').replace(/\r\n/g,'\n').split('\n');
  lines.forEach((l, i) => {
    const m = l.match(/^\s+id: '([A-Z0-9]+)', group:/);
    if (!m || (want.length && !want.includes(m[1]))) return;
    // the case body runs until the next `id: '...', group:` or the end of the file
    let j = i + 1;
    while (j < lines.length && !/^\s+id: '[A-Z0-9]+', group:/.test(lines[j])) j++;
    const body = lines.slice(i, j);
    const title = (body.find(x => /^\s+title:/.test(x)) || '').trim();
    const checks = [];
    body.forEach((b, k) => {
      if (/ctx\.check\(/.test(b)) {
        // take the check call and up to two following lines
        checks.push({ line: i + k + 1, text: body.slice(k, k + 3).join('\n').trim() });
      }
    });
    out.push({ id: m[1], file: f, line: i + 1, title, checks });
  });
}

for (const c of out) {
  console.log(`\n## ${c.id} — ${c.title.replace(/^title:\s*/, '').replace(/,$/, '')}`);
  console.log(`\nSource: \`tests/import-regression/lib/${c.file}\` line ${c.line}. ${c.checks.length} assertions, each quoted as written:\n`);
  c.checks.forEach((k, n) => {
    console.log(`**${n + 1}.** line ${k.line}\n\n\`\`\`js\n${k.text}\n\`\`\`\n`);
  });
}
console.error(`${out.length} cases, ${out.reduce((n, c) => n + c.checks.length, 0)} assertions`);
