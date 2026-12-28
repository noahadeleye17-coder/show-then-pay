import { randomUUID } from 'node:crypto';
import { boxConfigured, createBoxClient, ensureReceipt, MAX_CSV_BYTES } from '../server/box.js';

if (!boxConfigured()) {
  console.error('Set BOX_GATEWAY_URL, BOX_INBOX_FOLDER_ID and BOX_RECEIPTS_FOLDER_ID first.');
  process.exitCode = 1;
} else {
  try {
    const client = createBoxClient();
    const files = await client.listFolder(process.env.BOX_INBOX_FOLDER_ID);
    const csv = files.find(file => /\.csv$/i.test(file.name) && file.size != null && Number(file.size) <= MAX_CSV_BYTES);
    if (!csv) throw new Error('Inbox needs a sample CSV of at most 5 MB.');
    const text = await client.readFile(csv);
    const receipt = { dealId: `connector-check-${randomUUID()}`, kind: 'connector-check', bytes: Buffer.byteLength(text), settledAt: new Date().toISOString() };
    const saved = await ensureReceipt(client, process.env.BOX_RECEIPTS_FOLDER_ID, receipt);
    console.log(`Box check passed. Listed ${files.length} files, downloaded ${receipt.bytes} bytes, uploaded receipt ${saved.id}.`);
  } catch (error) {
    console.error(`Box check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
