import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertProjectUrl } from '../../src/lib/isolation/policy.js';
import { serviceIdentityHeaders } from './serviceClient.js';
import { MaqsamError } from './maqsam.js';
import { holdsAny, type Need } from './workspaceAccess.js';

export interface MaqsamContext { user_id: string; is_manager: boolean; email: string | null }
/** The signed-in caller, who must hold one of `needs`. is_manager: they hold calls.settings. */
export async function maqsamCaller(req: Request, needs: readonly Need[]): Promise<{ client: SupabaseClient; context: MaqsamContext }> {
  const authorization = req.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ') || !authorization.slice(7).trim()) throw new MaqsamError(401, 'Sign in to use Maqsam.');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new MaqsamError(503, 'Server configuration is missing.');
  const client = createClient(assertProjectUrl(url), key, { auth: { persistSession: false }, global: { headers: { Authorization: authorization, ...serviceIdentityHeaders('api:maqsam') } } });
  const { data: auth, error: authError } = await client.auth.getUser(authorization.slice(7));
  if (authError || !auth.user) throw new MaqsamError(401, 'Your session has expired.');
  const { data, error } = await client.rpc('app_maqsam_context');
  if (error || !data?.user_id) throw new MaqsamError(403, 'Active Sales access is required.');
  if (!(await holdsAny(client, needs))) throw new MaqsamError(403, 'Workspace permission required.');
  return { client, context: { ...(data as MaqsamContext), is_manager: await holdsAny(client, [['sales', 'calls.settings']]) } };
}
export async function accessiblePhone(client: SupabaseClient, phone: unknown): Promise<string> {
  if (typeof phone !== 'string' || phone.length > 40) throw new MaqsamError(400, 'Choose a client number.');
  const { data, error } = await client.rpc('app_maqsam_client_phone', { p_phone: phone });
  if (error || typeof data !== 'string') throw new MaqsamError(403, 'This client number is unavailable to your account.');
  return data;
}
