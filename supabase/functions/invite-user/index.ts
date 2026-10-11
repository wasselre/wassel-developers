import { getServiceClient } from '../_shared/supabase.ts';
import { createInvitationHandler, InvitationEmailError } from './handler.ts';
import config from '../../../config/team-invitations.json' with { type: 'json' };

// Gateway verification is off; getUser validates each Bearer token below.
Deno.serve(createInvitationHandler({
  projectUrl: Deno.env.get('SUPABASE_URL') ?? '',
  config,
  async authenticate(token) {
    const client = getServiceClient('edge:invite-user');
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return null;
    if (data.user.factors?.some(factor => factor.status === 'verified')) {
      const { data: claims, error: claimsError } = await client.auth.getClaims(token);
      if (claimsError || claims?.claims?.aal !== 'aal2') return 'member';
    }
    const { data: actor, error: actorError } = await client.from('users')
      .select('id,profile_id').eq('auth_uid', data.user.id).eq('is_active', true).maybeSingle();
    if (actorError) throw actorError;
    if (!actor) return 'member';
    // System owners invite people (docs/workspaces-access.md); the approved
    // profile is still honoured until every owner is recorded.
    const { data: owner, error: ownerError } = await client.from('alk_system_owners')
      .select('user_id').eq('user_id', actor.id).maybeSingle();
    if (ownerError && ownerError.code !== '42P01') throw ownerError;
    return owner || actor.profile_id === config.administratorProfileId ? 'administrator' : 'member';
  },
  async findTarget(email) {
    const { data, error } = await getServiceClient('edge:invite-user').from('users')
      .select('id,email,auth_uid,is_active').ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (error) throw error;
    return data;
  },
  async generateLink(email, target, redirectTo) {
    const client = getServiceClient('edge:invite-user');
    if (target.auth_uid) {
      const { data, error } = await client.auth.admin.getUserById(target.auth_uid);
      if (error || data.user?.email?.toLowerCase() !== email) throw new Error('Identity mismatch');
    }
    let { data, error } = await client.auth.admin.generateLink({
      type: target.auth_uid ? 'recovery' : 'invite', email, options: { redirectTo },
    });
    // A previously removed roster entry may still have a confirmed Auth account.
    // Recover only this exact provisioned email; never replace a bound identity.
    if (!target.auth_uid && error?.code === 'email_exists') {
      ({ data, error } = await client.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo } }));
    }
    if (error || !data.properties?.action_link || !data.user?.id) throw new Error('Link creation failed');
    return { url: data.properties.action_link, authId: data.user.id };
  },
  // Emails go out through Auth's custom SMTP (Resend, alkhoyool@wassel.re) —
  // the same path Wassel uses: an invitation for a new login, a password-reset
  // email for a login that already exists.
  async sendEmail(email, target, redirectTo) {
    const client = getServiceClient('edge:invite-user');
    const failed = (error: { message?: string } | null) =>
      new InvitationEmailError(`The invitation email could not be sent: ${error?.message ?? 'unknown error'}`);
    let authId = target.auth_uid;
    if (authId) {
      const { data, error } = await client.auth.admin.getUserById(authId);
      if (error || data.user?.email?.toLowerCase() !== email) throw new Error('Identity mismatch');
    } else {
      const { data, error } = await client.auth.admin.inviteUserByEmail(email, { redirectTo });
      if (!error && data.user?.id) return { authId: data.user.id };
      if (error?.code !== 'email_exists') throw failed(error);
      // A removed roster entry may still have an Auth account for this exact
      // email: find its id (no email is sent by generateLink), then reset.
      const { data: link, error: linkError } = await client.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo } });
      if (linkError || !link.user?.id) throw new Error('Link creation failed');
      authId = link.user.id;
    }
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw failed(error);
    return { authId };
  },
  async bindTarget(target, authId) {
    let query = getServiceClient('edge:invite-user').from('users')
      .update({ auth_uid: authId }).eq('id', target.id).eq('email', target.email).eq('is_active', true);
    query = target.auth_uid ? query.eq('auth_uid', target.auth_uid) : query.is('auth_uid', null);
    const { data, error } = await query.select('id');
    return !error && data?.length === 1;
  },
}));
