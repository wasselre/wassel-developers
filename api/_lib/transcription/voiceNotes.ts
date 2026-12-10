/**
 * A customer's voice note on an official line is queued for the AI worker's transcription lane
 * (plan AI-22, config/transcription.json, migration 20261112500008). Meta serves the file only with
 * this company's token, which the worker does not hold, so the inbound handler keeps a copy in
 * storage first, at the same path /api/whatsapp/cloud-media keeps it (whatsapp-media/cloud/<id>),
 * and then asks the database to queue the job. Before fetching anything it asks the database, read
 * only (transcription_open), whether the switch is on and the plan offers it. The database refuses while the company's switch is
 * off or the plan does not offer 'transcription', so nothing waits for a worker that will not come.
 *
 * Never fails the delivery: the message is stored already, so every problem here is logged and the
 * voice note stays playable from Meta as before. Gateway (WAHA) voice notes join the same lane from
 * the copy the webhook already keeps in storage (queueGatewayVoiceNote, 11 Dec 2026): the old media
 * worker that used to transcribe them is switched off. The database keeps whichever transcript came first.
 */
import { transcription as transcriptionCapability } from '../../../config/runtimeBindings.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { mediaDownloadRequest, mediaInfoRequest } from '../whatsappCloud/graph.js';

const BUCKET = 'wassel-files';
const FETCH_TIMEOUT_MS = 8_000;

export interface VoiceNoteRow { id: string; kind: string; flow: string; media_file_id: string | null; media_mime: string | null }

export type VoiceNoteOutcome = 'off' | 'not_audio' | 'no_token' | 'not_kept' | 'queued' | 'exists' | 'has_transcript' | 'switched_off' | 'not_offered' | 'not_found' | 'error';

export function transcriptionEnabled(cap: { activation?: { enabled?: boolean } } = transcriptionCapability): boolean {
  return cap.activation?.enabled === true;
}

/** Meta's media id of a customer's audio message, or null. */
export function cloudVoiceMediaId(row: VoiceNoteRow): string | null {
  if (row.flow !== 'in' || row.kind !== 'audio') return null;
  return /^wc_([0-9]{5,30})$/.exec(row.media_file_id ?? '')?.[1] ?? null;
}

interface Deps {
  enabled?: boolean;
  token?: string | undefined;
  fetcher?: typeof fetch;
  db?: ReturnType<typeof getServiceSupabase>;
}

export async function queueCloudVoiceNote(row: VoiceNoteRow, deps: Deps = {}): Promise<VoiceNoteOutcome> {
  try {
    if (!(deps.enabled ?? transcriptionEnabled())) return 'off';
    const mediaId = cloudVoiceMediaId(row);
    if (!mediaId) return 'not_audio';
    const token = deps.token ?? process.env.APP_WA_CLOUD_TOKEN;
    if (!token) return 'no_token';
    const db = deps.db ?? getServiceSupabase();
    const fetcher = deps.fetcher ?? fetch;
    const path = `whatsapp-media/cloud/${mediaId}`;
    const enqueue = async (): Promise<VoiceNoteOutcome> => {
      const { data, error } = await db.rpc('transcription_enqueue_message', { p_message_id: row.id, p_bucket: BUCKET, p_path: path, p_mime: row.media_mime });
      if (error) { console.error(`[transcription] enqueue failed for ${row.id}: ${error.message}`); return 'error'; }
      return (data as VoiceNoteOutcome) ?? 'error';
    };

    // Read only, before anything is fetched from Meta: the company's switch and the plan.
    const open = await db.rpc('transcription_open');
    if (open.error) { console.error(`[transcription] switch read failed for ${row.id}: ${open.error.message}`); return 'error'; }
    if (open.data === 'switched_off') return 'switched_off';
    // Outside the plan the database only notes the reason on the message; nothing is fetched or queued.
    if (open.data === 'not_offered') return enqueue();

    const storage = db.storage.from(BUCKET);

    const kept = await storage.download(path);
    if (!kept.data) {
      const info = mediaInfoRequest({ token }, mediaId);
      const infoRes = await fetcher(info.url, { ...info.init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      const infoBody = (await infoRes.json().catch(() => null)) as { url?: unknown; mime_type?: unknown } | null;
      if (!infoRes.ok) { console.warn(`[transcription] Meta did not describe voice note ${mediaId}: HTTP ${infoRes.status}`); return 'not_kept'; }
      const download = mediaDownloadRequest({ token }, infoBody?.url);
      const file = await fetcher(download.url, { ...download.init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!file.ok) { console.warn(`[transcription] Meta did not hand over voice note ${mediaId}: HTTP ${file.status}`); return 'not_kept'; }
      const mime = typeof infoBody?.mime_type === 'string' ? infoBody.mime_type : row.media_mime ?? 'audio/ogg';
      const up = await storage.upload(path, await file.arrayBuffer(), { contentType: mime, upsert: true });
      if (up.error) { console.warn(`[transcription] keeping voice note ${mediaId} failed: ${up.error.message}`); return 'not_kept'; }
    }

    return enqueue();
  } catch (err) {
    console.error(`[transcription] voice note ${row.id} not queued:`, err instanceof Error ? err.message : String(err));
    return 'error';
  }
}

/**
 * A customer's voice note on a gateway (WAHA) line, already copied to storage by the webhook
 * (mirrorWahaHostedMedia returns where). The database decides switch and plan, as for official lines.
 * No copy kept means nothing is queued: the assistant then treats the voice note as it always did
 * (a person answers it), so a failed copy never leaves a customer waiting for a transcript.
 */
export async function queueGatewayVoiceNote(
  row: { id: string; flow: string; kind: string; mime: string | null },
  keptPath: string | null,
  deps: Pick<Deps, 'enabled' | 'db'> = {},
): Promise<VoiceNoteOutcome> {
  try {
    if (!(deps.enabled ?? transcriptionEnabled())) return 'off';
    if (row.flow !== 'in' || row.kind !== 'audio') return 'not_audio';
    if (!keptPath) return 'not_kept';
    const db = deps.db ?? getServiceSupabase();
    const { data, error } = await db.rpc('transcription_enqueue_message', { p_message_id: row.id, p_bucket: BUCKET, p_path: keptPath, p_mime: row.mime });
    if (error) { console.error(`[transcription] enqueue failed for ${row.id}: ${error.message}`); return 'error'; }
    return (data as VoiceNoteOutcome) ?? 'error';
  } catch (err) {
    console.error(`[transcription] gateway voice note ${row.id} not queued:`, err instanceof Error ? err.message : String(err));
    return 'error';
  }
}
