import { projectOriginFor } from '../_shared/projectOrigin.ts';
export interface InvitationTarget { id: string; email: string; auth_uid: string | null; is_active: boolean }
export interface InvitationDependencies {
  projectUrl: string;
  config: { enabled: boolean; supabaseProjectRef: string; dataOrigin?: string; appOrigin: string; allowedOrigins: string[]; redirectPath: string };
  authenticate(token: string): Promise<'administrator' | 'member' | null>;
  findTarget(email: string): Promise<InvitationTarget | null>;
  generateLink(email: string, target: InvitationTarget, redirect: string): Promise<{ url: string; authId: string }>;
  /** Sends the invitation (new login) or a password-reset email (existing login) through Auth's SMTP. */
  sendEmail(email: string, target: InvitationTarget, redirect: string): Promise<{ authId: string }>;
  bindTarget(target: InvitationTarget, authId: string): Promise<boolean>;
}

/** Auth accepted the request but could not send the email (SMTP, rate limit). Safe to show. */
export class InvitationEmailError extends Error {}

/** Only this reviewed capability is active; other Edge Functions remain disabled. */
export function createInvitationHandler(deps: InvitationDependencies) {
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
      return json({ ok: false, error: 'Invitations are unavailable in this environment.' }, 503);
    }
    if (origin && !approvedOrigin) return json({ ok: false, error: 'Unapproved invitation origin.' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    const match = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') ?? '');
    if (!match) return json({ ok: false, error: 'missing_auth' }, 401);
    try {
      const actor = await deps.authenticate(match[1]);
      if (!actor) return json({ ok: false, error: 'invalid_session' }, 401);
      if (actor !== 'administrator') return json({ ok: false, error: 'forbidden' }, 403);
      let body: unknown;
      try { body = await req.json(); } catch { return json({ ok: false, error: 'invalid_body' }, 400); }
      if (!body || typeof body !== 'object' || !('email' in body) || typeof body.email !== 'string') {
        return json({ ok: false, error: 'invalid_email' }, 400);
      }
      const email = body.email.trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: 'invalid_email' }, 400);
      const delivery = 'delivery' in body ? body.delivery : null;
      if (delivery !== 'copy_link' && delivery !== 'email') return json({ ok: false, error: 'Refresh the app to create invitations.' }, 409);
      const redirect = deps.config.appOrigin + deps.config.redirectPath;
      // Older approved administrator apps may send their own origin. Always
      // deliver the link to the existing public production domain instead.
      if ('redirect_to' in body && !deps.config.allowedOrigins.some(allowed => body.redirect_to === allowed + deps.config.redirectPath)) return json({ ok: false, error: 'Unapproved invitation redirect.' }, 400);
      const target = await deps.findTarget(email);
      if (!target?.is_active) return json({ ok: false, error: 'Save and activate the person before creating an invitation.' }, 409);
      if (delivery === 'email') {
        const sent = await deps.sendEmail(email, target, redirect);
        if (target.auth_uid && target.auth_uid !== sent.authId) return json({ ok: false, error: 'Login identity does not match this person.' }, 409);
        if (!await deps.bindTarget(target, sent.authId)) return json({ ok: false, error: 'The person changed while creating the invitation. Try again.' }, 409);
        return json({ ok: true, auth_uid: sent.authId, delivery: 'email' });
      }
      const link = await deps.generateLink(email, target, redirect);
      if (target.auth_uid && target.auth_uid !== link.authId) return json({ ok: false, error: 'Login identity does not match this person.' }, 409);
      if (!await deps.bindTarget(target, link.authId)) return json({ ok: false, error: 'The person changed while creating the invitation. Try again.' }, 409);
      const action = new URL(link.url);
      if (action.origin !== deps.projectUrl || action.pathname !== '/auth/v1/verify' || action.searchParams.get('redirect_to') !== redirect) {
        return json({ ok: false, error: 'Invalid invitation link.' }, 500);
      }
      return json({ ok: true, invitation_url: link.url, auth_uid: link.authId, delivery: 'copy_link' });
    } catch (error) {
      if (error instanceof InvitationEmailError) return json({ ok: false, error: error.message }, 502);
      return json({ ok: false, error: 'Could not create the invitation. Check that the email is not already linked to another account and try again.' }, 400);
    }
  };
}
