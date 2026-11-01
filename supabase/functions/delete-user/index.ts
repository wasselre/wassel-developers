import { getServiceClient } from '../_shared/supabase.ts';
import { deploymentBinding } from '../_shared/deployment.ts';
import { createDeleteUserHandler } from './handler.ts';
import config from '../../../config/team-invitations.json' with { type: 'json' };

// Gateway verification is off; getUser validates each Bearer token below.
// Same caller rule as invite-user, with the Technical users.manage permission:
// at aal2 when the account has MFA enrolled. A person is removed from the roster
// first (isBound below), and only a system owner can remove a system owner.
Deno.serve(createDeleteUserHandler({
  projectUrl: Deno.env.get('SUPABASE_URL') ?? '',
  config: { ...config, ...deploymentBinding() },
  async authenticate(token) {
    const client = getServiceClient('edge:delete-user');
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return null;
    const authId = data.user.id;
    if (data.user.factors?.some(factor => factor.status === 'verified')) {
      const { data: claims, error: claimsError } = await client.auth.getClaims(token);
      if (claimsError || claims?.claims?.aal !== 'aal2') return { authId, role: 'member' };
    }
    const { data: actor, error: actorError } = await client.from('users')
      .select('id').eq('auth_uid', authId).eq('is_active', true).maybeSingle();
    if (actorError) throw actorError;
    if (!actor) return { authId, role: 'member' };
    const { data: allowed, error: allowedError } = await client.rpc('app_user_holds', { p_user: actor.id, p_kind: 'technical', p_key: 'users.manage' });
    if (allowedError) throw allowedError;
    return { authId, role: allowed === true ? 'administrator' : 'member' };
  },
  async getIdentity(authId) {
    const { data, error } = await getServiceClient('edge:delete-user').auth.admin.getUserById(authId);
    if (error) {
      if (/not\s*found/i.test(error.message ?? '')) return null;
      throw error;
    }
    return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
  },
  async findIdentityByEmail(email) {
    const client = getServiceClient('edge:delete-user');
    const perPage = 1000;
    for (let page = 1; page <= 10; page++) {
      const { data, error } = await client.auth.admin.listUsers({ page, perPage });
      if (error) throw error;
      const match = data.users.find((u) => (u.email ?? '').toLowerCase() === email);
      if (match) return { id: match.id, email: match.email ?? null };
      if (data.users.length < perPage) break;
    }
    return null;
  },
  async isBound(authId) {
    const { count, error } = await getServiceClient('edge:delete-user').from('users')
      .select('id', { count: 'exact', head: true }).eq('auth_uid', authId);
    if (error) throw error;
    return (count ?? 0) > 0;
  },
  async deleteIdentity(authId) {
    const { error } = await getServiceClient('edge:delete-user').auth.admin.deleteUser(authId);
    if (error && !/not\s*found/i.test(error.message ?? '')) throw error;
  },
}));
