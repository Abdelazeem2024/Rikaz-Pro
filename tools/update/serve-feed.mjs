#!/usr/bin/env node
// tools/update/serve-feed.mjs — serves one directory on 127.0.0.1, for the update acceptance job only.
//
//   node tools/update/serve-feed.mjs <dir> [port]
//
// It exists so the workflow does not have to inline an HTTP server into a YAML string. Loopback only:
// it binds 127.0.0.1 and nothing else, so it cannot be reached from outside the runner.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dir, portArg] = process.argv.slice(2);
if (!dir) { console.error('usage: node tools/update/serve-feed.mjs <dir> [port]'); process.exit(2); }
const port = Number(portArg || 8123);
const root = path.resolve(dir);

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(String(req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'manifest.json';
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404; res.end('not found'); return;
  }
  res.setHeader('content-type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
server.listen(port, '127.0.0.1', () => console.log(`feed serving ${root} on http://127.0.0.1:${port}/manifest.json`));
