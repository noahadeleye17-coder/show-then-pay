import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initialLedger, normalizeLedger } from './ledger.js';

const COOKIE = 'azukari_visitor';
const HOUR = 60 * 60 * 1000;

export class LimitError extends Error {
  constructor(message, status = 429) { super(message); this.status = status; }
}

export function today(now = Date.now()) { return new Date(now).toISOString().slice(0, 10); }

// The cookie holds a random secret. Only its hash is used as the key and stored on disk.
export function visitorKey(req, res) {
  const match = /(?:^|;\s*)azukari_visitor=([A-Za-z0-9_-]{32})(?:;|$)/.exec(req.headers.cookie ?? '');
  const secret = match?.[1] ?? randomBytes(24).toString('base64url');
  if (!match) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`);
  }
  return createHash('sha256').update(secret).digest('hex').slice(0, 40);
}

export async function writeJson(path, value) {
  await writeFile(`${path}.tmp`, JSON.stringify(value));
  await rename(`${path}.tmp`, path);
}

export class VisitorStore {
  constructor(dir, { maxVisitors = 400 } = {}) {
    this.dir = dir;
    this.maxVisitors = maxVisitors;
    this.visitors = new Map();
  }

  async load() {
    await mkdir(this.dir, { recursive: true });
    for (const name of await readdir(this.dir)) {
      if (!/^[0-9a-f]{40}\.json$/.test(name)) continue;
      try {
        const saved = JSON.parse(await readFile(join(this.dir, name), 'utf8'));
        this.visitors.set(name.slice(0, 40), { ledger: normalizeLedger(saved.ledger), usage: saved.usage ?? {}, seen: Number(saved.seen) || 0, pending: Promise.resolve() });
      } catch { console.error(`Skipped an unreadable workspace file: ${name}`); }
    }
    return this;
  }

  // Reading never creates a workspace, so crawlers cost nothing.
  read(key) {
    const visitor = this.visitors.get(key);
    if (visitor) visitor.seen = Date.now();
    return visitor?.ledger ?? initialLedger();
  }

  usage(key) {
    const usage = this.visitors.get(key)?.usage;
    return usage?.day === today() ? usage : { day: today(), deals: 0, sends: 0 };
  }

  makeRoom() {
    if (this.visitors.size < this.maxVisitors) return;
    const [oldest] = [...this.visitors].sort((a, b) => a[1].seen - b[1].seen);
    if (!oldest || Date.now() - oldest[1].seen < HOUR) throw new LimitError('The demo is full right now. Please try again later.', 503);
    this.visitors.delete(oldest[0]);
    oldest[1].pending = oldest[1].pending.then(() => rm(join(this.dir, `${oldest[0]}.json`), { force: true })).catch(() => {});
  }

  // Changes to one workspace run in order. Other workspaces never wait for them.
  change(key, action, { create = false } = {}) {
    let visitor = this.visitors.get(key);
    if (!visitor) {
      if (!create) return Promise.reject(new LimitError('Deal not found.', 404));
      this.makeRoom();
      visitor = { ledger: initialLedger(), usage: {}, seen: Date.now(), pending: Promise.resolve() };
      this.visitors.set(key, visitor);
    }
    const operation = visitor.pending.then(async () => {
      const next = structuredClone(visitor.ledger);
      const usage = { ...this.usage(key) };
      const result = await action(next, usage);
      await writeJson(join(this.dir, `${key}.json`), { ledger: next, usage, seen: visitor.seen });
      visitor.ledger = next;
      visitor.usage = usage;
      return result;
    });
    visitor.pending = operation.catch(() => {});
    return operation;
  }

  // Workspaces with a locked deal that someone has looked at recently.
  waiting(activeMs = HOUR) {
    const since = Date.now() - activeMs;
    return [...this.visitors].filter(([, visitor]) => visitor.seen > since && visitor.ledger.deals.some(deal => deal.status === 'locked'));
  }
}
