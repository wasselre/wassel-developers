import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertProjectUrl } from '../../src/lib/isolation/policy.js';
import { AuthError } from './auth.js';

/** A workspace permission, e.g. ['marketing', 'campaigns.push']. */
export type Need = readonly [kind: string, key: string];

/**
 * True when the caller (the JWT bound to `db`) holds any of the permissions. A failed
 * check refuses (503). It used to fall back to the legacy marketing-administrator check,
 * which let anyone holding campaigns.push or publishing.schedule through, spending actions
 * included; every company has had the workspace access migration since October.
 */
export const hasAnyPermission = (db: Pick<SupabaseClient, 'rpc'>, needs: readonly Need[]): Promise<boolean> => holdsAny(db, needs);

/** Holds any of the permissions. A failed check is an error, never an answer. */
export async function holdsAny(db: Pick<SupabaseClient, 'rpc'>, needs: readonly Need[]): Promise<boolean> {
  for (const [kind, key] of needs) {
    const { data, error } = await db.rpc('app_authorize', { p_kind: kind, p_key: key });
    if (error) throw new AuthError(503, 'Permission check failed.');
    if (data === true) return true;
  }
  return false;
}

/** Database reads under the caller's own JWT, never the service role. */
export function callerSupabase(req: Request): SupabaseClient {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.toLowerCase().startsWith('bearer ')) throw new AuthError(401, 'missing bearer token');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new AuthError(503, 'Authentication is not configured.');
  return createClient(assertProjectUrl(url), anon, { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } });
}

/** For an endpoint inside withAuth: answers 403 unless the caller holds one of the permissions. */
export async function requirePermission(req: Request, needs: readonly Need[]): Promise<void> {
  if (!(await holdsAny(callerSupabase(req), needs))) throw new AuthError(403, 'Workspace permission required.');
}
