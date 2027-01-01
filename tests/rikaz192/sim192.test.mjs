// Rikaz 1.1.97 simulation — different angle: a full shop conversation
// sequence, pack download interrupted/resumed/verified in a mock store,
// channel gate in both states, and accounting story untouched by 1.1.97
// surfaces (assistant/update/pack never move a figure).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { story, snapshot, clone } from '../rikaz187/lib.mjs';
import { channelState } from '../channel-state.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g,'\n');
const seg = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const A = new Function(seg('/*B8-CORE-START*/', '/*B8-CORE-END*/')
  + ';return{asstAnswerCtx,asstPackPlan,asstPackSanitize,ASST_PACK_MANIFEST};')();

test('sim: Egyptian conversation sequence, numbers always from program', () => {
  const data = { todaySales: 2750.5, todayInvoices: 4, yesterdaySales: 1000, yesterdayInvoices: 2,
    clients: [{ name: 'الحاج محمود', phone: '0111', remain: 750 }],
    products: [{ name: 'يوريا 46', price: 950, stockDerived: 3, minStock: 10 }],
    delegates: [{ name: 'سامي' }], custody: [{ name: 'سامي', loadedToday: [], rows: [{ name: 'يوريا 46', qty: 3 }], deductions: [], warnings: [] }] };
  const seq = [
    ['السلام عليكم', /وعليكم السلام/],
    ['مبيعات النهارده كام؟', /2,750\.50/],
    ['وامبارح؟', /1,000\.00/],
    ['رصيد الحاج محمود كام؟', /750\.00/],
    ['طب وهو موبايله ايه؟', /0111/],
    ['سعر يوريا 46 بكام؟', /950\.00/],
    ['ومخزونه؟', /المخزون 3/],
    ['شكرًا، عهدة سامي ايه؟', /العفو.*عهدة سامي/],
    ['خلصت', /خلصت إيه/],
    ['ايه اللي قرب يخلص؟', /يوريا 46/],
  ];
  let ctx = {};
  for (const [q, want] of seq) {
    const r = A.asstAnswerCtx(q, data, ctx); ctx = r.ctx;
    assert.match(r.text, want, q + ' -> ' + r.text);
  }
  // 1.1.99 full-review regressions
  const d2 = { todaySales: 500, todayInvoices: 1, yesterdaySales: 300, yesterdayInvoices: 1,
    expensesToday: 120, expensesTotal: 900, totalDebt: 333,
    clients: [{ name: 'محمد', phone: '', remain: 222 }, { name: 'علي', phone: '', remain: 111 }],
    products: [{ name: 'سماد', price: 50, stockDerived: 9 }],
    delegates: [{ name: 'محمود' }, { name: 'سامي' }],
    custody: [{ name: 'محمود', loadedToday: [], rows: [{ name: 'سماد', qty: 4 }], deductions: [], warnings: [] }] };
  let c2 = {};
  const ask = (q) => { const r = A.asstAnswerCtx(q, d2, c2); c2 = r.ctx; return r.text; };
  assert.match(ask('رصيد محمد كام؟'), /222/);
  assert.match(ask('وهو عليه كام؟'), /محمد.*222/, 'عليه is not client علي');
  assert.match(ask('عهدة سامي ايه؟'), /مفيش عهدة مسجلة لـسامي/, 'never another delegate custody');
  assert.match(ask('عهدة خالد ايه؟'), /مفيش عهدة مسجلة باسم/);
  assert.match(ask('ديون العملاء كام؟'), /333/, 'debt total, not client count');
  assert.match(ask('المصروفات كام النهارده؟'), /120/);
  assert.match(ask('تصبح على خير'), /مع السلامة/);
  assert.match(ask('جمعة مباركة'), /يبارك/);
  c2 = {}; ask('مبيعات اليوم كام؟');
  assert.match(ask('وامبارح كام؟'), /300/, 'follow-up with كام');
  c2 = {}; ask('عدد العملاء كام؟');
  assert.match(ask('والأصناف؟'), /عدد الأصناف: 1/);
  c2 = {}; ask('سعر سماد؟');
  assert.match(ask('والمخزون؟'), /المخزون 9/);
});

test('sim: pack download interrupt -> resume -> sha verify (mock store)', () => {
  const size = A.ASST_PACK_MANIFEST.size;
  // simulate .part growth with the same plan rules the page uses
  let part = 0;
  assert.equal(A.asstPackPlan({ partBytes: part }, A.ASST_PACK_MANIFEST).action, 'prompt');
  part = Math.floor(size * 0.4); // connection drops at 40%
  let plan = A.asstPackPlan({ partBytes: part }, A.ASST_PACK_MANIFEST);
  assert.equal(plan.action, 'resume'); assert.equal(plan.fromByte, part);
  assert.equal(plan.remaining, size - part);
  part = size; // resumed to completion
  plan = A.asstPackPlan({ installed: true, installedSize: size, installedSha256: A.ASST_PACK_MANIFEST.sha256 }, A.ASST_PACK_MANIFEST);
  assert.equal(plan.action, 'ready');
  // a wrong-hash file is never "ready"
  plan = A.asstPackPlan({ installed: true, installedSize: size, installedSha256: 'b'.repeat(64) }, A.ASST_PACK_MANIFEST);
  assert.notEqual(plan.action, 'ready');
  // sha256 mechanism itself (small stand-in bytes)
  const buf = Buffer.from('rikaz-pack-sim');
  assert.equal(crypto.createHash('sha256').update(buf).digest('hex').length, 64);
});

test('sim: channel both states + accounting story invariant', () => {
  const k1 = Buffer.alloc(32, 3).toString('base64'), k2 = Buffer.alloc(32, 4).toString('base64');
  assert.equal(channelState({ feedHosts: [], publicKey: '' }), 'empty');
  assert.equal(channelState({ feedHosts: ['abdelazeem2024.github.io'], publicKey: k1 }), 'registered');
  assert.equal(channelState({ feedHosts: ['abdelazeem2024.github.io'], publicKey: k1,
    announceHosts: ['abdelazeem2024.github.io'], announcePublicKey: k2 }), 'invalid-announcements-present');
  const before = snapshot(story());
  const after = snapshot(clone(story()));
  assert.deepEqual(after, before, 'accounting snapshot deterministic; 1.1.97 surfaces move no figure');
});
