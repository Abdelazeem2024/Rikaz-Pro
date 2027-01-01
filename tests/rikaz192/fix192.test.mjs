// Rikaz 1.1.97 — review fixes: channel gate both states, exact update UI +
// auto-update toggle, assistant hijack/context/spelling, announcement
// reconnect, custody hamza search, contrast, optional assistant pack.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { channelState, assertChannelState } from '../channel-state.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g,'\n');
const html = read('index.html');
const seg = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
  + ';return{asstAnswer,asstAnswerCtx,asstPackValidate,asstPackPlan,asstPackSanitize,asstPackPromptText,ASST_PACK_MANIFEST};')();
const data = {
  todaySales: 1500, todayInvoices: 3, yesterdaySales: 900, yesterdayInvoices: 2,
  totalDebt: 600, topDebtor: { name: 'أحمد', remain: 600 },
  clients: [{ name: 'أحمد', phone: '01001234567', remain: 600 }, { name: 'سارة', phone: '', remain: -50 }],
  products: [{ name: 'سماد ورقي', price: 300, stockDerived: 2, minStock: 5 },
             { name: 'مبيد حشري', price: 80, stockDerived: 40, minStock: 5 }],
  delegates: [{ name: 'محمود' }],
  custody: [{ name: 'محمود', loadedToday: [{ name: 'سماد ورقي', qty: 10 }],
    rows: [{ name: 'سماد ورقي', qty: 6 }], deductions: [{ label: 'تلف', name: 'سماد ورقي', qty: 2 }], warnings: [] }],
};

test('channel gate updates-only: empty OR update-registered; announce present named invalid', () => {
  const k1 = Buffer.alloc(32, 7).toString('base64');
  const k2 = Buffer.alloc(32, 9).toString('base64');
  assert.equal(channelState({ feedHosts: [], publicKey: '' }), 'empty');
  assert.equal(channelState({ feedHosts: [], publicKey: '', announceHosts: [], announcePublicKey: '' }), 'empty');
  assert.equal(channelState({ feedHosts: ['abdelazeem2024.github.io'], publicKey: k1 }), 'registered');
  assert.equal(channelState({ feedHosts: ['abdelazeem2024.github.io'], publicKey: '' }), 'invalid');
  assert.equal(channelState({ feedHosts: ['https://x.io/path'], publicKey: k1 }), 'invalid');
  assert.equal(channelState({ feedHosts: ['x.io'], publicKey: 'AAAA' }), 'invalid');
  // Announcement fields present = named invalid, even beside a valid update pair.
  assert.equal(channelState({ feedHosts: ['x.io'], publicKey: k1, announceHosts: ['x.io'], announcePublicKey: k2 }),
    'invalid-announcements-present');
  assert.equal(channelState({ feedHosts: [], publicKey: '', announcePublicKey: k2 }),
    'invalid-announcements-present');
  assertChannelState(assert, JSON.parse(read('tools/update/deploy-target.json')));
});

test('update UI exact flow + auto-update toggle only', () => {
  assert.ok(html.includes('id="updateCheckBtn" data-act-click="187">البحث عن تحديثات</button>'));
  assert.ok(html.includes("searching:'جاري البحث'"));
  assert.ok(html.includes("current:'أنت على أحدث نسخة من البرنامج'"));
  assert.ok(html.includes("available:'يوجد تحديث، هل تريد التحديث الآن؟',agree:'موافق',later:'لاحقًا'"));
  assert.ok(!html.includes('id="updateSkipBtn"'), 'no skip button in settings');
  assert.ok(!html.includes('آخر فحص:'), 'no last-check paragraph');
  assert.ok(html.includes('id="setAutoUpdate" data-fn-change="autoUpdateToggle"> التحديث التلقائي</label>'));
  assert.match(html, /autoUpdate===false\) return \{status:'disabled'\}/, 'toggle off stops automatic checks');
  assert.match(html, /title:UPDATE_MSG\.available,\s*\n\s*detail:'الإصدار '\+String\(m\.version\),/, 'available notice: exact title + version label only');
});

test('assistant hijack fixes: موبايل/تلفون/خلصت/thanks+question', () => {
  assert.match(A.asstAnswer('رقم موبايل أحمد ايه؟', data), /01001234567/);
  assert.ok(!/مع السلامة/.test(A.asstAnswer('موبايل أحمد كام؟', data)), 'موبايل is not باي');
  assert.match(A.asstAnswer('تلفون أحمد كام؟', data), /01001234567/);
  assert.ok(!/عهدة/.test(A.asstAnswer('تلفون أحمد كام؟', data)), 'تلفون is not تلف custody');
  assert.ok(!/قربت تخلص/.test(A.asstAnswer('خلصت', data)), 'خلصت alone is not low stock');
  assert.match(A.asstAnswer('إيه الأصناف اللي قربت تخلص؟', data), /سماد ورقي/);
  assert.match(A.asstAnswer('الصنف ده خلص؟ سماد ورقي', data), /قربت تخلص|سماد/);
  const both = A.asstAnswer('شكرًا، مبيعات اليوم كام؟', data);
  assert.match(both, /العفو/); assert.match(both, /1,500\.00/, 'thanks never swallows the question');
  assert.match(A.asstAnswer('شكرًا', data), /العفو/);
  assert.match(A.asstAnswer('باي', data), /مع السلامة/);
  assert.match(A.asstAnswer('عهدة محمود والتلف النهارده؟', data), /خصم النهارده/);
});

test('assistant sequential Egyptian context/follow-ups', () => {
  let r = A.asstAnswerCtx('رصيد أحمد كام؟', data, {});
  assert.match(r.text, /600\.00/);
  r = A.asstAnswerCtx('طب وهو عليه كام؟', data, r.ctx);
  assert.match(r.text, /أحمد.*600\.00/);
  r = A.asstAnswerCtx('سعر سماد ورقي كام؟', data, {});
  assert.match(r.text, /300\.00/);
  r = A.asstAnswerCtx('ومخزونه كام؟', data, r.ctx);
  assert.match(r.text, /المخزون 2/);
  r = A.asstAnswerCtx('مبيعات اليوم كام؟', data, {});
  r = A.asstAnswerCtx('وامبارح؟', data, r.ctx);
  assert.match(r.text, /امبارح.*900\.00/);
  r = A.asstAnswerCtx('عهدة محمود ايه؟', data, {});
  r = A.asstAnswerCtx('وعهدته؟', data, r.ctx);
  assert.match(r.text, /عهدة محمود/);
  // fresh numbers: context stores names only, figures re-read from data
  const d2 = JSON.parse(JSON.stringify(data)); d2.clients[0].remain = 750;
  r = A.asstAnswerCtx('رصيد أحمد كام؟', data, {});
  assert.match(A.asstAnswerCtx('وهو عليه كام؟', d2, r.ctx).text, /750\.00/);
});

test('spelling ركاز/المناديب, custody hamza search, contrast, ann reconnect', () => {
  assert.ok(!html.includes('ركاز في هذه النسخة'));
  assert.match(A.asstAnswer('الأرباح كام؟', data), /غير مصرح لي أن أتكلم فيها/);
  assert.ok(!html.includes('كل المناديب')&&!html.includes('تقرير المناديب'), 'displayed المناديب -> المندوبين (input variant still accepted)');
  assert.match(html, /custodyProdDropRender[\s\S]{0,300}arNameMatch\(p\.name,t\)/);
  assert.match(html, /arNormName\(p\.name\)===arNormName\(t\)/);
  assert.ok(html.includes('.ns-dot.n-warn{background:#8a5a00}'), 'warn dot 5.93:1');
  assert.ok(!html.includes('#c98a1b'));
  assert.match(html, /reason!=='open'&&reason!=='online'/, 'announcement fetch on reconnect');
});

test('CSP updates-only: feed host + pack hosts exact; announce in release refused', () => {
  const require = createRequire(import.meta.url);
  const csp = require(path.join(root, 'tools/update/csp.cjs'));
  const policy = csp.buildCsp({
    feedUrl: 'https://abdelazeem2024.github.io/Rikaz-Updates/manifest.json',
    release: true,
    target: { feedHosts: ['abdelazeem2024.github.io'] } });
  assert.throws(() => csp.buildCsp({
    feedUrl: 'https://abdelazeem2024.github.io/Rikaz-Updates/manifest.json',
    announceUrl: 'https://abdelazeem2024.github.io/Rikaz-Updates/announcements.json',
    release: true,
    target: { feedHosts: ['abdelazeem2024.github.io'] } }), /updates-only/);
  assert.match(policy, /img-src[^;]*https:\/\/abdelazeem2024\.github\.io/);
  assert.match(policy, /connect-src[^;]*https:\/\/huggingface\.co/);
  assert.match(policy, /connect-src[^;]*https:\/\/cdn-lfs\.huggingface\.co/);
  assert.ok(!policy.includes('*.hf.co'), 'M-04: no hf.co wildcard in CSP');
  assert.ok(!read('tools/update/csp.cjs').includes('*.hf.co'), 'M-04: no wildcard in csp.cjs');
  assert.ok(!read('src-tauri/tauri.conf.json').includes('*.hf.co'), 'M-04: no wildcard in shipped conf');
  assert.ok(!/https:(;| )/.test(policy), 'no bare https:');
});

test('assistant pack manifest, plan, sanitize, mechanism', () => {
  const m = A.ASST_PACK_MANIFEST;
  assert.equal(m.modelName, 'Granite-4.0-350M Q4_K_M GGUF');
  assert.equal(m.size, 236985760);
  assert.equal(m.sha256, '771c588a49607f274a2bba3185733607ebe6f74b996ab90e2d6bee0d98bcec52');
  assert.match(m.url, /^https:\/\/huggingface\.co\/ibm-granite\/granite-4\.0-350m-GGUF\/resolve\/e9eb7109c8415b16669bb0a2207c151babc4d18a\/granite-4\.0-350m-Q4_K_M\.gguf$/);
  const cfg = JSON.parse(read('tools/update/assistant-pack.json'));
  assert.equal(cfg.sha256, m.sha256); assert.equal(cfg.size, m.size); assert.equal(cfg.url, m.url);
  // M-05 parity: every identity field must agree between the two manifests,
  // not only size/hash/url — a renamed file/model in one place breaks install.
  assert.equal(cfg.fileName, m.fileName, 'fileName parity assistant-pack.json vs ASST_PACK_MANIFEST');
  assert.equal(cfg.modelName, m.modelName, 'modelName parity assistant-pack.json vs ASST_PACK_MANIFEST');
  assert.ok(m.url.endsWith('/' + m.fileName), 'url ends with fileName');
  assert.match(cfg._note, /RUNTIME \(1\.3\.5 note 40\)/);
  assert.equal(A.asstPackValidate(m).ok, true);
  assert.equal(A.asstPackValidate({ ...m, size: 10 }).ok, false);
  assert.equal(A.asstPackPlan({}, m).action, 'prompt');
  assert.equal(A.asstPackPlan({ partBytes: 1000 }, m).action, 'resume');
  assert.equal(A.asstPackPlan({ partBytes: 1000 }, m).fromByte, 1000);
  assert.equal(A.asstPackPlan({ installed: true, installedSize: m.size, installedSha256: m.sha256 }, m).action, 'ready');
  assert.equal(A.asstPackPlan({ laterUntil: Date.now() + 86400000 }, m).action, 'later');
  assert.match(A.asstPackPromptText(m), /237 ميجا/);
  // numbers from program only
  assert.equal(A.asstPackSanitize('المبيعات 9999 جنيه في 3 فواتير', 'مبيعات: 1,500.00 جنيه (3 فاتورة)'),
    'المبيعات … جنيه في 3 فواتير');
  // mechanism in page + Rust
  for (const s of ['assistant_pack_status', 'assistant_pack_begin', 'assistant_pack_write_chunk',
                   'assistant_pack_finalize', 'assistant_pack_truncate', 'Range', 'asst-pack-agree',
                   'تنزيل المساعد الذكي الاختياري'])
    assert.ok(html.includes(s), s);
  const rust = read('src-tauri/src/main.rs');
  for (const s of ['assistant-pack', '.part', 'assistant_pack_finalize', 'sha256_file(&part)',
                   'AssistantPackDir', 'llama.cpp sidecar'])
    assert.ok(rust.includes(s), 'rust ' + s);
  assert.match(html, /حزمة المساعد إن وُجدت/, 'wipe keeps pack, named');
  assert.ok(read('docs/assistant-pack.md').includes('المحرك مدمج ويشتغل'));
});

test('version consistent everywhere, small edition only', () => {
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
  assert.equal(JSON.parse(read('package.json')).version, APP_VERSION);
  assert.equal(JSON.parse(read('package-lock.json')).version, APP_VERSION);
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, APP_VERSION);
  assert.match(read('src-tauri/Cargo.toml'), new RegExp('version = "'+APP_VERSION.replace(/\./g,'\\.')+'"'));
  assert.equal(read('src-tauri/Cargo.lock').match(/name = "rosetta-erp"\nversion = "([^"]*)"/)[1], APP_VERSION);
  // 1.1.98 guard: no test may hardcode a manifest/offered version — it strands
  // on the next bump (download-cap offered 1.1.77 to app 1.1.97 = «current»).
  const cap = read('tests/real-bytes/download-cap.mjs');
  assert.ok(cap.includes('NEXT_VERSION'), 'download-cap derives offered version');
  assert.ok(!/'--version',\s*'1\./.test(cap), 'download-cap must not hardcode --version');
  // 1.1.99 guard: browser stubs must not lie about backups — a stub returning
  // sha256:'' makes the pre-update backup fail and the download never starts.
  for (const f of ['tests/real-bytes/download-cap.mjs', 'tests/csp/page-under-policy.mjs']) {
    assert.ok(read(f).includes('browser-bridge-stub'), f + ' uses the shared bridge stub');
    assert.ok(!read(f).includes("sha256: ''"), f + ' must not fake a backup fingerprint');
  }
  const stub = read('tests/browser-bridge-stub.mjs');
  assert.ok(stub.includes("crypto.subtle.digest('SHA-256'"), 'stub computes a real backup SHA-256');
  assert.ok(stub.includes('backups.set') && stub.includes('backups.get'), 'stub stores and reads back backups');
  const testsYml = read('.github/workflows/tests.yml');
  assert.ok(testsYml.includes('download-cap.mjs --key'), 'CI runs the plain cap case, not only its mutation');
  assert.ok(testsYml.includes('download-cap.mjs --mutate=cap'), 'CI runs the cap mutation');
  const wf = read('.github/workflows/tests.yml');
  assert.match(wf, /edition: \[light\]/);
});
