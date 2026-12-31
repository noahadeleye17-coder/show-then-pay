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
import { fillFromVoice, voiceConfigured } from './voice.js';

const number = (name, fallback) => Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback;
const DEALS_PER_VISITOR = number('DEALS_PER_VISITOR', 30);
const BOX_SENDS_PER_VISITOR = number('BOX_SENDS_PER_VISITOR', 20);
const MAX_ROWS = 100;
const BOX_WAIT_MS = number('BOX_WAIT_MS', 180000);
const VOICE_FILLS_PER_VISITOR = number('VOICE_FILLS_PER_VISITOR', 15);
const VOICE_FILLS_PER_DAY = number('VOICE_FILLS_PER_DAY', 300);
const voiceMode = voiceConfigured();
const voiceDay = { day: '', count: 0 };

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

// The connector's Box login lasts about an hour. After it expires, requests fail for up to a minute or so while
// the gateway renews it. Opening the site starts that early, and files sent meanwhile wait in a queue.
let boxWaking = false;
let lastWarm = 0;
async function listInbox() {
  try {
    const files = await box.listFolder(inboxId);
    boxWaking = false;
    return files;
  } catch (error) {
    boxWaking = true;
    throw error;
  }
}
async function warmBox() {
  if (!boxMode || Date.now() - lastWarm < 5 * 60 * 1000) return;
  lastWarm = Date.now();
  while (Date.now() - lastWarm < BOX_WAIT_MS) {
    try { await listInbox(); return; }
    catch (error) {
      console.error(`Box is not ready: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
  lastWarm = 0;
}

// Puts one queued file in the Box Inbox. A file that has waited too long is dropped and not counted.
async function sendQueued(next, usage, boxReady) {
  for (const deal of next.deals.filter(item => item.outbox && item.status === 'locked')) {
    let failure = { boxStatus: 500 };
    if (boxReady) {
      try {
        await deliverToBox(box, inboxId, deal, deal.outbox.csv);
        delete deal.outbox;
        deal.sentAt = new Date().toISOString();
        continue;
      } catch (error) { failure = error; console.error(`Box delivery failed: ${error.message}`); }
    }
    const temporary = !failure.boxStatus || failure.boxStatus >= 500;
    if (temporary && Date.now() - Date.parse(deal.outbox.at) < BOX_WAIT_MS) continue;
    delete deal.outbox;
    usage.sends = Math.max(0, usage.sends - 1);
    deal.watch = { state: deal.attempts?.length ? 'needs_fix' : 'watching', message: 'Box did not accept that file, so it was not counted. Please send it again.' };
  }
}

// One folder listing serves every workspace, so more visitors do not mean more Box requests.
async function pollAgent() {
  if (polling) { pollRequested = true; return; }
  const waiting = store.waiting();
  if (!waiting.length) return;
  polling = true;
  try {
    const queued = waiting.filter(([, visitor]) => visitor.ledger.deals.some(deal => deal.outbox));
    let inbox = null;
    if (boxMode) {
      try { inbox = await listInbox(); }
      catch (error) { console.error(`Inbox check failed: ${error.message}`); }
      for (const [key] of queued) {
        await store.change(key, (next, usage) => sendQueued(next, usage, Boolean(inbox))).catch(error => console.error(`Queue failed: ${error.message}`));
      }
      if (!inbox) return;
      if (queued.length) inbox = await listInbox();
    }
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
const isChecking = deal => Boolean(deal.status === 'locked' && (deal.outbox || (deal.sentAt && Date.now() - Date.parse(deal.sentAt) < 60000)));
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
    boxWaking,
    voiceFill: voiceMode,
    fillsLeft: voiceMode ? Math.max(0, VOICE_FILLS_PER_VISITOR - (store.usage(req.visitor).fills ?? 0)) : null,
    deals: ledger.deals.map(({ outbox, ...deal }) => ({
      ...deal, queued: Boolean(outbox), checking: isChecking({ ...deal, outbox }),
      ...(activity.has(deal.id) ? { watch: { state: activity.get(deal.id) } } : {}),
    })),
  });
});
app.post('/api/rules/parse', route((req, res) => { res.json(parseSampleCsv(req.body?.sampleCsv)); }));
app.post('/api/rules/infer', route((req, res) => { res.json(inferRules(req.body?.sampleCsv, req.body?.labels, { minContacts: req.body?.minContacts })); }));
app.post('/api/rules/voice-fill', route(async (req, res) => {
  if (!voiceMode) throw new LimitError('Voice fill is not set up on this copy of Azukari, so fill the fields yourself.', 503);
  const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
  if (!transcript || transcript.length > 2000) throw new Error('Say or type what you want first, in under 2,000 characters.');
  const day = new Date().toISOString().slice(0, 10);
  if (voiceDay.day !== day) Object.assign(voiceDay, { day, count: 0 });
  if (voiceDay.count >= VOICE_FILLS_PER_DAY) throw new LimitError('Today’s voice fills for this demo are used up. They reset at midnight UTC.', 429);
  await store.change(req.visitor, (_next, usage) => {
    if ((usage.fills ?? 0) >= VOICE_FILLS_PER_VISITOR) throw new LimitError(`This demo allows ${VOICE_FILLS_PER_VISITOR} voice fills a day for each visitor.`, 429);
    usage.fills = (usage.fills ?? 0) + 1;
  }, { create: true });
  voiceDay.count++;
  const ledger = store.read(req.visitor);
  res.json(await fillFromVoice({ transcript, sampleCsv: req.body?.sampleCsv, labels: req.body?.labels, maxCredits: ledger.buyer }));
}));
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
      usage.sends++;
      deal.outbox = { csv, at: new Date().toISOString() };
    } else {
      addDemoDelivery(next, deal.id, req.body.sample, csv);
      deal.sentAt = new Date().toISOString();
    }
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
  app.get(['/', '/workspace'], (_req, _res, next) => { warmBox(); next(); });
  // The speech model is about 35 MB, so browsers keep it for a week instead of asking again on every visit.
  app.use('/asr', express.static(resolve('dist/asr'), { maxAge: '7d', fallthrough: false }));
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, '0.0.0.0', () => console.log(`Azukari listening on http://localhost:${server.address().port} (${boxMode ? 'Box' : 'local demo'} mode)`));
