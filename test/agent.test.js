import test from 'node:test';
import assert from 'node:assert/strict';
import { initialLedger, lockDeal } from '../server/ledger.js';
import { addDemoDelivery, demoClient, runAgentCycle } from '../server/agent.js';
import { createBoxClient, ensureReceipt, MAX_CSV_BYTES } from '../server/box.js';

const checks = { columns: ['name', 'email'], minRows: 2, maxRows: 10, uniqueEmails: true, validEmails: true };
const folders = { inboxId: 'inbox', receiptsId: 'receipts' };
function deal(ledger) { return lockDeal(ledger, { title: 'List', amount: 120, checks }); }

test('agent watches, then releases and refunds matching deliveries', async () => {
  const ledger = initialLedger();
  const first = deal(ledger);
  const second = deal(ledger);
  const client = demoClient(ledger);
  await runAgentCycle(ledger, client, folders);
  assert.equal(first.watch.state, 'watching');
  addDemoDelivery(ledger, first.id, 'passing');
  addDemoDelivery(ledger, second.id, 'failing');
  await runAgentCycle(ledger, client, folders);
  assert.equal(first.status, 'released');
  assert.equal(second.status, 'refunded');
  assert.equal(ledger.buyer, 880);
  assert.equal(ledger.worker, 120);
  assert.equal(ledger.demoFiles.receipts.length, 2);
  await runAgentCycle(ledger, client, folders);
  assert.equal(ledger.worker, 120);
});

test('oversize and unrelated deliveries are not downloaded', async () => {
  const ledger = initialLedger();
  const locked = deal(ledger);
  let reads = 0;
  const client = {
    async listFolder() { return [{ id: '1', name: 'other.csv', size: 10 }, { id: '2', name: `${locked.id}.csv`, size: MAX_CSV_BYTES + 1 }]; },
    async readFile() { reads++; },
  };
  await runAgentCycle(ledger, client, folders);
  assert.equal(reads, 0);
  assert.equal(locked.status, 'locked');
  assert.equal(locked.watch.state, 'waiting');
});

test('receipt retries reuse matching content and reject a mismatch', async () => {
  const ledger = initialLedger();
  const client = demoClient(ledger);
  const receipt = { dealId: 'abc', amount: 120, outcome: 'released', settledAt: '2026-12-28T00:00:00.000Z' };
  const first = await ensureReceipt(client, 'receipts', receipt);
  const retry = await ensureReceipt(client, 'receipts', { ...receipt, settledAt: '2026-12-29T00:00:00.000Z' });
  assert.equal(retry.id, first.id);
  assert.deepEqual(retry.receipt, receipt);
  await assert.rejects(ensureReceipt(client, 'receipts', { ...receipt, amount: 121 }), /does not match/);
  assert.equal(ledger.demoFiles.receipts.length, 1);
});

test('Box client paginates and checks metadata before downloading', async () => {
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url.includes('/items?')) {
      const second = url.includes('offset=1');
      return Response.json({ total_count: 2, entries: [{ id: second ? '2' : '1', type: 'file', name: 'file.csv', size: 10 }] });
    }
    return Response.json({ id: '1', size: MAX_CSV_BYTES + 1 });
  };
  const client = createBoxClient('http://box.test', fetcher);
  assert.equal((await client.listFolder('123')).length, 2);
  await assert.rejects(client.readFile({ id: '1' }), /size/);
  assert.equal(calls.some(url => url.endsWith('/content')), false);
});

test('Box upload sends attributes before file', async () => {
  let fields;
  const client = createBoxClient('http://box.test', async (url, options) => {
    assert.equal(url, 'http://box.test/upload/files/content');
    fields = [...options.body.keys()];
    return Response.json({ entries: [{ id: '456' }] });
  });
  assert.equal(await client.uploadFile('123', 'receipt.json', '{}'), '456');
  assert.deepEqual(fields, ['attributes', 'file']);
});
