// hq-users: Wassel HQ's users, on wd-control only (owner decision 2026-11-28).
//
//   POST /hq-users  {op: 'create', email, password, keys}   a new HQ user with a password and what they may open
//   POST /hq-users  {op: 'password', userId?, password}     a new password for an HQ user; without userId, for yourself
//   POST /hq-users  {op: 'email', email, password}          your own new sign-in email; password is your current one
//
// Passwords are 10 to 72 characters (Auth's own limit); Auth's password rules answer weak_password.
//
// The caller is the signed-in HQ operator (their session in "Authorization: Bearer …"). Creating a sign-in or setting a
// password needs the service key, so it happens here; who may do it is decided in the database:
// public.hq_user_service_manager (an active operator holding hq.users.manage). Anyone may change their own password.
// Listing users and changing what they may open stay in the database functions hq_users and hq_user_access.
// Secrets: FLEET_CONTROL_REF (must name this project), optional HQ_DEV_ORIGINS (the HQ addresses allowed to call).
import { createClient } from 'npm:@supabase/supabase-js@2.103.3';
import { keyBelongsTo, projectOriginFor } from '../_shared/projectOrigin.ts';

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 10;
/** Supabase Auth refuses longer passwords (bcrypt reads 72 bytes). */
const MAX_PASSWORD = 72;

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
  if (!/^[a-z0-9]{20}$/.test(ref) || url !== projectOriginFor(ref, Deno.env.get('APP_DATA_ORIGIN') || '') || !keyBelongsTo(ref, Deno.env.get('APP_DATA_ORIGIN') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')) return reply(503, { error: 'unavailable' });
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
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reply(400, { error: 'invalid_json' });
    body = parsed as Record<string, unknown>;
  } catch {
    return reply(400, { error: 'invalid_json' });
  }
  const manager = async () => {
    const { data, error } = await service.rpc('hq_user_service_manager', { p_actor: actor });
    return !error && data === true;
  };
  // Where a sign-in stands in HQ: 'active', 'off' or 'none'. This function only ever acts on HQ users.
  const state = async (user: string) => {
    const { data, error } = await service.rpc('hq_user_service_state', { p_user: user });
    if (error) throw error;
    return String(data);
  };
  // Auth's own password rules (length, character kinds, leaked-password check) answer as a weak password.
  const weak = (error: { code?: string; message?: string } | null | undefined) =>
    Boolean(error && (error.code === 'weak_password' || /password/i.test(error.message ?? '')));
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < MIN_PASSWORD || new TextEncoder().encode(password).length > MAX_PASSWORD) return reply(400, { error: 'weak_password' });

  try {
    if (body.op === 'create') {
      if (!(await manager())) return reply(403, { error: 'permission_required' });
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!EMAIL.test(email) || email.length > 254) return reply(400, { error: 'invalid_email' });
      const keys = Array.isArray(body.keys) && body.keys.every((k) => typeof k === 'string') ? body.keys as string[] : null;
      if (!keys || keys.length > 100) return reply(400, { error: 'invalid_keys' });
      // A new sign-in, or the existing one of someone switched off earlier, with this password. Any other existing
      // sign-in on this project (someone never added to HQ, or already switched on) is refused untouched.
      let userId: string | undefined;
      let createdHere = false;
      const made = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { purpose: 'Wassel HQ user' } });
      if (made.data.user) {
        userId = made.data.user.id;
        createdHere = true;
      } else if (weak(made.error)) {
        return reply(400, { error: 'weak_password' });
      } else if (/already|registered|exists/i.test(made.error?.message ?? '')) {
        for (let page = 1; page <= 20 && !userId; page += 1) {
          const list = await service.auth.admin.listUsers({ page, perPage: 200 });
          if (list.error) throw list.error;
          userId = list.data.users.find((u) => (u.email ?? '').toLowerCase() === email)?.id;
          if (list.data.users.length < 200) break;
        }
        if (!userId || (await state(userId)) !== 'off') return reply(409, { error: 'email_taken' });
        const updated = await service.auth.admin.updateUserById(userId, { password, ban_duration: 'none' });
        if (weak(updated.error)) return reply(400, { error: 'weak_password' });
        if (updated.error) throw updated.error;
      } else {
        throw made.error ?? new Error('create failed');
      }
      const { data, error } = await service.rpc('hq_user_service_add', { p_actor: actor, p_user: userId, p_email: email, p_keys: keys });
      if (error) {
        // Never leave behind a sign-in with a password and no HQ access.
        if (createdHere) {
          const removed = await service.auth.admin.deleteUser(userId!);
          if (removed.error) console.error(`[hq-users] could not remove the unused sign-in: ${removed.error.message}`);
        }
        return reply(400, { error: /^[a-z_]+$/.test(error.message) ? error.message : 'failed' });
      }
      return reply(200, { result: data });
    }
    if (body.op === 'password') {
      const userId = body.userId === undefined || body.userId === null ? actor : typeof body.userId === 'string' ? body.userId : '';
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return reply(400, { error: 'invalid_user' });
      const own = userId === actor;
      if (!own && !(await manager())) return reply(403, { error: 'permission_required' });
      // Your own password while you are a switched-on HQ user; someone else's while they are (or were) one.
      const standing = await state(userId);
      if (own ? standing !== 'active' : standing === 'none') return reply(own ? 403 : 404, { error: own ? 'permission_required' : 'user_not_found' });
      const updated = await service.auth.admin.updateUserById(userId, { password });
      if (weak(updated.error)) return reply(400, { error: 'weak_password' });
      if (updated.error) return reply(400, { error: /not.?found/i.test(updated.error.message) ? 'user_not_found' : 'failed' });
      const audit = await service.rpc('hq_user_service_audit', { p_actor: actor, p_action: 'hq_user_password', p_detail: { user: userId, email: updated.data.user?.email ?? null, own } });
      if (audit.error) console.error(`[hq-users] password changed but not logged: ${audit.error.message}`);
      return reply(200, { result: { ok: true } });
    }
    if (body.op === 'email') {
      // Your own sign-in email, while you are a switched-on HQ user. The current password proves it is you at the
      // keyboard (a session left open is not enough to move the sign-in elsewhere).
      if ((await state(actor)) !== 'active') return reply(403, { error: 'permission_required' });
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!EMAIL.test(email) || email.length > 254) return reply(400, { error: 'invalid_email' });
      const before = (who.data.user?.email ?? '').toLowerCase();
      if (email === before) return reply(200, { result: { email } });
      const check = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') || '', { auth: { persistSession: false, autoRefreshToken: false } });
      const signedIn = await check.auth.signInWithPassword({ email: before, password });
      if (signedIn.error || signedIn.data.user?.id !== actor) return reply(400, { error: 'wrong_password' });
      await check.auth.signOut({ scope: 'local' }).catch(() => undefined);
      // Another sign-in already holding the email: say so (Auth itself only reports a database duplicate as a failure).
      for (let page = 1; page <= 20; page += 1) {
        const list = await service.auth.admin.listUsers({ page, perPage: 200 });
        if (list.error) throw list.error;
        if (list.data.users.some((u) => u.id !== actor && (u.email ?? '').toLowerCase() === email)) return reply(409, { error: 'email_taken' });
        if (list.data.users.length < 200) break;
      }
      const updated = await service.auth.admin.updateUserById(actor, { email, email_confirm: true });
      if (updated.error) {
        const taken = updated.error.code === 'email_exists' || /already|registered|exists|duplicate|unique|23505/i.test(updated.error.message);
        return reply(taken ? 409 : 400, { error: taken ? 'email_taken' : 'failed' });
      }
      const saved = await service.rpc('hq_user_service_email', { p_user: actor, p_email: email });
      if (saved.error) {
        // Keep the sign-in and HQ's record the same: put the old email back.
        const back = await service.auth.admin.updateUserById(actor, { email: before, email_confirm: true });
        if (back.error) console.error(`[hq-users] email not recorded and not restored: ${back.error.message}`);
        return reply(400, { error: 'failed' });
      }
      return reply(200, { result: { email } });
    }
    return reply(400, { error: 'unknown_operation' });
  } catch (error) {
    console.error(`[hq-users] ${error instanceof Error ? error.message : String(error)}`);
    return reply(500, { error: 'failed' });
  }
});
