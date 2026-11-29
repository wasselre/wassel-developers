/**
 * The signed-in person's own id in the app (users.id).
 *
 * withAuth's `user.userId` is the login's id (Supabase auth), a different number. Every
 * created_by, updated_by and stopped_by column references users(id), so a route that writes
 * the login id there breaks the foreign key: switching a WhatsApp flow on failed this way on
 * the test company (29 Nov 2026), while saving it from the browser worked, because the
 * database's own functions look the person up.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceSupabase } from './supabaseServer.js';

/** The active person behind this login, or null when there is none. */
export async function appUserIdFor(authUid: string, db: Pick<SupabaseClient, 'from'> = getServiceSupabase()): Promise<string | null> {
  const { data, error } = await db.from('users').select('id').eq('auth_uid', authUid).eq('is_active', true).maybeSingle();
  if (error) throw new Error(`The person could not be identified: ${error.message}`);
  return (data as { id: string } | null)?.id ?? null;
}
