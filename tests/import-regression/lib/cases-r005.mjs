// cases-r005.mjs — R-005 (Muse E-02). Source-level pin, not a runtime test. The Rust patch has
// landed (store allow-list + signature-verified update hash), so the pin now asserts that state;
// the still-open surfaces (no capability file, withGlobalTauri) remain pinned as they are.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export function rustSurfaceCases() {
  return [
    {
      id: 'R8', group: 'R',
      title: 'R-005 pin: Rust now allow-lists store names in kv_put and only applies an update whose hash was signature-verified; still no capability file',
      run: async ctx => {
        const dir = ctx.appDir || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
        const mainPath = process.env.RUST_MAIN || path.join(dir, 'src-tauri', 'src', 'main.rs');
        const confPath = path.join(dir, 'src-tauri', 'tauri.conf.json');
        const main = fs.readFileSync(mainPath, 'utf8').replace(/\r\n/g,'\n');
        const conf = fs.readFileSync(confPath, 'utf8').replace(/\r\n/g,'\n');
        const kvPutAt = main.indexOf('fn kv_put');
        const kvPut = kvPutAt >= 0 ? main.slice(kvPutAt, kvPutAt + 600) : '';
        const applyAt = main.indexOf('fn update_apply');
        const apply = applyAt >= 0 ? main.slice(applyAt, applyAt + 1800) : '';
        const capDir = path.join(dir, 'src-tauri', 'capabilities');
        const permDir = path.join(dir, 'src-tauri', 'permissions');

        ctx.check('kv_put checks the caller-named store against the Rust allow-list',
          /fn kv_put\(state: State<DbState>, gate: State<LicGateState>, store: String, id: String, data: String\)/.test(kvPut)
          && /check_store\(&store\)\?/.test(kvPut), kvPut.slice(0, 160));
        ctx.check('the store allow-list exists in Rust and rejects names outside it',
          /const ALLOWED_STORES/.test(main) && /ALLOWED_STORES\.contains\(&store\)/.test(main), '');
        ctx.check('update_apply only runs the file whose hash was stored by the signature-verifying command',
          apply.length > 0 && /UpdateVerified/.test(apply) && /sha256_file\(&p\)\? != vhash/.test(apply)
          && /fn update_verify_sha256/.test(main) && /update_verify_signature\(&signed_text, &signature\)\?/.test(main),
          apply.slice(0, 160));
        ctx.check('the verified hash is stored by Rust after signature verification, not trusted from the page at apply time',
          /UpdateVerified/.test(apply) && /vhash/.test(apply), '');
        ctx.check('there is no capabilities directory and no permissions directory',
          !fs.existsSync(capDir) && !fs.existsSync(permDir),
          JSON.stringify({ capabilities: fs.existsSync(capDir), permissions: fs.existsSync(permDir) }));
        ctx.check('withGlobalTauri is on, so the page holds window.__TAURI__ and calls these commands',
          /"withGlobalTauri"\s*:\s*true/.test(conf), '');
        return { kvCommands: (main.match(/^fn kv_/gm) || []).length };
      },
    },
  ];
}
