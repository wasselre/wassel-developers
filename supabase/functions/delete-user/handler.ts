import { projectOriginFor } from '../_shared/projectOrigin.ts';
export interface AuthIdentity { id: string; email: string | null }
export interface DeleteUserDependencies {
  projectUrl: string;
  config: { enabled: boolean; supabaseProjectRef: string; dataOrigin?: string; appOrigin: string; allowedOrigins: string[] };
  /** The caller's auth id and role, or null for an invalid session. */
  authenticate(token: string): Promise<{ authId: string; role: 'administrator' | 'member' } | null>;
  getIdentity(authId: string): Promise<AuthIdentity | null>;
  findIdentityByEmail(email: string): Promise<AuthIdentity | null>;
  /** True while any public.users row is still bound to this auth id. */
  isBound(authId: string): Promise<boolean>;
  deleteIdentity(authId: string): Promise<void>;
  /** Test seam for the bound-row re-check delay. */
  wait?: (ms: number) => Promise<void>;
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/**
 * Removes the Supabase Auth login of a person already deleted from the team
 * roster, so the email can be invited again and the old login cannot sign in.
 * The app deletes the public.users row first; this only removes identities no
 * roster row still references, and never the caller's own.
 */
export function createDeleteUserHandler(deps: DeleteUserDependencies) {
  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get('origin');
    const approvedOrigin = origin && deps.config.allowedOrigins.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': approvedOrigin ? origin : deps.config.appOrigin,
      // The SPA's Supabase client adds the x-wassel-* caller headers to every
      // request; a preflight that does not allow them blocks the POST.
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-wassel-service, x-wassel-tab, x-wassel-build',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Cache-Control': 'no-store', 'Vary': 'Origin',
    };
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
    if (!deps.config.enabled || deps.projectUrl !== projectOriginFor(deps.config.supabaseProjectRef, deps.config.dataOrigin)) {
      return json({ ok: false, error: 'User deletion is unavailable in this environment.' }, 503);
    }
    if (origin && !approvedOrigin) return json({ ok: false, error: 'Unapproved origin.' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    const match = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') ?? '');
    if (!match) return json({ ok: false, error: 'missing_auth' }, 401);
    try {
      const actor = await deps.authenticate(match[1]);
      if (!actor) return json({ ok: false, error: 'invalid_session' }, 401);
      if (actor.role !== 'administrator') return json({ ok: false, error: 'forbidden' }, 403);
      let body: unknown;
      try { body = await req.json(); } catch { return json({ ok: false, error: 'invalid_body' }, 400); }
      if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid_body' }, 400);
      const rawEmail = 'email' in body && typeof body.email === 'string' ? body.email : '';
      const rawAuthId = 'auth_uid' in body && typeof body.auth_uid === 'string' ? body.auth_uid.trim() : '';
      const email = rawEmail.trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: 'invalid_email' }, 400);
      if (rawAuthId && !UUID.test(rawAuthId)) return json({ ok: false, error: 'invalid_auth_uid' }, 400);

      const identity = rawAuthId ? await deps.getIdentity(rawAuthId) : await deps.findIdentityByEmail(email);
      // No login for this person — nothing to remove.
      if (!identity) return json({ ok: true, deleted: false });
      if ((identity.email ?? '').toLowerCase() !== email) return json({ ok: false, error: 'Login identity does not match this person.' }, 409);
      if (identity.id === actor.authId) return json({ ok: false, error: 'cannot_delete_self' }, 400);
      // The app deletes the roster row in the background just before calling
      // this, so give that delete a few seconds to land before refusing.
      const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      let bound = await deps.isBound(identity.id);
      for (let attempt = 0; bound && attempt < 4; attempt++) {
        await wait(750);
        bound = await deps.isBound(identity.id);
      }
      if (bound) return json({ ok: false, error: 'This login still belongs to a team member. Remove the person first.' }, 409);
      await deps.deleteIdentity(identity.id);
      return json({ ok: true, deleted: true });
    } catch {
      return json({ ok: false, error: 'Could not delete the login. Try again.' }, 400);
    }
  };
}
