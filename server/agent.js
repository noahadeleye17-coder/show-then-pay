import { randomUUID } from 'node:crypto';
import { ensureReceipt, MAX_CSV_BYTES } from './box.js';
import { prepareSettlement, applySettlement } from './ledger.js';

export const samples = {
  passing: 'name,email\nAda,ada@example.com\nLin,lin@example.com\nSam,sam@example.com\n',
  failing: 'name,email\nAda,ada@example.com\nLin,ada@example.com\nSam,invalid-email\n',
};

export function demoClient(ledger) {
  ledger.demoFiles ??= { inbox: [], receipts: [] };
  const files = ledger.demoFiles;
  return {
    async listFolder(folder) { return files[folder].map(({ content, ...file }) => file); },
    async readFile(file) {
      const found = [...files.inbox, ...files.receipts].find(item => item.id === file.id);
      if (!found) throw new Error('Demo file not found.');
      return found.content;
    },
    async uploadFile(folder, name, content) {
      const id = randomUUID();
      files[folder].push({ id, name, type: 'file', size: Buffer.byteLength(content), content });
      return id;
    },
  };
}

export function addDemoDelivery(ledger, dealId, sample) {
  const deal = ledger.deals.find(item => item.id === dealId && item.status === 'locked');
  if (!deal) throw new Error('This deal is not awaiting delivery.');
  if (!Object.hasOwn(samples, sample)) throw new Error('Choose a demo CSV.');
  ledger.demoFiles ??= { inbox: [], receipts: [] };
  const name = `${deal.id}.csv`;
  const content = samples[sample];
  ledger.demoFiles.inbox = ledger.demoFiles.inbox.filter(file => file.name !== name);
  ledger.demoFiles.inbox.push({ id: randomUUID(), name, type: 'file', size: Buffer.byteLength(content), content });
}

export async function runAgentCycle(ledger, client, { inboxId, receiptsId, onPhase = () => {} }) {
  const locked = ledger.deals.filter(deal => deal.status === 'locked');
  if (!locked.length) return;
  let files;
  try { files = await client.listFolder(inboxId); }
  catch {
    for (const deal of locked) deal.watch = { state: 'retrying', checkedAt: new Date().toISOString(), message: 'Inbox unavailable. Retrying later.' };
    return;
  }
  for (const deal of locked) {
    const file = files.find(item => item.name === `${deal.id}.csv`);
    const checkedAt = new Date().toISOString();
    if (!file) { deal.watch = { state: 'watching', checkedAt }; continue; }
    if (!Number.isSafeInteger(Number(file.size)) || file.size == null || Number(file.size) < 0 || Number(file.size) > MAX_CSV_BYTES) {
      deal.watch = { state: 'waiting', checkedAt, message: 'Delivery size is missing or exceeds 5 MB.' };
      continue;
    }
    try {
      onPhase(deal.id, 'checking');
      const csv = await client.readFile(file);
      const receipt = prepareSettlement(ledger, deal.id, csv, `delivery:${file.id}`);
      const saved = await ensureReceipt(client, receiptsId, receipt);
      applySettlement(ledger, saved.receipt, `receipt:${saved.id}`);
    } catch (error) {
      const message = error.message === 'Existing receipt does not match this deal.'
        ? 'A receipt with this name differs from the deal. Review the receipt in Box.'
        : 'Delivery or receipt unavailable. Retrying later.';
      deal.watch = { state: 'retrying', checkedAt, message };
    } finally { onPhase(deal.id, null); }
  }
}
