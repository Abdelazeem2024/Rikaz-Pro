// cases-r003.mjs — R-003 (Muse D-01): a corrupt or missing settings row must not boot as a new
// install. The app's own boot path is used; the only thing the test does to the store is what a
// bad disk does — it corrupts one character of the settings row before the page starts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadApp } from './app.mjs';
import { KvBackend } from './backend.mjs';

const CORRUPT = be => {
  const row = be.db.prepare("SELECT data FROM kv_store WHERE store='settings' AND id='main'").get();
  if (!row) throw new Error('no settings row to corrupt');
  const bad = row.data.slice(0, 20) + '\u0000' + row.data.slice(20);
  be.db.prepare("UPDATE kv_store SET data=? WHERE store='settings' AND id='main'").run(bad);
};

const MANY = be => {
  // 500 invoices (highest 1500) and 200 clients, so "new install" is unmistakably wrong
  const ins = be.db.prepare("INSERT INTO kv_store (store,id,data) VALUES (?,?,?)");
  for (let i = 0; i < 500; i++) {
    ins.run('invoices', 'big-inv-' + i, JSON.stringify({
      id: 'big-inv-' + i, num: 1001 + i, refNum: '', date: '2026-11-01', clientId: 1,
      delegateId: null, route: '', net: 100, paid: 0, remain: 100, createdAt: i, items: [],
    }));
  }
  // the store key is always String(id) in a real database, and the import deletes by that key
  for (let i = 0; i < 200; i++) {
    ins.run('clients', String(1000 + i), JSON.stringify({
      id: 1000 + i, name: 'عميل ' + i, phone: '', address: '', delegateId: null, route: '', notes: '', settlementMonths: [],
    }));
  }
  ins.run('returns', 'big-ret-403', JSON.stringify({
    id: 'big-ret-403', num: 403, date: '2026-11-20', clientId: 1, delegateId: null, route: '',
    items: [], total: 10, cashRefunded: 0, reason: 'قديم', createdAt: 1,
  }));
};

// a real export, as buildBackupData() writes it: same keys, same row shapes, same integrity
// hash. The hash is the app's own scheme (sorted keys, SHA-256 over the UTF-8 of the stable
// string, integrity field excluded), recomputed here in node so the file is a genuine export.
const stableStr = v => (v === null || v === undefined) ? 'null'
  : typeof v !== 'object' ? JSON.stringify(v)
  : Array.isArray(v) ? '[' + v.map(stableStr).join(',') + ']'
  : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStr(v[k])).join(',') + '}';
const sealed = data => Object.assign({}, data, {
  integrity: crypto.createHash('sha256').update(stableStr(data), 'utf8').digest('hex'),
});
const GOOD_BACKUP = () => {
  // current complete format (v13): every store present, counts resealed - a partial
  // current-format file is hard-refused, so the repair restore needs a complete one
  const data = {
    app: 'Rikaz Pro', version: 13, appVersion: '1.1.84', exportDate: '2026-12-14T20:00:00.000Z',
    settings: { company: 'محل النسخة', invPrefix: 'INV', seeded: true, adminUser: 'admin',
      nextInvNum: 14, nextRetNum: 22, nextClId: 2, nextPrId: 3, nextDlId: 2, nextAdjId: 2 },
    clients: [{ id: 1, name: 'عميل النسخة', phone: '', address: '', delegateId: null, route: '', notes: '', settlementMonths: [] }],
    products: [{ id: 1, name: 'صنف أ', price: 10, unit: 'كجم' }, { id: 2, name: 'صنف ب', price: 20, unit: 'كجم' }],
    delegates: [],
    invoices: [11, 12, 13].map(n => ({ id: 'inv-' + n, num: n, refNum: '', date: '2026-12-01', clientId: 1,
      delegateId: null, route: '', net: 100, paid: 0, remain: 100, total: 100, createdAt: n, items: [] })),
    returns: [{ id: 'ret-21', num: 21, date: '2026-12-02', clientId: 1, delegateId: null, route: '',
      items: [], total: 10, cashRefunded: 0, reason: 'قديم', createdAt: 1 }],
    adjustments: [], financiers: [], finTransactions: [], finSettlements: [],
    suppliers: [], purchases: [], purchaseReturns: [], expenses: [], expenseItems: [],
    collections: [], supplierPayments: [], commissionPayments: [], openings: [], custodyMoves: [],
    extraStores: { license: [], drafts: [], priceHistory: [] }, localState: {},
  };
  data.counts = {};
  for (const st of ['clients','products','delegates','invoices','returns','adjustments','financiers',
    'finTransactions','finSettlements','suppliers','purchases','purchaseReturns','expenses','expenseItems',
    'collections','supplierPayments','commissionPayments','openings','custodyMoves'])
    data.counts[st] = data[st].length;
  for (const st of ['license','drafts','priceHistory']) data.counts['extra:' + st] = 0;
  return JSON.stringify(sealed(data), null, 2);
};

export function settingsRepairCases() {
  return [
    {
      id: 'RC10', group: 'RC',
      title: 'R-003: a corrupt settings row stops the boot, writes nothing, and leaves the bad row in place',
      scenario: {
        allowBootFailure: true, bootTimeoutMs: 4000,
        afterSeed: be => { MANY(be); CORRUPT(be); be.__pre = be.snapshot(); },
      },
      run: async ctx => {
        const st = await ctx.app.run(`
          const t=(document.getElementById('spSt')||{}).textContent||'';
          const btns=[...document.querySelectorAll('#spSt button')].map(b=>b.textContent||'');
          return { text:t.replace(/\\s+/g,' ').trim(), btns, blocked:(()=>{ try{ _dbWritable(); return false; }catch(e){ return true; } })() };
        `);
        const after = ctx.be.snapshot();
        const before = ctx.be.__pre;
        const same = JSON.stringify(before) === JSON.stringify(after);
        ctx.check('the boot does not continue into the app', ctx.app.booted === false, String(ctx.app.booted));
        ctx.check('the screen says the settings row is unreadable', /غير مقروءة/.test(st.text), st.text.slice(0, 200));
        ctx.check('and says nothing was written', /لم يُكتب أي شيء/.test(st.text), st.text.slice(0, 240));
        ctx.check('no row in the database changed while the app was open', same, same ? '' : 'the store differs');
        ctx.check('every write path is blocked in this state', st.blocked === true, String(st.blocked));
        ctx.check('the repair screen offers an export of the raw rows', st.btns.some(b => /تصدير/.test(b)), JSON.stringify(st.btns));
        return { text: st.text.slice(0, 220), rowsBefore: before.length, rowsAfter: after.length };
      },
    },
    {
      id: 'RC11', group: 'RC',
      title: 'R-003: the repair screen names the latest automatic backup, shows what it holds, and offers it for restore',
      scenario: {
        allowBootFailure: true, bootTimeoutMs: 4000,
        afterSeed: be => {
          MANY(be); CORRUPT(be);
          const dir = be.defaultBackupDir || be.opts && be.opts.defaultBackupDir;
          fs.mkdirSync(dir, { recursive: true });
          const content = JSON.stringify({
            app: 'Rikaz Pro', version: 10, exportDate: '2026-12-14T20:00:00.000Z',
            settings: {}, clients: [{ id: 1 }], products: [{ id: 1 }, { id: 2 }],
            invoices: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], returns: [{ id: 'r1' }],
          });
          fs.writeFileSync(path.join(dir, 'rikaz_auto_backup_2026-12-14.json'), content);
          be.__pre = be.snapshot();
        },
      },
      run: async ctx => {
        const st = await ctx.app.run(`
          const t=(document.getElementById('spSt')||{}).textContent||'';
          const btns=[...document.querySelectorAll('#spSt button')].map(b=>b.textContent||'');
          return { text:t.replace(/\\s+/g,' ').trim(), btns };
        `);
        const same = JSON.stringify(ctx.be.__pre) === JSON.stringify(ctx.be.snapshot());
        ctx.check('the screen names the newest automatic backup by its file name',
          /rikaz_auto_backup_2026-12-14\.json/.test(st.text), st.text.slice(0, 300));
        ctx.check('and shows what that backup contains', /عميل/.test(st.text) && /فاتورة/.test(st.text), st.text.slice(0, 300));
        ctx.check('it offers that backup for restore by name', st.btns.some(b => /استعادة أحدث نسخة/.test(b)), JSON.stringify(st.btns));
        ctx.check('still nothing was written to the database', same, same ? '' : 'the store differs');
        return { text: st.text.slice(0, 260), btns: st.btns };
      },
    },
    {
      id: 'RC12', group: 'RC',
      title: 'R-003: an empty database still seeds normally, and its counters start at 1',
      scenario: { seed: false },
      run: async ctx => {
        const r = await ctx.app.run(`
          return { seeded:!!C.settings.seeded, nextClId:C.settings.nextClId, nextRetNum:C.settings.nextRetNum,
                   nextInvNum:C.settings.nextInvNum, clients:C.clients.length, invoices:(await idbAll('invoices')).length };
        `);
        ctx.check('a genuinely empty store boots into the app', ctx.app.booted === true, String(ctx.app.booted));
        ctx.check('and seeds itself', r.seeded === true, String(r.seeded));
        ctx.check('with counters starting at 1', Number(r.nextClId) === 1 && Number(r.nextRetNum) === 1, JSON.stringify(r));
        ctx.check('and no data invented', r.clients === 0 && r.invoices === 0, JSON.stringify(r));
        return r;
      },
    },
    {
      id: 'RC13', group: 'RC',
      title: 'R-003: a settings row that parses but was never sealed does not reset a counter under existing records',
      scenario: {
        afterSeed: be => {
          MANY(be);
          // a settings row that reads fine but has no seeded flag and no counters
          be.db.prepare("UPDATE kv_store SET data=? WHERE store='settings' AND id='main'")
            .run(JSON.stringify({ company: 'محل قديم', invPrefix: 'INV', adminUser: 'admin' }));
        },
      },
      run: async ctx => {
        const r = await ctx.app.run(`
          return { seeded:!!C.settings.seeded, company:C.settings.company, nextRetNum:C.settings.nextRetNum,
                   nextInvNum:C.settings.nextInvNum, nextClId:C.settings.nextClId,
                   invoices:(await idbAll('invoices')).filter(x=>String(x.id).startsWith('big-inv-')).length };
        `);
        ctx.check('the app boots (the row is readable, so this is not the corrupt path)', ctx.app.booted === true, String(ctx.app.booted));
        ctx.check('the stored company name is kept', r.company === 'محل قديم', String(r.company));
        ctx.check('the return counter is above the highest stored return (403)', Number(r.nextRetNum) >= 404, String(r.nextRetNum));
        ctx.check('the invoice counter is above the highest stored invoice (1500)', Number(r.nextInvNum) >= 1501, String(r.nextInvNum));
        ctx.check('the client counter is above the highest stored client (1199)', Number(r.nextClId) >= 1200, String(r.nextClId));
        ctx.check('and all 500 of its invoices are still there', r.invoices === 500, String(r.invoices));
        return r;
      },
    },
    {
      id: 'RC14', group: 'RC',
      title: 'R-003: a missing settings row over existing data is not a new install: no seeding, no reset, repair screen',
      scenario: {
        allowBootFailure: true, bootTimeoutMs: 4000,
        afterSeed: be => {
          MANY(be);
          be.db.prepare("DELETE FROM kv_store WHERE store='settings' AND id='main'").run();
          be.__pre = be.snapshot();
        },
      },
      run: async ctx => {
        const st = await ctx.app.run(`
          const t=(document.getElementById('spSt')||{}).textContent||'';
          return { text:t.replace(/\\s+/g,' ').trim() };
        `);
        const same = JSON.stringify(ctx.be.__pre) === JSON.stringify(ctx.be.snapshot());
        ctx.check('the boot does not continue into the app', ctx.app.booted === false, String(ctx.app.booted));
        ctx.check('the screen says the row is missing while data exists, not that this is a new device',
          /لا يوجد صف إعدادات والبيانات موجودة/.test(st.text), st.text.slice(0, 240));
        ctx.check('and says nothing was written', /لم يُكتب أي شيء/.test(st.text), st.text.slice(0, 240));
        ctx.check('no row was written: no settings row was seeded over the data', same, same ? '' : 'the store differs');
        return { text: st.text.slice(0, 200) };
      },
    },
    {
      id: 'RC15', group: 'RC',
      title: 'R-003: «استعادة أحدث نسخة» on the repair screen really restores: the backup data comes back and the next boot is normal',
      scenario: {
        allowBootFailure: true, bootTimeoutMs: 4000,
        afterSeed: be => {
          MANY(be); CORRUPT(be);
          const dir = be.defaultBackupDir;
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, 'rikaz_auto_backup_2026-12-14.json'), GOOD_BACKUP());
        },
      },
      run: async ctx => {
        const offered = await ctx.app.run(`return { has:!!document.getElementById('spRepairRestore'),
          text:((document.getElementById('spSt')||{}).textContent||'').replace(/\\s+/g,' ').trim() };`);
        ctx.check('the repair screen offers the restore button by name', offered.has === true, JSON.stringify(offered).slice(0, 200));
        ctx.check('and names the file it will restore', /rikaz_auto_backup_2026-12-14\.json/.test(offered.text), offered.text.slice(0, 200));

        await ctx.app.run(`document.getElementById('spRepairRestore').click(); return null;`);

        let r = null;
        for (let i = 0; i < 250; i++) {
          r = await ctx.app.run(`
            let s=null; try{ s=await idbGetSettings(); }catch(e){}
            const inv=await idbAll('invoices'), cls=await idbAll('clients'), prs=await idbAll('products'), rets=await idbAll('returns');
            return { seeded:!!(s&&s.seeded), company:s&&s.company, nextInvNum:s&&s.nextInvNum, nextRetNum:s&&s.nextRetNum,
                     nextClId:s&&s.nextClId, invoices:inv.length, clients:cls.length, products:prs.length, returns:rets.length,
                     blocked:(()=>{ try{ _dbWritable(); return false; }catch(e){ return true; } })() };`);
          if (r && r.seeded && r.invoices === 3) break;
          await new Promise(res => setTimeout(res, 100));
        }
        ctx.check('the settings row is repaired: it parses and carries the backup settings',
          r.seeded === true && r.company === 'محل النسخة', JSON.stringify(r).slice(0, 200));
        ctx.check('the backup data is what the shop ends up with (3 invoices, 2 products, 1 client, 1 return)',
          r.invoices === 3 && r.products === 2 && r.clients === 1 && r.returns === 1, JSON.stringify(r));
        ctx.check('the counters come back above the highest numbers in the backup (invoice 13, return 21, client 1)',
          Number(r.nextInvNum) >= 14 && Number(r.nextRetNum) >= 22 && Number(r.nextClId) >= 2, JSON.stringify(r));
        ctx.check('writes are allowed again after the restore', r.blocked === false, String(r.blocked));

        // the next boot must be a normal one: same file, new process state
        ctx.app.close();
        ctx.be.close();
        await new Promise(res => setTimeout(res, 120));
        const be2 = new KvBackend(path.join(ctx.dir, 'rosetta.db'));
        let app2 = null;
        try { app2 = await loadApp({ html: ctx.html, backend: be2, bootTimeoutMs: 12000 }); }
        catch (e) { ctx.check('a normal boot afterwards reaches the app', false, String(e && e.message).slice(0, 220)); }
        try {
          if (app2) ctx.check('a normal boot afterwards reaches the app', app2.booted === true, String(app2.booted));
          const s2 = app2 ? await app2.run(`
            return { login:((document.getElementById('loginScreen')||{}).style||{}).display,
                     invoices:(await idbAll('invoices')).length, clients:C.clients.length,
                     seeded:!!C.settings.seeded, nextInvNum:C.settings.nextInvNum, company:C.settings.company };`) : {};
          ctx.check('the login screen shows, with no repair screen in the way', s2.login === 'flex', JSON.stringify(s2));
          ctx.check('the restored data survives the restart', s2.invoices === 3 && s2.clients === 1, JSON.stringify(s2));
          ctx.check('and the repaired settings survive it too', s2.seeded === true && Number(s2.nextInvNum) >= 14 && s2.company === 'محل النسخة', JSON.stringify(s2));
        } finally { if (app2) app2.close(); be2.close(); }
        return { afterRestore: r };
      },
    },
  ];
}


