import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function sealReceipt(payload, { sequence, prevHash }) {
  const unsigned = { ...payload, sequence, prevHash };
  return { ...unsigned, receiptHash: sha256Hex(stableStringify(unsigned)) };
}

export function verifySealedReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || typeof receipt.receiptHash !== 'string' || !Number.isInteger(receipt.sequence)) {
    return { valid: false, reason: 'Receipt is missing hash chain fields.' };
  }
  if (!(receipt.prevHash === null || typeof receipt.prevHash === 'string')) {
    return { valid: false, reason: 'Receipt previous hash is invalid.' };
  }
  const { receiptHash, ...unsigned } = receipt;
  const expected = sha256Hex(stableStringify(unsigned));
  return { valid: expected === receiptHash, expected, actual: receiptHash };
}

export function verifyReceiptChain(entries) {
  let prevHash = null;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!entry || entry.sequence !== index || entry.prevHash !== prevHash || typeof entry.receiptHash !== 'string') {
      return { valid: false, reason: `Receipt chain broke at sequence ${index}.`, index };
    }
    prevHash = entry.receiptHash;
  }
  return { valid: true, count: entries.length, tip: prevHash };
}

export function deliveryHash(content) {
  return sha256Hex(Buffer.isBuffer(content) ? content : String(content));
}

export function fileMatchesReceipt(content, receipt) {
  const expected = receipt?.file?.sha256;
  if (typeof expected !== 'string') return false;
  return deliveryHash(content) === expected;
}

export function normalizedDeliveryHash(content) {
  let records;
  try {
    records = parse(String(content ?? ''), { bom: true, skip_empty_lines: true, relax_column_count: false });
  } catch {
    return null;
  }
  if (!records.length) return null;
  const headers = records[0].map(cell => String(cell ?? '').trim());
  const emailIndex = headers.findIndex(header => header.toLowerCase() === 'email');
  const rows = records.slice(1)
    .map(row => row.map((cell, index) => {
      const value = String(cell ?? '').trim();
      return index === emailIndex ? value.toLowerCase() : value;
    }))
    .filter(row => row.some(cell => cell !== ''))
    .map(row => JSON.stringify(row))
    .sort();
  return sha256Hex(JSON.stringify({ headers, rows }));
}

export function deliveryReuseKey(content) {
  const normalized = normalizedDeliveryHash(content);
  return normalized ? `rows:${normalized}` : `raw:${deliveryHash(content)}`;
}

export function isReusedDelivery(deliveryIndex, key, dealId) {
  const prior = deliveryIndex?.[key];
  return Boolean(prior && prior.dealId !== dealId);
}
