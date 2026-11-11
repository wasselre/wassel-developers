export type HatifRecordingJob = {
  id: string;
  connection_id: string;
  call_id: string;
  file_id: string;
  provider_url: string;
  attempts: number;
};

export type HatifAudioReceipt = { bytes: number; hash: string; mime: string; path: string };
export type HatifRecordingDependencies = {
  transport?: typeof fetch;
  maxBytes?: number;
  upload(job: HatifRecordingJob, bytes: Uint8Array, mime: string, path: string): Promise<void>;
  finish(id: string, state: 'ready' | 'retry' | 'parked', error: string | null, receipt?: HatifAudioReceipt): Promise<void>;
};

const mimeExtensions: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
class AudioError extends Error { constructor(message: string, public parked = false) { super(message); } }

export function validHatifRecordingUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port
      || !(hostname === 'api.voxa.sa' || hostname.endsWith('.voxa.sa'))) return null;
    return url;
  } catch { return null; }
}

async function audioBytes(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; mime: string }> {
  const mime = (response.headers.get('content-type') ?? '').split(';', 1)[0]!.trim().toLowerCase();
  if (!(mime in mimeExtensions)) throw new AudioError('Unsupported recording audio type', true);
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > maxBytes) throw new AudioError('Recording exceeds the size limit', true);
  const reader = response.body?.getReader();
  if (!reader) throw new AudioError('Recording response is empty');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new AudioError('Recording exceeds the size limit', true);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (!size) throw new AudioError('Recording response is empty');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, mime };
}

export async function processHatifRecording(job: HatifRecordingJob, deps: HatifRecordingDependencies): Promise<'ready' | 'retry' | 'parked'> {
  const maxBytes = deps.maxBytes ?? 26_214_400;
  const url = validHatifRecordingUrl(job.provider_url);
  if (!url) {
    await deps.finish(job.id, 'parked', 'Recording URL is not an approved Hatif audio address');
    return 'parked';
  }
  let receipt: HatifAudioReceipt;
  try {
    // The published spec does not establish recording authentication. Do not forward
    // workspace credentials to an unverified URL (docs/calling/providers/hatif.md §3.2).
    const response = await (deps.transport ?? fetch)(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Accept: 'audio/*' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) throw new AudioError('Recording redirects are refused', true);
    if (!response.ok) throw new AudioError(`Recording download failed (${response.status})`, response.status >= 400 && response.status < 500 && ![404, 408, 425, 429].includes(response.status));
    const audio = await audioBytes(response, maxBytes);
    const extension = mimeExtensions[audio.mime]!;
    const path = `telephony/${job.connection_id}/${job.call_id}/${job.file_id}.${extension}`;
    await deps.upload(job, audio.bytes, audio.mime, path);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', audio.bytes as Uint8Array<ArrayBuffer>)), byte => byte.toString(16).padStart(2, '0')).join('');
    receipt = { bytes: audio.bytes.byteLength, hash, mime: audio.mime, path };
  } catch (error) {
    const audioError = error instanceof AudioError ? error : new AudioError('Recording download failed');
    const state = audioError.parked || job.attempts >= 7 ? 'parked' : 'retry';
    await deps.finish(job.id, state, audioError.message.slice(0, 500));
    return state;
  }
  await deps.finish(job.id, 'ready', null, receipt);
  return 'ready';
}

export async function drainHatifRecordings(deps: {
  claim(limit: number): Promise<HatifRecordingJob[]>;
  process(job: HatifRecordingJob): Promise<'ready' | 'retry' | 'parked'>;
}): Promise<{ claimed: number; ready: number; retry: number; parked: number; errors: number }> {
  const jobs = await deps.claim(2);
  const result = { claimed: jobs.length, ready: 0, retry: 0, parked: 0, errors: 0 };
  for (const job of jobs) {
    try { result[await deps.process(job)]++; }
    catch {
      result.errors++;
      console.error(JSON.stringify({ event: 'hatif_recording_job_failed' }));
    }
  }
  return result;
}
