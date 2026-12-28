import express from 'express';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { initialLedger, lockDeal, prepareSettlement, applySettlement } from './ledger.js';
import { boxConfigured, readBoxFile, saveBoxReceipt } from './box.js';

const app = express();
const dataDir = resolve(process.env.DATA_DIR || 'data');
const ledgerPath = resolve(dataDir, 'ledger.json');
await mkdir(dataDir, { recursive: true });
let ledger;
try { ledger = JSON.parse(await readFile(ledgerPath, 'utf8')); }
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

const fixtures = {
  passing: 'name,email\nAda,ada@example.com\nLin,lin@example.com\nSam,sam@example.com\n',
  failing: 'name,email\nAda,ada@example.com\nLin,ada@example.com\nSam,invalid-email\n',
};

app.use(express.json({ limit: '32kb' }));
app.get('/api/state', (_req, res) => res.json({ ...ledger, mode: boxConfigured() ? 'box' : 'demo' }));
app.post('/api/deals', async (req, res) => {
  try {
    const deal = await changeLedger(next => lockDeal(next, req.body));
    res.status(201).json(deal);
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.post('/api/deals/:id/settle', async (req, res) => {
  try {
    const deal = await changeLedger(async next => {
      const isBox = boxConfigured();
      const sourceId = String(req.body.source ?? '');
      if (!isBox && !Object.hasOwn(fixtures, sourceId)) throw new Error('Choose a demo CSV.');
      const csv = isBox ? await readBoxFile(sourceId) : fixtures[sourceId];
      const receipt = prepareSettlement(next, req.params.id, csv, isBox ? `box:${sourceId}` : `demo:${sourceId}`);
      const location = isBox ? `box:${await saveBoxReceipt(receipt)}` : 'local ledger';
      return applySettlement(next, receipt, location);
    });
    res.json(deal);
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
  const receipt = ledger.deals.find(deal => deal.id === req.params.id)?.receipt;
  if (!receipt) return res.status(404).json({ error: 'Receipt not found.' });
  res.attachment(`receipt-${req.params.id}.json`).json(receipt);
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
