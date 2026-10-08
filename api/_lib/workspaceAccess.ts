import type { SupabaseClient } from '@supabase/supabase-js';

/** A workspace permission, e.g. ['marketing', 'campaigns.push']. */
export type Need = readonly [kind: 'marketing' | 'sales' | 'inventory' | 'technical', key: string];

/**
 * True when the caller (the JWT bound to `db`) holds any of the permissions.
 * Before the workspace access migration exists, falls back to the legacy
 * marketing-administrator check so deployments can ship ahead of it.
 */
export async function hasAnyPermission(db: Pick<SupabaseClient, 'rpc'>, needs: readonly Need[]): Promise<boolean> {
  for (const [kind, key] of needs) {
    const result = await db.rpc('alk_authorize', { p_kind: kind, p_key: key });
    if (result.error) {
      const legacy = await db.rpc('alkhoyool_instagram_authorize');
      return !legacy.error && legacy.data === true;
    }
    if (result.data === true) return true;
  }
  return false;
}
