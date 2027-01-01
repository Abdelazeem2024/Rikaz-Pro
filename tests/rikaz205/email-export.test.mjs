// Owner 2027-01-01: export to email — one email field, press sends a
// complete copy directly. قاعدة اليقين: shipped exportToEmail/emailValid
// run with mocks at the invoke boundary; Rust SMTP itself is proven by
// cargo tests email_* (local sink, attachment byte-exact, 550 refusal).
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rust = fs.readFileSync(path.join(root, 'src-tauri/src/main.rs'), 'utf8');
function fnSrc(name) {
  let st = html.indexOf('async function ' + name + '(');
  if (st < 0) st = html.indexOf('function ' + name + '(');
  assert.ok(st >= 0, name);
  let i = html.indexOf('{', st), d = 0, inS = null, esc = false;
  for (; i < html.length; i++) { const ch = html[i];
    if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === inS) inS = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { inS = ch; continue; }
    if (ch === '{') d++; else if (ch === '}' && --d === 0) return html.slice(st, i + 1); }
  throw new Error(name);
}
const SHA = 'b'.repeat(64);
function harness({ email = 'owner@example.com', pw = 'hashrecord', confirm = true,
                   sendResult = null, sendError = null, bytes = 123456 } = {}) {
  const st = { toasts: [], confirms: [], patches: [], invokes: [], written: null, status: '' };
  const els = { setBackupEmail: { value: email, focus() {} },
                emailBackupStatus: { set textContent(v) { st.status = v; }, get textContent() { return st.status; } },
                setPass: { focus() {} } };
  let busy = false;
  const deps = {
    document: { getElementById: id => els[id] || null },
    opBegin: () => busy ? null : (busy = true, {}),
    opEnd: () => { busy = false; },
    _opContext: null,
    programPwRecord: async () => pw,
    appConfirm: async m => { st.confirms.push(m); return confirm; },
    settingsPatch: async p => { st.patches.push(p); },
    prepareBackupMeta: async () => ({ counts: { invoices: 1, clients: 0 } }),
    BACKUP_STORES: ['invoices', 'clients'], BACKUP_LABELS: { invoices: 'فاتورة', clients: 'عميل' },
    C: { settings: { autoBackup: { dir: 'D:\\Backups' } } },
    invoke: async (cmd, args) => { st.invokes.push([cmd, args]);
      if (cmd === 'backup_default_dir') return 'D:\\Backups';
      if (cmd === 'backup_stat') return { sha256: SHA, bytes };
      if (cmd === 'email_send_backup') {
        if (sendError) throw new Error(sendError);
        return sendResult || { mx: 'mx.example.com', bytes, sha256: SHA };
      }
      throw new Error('unexpected ' + cmd); },
    localDateTimeStr: () => '2027-01-01_123456',
    backupDirMetaStreamed: async (dir, filename, meta, pwRec) => {
      st.written = { dir, filename, pwRec };
      return { path: dir + '\\' + filename, bytes, sha256: SHA }; },
    loadSettingsUI: () => {},
    notifyPush: () => {},
    showToast: m => st.toasts.push(m),
    EMAIL_BACKUP_MAX_BYTES: 17 * 1024 * 1024,
  };
  const src = fnSrc('emailValid') + '\n' + fnSrc('exportToEmail') + ';return {emailValid, exportToEmail};';
  const fns = new Function(...Object.keys(deps), src)(...Object.values(deps));
  return { ...fns, st };
}

test('emailValid: only a real single address passes, injection refused', () => {
  const { emailValid } = harness();
  assert.equal(emailValid(' owner@example.com '), 'owner@example.com');
  assert.equal(emailValid('a.b+tag@sub.domain.co'), 'a.b+tag@sub.domain.co');
  for (const bad of ['', 'no-at', 'a@b', 'a b@c.com', 'a@c.com\r\nBcc: x@y.com',
                     'a@-bad.com', '.a@c.com', 'a..b@c.com', 'a@c.c', 'a@@c.com', 'a@c.com, b@c.com'])
    assert.equal(emailValid(bad), '', JSON.stringify(bad));
});

test('press sends encrypted complete copy, email remembered, success after server acceptance', async () => {
  const h = harness();
  await h.exportToEmail();
  assert.equal(h.st.written.filename, 'rikaz_email_backup_2027-01-01_123456.json');
  assert.equal(h.st.written.pwRec, 'hashrecord', 'encrypted with program password');
  const send = h.st.invokes.find(i => i[0] === 'email_send_backup');
  assert.deepEqual(send[1], { dir: 'D:\\Backups', filename: h.st.written.filename,
                              to: 'owner@example.com', expectedSha256: SHA });
  assert.ok(h.st.patches.some(p => p.backupEmail === 'owner@example.com'), 'email saved for reopen');
  assert.ok(h.st.patches.some(p => p.lastEmailBackupTo === 'owner@example.com'));
  assert.match(h.st.toasts.at(-1), /✓ نجح التصدير للإيميل — مشفر كامل/);
  assert.match(h.st.status, /قبلها خادم بريد/);
});

test('no program password: message first, plain complete honestly named, cancel sends nothing', async () => {
  let h = harness({ pw: '', confirm: true });
  await h.exportToEmail();
  assert.match(h.st.confirms[0], /غير مشفّرة/);
  assert.equal(h.st.written.filename, 'rikaz_email_backup_2027-01-01_123456_plain.json');
  assert.equal(h.st.written.pwRec, null);
  assert.match(h.st.toasts.at(-1), /غير مشفّر/);
  h = harness({ pw: '', confirm: false });
  await h.exportToEmail();
  assert.equal(h.st.written, null, 'cancel writes/sends nothing');
  assert.equal(h.st.invokes.length, 0);
});

test('invalid email and rapid repeated press never send twice', async () => {
  let h = harness({ email: 'not-an-email' });
  await h.exportToEmail();
  assert.equal(h.st.written, null);
  assert.match(h.st.toasts.at(-1), /إيميلًا صحيحًا/);
  h = harness();
  await Promise.all([h.exportToEmail(), h.exportToEmail(), h.exportToEmail()]);
  assert.equal(h.st.invokes.filter(i => i[0] === 'email_send_backup').length, 1, 'one send only');
});

test('server refusal / oversize / mismatched confirmation: named failure, never success', async () => {
  let h = harness({ sendError: 'رفض خادم البريد المستلم (550): no such user' });
  await h.exportToEmail();
  assert.match(h.st.toasts.at(-1), /لم تُرسل النسخة للإيميل.*550/);
  assert.ok(!h.st.toasts.some(t => t.includes('✓ نجح')));
  h = harness({ bytes: 18 * 1024 * 1024 });
  await h.exportToEmail();
  assert.equal(h.st.invokes.filter(i => i[0] === 'email_send_backup').length, 0, 'oversize not sent');
  assert.match(h.st.toasts.at(-1), /أكبر من حد مرفقات الإيميل.*محفوظة محليًا/);
  h = harness({ sendResult: { mx: 'mx', bytes: 1, sha256: 'c'.repeat(64) } });
  await h.exportToEmail();
  assert.match(h.st.toasts.at(-1), /لا يُعتبر الإرسال ناجحًا/);
});

test('cross-boundary: every Rust gate on the press path accepts the email name', () => {
  // وكيل اليقين 2027-01-01: the feature was dead because backup_write_begin
  // rejected the email filename while later gates accepted it, and this
  // guard mocked the boundary. Assert each gate on the real path by name.
  const gate = fn => {
    const i = rust.indexOf('fn ' + fn + '(');
    assert.ok(i >= 0, fn);
    return rust.slice(i, i + 600);
  };
  for (const fn of ['backup_write_begin', 'backup_file_checked', 'email_send_backup'])
    assert.ok(gate(fn).includes('is_email_backup_name'), fn + ' must accept email backup name');
  assert.match(html, /id="setBackupEmail"/);
  assert.match(html, /data-fn-click="exportToEmail">📧 تصدير للإيميل/);
  assert.match(rust, /email_send_backup,/); // registered in handler
  assert.ok(!fnSrc('exportToEmail').includes('mailto'), 'direct send, not mailto');
  assert.ok(!fnSrc('exportToEmail').includes('readBackupChunked'),
    'whole file never assembled in JS memory for read-back');
});

test('class guard: every static data-fn-* name is in the dispatcher allowlist', () => {
  // وكيل اليقين round 2: exportToEmail button was dead silently because the
  // name was missing from _ACT_ALLOW_NAMES. No static handler may repeat it.
  const allowSrc = /const _ACT_ALLOW_NAMES=\[([^\]]+)\]/.exec(html);
  assert.ok(allowSrc, 'allowlist present');
  const allow = new Set([...allowSrc[1].matchAll(/'([A-Za-z0-9_$]+)'/g)].map(m => m[1]));
  const used = new Set([...html.matchAll(/data-fn-(?:click|change|input|keydown|mousedown|focus|blur)="([A-Za-z0-9_$]+)"/g)].map(m => m[1]));
  assert.ok(used.size > 100, 'scan actually found handlers: ' + used.size);
  assert.ok(used.has('exportToEmail'));
  const missing = [...used].filter(n => !allow.has(n));
  assert.deepEqual(missing, [], 'handlers missing from dispatcher allowlist (dead buttons)');
});

test('daily automatic: first open sends encrypted, same day never twice, next day again', async () => {
  const st = { sends: 0, confirms: 0, notifies: [], toasts: [] };
  const settings = { emailDailyEnabled: true, backupEmail: 'owner@example.com',
                     autoBackup: { dir: 'D:\\Backups' } };
  let busy = false, pw = 'hashrecord', fail = false;
  const deps = {
    document: { getElementById: () => null },
    opBegin: () => busy ? null : (busy = true, {}), opEnd: () => { busy = false; },
    _opContext: null,
    programPwRecord: async () => pw,
    appConfirm: async () => { st.confirms++; return true; },
    settingsPatch: async p => { Object.assign(settings, p); },
    prepareBackupMeta: async () => ({ counts: { invoices: 0 } }),
    BACKUP_STORES: ['invoices'], BACKUP_LABELS: { invoices: 'فاتورة' },
    C: { settings },
    invoke: async cmd => {
      if (cmd === 'backup_stat') return { sha256: SHA, bytes: 999 };
      if (cmd === 'email_send_backup') { if (fail) throw new Error('550'); st.sends++;
        return { mx: 'mx.example.com', bytes: 999, sha256: SHA }; }
      throw new Error(cmd); },
    localDateTimeStr: () => '2027-01-01_090000',
    localDayStr: d => { const x = d || new Date(); const p = n => String(n).padStart(2, '0');
      return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate()); },
    backupDirMetaStreamed: async (dir, filename, meta, pwRec) => {
      assert.equal(pwRec, 'hashrecord', 'daily copy always encrypted');
      assert.ok(!filename.includes('_plain'));
      return { path: dir + '\\' + filename, bytes: 999, sha256: SHA }; },
    loadSettingsUI: () => {}, notifyPush: n => st.notifies.push(n),
    showToast: m => st.toasts.push(m), EMAIL_BACKUP_MAX_BYTES: 17 * 1024 * 1024,
  };
  const src = fnSrc('b1EmailDailyPlan') + '\n' + fnSrc('emailValid') + '\n' + fnSrc('emailDailyKickoff') + '\n' +
              fnSrc('exportToEmail') + ';return {emailDailyKickoff};';
  const { emailDailyKickoff } = new Function(...Object.keys(deps), src)(...Object.values(deps));
  const day1 = new Date(2027, 0, 1, 9, 0), day2 = new Date(2027, 0, 2, 8, 0);
  assert.equal((await emailDailyKickoff(day1)).status, 'sent');
  assert.equal(st.sends, 1); assert.equal(st.confirms, 0, 'automatic: no dialog');
  assert.equal(settings.lastEmailDailyDate, '2027-01-01');
  assert.match(st.toasts.at(-1), /النسخة اليومية المشفّرة/);
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 1, 18, 0))).status, 'done-today');
  assert.equal(st.sends, 1, 'reopen same day: no duplicate');
  assert.equal((await emailDailyKickoff(day2)).status, 'sent');
  assert.equal(st.sends, 2, 'first open next day sends again');
  // no password: never plain, named, no send
  settings.lastEmailDailyDate = '2027-01-02'; pw = '';
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 3, 9, 0))).status, 'no-password');
  assert.equal(st.sends, 2);
  assert.ok(st.notifies.some(n => n.key === 'email-daily-no-password'));
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 3, 9, 30))).status, 'no-password'); // rikaz215 named once/day path still no plain
  // server failure: named, retry after an hour not immediately
  pw = 'hashrecord'; fail = true;
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 3, 11, 0))).status, 'error');
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 3, 11, 30))).status, 'failed-today-named'); // rikaz215 once/day, no hourly spam
  fail = false;
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 4, 12, 30))).status, 'sent');
  assert.equal(st.sends, 3);
  settings.emailDailyEnabled = false;
  assert.equal((await emailDailyKickoff(new Date(2027, 0, 4, 9, 0))).status, 'off');
  assert.equal(st.sends, 3);
  // wiring: boot/hourly kickoff calls it, toggle in dispatcher allowlist
  assert.match(fnSrc('autoBackupKickoff'), /emailDailyKickoff\(\)/);
  assert.match(html, /id="setEmailDaily" data-fn-change="emailDailyToggle"/);
});
