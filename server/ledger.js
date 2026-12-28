import { randomUUID } from 'node:crypto';
import { normalizeChecks, checkCsv } from './checks.js';

export function initialLedger() {
  return { buyer: 1000, worker: 0, deals: [], demoFiles: { inbox: [], receipts: [] } };
}

export function lockDeal(ledger, input) {
  const amount = Number(input.amount);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > ledger.buyer) throw new Error('Enter an amount within the available buyer balance.');
  const title = String(input.title ?? '').trim();
  if (!title || title.length > 100) throw new Error('Enter a deal name of up to 100 characters.');
  const checks = normalizeChecks(input.checks ?? {});
  const deal = { id: randomUUID(), title, amount, checks, status: 'locked', createdAt: new Date().toISOString(), watch: { state: 'watching' } };
  ledger.buyer -= amount;
  ledger.deals.unshift(deal);
  return deal;
}

export function prepareSettlement(ledger, dealId, csv, source) {
  const deal = ledger.deals.find(item => item.id === dealId);
  if (!deal || deal.status !== 'locked') throw new Error('This deal is not awaiting delivery.');
  const report = checkCsv(csv, deal.checks);
  return {
    dealId: deal.id, title: deal.title, amount: deal.amount, checks: deal.checks,
    outcome: report.passed ? 'released' : 'refunded', report, source,
    settledAt: new Date().toISOString(),
  };
}

export function applySettlement(ledger, receipt, receiptLocation) {
  const deal = ledger.deals.find(item => item.id === receipt.dealId);
  if (!deal || deal.status !== 'locked') throw new Error('This deal has already been settled.');
  if (receipt.outcome === 'released') ledger.worker += deal.amount;
  else ledger.buyer += deal.amount;
  deal.status = receipt.outcome;
  deal.watch = { state: receipt.outcome, checkedAt: receipt.settledAt };
  deal.receipt = receipt;
  deal.receiptLocation = receiptLocation;
  return deal;
}
