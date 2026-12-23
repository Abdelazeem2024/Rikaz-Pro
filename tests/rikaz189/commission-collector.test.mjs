// Rikaz 1.1.90 — owner rule 2026-12-23: commission belongs to the delegate
// who COLLECTED the money in that period. Client transfer A->B never moves
// A's past collections; B earns only what B collects, at B's rate then.
import test from 'node:test';
import { APP_VERSION } from '../app-version.mjs';
import assert from 'node:assert/strict';
import { C, html } from '../rikaz188/lib.mjs';

const book = () => ({
  delegates: [{ id: 7, name: 'أ', commRate: 10 }, { id: 8, name: 'ب', commRate: 5 }],
  clients: [{ id: 1, name: 'عميل', delegateId: 8 }], // transferred to B already
  products: [{ id: 100, name: 'سماد جديد', unit: 'شيكارة' }],
  invoices: [{ id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-05', commRate: 10,
    net: 2000, paid: 500, method: 'cash', createdAt: 5,
    items: [{ prodId: 100, prodName: 'سماد قديم', qty: 10, price: 200, total: 2000 }] }],
  returns: [], adjustments: [], openings: [], commissionPayments: [],
  collections: [
    { id: 1, num: 1, clientId: 1, delegateId: 7, date: '2026-01-10', amount: 500, method: 'cash', commRate: 10, allocations: [], createdAt: 7 },
    { id: 2, num: 2, clientId: 1, delegateId: 8, date: '2026-02-10', amount: 1000, method: 'cash', commRate: 5, allocations: [], createdAt: 8 },
  ],
});
const rows = b => C.acctDelegateLedger(b, null, null).rows;
const byId = (b, id) => rows(b).find(r => r.delegateId === id);

test('transfer: A keeps paid-on-invoice + his collection, B earns only his', () => {
  const b = book();
  // A: 500 paid on invoice + 500 collected = 1000 base @10% = 100
  assert.equal(byId(b, 7).commBase, 1000);
  assert.equal(byId(b, 7).comm, 100);
  // B: 1000 collected @5% = 50, although the invoice was A's sale
  assert.equal(byId(b, 8).commBase, 1000);
  assert.equal(byId(b, 8).comm, 50);
});

test('periods: January is A only, February is B only; past never moves', () => {
  const b = book();
  const jan = C.acctDelegateLedger(b, '2026-01-01', '2026-01-31').rows;
  assert.equal(jan.find(r => r.delegateId === 7).comm, 100);
  assert.equal(jan.find(r => r.delegateId === 8).comm, 0);
  const feb = C.acctDelegateLedger(b, '2026-02-01', '2026-02-28').rows;
  assert.equal(feb.find(r => r.delegateId === 7).comm, 0);
  assert.equal(feb.find(r => r.delegateId === 8).comm, 50);
  // transferring the client back to A changes nothing already collected
  b.clients[0].delegateId = 7;
  assert.equal(byId(b, 7).comm, 100);
  assert.equal(byId(b, 8).comm, 50);
});

test('explicit allocation earns the collector exactly like FIFO', () => {
  const b = book();
  b.collections[1].allocations = [{ invoiceId: 1, amount: 1000 }];
  assert.equal(byId(b, 8).comm, 50);
  assert.equal(byId(b, 7).comm, 100);
});

test('rate snapshot: later rate changes never rewrite collected commission', () => {
  const b = book();
  b.delegates[0].commRate = 20; b.delegates[1].commRate = 9;
  assert.equal(byId(b, 7).comm, 100);
  assert.equal(byId(b, 8).comm, 50);
});

test('return after transfer claws back latest collector first', () => {
  const b = book();
  b.returns = [{ id: 1, num: 1, clientId: 1, delegateId: 8, date: '2026-02-15', total: 400,
    cashRefunded: 0, createdAt: 9, invoiceId: 1,
    items: [{ prodId: 100, prodName: 'سماد قديم', qty: 2, price: 200, total: 400, condition: 'ok', invoiceId: 1, itemIndex: 0 }] }];
  // retained 1600: A keeps 1000@10%=100, B drops 1000->600@5%=30
  assert.equal(byId(b, 7).comm, 100);
  assert.equal(byId(b, 8).commBase, 600);
  assert.equal(byId(b, 8).comm, 30);
});

test('collection reversal takes back from its own collector', () => {
  const b = book();
  b.collections.push({ id: 3, num: 3, clientId: 1, delegateId: 8, date: '2026-02-20',
    amount: -1000, method: 'cash', commRate: 5, allocations: [], createdAt: 10 });
  assert.equal(byId(b, 8).comm, 0);
  assert.equal(byId(b, 7).comm, 100);
});

test('item rename: old invoice keeps prodName snapshot on invoice/statement surfaces', () => {
  const b = book();
  // product renamed to «سماد جديد»; invoice line still says «سماد قديم»
  assert.equal(b.invoices[0].items[0].prodName, 'سماد قديم');
  const invPrint = html.slice(html.indexOf('function invoicePrintHtml'), html.indexOf('function invoicePrintHtml') + 4000);
  assert.ok(invPrint.includes('it.prodName'), 'invoice print reads the line snapshot');
  assert.ok(html.includes("String(it.prodName||'—')"), 'statement items read the line snapshot');
  // product ledger aggregates under the CURRENT catalog name (named as such in report)
  const pl = C.acctProductLedger(b, null, null, null);
  assert.equal(pl.rows.find(r => r.prodId === 100).name, 'سماد جديد');
});

test('version consistent, small edition only', () => {
  assert.ok(html.includes("APP_VERSION = '"+APP_VERSION+"'"));
});
