// The file a template's media header sends with (migration 20261219100000): kept in this company's private
// `whatsapp-templates` bucket, written and read by the server only. Meta fetches it from a short-lived signed link.
import { getServiceSupabase } from '../supabaseServer.js';
import { SAMPLE_MAX_BYTES, SAMPLE_TYPES } from './graph.js';
import { HaberchatError } from '../whatsappTypes.js';

const BUCKET = 'whatsapp-templates';
/** Long enough for a broadcast's last batch and Meta's retries; the bucket itself stays private. */
const LINK_SECONDS = 24 * 60 * 60;

export interface HeaderFile { type: string; bytes: Uint8Array; name?: string }

/** A file from a request: `{ type, data (base64), name? }`, checked against what Meta takes as a header. */
export function headerFileFrom(value: unknown): HeaderFile | null {
  if (value === undefined || value === null) return null;
  const v = value as { type?: unknown; data?: unknown; name?: unknown };
  const invalid = () => new HaberchatError(400, 'The header file is not readable', { code: 'TEMPLATE_FILE_INVALID' });
  if (typeof v.type !== 'string' || !(v.type in SAMPLE_TYPES) || typeof v.data !== 'string' || v.data.length > 4_200_000) throw invalid();
  let raw: string;
  try { raw = atob(v.data); } catch { throw invalid(); }
  if (raw.length < 1 || raw.length > SAMPLE_MAX_BYTES) throw new HaberchatError(400, 'The header file must be at most 3 MB', { code: 'TEMPLATE_FILE_TOO_BIG' });
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const name = typeof v.name === 'string' ? v.name.replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 120) : undefined;
  return { type: v.type, bytes, ...(name ? { name } : {}) };
}

export async function keepHeaderFile(templateId: string, file: HeaderFile): Promise<string> {
  const path = `${templateId}/header.${SAMPLE_TYPES[file.type as keyof typeof SAMPLE_TYPES]}`;
  const { error } = await getServiceSupabase().storage.from(BUCKET).upload(path, file.bytes, { contentType: file.type, upsert: true });
  if (error) throw new Error(`Template file: ${error.message}`);
  return path;
}

export async function readHeaderFile(path: string): Promise<HeaderFile> {
  const { data, error } = await getServiceSupabase().storage.from(BUCKET).download(path);
  if (error || !data) throw new HaberchatError(409, 'The header file kept for this template cannot be read; choose the file again.', { code: 'TEMPLATE_FILE_MISSING' });
  const ext = path.split('.').pop();
  const type = Object.entries(SAMPLE_TYPES).find(([, e]) => e === ext)?.[0] ?? 'application/octet-stream';
  return { type, bytes: new Uint8Array(await data.arrayBuffer()) };
}

export async function headerFileLink(path: string): Promise<string> {
  const { data, error } = await getServiceSupabase().storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS);
  // One recipient fails, not the whole batch (review mn-2): a file gone from storage is final, anything else is retried.
  if (error || !data?.signedUrl) {
    const gone = /not.?found|404/i.test(error?.message ?? '');
    throw new HaberchatError(gone ? 422 : 503, gone ? 'The header file kept for this template is gone; add it again in Templates.' : 'The header file could not be reached; it is tried again.',
      { code: gone ? 'TEMPLATE_FILE_MISSING' : 'TEMPLATE_FILE_UNREACHABLE', retryable: !gone });
  }
  return data.signedUrl;
}

export async function dropHeaderFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await getServiceSupabase().storage.from(BUCKET).remove(paths);
  if (error) console.error('[whatsapp-cloud] template files not removed:', error.message);
}
