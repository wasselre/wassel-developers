/**
 * Shared server-side service-role client. Bypasses RLS; each endpoint must
 * authenticate and authorize its caller before using it. Factory identity
 * headers attribute requests and do not provide authorization.
 */

import { type SupabaseClient } from '@supabase/supabase-js';
import { makeServiceClient } from './serviceClient.js';

let cached: SupabaseClient | null = null;

export function getServiceSupabase(): SupabaseClient {
  if (cached) return cached;
  // T2: identity-tagged service-role client (x-wassel-service='api:server').
  const client = makeServiceClient('api:server');
  if (!client) {
    throw new Error(
      'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are required for the service-role client',
    );
  }
  cached = client;
  return cached;
}
