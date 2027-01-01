// tests/browser-bridge-stub.mjs — ONE Tauri bridge stub for every real-browser test
// (CSP page-under-policy + real-bytes download-cap). It used to be copy-pasted in
// both files, and both copies lied about backups: backup_write returned
// {bytes:0, sha256:''}, so the page's pre-update backup (R-079) verified the
// written copy, found no fingerprint, and updateAgree() returned
// 'backup-failed' before any download started — the cap case measured nothing.
// This stub behaves like the real backend for every surface the page touches:
// backups are stored, sized and SHA-256'd for real, read back byte-for-byte,
// listed and deleted; kv stores enumerate honestly. Only OS surfaces are fake.
//
// CI232: the surface must be the one the shipped page actually calls. Band E
// RK22 turned withGlobalTauri OFF and the page invokes through the always-
// injected internals bridge; this stub still offered the old global API, so
// every invoke threw "Cannot read properties of undefined (reading 'invoke')",
// boot died on the splash error, and the CSP lane found no button to press
// (the jsdom harness had been updated, this stub had not). Mirror the real
// app exactly: internals only, no global API object. The RK22 unit test
// derives the expected surface from index.html and runs this stub against
// it, so the next surface switch fails in seconds, not in the browser lane.
export const BRIDGE_STUB = `
window.__TAURI_INTERNALS__ = { invoke: async (cmd, a) => {
  a = a || {};
  const k = (s, i) => s + '|' + i;
  const mem = window.__mem || (window.__mem = new Map());
  const files = window.__files || (window.__files = new Map());
  const backups = window.__backups || (window.__backups = new Map());
  const sha256Hex = async (text) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  };
  switch (cmd) {
    case 'kv_get_all': return [...mem.entries()].filter(([x]) => x.startsWith(a.store + '|')).map(([, v]) => v);
    case 'kv_get': return mem.has(k(a.store, a.id)) ? mem.get(k(a.store, a.id)) : null;
    case 'kv_put': mem.set(k(a.store, a.id), a.data); return null;
    case 'kv_delete': mem.delete(k(a.store, a.id)); return null;
    case 'kv_count': return [...mem.keys()].filter((x) => x.startsWith(a.store + '|')).length;
    case 'kv_clear': [...mem.keys()].filter((x) => x.startsWith(a.store + '|')).forEach((x) => mem.delete(x)); return null;
    case 'kv_atomic': (a.ops || []).forEach((o) => { if (o.op === 'put') mem.set(k(o.store, o.id), o.data); else if (o.op === 'delete') mem.delete(k(o.store, o.id)); }); return null;
    case 'kv_list_stores': return [...new Set([...mem.keys()].map((x) => x.slice(0, x.indexOf('|'))))];
    case 'kv_raw_rows': return [...mem.entries()].filter(([x]) => x.startsWith(a.store + '|')).map(([x, v]) => ({ id: x.slice(a.store.length + 1), data: v }));
    case 'kv_raw_rows_page': { const all = [...mem.entries()].filter(([x]) => x.startsWith(a.store + '|')).map(([x, v]) => ({ id: x.slice(a.store.length + 1), data: v })).sort((p, q) => p.id < q.id ? -1 : 1).filter((r) => !a.afterId || r.id > a.afterId); const rows = all.slice(0, a.limit || 1000); return { rows, next_after: all.length > rows.length ? rows[rows.length - 1].id : null, done: all.length <= rows.length }; }
    case 'kv_atomic_begin': window.__stage = []; return 'stage-stub';
    case 'kv_atomic_add': (window.__stage = window.__stage || []).push(...(a.ops || [])); return window.__stage.length;
    case 'kv_atomic_abort': window.__stage = []; return null;
    case 'kv_atomic_commit': { const ops = window.__stage || []; window.__stage = []; ops.forEach((o) => { if (o.op === 'put') mem.set(k(o.store, o.id), o.data); else mem.delete(k(o.store, o.id)); }); return ops.length; }
    case 'backup_default_dir': return 'C:\\\\Users\\\\probe\\\\Documents\\\\Rikaz Pro Backups';
    case 'backup_pick_folder': return null;
    case 'backup_list': return [...backups.keys()].filter((x) => x.startsWith(String(a.dir || '') + '|')).map((x) => x.slice(String(a.dir || '').length + 1));
    case 'backup_write': {
      const content = String(a.content || '');
      backups.set(String(a.dir || '') + '|' + String(a.filename || ''), content);
      return { path: String(a.dir || '') + '\\\\' + String(a.filename || ''), bytes: new TextEncoder().encode(content).length, sha256: await sha256Hex(content) };
    }
    case 'backup_read': {
      const content = backups.get(String(a.dir || '') + '|' + String(a.filename || ''));
      if (content === undefined) throw new Error('backup not found: ' + String(a.filename || ''));
      return { content, bytes: new TextEncoder().encode(content).length, sha256: await sha256Hex(content) };
    }
    case 'backup_delete': backups.delete(String(a.dir || '') + '|' + String(a.filename || '')); return null;
    case 'backup_write_begin': { const token = 'stream-' + Math.random(); (window.__streams = window.__streams || new Map()).set(token, { dir: String(a.dir || ''), filename: String(a.filename || ''), content: '', dialog: false }); return { token, path: String(a.dir || '') + '\\\\' + String(a.filename || '') }; }
    case 'save_dialog_write_begin': return null;
    case 'stream_write_chunk': { const sess = (window.__streams || new Map()).get(a.token); if (!sess) throw new Error('unknown stream'); if (a.offset !== new TextEncoder().encode(sess.content).length) throw new Error('bad offset'); sess.content += String(a.content || ''); return new TextEncoder().encode(sess.content).length; }
    case 'stream_write_finish': { const sess = (window.__streams || new Map()).get(a.token); if (!sess) throw new Error('unknown stream'); window.__streams.delete(a.token); const sha = await sha256Hex(sess.content); if (sha !== String(a.expectedSha256 || '').toLowerCase()) throw new Error('sha mismatch'); if (!sess.dialog) backups.set(sess.dir + '|' + sess.filename, sess.content); return { path: sess.dir + '\\\\' + sess.filename, bytes: new TextEncoder().encode(sess.content).length, sha256: sha }; }
    case 'stream_write_abort': (window.__streams || new Map()).delete(a.token); return null;
    case 'backup_stat': { const content = backups.get(String(a.dir || '') + '|' + String(a.filename || '')); if (content === undefined) throw new Error('backup not found'); return { bytes: new TextEncoder().encode(content).length, sha256: await sha256Hex(content) }; }
    case 'backup_read_chunk': { const content = backups.get(String(a.dir || '') + '|' + String(a.filename || '')); if (content === undefined) throw new Error('backup not found'); const bytes = new TextEncoder().encode(content); let end = Math.min(bytes.length, (a.offset || 0) + (a.length || bytes.length)); if (end < bytes.length) { while (end > (a.offset || 0) && (bytes[end] & 0xC0) === 0x80) end--; } const slice = bytes.slice(a.offset || 0, end); return { content: new TextDecoder().decode(slice), bytes: slice.length, total: bytes.length, eof: end >= bytes.length }; }
    case 'save_file_dialog': return null;
    case 'open_whatsapp': return null;
    case 'startup_status': return { ready: true, timings: [['heavyStartup', 0]] };
    case 'hw_fingerprint': return '';
    case 'assistant_pack_status': return { installed: false, partBytes: 0 };
    case 'assistant_pack_begin': return null;
    case 'assistant_pack_write_chunk': return null;
    case 'assistant_pack_finalize': return null;
    case 'assistant_pack_truncate': return null;
    case 'assistant_pack_infer': return null;
    case 'clipboard_write_text': return null;
    case 'revocation_apply': return null;
    case 'update_temp_file': return 'C:\\\\updates\\\\' + String(a.filename || 'rikaz-update.msi');
    case 'update_write_chunk': { const cur = files.get(a.path) || 0; files.set(a.path, cur + (a.data ? String(a.data).length : 0)); window.__written = (window.__written || 0) + 1; return files.get(a.path); }
    case 'update_abort': files.delete(a.path); return null;
    case 'update_cleanup': return 0;
    case 'update_verify_sha256': return String(a.expectedSha256 || '');
    case 'update_apply': return null;
    default: return null;
  }
} };
`;
