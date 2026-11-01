import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

const BUCKET = 'marketing-assets';
const PREFIX = 'file-ai/tmp';

/** Same fal API as the source system; the bucket stays private here. */
export async function withPrivateAudio<T>(sb: SupabaseClient, bytes: Buffer, read: (url: string) => Promise<T>): Promise<T> {
  const path = `${PREFIX}/${randomUUID()}.m4a`;
  const bucket = sb.storage.from(BUCKET);
  const upload = await bucket.upload(path, bytes, { contentType: 'audio/mp4', upsert: false });
  if (upload.error) throw new Error(`Private audio upload: ${upload.error.message}`);
  try {
    const signed = await bucket.createSignedUrl(path, 600);
    if (signed.error || !signed.data) throw new Error('Private audio signing failed');
    return await read(signed.data.signedUrl);
  } finally {
    const removed = await bucket.remove([path]);
    if (removed.error) console.error(`[file-ai] temporary audio cleanup failed: ${removed.error.message}`);
  }
}

/** Recover objects left by a killed machine, in our namespace only. */
export async function sweepPrivateAudio(sb: SupabaseClient): Promise<void> {
  const bucket = sb.storage.from(BUCKET);
  const list = await bucket.list(PREFIX, { limit: 100, sortBy: { column: 'created_at', order: 'asc' } });
  if (list.error) throw new Error(`Private audio sweep: ${list.error.message}`);
  const paths = (list.data ?? []).filter(o => o.created_at && Date.parse(o.created_at) < Date.now() - 3_600_000)
    .map(o => `${PREFIX}/${o.name}`);
  if (paths.length) {
    const removed = await bucket.remove(paths);
    if (removed.error) throw new Error(`Private audio sweep removal: ${removed.error.message}`);
  }
}
