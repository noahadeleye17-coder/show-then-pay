import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, Square, Wand2 } from 'lucide-react';
import { loadSpeechModel, onSpeechStatus, preloadSpeechModel, speechStatus, speechSupported, startRecording, transcribe } from './speech.js';

const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Say (or type) what the deal needs; Gemini fills the Teach form below. The rules still come from the labelled rows.
export function VoiceFill({ enabled, fillsLeft, busy, result, onFill }) {
  const [phase, setPhase] = useState('idle');
  const [seconds, setSeconds] = useState(0);
  const [model, setModel] = useState(speechStatus);
  const [transcript, setTranscript] = useState('');
  const [problem, setProblem] = useState('');
  const recording = useRef(null);
  const supported = speechSupported();
  const filling = busy === 'voice';

  useEffect(() => () => recording.current?.cancel(), []);
  useEffect(() => { const stopListening = onSpeechStatus(setModel); preloadSpeechModel(); return stopListening; }, []);

  async function start() {
    setProblem('');
    try {
      setPhase('loading');
      await loadSpeechModel();
      recording.current = await startRecording({ onTick: setSeconds, onLimit: () => stop() });
      setSeconds(0);
      setPhase('recording');
    } catch (error) {
      recording.current = null;
      setPhase('idle');
      setProblem(error?.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser, or type below.' : error?.message || 'Recording could not start.');
    }
  }

  async function stop() {
    const active = recording.current;
    if (!active) return;
    recording.current = null;
    setPhase('transcribing');
    try {
      const text = await transcribe(await active.stop());
      if (!text) setProblem('No words were heard. Try again a little closer to the mic.');
      else setTranscript(old => (old.trim() ? `${old.trim()} ${text}` : text));
    } catch (error) {
      setProblem(error?.message || 'Speech could not be turned into text.');
    } finally { setPhase('idle'); }
  }

  const listening = phase === 'recording';
  const percent = model.total ? Math.round((model.received / model.total) * 100) : 0;
  const preparing = model.state === 'loading' ? (model.unpacking || percent >= 100 ? 'Almost ready' : `Getting ready ${percent}%`) : '';
  const micLabel = listening ? `Stop · ${clock(seconds)}` : phase === 'transcribing' ? 'Writing it down…' : phase === 'loading' ? (preparing || 'Getting ready') : 'Speak';

  return <div className="voice-fill" aria-labelledby="voice-title">
    <div className="voice-head">
      <div>
        <h3 id="voice-title"><AudioLines size={17} aria-hidden="true" /> Describe the deal</h3>
        <p>Say what you want in plain words. Your voice is turned into text on this device, then the text fills the form below.</p>
      </div>
      {supported && <button type="button" className={`voice-mic ${listening ? 'live' : ''}`} disabled={phase === 'loading' || phase === 'transcribing' || filling} onClick={listening ? stop : start} aria-pressed={listening}
        title={model.state === 'ready' ? 'Speech model ready on this device' : model.state === 'loading' ? 'Getting the speech model ready in the background' : undefined}>
        {listening ? <Square size={15} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
        <span>{micLabel}</span>
        {phase === 'idle' && model.state === 'loading' && <span className="voice-ready loading">{percent >= 100 || model.unpacking ? '…' : `${percent}%`}</span>}
        {phase === 'idle' && model.state === 'ready' && <span className="voice-ready ready" aria-hidden="true" />}
      </button>}
    </div>
    <label className="voice-transcript">
      <span className="sr-only">What you want</span>
      <textarea rows={3} maxLength={2000} value={transcript} onChange={event => setTranscript(event.target.value)}
        placeholder="For example: lock 50 credits for at least 4 contacts. Every row needs a name and a real email, no repeats, and only acme.com addresses." />
    </label>
    <div className="voice-actions">
      <button type="button" className="secondary" disabled={!enabled || !transcript.trim() || filling || phase !== 'idle'} onClick={() => onFill(transcript.trim())}>
        <Wand2 size={15} aria-hidden="true" /> {filling ? 'Filling…' : 'Fill the form'}
      </button>
      <span className="action-note">
        {!enabled ? 'Filling needs a Gemini key on the server, so on this copy fill the fields yourself.'
          : !supported ? 'This browser cannot record here, so type what you want instead.'
          : `Only the text goes to Gemini.${fillsLeft != null ? ` ${fillsLeft} ${fillsLeft === 1 ? 'fill' : 'fills'} left today.` : ''}`}
      </span>
    </div>
    {problem && <p className="voice-problem" role="alert">{problem}</p>}
    {result && <div className="voice-result" role="status">
      <strong>Filled from your words.</strong> {result.summary} Check the rows, then send the rules for approval.
      {result.unsupported?.length > 0 && <span className="voice-unsupported"> These can’t be checked yet: {result.unsupported.join(', ')}.</span>}
    </div>}
  </div>;
}
