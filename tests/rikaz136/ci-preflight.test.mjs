// Rikaz 1.3.6 — CI failures of 1.3.5 must fail locally in seconds, named:
// Rust unwrap_err on a struct without Debug, workflow env keys that collide
// case-insensitively, version drift between page/installer/crates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

test('every Serialize result struct in main.rs derives Debug (unwrap_err compiles)', () => {
  const rs = read('src-tauri/src/main.rs');
  const bad = [];
  for (const m of rs.matchAll(/#\[derive\(([^)]*)\)\]\s*(?:pub\s+)?struct\s+(\w+)/g)) {
    if (/Serialize/.test(m[1]) && !/\bDebug\b/.test(m[1])) bad.push(m[2]);
  }
  assert.deepEqual(bad, [], 'Serialize structs missing Debug: ' + bad.join(', '));
});

test('workflow env keys never collide case-insensitively', () => {
  for (const rel of ['.github/workflows/tests.yml']) {
    const y = read(rel);
    const envBlocks = y.match(/^(\s*)env:\n((?:\1[ ]{2,}.*\n?)+)/gm) || [];
    for (const block of envBlocks) {
      const keys = [...block.matchAll(/^\s+([A-Za-z_][A-Za-z0-9_]*):/gm)].map(m => m[1].toLowerCase());
      assert.equal(new Set(keys).size, keys.length, rel + ' duplicate env key in: ' + block.slice(0, 120));
    }
  }
});

test('version is one number everywhere', () => {
  const v = (read('index.html').match(/const APP_VERSION = '([0-9.]+)';/) || [])[1];
  assert.ok(v, 'APP_VERSION present');
  assert.equal(JSON.parse(read('package.json')).version, v);
  assert.equal(JSON.parse(read('package-lock.json')).version, v);
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, v);
  assert.match(read('src-tauri/Cargo.toml'), new RegExp('^version = "' + v.replace(/\./g, '\\.') + '"$', 'm'));
  assert.match(read('ARCHIVE-IDENTITY.txt'), new RegExp('^version: ' + v.replace(/\./g, '\\.') + '$', 'm'));
});

test('root dotfiles exist in repo (.gitignore/.gitattributes, web-upload drop guard); unit gate imports nothing gitignored', () => {
  // 1.3.6 CI: Linux npm gate 516/517 — .gitignore/.gitattributes never
  // reached the repo (GitHub web upload drops root dotfiles from a ZIP),
  // and assistant-engine.test.mjs died with a bare ENOENT. Name it here.
  for (const rel of ['.gitignore', '.gitattributes'])
    assert.ok(fs.existsSync(path.join(ROOT, rel)),
      rel + ' missing from repo — create it by path on GitHub (Add file > Create new file), web ZIP upload drops root dotfiles');
  const gi = read('.gitignore');
  for (const line of ['node_modules/', 'dist/', 'src-tauri/target/', 'src-tauri/binaries/', '*.pem'])
    assert.ok(gi.split('\n').includes(line), '.gitignore must ignore ' + line);
  assert.ok(read('.gitattributes').includes('* text=auto eol=lf'),
    '.gitattributes must pin LF (CRLF broke integrity hashes before)');

  // CI run #228 (commit 3f7c37f): rikaz201/202/203 guards imported JSDOM
  // from tests/import-regression/node_modules/... — the unit gate runs
  // `npm test` BEFORE `npm ci` there and node_modules/ is gitignored, so a
  // clean tree died ERR_MODULE_NOT_FOUND while the local tree masked it.
  // Root-class guard: every import specifier in the unit-gate surface
  // (tests/**/*.mjs except import-regression/, which has its own
  // package.json and is npm-ci'd before the cases lane) must be a node:
  // builtin, a bare builtin, or a relative path that never enters
  // node_modules/. Anything else cannot resolve in a clean CI tree.
  const builtins = new Set(builtinModules.flatMap(m => [m, m.replace(/^node:/, '')]));
  const SPEC = String.raw`([\w@][\w@./:-]*|\.{1,2}\/[\w@./:-]+)`;
  const specifiers = src => [
    ...src.matchAll(new RegExp(String.raw`^\s*import\b[^;]*?\bfrom\s*['"]${SPEC}['"]`, 'gm')),
    ...src.matchAll(new RegExp(String.raw`^\s*import\s*['"]${SPEC}['"]`, 'gm')),
    ...src.matchAll(new RegExp(String.raw`\b(?:import|require)\s*\(\s*['"]${SPEC}['"]\s*\)`, 'g')),
  ].map(m => m[1]);
  const importProblems = (rel, src) => specifiers(src).flatMap(spec =>
    spec.split('/').includes('node_modules') ? [rel + ': gitignored ' + spec]
    : spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../') || builtins.has(spec) ? []
    : [rel + ': bare ' + spec]);
  // negative controls: the run-#228 shapes must be flagged, clean shapes not
  assert.equal(importProblems('x.test.mjs',
    "import { JSDOM } from '../import-regression/node_modules/jsdom/lib/api.js';").length, 1);
  assert.equal(importProblems('x.test.mjs', "import { JSDOM } from 'jsdom';").length, 1);
  // (concatenated: this file is itself scanned, a literal would self-flag)
  assert.equal(importProblems('x.test.mjs', "const m = await imp" + "ort('left-pad');").length, 1);
  assert.deepEqual(importProblems('x.test.mjs',
    "import fs from 'node:fs';\nimport { MiniDOM } from '../mini-dom.mjs';\nimport path from 'path';"), []);
  const bad = [];
  let scanned = 0;
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!['node_modules', 'results', 'import-regression'].includes(e.name)) walk(p);
      } else if (e.name.endsWith('.mjs')) {
        scanned++;
        bad.push(...importProblems(path.relative(ROOT, p), fs.readFileSync(p, 'utf8')));
      }
    }
  };
  walk(path.join(ROOT, 'tests'));
  assert.ok(scanned >= 100, 'class scan actually covered the test tree: ' + scanned);
  assert.deepEqual(bad, [],
    'unit gate must resolve in a clean tree (no node_modules, no bare packages):\n' + bad.join('\n'));
});

test('Rust string continuations never fuse tokens (NULLOR guard)', () => {
  // 1.3.7 CI cargo: kv_balance_totals SQL died near "json_type" — a Rust
  // line-continuation "\" strips the newline AND the next line's leading
  // whitespace, so "...IS NOT NULL\" + "OR ..." became NULLOR. Every
  // continuation line in main.rs must end with " \" (space before the
  // backslash) so a join always keeps a separating space.
  const rs = read('src-tauri/src/main.rs');
  const bad = [];
  rs.split('\n').forEach((line, i) => {
    if (line.endsWith('\\') && !line.endsWith('\\\\') && !line.endsWith(' \\'))
      bad.push('main.rs:' + (i + 1) + ' ' + line.trim().slice(-40));
  });
  assert.deepEqual(bad, [],
    'continuation joins that can fuse tokens (add a space before the trailing \\):\n' + bad.join('\n'));
});

test('doc-page numeric fields CAST AS REAL in Rust and its JS mirror', () => {
  // 1.3.7 CI cargo: doc_page num came back Number(1050), not 1050.0 — a
  // whole value in a REAL generated column can return from its index with
  // INTEGER storage class. The SELECT list casts every numeric field.
  const rs = read('src-tauri/src/main.rs');
  const be = read('tests/import-regression/lib/backend.mjs');
  for (const col of ['doc_num', 'doc_net', 'doc_paid', 'doc_remain', 'doc_total', 'doc_cash']) {
    assert.ok(rs.includes('CAST(' + col + ' AS REAL)'), 'main.rs casts ' + col);
    assert.ok(be.includes('CAST(' + col + ' AS REAL)'), 'backend.mjs mirror casts ' + col);
  }
});

test('download-cap probe seeds a program password before updateAgree', () => {
  // 1.3.8 CI: fresh profile has no program password, pre-update encrypted
  // backup rightly refused, agree='backup-failed', served 0, cap unmeasured.
  const cap = read('tests/real-bytes/download-cap.mjs');
  const seed = cap.indexOf("settingsPatch({ adminPassHash: pwHash('1234')");
  const agree = cap.indexOf('await updateAgree()');
  assert.ok(seed > -1 && agree > seed, 'probe must seed adminPassHash before updateAgree');
});

test('dependabot patch-only; rusqlite column_names iterator-compatible', () => {
  // PR #125: grouped cargo bump rusqlite 0.31->0.44 broke column_names().iter().
  const dep = read('.github/dependabot.yml');
  assert.equal((dep.match(/update-types: \["patch"\]/g) || []).length, 4, 'every ecosystem patch-only');
  assert.ok(dep.includes('dependency-name: "rusqlite"'), 'rusqlite minor/major ignored by name');
  const rs = read('src-tauri/src/main.rs');
  assert.ok(rs.includes('column_names().into_iter()'), 'into_iter works on Vec (0.31) and Iterator (0.44)');
  assert.ok(!rs.includes('LIC_PRODUCT_ID') && !rs.includes('fn jx('), 'dead-code warnings removed at source');
});

test('open SQLite DB is closed before its directory is deleted (Windows gate)', () => {
  // 1.3.9 Build (windows-2025) npm 521/522 while Tests (ubuntu) was green:
  // final-review57 deleted its tmp dir in finally with the KvBackend still
  // open. SQLite on Windows holds rosetta.db/-wal/-shm without
  // FILE_SHARE_DELETE, so rmSync throws EPERM; Linux unlinks open files.
  // The full npm gate only ran on Windows inside Build, so it surfaced
  // there. Guard both halves: close-before-delete in every KvBackend test
  // file, and the full gate inside the Tests Windows job itself.
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const bad = [];
  for (const f of walk(path.join(ROOT, 'tests')).filter(f => f.endsWith('.test.mjs'))) {
    if (f.includes('import-regression') || f.endsWith('ci-preflight.test.mjs')) continue;
    const src = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    if (!src.includes('new KvBackend')) continue;
    // A close() must exist and precede the last directory deletion (earlier
    // rmSync calls may clean plain spawn output, which is Windows-safe).
    const close = src.indexOf('.close()');
    const rm = src.lastIndexOf('rmSync');
    if (close < 0 || (rm >= 0 && close > rm))
      bad.push(path.relative(ROOT, f) + ': KvBackend without close() before rmSync');
  }
  assert.deepEqual(bad, [], bad.join('\n'));
  const yml = read('.github/workflows/tests.yml');
  const win = yml.slice(yml.indexOf('money-tree-windows:'));
  assert.match(win, /run: npm test/,
    'Tests Windows job must run the full npm gate, not only in Build');
});

test('merged workflow: installer only after all test jobs green, manual only, no duplicated gate', () => {
  const y = read('.github/workflows/tests.yml');
  const job = y.slice(y.indexOf('  build-installer:'));
  assert.ok(job.length > 100, 'build-installer job exists in tests.yml');
  assert.match(job, /needs: \[money-tree-linux, money-tree-windows, mutations-merge\]/,
    'installer waits for every test job');
  assert.match(job, /if: github\.event_name == 'workflow_dispatch'/,
    'installer builds on manual dispatch only, as build.yml did');
  assert.ok(!/run: npm test/.test(job),
    'installer job must not repeat the npm gate already run in parallel');
  assert.ok(!/run: cargo check/.test(job),
    'installer job must not repeat cargo check already run in parallel');
  assert.match(y, /require_release:/, 'strict-release input preserved on dispatch');
  // Muse30: build.yml deleted from the held tree (merged into tests.yml);
  // on GitHub it must be deleted too at upload — a ZIP cannot delete it.
  assert.ok(!fs.existsSync(path.join(ROOT, '.github/workflows/build.yml')),
    'old build.yml gone, tests.yml is the one Tests+Build run');
});

test('print-to-pdf retries with a fresh profile (one Chrome flake must not red a shard)', () => {
  const pp = read('tests/import-regression/lib/print-pdf.mjs');
  assert.match(pp, /attempt <= 3/, 'print helper retries up to 3 attempts');
  assert.match(pp, /'chrome-'\+attempt/, 'each attempt uses a fresh Chrome profile');
  assert.match(pp, /timeout:60000/, 'print timeout is 60s, not the old 20s');
});

test('dynamic entity rows: EL sentinel escaped in template, dispatcher tolerates literal', () => {
  // 1.3.12 device defect: typing «كال» in invoice item showed no dropdown.
  // addRow/addRetRow build data-args in a template literal, where a single
  // backslash-u0001 becomes a literal control char in the attribute;
  // JSON.parse then throws, args=[], and filterInvProd(undefined) dies.
  // Static HTML fields (custody) were fine because the attribute text
  // itself carries the escape. Guard both layers.
  const html = read('index.html');
  for (const fn of ['filterInvProd', 'openInvProdDrop', 'filterRetProd', 'openRetProdDrop']) {
    const line = html.split('\n').find(l => l.includes('"' + fn + '"') && l.includes('data-args'));
    assert.ok(line, fn + ' row template present');
    assert.ok(line.includes('\\\\u0001EL'),
      fn + ' template must escape the sentinel (double backslash) or typing shows no dropdown: ' + line.trim());
  }
  assert.match(html, /replace\(\/\\u0001EL\/g,'\\\\u0001EL'\)/,
    'dispatcher must sanitize a literal sentinel before JSON.parse');
  // the generated attribute parses and yields the sentinel the dispatcher maps
  assert.deepEqual(JSON.parse('["\\u0001EL",0]'), ['\u0001EL', 0]);
});

test('M78 mutation guards a customer with balance but no invoice', () => {
  // CI shard 3/8 on 1.3.13: MISS M78 ERROR reading 'num'. Rows include
  // closing-balance customers with inv undefined; the mutated cell must
  // show the auto number where an invoice exists and '—' otherwise, so
  // the case fails on the number (KILL) instead of crashing (ERROR).
  const m = read('tests/import-regression/mutate.mjs');
  assert.ok(!m.includes('"esc(inv.num)"'), 'unguarded inv.num mutation crashes the case');
  assert.equal((m.match(/inv\?esc\(inv\.num\):'—'/g) || []).length, 3,
    'all three M78 definitions guard inv');
});

test('every Rust include_str!/include_bytes! path exists relative to its file', () => {
  // CI 1.3.15: include_str!("voice_bridge.py") in src/main.rs looked in
  // src-tauri/src/, but the file ships at src-tauri/voice_bridge.py, so
  // cargo died on Linux and Windows while npm stayed green. Resolve every
  // include literal the way rustc does (relative to the .rs file) and
  // require the target to exist, named, before any build.
  const rsFiles = [];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) rsFiles.push(p);
    }
  };
  walk(path.join(ROOT, 'src-tauri', 'src'));
  rsFiles.push(path.join(ROOT, 'src-tauri', 'build.rs'));
  const missing = [];
  let found = 0;
  for (const file of rsFiles) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/include_(?:str|bytes)!\s*\(\s*"([^"]+)"/g)) {
      found++;
      const target = path.resolve(path.dirname(file), m[1]);
      if (!fs.existsSync(target)) {
        missing.push(path.relative(ROOT, file) + ' -> "' + m[1] + '" (resolved: ' + path.relative(ROOT, target) + ')');
      }
    }
  }
  assert.ok(found >= 1, 'expected at least the deploy-target include, found ' + found);
  assert.deepEqual(missing, [], 'include paths that do not exist:\n' + missing.join('\n'));
});

test('voice engine gone: no espeak fetch, build, or bundle (owner 1.3.30)', () => {
  assert.ok(!read('.github/workflows/tests.yml').includes('fetch-espeak-engine'));
  assert.ok(!read('src-tauri/tauri.light.conf.json').includes('espeak'));
  assert.ok(!read('src-tauri/src/main.rs').includes('espeak_engine_path')); // exact-name cleanup of old exe stays
});

test('VC++ CRT DLLs bundled beside llama engine', () => {
  // Device 1.3.18: llama-cli.exe popup "VCRUNTIME140.dll was not found" on
  // a customer PC without the VC++ redistributable. The CRT DLLs must ship
  // beside the engines (app-local), staged by the fetch script from the
  // runner VS redist, packed as flat resources, gated in the installer.
  const ps = read('tools/fetch-llama-engine.ps1');
  for (const dll of ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll']) {
    assert.ok(ps.includes("'" + dll + "'"), 'fetch stages ' + dll);
    assert.ok(read('src-tauri/tauri.light.conf.json').includes('"binaries/llama/' + dll + '": "' + dll + '"'),
      'light config packs ' + dll + ' beside the exe');
    assert.ok(read('.github/workflows/tests.yml').includes("'" + dll + "'"),
      'installer gate checks ' + dll);
  }
  assert.match(ps, /VC\\Redist\\MSVC/, 'CRT copied from VS redist folder');
  assert.match(ps, /cannot bundle VCRUNTIME140\.dll/, 'fetch fails by name if redist missing');
  // CI 1.3.19: the search hard-coded the VS2022 folder and the runner
  // image no longer has it. Never one guessed path again: vswhere, VS env
  // vars, every VS version/edition under both Program Files roots,
  // System32, then a pinned SHA-256-verified VC redist download; every
  // candidate must be a real x64 PE.
  assert.ok(!ps.includes('Microsoft Visual Studio\\2022'), 'no hard-coded VS2022 path');
  assert.match(ps, /vswhere\.exe/, 'vswhere lookup present');
  assert.match(ps, /VSINSTALLDIR/, 'VS env var lookup present');
  assert.match(ps, /Microsoft Visual Studio\\\*\\\*\\VC\\Redist\\MSVC/, 'any VS version/edition wildcard present');
  assert.match(ps, /ProgramFiles\(x86\)/, 'Program Files (x86) root searched');
  assert.match(ps, /System32/, 'System32 fallback present');
  assert.match(ps, /download\.visualstudio\.microsoft\.com/, 'pinned VC redist download present');
  assert.match(ps, /VcRedistSha256 = '[0-9a-f]{64}'/, 'pinned VC redist SHA-256 present');
  assert.match(ps, /0x8664/, 'x64 PE machine check present');
});

test('no block expression as a serde_json::json! value (macro parses it as an object)', () => {
  // CI 1.3.26: "extra30Until": { let u = ...; if u > 0 {...} else {0} }
  // inside json!({..}) failed cargo check on every job ("unexpected end of
  // macro invocation", lines 1171/2183) while the npm gate stayed green —
  // nothing local compiled Rust. Precompute into a variable before json!.
  const rs = read('src-tauri/src/main.rs');
  // any "key": { whose brace does not open a JSON object (next token is
  // not a quoted key or }) is a Rust block value — comments included.
  const bad = [...rs.matchAll(/(?:(?<!\\)"[^"]+"\s*:\s*(?:\[\s*(?:[^\[\]{}]*,\s*)?)*|json!\s*\(\s*(?:\[\s*(?:[^\[\]{}]*,\s*)?)*)\{(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*(?![\s}"])/g)];
  assert.equal(bad.length, 0,
    'json! block-expression values must be precomputed: ' + bad.map(m => m[0]).join(' | '));
  // the guard itself must catch array-element blocks too (same macro
  // failure), and must not flag plain Rust blocks outside json!
  const re = /(?:(?<!\\)"[^"]+"\s*:\s*(?:\[\s*(?:[^\[\]{}]*,\s*)?)*|json!\s*\(\s*(?:\[\s*(?:[^\[\]{}]*,\s*)?)*)\{(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*(?![\s}"])/g;
  for (const syn of ['"a": { let x=1; x }', '"a": [1, { let x=1; x }]', '"a": [[{ let x=1; x }]]', 'json!([{ let x=1; x }])'])
    assert.equal([...syn.matchAll(re)].length, 1, 'guard catches: ' + syn);
  for (const syn of ['"a": {"b": 1}', '"a": [1, {"b":2}]', 'let v = vec![1, { let x=1; x }];'])
    assert.equal([...syn.matchAll(re)].length, 0, 'guard spares: ' + syn);
});

test('every file version.mjs --check reads is copied by T17 and appVariant', () => {
  // CI 1.3.26 M86/M315 MISS: --check gained the legacy fragment Maximum
  // in 1.3.26, but T17's temp copy and mutate.mjs appVariant never copied
  // legacy-upgrade.wxs, so the clean gate failed 'unreadable' and both
  // mutations MISSed on a failing control. Any future --check file must
  // be added to both copy lists or this fails locally, named.
  const vm = read('version.mjs');
  const rels = [...new Set(['index.html', 'version.mjs',
    ...[...vm.matchAll(/read\('([^']+)'/g)].map(m => m[1])])];
  assert.ok(rels.length >= 8, 'version gate reads: ' + rels.join(', '));
  const norm = t => t.replace(/path\.join\(([^)]*)\)/g,
    (_, a) => a.split(',').map(x => x.trim().replace(/^'|'$/g, '')).join('/'));
  // scope to the copy-list literal itself: a rel mentioned elsewhere in
  // the file (e.g. T17's wxsPath) must not satisfy the guard
  const lists = [
    ['tests/import-regression/lib/cases-b18.mjs', /for \(const rel of \[([\s\S]*?)\]\) \{/],
    ['tests/import-regression/mutate.mjs', /const files = \[([\s\S]*?)\];/],
  ];
  for (const [f, listRe] of lists) {
    const m = read(f).match(listRe);
    assert.ok(m, f + ' copy list not found');
    const t = norm(m[1]);
    for (const rel of rels)
      assert.ok(t.includes(rel), f + ' copy list missing ' + rel + ' (version.mjs --check reads it)');
  }
});

test('1.3.31: cases lane pinned — live count, workflow steps, deleted voice files absent', async () => {
  // CI 1.3.30: npm gate green while cases red, because they are disjoint
  // suites. Pin the live case count so a case cannot silently park/drop,
  // and pin the workflow steps so the cases lane cannot quietly vanish.
  // NOTE: importing cases.mjs pulls jsdom (harness dep). CI runs the unit
  // gate BEFORE the harness npm ci, so the count pin must not hard-import
  // here — run.mjs itself asserts 425/48/377 on every full cases run.
  try {
    const { CASES } = await import('../import-regression/lib/cases.mjs');
    assert.equal(CASES.length, 425, 'defined cases');
    assert.equal(CASES.filter(c => c.parkedSkip).length, 48, 'parked cases');
    assert.equal(CASES.filter(c => !c.parkedSkip).length, 377, 'live cases');
  } catch (e) {
    assert.match(String(e && e.message || e), /jsdom/,
      'only a missing harness dep may skip the count pin: ' + e);
    assert.match(read('tests/import-regression/run.mjs'),
      /CASES\.length!==425/, 'run.mjs pins the count in the cases lane');
  }
  const wf = read('.github/workflows/tests.yml');
  assert.equal((wf.match(/node --no-warnings run\.mjs/g) || []).length, 2,
    'cases step in both money-tree jobs (Linux + Windows)');
  assert.match(wf, /mutate\.mjs --anchors-only/, 'mutation anchors step');
  assert.match(wf, /npm test/, 'unit gate step');
  // Voice deleted in 1.3.30: orphan files must be gone from the repo, not
  // merely unreferenced (ZIP cannot delete — owner deletes by path).
  for (const rel of ['tools/fetch-espeak-engine.ps1', 'src-tauri/voice_bridge.py'])
    assert.ok(!fs.existsSync(path.join(ROOT, rel)),
      rel + ' still in repo — delete it on GitHub by path');
});

test('1.3.34: case anchors track product wording + range-guard list (CI 1.3.33 lesson)', () => {
  // CI 1.3.33: five cases (T5/T27/ST2/ST6/R6) failed on the untouched tree
  // because product wording/structure moved in 1.3.32/1.3.33 and the cases
  // did not — every mutation guarding them then MISSed on control FAIL.
  // Pin the coupling in the fast gate: a wording change without its case
  // update fails here in seconds, named, before any shard runs.
  const page = read('index.html');
  const ids = [...page.matchAll(/_rangeRefusal\(from,\s*to,\s*'([^']+)'\)/g)].map(m => m[1]);
  const b18 = read('tests/import-regression/lib/cases-b18.mjs');
  const guarded = (b18.match(/const GUARDED = \[([^\]]+)\]/) || [])[1] || '';
  const listed = [...guarded.matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual([...listed].sort(), [...ids].sort(),
    'T27 GUARDED list must equal every _rangeRefusal call site in index.html');
  const r012 = read('tests/import-regression/lib/cases-r012.mjs');
  const cases = read('tests/import-regression/lib/cases.mjs');
  for (const [label, anchor] of [
    ['invoice badge excess wording', 'زيادة عن الفاتورة'],
    ['printed remaining credit label', 'رصيد العميل بعد الفاتورة (دائن له)'],
    ['printed paid label', 'المسدَّد'],
  ]) assert.ok(page.includes(anchor), label + ' missing from index.html: ' + anchor);
  assert.ok(b18.includes('زيادة عن الفاتورة'), 'T5 case must expect the shipped badge wording');
  assert.ok(r012.includes('زيادة عن الفاتورة') && r012.includes('المسدَّد'),
    'ST2/ST6 cases must expect the shipped print wording');
  assert.ok(page.includes("await importText(null, 'استعادة النسخة التلقائية: '+filename, r.data)"),
    'restore path line moved — update R6 case with it');
  assert.ok(cases.includes('importText\\(null,'), 'R6 case must pin the shipped chunked restore line');
});

test('1.3.35: ARCHIVE-IDENTITY hashes are fresh in the npm gate (CI 1.3.34 lesson)', async () => {
  // CI 1.3.34: identity was regenerated, then index.html/tauri.conf.json
  // moved again, and nothing local noticed — check-identity only ran in
  // CI. Run the real gate here so a stale identity fails the fast local
  // gate, named, before any package is cut. Regen is the LAST cut step:
  // node tools/regen-identity.mjs --gate=<g> --cases=<c> --anchors=<a>
  const { execFileSync } = await import('node:child_process');
  let out = '';
  try {
    out = execFileSync(process.execPath, ['tools/check-identity.mjs'],
      { cwd: ROOT, encoding: 'utf8' });
  } catch (e) {
    assert.fail('identity stale — regenerate LAST, after every edit: ' +
      String(e.stderr || e.stdout || e.message));
  }
  assert.match(out, /identity ok: version /, 'check-identity must pass in-tree');
});

test('1.3.35 startup: one quick_check, loading-first window, HW failure cached, counters one read', () => {
  // Owner device: ~40s startup (10s black + 30s splash) vs ~5s very old
  // Rosetta. Root causes pinned so they cannot creep back:
  const rust = read('src-tauri/src/main.rs');
  assert.equal((rust.match(/PRAGMA quick_check/g) || []).length, 1,
    'exactly one quick_check per boot — the duplicate full scan doubled splash time');
  // M45 (shard 3, 1.3.35): the one check must actually be invoked, before
  // init_db writes — existence of the PRAGMA alone let the mutation live.
  assert.match(rust, /fn startup_sequence[\s\S]{0,400}check\(conn\)\?;[\s\S]{0,80}init_db\(conn, db_path\)/,
    'startup_sequence runs check(conn)? before init_db');
  assert.match(rust, /startup_sequence\(&mut conn, &db_path, integrity_check\)/,
    'setup passes the real integrity_check into startup_sequence');
  assert.match(rust, /failures are cached too/, 'HW fingerprint failure must be negative-cached');
  assert.equal((rust.match(/hw_read_blocking\(\)/g) || []).length, 2,
    'one HW prewarm + the command; no second boot read');
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  const wins = conf.app.windows;
  assert.equal(wins.find(w => w.label === 'loading').visible, true, 'tiny loading paints first');
  assert.equal(wins.find(w => w.label === 'main').visible, false, 'main hidden until splash parsed');
  assert.match(rust, /fn frontend_ready\(app: tauri::AppHandle/, 'frontend_ready shows main');
  const page = read('index.html');
  assert.match(page, /rows=await idbAll\('counters'\)/, 'counters load in one read');
  assert.match(page, /_dbReadFailed=true; return; \} \/\/ read failure never seeds/,
    'counter read failure must never seed over real counters');
  assert.match(page, /if\(_dbReadFailed\)\{ err\.textContent='تعذّرت قراءة البيانات/,
    'deferred store read failure blocks login, never empty lists');
});

test('1.3.36: no fixed sleep inside boot promises the case harness awaits', () => {
  // CI 1.3.35: a fixed 20s sleep inside _bootHealth (awaited by
  // lib/app.mjs on every loadApp) made all 376 cases ~21.4s; the job
  // was cancelled at 56m. Health runs on browser idle instead, and any
  // awaited sleep >=1s inside boot() fails here in seconds.
  const page = read('index.html');
  const boot = page.slice(page.indexOf('async function boot()'),
    page.indexOf('async function showSettingsRepair'));
  assert.ok(boot.length > 1000, 'boot() body located');
  const sleeps = [...boot.matchAll(/await new Promise\(r=>setTimeout\(r,(\d+)\)\)/g)]
    .map(m => Number(m[1]));
  assert.deepEqual(sleeps.filter(ms => ms >= 1000), [],
    'fixed sleep >=1s inside boot(): ' + sleeps.join(','));
  assert.match(boot, /requestIdleCallback\(\(\)=>\{ run\(\); \},\{timeout:20000\}\)/,
    'health check scheduled on idle with a 20s latest-start deadline');
  assert.match(boot, /else setTimeout\(run,0\);/,
    'no-idle fallback (the jsdom/case path) starts health immediately, never after a fixed sleep');
  const app = read('tests/import-regression/lib/app.mjs');
  assert.match(app, /await _bootHealth/, 'harness still awaits boot health (race guard)');
  const run = read('tests/import-regression/run.mjs');
  assert.match(run, /CASE TIME BUDGET BROKEN/, 'case time budget guard present');
  assert.match(run, /liveN >= 12 && liveMs \/ liveN > 5000/, 'budget: 12 cases, 5s average');
});

test('1.3.40: no unwrap() in production Rust (T15/M84 control must pass)', () => {
  // CI 1.3.39 shard 1/8: M84 control FAIL — the 1.3.38 stock code added
  // e.12.as_ref().unwrap(), so guard case T15 failed on the clean tree
  // itself (anyUnwrap=1) and every mutation on it read MISS. Mirror T15
  // here so any production unwrap fails the npm gate in seconds, locally.
  const rs = read('src-tauri/src/main.rs');
  let prod = '', i = 0, testMods = 0;
  for (;;) {
    const m = /#\[cfg\(test\)\]\s*mod \w+ \{/.exec(rs.slice(i));
    if (!m) { prod += rs.slice(i); break; }
    prod += rs.slice(i, i + m.index); testMods++;
    let j = i + m.index + m[0].length, depth = 1;
    while (depth > 0 && j < rs.length) { if (rs[j] === '{') depth++; else if (rs[j] === '}') depth--; j++; }
    i = j;
  }
  const count = re => (prod.match(re) || []).length;
  const locks = count(/\.lock\(\)/g);
  assert.ok(locks >= 8, 'state lock taken, scan not vacuous: ' + locks);
  assert.equal(count(/\.lock\(\)\s*\.unwrap\(\)/g), 0, 'no lock().unwrap() in production Rust');
  const bad = [...prod.matchAll(/\.unwrap\(\)/g)]
    .map(m => 'main.rs prod line ' + prod.slice(0, m.index).split('\n').length);
  assert.deepEqual(bad, [], 'unwrap() in production Rust (T15 forbids it): ' + bad.join(', '));
  const mapped = count(/\.lock\(\)\s*\.map_err\(/g);
  const ifLet = count(/if let Ok\((?:mut )?\w+\) = [\w.]+\.lock\(\)/g);
  const mapOr = count(/\.lock\(\)\.map\(.*\)\.unwrap_or\(/g);
  const okMap = count(/\.lock\(\)\.ok\(\)/g);
  assert.equal(mapped + ifLet + mapOr + okMap, locks,
    `every lock error-mapped or pattern-matched: map_err=${mapped} ifLet=${ifLet} mapOr=${mapOr} ok=${okMap} locks=${locks}`);
  assert.equal(testMods, (rs.match(/#\[cfg\(test\)\]/g) || []).length,
    'stripped modules are exactly the #[cfg(test)] modules');
});

test('1.3.40: licInit starts hw read in parallel, awaits only when decision needs it (R030B)', () => {
  // CI 1.3.39 shards 0+5: M431/M424 control FAIL R030B — hw read fired
  // after licInit returned, so panel fp was blank and the hw-unreadable
  // warning absent at first evaluation.
  const page = read('index.html');
  assert.match(page, /const _hwP=licHwRead\(\)\.catch\(\(\)=>null\);/,
    'hw read starts at licInit entry, in parallel with record reads');
  assert.match(page, /const _needHw=!!\(\(LICREC&&LICREC\.hw&&LICREC\.hw\.fingerprint\)\|\|_pre\.locked\|\|\(LICREC&&LICREC\.code&&_pre\.mode!=='activated'\)\);/,
    'awaited only for hw-bound / locked / unverified-code decisions');
  assert.match(page, /if\(_needHw\) await _hwP;/, 'decision-dependent await present');
  assert.match(page, /if\(_licHwPromise\) return _licHwPromise;/, 'hw read is single-flight');
  assert.ok(!/licHwRead\(\)\.then\(\(\)=>\{licRefreshUI\(\); try\{licEnforce\(\);\}catch\(e\)\{\}\}\)\.catch\(\(\)=>\{\}\); \/\/ hw read behind login/.test(page),
    'the 1.3.39 fire-after-return line is gone');
});

test('1.3.40: Rust dashboard test creates doc_* columns it reads (CI doc_valid)', () => {
  const rs = read('src-tauri/src/main.rs');
  const t = rs.slice(rs.indexOf('fn dashboard_and_stock_aggregates_match_the_ledgers'));
  assert.ok(t.length > 500, 'dashboard test located');
  const ensureAt = t.indexOf('ensure_perf_indexes(&conn).unwrap()');
  const dashAt = t.indexOf('kv_dashboard_conn(&conn, &req)');
  assert.ok(ensureAt >= 0 && dashAt > ensureAt,
    'ensure_perf_indexes runs before kv_dashboard_conn in the test DB');
});

test('1.3.40: counters restore-verify expected rows re-sorted by id (CI F2/S1)', () => {
  // CI 1.3.39 cases 372/376: F2+S1 restore verified data but reported
  // counters diff — expected rows appended in DOC_COUNTERS order while
  // got rows are id-sorted, so b1Diff compared different counters.
  const page = read('index.html');
  assert.match(page, /DOC_COUNTERS\.map\(id=>\(\{id,value:Number\(newSettings\[id\]\)\}\)\)\)\.sort\(\(a,b\)=>String\(a\.id\)<String\(b\.id\)\?-1:1\)/,
    'counters expected list sorted by id like got');
});

test('1.3.41: no duplicate files/ package tree in repo root (CI 696 lesson)', () => {
  // CI 1.3.40: package zip wrapped files under files/, upload preserved it,
  // root stayed 1.3.39 and node --test ran 661+35=696 with 17 failures
  // from the duplicate test copies. The repo root must never carry files/.
  assert.ok(!fs.existsSync(path.join(ROOT, 'files')),
    'files/ duplicate package tree must not exist in repo root');
});

test('1.3.45: owner-rule surfaces stay aligned with cases (CI shard control FAILs)', () => {
  const page = read('index.html');
  // print stamp date/time LTR-isolated like dTxt dates
  assert.match(page, /pr-print-stamp">تاريخ الطباعة: '\+iso\+/,'stamp date LTR-isolated');
  // dashboard debt card is owner-requested, blacklist excluded in totalDebt
  assert.match(page, /إجمالي المديونيات/,'debt card present');
  const b18 = read('tests/import-regression/lib/cases-b18.mjs');
  assert.ok(!/dashboard does not show the debt total/.test(b18),'T27 no stale privacy ban');
  const r012 = read('tests/import-regression/lib/cases-r012.mjs');
  assert.ok(!/rMonthType'\).value='summary'/.test(r012),'monthly client-row cases use detail (إجمالي totals only)');
  const r007 = read('tests/import-regression/lib/cases-r007.mjs');
  assert.ok(!/not called «الإجمالي النهائي»/.test(r007),'RS1 no stale final-total ban');
  // 1.3.46: monthly إجمالي is totals-only but must carry every equation term;
  // detailed statement بيان stays exactly فاتورة مرتجع with cash named on row.
  for (const label of ['افتتاحي','مرتجعات مخصومة من الرصيد','مسترد نقدًا','تسويات صافية']) // Muse13 closing named ختامي بدون مجمّد below
    assert.ok(page.includes("row('"+label+"'"), 'monthly totals row '+label);
  assert.ok(page.includes('ختامي بدون مجمّد'),'monthly closing excl frozen named');
  assert.ok(!/فاتورة مرتجع'\+\(cash/.test(page),'return بيان not appended');
  assert.doesNotMatch(page,/مسترد نقدًا '\+fmt\(cash\)/,'U8 return row no extras');
  const r021 = read('tests/import-regression/lib/cases-r021.mjs');
  assert.ok(!/cell\('ختامي'\)/.test(r021),'T155 reads monthly totals table, not client rows');
  // 1.3.46: every save-PDF surface has a WhatsApp button (23), attached
  // named PDF via share sheet first, wa.me fallback only.
  assert.equal((page.match(/💬 واتساب/g)||[]).length,26,'24 WA buttons (incl. invoice) + modal title x2');
  for (const fn of ['waSettlements','waListClients','waListProducts','waListDelegates','waFinStatement'])
    assert.ok(page.includes('data-fn-click="'+fn+'"')&&page.includes("'"+fn+"'"),fn+' button+allowlist');
  assert.match(page,/navigator\.share\(\{files:\[file\]/,'attached PDF share first');
  // 1.3.47 owner: liquidation report shows only clients whose settlement
  // month is inside the selected period; columns sales/paid/remaining/month.
  assert.match(page,/periodMonths\.has\(m\)/,'settlement month period filter');
  for (const label of ['إجمالي المبيعات','إجمالي المسدد الصافي','رصيد العميل الختامي','شهر التصفية'])
    assert.ok(page.includes('<th>'+label+'</th>'),'liquidation column '+label);
});
