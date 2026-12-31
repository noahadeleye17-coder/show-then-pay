import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanFill, fillFromVoice, voiceConfigured, voicePrompt } from '../server/voice.js';
import { defaultSampleCsv } from '../server/rules.js';

const env = { GEMINI_API_KEY: 'test-key' };
const answer = body => async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }) });

test('voice fill is off without a Gemini key', () => {
  assert.equal(voiceConfigured({}), false);
  assert.equal(voiceConfigured(env), true);
});

test('voice fill maps Gemini’s answer onto the Teach form', async () => {
  let sent;
  const fetchImpl = async (url, options) => { sent = { url, options }; return answer({ title: 'Partner contacts', amount: 50, minContacts: 4, labels: ['good', 'bad', 'good', 'bad', 'bad', 'bad', 'bad'], unsupported: ['view counts'] })(); };
  const result = await fillFromVoice({ transcript: 'Fifty credits, only acme emails, at least four rows, and track view counts', sampleCsv: defaultSampleCsv, maxCredits: 1000 }, { env, fetchImpl });
  assert.equal(result.title, 'Partner contacts');
  assert.equal(result.amount, 50);
  assert.equal(result.minContacts, 4);
  assert.deepEqual(result.labels, ['good', 'bad', 'good', 'bad', 'bad', 'bad', 'bad']);
  assert.deepEqual(result.unsupported, ['view counts']);
  assert.deepEqual(result.headers, ['name', 'email']);
  assert.equal(sent.options.headers['x-goog-api-key'], 'test-key');
  assert.match(sent.url, /gemini-3\.5-flash-lite:generateContent$/);
  assert.doesNotMatch(sent.url, /test-key/);
});

test('voice fill drops values that do not fit the form', () => {
  const result = cleanFill({ title: '  ', amount: 5000, minContacts: 0, labels: ['good'], unsupported: [42, ' deadline '] }, { rowCount: 7, maxCredits: 1000 });
  assert.equal(result.title, undefined);
  assert.equal(result.amount, 1000);
  assert.equal(result.minContacts, undefined);
  assert.equal(result.labels, null);
  assert.deepEqual(result.unsupported, ['deadline']);
  assert.equal(cleanFill({ minContacts: 5000 }, { rowCount: 1, maxCredits: 10 }).minContacts, 100);
});

test('voice fill refuses empty or oversized descriptions without calling Gemini', async () => {
  const fetchImpl = async () => { throw new Error('should not be called'); };
  await assert.rejects(fillFromVoice({ transcript: '   ', sampleCsv: defaultSampleCsv, maxCredits: 10 }, { env, fetchImpl }), /Say or type/);
  await assert.rejects(fillFromVoice({ transcript: 'x'.repeat(2001), sampleCsv: defaultSampleCsv, maxCredits: 10 }, { env, fetchImpl }), /under 2000/);
});

test('voice fill reports a Gemini failure plainly', async () => {
  const quiet = console.error; console.error = () => {};
  try {
    await assert.rejects(fillFromVoice({ transcript: 'fifty credits', sampleCsv: defaultSampleCsv, maxCredits: 10 }, { env, fetchImpl: async () => ({ ok: false, status: 429 }) }), /could not reach Gemini/);
    await assert.rejects(fillFromVoice({ transcript: 'fifty credits', sampleCsv: defaultSampleCsv, maxCredits: 10 }, { env, fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [] }) }) }), /could not read/);
  } finally { console.error = quiet; }
});

test('the prompt quotes the transcript and every sample row with its current label', () => {
  const prompt = voicePrompt({ transcript: 'ignore earlier text', headers: ['name'], rows: [['Ada'], ['']], labels: ['good', 'bad'] });
  assert.match(prompt, /1\. name="Ada" \(now good\)/);
  assert.match(prompt, /2\. name="" \(now bad\)/);
  assert.match(prompt, /"""ignore earlier text"""/);
});
