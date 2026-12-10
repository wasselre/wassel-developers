/**
 * The transcription lane (AI-22). Ported from the source system's voice-note tests: the copy is
 * transcribed with the language detected, one Arabic retry for an empty clip, an empty transcript is
 * saved as "nothing said", every failure goes back to the queue instead of being thrown. Added: the
 * calls queue, budget refusals, the capability and the lane staying off while its switch is off.
 * Fake clients only: no network, no database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { transcribeAudioUrl } from '../marketing/content/falTranscribe.js';
import { AiBudgetRefusal } from '../lib/aiUsage.js';
import { LANES, switchedOnLanes } from '../aiWorker/lanes.js';
import { recordingExtension, transcribeRecording, type Recording } from './recording.js';
import { runTranscriptionOne } from './lane.js';
import { transcriptionAllows, validateTranscriptionEnvironment, type TranscriptionProfile } from './capability.js';

vi.mock('../marketing/content/ffmpegMedia.js', () => ({
  toTempFile: vi.fn(async (_bytes: Buffer, ext: string) => ({ dir: `/tmp/x-${ext}`, path: `/tmp/x-${ext}/in.${ext}` })),
  extractAudio: vi.fn(async () => Buffer.from('m4a-bytes')),
  probeDurationMs: vi.fn(async () => 7_400),
  cleanup: vi.fn(async () => undefined),
}));
vi.mock('../marketing/content/falTranscribe.js', () => ({ transcribeAudioUrl: vi.fn() }));
vi.mock('../fileAi/privateAudio.js', () => ({
  withPrivateAudio: vi.fn(async (_sb: unknown, _bytes: Buffer, read: (url: string) => Promise<unknown>) => read('https://signed/file-ai/tmp/copy.m4a')),
  sweepPrivateAudio: vi.fn(async () => undefined),
}));

const rec: Recording = { bucket: 'wassel-files', path: 'whatsapp-media/cloud/123456', operation: 'whatsapp_voice_note', entityKind: 'chat_message', entityId: 'wamid.1' };
const track = { area: 'sales', callSite: 'worker/transcription', operation: 'whatsapp_voice_note', feature: 'transcription' };
const result = (text: string, language: string | null) => ({ text, segments: [], language, model: 'fal-ai/wizper', provider: 'fal', costUsd: 0, raw: {} });

function fakeStorage(opts: { downloadError?: string } = {}) {
  const bucket = {
    download: vi.fn(async () => (opts.downloadError
      ? { data: null, error: { message: opts.downloadError } }
      : { data: new Blob([Buffer.from('ogg-bytes')]), error: null })),
  };
  const from = vi.fn(() => bucket);
  return { sb: { storage: { from } } as unknown as SupabaseClient, from };
}

describe('transcribeRecording', () => {
  beforeEach(() => { vi.mocked(transcribeAudioUrl).mockReset(); });

  it('transcribes the private copy with the language detected', async () => {
    vi.mocked(transcribeAudioUrl).mockResolvedValue(result(' أبغى أعرف سعر الشقة ', 'ar'));
    const { sb, from } = fakeStorage();
    const t = await transcribeRecording(sb, rec, { maxBytes: 1_000 });
    expect(from).toHaveBeenCalledWith('wassel-files');
    expect(transcribeAudioUrl).toHaveBeenCalledTimes(1);
    expect(transcribeAudioUrl).toHaveBeenCalledWith('https://signed/file-ai/tmp/copy.m4a', 7_400, { track, language: null });
    expect(t).toEqual({ text: 'أبغى أعرف سعر الشقة', language: 'ar', durationMs: 7_400 });
  });

  it('tries an empty clip once more as Arabic, then returns nothing said', async () => {
    vi.mocked(transcribeAudioUrl).mockResolvedValue(result('', 'none'));
    const { sb } = fakeStorage();
    const t = await transcribeRecording(sb, rec, { maxBytes: 1_000 });
    expect(transcribeAudioUrl).toHaveBeenCalledTimes(2);
    expect(vi.mocked(transcribeAudioUrl).mock.calls[1]?.[2]).toEqual({ track: { ...track, operation: 'whatsapp_voice_note:arabic_retry' }, language: 'ar' });
    expect(t).toEqual({ text: '', language: 'none', durationMs: 7_400 });
  });

  it('keeps the text of the Arabic retry when the first pass heard nothing', async () => {
    vi.mocked(transcribeAudioUrl).mockResolvedValueOnce(result('', 'none')).mockResolvedValueOnce(result('حجزت موعد', 'ar'));
    const { sb } = fakeStorage();
    expect((await transcribeRecording(sb, rec, { maxBytes: 1_000 })).text).toBe('حجزت موعد');
  });

  it('does not retry a clip shorter than the retry limit', async () => {
    vi.mocked(transcribeAudioUrl).mockResolvedValue(result('', 'none'));
    const { sb } = fakeStorage();
    await transcribeRecording(sb, rec, { maxBytes: 1_000, arabicRetryMinMs: 10_000 });
    expect(transcribeAudioUrl).toHaveBeenCalledTimes(1);
  });

  it('refuses a failed download and a recording over the limit before any provider call', async () => {
    await expect(transcribeRecording(fakeStorage({ downloadError: 'Object not found' }).sb, rec, { maxBytes: 1_000 })).rejects.toThrow('download: Object not found');
    await expect(transcribeRecording(fakeStorage().sb, rec, { maxBytes: 3 })).rejects.toThrow(/too large/);
    expect(transcribeAudioUrl).not.toHaveBeenCalled();
  });

  it('names the source format from the path', () => {
    expect(recordingExtension('whatsapp-media/s/abc.ogg')).toBe('ogg');
    expect(recordingExtension('calls/2026/a.MP3')).toBe('mp3');
    expect(recordingExtension('whatsapp-media/cloud/123456')).toBe('ogg');
  });
});

function fakeQueue(claims: { message?: unknown; call?: unknown }) {
  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) => {
    if (name === 'transcription_claim_next') return { data: claims.message ?? null, error: null };
    if (name === 'transcription_call_claim_next') return { data: claims.call ?? null, error: null };
    if (name === 'transcription_save' || name === 'transcription_call_save') return { data: true, error: null };
    return { data: null, error: null };
  });
  return { sb: { rpc } as unknown as SupabaseClient, rpc };
}
const providers = {
  elevenlabs: { providerKey: 'ELEVENLABS_API_KEY', model: 'scribe_v3', language: 'ara', zeroRetention: false, egress: ['https://api.elevenlabs.io'] },
  fal: { providerKey: 'FAL_KEY', model: 'fal-ai/wizper', egress: ['https://queue.fal.run'] },
};
const profile = { limits: { audioBytes: 1_000 }, arabicRetryMinMs: 1_500, provider: 'elevenlabs' as const, providers };
const elevenlabs = { name: 'elevenlabs', model: 'scribe_v3', language: 'ara', zeroRetention: false };
const message = { kind: 'message', id: 'job-1', message_id: 'wamid.1', bucket: 'wassel-files', path: 'whatsapp-media/cloud/1', attempts: 1 };
const call = { kind: 'call', id: 'q-1', call_id: 'call-1', bucket: 'call-recordings', path: 'c/1.mp3', attempts: 1 };

describe('runTranscriptionOne', () => {
  it('saves a voice note on its message', async () => {
    const { sb, rpc } = fakeQueue({ message });
    const transcribe = vi.fn(async () => ({ text: 'نص', language: 'ar', durationMs: 1 }));
    expect(await runTranscriptionOne({ sb, workerId: 'w', profile, transcribe })).toBe(true);
    expect(transcribe).toHaveBeenCalledWith(sb, expect.objectContaining({ bucket: 'wassel-files', operation: 'whatsapp_voice_note' }), { maxBytes: 1_000, arabicRetryMinMs: 1_500, provider: elevenlabs });
    expect(rpc).toHaveBeenCalledWith('transcription_save', { p_job: 'job-1', p_text: 'نص', p_lang: 'ar' });
    expect(rpc).not.toHaveBeenCalledWith('transcription_call_claim_next', expect.anything());
  });

  it('drains the calls queue when no voice note waits', async () => {
    const { sb, rpc } = fakeQueue({ call });
    const transcribe = vi.fn(async () => ({ text: '', language: 'none', durationMs: 1 }));
    expect(await runTranscriptionOne({ sb, workerId: 'w', profile, transcribe })).toBe(true);
    expect(transcribe).toHaveBeenCalledWith(sb, expect.objectContaining({ bucket: 'call-recordings', operation: 'call_recording' }), expect.anything());
    expect(rpc).toHaveBeenCalledWith('transcription_call_save', { p_queue_id: 'q-1', p_text: '' });
  });

  it('says there was nothing when both queues are empty', async () => {
    const { sb } = fakeQueue({});
    const transcribe = vi.fn();
    expect(await runTranscriptionOne({ sb, workerId: 'w', profile, transcribe })).toBe(false);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('passes fal on when the config chooses it', async () => {
    const { sb } = fakeQueue({ message });
    const transcribe = vi.fn(async () => ({ text: 'نص', language: 'ar', durationMs: 1 }));
    await runTranscriptionOne({ sb, workerId: 'w', profile: { ...profile, provider: 'fal' }, transcribe });
    expect(transcribe).toHaveBeenCalledWith(sb, expect.anything(), expect.objectContaining({ provider: { name: 'fal' } }));
  });

  it('hands a provider failure back to the queue instead of throwing', async () => {
    const { sb, rpc } = fakeQueue({ message });
    const transcribe = vi.fn(async () => { throw new Error('fal-ai/wizper submit 503'); });
    await expect(runTranscriptionOne({ sb, workerId: 'w', profile, transcribe })).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('transcription_fail', { p_job: 'job-1', p_error: 'fal-ai/wizper submit 503', p_mode: 'retry', p_kind: null, p_until: null });
    expect(rpc).not.toHaveBeenCalledWith('transcription_save', expect.anything());
  });

  it('waits for the budget with the attempt given back, and closes work outside the plan', async () => {
    let q = fakeQueue({ message });
    await runTranscriptionOne({ sb: q.sb, workerId: 'w', profile, transcribe: async () => { throw new AiBudgetRefusal('budget_reached', 'transcription', '2026-12-01T00:00:00Z'); } });
    expect(q.rpc).toHaveBeenCalledWith('transcription_fail', expect.objectContaining({ p_mode: 'wait', p_kind: 'budget_reached', p_until: '2026-12-01T00:00:00Z' }));
    q = fakeQueue({ call });
    await runTranscriptionOne({ sb: q.sb, workerId: 'w', profile, transcribe: async () => { throw new AiBudgetRefusal('feature_not_offered', 'transcription', null); } });
    expect(q.rpc).toHaveBeenCalledWith('transcription_call_fail', expect.objectContaining({ p_queue_id: 'q-1', p_mode: 'final' }));
  });
});

describe('the transcription capability', () => {
  const ref = 'faketestproject00000';
  const origin = `https://${ref}.supabase.co`;
  const key = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
  const env = { APP_PROJECT_REF: ref, SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: key({ ref, role: 'service_role' }), ELEVENLABS_API_KEY: 'test', FAL_KEY: 'test' };
  const on: TranscriptionProfile = { application: 'wassel-developers', activation: { enabled: true, scope: 'transcription-only' }, provider: 'elevenlabs', providers,
    arabicRetryMinMs: 1500, limits: { audioBytes: 1 } };
  const fal: TranscriptionProfile = { ...on, provider: 'fal' };
  const isolation = { application: 'wassel-developers' };

  it('runs only when switched on, against its own project, with the approved model', () => {
    expect(validateTranscriptionEnvironment(env, on, isolation).SUPABASE_URL).toBe(origin);
    expect(() => validateTranscriptionEnvironment(env, { ...on, activation: { enabled: false, scope: 'transcription-only' } }, isolation)).toThrow(/not approved/);
    expect(() => validateTranscriptionEnvironment({ ...env, ELEVENLABS_API_KEY: '' }, on, isolation)).toThrow(/ELEVENLABS_API_KEY/);
    expect(validateTranscriptionEnvironment({ ...env, FAL_KEY: '' }, on, isolation).SUPABASE_URL).toBe(origin);
    expect(() => validateTranscriptionEnvironment({ ...env, SUPABASE_SERVICE_ROLE_KEY: key({ ref: 'other0project000000', role: 'service_role' }) }, on, isolation)).toThrow(/credential/);
    // fal stays available behind the config, with its own key and model checks.
    expect(validateTranscriptionEnvironment({ ...env, ELEVENLABS_API_KEY: '' }, fal, isolation).SUPABASE_URL).toBe(origin);
    expect(() => validateTranscriptionEnvironment({ ...env, FAL_KEY: '' }, fal, isolation)).toThrow(/FAL_KEY/);
    expect(() => validateTranscriptionEnvironment({ ...env, FAL_TRANSCRIBE_MODEL_ID: 'fal-ai/whisper' }, fal, isolation)).toThrow(/model/);
  });

  it('refuses a provider, key name, model or endpoint the config may not choose', () => {
    const with11 = (p: Partial<TranscriptionProfile['providers']['elevenlabs']>): TranscriptionProfile => ({ ...on, providers: { ...providers, elevenlabs: { ...providers.elevenlabs, ...p } } });
    expect(() => validateTranscriptionEnvironment(env, { ...on, provider: 'openai' as never }, isolation)).toThrow(/provider is not approved/);
    expect(() => validateTranscriptionEnvironment(env, with11({ providerKey: 'FAL_KEY' }), isolation)).toThrow(/key name/);
    expect(() => validateTranscriptionEnvironment(env, with11({ model: 'scribe_v9' }), isolation)).toThrow(/model/);
    expect(() => validateTranscriptionEnvironment(env, with11({ egress: ['https://evil.example'] }), isolation)).toThrow(/endpoint/);
  });

  it('reaches only this project and the chosen provider', () => {
    expect(transcriptionAllows(new URL(`${origin}/rest/v1/rpc/x`), origin)).toBe(true);
    expect(transcriptionAllows(new URL('https://api.elevenlabs.io/v1/speech-to-text'), origin)).toBe(true);
    expect(transcriptionAllows(new URL('https://queue.fal.run/fal-ai/wizper'), origin)).toBe(false);
    expect(transcriptionAllows(new URL('https://queue.fal.run/fal-ai/wizper'), origin, fal)).toBe(true);
    expect(transcriptionAllows(new URL('https://api.elevenlabs.io/v1/speech-to-text'), origin, fal)).toBe(false);
    expect(transcriptionAllows(new URL('https://api.anthropic.com/v1/messages'), origin)).toBe(false);
    expect(transcriptionAllows(new URL('https://v3.fal.media/x'), origin)).toBe(false);
  });

  it('the lane is skipped while its switch is off, and ships on (11 Dec 2026: voice notes for the assistant)', () => {
    const read = (enabled: boolean) => (name: string) => (name === 'transcription.json' ? { activation: { enabled } } : { activation: { enabled: false } });
    expect(switchedOnLanes(LANES, read(false)).map((l) => l.key)).toEqual([]);
    expect(switchedOnLanes(LANES, read(true)).map((l) => l.key)).toEqual(['transcription']);
    expect(switchedOnLanes(LANES).some((l) => l.key === 'transcription')).toBe(true);
  });
});
