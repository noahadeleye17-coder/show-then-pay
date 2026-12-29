import express from 'express';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { initialLedger, normalizeLedger, createDealDraft, approveDeal } from './ledger.js';
import { inferRules, parseSampleCsv } from './rules.js';
import { buildTamperDemo } from './tamper.js';
import { boxConfigured, createBoxClient } from './box.js';
import { addDemoDelivery, demoClient, runAgentCycle } from './agent.js';

const app = express();
const dataDir = resolve(process.env.DATA_DIR || 'data');
const ledgerPath = resolve(dataDir, 'ledger.json');
await mkdir(dataDir, { recursive: true });
let ledger;
try { ledger = normalizeLedger(JSON.parse(await readFile(ledgerPath, 'utf8'))); }
catch (error) { if (error.code !== 'ENOENT') throw error; ledger = initialLedger(); }

// Serialize ledger changes, including the receipt write, within this demo process.
let pending = Promise.resolve();
function changeLedger(action) {
  const operation = pending.then(async () => {
    const next = structuredClone(ledger);
    const result = await action(next);
    await writeFile(`${ledgerPath}.tmp`, JSON.stringify(next, null, 2));
    await rename(`${ledgerPath}.tmp`, ledgerPath);
    ledger = next;
    return result;
  });
  pending = operation.catch(() => {});
  return operation;
}

const boxMode = boxConfigured();
const activity = new Map();
let polling = false;
let pollRequested = false;
async function pollAgent() {
  if (polling) { pollRequested = true; return; }
  if (!ledger.deals.some(deal => deal.status === 'locked')) return;
  polling = true;
  try {
    await changeLedger(async next => {
      const client = boxMode ? createBoxClient() : demoClient(next);
      await runAgentCycle(next, client, {
        inboxId: boxMode ? process.env.BOX_INBOX_FOLDER_ID : 'inbox',
        receiptsId: boxMode ? process.env.BOX_RECEIPTS_FOLDER_ID : 'receipts',
        onPhase: (id, phase) => phase ? activity.set(id, phase) : activity.delete(id),
      });
    });
  } catch { /* The next cycle retries ledger persistence. */ }
  finally {
    activity.clear();
    polling = false;
    if (pollRequested) { pollRequested = false; setImmediate(pollAgent); }
  }
}
const pollInterval = Math.max(5000, Number(process.env.POLL_INTERVAL_MS) || 15000);
setInterval(pollAgent, pollInterval).unref();

app.use(express.json({ limit: '256kb' }));
app.get('/api/state', (_req, res) => res.json({
  buyer: ledger.buyer, worker: ledger.worker, mode: boxMode ? 'box' : 'demo', pollInterval,
  deals: ledger.deals.map(deal => activity.has(deal.id) ? { ...deal, watch: { state: activity.get(deal.id) } } : deal),
}));
app.post('/api/rules/parse', (req, res) => {
  try { res.json(parseSampleCsv(req.body?.sampleCsv)); } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/rules/infer', (req, res) => {
  try { res.json(inferRules(req.body?.sampleCsv, req.body?.labels, { minContacts: req.body?.minContacts })); } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/deals', async (req, res) => {
  try {
    const deal = await changeLedger(next => createDealDraft(next, req.body ?? {}));
    res.status(201).json(deal);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/deals/:id/approve', async (req, res) => {
  try {
    const deal = await changeLedger(next => approveDeal(next, req.params.id, req.body?.role));
    res.json(deal);
    if (deal.status === 'locked') setImmediate(pollAgent);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get('/api/tamper-demo', async (_req, res) => {
  try { res.json(await buildTamperDemo()); } catch (error) { res.status(500).json({ error: error.message }); }
});
app.post('/api/demo/deliver', async (req, res) => {
  try {
    if (boxMode) throw new Error('Demo delivery is only available in local demo mode.');
    await changeLedger(next => addDemoDelivery(next, req.body.dealId, req.body.sample));
    res.json({ ok: true });
    setImmediate(pollAgent);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/reset', async (_req, res) => {
  try {
    if (boxConfigured()) throw new Error('Reset is only available in local demo mode.');
    await changeLedger(next => Object.assign(next, initialLedger()));
    res.json({ ok: true });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get('/api/deals/:id/receipt', (req, res) => {
  const deal = ledger.deals.find(item => item.id === req.params.id);
  if (!deal?.receipt) return res.status(404).json({ error: 'Receipt not found.' });
  res.attachment(deal.receiptFile || `receipt-${req.params.id}.json`).json(deal.receipt);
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
app.listen(port, '0.0.0.0', () => console.log(`Show, Then Pay listening on http://localhost:${port}`));
