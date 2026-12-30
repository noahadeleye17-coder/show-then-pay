import { randomInt } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { evaluateRules } from './rules.js';

const NAMES = ['Ada', 'Lin', 'Sam', 'Zainab', 'Marcus', 'Priya', 'Elena', 'Kofi', 'Hana', 'Tunde', 'Mei', 'Omar', 'Rosa', 'Jonas', 'Amara', 'Yuki', 'Leila', 'Diego', 'Ngozi', 'Ivan', 'Sofia', 'Ravi', 'Chloe', 'Bola'];
export const sampleKinds = ['passing', 'failing', 'failingMissing', 'failingDomain', 'small'];

function csvCell(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function sampleHeaders(deal) {
  let headers = [];
  try { headers = (parse(deal.sample?.csv ?? '', { bom: true, to_line: 1 })[0] ?? []).map(cell => String(cell).trim()).filter(Boolean); }
  catch { /* Fall back to the required columns below. */ }
  return headers.length ? headers : deal.rules.requiredColumns;
}

// Builds a new file for this deal's own rules, so no two visitors ever send the same rows.
export function buildSample(deal, kind) {
  if (!sampleKinds.includes(kind)) throw new Error('Choose a sample file.');
  const { rules } = deal;
  const headers = sampleHeaders(deal);
  const email = headers.findIndex(header => header === rules.emailColumn);
  const allowed = rules.allowedDomains ?? [];
  const blocked = rules.blockedDomains ?? [];
  const domains = allowed.length ? allowed : ['example.org', 'example.net', 'example.com'].filter(domain => !blocked.includes(domain));
  const minimum = Math.max(1, Number(rules.minContacts) || 1);
  const count = kind === 'small' ? minimum - 1 : Math.max(3, minimum);
  const start = randomInt(NAMES.length);
  const base = randomInt(100000, 1000000);
  const rows = Array.from({ length: count }, (_, index) => {
    const name = NAMES[(start + index) % NAMES.length];
    return headers.map((header, column) => {
      if (column === email) return `${name.toLowerCase()}.${base + index}@${domains[index % domains.length]}`;
      return /name/i.test(header) ? name : `Sample ${base + index}`;
    });
  });
  if (kind === 'failing' && email >= 0) {
    rows[1][email] = rows[0][email];
    rows[2][email] = 'not-an-email';
  }
  if (kind === 'failingMissing') {
    const column = headers.indexOf(rules.requiredColumns?.at(-1));
    if (column >= 0) rows[1][column] = '';
  }
  if (kind === 'failingDomain' && email >= 0) rows[1][email] = `${rows[1][email].split('@')[0]}@${blocked[0] ?? 'spam.example'}`;
  const csv = `${[headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n')}\n`;
  const { passed } = evaluateRules(csv, rules);
  if (kind === 'passing' && !passed) throw new Error('No sample file fits these rules. Start a new deal with simpler rules.');
  if (kind !== 'passing' && passed) throw new Error("This deal's rules would accept that file. Choose another sample.");
  return csv;
}
