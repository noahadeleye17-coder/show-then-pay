import { parse } from 'csv-parse/sync';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SAMPLE_CHARS = 200000;

export const defaultSampleCsv = `name,email
Ada,ada@acme.com
Lin,lin@partner.org
Sam,sam@acme.com
Dup,ada@acme.com
Broken,not-an-email
Outsider,out@spam.example
Missing,`;

export const defaultSampleLabels = ['good', 'good', 'good', 'bad', 'bad', 'bad', 'bad'];

function rowNumber(index) {
  return index + 2;
}

function trimCell(value) {
  return String(value ?? '').trim();
}

export function normalizeMinContacts(value, { required = false } = {}) {
  if (value === undefined && !required) return 0;
  const count = Number(value);
  if (value === '' || value === null || !Number.isSafeInteger(count) || count < 1 || count > 100000) {
    throw new Error('Enter a minimum contact count between 1 and 100,000.');
  }
  return count;
}

function domainOf(email) {
  const value = trimCell(email).toLowerCase();
  const at = value.lastIndexOf('@');
  if (at < 1 || at === value.length - 1) return '';
  return value.slice(at + 1);
}

function isEmail(value) {
  return EMAIL_RE.test(trimCell(value));
}

function parseRecords(text) {
  return parse(String(text ?? ''), { bom: true, skip_empty_lines: true, relax_column_count: false });
}

export function parseSampleCsv(text) {
  if (typeof text !== 'string' || text.length > MAX_SAMPLE_CHARS) throw new Error('Sample CSV must be text up to 200,000 characters.');
  let records;
  try { records = parseRecords(text); }
  catch { throw new Error('Sample CSV could not be parsed as a consistent CSV.'); }
  const headers = (records.shift() ?? []).map(value => trimCell(value));
  if (!headers.length || headers.some(header => !header) || new Set(headers).size !== headers.length) {
    throw new Error('Sample CSV needs a nonempty, unique header row.');
  }
  if (!records.length) throw new Error('Sample CSV needs at least one data row.');
  return { headers, rows: records };
}

export function inferRules(sampleCsv, labels, { minContacts: minContactsInput } = {}) {
  const minContacts = normalizeMinContacts(minContactsInput);
  const { headers, rows } = parseSampleCsv(sampleCsv);
  if (!Array.isArray(labels) || labels.length !== rows.length) throw new Error('Mark every sample row good or bad.');
  if (labels.some(label => label !== 'good' && label !== 'bad')) throw new Error('Each sample row must be marked good or bad.');
  const goodIndexes = [];
  const badIndexes = [];
  labels.forEach((label, index) => (label === 'good' ? goodIndexes : badIndexes).push(index));
  if (!goodIndexes.length || !badIndexes.length) throw new Error('Mark at least one sample row good and one bad so rules can be inferred.');

  const valueAt = (rowIndex, column) => trimCell(rows[rowIndex][headers.indexOf(column)]);
  const emailColumn = headers.find(header => header.toLowerCase() === 'email') ?? null;
  const emailAt = rowIndex => (emailColumn ? valueAt(rowIndex, emailColumn) : '');

  const requiredColumns = headers.filter(column => goodIndexes.every(index => valueAt(index, column) !== ''));
  const explanations = [];

  if (requiredColumns.length) {
    const missingEvidence = [];
    for (const column of requiredColumns) {
      for (const index of badIndexes) {
        if (valueAt(index, column) === '') missingEvidence.push({ row: rowNumber(index), column });
      }
    }
    const evidence = missingEvidence.length
      ? `Bad example row ${missingEvidence.map(item => item.row).join(', ')} leaves ${missingEvidence.map(item => `"${item.column}"`).join(', ')} blank.`
      : 'Every good example row fills these fields.';
    explanations.push({
      rule: 'required',
      title: `Required fields: ${requiredColumns.join(', ')}`,
      detail: `Every delivered row must have a nonempty value in ${requiredColumns.join(', ')}. ${evidence}`,
      evidenceRows: [...new Set(missingEvidence.length ? missingEvidence.map(item => item.row) : goodIndexes.map(rowNumber))],
    });
  }

  if (minContacts > 0) {
    explanations.push({
      rule: 'minContacts',
      title: `Minimum contacts: at least ${minContacts}`,
      detail: `Each delivery must contain at least ${minContacts} contact row(s). Blank lines are ignored; a smaller delivery fails with a fix list asking for more contacts.`,
      evidenceRows: [],
    });
  }

  const goodEmails = emailColumn ? goodIndexes.map(emailAt) : [];
  const emailFormat = Boolean(emailColumn) && goodEmails.every(isEmail) && badIndexes.some(index => {
    const value = emailAt(index);
    return value !== '' && !isEmail(value);
  });
  if (emailFormat) {
    const badRows = badIndexes.filter(index => { const value = emailAt(index); return value !== '' && !isEmail(value); });
    explanations.push({
      rule: 'emailFormat',
      title: `Email format: ${emailColumn} must look like name@domain.com`,
      detail: `Every delivered ${emailColumn} value must be a valid email address. Bad example row ${badRows.map(rowNumber).join(', ')} is not a valid email (${badRows.map(index => `"${emailAt(index)}"`).join(', ')}).`,
      evidenceRows: badRows.map(rowNumber),
    });
  }

  const goodEmailKeys = goodEmails.map(value => value.toLowerCase());
  const goodEmailsUnique = Boolean(emailColumn) && goodEmails.every(Boolean) && new Set(goodEmailKeys).size === goodEmailKeys.length;
  const allEmailOwners = new Map();
  if (emailColumn) {
    rows.forEach((_, index) => {
      const value = emailAt(index).toLowerCase();
      if (!value) return;
      if (!allEmailOwners.has(value)) allEmailOwners.set(value, []);
      allEmailOwners.get(value).push(index);
    });
  }
  const duplicateBadIndexes = emailColumn && goodEmailsUnique ? badIndexes.filter(index => {
    const value = emailAt(index).toLowerCase();
    return value !== '' && (allEmailOwners.get(value)?.length ?? 0) > 1;
  }) : [];
  const uniqueEmails = Boolean(emailColumn) && goodEmailsUnique && duplicateBadIndexes.length > 0;
  if (uniqueEmails) {
    explanations.push({
      rule: 'uniqueEmails',
      title: `No duplicate ${emailColumn} values`,
      detail: `Every delivered row must use ${emailColumn} only once (case-insensitive). Bad example row ${duplicateBadIndexes.map(rowNumber).join(', ')} repeats an email already used in the examples.`,
      evidenceRows: duplicateBadIndexes.map(rowNumber),
    });
  }

  const goodDomains = new Set(goodEmails.map(domainOf).filter(Boolean));
  const goodDomainsPresent = Boolean(emailColumn) && goodIndexes.every(index => domainOf(emailAt(index)) !== '');
  const badOutsideDomains = goodDomainsPresent ? badIndexes.filter(index => {
    const domain = domainOf(emailAt(index));
    return domain !== '' && !goodDomains.has(domain);
  }) : [];
  let allowedDomains = [];
  let blockedDomains = [];

  if (goodDomains.size && badOutsideDomains.length) {
    const badDomains = [...new Set(badOutsideDomains.map(index => domainOf(emailAt(index))))].sort();
    if (goodDomains.size <= 2) {
      allowedDomains = [...goodDomains].sort();
      explanations.push({
        rule: 'allowedDomains',
        title: `Allowed email domains: ${allowedDomains.join(', ')}`,
        detail: `Email domains must be one of ${allowedDomains.join(', ')}. Bad example row ${badOutsideDomains.map(rowNumber).join(', ')} uses ${badDomains.join(', ')}.`,
        evidenceRows: badOutsideDomains.map(rowNumber),
      });
    } else {
      blockedDomains = badDomains;
      explanations.push({
        rule: 'blockedDomains',
        title: `Blocked email domains: ${blockedDomains.join(', ')}`,
        detail: `Email domains ${blockedDomains.join(', ')} are not accepted. Bad example row ${badOutsideDomains.map(rowNumber).join(', ')} uses ${blockedDomains.join(', ')}.`,
        evidenceRows: badOutsideDomains.map(rowNumber),
      });
    }
  }

  const rules = {
    version: 1,
    emailColumn,
    requiredColumns,
    minContacts,
    emailFormat,
    uniqueEmails,
    allowedDomains,
    blockedDomains,
  };

  const sampleReport = evaluateRules(sampleCsv, rules);
  const explainedRows = new Set(sampleReport.issues.map(issue => issue.row).filter(row => row != null));
  const unexplainedBadRows = badIndexes
    .filter(index => !explainedRows.has(rowNumber(index)))
    .map(index => ({
      row: rowNumber(index),
      values: Object.fromEntries(headers.map((header, columnIndex) => [header, rows[index][columnIndex] ?? ''])),
      message: `Row ${rowNumber(index)} is marked bad, but the inferred rules do not reject it. The examples do not explain this rejection.`,
    }));

  return { rules, explanations, unexplainedBadRows };
}

function rowIssues(headers, row, index, rules) {
  const rowNum = rowNumber(index);
  const issues = [];
  const cellAt = column => trimCell(row[headers.indexOf(column)]);
  for (const column of rules.requiredColumns ?? []) {
    const position = headers.indexOf(column);
    if (position < 0) continue;
    if (trimCell(row[position]) === '') {
      issues.push({ row: rowNum, column, value: '', rule: 'Required fields', message: `Required field "${column}" is blank.` });
    }
  }
  const emailColumn = rules.emailColumn && headers.includes(rules.emailColumn)
    ? rules.emailColumn
    : headers.find(header => header.toLowerCase() === 'email') ?? null;
  if (!emailColumn) return issues;
  const email = cellAt(emailColumn);
  if (rules.emailFormat && email !== '' && !isEmail(email)) {
    issues.push({ row: rowNum, column: emailColumn, value: email, rule: 'Email format', message: `"${email}" is not a valid email address.` });
  }
  const domain = domainOf(email);
  if (email !== '' && (rules.allowedDomains?.length || rules.blockedDomains?.length)) {
    if (rules.allowedDomains?.length && !rules.allowedDomains.includes(domain)) {
      issues.push({
        row: rowNum, column: emailColumn, value: email, rule: 'Allowed domains',
        message: domain ? `Domain "${domain}" is not in the allowed list (${rules.allowedDomains.join(', ')}).` : `"${email}" does not have an allowed email domain.`,
      });
    }
    if (rules.blockedDomains?.length && rules.blockedDomains.includes(domain)) {
      issues.push({ row: rowNum, column: emailColumn, value: email, rule: 'Blocked domains', message: `Domain "${domain}" is blocked.` });
    }
  }
  return issues;
}

export function evaluateRules(text, rules) {
  let records;
  try { records = parseRecords(text); }
  catch {
    const issue = { row: null, column: null, value: '', rule: 'CSV structure', message: 'The file could not be parsed as a consistent CSV.' };
    return {
      passed: false, rowCount: 0,
      checks: [{ name: 'CSV structure', passed: false, detail: issue.message }],
      issues: [issue],
    };
  }
  const headers = (records.shift() ?? []).map(value => trimCell(value));
  const rows = records;
  const headerValid = headers.length > 0 && headers.every(Boolean) && new Set(headers).size === headers.length;
  const structureIssues = [];
  if (!headerValid) structureIssues.push({ row: null, column: null, value: '', rule: 'CSV structure', message: 'A nonempty, unique header row is required.' });
  if (!rows.length) structureIssues.push({ row: null, column: null, value: '', rule: 'CSV structure', message: 'At least one data row is required.' });
  if (structureIssues.length) {
    return {
      passed: false, rowCount: rows.length,
      checks: [{ name: 'CSV structure', passed: false, detail: structureIssues[0].message }],
      issues: structureIssues,
    };
  }

  const issues = [];
  const requiredColumns = rules.requiredColumns ?? [];
  const missingColumns = requiredColumns.filter(column => !headers.includes(column));
  for (const column of missingColumns) {
    issues.push({ row: null, column, value: '', rule: 'Required fields', message: `Required column "${column}" is missing from the header.` });
  }
  rows.forEach((row, index) => {
    issues.push(...rowIssues(headers, row, index, { ...rules, requiredColumns: requiredColumns.filter(column => !missingColumns.includes(column)) }));
  });

  const emailColumn = rules.emailColumn && headers.includes(rules.emailColumn)
    ? rules.emailColumn
    : headers.find(header => header.toLowerCase() === 'email') ?? null;

  if (rules.uniqueEmails && emailColumn) {
    const firstRow = new Map();
    rows.forEach((row, index) => {
      const value = trimCell(row[headers.indexOf(emailColumn)]).toLowerCase();
      if (!value) return;
      if (firstRow.has(value)) {
        issues.push({
          row: rowNumber(index), column: emailColumn, value: trimCell(row[headers.indexOf(emailColumn)]),
          rule: 'Unique emails', message: `Email "${trimCell(row[headers.indexOf(emailColumn)])}" duplicates row ${firstRow.get(value)}.`,
        });
      } else {
        firstRow.set(value, rowNumber(index));
      }
    });
  }

  const contactCount = rows.filter(row => row.some(cell => trimCell(cell) !== '')).length;
  const minContacts = Number(rules.minContacts ?? 0);
  if (Number.isSafeInteger(minContacts) && minContacts > 0 && contactCount < minContacts) {
    const missing = minContacts - contactCount;
    issues.push({
      row: null, column: null, value: String(contactCount), rule: 'Minimum contacts',
      message: `Expected at least ${minContacts} contact rows, but found ${contactCount}. Add ${missing} more contact row(s) and resubmit.`,
    });
  }

  const group = (rule, fallback) => {
    const found = issues.filter(issue => issue.rule === rule);
    return { passed: found.length === 0, detail: found.length ? `${found.length} ${fallback} issue(s).` : `All ${fallback} checks passed.`, count: found.length };
  };

  const checks = [{ name: 'CSV structure', passed: true, detail: 'Header and data rows are valid CSV.' }];
  if (requiredColumns.length) {
    const result = group('Required fields', 'required field');
    checks.push({ name: 'Required fields', passed: result.passed, detail: result.passed ? `Required fields are filled: ${requiredColumns.join(', ')}.` : `${result.count} required field issue(s).` });
  }
  if (Number.isSafeInteger(minContacts) && minContacts > 0) {
    const result = group('Minimum contacts', 'minimum contact');
    checks.push({
      name: 'Minimum contacts', passed: result.passed,
      detail: result.passed ? `Delivery has ${contactCount} contact row(s), meeting the minimum of ${minContacts}.` : `Delivery has ${contactCount} contact row(s), below the minimum of ${minContacts}.`,
    });
  }
  if (rules.emailFormat) {
    const result = group('Email format', 'email format');
    checks.push({ name: 'Email format', passed: result.passed, detail: result.passed ? 'All email addresses match the taught format.' : `${result.count} invalid email address(es).` });
  }
  if (rules.uniqueEmails) {
    const result = group('Unique emails', 'duplicate email');
    checks.push({ name: 'Unique emails', passed: result.passed, detail: result.passed ? 'All email addresses are unique.' : `${result.count} duplicate email(s).` });
  }
  if (rules.allowedDomains?.length) {
    const result = group('Allowed domains', 'allowed domain');
    checks.push({ name: 'Allowed domains', passed: result.passed, detail: result.passed ? `All domains are allowed: ${rules.allowedDomains.join(', ')}.` : `${result.count} domain(s) outside ${rules.allowedDomains.join(', ')}.` });
  }
  if (rules.blockedDomains?.length) {
    const result = group('Blocked domains', 'blocked domain');
    checks.push({ name: 'Blocked domains', passed: result.passed, detail: result.passed ? `No blocked domains used.` : `${result.count} blocked domain(s).` });
  }

  return { passed: issues.length === 0, rowCount: rows.length, checks, issues };
}
