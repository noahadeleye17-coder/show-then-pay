import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeChecks, checkCsv } from '../server/checks.js';
import { initialLedger, lockDeal, prepareSettlement, applySettlement } from '../server/ledger.js';

const checks = normalizeChecks({ columns: ['name', 'email'], minRows: 2, maxRows: 4, uniqueEmails: true, validEmails: true });
const good = 'name,email\nAda,ada@example.com\nLin,lin@example.com\n';
const bad = 'name,email\nAda,ada@example.com\nLin,ada@example.com\n';

test('checks a CSV and handles quoted fields', () => {
  const result = checkCsv('name,email\n"Ada, A",ada@example.com\nLin,lin@example.com\n', checks);
  assert.equal(result.passed, true);
  assert.equal(result.rowCount, 2);
});
test('reports duplicates, invalid emails, missing columns and row limits', () => {
  assert.equal(checkCsv(bad, checks).passed, false);
  assert.equal(checkCsv('name,email\nAda,wrong\n', checks).passed, false);
  assert.equal(checkCsv('name\nAda\nLin\n', checks).passed, false);
  assert.equal(checkCsv('name,email\nAda,ada@example.com,extra\n', checks).passed, false);
});
test('locks, releases and prevents a second settlement', () => {
  const ledger = initialLedger();
  const deal = lockDeal(ledger, { title: 'List', amount: 120, checks });
  assert.equal(ledger.buyer, 880);
  const receipt = prepareSettlement(ledger, deal.id, good, 'demo:passing');
  applySettlement(ledger, receipt, 'local ledger');
  assert.equal(ledger.worker, 120);
  assert.equal(deal.status, 'released');
  assert.throws(() => applySettlement(ledger, receipt, 'local ledger'));
});
test('refunds failed deliveries and preserves total credits', () => {
  const ledger = initialLedger();
  const deal = lockDeal(ledger, { title: 'List', amount: 250, checks });
  const receipt = prepareSettlement(ledger, deal.id, bad, 'demo:failing');
  applySettlement(ledger, receipt, 'local ledger');
  assert.equal(ledger.buyer, 1000);
  assert.equal(ledger.worker, 0);
  assert.equal(deal.status, 'refunded');
});
test('rejects invalid deal amounts and row ranges', () => {
  assert.throws(() => lockDeal(initialLedger(), { title: 'List', amount: 1001, checks }));
  assert.throws(() => normalizeChecks({ minRows: 5, maxRows: 2 }));
});
