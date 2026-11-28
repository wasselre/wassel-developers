// hq-users: Wassel HQ's users, on wd-control only (owner decision 2026-11-28).
//
//   POST /hq-users  {op: 'create', email, password, keys}   a new HQ user with a password and what they may open
//   POST /hq-users  {op: 'password', userId?, password}     a new password for a user; without userId, for yourself
//
// The caller is the signed-in HQ operator (their session in "Authorization: Bearer …"). Creating a sign-in or setting a
// password needs the service key, so it happens here; who may do it is decided in the database:
// public.hq_user_service_manager (an active operator holding hq.users.manage). Anyone may change their own password.
// Listing users and changing what they may open stay in the database functions hq_users and hq_user_access.
// Secrets: FLEET_CONTROL_REF (must name this project), optional HQ_DEV_ORIGINS (the HQ addresses allowed to call).
import { createClient } from 'npm:@supabase/supabase-js@2.103.3';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 10;

function corsFor(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const allowed = (Deno.env.get('HQ_DEV_ORIGINS') || 'https://hq.wassel.re').split(',').map((value) => value.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

Deno.serve(async (request) => {
  const cors = corsFor(request);
  const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { ...headers, ...cors } });
  const url = Deno.env.get('SUPABASE_URL') || '';
  const ref = Deno.env.get('FLEET_CONTROL_REF') || '';
  if (!/^[a-z0-9]{20}$/.test(ref) || url !== `https://${ref}.supabase.co`) return reply(503, { error: 'unavailable' });
  if (request.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { persistSession: false } });
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  if (!bearer) return reply(401, { error: 'unauthorized' });
  const who = await service.auth.getUser(bearer);
  const actor = who.data.user?.id;
  if (who.error || !actor) return reply(401, { error: 'unauthorized' });

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 20_000) return reply(413, { error: 'too_large' });
    body = JSON.parse(text);
  } catch {
    return reply(400, { error: 'invalid_json' });
  }
  const manager = async () => {
    const { data, error } = await service.rpc('hq_user_service_manager', { p_actor: actor });
    return !error && data === true;
  };
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < MIN_PASSWORD || password.length > 200) return reply(400, { error: 'weak_password' });

  try {
    if (body.op === 'create') {
      if (!(await manager())) return reply(403, { error: 'permission_required' });
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!EMAIL.test(email) || email.length > 254) return reply(400, { error: 'invalid_email' });
      const keys = Array.isArray(body.keys) && body.keys.every((k) => typeof k === 'string') ? body.keys as string[] : null;
      if (!keys || keys.length > 100) return reply(400, { error: 'invalid_keys' });
      // A new sign-in, or the existing one for that email (for example someone switched off earlier) with this password.
      let userId: string | undefined;
      const made = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { purpose: 'Wassel HQ user' } });
      if (made.data.user) userId = made.data.user.id;
      else if (/already|registered|exists/i.test(made.error?.message ?? '')) {
        for (let page = 1; page <= 20 && !userId; page += 1) {
          const list = await service.auth.admin.listUsers({ page, perPage: 200 });
          if (list.error) throw list.error;
          userId = list.data.users.find((u) => (u.email ?? '').toLowerCase() === email)?.id;
          if (list.data.users.length < 200) break;
        }
        if (!userId) return reply(409, { error: 'email_taken' });
        // Someone already in HQ and switched on is changed from the list, never reset by adding them again.
        const current = await service.rpc('hq_user_service_is_active', { p_user: userId });
        if (current.error) throw current.error;
        if (current.data === true) return reply(409, { error: 'email_taken' });
        const updated = await service.auth.admin.updateUserById(userId, { password, ban_duration: 'none' });
        if (updated.error) throw updated.error;
      } else {
        throw made.error ?? new Error('create failed');
      }
      const { data, error } = await service.rpc('hq_user_service_add', { p_actor: actor, p_user: userId, p_email: email, p_keys: keys });
      if (error) return reply(400, { error: /^[a-z_]+$/.test(error.message) ? error.message : 'failed' });
      return reply(200, { result: data });
    }
    if (body.op === 'password') {
      const userId = body.userId === undefined || body.userId === null ? actor : typeof body.userId === 'string' ? body.userId : '';
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return reply(400, { error: 'invalid_user' });
      if (userId !== actor && !(await manager())) return reply(403, { error: 'permission_required' });
      const updated = await service.auth.admin.updateUserById(userId, { password });
      if (updated.error) return reply(400, { error: /not.?found/i.test(updated.error.message) ? 'user_not_found' : 'failed' });
      await service.rpc('hq_user_service_audit', { p_actor: actor, p_action: 'hq_user_password', p_detail: { user: userId, email: updated.data.user?.email ?? null, own: userId === actor } });
      return reply(200, { result: { ok: true } });
    }
    return reply(400, { error: 'unknown_operation' });
  } catch (error) {
    console.error(`[hq-users] ${error instanceof Error ? error.message : String(error)}`);
    return reply(500, { error: 'failed' });
  }
});
