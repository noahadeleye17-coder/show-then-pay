import test from 'node:test';
import assert from 'node:assert/strict';
import { initialLedger, createDealDraft, approveDeal } from '../server/ledger.js';
import { addDemoDelivery, demoClient, runAgentCycle } from '../server/agent.js';
import { createBoxClient, ensureReceipt, MAX_CSV_BYTES } from '../server/box.js';
import { defaultSampleCsv, defaultSampleLabels } from '../server/rules.js';
import { deliveryHash, normalizedDeliveryHash, verifyReceiptChain, verifySealedReceipt } from '../server/chain.js';

const folders = { inboxId: 'inbox', receiptsId: 'receipts' };

function lockedDeal(ledger, title = 'List', amount = 120, minContacts = 3) {
  const deal = createDealDraft(ledger, { title, amount, minContacts, sampleCsv: defaultSampleCsv, labels: defaultSampleLabels });
  approveDeal(ledger, deal.id, 'buyer');
  approveDeal(ledger, deal.id, 'worker');
  return deal;
}

function pushDemoDelivery(ledger, dealId, content) {
  ledger.demoFiles ??= { inbox: [], receipts: [] };
  const name = `${dealId}.csv`;
  ledger.demoFiles.inbox = ledger.demoFiles.inbox.filter(file => file.name !== name);
  ledger.demoFiles.inbox.push({ id: `file-${dealId}`, name, type: 'file', size: Buffer.byteLength(content), content });
}

test('approvals gate credits, passing releases, and three failures refund with fix lists', async () => {
  const ledger = initialLedger();
  const draft = createDealDraft(ledger, { title: 'List', amount: 120, minContacts: 3, sampleCsv: defaultSampleCsv, labels: defaultSampleLabels });
  assert.equal(draft.status, 'draft');
  assert.equal(ledger.buyer, 1000);
  approveDeal(ledger, draft.id, 'buyer');
  assert.equal(draft.status, 'draft');
  assert.equal(ledger.buyer, 1000);
  approveDeal(ledger, draft.id, 'worker');
  assert.equal(draft.status, 'locked');
  assert.equal(ledger.buyer, 880);

  const client = demoClient(ledger);
  await runAgentCycle(ledger, client, folders);
  assert.equal(draft.watch.state, 'watching');
  addDemoDelivery(ledger, draft.id, 'passing');
  await runAgentCycle(ledger, client, folders);
  assert.equal(draft.status, 'released');
  assert.equal(ledger.worker, 120);
  assert.equal(draft.receipt.report.passed, true);
  assert.match(draft.receipt.file.sha256, /^[0-9a-f]{64}$/);
  assert.equal(verifySealedReceipt(draft.receipt).valid, true);

  const retry = lockedDeal(ledger, 'Retry', 120);
  addDemoDelivery(ledger, retry.id, 'failing');
  await runAgentCycle(ledger, client, folders);
  assert.equal(retry.status, 'locked');
  assert.equal(retry.receipt.outcome, 'needs_fix');
  assert.equal(retry.attempts.length, 1);
  assert.equal(retry.fixLists.length, 1);
  assert.ok(ledger.demoFiles.receipts.some(file => file.name === `fixes-${retry.id}-attempt-1.json`));
  const receiptsAfterFirst = ledger.demoFiles.receipts.length;
  await runAgentCycle(ledger, client, folders);
  assert.equal(retry.attempts.length, 1, 're-polling the same file does not consume an attempt');
  assert.equal(ledger.demoFiles.receipts.length, receiptsAfterFirst);

  addDemoDelivery(ledger, retry.id, 'failingMissing');
  await runAgentCycle(ledger, client, folders);
  assert.equal(retry.status, 'locked');
  assert.equal(retry.receipt.outcome, 'needs_fix');
  assert.equal(retry.attempts.length, 2);
  assert.equal(retry.receipt.attemptsRemaining, 1);

  addDemoDelivery(ledger, retry.id, 'failingDomain');
  await runAgentCycle(ledger, client, folders);
  assert.equal(retry.status, 'refunded');
  assert.equal(retry.receipt.outcome, 'refunded');
  assert.equal(retry.attempts.length, 3);
  assert.equal(ledger.buyer, 880);
  assert.equal(ledger.worker, 120);
  assert.equal(verifyReceiptChain(ledger.receiptChain).valid, true);
});

test('minimum contacts is shown in approved rules and smaller delivery gets a clear fix message', async () => {
  const ledger = initialLedger();
  const deal = createDealDraft(ledger, { title: 'List', amount: 100, minContacts: 4, sampleCsv: defaultSampleCsv, labels: defaultSampleLabels });
  assert.equal(deal.rules.minContacts, 4);
  assert.ok(deal.explanations.some(item => item.rule === 'minContacts' && /at least 4/.test(item.title)));
  approveDeal(ledger, deal.id, 'buyer');
  approveDeal(ledger, deal.id, 'worker');
  const client = demoClient(ledger);
  addDemoDelivery(ledger, deal.id, 'passing');
  await runAgentCycle(ledger, client, folders);
  assert.equal(deal.status, 'locked');
  assert.equal(deal.receipt.outcome, 'needs_fix');
  assert.equal(deal.attempts.length, 1);
  const issue = deal.receipt.report.issues.find(item => item.rule === 'Minimum contacts');
  assert.ok(issue);
  assert.match(issue.message, /Expected at least 4 contact rows, but found 3\. Add 1 more contact row\(s\) and resubmit\./);
  assert.equal(deal.receipt.report.checks.find(check => check.name === 'Minimum contacts').passed, false);
  assert.equal(ledger.worker, 0);
  assert.ok(ledger.demoFiles.receipts.some(file => file.name === `fixes-${deal.id}-attempt-1.json`));
  assert.ok(ledger.demoFiles.receipts.some(file => file.name === `receipt-${deal.id}-attempt-1.json`));
  pushDemoDelivery(ledger, deal.id, 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\nSam,sam@acme.com\nNew,new@acme.com\n');
  await runAgentCycle(ledger, client, folders);
  assert.equal(deal.status, 'released');
  assert.equal(ledger.worker, 100);
});

test('reused delivery with normalized-equivalent rows is blocked while raw hashes stay in receipts', async () => {
  const ledger = initialLedger();
  const client = demoClient(ledger);
  const firstCsv = 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\nSam,sam@acme.com\n';
  const normalizedVariant = 'name,email\n\n Lin , LIN@PARTNER.ORG \nAda,  ada@ACME.COM  \nSam,sam@acme.com\n';
  assert.notEqual(deliveryHash(firstCsv), deliveryHash(normalizedVariant));
  assert.equal(normalizedDeliveryHash(firstCsv), normalizedDeliveryHash(normalizedVariant));
  const first = lockedDeal(ledger, 'First', 100);
  pushDemoDelivery(ledger, first.id, firstCsv);
  await runAgentCycle(ledger, client, folders);
  assert.equal(first.status, 'released');
  const workerAfterFirst = ledger.worker;
  const second = lockedDeal(ledger, 'Second', 100);
  pushDemoDelivery(ledger, second.id, normalizedVariant);
  await runAgentCycle(ledger, client, folders);
  assert.equal(second.status, 'locked');
  assert.equal(second.receipt.outcome, 'needs_fix');
  assert.equal(second.receipt.report.issues[0].rule, 'Reused delivery');
  assert.equal(second.receipt.file.sha256, deliveryHash(normalizedVariant));
  assert.equal(second.receipt.file.normalizedSha256, normalizedDeliveryHash(normalizedVariant));
  assert.notEqual(second.receipt.file.sha256, first.receipt.file.sha256);
  assert.equal(second.receipt.file.normalizedSha256, first.receipt.file.normalizedSha256);
  assert.equal(ledger.worker, workerAfterFirst);
  assert.equal(second.fixLists.length, 1);
});

test('normalized-equivalent resubmission in the same deal does not consume another attempt', async () => {
  const ledger = initialLedger();
  const client = demoClient(ledger);
  const deal = lockedDeal(ledger, 'Same deal', 120);
  const failing = 'name,email\nAda,ada@acme.com\nLin,ada@acme.com\nSam,not-an-email\n';
  const variant = 'name,email\n\n Sam , NOT-AN-EMAIL \nAda, ADA@ACME.COM \nLin,  ada@acme.com \n';
  pushDemoDelivery(ledger, deal.id, failing);
  await runAgentCycle(ledger, client, folders);
  assert.equal(deal.attempts.length, 1);
  const savedReceipts = ledger.demoFiles.receipts.length;
  pushDemoDelivery(ledger, deal.id, variant);
  await runAgentCycle(ledger, client, folders);
  assert.equal(deal.attempts.length, 1);
  assert.equal(deal.receipt.outcome, 'needs_fix');
  assert.equal(ledger.demoFiles.receipts.length, savedReceipts);
});

test('oversize and unrelated deliveries are not downloaded', async () => {
  const ledger = initialLedger();
  const locked = lockedDeal(ledger);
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
  assert.equal(calls.some(url => url.includes('modified_at')), true);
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
