#!/usr/bin/env node
// tests/real-bytes/seed-and-read.mjs — the shop's data across an update.
//
// Two commands, used either side of an MSI update:
//   node tests/real-bytes/seed-and-read.mjs --db <rosetta.db> --seed --invoices 300 --expect-out <json>
//   node tests/real-bytes/seed-and-read.mjs --db <rosetta.db> --read --expect <json> [--label before|after]
//
// Seeding writes a database the installed build would recognise: the same kv_store table, the same stores, a
// settings row marked seeded, and invoices and expenses so the statement and expenses report have real figures (no profit report:
// owner decision 2026-12-22, no costs/profits in Rikaz). Reading boots the page over that database,
// asks the page's own statement and expenses report for their documents, and
// checks that the figures in them are the figures that were seeded, formatted by the page's own formatter.
//
// What this proves: the update preserved the data and the same fact still reads the same in the saved rows, the
// statement and the report. What it does not prove: that a 1.0.0 database survives, because 1.0.0's schema is
// not in this tree and its database is the shop's, not ours.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const m = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(argv[i]);
    if (!m) continue;
    if (m[2] !== undefined) { args[m[1]] = m[2]; continue; }
    const next = argv[i + 1];
    if (next !== undefined && String(next).slice(0, 2) !== '--') { args[m[1]] = next; i += 1; }
    else args[m[1]] = true;
  }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const HARNESS = path.join(ROOT, 'tests', 'import-regression', 'lib');
const dbPath = path.resolve(String(args.db || ''));
if (!dbPath || dbPath === path.resolve('.')) {
  console.error('--db <path to rosetta.db> is required');
  process.exit(2);
}

const { KvBackend } = await import(pathToFileURL(path.join(HARNESS, 'backend.mjs')).href);
const { buildHtml, loadApp } = await import(pathToFileURL(path.join(HARNESS, 'app.mjs')).href);

const ymd = (d) => d.toISOString().slice(0, 10);
const BACKEND_OPTS = {
  dialogDir: path.join(path.dirname(dbPath), 'dialog'),
  defaultBackupDir: path.join(path.dirname(dbPath), 'Documents', 'Rikaz Pro Backups'),
  atomicMode: 'transaction', readContract: 'result', nameDateCheck: 'strict',
  opValidation: 'strict', dirValidation: 'legacy', maintenanceMode: 'full',
};

function dataset(n) {
  const clients = [
    { id: 901, name: 'عميل السوق 1', phone: '0100', address: '', delegateId: 901, route: 'المركز', notes: '', settlementMonths: [] },
    { id: 902, name: 'عميل السوق 2', phone: '0101', address: '', delegateId: 901, route: 'الشمال', notes: '', settlementMonths: [] },
  ];
  const products = [
    { id: 901, name: 'صنف أ', itemType: 'مغذي', unit: 'لتر', price: 50, costPrice: 30, stock: 5000, notes: '' },
    { id: 902, name: 'صنف ب', itemType: 'حشري وفطري', unit: 'لتر', price: 70, costPrice: 50, stock: 5000, notes: '' },
  ];
  const delegates = [{ id: 901, name: 'مندوب السوق', phone: '0111', commRate: 3 }];
  const invoices = [];
  let net = 0;
  let paid = 0;
  const start = new Date(Date.UTC(2026, 0, 1));
  for (let i = 0; i < n; i += 1) {
    const client = clients[i % 2];
    const items = [
      { prodId: 901, prodName: 'صنف أ', qty: 2, price: 50, cost: 30, total: 100 },
      { prodId: 902, prodName: 'صنف ب', qty: 1, price: 70, cost: 50, total: 70 },
    ];
    const invNet = 170;
    const invPaid = (i % 3 === 0) ? 70 : 100;
    net += invNet;
    paid += invPaid;
    const d = new Date(start.getTime() + i * 3600 * 1000);
    invoices.push({
      id: 'seed-inv-' + (i + 1), num: 2001 + i, date: ymd(d), clientId: client.id, delegateId: 901,
      route: client.route, items, net: invNet, paid: invPaid, remain: invNet - invPaid,
      refNum: '', createdAt: 1765000000000 + i,
    });
  }
  const settings = {
    seeded: true, company: 'بيانات السوق', address: 'القاهرة', phone: '0', commRate: 3,
    adminUser: 'admin', adminPass: '1234', invPrefix: 'INV',
    nextInvNum: 2001 + n, nextRetNum: 1, nextClId: 903, nextPrId: 903, nextDlId: 902, nextAdjId: 1, nextFinId: 1,
    autoBackup: { enabled: false, dir: '', lastDate: '', lastAt: 0, lastFile: '', lastError: '', lastCount: 0 },
  };
  const expenseItems = [{ id: 901, name: 'إيجار السوق' }];
  const expenses = [
    { id: 'seed-exp-1', expenseItemId: 901, itemName: 'إيجار السوق', amount: 7000, date: '2026-06-01', method: 'cash', note: '' },
    { id: 'seed-exp-2', expenseItemId: 901, itemName: 'إيجار السوق', amount: 5345, date: '2026-06-15', method: 'cash', note: '' },
  ];
  return {
    settings, clients, products, delegates, invoices, expenseItems, expenses,
    returns: [], adjustments: [], financiers: [], finTransactions: [], finSettlements: [], priceHistory: [],
    expected: { invoices: n, net, paid, remain: net - paid, expensesTotal: 12345 },
  };
}

function openDb() {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  return new KvBackend(dbPath, BACKEND_OPTS);
}

async function seed(n) {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
  const be = openDb();
  const data = dataset(n);
  const put = async (store, rows) => {
    for (const r of rows) await be.invoke('kv_put', { store, id: String(r.id), data: JSON.stringify(r) });
  };
  await put('settings', [{ id: 'main', ...data.settings }]);
  for (const store of ['clients', 'products', 'delegates', 'invoices', 'returns', 'adjustments', 'financiers', 'finTransactions', 'finSettlements', 'priceHistory', 'expenseItems', 'expenses']) {
    await put(store, data[store] || []);
  }
  const counts = {
    invoices: be.cmd_kv_count({ store: 'invoices' }),
    clients: be.cmd_kv_count({ store: 'clients' }),
    products: be.cmd_kv_count({ store: 'products' }),
  };
  be.close();
  const out = { db: dbPath, counts, expected: data.expected };
  if (args['expect-out']) fs.writeFileSync(String(args['expect-out']), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

async function read(expectFile) {
  if (!fs.existsSync(dbPath)) {
    console.error('the database is not there: ' + dbPath + ' — the update created nothing, or deleted it');
    process.exit(1);
  }
  const expect = expectFile && fs.existsSync(String(expectFile))
    ? JSON.parse(fs.readFileSync(String(expectFile), 'utf8').replace(/\r\n/g,'\n'))
    : null;
  const be = openDb();
  const rows = { invoices: be.cmd_kv_count({ store: 'invoices' }), clients: be.cmd_kv_count({ store: 'clients' }), products: be.cmd_kv_count({ store: 'products' }) };
  const html = buildHtml(path.join(ROOT, 'index.html'), path.join(ROOT, 'license.cjs'));
  const app = await loadApp({ html, backend: be, bootTimeoutMs: 40000, allowBootFailure: true });
  let out;
  try {
    out = await app.run(`
      const from='2026-01-01', to='2026-12-31';
      const tick = () => new Promise(r => setTimeout(r, 150));
      const txt = (id) => { const el=document.getElementById(id); return el ? String(el.textContent||'').replace(/\s+/g,' ').trim() : ''; };
      const invs = await idbAll('invoices');
      document.getElementById('stmType').value='all';
      document.getElementById('stmClId').value='';
      document.getElementById('stmFrom').value=from;
      document.getElementById('stmTo').value=to;
      let stmErr='';
      try { await showStatement(); } catch(e) { stmErr=String(e&&e.message||e); }
      await tick();
      document.getElementById('rExpFrom').value=from;
      document.getElementById('rExpTo').value=to;
      document.getElementById('rExpItem').value='';
      let prErr='';
      try { await genExpensesRep(); } catch(e) { prErr=String(e&&e.message||e); }
      await tick();
      // read the two documents at the end, after both have written: reading them between the calls returned
      // empty while the HTML was already there, which is the kind of quiet ordering trap this file exists to avoid
      const statement = txt('stmContent');
      const profit = txt('rExpOut');
      const fmtLocal = (n) => fmt(n);
      return {
        invoicesInPage: invs.length,
        statement,
        profit,
        statementTotalText: fmtLocal(${expect ? JSON.stringify(expect.expected.remain) : '0'}),
        profitTotalText: fmtLocal(${expect ? JSON.stringify(expect.expected.expensesTotal) : '0'}),
        seeded: !!(C.settings && C.settings.seeded),
        stmErr, prErr,
        clientsInPage: (C.clients||[]).length,
      };
    `);
  } finally {
    app.close();
    await new Promise((r) => setTimeout(r, 80));
    be.close();
  }

  const result = { db: dbPath, rows, ...out };
  result.checks = {
    invoiceCountMatchesSeed: expect ? rows.invoices === expect.counts.invoices && out.invoicesInPage === expect.counts.invoices : null,
    settingsStillSeeded: out.seeded === true,
    statementShowsSeededTotal: expect ? out.statement.includes(out.statementTotalText) : null,
    expensesShowsSeededTotal: expect ? out.profit.includes(out.profitTotalText) : null,
  };
  console.log(JSON.stringify(result, null, 2));

  if (args.label) {
    fs.writeFileSync(String(args['dump-out'] || path.join(path.dirname(dbPath), 'read-' + args.label + '.json')), JSON.stringify(result, null, 2));
  }
  const bad = Object.entries(result.checks).filter(([, v]) => v === false).map(([k]) => k);
  if (bad.length) {
    console.error('FAIL ' + bad.join(', '));
    process.exit(1);
  }
  console.log('OK ' + dbPath);
}

if (args.seed) await seed(Number(args.invoices || 300));
else if (args.read) await read(args.expect);
else {
  console.error('give --seed or --read');
  process.exit(2);
}
