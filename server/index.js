import express from 'express';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { initialLedger, createDealDraft, approveDeal } from './ledger.js';
import { inferRules, parseSampleCsv } from './rules.js';
import { buildTamperDemo } from './tamper.js';
import { boxConfigured, createBoxClient } from './box.js';
import { addDemoDelivery, deliverToBox, demoClient, hasNewDelivery, runAgentCycle } from './agent.js';
import { buildSample } from './samples.js';
import { LimitError, VisitorStore, visitorKey } from './visitors.js';
import { BoxBudget, clientIp, requestLimiter } from './limits.js';

const number = (name, fallback) => Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback;
const DEALS_PER_VISITOR = number('DEALS_PER_VISITOR', 30);
const BOX_SENDS_PER_VISITOR = number('BOX_SENDS_PER_VISITOR', 20);
const MAX_ROWS = 100;

const dataDir = resolve(process.env.DATA_DIR || 'data');
await mkdir(dataDir, { recursive: true });
const store = await new VisitorStore(join(dataDir, 'visitors'), { maxVisitors: number('MAX_VISITORS', 400) }).load();
const budget = await new BoxBudget(join(dataDir, 'box-usage.json'), { perDay: number('BOX_SENDS_PER_DAY', 200), perAddress: number('BOX_SENDS_PER_ADDRESS', 40) }).load();
const limitRequests = requestLimiter(number('CHANGES_PER_MINUTE', 60));

const boxMode = boxConfigured();
const box = boxMode ? createBoxClient() : null;
const inboxId = boxMode ? process.env.BOX_INBOX_FOLDER_ID : 'inbox';
const receiptsId = boxMode ? process.env.BOX_RECEIPTS_FOLDER_ID : 'receipts';

const activity = new Map();
let polling = false;
let pollRequested = false;
let quickPoll = null;

// Opening the workspace wakes the Box connection in the background, so it is ready by the time a file is sent.
let lastWarm = 0;
async function warmBox() {
  if (!boxMode || Date.now() - lastWarm < 5 * 60 * 1000) return;
  lastWarm = Date.now();
  for (let attempt = 0; attempt < 4; attempt++) {
    try { await box.listFolder(inboxId); return; }
    catch (error) { console.error(`Box is not ready: ${error.message}`); }
  }
  lastWarm = 0;
}

// One folder listing serves every workspace, so more visitors do not mean more Box requests.
async function pollAgent() {
  if (polling) { pollRequested = true; return; }
  const waiting = store.waiting();
  if (!waiting.length) return;
  polling = true;
  try {
    const inbox = boxMode ? await box.listFolder(inboxId) : null;
    for (const [key, visitor] of waiting) {
      if (!hasNewDelivery(visitor.ledger, inbox ?? visitor.ledger.demoFiles.inbox)) continue;
      await store.change(key, next => runAgentCycle(next, boxMode ? { ...box, listFolder: id => id === inboxId ? inbox : box.listFolder(id) } : demoClient(next), {
        inboxId, receiptsId,
        onPhase: (id, phase) => phase ? activity.set(id, phase) : activity.delete(id),
      })).catch(error => console.error(`Agent cycle failed: ${error.message}`));
    }
  } catch (error) { console.error(`Inbox check failed: ${error.message}`); }
  finally {
    activity.clear();
    polling = false;
    if (pollRequested) { pollRequested = false; setImmediate(pollAgent); }
    else if (!quickPoll && store.waiting().some(([, visitor]) => visitor.ledger.deals.some(isChecking))) {
      quickPoll = setTimeout(() => { quickPoll = null; pollAgent(); }, 2000);
    }
  }
}
const isChecking = deal => Boolean(deal.status === 'locked' && deal.sentAt && Date.now() - Date.parse(deal.sentAt) < 60000);
const pollInterval = Math.max(5000, Number(process.env.POLL_INTERVAL_MS) || 15000);
setInterval(pollAgent, pollInterval).unref();

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
  next();
});
app.use('/api', express.json({ limit: '32kb' }), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  req.visitor = visitorKey(req, res);
  if (req.method !== 'GET') limitRequests(clientIp(req) ?? req.visitor);
  next();
});
const route = handler => async (req, res) => {
  try { await handler(req, res); }
  catch (error) { res.status(error.status ?? 400).json({ error: error.message }); }
};

app.get('/api/state', (req, res) => {
  warmBox();
  const ledger = store.read(req.visitor);
  res.json({
    buyer: ledger.buyer, worker: ledger.worker, mode: boxMode ? 'box' : 'demo',
    sendsLeft: boxMode ? Math.max(0, BOX_SENDS_PER_VISITOR - store.usage(req.visitor).sends) : null,
    deals: ledger.deals.map(deal => ({
      ...deal, checking: isChecking(deal),
      ...(activity.has(deal.id) ? { watch: { state: activity.get(deal.id) } } : {}),
    })),
  });
});
app.post('/api/rules/parse', route((req, res) => { res.json(parseSampleCsv(req.body?.sampleCsv)); }));
app.post('/api/rules/infer', route((req, res) => { res.json(inferRules(req.body?.sampleCsv, req.body?.labels, { minContacts: req.body?.minContacts })); }));
app.post('/api/deals', route(async (req, res) => {
  if (Number(req.body?.minContacts) > MAX_ROWS) throw new Error(`This demo supports a minimum of up to ${MAX_ROWS} rows.`);
  const deal = await store.change(req.visitor, (next, usage) => {
    if (usage.deals >= DEALS_PER_VISITOR) throw new LimitError(`This demo allows ${DEALS_PER_VISITOR} deals a day.`);
    const created = createDealDraft(next, req.body ?? {});
    usage.deals++;
    return created;
  }, { create: true });
  res.status(201).json(deal);
}));
app.post('/api/deals/:id/approve', route(async (req, res) => {
  res.json(await store.change(req.visitor, next => approveDeal(next, req.params.id, req.body?.role)));
}));
app.post('/api/deals/:id/send', route(async (req, res) => {
  await store.change(req.visitor, async (next, usage) => {
    const deal = next.deals.find(item => item.id === req.params.id && item.status === 'locked');
    if (!deal) throw new Error('This deal is not awaiting delivery.');
    if (isChecking(deal)) throw new Error('The last file is still being checked.');
    const csv = buildSample(deal, req.body?.sample);
    if (boxMode) {
      if (usage.sends >= BOX_SENDS_PER_VISITOR) throw new LimitError(`This demo allows ${BOX_SENDS_PER_VISITOR} Box deliveries a day for each visitor.`);
      await budget.take(clientIp(req));
      try { await deliverToBox(box, inboxId, deal, csv); }
      catch (error) {
        console.error(`Box delivery failed: ${error.message}`);
        throw new LimitError('Box did not accept the file. Try again in a moment.', 502);
      }
      usage.sends++;
    } else addDemoDelivery(next, deal.id, req.body.sample, csv);
    deal.sentAt = new Date().toISOString();
  });
  res.json({ ok: true });
  setImmediate(pollAgent);
}));
let tamperDemo;
app.get('/api/tamper-demo', route(async (_req, res) => { res.json(await (tamperDemo ??= buildTamperDemo())); }));
app.post('/api/reset', route(async (req, res) => {
  if (store.visitors.has(req.visitor)) await store.change(req.visitor, next => {
    for (const key of Object.keys(next)) delete next[key];
    Object.assign(next, initialLedger());
  });
  res.json({ ok: true });
}));
app.get('/api/deals/:id/receipt', (req, res) => {
  const deal = store.read(req.visitor).deals.find(item => item.id === req.params.id);
  if (!deal?.receipt) return res.status(404).json({ error: 'Receipt not found.' });
  res.attachment(deal.receiptFile || `receipt-${deal.id}.json`).json(deal.receipt);
});
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));
app.use('/api', (error, _req, res, _next) => {
  const status = error.status ?? 500;
  if (status >= 500 && !(error instanceof LimitError)) console.error(error);
  res.status(status).json({ error: error instanceof LimitError ? error.message : status === 413 ? 'That sample is too large. Keep it under 32 KB.' : status < 500 ? 'The request could not be read.' : 'Something went wrong. Try again.' });
});

if (process.env.NODE_ENV === 'production') {
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, '0.0.0.0', () => console.log(`Azukari listening on http://localhost:${server.address().port} (${boxMode ? 'Box' : 'local demo'} mode)`));
