/**
 * One recording to text: ported from the source system's voice-note job (runVoiceNoteJob) through
 * scripts/product/neutralize.mjs. Download the recording, make a 16 kHz mono m4a copy with ffmpeg
 * (what the transcriber expects, and what plays everywhere), hand fal a short-lived private link to
 * the copy (file AI's withPrivateAudio), and transcribe with wizper: language detected first, and a
 * clip that came back empty is tried once more as Arabic (a short Najdi clip can be detected as
 * another language, which falTranscribe drops as a misfire). An empty answer stays empty: "nothing
 * said" is never invented. Metered as feature 'transcription' by transcribeAudioUrl, which takes the
 * AI budget's hold first.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiCallRef } from '../lib/aiUsage.js';
import { transcribeAudioUrl } from '../marketing/content/falTranscribe.js';
import { cleanup, extractAudio, probeDurationMs, toTempFile } from '../marketing/content/ffmpegMedia.js';
import { withPrivateAudio } from '../fileAi/privateAudio.js';

/** A clip at least this long that comes back empty from auto-detect is tried once more as Arabic. */
export const ARABIC_RETRY_MIN_MS = 1500;

export interface Recording {
  bucket: string;
  path: string;
  /** For the ledger: 'whatsapp_voice_note' or 'call_recording'. */
  operation: string;
  entityKind: string;
  entityId: string;
}

export interface RecordingText { text: string; language: string | null; durationMs: number | null }

export function recordingExtension(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : 'ogg';
}

export async function transcribeRecording(sb: SupabaseClient, rec: Recording, opts: { maxBytes: number; arabicRetryMinMs?: number }): Promise<RecordingText> {
  const { data: blob, error } = await sb.storage.from(rec.bucket).download(rec.path);
  if (error || !blob) throw new Error(`download: ${error?.message ?? 'no data'}`);
  const bytes = Buffer.from(await blob.arrayBuffer());
  if (bytes.length > opts.maxBytes) throw new Error(`recording too large (${bytes.length} bytes)`);
  const dirs: string[] = [];
  try {
    const src = await toTempFile(bytes, recordingExtension(rec.path));
    dirs.push(src.dir);
    const m4a = await extractAudio(src.path);
    // A recording often carries no duration in its header; ffprobe of the copy is exact.
    const copy = await toTempFile(m4a, 'm4a');
    dirs.push(copy.dir);
    const durationMs = await probeDurationMs(copy.path);
    const track: AiCallRef = { area: 'sales', callSite: 'worker/transcription', operation: rec.operation, feature: 'transcription' };
    return await withPrivateAudio(sb, m4a, async (url) => {
      let t = await transcribeAudioUrl(url, durationMs, { track, language: null });
      if (!(t.text ?? '').trim() && (durationMs ?? 0) >= (opts.arabicRetryMinMs ?? ARABIC_RETRY_MIN_MS)) {
        t = await transcribeAudioUrl(url, durationMs, { track: { ...track, operation: `${rec.operation}:arabic_retry` }, language: 'ar' });
      }
      const text = (t.text ?? '').trim();
      return { text, language: text ? t.language ?? null : 'none', durationMs };
    });
  } finally {
    for (const dir of dirs) await cleanup(dir);
  }
}
