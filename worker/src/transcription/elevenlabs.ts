/**
 * Speech to text with ElevenLabs Scribe (Stage 6 of the sales agent v2 plan): the transcription
 * lane's default provider, fal's wizper kept behind config/transcription.json ("provider": "fal").
 *
 * One synchronous call: POST https://api.elevenlabs.io/v1/speech-to-text, multipart, header
 * xi-api-key. The audio bytes go in the request itself, so no signed link to the recording is ever
 * handed out (fal needs a fetchable URL). Read from the docs on 2026-12-09:
 * elevenlabs.io/docs/api-reference/speech-to-text/convert.
 *
 * - language_code 'ara' (ISO 639-3): Saudi customers speak Arabic; forcing it stops a short Najdi
 *   clip from being heard as another language. Scribe has no dialect code; 'ara' covers Gulf speech.
 * - scribe_v3 + numbers_format 'digits': prices, areas, rooms and unit codes come back as digits
 *   ("3 غرف", "850 ألف"), which is what the agent reads best. scribe_v2 refuses numbers_format,
 *   so it is sent only for v3.
 * - tag_audio_events false: no "(ضحك)" / "(music)" tags mixed into what the customer said.
 * - enable_logging=false (zero retention) is enterprise-only: a free or paid non-enterprise key gets
 *   403 "Only users from the enterprise or trial tier can use ZRM mode" (measured 2026-12-09). It is a
 *   config switch (zeroRetention) for when the account allows it; until then the account's own
 *   "Data use" setting must have model training turned off.
 *
 * Billed per second of audio ($0.20 per hour for batch Scribe, elevenlabs.io/pricing/api, read
 * 2026-12-09); the response's audio_duration_secs is the billable quantity. Metered as feature
 * 'transcription' after the AI budget's hold, like fal.
 */
import { recordAiUsage, reserveAiBudget, withHold, type AiCallRef } from '../lib/aiUsage.js';
import { collapseRepeats, isMeaninglessTranscript, type TranscriptResult, type TranscriptSegment } from '../marketing/content/falTranscribe.js';

export const ELEVENLABS_ORIGIN = 'https://api.elevenlabs.io';
export const ELEVENLABS_MODELS = ['scribe_v3', 'scribe_v2'] as const;
export type ElevenLabsModel = (typeof ELEVENLABS_MODELS)[number];
/** Batch Scribe list price: $0.20 per hour of audio. */
export const USD_PER_AUDIO_MINUTE = 0.2 / 60;
/** Keyterm prompting add-on: $0.05 per hour of audio (elevenlabs.io/pricing/api, read 2026-12-12). */
export const KEYTERM_USD_PER_AUDIO_MINUTE = 0.05 / 60;
/** API limits (docs, 2026-12-12): at most 1000 terms, 50 characters and 5 words each, none of < > { } [ ] \. */
export const MAX_KEYTERMS = 1000;

/** The terms Scribe can take: trimmed, deduped, within the API's limits. */
export function cleanKeyterms(terms: readonly unknown[]): string[] {
  const out = new Set<string>();
  for (const t of terms) {
    if (typeof t !== 'string') continue;
    const v = t.trim().replace(/\s+/g, ' ');
    if (!v || v.length > 50 || v.split(' ').length > 5 || /[<>{}[\]\\]/.test(v)) continue;
    out.add(v);
    if (out.size >= MAX_KEYTERMS) break;
  }
  return [...out];
}
const TIMEOUT_MS = 180_000;

export interface ElevenLabsOptions {
  track: AiCallRef;
  model: ElevenLabsModel;
  /** ISO 639-3 ('ara'), or null to let Scribe detect it. */
  language: string | null;
  zeroRetention?: boolean;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  /**
   * Words to bias the transcript toward: the company's unit codes and project names (live test 12 Dec:
   * «يو صفر مية وسبعطعش» came back as "U017", the hundred lost). Refused terms never fail a note:
   * the call is made once more without them.
   */
  keyterms?: readonly string[];
  /** The file name sent with the bytes; its extension tells Scribe the container. */
  filename?: string;
}

interface ScribeWord { text?: string; start?: number; end?: number; type?: string }
interface ScribeResponse { text?: string; language_code?: string; language_probability?: number; words?: ScribeWord[]; audio_duration_secs?: number; transcription_id?: string }

/** Direction marks and other invisible format characters: Scribe answered a 2 s tone with only U+202B. */
const INVISIBLE = /[​-‏‪-‮⁦-⁩﻿]/g;

/** 'ara' → 'ar', 'eng' → 'en'; the lane stores the two-letter code fal used. */
export function shortLanguage(code: string | undefined | null): string | null {
  if (!code) return null;
  const c = code.toLowerCase();
  return ({ ara: 'ar', eng: 'en' } as Record<string, string>)[c] ?? c;
}

/** Words → segments of up to ~8 s, cut at pauses of 0.7 s or more. */
export function wordsToSegments(words: ScribeWord[] | undefined): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let cur: TranscriptSegment | null = null;
  for (const w of words ?? []) {
    if (w.type && w.type !== 'word') continue;
    const text = (w.text ?? '').replace(INVISIBLE, '').trim();
    if (!text) continue;
    const start_ms = Math.round((w.start ?? 0) * 1000);
    const end_ms = Math.round((w.end ?? w.start ?? 0) * 1000);
    if (cur && (end_ms - cur.start_ms > 8000 || start_ms - cur.end_ms >= 700)) { out.push(cur); cur = null; }
    if (!cur) { cur = { start_ms, end_ms, text }; continue; }
    cur.text += ` ${text}`;
    cur.end_ms = Math.max(cur.end_ms, end_ms);
  }
  if (cur) out.push(cur);
  return out;
}

/** A Scribe answer → the lane's transcript. Pure, for tests. */
export function normalizeScribeResponse(j: ScribeResponse, durationMs: number | null, model: string, request: Record<string, unknown>): TranscriptResult {
  const text = collapseRepeats((j.text ?? '').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim());
  const seconds = typeof j.audio_duration_secs === 'number' ? j.audio_duration_secs : (durationMs ?? 0) / 1000;
  // Keyterms add $0.05 an hour, and over 100 of them bill at least 20 seconds a request.
  const terms = typeof request.keyterms === 'number' ? request.keyterms : 0;
  const billed = terms > 100 ? Math.max(seconds, 20) : seconds;
  const costUsd = Math.round((billed / 60) * (USD_PER_AUDIO_MINUTE + (terms ? KEYTERM_USD_PER_AUDIO_MINUTE : 0)) * 1e6) / 1e6;
  const { words: _words, ...rest } = j;
  const raw = { ...rest, words: (j.words ?? []).length, _request: request };
  if (isMeaninglessTranscript(text)) return { text: '', segments: [], language: 'none', model, provider: 'elevenlabs', costUsd, raw };
  return { text, segments: wordsToSegments(j.words), language: shortLanguage(j.language_code), model, provider: 'elevenlabs', costUsd, raw };
}

async function callScribe(bytes: Buffer, opts: ElevenLabsOptions): Promise<{ json: ScribeResponse; request: Record<string, unknown> }> {
  const keyterms = cleanKeyterms(opts.keyterms ?? []);
  if (keyterms.length) {
    try {
      return await callScribeOnce(bytes, opts, keyterms);
    } catch (error) {
      if (!/ 4\d\d: /.test(error instanceof Error ? error.message : '')) throw error;
      console.warn('[transcription] keyterms refused, transcribing without them:', error instanceof Error ? error.message.slice(0, 200) : error);
    }
  }
  return callScribeOnce(bytes, opts, []);
}

async function callScribeOnce(bytes: Buffer, opts: ElevenLabsOptions, keyterms: readonly string[]): Promise<{ json: ScribeResponse; request: Record<string, unknown> }> {
  const apiKey = (opts.apiKey ?? process.env.ELEVENLABS_API_KEY ?? '').trim();
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY not set');
  const request: Record<string, unknown> = { model_id: opts.model, tag_audio_events: false, timestamps_granularity: 'word' };
  if (opts.language) request.language_code = opts.language;
  if (opts.model === 'scribe_v3') request.numbers_format = 'digits';
  const form = new FormData();
  for (const [k, v] of Object.entries(request)) form.append(k, String(v));
  for (const term of keyterms) form.append('keyterms', term);
  form.append('file', new Blob([new Uint8Array(bytes)]), opts.filename ?? 'audio.m4a');
  const url = `${ELEVENLABS_ORIGIN}/v1/speech-to-text${opts.zeroRetention ? '?enable_logging=false' : ''}`;
  const res = await (opts.fetchImpl ?? fetch)(url, { method: 'POST', headers: { 'xi-api-key': apiKey, Accept: 'application/json' }, body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`elevenlabs ${opts.model} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return { json: (await res.json()) as ScribeResponse, request: { ...request, zero_retention: opts.zeroRetention === true, keyterms: keyterms.length } };
}

/** Transcribe audio bytes; metered and budget-held like every AI call. Throws on failure. */
export async function transcribeAudioBytes(bytes: Buffer, durationMs: number | null, opts: ElevenLabsOptions): Promise<TranscriptResult> {
  const started = Date.now();
  const knownMinutes = typeof durationMs === 'number' && durationMs > 0 ? durationMs / 60000 : 0;
  const hold = await reserveAiBudget({ ...opts.track, estimateUsd: knownMinutes ? knownMinutes * USD_PER_AUDIO_MINUTE : null });
  try {
    const { json, request } = await callScribe(bytes, opts);
    const res = normalizeScribeResponse(json, durationMs, opts.model, request);
    const seconds = typeof json.audio_duration_secs === 'number' ? json.audio_duration_secs : knownMinutes * 60;
    await recordAiUsage({
      ...opts.track, provider: 'elevenlabs', model: opts.model, status: 'ok',
      units: seconds / 60, unitKind: 'minute', latencyMs: Date.now() - started, costUsd: res.costUsd,
      requestId: json.transcription_id,
      meta: withHold({ language: res.language, segments: res.segments.length, requested_language: opts.language }, hold),
    });
    return res;
  } catch (err) {
    await recordAiUsage({
      ...opts.track, provider: 'elevenlabs', model: opts.model, status: 'error',
      error: err instanceof Error ? err.message : String(err), units: 0, unitKind: 'minute',
      latencyMs: Date.now() - started, meta: withHold(undefined, hold),
    });
    throw err;
  }
}
