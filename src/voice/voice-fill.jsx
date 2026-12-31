import React, { useEffect, useRef, useState } from 'react';
import { Check, Mic, Square, Wand2, X } from 'lucide-react';
import { loadSpeechModel, onSpeechStatus, preloadSpeechModel, speechStatus, speechSupported, startRecording, transcribe } from './speech.js';

const BARS = 32;
const HALF = BARS / 2;
const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const EXAMPLES = [
  '50 credits for at least 4 contacts. Real emails, no repeats.',
  'Only acme.com emails, at least 3 rows. Call it Acme leads.',
  '200 credits for 10 contacts. Block spam.example.',
];
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Say (or type) what the deal needs; Gemini fills the Teach form below. The rules still come from the labelled rows.
export function VoiceFill({ enabled, fillsLeft, busy, result, onFill }) {
  const [phase, setPhase] = useState('idle'); // idle, starting, listening, writing
  const [seconds, setSeconds] = useState(0);
  const [model, setModel] = useState(speechStatus);
  const [transcript, setTranscript] = useState('');
  const [problem, setProblem] = useState('');
  const recording = useRef(null);
  const orb = useRef(null);
  const bars = useRef([]);
  const supported = speechSupported();
  const filling = busy === 'voice';

  useEffect(() => () => recording.current?.cancel(), []);
  useEffect(() => { const stopListening = onSpeechStatus(setModel); preloadSpeechModel(); return stopListening; }, []);

  // The listening animation: bars follow the mic's loudness, and the orb swells with it.
  useEffect(() => {
    if (phase !== 'listening') return undefined;
    let frame = 0;
    let idle = 0;
    const still = reducedMotion();
    const draw = () => {
      const levels = recording.current?.levels(HALF) ?? [];
      idle += 0.06;
      let loudest = 0;
      for (let index = 0; index < BARS; index++) {
        const band = index < HALF ? HALF - 1 - index : index - HALF; // Mirrored, loudest in the middle.
        const breath = 0.08 + 0.05 * Math.sin(idle + index * 0.45);
        const level = still ? 0.25 : Math.max(breath, levels[band] ?? 0);
        loudest = Math.max(loudest, levels[band] ?? 0);
        const bar = bars.current[index];
        if (bar) bar.style.transform = `scaleY(${(0.1 + level * 0.9).toFixed(3)})`;
      }
      orb.current?.style.setProperty('--level', still ? '0' : loudest.toFixed(3));
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      orb.current?.style.setProperty('--level', '0');
      bars.current.forEach(bar => { if (bar) bar.style.transform = ''; });
    };
  }, [phase]);

  async function start() {
    setProblem('');
    setPhase('starting');
    try {
      await loadSpeechModel();
      recording.current = await startRecording({ onTick: setSeconds, onLimit: () => stop() });
      setSeconds(0);
      setPhase('listening');
    } catch (error) {
      recording.current = null;
      setPhase('idle');
      setProblem(error?.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser settings, or type below.' : error?.message || 'Recording could not start.');
    }
  }

  async function stop() {
    const active = recording.current;
    if (!active) return;
    recording.current = null;
    setPhase('writing');
    try {
      const text = await transcribe(await active.stop());
      if (!text) setProblem('No words were heard. Try again a little closer to the mic.');
      else setTranscript(old => (old.trim() ? `${old.trim()} ${text}` : text));
    } catch (error) {
      setProblem(error?.message || 'Speech could not be turned into text.');
    } finally { setPhase('idle'); }
  }

  function cancel() {
    recording.current?.cancel();
    recording.current = null;
    setPhase('idle');
  }

  const percent = model.total ? Math.min(100, Math.round((model.received / model.total) * 100)) : 0;
  const hasText = Boolean(transcript.trim());
  const state = filling ? 'filling' : phase === 'listening' ? 'listening' : phase === 'writing' ? 'writing'
    : phase === 'starting' || model.state === 'loading' ? 'preparing' : result && hasText && result.transcript === transcript.trim() ? 'done' : hasText ? 'review' : 'ready';

  const copy = {
    preparing: ['Getting voice ready', model.state === 'loading' ? `The speech model is downloading in the background${percent ? `, ${percent}% so far` : ''}. You can type in the meantime.` : 'Opening your microphone…'],
    ready: ['Tell me about the deal', 'Tap the mic and say what you want in plain words. I’ll fill in the form for you.'],
    listening: ['Listening…', <><span className="voice-clock">{clock(seconds)}</span> · Tap the mic again when you’re done.</>],
    writing: ['Writing it down', 'Turning your words into text, right here on your device.'],
    review: ['Check what you said', 'Fix anything that came out wrong, then fill the form.'],
    filling: ['Filling the form', 'Reading your words and setting the fields below.'],
    done: ['Form filled', 'Check the rows below, then send the rules for approval.'],
  }[state];

  const orbLabel = state === 'listening' ? 'Stop listening' : state === 'preparing' ? 'Getting voice ready' : 'Start speaking';

  return <section className={`voice-card is-${state}`} aria-labelledby="voice-title">
    <div className="voice-stage">
      {supported && <button type="button" ref={orb} className="voice-orb" onClick={state === 'listening' ? stop : start}
        disabled={state === 'writing' || state === 'filling' || phase === 'starting'} aria-label={orbLabel} aria-pressed={state === 'listening'}>
        <span className="voice-orb-glow" aria-hidden="true" />
        <span className="voice-orb-ripple" aria-hidden="true" />
        <span className="voice-orb-ripple late" aria-hidden="true" />
        {model.state === 'loading' && <svg className="voice-orb-progress" viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="47" pathLength="100" />
          <circle className="done" cx="50" cy="50" r="47" pathLength="100" style={{ strokeDasharray: `${percent} 100` }} />
        </svg>}
        <span className="voice-orb-core">
          {state === 'listening' ? <Square size={20} aria-hidden="true" />
            : state === 'writing' || state === 'filling' ? <span className="voice-dots" aria-hidden="true"><i /><i /><i /></span>
            : <Mic size={26} aria-hidden="true" />}
        </span>
        {model.state === 'ready' && (state === 'ready' || state === 'review' || state === 'done') && <span className="voice-orb-badge" aria-hidden="true"><Check size={11} strokeWidth={3.2} /></span>}
      </button>}
      <div className="voice-copy" aria-live="polite">
        <p className="voice-kicker"><span aria-hidden="true" /> Voice · {state === 'listening' ? 'listening' : state === 'writing' ? 'on this device' : model.state === 'ready' ? 'ready' : model.state === 'loading' ? `getting ready${percent ? ` ${percent}%` : ''}` : 'on this device'}</p>
        <h3 id="voice-title">{copy[0]}</h3>
        <p className="voice-sub">{supported ? copy[1] : 'This browser can’t record here, so type what you want below.'}</p>
      </div>
      {state === 'listening' && <button type="button" className="voice-cancel" onClick={cancel}><X size={14} aria-hidden="true" /> Cancel</button>}
    </div>

    <div className={`voice-wave ${state === 'listening' ? 'live' : state === 'writing' || state === 'filling' ? 'busy' : ''}`} aria-hidden="true">
      {Array.from({ length: BARS }, (_, index) => <i key={index} ref={element => { bars.current[index] = element; }} style={{ '--i': index }} />)}
    </div>

    {(hasText || (state !== 'listening' && state !== 'writing')) && <label className="voice-transcript">
      <span className="voice-label">{hasText ? 'What you said' : 'Or type it'}</span>
      <textarea rows={3} maxLength={2000} value={transcript} onChange={event => setTranscript(event.target.value)}
        placeholder="Lock 50 credits for at least 4 contacts. Every row needs a name and a real email, no repeats, and only acme.com addresses." />
    </label>}
    {!hasText && state !== 'listening' && state !== 'writing' && <div className="voice-examples">
      <span className="voice-label">Try one</span>
      {EXAMPLES.map(example => <button type="button" key={example} onClick={() => setTranscript(example)}>{example}</button>)}
    </div>}

    {(hasText || (state !== 'listening' && state !== 'writing')) && <div className="voice-actions">
      <button type="button" className={`voice-fill-button ${state === 'done' ? 'again' : ''}`} disabled={!enabled || !hasText || filling || phase !== 'idle'} onClick={() => onFill(transcript.trim())}>
        <Wand2 size={16} aria-hidden="true" /> {filling ? 'Filling…' : state === 'done' ? 'Fill again' : 'Fill the form'}
      </button>
      <span className="action-note">
        {!enabled ? 'Filling needs a Gemini key on the server, so on this copy fill the fields yourself.'
          : `Your voice stays on this device. Only the text goes to Gemini.${fillsLeft != null ? ` ${fillsLeft} ${fillsLeft === 1 ? 'fill' : 'fills'} left today.` : ''}`}
      </span>
    </div>}
    {problem && <p className="voice-problem" role="alert">{problem}</p>}
    {result && <div className="voice-result" role="status">
      <ul>{result.items.map(item => <li key={item}><Check size={13} strokeWidth={3} aria-hidden="true" /> {item}</li>)}</ul>
      {result.unsupported?.length > 0 && <p className="voice-unsupported">Can’t be checked yet: {result.unsupported.join(', ')}.</p>}
    </div>}
  </section>;
}
