/**
 * The transcription lane of the combined AI worker (plan AI-22): customers' WhatsApp voice notes
 * (app_transcription_jobs) first, then the calling session's queue of recordings that came without
 * the provider's transcript (app_telephony_transcription_queue, drained through the
 * transcription_call_* wrappers, a quiet no-op while that queue does not exist). Each job's failure
 * is recorded on its own row and never thrown: a budget refusal waits with its attempt given back,
 * a feature outside the plan closes the job, anything else retries until its last attempt.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { aiQueueRefusalAction, isAiBudgetRefusal } from '../lib/aiUsage.js';
import { sweepPrivateAudio } from '../fileAi/privateAudio.js';
import { chosenProvider, loadTranscriptionProfile, type TranscriptionProfile } from './capability.js';
import { transcribeRecording, type Recording, type RecordingProvider, type RecordingText } from './recording.js';
import type { ElevenLabsModel } from './elevenlabs.js';

interface Claim { kind: 'message' | 'call'; id: string; message_id?: string; call_id?: string; bucket: string; path: string; attempts: number }

export interface TranscriptionDeps {
  sb: SupabaseClient;
  workerId: string;
  profile?: Pick<TranscriptionProfile, 'limits' | 'arabicRetryMinMs' | 'provider' | 'providers'>;
  transcribe?: (sb: SupabaseClient, rec: Recording, opts: { maxBytes: number; arabicRetryMinMs?: number; provider?: RecordingProvider }) => Promise<RecordingText>;
}

/** The config's provider choice, as the recording step takes it (refused unless approved). */
export function recordingProvider(profile: Pick<TranscriptionProfile, 'provider' | 'providers'>): RecordingProvider {
  const chosen = chosenProvider(profile as TranscriptionProfile);
  if (chosen.name === 'fal') return { name: 'fal' };
  const p = profile.providers.elevenlabs;
  return { name: 'elevenlabs', model: chosen.model as ElevenLabsModel, language: p.language ?? null, zeroRetention: p.zeroRetention === true };
}

type FailMode = 'retry' | 'wait' | 'final';

function failureOf(err: unknown): { mode: FailMode; kind: string | null; until: string | null; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  if (isAiBudgetRefusal(err)) {
    return aiQueueRefusalAction(err.reason) === 'skip'
      ? { mode: 'final', kind: 'feature_not_offered', until: null, message: 'Audio transcription is not in your plan. / تحويل الصوت إلى نص ليس ضمن باقتك.' }
      : { mode: 'wait', kind: err.reason, until: err.retryAt, message };
  }
  return { mode: 'retry', kind: null, until: null, message };
}

async function claimNext(sb: SupabaseClient, workerId: string): Promise<Claim | null> {
  const msg = await sb.rpc('transcription_claim_next', { p_worker: workerId });
  if (msg.error) throw new Error(`Voice note claim failed: ${msg.error.message}`);
  if (msg.data) return msg.data as Claim;
  const call = await sb.rpc('transcription_call_claim_next', { p_worker: workerId });
  if (call.error) throw new Error(`Call recording claim failed: ${call.error.message}`);
  return (call.data as Claim | null) ?? null;
}

/** Claims and runs one job. True when there was one. Throws only when a claim fails. */
export async function runTranscriptionOne(deps: TranscriptionDeps): Promise<boolean> {
  const { sb, workerId } = deps;
  const claim = await claimNext(sb, workerId);
  if (!claim) return false;
  const profile = deps.profile ?? loadTranscriptionProfile();
  const transcribe = deps.transcribe ?? transcribeRecording;
  const rec: Recording = claim.kind === 'message'
    ? { bucket: claim.bucket, path: claim.path, operation: 'whatsapp_voice_note', entityKind: 'chat_message', entityId: claim.message_id ?? claim.id }
    : { bucket: claim.bucket, path: claim.path, operation: 'call_recording', entityKind: 'call', entityId: claim.call_id ?? claim.id };
  try {
    const t = await transcribe(sb, rec, { maxBytes: profile.limits.audioBytes, arabicRetryMinMs: profile.arabicRetryMinMs, provider: recordingProvider(profile) });
    const saved = claim.kind === 'message'
      ? await sb.rpc('transcription_save', { p_job: claim.id, p_text: t.text, p_lang: t.language })
      : await sb.rpc('transcription_call_save', { p_queue_id: claim.id, p_text: t.text });
    if (saved.error) throw new Error(`save: ${saved.error.message}`);
    console.log(`[transcription] done ${claim.kind}=${claim.id} chars=${t.text.length} saved=${saved.data === true} attempt=${claim.attempts}`);
  } catch (err) {
    const f = failureOf(err);
    console.error(`[transcription] ${claim.kind}=${claim.id} attempt=${claim.attempts} ${f.mode}: ${f.message}`);
    const recorded = claim.kind === 'message'
      ? await sb.rpc('transcription_fail', { p_job: claim.id, p_error: f.message, p_mode: f.mode, p_kind: f.kind, p_until: f.until })
      : await sb.rpc('transcription_call_fail', { p_queue_id: claim.id, p_error: f.message, p_mode: f.mode });
    if (recorded.error) console.error(`[transcription] failure recording: ${recorded.error.message}`);
  }
  return true;
}

/** Jobs left running by a stopped machine, and private audio copies left behind. */
export async function sweepTranscription(sb: SupabaseClient): Promise<void> {
  const swept = await sb.rpc('transcription_watchdog');
  if (swept.error) throw new Error(`Watchdog: ${swept.error.message}`);
  await sweepPrivateAudio(sb);
}
