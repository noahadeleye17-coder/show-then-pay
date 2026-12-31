// Speech to text on the visitor's device with Telegram's TinyASR (Apache 2.0, github.com/dkaraush/tinyasr).
// One-thread WebAssembly build, so the page needs no cross-origin isolation headers. Audio never leaves the browser.
// In: { type: 'load', base } then { type: 'transcribe', id, pcm } (mono 16 kHz Float32). Out: progress, ready, text, error.
let x = null;
let model = 0;

const bytes = () => new Uint8Array(x.memory.buffer);
function put(data) { const pointer = x.tinyasr_alloc(data.length); bytes().set(data, pointer); return [pointer, data.length]; }
function free([pointer, length]) { x.tinyasr_dealloc(pointer, length); }
function read(pointer) {
  if (!pointer) return '';
  const memory = bytes();
  let end = pointer;
  while (memory[end]) end++;
  return new TextDecoder().decode(memory.slice(pointer, end));
}

async function gunzip(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer; // Already unpacked by the server.
  return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

// Reads a file from Cache Storage when the landing page (or an earlier visit) already stored it; otherwise
// downloads it with progress and stores it there for next time.
let cacheName = null;
async function download(url, onProgress) {
  const cache = cacheName && typeof caches !== 'undefined' ? await caches.open(cacheName).catch(() => null) : null;
  const stored = await cache?.match(url).catch(() => null);
  if (stored) { const buffer = await stored.arrayBuffer(); onProgress?.(buffer.byteLength, buffer.byteLength); return buffer; }
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Could not download ${url.split('/').pop()} (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const parts = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    onProgress?.(received, total);
  }
  const blob = new Blob(parts);
  cache?.put(url, new Response(blob, { headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' } })).catch(() => {});
  return blob.arrayBuffer();
}

async function load(base, cache) {
  if (model) return;
  cacheName = cache || null;
  const [wasm, vad] = await Promise.all([download(`${base}tinyasr.wasm`), download(`${base}silero_vad.onnx.gz`).then(gunzip)]);
  const asr = await gunzip(await download(`${base}en-es-it-pt.tzf.gz`, (received, total) => postMessage({ type: 'progress', received, total })));
  postMessage({ type: 'progress', received: 1, total: 1, unpacking: true });
  const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
  x = instance.exports;
  const a = put(new Uint8Array(asr));
  const v = put(new Uint8Array(vad));
  const error = x.tinyasr_alloc(256);
  bytes()[error] = 0;
  model = x.tinyasr_load(a[0], a[1], v[0], v[1], error, 256);
  free(a); free(v);
  const reason = read(error);
  x.tinyasr_dealloc(error, 256);
  if (!model) throw new Error(reason || 'The speech model could not be loaded.');
}

function transcribe(pcm) {
  const lang = put(new TextEncoder().encode('en\0'));
  const error = x.tinyasr_alloc(512);
  bytes()[error] = 0;
  const file = x.tinyasr_file_new(model, lang[0], 1, error, 512); // Beam 1: greedy, the fastest pass.
  const reason = read(error);
  free(lang); x.tinyasr_dealloc(error, 512);
  if (!file) throw new Error(reason || 'Speech recognition could not start.');
  const words = [];
  const drain = () => { for (let result; (result = x.tinyasr_file_next(file));) words.push(...JSON.parse(read(result))); };
  try {
    for (let offset = 0; offset < pcm.length; offset += 80000) {
      const chunk = pcm.subarray(offset, Math.min(offset + 80000, pcm.length));
      const pointer = x.tinyasr_alloc(chunk.length * 4);
      new Float32Array(x.memory.buffer, pointer, chunk.length).set(chunk);
      try { x.tinyasr_file_push(file, pointer, chunk.length); } finally { x.tinyasr_dealloc(pointer, chunk.length * 4); }
      drain();
    }
    x.tinyasr_file_finish(file);
    drain();
  } finally { x.tinyasr_file_free(file); }
  return words
    .filter(word => word.text && word.text.trim())
    .map((word, index) => (index && !word.join ? ' ' : '') + word.text)
    .join('')
    .trim();
}

onmessage = async event => {
  const message = event.data;
  try {
    if (message.type === 'load') {
      await load(message.base, message.cache);
      postMessage({ type: 'ready' });
    } else if (message.type === 'transcribe') {
      postMessage({ type: 'text', id: message.id, text: transcribe(message.pcm) });
    }
  } catch (error) {
    postMessage({ type: 'error', id: message.id, text: error?.message || String(error) });
  }
};
