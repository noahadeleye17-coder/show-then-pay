// The page side of on-device speech to text: records the mic, turns it into 16 kHz mono, and asks the worker for text.
const BASE = '/asr/';
const MAX_SECONDS = 60;
let worker = null;
let ready = null;
let nextId = 0;
const waiting = new Map();
const FILES = ['tinyasr.wasm', 'silero_vad.onnx.gz', 'en-es-it-pt.tzf.gz'];
// Sizes on the server, used for the progress bar when the server doesn't send a size.
const SIZES = { 'tinyasr.wasm': 885977, 'silero_vad.onnx.gz': 1936861, 'en-es-it-pt.tzf.gz': 32201841 };
export const CACHE = 'azukari-speech-v1'; // Change the name when the model files change.
const STALL_MS = 45000;

// One shared status for the voice card.
// state: idle, loading, ready or error. While loading, stage is downloading or unpacking.
let status = { state: 'idle', stage: 'downloading', received: 0, total: 0, stalled: false, error: '' };
const listeners = new Set();
function setStatus(next) { status = { ...status, ...next }; listeners.forEach(listener => listener(status)); }
export const speechStatus = () => status;
export function onSpeechStatus(listener) { listeners.add(listener); return () => listeners.delete(listener); }

export const speechSupported = () => typeof window !== 'undefined'
  && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder === 'function'
  && typeof WebAssembly === 'object' && typeof DecompressionStream === 'function' && typeof Worker === 'function';

// Progress over all three files, so the bar moves from the first byte and only reaches 100% when everything is here.
let fileProgress = {};
let lastByte = 0;
let stallTimer = null;
function onProgress({ file, received, total }) {
  fileProgress[file] = { received, total: total || SIZES[file] || 0 };
  const sum = key => FILES.reduce((all, name) => all + (fileProgress[name]?.[key] ?? (key === 'total' ? SIZES[name] : 0)), 0);
  lastByte = Date.now();
  setStatus({ state: 'loading', stage: 'downloading', received: sum('received'), total: sum('total'), stalled: false });
}

function stopStallWatch() { clearInterval(stallTimer); stallTimer = null; }
function startStallWatch() {
  stopStallWatch();
  lastByte = Date.now();
  stallTimer = setInterval(() => {
    if (status.state !== 'loading' || status.stage !== 'downloading') return;
    if (Date.now() - lastByte > STALL_MS && !status.stalled) setStatus({ stalled: true });
  }, 2000);
}

function failAll(text) {
  for (const item of waiting.values()) item.reject(new Error(text));
  waiting.clear();
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = event => {
    const message = event.data;
    if (message.type === 'progress') { onProgress(message); return; }
    if (message.type === 'unpacking') { setStatus({ state: 'loading', stage: 'unpacking', stalled: false }); return; }
    if (message.type === 'retrying') { fileProgress = {}; setStatus({ state: 'loading', stage: 'downloading', received: 0, stalled: false }); lastByte = Date.now(); return; }
    const key = message.type === 'ready' ? 'load' : message.id ?? 'load';
    const item = waiting.get(key);
    waiting.delete(key);
    if (message.type === 'error') item?.reject(new Error(message.text));
    else item?.resolve(message.text);
  };
  worker.onerror = event => {
    event.preventDefault?.();
    const crashed = worker;
    worker = null; ready = null;
    crashed?.terminate();
    stopStallWatch();
    setStatus({ state: 'error', stalled: false, error: 'The speech model stopped working.' });
    failAll('The speech model stopped working. Tap Try again.');
  };
  return worker;
}

const ask = (key, message) => new Promise((resolve, reject) => { waiting.set(key, { resolve, reject }); getWorker().postMessage(message, message.pcm ? [message.pcm.buffer] : []); });

// Downloads the model once (about 35 MB) and keeps it loaded for every recording. The browser cache keeps the
// files after that, so a reload unpacks them from disk instead of downloading them again.
let generation = 0; // Bumped by Try again, so the abandoned download can't touch the new one.
export function loadSpeechModel() {
  if (!ready) {
    const mine = ++generation;
    fileProgress = {};
    setStatus({ state: 'loading', stage: 'downloading', received: 0, total: Object.values(SIZES).reduce((a, b) => a + b, 0), stalled: false, error: '' });
    startStallWatch();
    ready = ask('load', { type: 'load', base: new URL(BASE, location.href).href, cache: CACHE })
      .then(() => { if (mine !== generation) return; stopStallWatch(); setStatus({ state: 'ready', stalled: false, error: '' }); })
      .catch(error => {
        if (mine !== generation) throw error;
        stopStallWatch();
        console.warn('[Azukari voice] The speech model did not load:', error);
        // Start again from a clean worker next time, so a broken one is never reused.
        worker?.terminate(); worker = null; ready = null;
        setStatus({ state: 'error', stalled: false, error: error?.message || 'The speech model did not load.' });
        throw error;
      });
  }
  return ready;
}

// Throws away a stuck download and starts it again. Files already stored in the cache are not downloaded twice.
export function retrySpeechModel() {
  if (status.state === 'ready') return ready;
  failAll('Starting the download again.');
  worker?.terminate(); worker = null; ready = null;
  return loadSpeechModel();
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
