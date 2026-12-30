import { isDeepStrictEqual } from 'node:util';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;
const MAX_RECEIPT_BYTES = 1024 * 1024;

export function boxConfigured() {
  return Boolean(process.env.BOX_GATEWAY_URL && process.env.BOX_INBOX_FOLDER_ID && process.env.BOX_RECEIPTS_FOLDER_ID);
}

function numericId(id) {
  if (!/^\d+$/.test(String(id))) throw new Error('A numeric Box ID is required.');
  return String(id);
}

// The connector's Box login lasts about an hour. The first request after it expires can fail with a 500 while
// the gateway renews it, so server errors are retried before a visitor sees them.
const RETRY_DELAYS = (process.env.BOX_RETRY_DELAYS_MS ?? '1000,2000,4000,6000,8000').split(',').map(Number);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createBoxClient(baseUrl = process.env.BOX_GATEWAY_URL, fetcher = fetch, retryDelays = RETRY_DELAYS) {
  const base = baseUrl?.replace(/\/$/, '');
  async function request(path, options = {}) {
    if (!base) throw new Error('Box is not configured.');
    for (let attempt = 0; ; attempt++) {
      const response = await fetcher(`${base}/${path}`, { ...options, signal: AbortSignal.timeout(30000) });
      if (response.ok) return response;
      await response.body?.cancel();
      if (response.status < 500 || attempt >= retryDelays.length) {
        throw Object.assign(new Error(`Box request failed (${response.status}).`), { boxStatus: response.status });
      }
      await wait(retryDelays[attempt]);
    }
  }
  async function upload(path, attributes, contents, type = 'application/json') {
    const form = new FormData();
    form.append('attributes', JSON.stringify(attributes));
    form.append('file', new Blob([contents], { type }), attributes.name);
    const result = await (await request(path, { method: 'POST', body: form })).json();
    if (!result.entries?.[0]?.id) throw new Error('Box did not return an uploaded file ID.');
    return String(result.entries[0].id);
  }
  return {
    async listFolder(folderId) {
      const id = numericId(folderId);
      const entries = [];
      let offset = 0;
      while (true) {
        const page = await (await request(`2.0/folders/${id}/items?limit=1000&offset=${offset}&fields=id,type,name,size,sha1,modified_at,created_at`)).json();
        if (!Array.isArray(page.entries)) throw new Error('Box returned an invalid folder listing.');
        entries.push(...page.entries);
        offset += page.entries.length;
        if (!page.entries.length || offset >= Number(page.total_count ?? offset)) break;
        if (offset >= 10000) throw new Error('Box folder exceeds the demo listing limit.');
      }
      return entries.filter(item => item.type === 'file');
    },
    async readFile(file, limit = MAX_CSV_BYTES) {
      const id = numericId(file.id);
      const metadata = await (await request(`2.0/files/${id}?fields=id,name,size`)).json();
      const size = Number(metadata.size);
      if (metadata.size == null || !Number.isSafeInteger(size) || size < 0 || size > limit) throw new Error('Box file size is missing or exceeds the demo limit.');
      const response = await request(`2.0/files/${id}/content`);
      if (!response.body) throw new Error('Box returned an empty response.');
      const chunks = [];
      let length = 0;
      for await (const chunk of response.body) {
        length += chunk.byteLength;
        if (length > limit) throw new Error('Box file exceeds the demo limit.');
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString('utf8');
    },
    uploadFile(folderId, name, contents, type) {
      return upload('upload/files/content', { name, parent: { id: numericId(folderId) } }, contents, type);
    },
    uploadVersion(fileId, name, contents, type) {
      return upload(`upload/files/${numericId(fileId)}/content`, { name }, contents, type);
    },
  };
}

function withoutKeys(value, keys) {
  if (!value || typeof value !== 'object') return value;
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

export async function ensureJsonFile(client, folderId, name, candidate, { ignoreKeys = [] } = {}) {
  const files = await client.listFolder(folderId);
  const existing = files.find(file => file.name === name);
  if (existing) {
    let saved;
    try { saved = JSON.parse(await client.readFile(existing, MAX_RECEIPT_BYTES)); }
    catch { throw new Error('Existing receipt could not be read.'); }
    if (!isDeepStrictEqual(withoutKeys(saved, ignoreKeys), withoutKeys(candidate, ignoreKeys))) {
      throw new Error('Existing receipt does not match this deal.');
    }
    return { id: String(existing.id), receipt: saved };
  }
  const id = await client.uploadFile(folderId, name, JSON.stringify(candidate, null, 2));
  return { id, receipt: candidate };
}

export async function ensureReceipt(client, folderId, receipt, fileName) {
  const name = fileName ?? `receipt-${receipt.dealId}.json`;
  if (!receipt || typeof receipt.settledAt !== 'string' || !Number.isFinite(Date.parse(receipt.settledAt))) {
    throw new Error('Receipt is missing a valid settledAt timestamp.');
  }
  return ensureJsonFile(client, folderId, name, receipt, { ignoreKeys: ['settledAt', 'receiptHash'] });
}

export async function ensureFixList(client, folderId, fixList, fileName) {
  const name = fileName ?? `fixes-${fixList.dealId}-attempt-${fixList.attempt}.json`;
  return ensureJsonFile(client, folderId, name, fixList, { ignoreKeys: ['createdAt'] });
}
