import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSample, sampleKinds } from '../server/samples.js';
import { evaluateRules, inferRules, defaultSampleCsv, defaultSampleLabels } from '../server/rules.js';
import { BoxBudget, clientIp, requestLimiter } from '../server/limits.js';
import { VisitorStore } from '../server/visitors.js';
import { createBoxClient } from '../server/box.js';
import { deliverToBox } from '../server/agent.js';

const dealFor = (csv, labels, minContacts) => ({ sample: { csv }, rules: inferRules(csv, labels, { minContacts }).rules });

test('samples follow the rules of each deal and never repeat', () => {
  const deal = dealFor(defaultSampleCsv, defaultSampleLabels, 12);
  assert.notEqual(buildSample(deal, 'passing'), buildSample(deal, 'passing'));
  for (const kind of sampleKinds) {
    const report = evaluateRules(buildSample(deal, kind), deal.rules);
    assert.equal(report.passed, kind === 'passing', kind);
  }
  assert.throws(() => buildSample(deal, 'constructor'), /Choose a sample/);
});

test('samples work without an email column and refuse a bad file the rules would accept', () => {
  const deal = dealFor('product,"price, USD"\nPen,2\nCup,\n', ['good', 'bad'], 1);
  assert.equal(evaluateRules(buildSample(deal, 'passing'), deal.rules).passed, true);
  assert.equal(evaluateRules(buildSample(deal, 'failingMissing'), deal.rules).passed, false);
  assert.throws(() => buildSample(deal, 'failingDomain'), /would accept/);
});

test('only public addresses are used for limits', () => {
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '1.1.1.1, 8.8.8.8' } }), '8.8.8.8');
  for (const value of ['10.0.0.4', '172.20.1.1', '127.0.0.1', 'fdaa::3', 'nonsense', '']) assert.equal(clientIp({ headers: { 'x-forwarded-for': value } }), null, value);
  const limit = requestLimiter(2);
  limit('a'); limit('a'); limit('b');
  assert.throws(() => limit('a'), /Too many/);
});

test('Box caps survive a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'azukari-budget-'));
  try {
    const path = join(dir, 'usage.json');
    const budget = await new BoxBudget(path, { perDay: 3, perAddress: 2 }).load();
    await budget.take('8.8.8.8'); await budget.take('8.8.8.8');
    await assert.rejects(budget.take('8.8.8.8'), /Your network/);
    await budget.take(null);
    const restarted = await new BoxBudget(path, { perDay: 3, perAddress: 2 }).load();
    await assert.rejects(restarted.take('9.9.9.9'), /Today/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('workspaces are capped, saved and rolled back when a change fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'azukari-visitors-'));
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  try {
    const store = await new VisitorStore(dir, { maxVisitors: 1 }).load();
    store.read(a);
    assert.equal(store.visitors.size, 0, 'reading does not create a workspace');
    await store.change(a, next => { next.buyer = 700; }, { create: true });
    await assert.rejects(store.change(a, next => { next.buyer = 1; throw new Error('no'); }), /no/);
    assert.equal(store.read(a).buyer, 700);
    assert.throws(() => store.change(b, () => {}, { create: true }), /full/);
    assert.equal((await new VisitorStore(dir).load()).read(a).buyer, 700);
    store.visitors.get(a).seen = 0;
    await store.change(b, () => {}, { create: true });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(await readdir(dir), [`${b}.json`]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('an expired Box login is retried, and other errors are not', async () => {
  let calls = 0;
  const expired = createBoxClient('http://box.test', async () => ++calls < 3 ? new Response('', { status: 500 }) : Response.json({ total_count: 0, entries: [] }), [1, 1, 1]);
  assert.deepEqual(await expired.listFolder('11'), []);
  assert.equal(calls, 3);
  calls = 0;
  const denied = createBoxClient('http://box.test', async () => { calls++; return new Response('', { status: 403 }); }, [1, 1, 1]);
  await assert.rejects(denied.listFolder('11'), /403/);
  assert.equal(calls, 1);
});

test('an upload that was saved but reported as failed becomes a new version', async () => {
  const deal = { id: 'deal' };
  let saved = false;
  await deliverToBox({
    async listFolder() { return saved ? [{ id: '7', name: 'deal.csv' }] : []; },
    async uploadFile() { saved = true; throw Object.assign(new Error('taken'), { boxStatus: 409 }); },
    async uploadVersion(id) { return id; },
  }, '11', deal, 'name\nAda\n');
  assert.equal(deal.boxFileId, '7');
});

// A small stand-in for the Box API behind the connector gateway.
function fakeBox() {
  const files = [];
  const calls = { list: 0, broken: false };
  const server = createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (calls.broken) return send(500, {});
    const url = new URL(req.url, 'http://box');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const list = /^\/2\.0\/folders\/(\d+)\/items$/.exec(url.pathname);
    if (list) {
      calls.list++;
      const entries = files.filter(file => file.parent === list[1]).map(({ content, parent, ...file }) => file);
      return send(200, { total_count: entries.length, entries: Number(url.searchParams.get('offset')) ? [] : entries });
    }
    const read = /^\/2\.0\/files\/(\d+)(\/content)?$/.exec(url.pathname);
    if (read) {
      const file = files.find(item => item.id === read[1]);
      return file ? send(200, read[2] ? file.content : { id: file.id, size: file.size }) : send(404, {});
    }
    const write = /^\/upload\/files\/(?:(\d+)\/)?content$/.exec(url.pathname);
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type'] } }).formData();
    const attributes = JSON.parse(form.get('attributes'));
    const content = await form.get('file').text();
    let file = files.find(item => write[1] ? item.id === write[1] : item.name === attributes.name && item.parent === attributes.parent.id);
    if (!write[1] && file) return send(409, { code: 'item_name_in_use' });
    if (!file) files.push(file = { id: String(1000 + files.length), type: 'file', name: attributes.name, parent: attributes.parent.id });
    Object.assign(file, { content, size: Buffer.byteLength(content), sha1: createHash('sha1').update(content).digest('hex') });
    return send(201, { entries: [{ id: file.id }] });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, files, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

test('two visitors send samples through Box, resubmit, get paid and hit their limit', { timeout: 60000 }, async () => {
  const box = await fakeBox();
  const dir = await mkdtemp(join(tmpdir(), 'azukari-box-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, NODE_ENV: 'production', PORT: '0', DATA_DIR: dir, BOX_GATEWAY_URL: box.url, BOX_INBOX_FOLDER_ID: '11', BOX_RECEIPTS_FOLDER_ID: '22', BOX_SENDS_PER_VISITOR: '2', BOX_RETRY_DELAYS_MS: '20', BOX_WAIT_MS: '1500' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    const port = await new Promise((resolve, reject) => {
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; const match = /localhost:(\d+)/.exec(output); if (match) resolve(match[1]); });
      child.once('exit', () => reject(new Error('Server exited.')));
    });
    const visitor = () => {
      let cookie = '';
      return async (path, body) => {
        const response = await fetch(`http://127.0.0.1:${port}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) } : { headers: { cookie } });
        cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        return { status: response.status, body: await response.json() };
      };
    };
    const lock = async ask => {
      const { body: deal } = await ask('/api/deals', { title: 'List', amount: 100, minContacts: 3, sampleCsv: defaultSampleCsv, labels: defaultSampleLabels });
      for (const role of ['buyer', 'worker']) await ask(`/api/deals/${deal.id}/approve`, { role });
      return deal.id;
    };
    const attempts = async (ask, id, count) => {
      for (let i = 0; i < 200; i++) {
        const deal = (await ask('/api/state')).body.deals.find(item => item.id === id);
        if (deal.attempts.length === count) return deal;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error('The delivery was not checked.');
    };
    const [one, two] = [visitor(), visitor()];
    const [first, second] = [await lock(one), await lock(two)];
    assert.equal((await two(`/api/deals/${first}/send`, { sample: 'passing' })).status, 400, 'visitors cannot touch each other’s deals');

    await one(`/api/deals/${first}/send`, { sample: 'failing' });
    let deal = await attempts(one, first, 1);
    assert.equal(deal.receipt.outcome, 'needs_fix');
    assert.equal(box.files.filter(file => file.name === `${first}.csv`).length, 1);
    await one(`/api/deals/${first}/send`, { sample: 'passing' });
    deal = await attempts(one, first, 2);
    assert.equal(deal.status, 'released');
    assert.equal(box.files.filter(file => file.name === `${first}.csv`).length, 1, 'a resubmission is a new version of the same file');
    assert.equal(box.files.filter(file => file.parent === '22' && file.name.includes(first)).length, 3);

    const third = await lock(one);
    const limited = await one(`/api/deals/${third}/send`, { sample: 'passing' });
    assert.equal(limited.status, 429);
    assert.match(limited.body.error, /2 Box deliveries a day/);

    box.calls.broken = true;
    assert.equal((await two(`/api/deals/${second}/send`, { sample: 'passing' })).status, 200, 'the file is queued while Box is down');
    const find = async () => { const { body } = await two('/api/state'); return { ...body, deal: body.deals.find(item => item.id === second) }; };
    const until = async check => { for (let i = 0; i < 200; i++) { const now = await find(); if (check(now)) return now; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error('Timed out.'); };
    let now = await until(item => item.boxWaking);
    assert.equal(now.deal.queued, true);
    assert.equal(now.deal.outbox, undefined);
    now = await until(item => !item.deal.queued);
    assert.match(now.deal.watch.message, /send it again/);
    assert.equal(now.sendsLeft, 2, 'a file Box never took is not counted');
    assert.equal((await two(`/api/deals/${second}/send`, { sample: 'passing' })).status, 200);
    await until(item => item.boxWaking);
    box.calls.broken = false;
    assert.equal((await attempts(two, second, 1)).status, 'released', 'the queued file goes in by itself once Box is back');
  } finally {
    child.removeAllListeners('exit');
    if (child.exitCode === null) { child.kill(); await new Promise(resolve => child.once('exit', resolve)); }
    box.server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
