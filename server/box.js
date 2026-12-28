// Box is accessed through the Sprite connector gateway when configured.
export function boxConfigured() {
  return Boolean(process.env.BOX_GATEWAY_URL && process.env.BOX_RECEIPT_FOLDER_ID);
}

function gatewayUrl(path) {
  return `${process.env.BOX_GATEWAY_URL.replace(/\/$/, '')}/${path}`;
}

export async function readBoxFile(id) {
  if (!/^\d+$/.test(id)) throw new Error('Enter a numeric Box file ID.');
  const response = await fetch(gatewayUrl(`2.0/files/${id}/content`), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Box download failed (${response.status}).`);
  const text = await response.text();
  if (Buffer.byteLength(text) > 5 * 1024 * 1024) throw new Error('CSV exceeds the 5 MB demo limit.');
  return text;
}

export async function saveBoxReceipt(receipt) {
  const form = new FormData();
  const name = `receipt-${receipt.dealId}.json`;
  form.append('attributes', JSON.stringify({ name, parent: { id: process.env.BOX_RECEIPT_FOLDER_ID } }));
  form.append('file', new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }), name);
  const response = await fetch(gatewayUrl('upload/files/content'), { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Box receipt upload failed (${response.status}).`);
  const result = await response.json();
  const id = result.entries?.[0]?.id;
  if (!id) throw new Error('Box did not return a receipt file ID.');
  return String(id);
}
