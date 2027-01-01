// Owner 2026-12-31: old Rosetta v7 JSON export (no app field, screenshot
// shape) was refused by Rikaz import; a CSV report died as «ليس JSON صالحًا
// عند الموضع ٤٠». Behavioral guard: parse + recognize + validate + numbers,
// with negative controls (foreign app, v6, CSV, encrypted v7 all refused).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const coreSrc = html.split('/*B1-CORE-START*/')[1].split('/*B1-CORE-END*/')[0];
const core = new Function(coreSrc + ';return {b1ParseBackupText,b1LegacyRosettaV7,b1ValidateBackup};')();

function v7File() {
  return {
    version: 7,
    exportDate: '2026-12-31T08:39:45.527Z',
    settings: { company: 'روزيتا المتحدة للمبيدات الزراعية', address: '', phone: '', commRate: 3,
      logo: 'data:image/png;base64,' + Buffer.from('PNG-BYTES').toString('base64'),
      adminUser: 'admin', invPrefix: 'INV', nextInvNum: 2, nextRetNum: 1,
      nextClId: 2, nextPrId: 2, nextDlId: 2, seeded: true },
    clients: [{ id: 1, name: 'عميل أول', phone: '0100', delegateId: 1, route: 'خط أ' }],
    products: [{ id: 1, name: 'مبيد أ', itemType: 'مبيد', price: 500, cost: 300, unit: 'لتر', stock: 10 }],
    delegates: [{ id: 1, name: 'مندوب أول', commRate: 3 }],
    invoices: [{ id: 'inv1', num: 1, clientId: 1, delegateId: 1, date: '2026-12-30',
      items: [{ prodId: 1, prodName: 'مبيد أ', qty: 2, price: 500, cost: 300, total: 1000 }],
      net: 1000, paid: 600, remain: 400 }],
    returns: [], adjustments: [],
    collections: [{ id: 'col1', num: 1, clientId: 1, delegateId: 1, date: '2026-12-30', amount: 600, method: 'cash' }],
  };
}

test('v7 screenshot-shaped file parses, is recognized legacy, validates clean, numbers hold', () => {
  const text = JSON.stringify(v7File(), null, 2); // pretty-printed like the photo
  const data = core.b1ParseBackupText(text);
  assert.equal(data.version, 7);
  assert.equal(data.app, undefined);
  assert.equal(core.b1LegacyRosettaV7(data), true, 'legacy v7 must be recognized, not refused as foreign');
  const v = core.b1ValidateBackup(data);
  assert.deepEqual(v.errors, [], 'v7 body must pass the same validation pipeline');
  const inv = data.invoices[0];
  assert.equal(inv.net - data.collections[0].amount, 400, 'invoice 1000 - collection 600 = balance 400');
  assert.equal(data.settings.company, 'روزيتا المتحدة للمبيدات الزراعية');
  assert.equal(data.settings.commRate, 3);
});

test('import gate in index.html converts legacy v7 and minimum format is 7', () => {
  assert.match(html, /b1LegacyRosettaV7\(data\)\)\{ data\.app=BACKUP_APP; _legacyV7=true; \}/);
  assert.match(html, /const BACKUP_FORMAT_MIN = 7;/);
  assert.match(html, /ملف روزيتا القديم \(تنسيق 7\)/);
});

test('negative controls: foreign app, v6, encrypted v7, storeless v7 are NOT legacy', () => {
  const base = v7File();
  assert.equal(core.b1LegacyRosettaV7({ ...base, app: 'Other App' }), false);
  assert.equal(core.b1LegacyRosettaV7({ ...base, version: 6 }), false);
  assert.equal(core.b1LegacyRosettaV7({ ...base, encrypted: true }), false);
  const noStores = { version: 7, settings: base.settings };
  assert.equal(core.b1LegacyRosettaV7(noStores), false);
  assert.equal(core.b1LegacyRosettaV7(null), false);
  assert.equal(core.b1LegacyRosettaV7([base]), false);
});

test('CSV report is refused by name, not as corrupt JSON at a position', () => {
  const csv = '\uFEFFالمعرّف,الاسم,الهاتف,الرصيد\n1,عميل أول,0100,400\n';
  assert.throws(() => core.b1ParseBackupText(csv), /الملف ليس JSON — يبدو ملف CSV/);
});
