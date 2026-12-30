import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { defaultSampleCsv, defaultSampleLabels } from '../server/rules.js';

const directory = await mkdtemp(join(tmpdir(), 'azukari-smoke-'));
const port = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const chosen = probe.address().port;
    probe.close(() => resolve(chosen));
  });
});
const child = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port), DATA_DIR: directory, BOX_GATEWAY_URL: '', BOX_INBOX_FOLDER_ID: '', BOX_RECEIPTS_FOLDER_ID: '', POLL_INTERVAL_MS: '5000' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', chunk => { output += chunk; });
child.stderr.on('data', chunk => { output += chunk; });
const base = `http://localhost:${port}`;
let cookie = '';
async function request(path, body) {
  const response = await fetch(`${base}${path}`, body === undefined ? { headers: { cookie } } : {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body),
  });
  cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const text = await response.text();
  assert.equal(response.ok, true, `${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
async function waitForDeal(id, predicate, message) {
  for (let i = 0; i < 160; i++) {
    const state = await request('/api/state');
    const deal = state.deals.find(item => item.id === id);
    if (deal && predicate(deal, state)) return { deal, state };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message);
}
try {
  let ready = false;
  let lastError;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited: ${output}`);
    try { await request('/api/state'); ready = true; break; }
    catch (error) { lastError = error; await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  if (!ready) throw new Error(`Server did not start: ${output} last=${lastError?.stack}`);
  const page = await fetch(base);
  assert.equal(page.ok, true);
  const pageText = await page.text();
  assert.match(pageText, /Azukari/);

  const parsed = await request('/api/rules/parse', { sampleCsv: defaultSampleCsv });
  assert.deepEqual(parsed.headers, ['name', 'email']);
  const inferred = await request('/api/rules/infer', { sampleCsv: defaultSampleCsv, labels: defaultSampleLabels, minContacts: 3 });
  assert.equal(inferred.rules.minContacts, 3);
  assert.equal(inferred.rules.emailFormat, true);
  assert.equal(inferred.rules.uniqueEmails, true);
  assert.deepEqual(inferred.rules.allowedDomains, ['acme.com', 'partner.org']);
  assert.equal(inferred.unexplainedBadRows.length, 0);
  assert.equal(inferred.explanations.some(item => item.rule === 'minContacts'), true);

  const payload = { title: 'Contact list delivery', amount: 120, minContacts: 3, sampleCsv: defaultSampleCsv, labels: defaultSampleLabels };
  const first = await request('/api/deals', payload);
  assert.equal(first.status, 'draft');
  await request(`/api/deals/${first.id}/approve`, { role: 'buyer' });
  let state = await request('/api/state');
  assert.equal(state.buyer, 1000);
  assert.equal(state.deals.find(deal => deal.id === first.id).status, 'draft');
  await request(`/api/deals/${first.id}/approve`, { role: 'worker' });
  state = await request('/api/state');
  assert.equal(state.buyer, 880);
  await request(`/api/deals/${first.id}/send`, { sample: 'passing' });
  let result = await waitForDeal(first.id, deal => deal.status === 'released', 'Deal did not release.');
  assert.equal(result.state.worker, 120);
  assert.equal(result.deal.receipt.report.passed, true);
  assert.match(result.deal.receipt.receiptHash, /^[0-9a-f]{64}$/);
  assert.equal((await request(`/api/deals/${first.id}/receipt`)).outcome, 'released');

  const second = await request('/api/deals', { ...payload, title: 'Fix and resubmit delivery' });
  await request(`/api/deals/${second.id}/approve`, { role: 'buyer' });
  await request(`/api/deals/${second.id}/approve`, { role: 'worker' });
  const failingSamples = ['failing', 'failingMissing', 'failingDomain'];
  for (let attempt = 1; attempt <= 3; attempt++) {
    await request(`/api/deals/${second.id}/send`, { sample: failingSamples[attempt - 1] });
    const expectedOutcome = attempt < 3 ? 'needs_fix' : 'refunded';
    result = await waitForDeal(second.id, deal => deal.attempts?.length === attempt && deal.receipt?.outcome === expectedOutcome, `Attempt ${attempt} did not settle.`);
    if (attempt < 3) {
      assert.equal(result.deal.status, 'locked');
      assert.equal(result.deal.receipt.attemptsRemaining, 3 - attempt);
      assert.equal(result.deal.fixLists.length, attempt);
    }
  }
  assert.equal(result.deal.status, 'refunded');
  assert.equal(result.deal.attempts.length, 3);
  assert.equal(result.state.buyer, 880);
  assert.equal(result.state.worker, 120);
  assert.equal(result.deal.receipt.prevHash, result.deal.receipts[1].receiptHash);
  assert.equal(result.deal.receipts[1].prevHash, result.deal.receipts[0].receiptHash);
  assert.equal(result.deal.receipts[0].prevHash, result.state.deals.find(deal => deal.id === first.id).receipt.receiptHash);

  const firstVisitor = cookie;
  cookie = '';
  const other = await request('/api/state');
  assert.notEqual(cookie, firstVisitor);
  assert.equal(other.buyer, 1000);
  assert.equal(other.deals.length, 0);
  assert.equal((await fetch(`${base}/api/deals/${first.id}/receipt`, { headers: { cookie } })).status, 404);
  await request('/api/reset', {});
  const third = await request('/api/deals', payload);
  await request(`/api/deals/${third.id}/approve`, { role: 'buyer' });
  await request(`/api/deals/${third.id}/approve`, { role: 'worker' });
  await request(`/api/deals/${third.id}/send`, { sample: 'passing' });
  await waitForDeal(third.id, deal => deal.status === 'released', 'A second visitor could not finish a deal.');
  cookie = firstVisitor;
  assert.equal((await request('/api/state')).deals.length, 2);

  const tamper = await request('/api/tamper-demo');
  assert.equal(tamper.length, 3);
  assert.equal(tamper.every(item => item.paid === false && item.blocked === true), true);
  console.log('Production smoke test passed: teach, approvals, fix/retry, refund, receipt chain, separate visitors, tamper demo and page.');
} finally {
  if (child.exitCode === null) {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
  }
  await rm(directory, { recursive: true, force: true });
}