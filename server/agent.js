import { randomUUID } from 'node:crypto';
import { ensureFixList, ensureReceipt, MAX_CSV_BYTES } from './box.js';
import { MAX_ATTEMPTS, recordAttempt } from './ledger.js';
import { evaluateRules } from './rules.js';
import { isReusedDelivery, normalizedDeliveryHash, sealReceipt, sha256Hex, verifySealedReceipt } from './chain.js';

export const samples = {
  passing: 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\nSam,sam@acme.com\n',
  failing: 'name,email\nAda,ada@acme.com\nLin,ada@acme.com\nSam,not-an-email\n',
  failingMissing: 'name,email\nAda,ada@acme.com\nLin,\nSam,sam@acme.com\n',
  failingDomain: 'name,email\nAda,ada@acme.com\nLin,lin@spam.example\nSam,sam@acme.com\n',
  small: 'name,email\nAda,ada@acme.com\nLin,lin@partner.org\n',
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

export function addDemoDelivery(ledger, dealId, sample, content = samples[sample]) {
  const deal = ledger.deals.find(item => item.id === dealId && item.status === 'locked');
  if (!deal) throw new Error('This deal is not awaiting delivery.');
  if (!Object.hasOwn(samples, sample)) throw new Error('Choose a demo CSV.');
  ledger.demoFiles ??= { inbox: [], receipts: [] };
  const name = `${deal.id}.csv`;
  ledger.demoFiles.inbox = ledger.demoFiles.inbox.filter(file => file.name !== name);
  ledger.demoFiles.inbox.push({ id: randomUUID(), name, type: 'file', size: Buffer.byteLength(content), content });
}

// The first file creates <deal-id>.csv in the Inbox. Later attempts upload a new version of it.
export async function deliverToBox(client, inboxId, deal, csv) {
  const name = `${deal.id}.csv`;
  const find = async () => deal.boxFileId ?? (await client.listFolder(inboxId)).find(file => file.name === name)?.id;
  let existing = await find();
  if (!existing) {
    try { deal.boxFileId = await client.uploadFile(inboxId, name, csv, 'text/csv'); return; }
    catch (error) {
      // An upload that failed late may still have been saved, so a retry finds the name taken.
      if (error.boxStatus !== 409) throw error;
      existing = await find();
      if (!existing) throw error;
    }
  }
  deal.boxFileId = await client.uploadVersion(existing, name, csv, 'text/csv');
}

const versionKey = file => `${file.id}:${file.sha1 ?? file.modified_at ?? ''}`;

export function hasNewDelivery(ledger, files) {
  return ledger.deals.some(deal => deal.status === 'locked'
    && files.some(file => file.name === `${deal.id}.csv` && versionKey(file) !== deal.checkedVersion));
}

function selectLatestFile(matches) {
  const timed = matches.map((file, index) => ({ file, index, time: Date.parse(file.modified_at ?? file.created_at ?? '') }));
  if (timed.length && timed.every(item => Number.isFinite(item.time))) {
    return timed.sort((a, b) => b.time - a.time || b.index - a.index)[0].file;
  }
  return matches[matches.length - 1];
}

function effectiveRules(deal) {
  if (deal.rules) return deal.rules;
  const columns = deal.checks?.columns ?? [];
  return {
    version: 1,
    emailColumn: columns.find(column => column.toLowerCase() === 'email') ?? null,
    requiredColumns: columns,
    minContacts: Number(deal.checks?.minRows ?? 0),
    emailFormat: Boolean(deal.checks?.validEmails),
    uniqueEmails: Boolean(deal.checks?.uniqueEmails),
    allowedDomains: [],
    blockedDomains: [],
  };
}

function reusedDeliveryReport() {
  return {
    passed: false,
    rowCount: 0,
    checks: [{ name: 'Reused delivery', passed: false, detail: 'These normalized rows were already delivered for another deal.' }],
    issues: [{
      row: null,
      column: null,
      value: '',
      rule: 'Reused delivery',
      message: 'These rows match an earlier delivery after trimming cells, lowercasing emails, ignoring blank lines and ignoring row order. Reusing an old delivery does not earn credits.',
    }],
  };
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
    if (deal.status !== 'locked') continue;
    const matches = files.filter(item => item.name === `${deal.id}.csv`);
    if (!matches.length) {
      if (deal.watch?.state !== 'needs_fix') deal.watch = { state: 'watching', checkedAt: new Date().toISOString() };
      continue;
    }
    const file = selectLatestFile(matches);
    if (versionKey(file) === deal.checkedVersion) continue;
    if (file.size == null || !Number.isSafeInteger(Number(file.size)) || Number(file.size) < 0 || Number(file.size) > MAX_CSV_BYTES) {
      deal.watch = { state: 'waiting', checkedAt: new Date().toISOString(), message: 'Delivery size is missing or exceeds 5 MB.' };
      continue;
    }
    let phaseStarted = false;
    try {
      onPhase(deal.id, 'checking');
      phaseStarted = true;
      let csv;
      try { csv = await client.readFile(file); }
      catch {
        deal.watch = { state: 'retrying', checkedAt: new Date().toISOString(), message: 'Delivery could not be downloaded. Retrying later.' };
        continue;
      }
      const hash = sha256Hex(csv);
      const normalizedHash = normalizedDeliveryHash(csv);
      const reuseKey = normalizedHash ? `rows:${normalizedHash}` : `raw:${hash}`;
      deal.attemptHashes ??= [];
      deal.attemptKeys ??= [];
      if (deal.attemptHashes.includes(hash) || deal.attemptKeys.includes(reuseKey)) {
        if (deal.watch?.state !== 'needs_fix') deal.watch = { state: 'watching', checkedAt: new Date().toISOString() };
        deal.checkedVersion = versionKey(file);
        continue;
      }
      const attempt = (deal.attempts?.length ?? 0) + 1;
      if (attempt > MAX_ATTEMPTS) continue;
      const reused = isReusedDelivery(ledger.deliveryIndex, reuseKey, deal.id)
        || isReusedDelivery(ledger.deliveryIndex, `raw:${hash}`, deal.id);
      const report = reused ? reusedDeliveryReport() : evaluateRules(csv, effectiveRules(deal));
      const passed = report.passed;
      const outcome = passed ? 'released' : attempt >= MAX_ATTEMPTS ? 'refunded' : 'needs_fix';
      const checkedAt = new Date().toISOString();
      const receiptFileName = `receipt-${deal.id}-attempt-${attempt}.json`;
      const fixFileName = !passed ? `fixes-${deal.id}-attempt-${attempt}.json` : null;
      const fixList = !passed ? {
        dealId: deal.id,
        title: deal.title,
        attempt,
        attemptsAllowed: MAX_ATTEMPTS,
        attemptsRemaining: MAX_ATTEMPTS - attempt,
        outcome,
        createdAt: checkedAt,
        message: outcome === 'refunded'
          ? 'Final attempt failed. Credits have been refunded to the buyer.'
          : 'Fix these issues and upload a corrected CSV with the same filename.',
        issues: report.issues,
      } : null;
      const sequence = ledger.receiptChain?.length ?? 0;
      const prevHash = sequence ? ledger.receiptChain[sequence - 1].receiptHash : null;
      const payload = {
        version: 2,
        dealId: deal.id,
        title: deal.title,
        amount: deal.amount,
        rules: effectiveRules(deal),
        explanations: deal.explanations ?? [],
        outcome,
        attempt,
        attemptsAllowed: MAX_ATTEMPTS,
        attemptsRemaining: MAX_ATTEMPTS - attempt,
        report,
        source: `delivery:${file.id}`,
        file: {
          id: String(file.id), name: file.name, size: Buffer.byteLength(csv), sha256: hash,
          ...(normalizedHash ? { normalizedSha256: normalizedHash } : {}),
        },
        fixList: fixList ? { fileName: fixFileName, issuesCount: fixList.issues.length } : null,
        settledAt: checkedAt,
      };
      const receipt = sealReceipt(payload, { sequence, prevHash });
      const fixSaved = fixList ? await ensureFixList(client, receiptsId, fixList, fixFileName) : null;
      const saved = await ensureReceipt(client, receiptsId, receipt, receiptFileName);
      const verification = verifySealedReceipt(saved.receipt);
      if (!verification.valid) throw new Error('Existing receipt failed hash verification.');
      if (saved.receipt.sequence !== sequence || saved.receipt.prevHash !== prevHash) throw new Error('Existing receipt chain does not match.');
      recordAttempt(ledger, deal.id, {
        receipt: saved.receipt,
        receiptFile: { id: String(saved.id), name: receiptFileName },
        fixListFile: fixSaved ? { id: String(fixSaved.id), name: fixFileName } : null,
      });
      deal.checkedVersion = versionKey(file);
      delete deal.sentAt;
    } catch (error) {
      const conflict = /existing receipt|failed hash|chain|already recorded|does not match/i.test(error.message ?? '');
      deal.watch = {
        state: 'retrying',
        checkedAt: new Date().toISOString(),
        message: conflict
          ? 'A receipt or fix list in Box does not match this attempt. Review Box Receipts before retrying.'
          : 'Delivery or receipt unavailable. Retrying later.',
      };
    } finally {
      if (phaseStarted) onPhase(deal.id, null);
    }
  }
}
