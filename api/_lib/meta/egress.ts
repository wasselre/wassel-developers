import type { SupabaseClient } from '@supabase/supabase-js';
import { metaEnvironmentAdAccountId } from '../../../src/lib/isolation/deployment.js';
import { createSocialConnectionRequest, permitsSocialAccount } from '../socialConnections/index.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { readManagedMetaRegistry, type MetaRegistryClient } from './managed.js';

export function metaAdAccountPathId(url: URL): string | null {
  if (url.origin !== 'https://graph.facebook.com') return null;
  return url.pathname.match(/^\/v\d+(?:\.\d+)?\/act_(\d+)(?:\/|$)/)?.[1] ?? null;
}

export async function permitsMetaAdAccount(url: URL, client: MetaRegistryClient = getServiceSupabase()): Promise<boolean> {
  const requested = metaAdAccountPathId(url);
  if (!requested) return false;
  try {
    const registry = await readManagedMetaRegistry(client);
    if (!registry) return requested === metaEnvironmentAdAccountId();
    if (registry.adAccount.external_id.replace(/^act_/, '') !== requested) return false;
    return await permitsSocialAccount('meta', registry.adAccount.external_id,
      createSocialConnectionRequest(client as SupabaseClient));
  } catch {
    return false;
  }
}

/** Runs before every other Meta allowlist, including mutations and generic fetch. */
export function guardMetaAdAccountEgress(
  original: typeof fetch,
  permit: (url: URL) => Promise<boolean> = permitsMetaAdAccount,
): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), process.env.APP_ORIGIN);
    if (metaAdAccountPathId(url) !== null && !(await permit(url))) {
      throw new Error('Meta ad account is not this company\'s registered managed account.');
    }
    return original(input, init);
  };
}
