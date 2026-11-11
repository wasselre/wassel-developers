import { maqsam as binding } from '../../config/runtimeBindings.js';
import { getServiceSupabase } from './supabaseServer.js';
import { fetchRecording, type MaqsamConnection } from './maqsam.js';

export async function archiveMaqsamRecording(id: string, providerId: string, connection?: MaqsamConnection): Promise<string> {
  const supa = getServiceSupabase();
  const { data: claim, error } = await supa.rpc('app_maqsam_asset_claim', { p_id: id, p_provider_id: providerId });
  if (error) throw new Error('Recording retry state could not be claimed.');
  if (!claim) {
    const { data, error: readError } = await supa.from('app_maqsam_assets').select('state').eq('call_id', id).single();
    if (readError) throw new Error('Recording status unavailable.');
    return data.state;
  }
  let state = 'pending'; let code: string | null = null; let byteLength: number | null = null; let sha256: string | null = null;
  const path = `${id}.mp3`;
  try {
    const bytes = await fetchRecording(providerId, connection);
    if (bytes) {
      const { error: uploadError } = await supa.storage.from(binding.recordingBucket).upload(path, bytes, { contentType: 'audio/mpeg', upsert: true });
      if (uploadError) throw new Error('storage_upload_failed');
      byteLength = bytes.byteLength;
      sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
      state = 'ready';
    } else code = 'provider_not_ready';
  } catch { state = 'error'; code = 'archive_failed'; }
  const { error: saveError } = await supa.rpc('app_maqsam_asset_finish', {
    p_id: id, p_lease: claim, p_state: state, p_path: state === 'ready' ? path : null,
    p_bytes: byteLength, p_sha256: sha256, p_error: code,
  });
  if (saveError) throw new Error('Recording archive result could not be saved.');
  return state;
}
