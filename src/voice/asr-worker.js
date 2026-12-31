// Speech to text on the visitor's device with Telegram's TinyASR (Apache 2.0, github.com/dkaraush/tinyasr).
// One-thread WebAssembly build, so the page needs no cross-origin isolation headers. Audio never leaves the browser.
// In: { type: 'load', base, cache } then { type: 'transcribe', id, pcm } (mono 16 kHz Float32).
// Out: progress (per file), unpacking, retrying, ready, text, error.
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
// downloads it with progress and stores it there for next time. A download that ends short is never stored.
let cacheName = null;
const openCache = () => (cacheName && typeof caches !== 'undefined' ? caches.open(cacheName).catch(() => null) : Promise.resolve(null));
async function download(url, onProgress, { fresh = false } = {}) {
  const cache = await openCache();
  const stored = fresh ? null : await cache?.match(url).catch(() => null);
  if (stored) { const buffer = await stored.arrayBuffer(); onProgress(buffer.byteLength, buffer.byteLength); return { buffer, cached: true }; }
  const response = await fetch(url, { cache: fresh ? 'reload' : 'default' });
  if (!response.ok || !response.body) throw new Error(`Could not download ${url.split('/').pop()} (${response.status}).`);
  const encoded = response.headers.get('content-encoding');
  const total = encoded && encoded !== 'identity' ? 0 : Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const parts = [];
  let received = 0;
  onProgress(0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    onProgress(received, total);
  }
  if (total && received !== total) throw new Error('The download was cut off. Check your connection and try again.');
  const blob = new Blob(parts);
  if (cache) await cache.put(url, new Response(blob, { headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' } })).catch(() => {});
  return { buffer: await blob.arrayBuffer(), cached: false };
}

const FILES = ['tinyasr.wasm', 'silero_vad.onnx.gz', 'en-es-it-pt.tzf.gz'];

async function setUp(base, fresh) {
  const report = file => (received, total) => postMessage({ type: 'progress', file, received, total });
  const [wasm, vad, asr] = await Promise.all(FILES.map(file => download(`${base}${file}`, report(file), { fresh })));
  postMessage({ type: 'unpacking' });
  const { instance } = await WebAssembly.instantiate(wasm.buffer, { env: { now: () => performance.now() / 1000 } });
  x = instance.exports;
  const a = put(new Uint8Array(await gunzip(asr.buffer)));
  const v = put(new Uint8Array(await gunzip(vad.buffer)));
  const error = x.tinyasr_alloc(256);
  bytes()[error] = 0;
  model = x.tinyasr_load(a[0], a[1], v[0], v[1], error, 256);
  free(a); free(v);
  const reason = read(error);
  x.tinyasr_dealloc(error, 256);
  if (!model) throw new Error(reason || 'The speech model could not be loaded.');
}

async function load(base, cache) {
  if (model) return;
  cacheName = cache || null;
  try {
    await setUp(base, false);
  } catch (error) {
    // A stored copy may be damaged. Throw it away and download everything once more before giving up.
    const stored = await openCache();
    if (!stored) throw error;
    await Promise.all(FILES.map(file => stored.delete(`${base}${file}`).catch(() => false)));
    x = null; model = 0;
    postMessage({ type: 'retrying' });
    await setUp(base, true);
  }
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
