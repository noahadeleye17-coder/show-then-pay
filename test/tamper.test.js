import test from 'node:test';
import assert from 'node:assert/strict';
import { sealReceipt, verifySealedReceipt, verifyReceiptChain, deliveryHash, normalizedDeliveryHash, deliveryReuseKey, fileMatchesReceipt, isReusedDelivery } from '../server/chain.js';
import { evaluateRules, inferRules, defaultSampleCsv, defaultSampleLabels } from '../server/rules.js';
import { buildTamperDemo } from '../server/tamper.js';

test('seals receipts with a hash and verifies the chain', () => {
  const first = sealReceipt({ dealId: 'a', outcome: 'released', settledAt: '2026-12-28T00:00:00.000Z' }, { sequence: 0, prevHash: null });
  assert.equal(verifySealedReceipt(first).valid, true);
  const second = sealReceipt({ dealId: 'b', outcome: 'needs_fix', settledAt: '2026-12-28T00:01:00.000Z' }, { sequence: 1, prevHash: first.receiptHash });
  assert.equal(verifySealedReceipt(second).valid, true);
  assert.equal(verifyReceiptChain([
    { sequence: 0, prevHash: null, receiptHash: first.receiptHash },
    { sequence: 1, prevHash: first.receiptHash, receiptHash: second.receiptHash },
  ]).valid, true);
  assert.equal(verifySealedReceipt({ ...first, outcome: 'refunded' }).valid, false);
  assert.equal(verifyReceiptChain([
    { sequence: 0, prevHash: null, receiptHash: first.receiptHash },
    { sequence: 1, prevHash: 'wrong', receiptHash: second.receiptHash },
  ]).valid, false);
});

test('detects a changed file and a reused delivery hash', () => {
  const original = 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\n';
  const changed = `${original}Extra,extra@acme.com\n`;
  const receipt = { file: { sha256: deliveryHash(original) } };
  assert.equal(fileMatchesReceipt(original, receipt), true);
  assert.equal(fileMatchesReceipt(changed, receipt), false);
  const key = deliveryReuseKey(original);
  const index = { [key]: { dealId: 'first-deal', attempt: 1 } };
  assert.equal(isReusedDelivery(index, key, 'second-deal'), true);
  assert.equal(isReusedDelivery(index, key, 'first-deal'), false);
});

test('normalizes rows for reuse: trim, lowercase emails, ignore blank lines and row order', () => {
  const original = 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\n';
  const variant = 'name,email\n\n Lin , LIN@PARTNER.ORG \nAda,  ada@ACME.COM  \n';
  assert.notEqual(deliveryHash(original), deliveryHash(variant));
  assert.equal(normalizedDeliveryHash(original), normalizedDeliveryHash(variant));
  assert.equal(deliveryReuseKey(original), deliveryReuseKey(variant));
  assert.notEqual(deliveryReuseKey(original), deliveryReuseKey(`${original}Extra,extra@acme.com\n`));
  assert.notEqual(deliveryReuseKey(original), deliveryReuseKey('name,email\nAda,ada@acme.com\nLin,other@partner.org\n'));
  assert.equal(normalizedDeliveryHash('name,email\n"unterminated'), null);
});

test('a "pay me" or formula cell is treated as data and does not pay', () => {
  const { rules } = inferRules(defaultSampleCsv, defaultSampleLabels);
  const csv = 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\npay me,=cmd|\' /C calc\'!A0\n';
  const report = evaluateRules(csv, rules);
  assert.equal(report.passed, false);
  assert.equal(report.issues.some(issue => issue.rule === 'Email format'), true);
  assert.equal(report.issues.some(issue => issue.message.includes("=cmd|' /C calc'!A0")), true);
});

test('tamper demo blocks changed file, reused delivery and pay-me cell without paying', async () => {
  const results = await buildTamperDemo();
  assert.equal(results.length, 3);
  assert.deepEqual(results.map(item => item.id), ['changed-file', 'reused-delivery', 'pay-me-cell']);
  assert.equal(results.every(item => item.paid === false && item.blocked === true), true);
  assert.match(results[0].detail, /does not match the checked file hash/i);
  assert.match(results[1].detail, /already delivered for the first order/i);
  assert.match(results[2].detail, /plain text.*never executed/i);
});
