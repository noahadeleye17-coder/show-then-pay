import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { LimitError, today, writeJson } from './visitors.js';

// Null when the address is missing or internal, so visitors behind a proxy never share one limit by accident.
export function clientIp(req) {
  const value = String(req.headers['fly-client-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)).trim();
  if (!isIP(value)) return null;
  if (/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe80)/i.test(value)) return null;
  return value;
}

// Daily caps on files sent to Box. Saved to disk so a restart does not reset them.
export class BoxBudget {
  constructor(path, { perDay = 200, perAddress = 40 } = {}) {
    Object.assign(this, { path, perDay, perAddress, state: null });
  }

  async load() {
    try { this.state = JSON.parse(await readFile(this.path, 'utf8')); } catch { /* First run. */ }
    this.roll();
    return this;
  }

  roll() {
    if (this.state?.day !== today()) this.state = { day: today(), total: 0, salt: randomBytes(16).toString('hex'), addresses: {} };
  }

  async take(ip) {
    this.roll();
    const { state } = this;
    const key = ip && createHash('sha256').update(state.salt + ip).digest('hex').slice(0, 24);
    if (state.total >= this.perDay) throw new LimitError('Today’s limit for Box deliveries has been reached. It resets at midnight UTC.');
    if (key && (state.addresses[key] ?? 0) >= this.perAddress) throw new LimitError('Your network has reached today’s limit for Box deliveries. It resets at midnight UTC.');
    state.total++;
    if (key) state.addresses[key] = (state.addresses[key] ?? 0) + 1;
    await writeJson(this.path, state);
  }
}

export function requestLimiter(max, windowMs = 60000) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [key, item] of hits) if (item.until < now) hits.delete(key); }, windowMs).unref();
  return key => {
    const now = Date.now();
    let item = hits.get(key);
    if (!item || item.until < now) hits.set(key, item = { count: 0, until: now + windowMs });
    if (++item.count > max) throw new LimitError('Too many requests. Wait a minute and try again.');
  };
}
