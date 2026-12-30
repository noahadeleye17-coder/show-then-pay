import { randomUUID } from 'node:crypto';
import { normalizeChecks, checkCsv } from './checks.js';
import { inferRules, normalizeMinContacts } from './rules.js';
import { verifySealedReceipt } from './chain.js';

export const MAX_ATTEMPTS = 3;

export function initialLedger() {
  return { buyer: 1000, worker: 0, deals: [], demoFiles: { inbox: [], receipts: [] }, receiptChain: [], deliveryIndex: {} };
}

export function normalizeLedger(raw) {
  const base = initialLedger();
  if (!raw || typeof raw !== 'object') return base;
  const ledger = { ...base, ...raw };
  ledger.buyer = Number.isFinite(Number(ledger.buyer)) ? Number(ledger.buyer) : 1000;
  ledger.worker = Number.isFinite(Number(ledger.worker)) ? Number(ledger.worker) : 0;
  ledger.deals = Array.isArray(raw.deals) ? raw.deals : [];
  ledger.demoFiles = raw.demoFiles && Array.isArray(raw.demoFiles.inbox) && Array.isArray(raw.demoFiles.receipts)
    ? raw.demoFiles
    : { inbox: [], receipts: [] };
  ledger.receiptChain = Array.isArray(raw.receiptChain) ? raw.receiptChain : [];
  const migratedIndex = {};
  if (raw.deliveryIndex && typeof raw.deliveryIndex === 'object') {
    for (const [key, value] of Object.entries(raw.deliveryIndex)) {
      const migratedKey = value?.normalizedHash ? `rows:${value.normalizedHash}` : (key.startsWith('rows:') || key.startsWith('raw:') ? key : `raw:${key}`);
      migratedIndex[migratedKey] ??= value;
    }
  }
  ledger.deliveryIndex = migratedIndex;
  for (const deal of ledger.deals) {
    if (!deal || typeof deal !== 'object') continue;
    deal.attempts ??= [];
    deal.attemptHashes ??= [];
    deal.attemptKeys ??= [];
    deal.fixLists ??= [];
    deal.receipts ??= [];
    if (deal.attemptKeys.length === 0) {
      const keys = new Set();
      for (const receipt of deal.receipts) {
        if (receipt?.file?.normalizedSha256) keys.add(`rows:${receipt.file.normalizedSha256}`);
        else if (receipt?.file?.sha256) keys.add(`raw:${receipt.file.sha256}`);
      }
      deal.attemptKeys = [...keys];
    }
    if (deal.approvals && typeof deal.approvals !== 'object') deal.approvals = { buyer: false, worker: false };
    if (deal.approvalsAt && typeof deal.approvalsAt !== 'object') deal.approvalsAt = {};
  }
  return ledger;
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

export function createDealDraft(ledger, input) {
  const amount = Number(input.amount);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > ledger.buyer) throw new Error('Enter an amount within the available buyer balance.');
  const title = String(input.title ?? '').trim();
  if (!title || title.length > 100) throw new Error('Enter a deal name of up to 100 characters.');
  const minContacts = normalizeMinContacts(input.minContacts, { required: true });
  const { rules, explanations, unexplainedBadRows } = inferRules(input.sampleCsv, input.labels, { minContacts });
  const now = new Date().toISOString();
  const deal = {
    id: randomUUID(),
    title,
    amount,
    checks: rules,
    rules,
    explanations,
    unexplainedBadRows,
    sample: { csv: String(input.sampleCsv), labels: [...input.labels] },
    status: 'draft',
    approvals: { buyer: false, worker: false },
    approvalsAt: {},
    attempts: [],
    attemptHashes: [],
    attemptKeys: [],
    fixLists: [],
    receipts: [],
    createdAt: now,
    watch: { state: 'awaiting_approval' },
  };
  ledger.deals.unshift(deal);
  return deal;
}

export function approveDeal(ledger, dealId, role) {
  if (role !== 'buyer' && role !== 'worker') throw new Error('Approval role must be buyer or worker.');
  const deal = ledger.deals.find(item => item.id === dealId);
  if (!deal) throw new Error('Deal not found.');
  if (deal.status !== 'draft') throw new Error('This deal is not awaiting approval.');
  if (deal.approvals?.[role]) throw new Error(`The ${role} has already approved this deal.`);
  deal.approvals ??= { buyer: false, worker: false };
  deal.approvalsAt ??= {};
  deal.approvals[role] = true;
  deal.approvalsAt[role] = new Date().toISOString();
  if (deal.approvals.buyer && deal.approvals.worker) {
    if (ledger.buyer < deal.amount) throw new Error('Not enough buyer credits to lock this deal.');
    ledger.buyer -= deal.amount;
    deal.status = 'locked';
    deal.lockedAt = deal.approvalsAt[role];
    deal.watch = { state: 'watching', checkedAt: deal.lockedAt };
  }
  return deal;
}

export function recordAttempt(ledger, dealId, { receipt, receiptFile, fixListFile = null }) {
  const deal = ledger.deals.find(item => item.id === dealId);
  if (!deal || deal.status !== 'locked') throw new Error('This deal is not awaiting delivery.');
  if (!receipt || receipt.dealId !== deal.id) throw new Error('Receipt does not belong to this deal.');
  const hashCheck = verifySealedReceipt(receipt);
  if (!hashCheck.valid) throw new Error('Receipt hash is invalid.');
  ledger.receiptChain ??= [];
  const sequence = ledger.receiptChain.length;
  const prevHash = sequence ? ledger.receiptChain[sequence - 1].receiptHash : null;
  if (receipt.sequence !== sequence || receipt.prevHash !== prevHash) throw new Error('Receipt chain mismatch.');
  const attempt = (deal.attempts?.length ?? 0) + 1;
  if (receipt.attempt !== attempt || attempt > MAX_ATTEMPTS) throw new Error('Attempt number does not match this deal.');
  const hash = receipt.file?.sha256;
  if (!hash) throw new Error('Receipt is missing the delivery hash.');
  const normalizedHash = receipt.file?.normalizedSha256 ?? null;
  const reuseKey = normalizedHash ? `rows:${normalizedHash}` : `raw:${hash}`;
  deal.attemptKeys ??= [];
  if (deal.attemptHashes?.includes(hash) || deal.attemptKeys.includes(reuseKey)) throw new Error('This delivery was already recorded.');
  if (receipt.outcome === 'released' && !receipt.report?.passed) throw new Error('Cannot release for a failed report.');
  if (receipt.outcome !== 'released' && receipt.report?.passed) throw new Error('Cannot fail a passing report.');
  if (receipt.outcome === 'refunded' && attempt < MAX_ATTEMPTS) throw new Error('Refund requires the final attempt.');
  if (receipt.outcome === 'needs_fix' && attempt >= MAX_ATTEMPTS) throw new Error('Final failed attempt must refund.');

  ledger.receiptChain.push({
    sequence,
    prevHash,
    receiptHash: receipt.receiptHash,
    dealId: deal.id,
    attempt,
    fileHash: hash,
    normalizedFileHash: normalizedHash,
    receiptFile: receiptFile?.name ?? null,
  });
  ledger.deliveryIndex ??= {};
  if (!ledger.deliveryIndex[reuseKey]) {
    ledger.deliveryIndex[reuseKey] = { dealId: deal.id, attempt, fileHash: hash, normalizedHash, receiptHash: receipt.receiptHash, at: receipt.settledAt };
  }
  deal.attempts ??= [];
  deal.attemptHashes ??= [];
  deal.fixLists ??= [];
  deal.receipts ??= [];
  deal.attempts.push({
    attempt,
    fileId: receipt.file.id,
    fileHash: hash,
    normalizedFileHash: normalizedHash,
    reuseKey,
    outcome: receipt.outcome,
    checkedAt: receipt.settledAt,
    receiptFile: receiptFile?.name ?? null,
    receiptId: receiptFile?.id ?? null,
    fixListFile: fixListFile?.name ?? null,
    fixListId: fixListFile?.id ?? null,
    issueCount: receipt.report?.issues?.length ?? 0,
  });
  deal.attemptHashes.push(hash);
  deal.attemptKeys.push(reuseKey);
  deal.receipts.push(receipt);
  deal.receipt = receipt;
  deal.receiptLocation = `receipt:${receiptFile?.id ?? ''}`;
  deal.receiptFile = receiptFile?.name ?? null;
  if (fixListFile) deal.fixLists.push({ attempt, fileName: fixListFile.name, id: fixListFile.id });

  if (receipt.outcome === 'released') {
    ledger.worker += deal.amount;
    deal.status = 'released';
    deal.settledAt = receipt.settledAt;
    deal.watch = { state: 'released', checkedAt: receipt.settledAt };
  } else if (receipt.outcome === 'refunded') {
    ledger.buyer += deal.amount;
    deal.status = 'refunded';
    deal.settledAt = receipt.settledAt;
    deal.watch = { state: 'refunded', checkedAt: receipt.settledAt };
  } else {
    const remaining = MAX_ATTEMPTS - attempt;
    deal.watch = {
      state: 'needs_fix',
      checkedAt: receipt.settledAt,
      message: `Attempt ${attempt} of ${MAX_ATTEMPTS} failed. Fix list saved${fixListFile ? ` as ${fixListFile.name}` : ''}. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} left.`,
    };
  }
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
