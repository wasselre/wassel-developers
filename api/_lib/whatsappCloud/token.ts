import { getServiceSupabase } from '../supabaseServer.js';
import type { CloudLineRecord } from './lines.js';

/** Resolves only this line's Vault token. The deployment fallback is for legacy lines with no secret. */
export async function tokenForLine(
  line: Pick<CloudLineRecord, 'id' | 'tokenSecretName'>,
  fallback: string | undefined = typeof process !== 'undefined' ? process.env.APP_WA_CLOUD_TOKEN : undefined,
): Promise<string | null> {
  if (line.tokenSecretName === null || line.tokenSecretName === undefined) return fallback ?? null;
  if (!line.id) throw new Error('The official line has no identity for its token.');
  const { data, error } = await getServiceSupabase().rpc('app_whatsapp_cloud_token_read', { p_line: line.id });
  if (error) throw new Error('The official line token could not be read.');
  return typeof data === 'string' && data.length > 0 ? data : null;
}
