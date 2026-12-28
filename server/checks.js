import { parse } from 'csv-parse/sync';

export function normalizeChecks(input) {
  const columns = [...new Set((input.columns ?? []).map(value => String(value).trim()).filter(Boolean))];
  const minRows = Number(input.minRows);
  const maxRows = Number(input.maxRows);
  if (!Number.isInteger(minRows) || !Number.isInteger(maxRows) || minRows < 0 || maxRows < minRows || maxRows > 100000) {
    throw new Error('Enter a valid row range between 0 and 100,000.');
  }
  if (columns.length > 50 || columns.some(column => column.length > 100)) throw new Error('Use up to 50 column names of 100 characters each.');
  const uniqueEmails = Boolean(input.uniqueEmails);
  const validEmails = Boolean(input.validEmails);
  if ((uniqueEmails || validEmails) && !columns.includes('email')) columns.push('email');
  return { columns, minRows, maxRows, uniqueEmails, validEmails };
}

export function checkCsv(text, checks) {
  let records;
  try {
    records = parse(text, { bom: true, skip_empty_lines: true, relax_column_count: false });
  } catch {
    return { passed: false, rowCount: 0, checks: [{ name: 'CSV structure', passed: false, detail: 'The file could not be parsed as a consistent CSV.' }] };
  }
  const headers = (records.shift() ?? []).map(value => value.trim());
  const rows = records;
  const missing = checks.columns.filter(column => !headers.includes(column));
  const results = [
    { name: 'CSV structure', passed: headers.length > 0 && headers.every(Boolean) && new Set(headers).size === headers.length, detail: 'A nonempty, unique header is required.' },
    { name: 'Required columns', passed: missing.length === 0, detail: missing.length ? `Missing ${missing.length} required column(s).` : 'All required columns are present.' },
    { name: 'Row count', passed: rows.length >= checks.minRows && rows.length <= checks.maxRows, detail: `${rows.length} rows, expected ${checks.minRows}–${checks.maxRows}.` },
  ];
  const emailIndex = headers.indexOf('email');
  const emails = emailIndex < 0 ? [] : rows.map(row => row[emailIndex].trim().toLowerCase());
  if (checks.uniqueEmails) {
    const passed = emailIndex >= 0 && emails.every(Boolean) && new Set(emails).size === emails.length;
    results.push({ name: 'Unique emails', passed, detail: passed ? 'Email values are unique.' : 'Email column is missing, blank, or contains duplicates.' });
  }
  if (checks.validEmails) {
    const passed = emailIndex >= 0 && emails.every(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
    results.push({ name: 'Email format', passed, detail: passed ? 'All email values match the expected format.' : 'One or more email values have an invalid format.' });
  }
  return { passed: results.every(result => result.passed), rowCount: rows.length, checks: results };
}
