// Which Meta person a login's connections came from, so Meta's data deletion request for that person
// finds them (docs/marketing/providers/meta-data-deletion.md §3). One documented read:
// GET /{version}/me?fields=id returns the app-scoped id, the same kind of id as `user_id` in Meta's
// signed_request. Built to the published spec, not observed live.
import type { SupabaseClient } from '@supabase/supabase-js';
import { metaAds } from '../../../config/runtimeBindings.js';
import { socialConnectCapability, socialConnectPlatformEnabled, type SocialConnectCapability } from '../../../src/lib/isolation/socialConnect.js';
import {
  platformDataDeletionCapability,
  platformDataDeletionPathEnabled,
  platformDataDeletionRuntimeOn,
} from '../../../src/lib/isolation/platformDataDeletion.js';

const APP_SCOPED_ID = /^[0-9]{1,32}$/;

export interface MetaIdentityOptions {
  env?: Record<string, string | undefined>;
  connect?: SocialConnectCapability;
  deletion?: { enabled: boolean; apiPaths: readonly string[] };
  fetch?: typeof fetch;
}

/** Only while Meta Connect and data deletion are both on: exactly GET /{version}/me?fields=id. */
export function permitsMetaIdentity(url: URL, method: string, options: MetaIdentityOptions = {}): boolean {
  const env = options.env ?? process.env;
  if (env.APP_CONNECT_ENABLED !== 'true' || !socialConnectPlatformEnabled('meta', options.connect ?? socialConnectCapability)) return false;
  if (!platformDataDeletionRuntimeOn(env)
    || !platformDataDeletionPathEnabled('/api/platform-data/deletion', options.deletion ?? platformDataDeletionCapability)) return false;
  if (method !== 'GET' || url.origin !== 'https://graph.facebook.com' || url.username || url.password || url.hash) return false;
  if (url.pathname !== `/${metaAds.graphVersion}/me`) return false;
  const keys = [...new Set(url.searchParams.keys())];
  return keys.length === 1 && keys[0] === 'fields' && url.searchParams.getAll('fields').length === 1 && url.searchParams.get('fields') === 'id';
}

/** The app-scoped id of the person behind this token, or null when it is off or cannot be read. */
export async function metaAppScopedUserId(token: string, options: MetaIdentityOptions = {}): Promise<string | null> {
  const url = new URL(`https://graph.facebook.com/${metaAds.graphVersion}/me`);
  url.searchParams.set('fields', 'id');
  if (!token || !permitsMetaIdentity(url, 'GET', options)) return null;
  try {
    const response = await (options.fetch ?? fetch)(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null) as { id?: unknown } | null;
    return typeof body?.id === 'string' && APP_SCOPED_ID.test(body.id) ? body.id : null;
  } catch {
    return null;
  }
}

/**
 * Records that these connection rows came from this Meta person. Never fails the connection: when the
 * id cannot be read, Meta's deletion request will not find these rows, and a company admin can still
 * erase them (Connections → delete stored data), or Wassel can from Meta's 21-day list.
 */
export async function linkMetaIdentity(
  service: Pick<SupabaseClient, 'rpc'>,
  token: string,
  connectionIds: readonly string[],
  options: MetaIdentityOptions = {},
): Promise<boolean> {
  if (!connectionIds.length) return false;
  const id = await metaAppScopedUserId(token, options);
  if (!id) return false;
  const { error } = await service.rpc('app_social_identity_link', {
    p_platform: 'meta',
    p_provider_user_id: id,
    p_connection_ids: [...new Set(connectionIds)],
  });
  return !error;
}
