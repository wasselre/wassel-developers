import type { SupabaseClient } from '@supabase/supabase-js';

/** Read metadata and sign storage under the same caller. Both requests enforce
 * the independent project's administrator RLS; no elevated credential is used. */
export async function privateFileUrl(client: SupabaseClient, fileId: string, download = false) {
  const { data: file, error } = await client.from('files')
    .select('storage_bucket,storage_path,original_name,mime_type').eq('id', fileId).single();
  if (error || !file) throw error ?? new Error('File not found or access denied');
  const name = (file.original_name || '').trim() || 'file';
  const ext = file.storage_path.split('/').pop()?.split('.').slice(1).pop();
  const filename = ext && !name.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${name}.${ext}` : name;
  const signed = await client.storage.from(file.storage_bucket).createSignedUrl(
    file.storage_path, 300, download ? { download: filename } : undefined,
  );
  if (signed.error || !signed.data?.signedUrl) throw signed.error ?? new Error('Unable to sign private file');
  return { url: signed.data.signedUrl, original_name: file.original_name ?? '', mime_type: file.mime_type ?? '' };
}

/**
 * Many files at once: one read of their rows, then one signing call per bucket, instead of two
 * requests per file (a 48-file Library page used to make about 96). A file's small preview is
 * signed when it has one; only an image falls back to its original, because a PDF or video in an
 * <img> shows a broken picture (its tile keeps the kind icon until its poster exists). The same caller and the same row security decide every file; one the
 * caller cannot read or sign is simply left out.
 */
export async function privateFileUrls(client: SupabaseClient, fileIds: string[]): Promise<{ full: Record<string, string>; thumb: Record<string, string> }> {
  const full: Record<string, string> = {};
  const thumb: Record<string, string> = {};
  const ids = [...new Set(fileIds)];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await client.from('files').select('id,storage_bucket,storage_path,thumb_path,kind').in('id', ids.slice(i, i + 100));
    if (error) throw error;
    const rows = (data ?? []) as Array<{ id: string; storage_bucket: string; storage_path: string; thumb_path: string | null; kind: string | null }>;
    const byBucket = new Map<string, Set<string>>();
    for (const r of rows) {
      const set = byBucket.get(r.storage_bucket) ?? new Set<string>();
      set.add(r.storage_path);
      if (r.thumb_path) set.add(r.thumb_path);
      byBucket.set(r.storage_bucket, set);
    }
    const signedBy = new Map<string, string>();
    for (const [bucket, paths] of byBucket) {
      const signed = await client.storage.from(bucket).createSignedUrls([...paths], 300);
      if (signed.error) throw signed.error;
      for (const s of signed.data ?? []) if (s.path && s.signedUrl && !s.error) signedBy.set(`${bucket}|${s.path}`, s.signedUrl);
    }
    for (const r of rows) {
      const url = signedBy.get(`${r.storage_bucket}|${r.storage_path}`);
      if (url) full[r.id] = url;
      const small = r.thumb_path ? signedBy.get(`${r.storage_bucket}|${r.thumb_path}`) : undefined;
      const preview = small ?? (r.kind === 'image' ? url : undefined);
      if (preview) thumb[r.id] = preview;
    }
  }
  return { full, thumb };
}
