/**
 * ElevenLabs Scribe (Stage 6): the request the lane sends and how an answer becomes a transcript.
 * A fake fetch only: no network, no key, no database (aiUsage is mocked).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanKeyterms, normalizeScribeResponse, shortLanguage, transcribeAudioBytes, wordsToSegments } from './elevenlabs.js';
import { transcribeRecording, type Recording } from './recording.js';
import { recordingProvider } from './lane.js';
import { AiBudgetRefusal, recordAiUsage, reserveAiBudget } from '../lib/aiUsage.js';
import { transcribeAudioUrl } from '../marketing/content/falTranscribe.js';

vi.mock('../lib/aiUsage.js', async (orig) => ({
  ...(await orig<typeof import('../lib/aiUsage.js')>()),
  reserveAiBudget: vi.fn(async () => null),
  recordAiUsage: vi.fn(async () => undefined),
}));
vi.mock('../marketing/content/ffmpegMedia.js', () => ({
  toTempFile: vi.fn(async (_bytes: Buffer, ext: string) => ({ dir: `/tmp/x-${ext}`, path: `/tmp/x-${ext}/in.${ext}` })),
  extractAudio: vi.fn(async () => Buffer.from('m4a-bytes')),
  probeDurationMs: vi.fn(async () => 12_000),
  cleanup: vi.fn(async () => undefined),
}));
vi.mock('../marketing/content/falTranscribe.js', async (orig) => ({
  ...(await orig<typeof import('../marketing/content/falTranscribe.js')>()),
  transcribeAudioUrl: vi.fn(),
}));
vi.mock('../fileAi/privateAudio.js', () => ({
  withPrivateAudio: vi.fn(async (_sb: unknown, _bytes: Buffer, read: (url: string) => Promise<unknown>) => read('https://signed/copy.m4a')),
  sweepPrivateAudio: vi.fn(async () => undefined),
}));

const track = { area: 'sales' as const, callSite: 'worker/transcription', operation: 'whatsapp_voice_note', feature: 'transcription' as const };
const SCRIBE = {
  language_code: 'ara', language_probability: 0.99, transcription_id: 'tr_1', audio_duration_secs: 12,
  text: 'السلام عليكم أبغى شقة 3 غرف بحدود 850 ألف',
  words: [
    { text: 'السلام', start: 0.1, end: 0.5, type: 'word' }, { text: ' ', start: 0.5, end: 0.6, type: 'spacing' },
    { text: 'عليكم', start: 0.6, end: 1.0, type: 'word' },
    { text: 'أبغى', start: 2.0, end: 2.3, type: 'word' }, { text: 'شقة', start: 2.3, end: 2.6, type: 'word' },
    { text: '3', start: 2.6, end: 2.8, type: 'word' }, { text: 'غرف', start: 2.8, end: 3.1, type: 'word' },
    { text: '(ضحك)', start: 3.1, end: 3.3, type: 'audio_event' },
    { text: 'بحدود', start: 3.3, end: 3.6, type: 'word' }, { text: '850', start: 3.6, end: 3.9, type: 'word' }, { text: 'ألف', start: 3.9, end: 4.2, type: 'word' },
  ],
};

function fakeFetch(status = 200, body: unknown = SCRIBE) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const formOf = (init: RequestInit) => init.body as FormData;

describe('the Scribe request', () => {
  beforeEach(() => { vi.mocked(recordAiUsage).mockClear(); vi.mocked(reserveAiBudget).mockClear(); });

  it('posts the bytes with the key header, Arabic forced, digits for numbers and no audio-event tags', async () => {
    const { impl, calls } = fakeFetch();
    const t = await transcribeAudioBytes(Buffer.from('m4a'), 12_000, { track, model: 'scribe_v3', language: 'ara', apiKey: 'k-test', fetchImpl: impl });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/speech-to-text');
    expect((calls[0].init.headers as Record<string, string>)['xi-api-key']).toBe('k-test');
    const form = formOf(calls[0].init);
    expect(form.get('model_id')).toBe('scribe_v3');
    expect(form.get('language_code')).toBe('ara');
    expect(form.get('numbers_format')).toBe('digits');
    expect(form.get('tag_audio_events')).toBe('false');
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(t).toMatchObject({ text: 'السلام عليكم أبغى شقة 3 غرف بحدود 850 ألف', language: 'ar', provider: 'elevenlabs', model: 'scribe_v3' });
    expect(t.segments.map((s) => s.text)).toEqual(['السلام عليكم', 'أبغى شقة 3 غرف بحدود 850 ألف']);
  });

  it('meters the call as transcription minutes after the budget hold', async () => {
    const { impl } = fakeFetch();
    const t = await transcribeAudioBytes(Buffer.from('m4a'), 12_000, { track, model: 'scribe_v3', language: 'ara', apiKey: 'k', fetchImpl: impl });
    expect(reserveAiBudget).toHaveBeenCalledWith(expect.objectContaining({ feature: 'transcription', callSite: 'worker/transcription' }));
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: 'elevenlabs', model: 'scribe_v3', status: 'ok', units: 0.2, unitKind: 'minute', requestId: 'tr_1' }));
    expect(t.costUsd).toBeCloseTo((12 / 3600) * 0.2, 6);
  });

  it('sends numbers_format only to v3, and asks for zero retention only when the config says so', async () => {
    const { impl, calls } = fakeFetch();
    await transcribeAudioBytes(Buffer.from('m4a'), null, { track, model: 'scribe_v2', language: null, zeroRetention: true, apiKey: 'k', fetchImpl: impl });
    const form = formOf(calls[0].init);
    expect(form.has('numbers_format')).toBe(false);
    expect(form.has('language_code')).toBe(false);
    expect(calls[0].url).toBe('https://api.elevenlabs.io/v1/speech-to-text?enable_logging=false');
  });

  it('throws a provider refusal with its status and records the failure', async () => {
    const { impl } = fakeFetch(403, '{"detail":{"message":"Only users from the enterprise or trial tier can use ZRM mode."}}');
    await expect(transcribeAudioBytes(Buffer.from('m4a'), 1000, { track, model: 'scribe_v3', language: 'ara', zeroRetention: true, apiKey: 'k', fetchImpl: impl }))
      .rejects.toThrow(/elevenlabs scribe_v3 403: .*ZRM/);
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: 'elevenlabs', status: 'error', units: 0 }));
  });

  it('never calls the provider when the budget refuses, or without a key', async () => {
    const { impl } = fakeFetch();
    vi.mocked(reserveAiBudget).mockRejectedValueOnce(new AiBudgetRefusal('budget_reached', 'transcription', null));
    await expect(transcribeAudioBytes(Buffer.from('m4a'), 1000, { track, model: 'scribe_v3', language: 'ara', apiKey: 'k', fetchImpl: impl })).rejects.toThrow();
    const saved = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    try {
      await expect(transcribeAudioBytes(Buffer.from('m4a'), 1000, { track, model: 'scribe_v3', language: 'ara', fetchImpl: impl })).rejects.toThrow('ELEVENLABS_API_KEY not set');
    } finally { if (saved !== undefined) process.env.ELEVENLABS_API_KEY = saved; }
    expect(impl).not.toHaveBeenCalled();
  });
});

describe('a Scribe answer', () => {
  it('drops direction marks: a tone came back as U+202B alone and is nothing said', () => {
    const t = normalizeScribeResponse({ language_code: 'ara', text: '‫', words: [{ text: '‫', start: 0, end: 0.02, type: 'word' }], audio_duration_secs: 2 }, 2000, 'scribe_v3', {});
    expect(t).toMatchObject({ text: '', language: 'none', segments: [] });
  });

  it('collapses a decoder loop and keeps the language code short', () => {
    const t = normalizeScribeResponse({ language_code: 'ara', text: 'لا لا لا لا لا لا تمام', words: [] }, 1000, 'scribe_v3', {});
    expect(t.text).toBe('لا تمام');
    expect(shortLanguage('eng')).toBe('en');
    expect(shortLanguage(null)).toBeNull();
  });

  it('cuts segments at pauses and at about 8 seconds', () => {
    const words = Array.from({ length: 20 }, (_, i) => ({ text: `w${i}`, start: i * 0.5, end: i * 0.5 + 0.4, type: 'word' }));
    const segs = wordsToSegments(words);
    expect(segs.length).toBe(2);
    expect(segs.every((s) => s.end_ms - s.start_ms <= 8000)).toBe(true);
  });
});

describe('the recording step with ElevenLabs', () => {
  const rec: Recording = { bucket: 'wassel-files', path: 'whatsapp-media/cloud/1.ogg', operation: 'whatsapp_voice_note', entityKind: 'chat_message', entityId: 'wamid.1' };
  const sb = { storage: { from: () => ({ download: async () => ({ data: new Blob([Buffer.from('ogg')]), error: null }) }) } } as unknown as SupabaseClient;

  it('sends the m4a copy itself, never a signed link, and never calls fal', async () => {
    const { impl, calls } = fakeFetch();
    const saved = globalThis.fetch;
    globalThis.fetch = impl;
    process.env.ELEVENLABS_API_KEY = 'k-test';
    try {
      const t = await transcribeRecording(sb, rec, { maxBytes: 1000, provider: { name: 'elevenlabs', model: 'scribe_v3', language: 'ara', zeroRetention: false } });
      expect(t).toEqual({ text: SCRIBE.text, language: 'ar', durationMs: 12_000 });
      expect(await (formOf(calls[0].init).get('file') as Blob).text()).toBe('m4a-bytes');
      expect(transcribeAudioUrl).not.toHaveBeenCalled();
    } finally { globalThis.fetch = saved; delete process.env.ELEVENLABS_API_KEY; }
  });

  it('reads the provider from the shipped config: ElevenLabs scribe_v3 in Arabic, fal on request', () => {
    expect(recordingProvider({ provider: 'elevenlabs', providers: {
      elevenlabs: { providerKey: 'ELEVENLABS_API_KEY', model: 'scribe_v3', language: 'ara', zeroRetention: false, egress: ['https://api.elevenlabs.io'] },
      fal: { providerKey: 'FAL_KEY', model: 'fal-ai/wizper', egress: ['https://queue.fal.run'] } } }))
      .toEqual({ name: 'elevenlabs', model: 'scribe_v3', language: 'ara', zeroRetention: false });
  });
});

describe('keyterms (live test 12 Dec: «يو صفر مية وسبعطعش» came back as "U017")', () => {
  it('cleans terms to the API limits', () => {
    expect(cleanKeyterms([' U-0217 ', 'U-0217', 'تلال السعادة 2', '', 'x'.repeat(51), 'a b c d e f', 'bad[1]', 7])).toEqual(['U-0217', 'تلال السعادة 2']);
  });
  it('sends each term as a keyterms field and bills the add-on', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ text: 'أبي مخطط U-0217', language_code: 'ara', audio_duration_secs: 60 }), { status: 200 }); }) as unknown as typeof fetch;
    const t = await transcribeAudioBytes(Buffer.from('m4a'), 60_000, { track, model: 'scribe_v3', language: 'ara', apiKey: 'k', fetchImpl: impl, keyterms: ['U-0217', 'تلال السعادة 2'] });
    expect((calls[0].init.body as FormData).getAll('keyterms')).toEqual(['U-0217', 'تلال السعادة 2']);
    expect(t.costUsd).toBeCloseTo(0.25 / 60, 6);
  });
  it('refused keyterms never fail the note: one more call without them', async () => {
    const calls: FormData[] = [];
    const impl = (async (_url: string, init: RequestInit) => {
      calls.push(init.body as FormData);
      return calls.length === 1 ? new Response('bad keyterms', { status: 422 }) : new Response(JSON.stringify({ text: 'السلام عليكم', language_code: 'ara', audio_duration_secs: 3 }), { status: 200 });
    }) as unknown as typeof fetch;
    const t = await transcribeAudioBytes(Buffer.from('m4a'), 3000, { track, model: 'scribe_v3', language: 'ara', apiKey: 'k', fetchImpl: impl, keyterms: ['U-0217'] });
    expect(t.text).toBe('السلام عليكم');
    expect(calls[1].getAll('keyterms')).toEqual([]);
  });
});
