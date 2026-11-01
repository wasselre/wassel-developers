import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertProjectUrl } from '../../src/lib/isolation/policy.js';
import { AuthError } from './auth.js';

/** A workspace permission, e.g. ['marketing', 'campaigns.push']. */
export type Need = readonly [kind: string, key: string];

/**
 * True when the caller (the JWT bound to `db`) holds any of the permissions.
 * Before the workspace access migration exists, falls back to the legacy
 * marketing-administrator check so deployments can ship ahead of it.
 */
export async function hasAnyPermission(db: Pick<SupabaseClient, 'rpc'>, needs: readonly Need[]): Promise<boolean> {
  for (const [kind, key] of needs) {
    const result = await db.rpc('app_authorize', { p_kind: kind, p_key: key });
    if (result.error) {
      const legacy = await db.rpc('app_instagram_authorize');
      return !legacy.error && legacy.data === true;
    }
    if (result.data === true) return true;
  }
  return false;
}

/** Holds any of the permissions. A failed check is an error, never an answer. */
export async function holdsAny(db: Pick<SupabaseClient, 'rpc'>, needs: readonly Need[]): Promise<boolean> {
  for (const [kind, key] of needs) {
    const { data, error } = await db.rpc('app_authorize', { p_kind: kind, p_key: key });
    if (error) throw new AuthError(503, 'Permission check failed.');
    if (data === true) return true;
  }
  return false;
}

/** For an endpoint inside withAuth: answers 403 unless the caller holds one of the permissions. */
export async function requirePermission(req: Request, needs: readonly Need[]): Promise<void> {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.toLowerCase().startsWith('bearer ')) throw new AuthError(401, 'missing bearer token');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new AuthError(503, 'Authentication is not configured.');
  const db = createClient(assertProjectUrl(url), anon, { auth: { persistSession: false }, global: { headers: { Authorization: authorization } } });
  if (!(await holdsAny(db, needs))) throw new AuthError(403, 'Workspace permission required.');
}
