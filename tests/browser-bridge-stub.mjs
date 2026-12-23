// tests/browser-bridge-stub.mjs — ONE Tauri bridge stub for every real-browser test
// (CSP page-under-policy + real-bytes download-cap). It used to be copy-pasted in
// both files, and both copies lied about backups: backup_write returned
// {bytes:0, sha256:''}, so the page's pre-update backup (R-079) verified the
// written copy, found no fingerprint, and updateAgree() returned
// 'backup-failed' before any download started — the cap case measured nothing.
// This stub behaves like the real backend for every surface the page touches:
// backups are stored, sized and SHA-256'd for real, read back byte-for-byte,
// listed and deleted; kv stores enumerate honestly. Only OS surfaces are fake.
export const BRIDGE_STUB = `
window.__TAURI__ = { core: { invoke: async (cmd, a) => {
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
} } };
`;
