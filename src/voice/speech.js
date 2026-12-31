// The page side of on-device speech to text: records the mic, turns it into 16 kHz mono, and asks the worker for text.
const BASE = '/asr/';
const MAX_SECONDS = 60;
let worker = null;
let ready = null;
let nextId = 0;
const waiting = new Map();
let progressListener = null;
const FILES = ['tinyasr.wasm', 'silero_vad.onnx.gz', 'en-es-it-pt.tzf.gz'];
export const CACHE = 'azukari-speech-v1'; // Change the name when the model files change.

// One shared status for the Speak button: idle, loading (with progress), ready or error.
let status = { state: 'idle', received: 0, total: 0 };
const listeners = new Set();
function setStatus(next) { status = { ...status, ...next }; listeners.forEach(listener => listener(status)); }
export const speechStatus = () => status;
export function onSpeechStatus(listener) { listeners.add(listener); return () => listeners.delete(listener); }

export const speechSupported = () => typeof window !== 'undefined'
  && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder === 'function'
  && typeof WebAssembly === 'object' && typeof DecompressionStream === 'function' && typeof Worker === 'function';

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = event => {
    const message = event.data;
    if (message.type === 'progress') { progressListener?.(message); return; }
    const key = message.type === 'ready' ? 'load' : message.id ?? 'load';
    const item = waiting.get(key);
    waiting.delete(key);
    if (message.type === 'error') item?.reject(new Error(message.text));
    else item?.resolve(message.text);
  };
  worker.onerror = event => { event.preventDefault?.(); for (const item of waiting.values()) item.reject(new Error('The speech model stopped working. Reload the page and try again.')); waiting.clear(); };
  return worker;
}

const ask = (key, message) => new Promise((resolve, reject) => { waiting.set(key, { resolve, reject }); getWorker().postMessage(message, message.pcm ? [message.pcm.buffer] : []); });

// Downloads the model once (about 35 MB); the browser cache keeps it after that.
export function loadSpeechModel() {
  if (!ready) {
    progressListener = ({ received, total, unpacking }) => setStatus({ state: 'loading', received, total, unpacking: Boolean(unpacking) });
    setStatus({ state: 'loading', received: 0, total: 0, unpacking: false });
    ready = ask('load', { type: 'load', base: new URL(BASE, location.href).href, cache: CACHE })
      .then(() => setStatus({ state: 'ready' }))
      .catch(error => { ready = null; setStatus({ state: 'error' }); throw error; });
  }
  return ready;
}

// Skip the background download where it would cost the visitor: data saver on, or a 2G connection.
const lightConnection = () => { const connection = navigator.connection; return Boolean(connection?.saveData) || /(^|-)2g$/.test(connection?.effectiveType ?? ''); };
const whenIdle = run => {
  const go = () => (window.requestIdleCallback ? requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 1500));
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
};

// Landing page: download the model files into the browser's Cache Storage after the page has loaded, so they are
// there by the time the visitor opens the workspace. Files already stored are skipped.
export function prefetchSpeechFiles() {
  if (!speechSupported() || lightConnection() || typeof caches === 'undefined') return;
  whenIdle(async () => {
    try {
      const cache = await caches.open(CACHE);
      for (const file of FILES) {
        const url = new URL(`${BASE}${file}`, location.href).href;
        if (await cache.match(url)) continue;
        const response = await fetch(url);
        if (response.ok) await cache.put(url, response);
      }
    } catch { /* The workspace downloads whatever is missing. */ }
  });
}

// Workspace: load the model in the background after the page has loaded, so Speak is ready when it is pressed.
export function preloadSpeechModel() {
  if (!speechSupported() || lightConnection()) return;
  whenIdle(() => { loadSpeechModel().catch(() => {}); });
}

export async function transcribe(pcm) {
  await loadSpeechModel();
  const id = ++nextId;
  return ask(id, { type: 'transcribe', id, pcm });
}

// Starts recording. Resolves to { stop(), cancel() }; stop() resolves to 16 kHz mono Float32 audio.
export async function startRecording({ onTick, onLimit } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
  const recorder = new MediaRecorder(stream);
  const chunks = [];
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  const started = Date.now();
  const timer = setInterval(() => {
    const seconds = Math.floor((Date.now() - started) / 1000);
    onTick?.(seconds);
    if (seconds >= MAX_SECONDS) onLimit?.();
  }, 250);
  const done = new Promise(resolve => { recorder.onstop = resolve; });
  // A small analyser drives the listening animation: it reads loudness only and records nothing itself.
  let meter = null;
  try {
    const context = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = context.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.72;
    context.createMediaStreamSource(stream).connect(analyser);
    context.resume?.().catch(() => {});
    meter = { context, analyser, bins: new Uint8Array(analyser.frequencyBinCount) };
  } catch { /* The animation falls back to a gentle pulse. */ }
  const release = () => { clearInterval(timer); stream.getTracks().forEach(track => track.stop()); meter?.context.close().catch(() => {}); meter = null; };
  recorder.start(250);
  return {
    // Loudness per band, 0 to 1, for the waveform. Empty when there is no analyser.
    levels(count) {
      if (!meter) return [];
      meter.analyser.getByteFrequencyData(meter.bins);
      const usable = Math.floor(meter.bins.length * 0.7); // Speech sits in the lower bands.
      return Array.from({ length: count }, (_, index) => {
        const start = Math.floor((index / count) * usable);
        const end = Math.max(start + 1, Math.floor(((index + 1) / count) * usable));
        let sum = 0;
        for (let bin = start; bin < end; bin++) sum += meter.bins[bin];
        return Math.min(1, (sum / (end - start)) / 200);
      });
    },
    async stop() {
      if (recorder.state !== 'inactive') recorder.stop();
      await done;
      release();
      return toPcm(new Blob(chunks, { type: recorder.mimeType }));
    },
    cancel() { if (recorder.state !== 'inactive') recorder.stop(); release(); },
  };
}

async function toPcm(blob) {
  if (!blob.size) throw new Error('No sound was recorded. Check that your microphone is on.');
  const context = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const pcm = new Float32Array(audio.length);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < data.length; i++) pcm[i] += data[i] / audio.numberOfChannels;
    }
    return pcm;
  } finally { context.close?.(); }
}
