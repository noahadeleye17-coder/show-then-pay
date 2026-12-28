import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const directory = await mkdtemp(join(tmpdir(), 'show-then-pay-smoke-'));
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
const base = `http://127.0.0.1:${port}`;
async function request(path, body) {
  const response = await fetch(`${base}${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.ok, true, `${path}: ${response.status}`);
  return response.json();
}
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited: ${output}`);
    try { await request('/api/state'); ready = true; break; }
    catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  if (!ready) throw new Error(`Server did not start: ${output}`);
  const page = await fetch(base);
  assert.equal(page.ok, true);
  assert.match(await page.text(), /Show, Then Pay/);
  const payload = { title: 'Smoke test', amount: 120, checks: { columns: ['name', 'email'], minRows: 2, maxRows: 10, uniqueEmails: true, validEmails: true } };
  const first = await request('/api/deals', payload);
  await request('/api/demo/deliver', { dealId: first.id, sample: 'passing' });
  async function waitFor(id, status) {
    for (let i = 0; i < 120; i++) {
      const deal = (await request('/api/state')).deals.find(item => item.id === id);
      if (deal?.status === status) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Deal did not become ${status}.`);
  }
  await waitFor(first.id, 'released');
  const second = await request('/api/deals', payload);
  await request('/api/demo/deliver', { dealId: second.id, sample: 'failing' });
  await waitFor(second.id, 'refunded');
  const state = await request('/api/state');
  assert.equal(state.buyer, 880);
  assert.equal(state.worker, 120);
  assert.equal((await request(`/api/deals/${first.id}/receipt`)).outcome, 'released');
  console.log('Production smoke test passed: release, refund, balances, receipt and page.');
} finally {
  if (child.exitCode === null) {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
  }
  await rm(directory, { recursive: true, force: true });
}
