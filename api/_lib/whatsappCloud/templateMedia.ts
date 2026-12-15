// The file a template's media header sends with (migration 20261219100000): kept in this company's private
// `whatsapp-templates` bucket, written and read by the server only. Meta fetches it from a short-lived signed link.
import { getServiceSupabase } from '../supabaseServer.js';
import { SAMPLE_MAX_BYTES, SAMPLE_TYPES, sampleLimitText } from './graph.js';
import { HaberchatError } from '../whatsappTypes.js';

const BUCKET = 'whatsapp-templates';
/** Long enough for a broadcast's last batch and Meta's retries; the bucket itself stays private. */
const LINK_SECONDS = 24 * 60 * 60;

export interface HeaderFile { type: string; bytes: Uint8Array; name?: string; staged?: string }

type SampleType = keyof typeof SAMPLE_TYPES;
const STAGED = /^staging\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|mp4|pdf)$/;
/** A file that says it is a JPEG, PNG, MP4 or PDF starts as one. */
const MAGIC: Record<SampleType, (b: Uint8Array) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'video/mp4': (b) => b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70,
  'application/pdf': (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46,
};
const typeOfExt = (ext: string) => (Object.entries(SAMPLE_TYPES).find(([, e]) => e === ext)?.[0] ?? null) as SampleType | null;

/**
 * Where the browser puts a header file: a one-use signed upload into this company's private bucket, so a file up to
 * Meta's own limit (a 100 MB PDF) never travels inside a request to this server. Files left there over a day are dropped.
 */
export async function headerUploadSlot(type: unknown, size: unknown): Promise<{ path: string; token: string }> {
  if (typeof type !== 'string' || !(type in SAMPLE_TYPES)) throw new HaberchatError(400, 'The file must be a JPEG or PNG picture, an MP4 video or a PDF', { code: 'TEMPLATE_FILE_INVALID' });
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > SAMPLE_MAX_BYTES[type as SampleType]) {
    throw new HaberchatError(400, `The file must be at most ${sampleLimitText(type)}`, { code: 'TEMPLATE_FILE_TOO_BIG' });
  }
  const storage = getServiceSupabase().storage.from(BUCKET);
  await dropOldStaged().catch((err: unknown) => console.error('[whatsapp-cloud] staged template files not swept:', err instanceof Error ? err.message : String(err)));
  const path = `staging/${crypto.randomUUID()}.${SAMPLE_TYPES[type as SampleType]}`;
  const { data, error } = await storage.createSignedUploadUrl(path);
  if (error || !data?.token) throw new Error(`Template file: ${error?.message ?? 'no upload link'}`);
  return { path, token: data.token };
}

async function dropOldStaged(): Promise<void> {
  const storage = getServiceSupabase().storage.from(BUCKET);
  const { data } = await storage.list('staging', { limit: 100, sortBy: { column: 'created_at', order: 'asc' } });
  const old = (data ?? []).filter((f) => f.created_at && Date.parse(f.created_at) < Date.now() - 24 * 60 * 60 * 1000).map((f) => `staging/${f.name}`);
  if (old.length > 0) await storage.remove(old);
}

/** A file the browser put in the bucket (`{ path, name? }`), read back and checked: its kind, its first bytes, its size. */
export async function stagedHeaderFile(value: unknown): Promise<HeaderFile | null> {
  if (value === undefined || value === null) return null;
  const v = value as { path?: unknown; name?: unknown };
  const invalid = () => new HaberchatError(400, 'The header file is not readable; choose it again', { code: 'TEMPLATE_FILE_INVALID' });
  if (typeof v.path !== 'string' || !STAGED.test(v.path)) throw invalid();
  const type = typeOfExt(v.path.split('.').pop() ?? '');
  if (!type) throw invalid();
  const { data, error } = await getServiceSupabase().storage.from(BUCKET).download(v.path);
  if (error || !data) throw invalid();
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.byteLength < 8 || !MAGIC[type](bytes)) {
    await dropHeaderFiles([v.path]).catch(() => undefined);
    throw invalid();
  }
  if (bytes.byteLength > SAMPLE_MAX_BYTES[type]) throw new HaberchatError(400, `The file must be at most ${sampleLimitText(type)}`, { code: 'TEMPLATE_FILE_TOO_BIG' });
  const name = typeof v.name === 'string' ? v.name.replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 120) : undefined;
  return { type, bytes, staged: v.path, ...(name ? { name } : {}) };
}

/** The staged copy is not needed once the template's own file is kept (or the request failed). */
export async function dropStaged(file: HeaderFile | null): Promise<void> {
  if (file?.staged) await dropHeaderFiles([file.staged]);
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
  const type = typeOfExt(path.split('.').pop() ?? '') ?? 'application/octet-stream';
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
