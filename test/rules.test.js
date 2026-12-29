import test from 'node:test';
import assert from 'node:assert/strict';
import { inferRules, evaluateRules, parseSampleCsv, defaultSampleCsv, defaultSampleLabels } from '../server/rules.js';
import { initialLedger, createDealDraft, approveDeal } from '../server/ledger.js';

test('infers required fields, email format, uniqueness and domain rules with plain explanations', () => {
  const { rules, explanations, unexplainedBadRows } = inferRules(defaultSampleCsv, defaultSampleLabels);
  assert.deepEqual(rules.requiredColumns, ['name', 'email']);
  assert.equal(rules.emailFormat, true);
  assert.equal(rules.uniqueEmails, true);
  assert.deepEqual(rules.allowedDomains, ['acme.com', 'partner.org']);
  assert.deepEqual(rules.blockedDomains, []);
  assert.deepEqual(unexplainedBadRows, []);
  assert.equal(explanations.length, 4);
  assert.match(explanations[0].detail, /Bad example row 8 leaves "email" blank/);
  assert.match(explanations[1].detail, /not-an-email/);
  assert.match(explanations[2].detail, /repeats an email/);
  assert.match(explanations[3].detail, /spam\.example/);
});

test('flags bad examples that the inferred rules do not explain', () => {
  const sample = 'name,email\nAda,ada@acme.com\nLin,lin@acme.com\nMystery,mystery@acme.com\n';
  const { unexplainedBadRows } = inferRules(sample, ['good', 'good', 'bad']);
  assert.equal(unexplainedBadRows.length, 1);
  assert.equal(unexplainedBadRows[0].row, 4);
  assert.match(unexplainedBadRows[0].message, /examples do not explain this rejection/i);
});

test('infers blocked domains when good examples span more than two domains', () => {
  const sample = 'name,email\nA,a@one.com\nB,b@two.com\nC,c@three.com\nD,d@bad.example\n';
  const { rules, explanations } = inferRules(sample, ['good', 'good', 'good', 'bad']);
  assert.deepEqual(rules.blockedDomains, ['bad.example']);
  assert.deepEqual(rules.allowedDomains, []);
  assert.match(explanations.find(item => item.rule === 'blockedDomains').title, /Blocked email domains: bad\.example/);
});

test('evaluates deliveries with row-level fix list issues', () => {
  const { rules } = inferRules(defaultSampleCsv, defaultSampleLabels);
  const passing = evaluateRules('name,email\nAda,ada@acme.com\nLin,lin@partner.org\n', rules);
  assert.equal(passing.passed, true);
  assert.equal(passing.checks.every(check => check.passed), true);
  const failing = evaluateRules('name,email\nAda,ada@acme.com\nLin,ada@acme.com\nSam,not-an-email\nOut,out@spam.example\nMissing,\n', rules);
  assert.equal(failing.passed, false);
  const rulesHit = new Set(failing.issues.map(issue => issue.rule));
  assert.equal(rulesHit.has('Unique emails'), true);
  assert.equal(rulesHit.has('Email format'), true);
  assert.equal(rulesHit.has('Allowed domains'), true);
  assert.equal(rulesHit.has('Required fields'), true);
  assert.equal(failing.issues.find(issue => issue.rule === 'Unique emails').row, 3);
  assert.equal(failing.issues.find(issue => issue.rule === 'Allowed domains').column, 'email');
});

test('rejects malformed sample teaching input and requires both labels', () => {
  assert.throws(() => parseSampleCsv('name,email\nAda,ada@acme.com,extra\n'), /could not be parsed/);
  assert.throws(() => inferRules('name,email\nAda,ada@acme.com\n', ['good']), /good and one bad/);
  assert.throws(() => inferRules(defaultSampleCsv, ['good']), /Mark every sample row/);
});

test('draft deals do not lock credits until both sides approve', () => {
  const ledger = initialLedger();
  const deal = createDealDraft(ledger, { title: 'List', amount: 120, sampleCsv: defaultSampleCsv, labels: defaultSampleLabels });
  assert.equal(deal.status, 'draft');
  assert.deepEqual(deal.approvals, { buyer: false, worker: false });
  assert.equal(ledger.buyer, 1000);
  approveDeal(ledger, deal.id, 'buyer');
  assert.equal(deal.status, 'draft');
  assert.equal(ledger.buyer, 1000);
  approveDeal(ledger, deal.id, 'worker');
  assert.equal(deal.status, 'locked');
  assert.equal(ledger.buyer, 880);
  assert.throws(() => approveDeal(ledger, deal.id, 'buyer'), /not awaiting approval/);
});
