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
