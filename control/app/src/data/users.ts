// HQ users: who can sign in to HQ and what each may open. Listing and changing access are database functions
// (hq_users, hq_user_access); creating a sign-in and setting a password go through the hq-users function, which holds
// the service key. The database decides who may do each.
import { call, HqRefusal, type HqSource } from './hq';

export type HqUser = { id: string; email: string; name?: string | null; phone?: string | null; active: boolean; addedAt: string; lastSignInAt: string | null; keys: string[] };
export type HqPermission = { key: string; labelEn: string | null; labelAr: string };

export const loadUsers = (s: HqSource) => call<HqUser[]>(s, 'hq_users');
export const loadPermissions = (s: HqSource) => call<HqPermission[]>(s, 'hq_permissions');
export const setUserAccess = (s: HqSource, userId: string, keys: string[], active: boolean) =>
  call<HqUser>(s, 'hq_user_access', { p_user: userId, p_keys: keys, p_active: active });

async function usersServer<T>(s: HqSource, body: Record<string, unknown>): Promise<T> {
  if (!s.functions) throw new HqRefusal('failed');
  const { data, error } = await s.functions.invoke('hq-users', { body });
  if (error) {
    const answer = (await error.context?.json?.().catch(() => null)) as { error?: unknown } | null;
    throw new HqRefusal(typeof answer?.error === 'string' && /^[a-z_]+$/.test(answer.error) ? answer.error : 'failed');
  }
  return data?.result as T;
}

export const createUser = (s: HqSource, email: string, password: string, keys: string[]) => usersServer<HqUser>(s, { op: 'create', email, password, keys });
/** A new password for someone (a user manager), or for yourself when userId is null (anyone signed in). */
export const setPassword = (s: HqSource, userId: string | null, password: string) =>
  usersServer<{ ok: true }>(s, userId ? { op: 'password', userId, password } : { op: 'password', password });

/** Your own sign-in email; `password` is your current password. */
export const changeMyEmail = (s: HqSource, email: string, password: string) => usersServer<{ email: string }>(s, { op: 'email', email, password });
/** Your own name and mobile number (empty clears). The number comes back in international form. */
export const saveMyAccount = (s: HqSource, name: string, phone: string) =>
  call<{ name: string | null; phone: string | null }>(s, 'hq_my_account_save', { p_name: name, p_phone: phone });

/** The groups the permissions are shown in, by their key's start. */
export function permissionGroup(key: string): 'products' | 'dev' | 'clients' | 'jobs' | 'money' | 'fleet' | 'other' {
  if (key.startsWith('hq.products.')) return 'products';
  if (key.startsWith('hq.dev')) return 'dev';
  if (/^hq\.(clients|switches|tickets|requests)\./.test(key)) return 'clients';
  if (/^hq\.(jobs|applications)\./.test(key)) return 'jobs';
  if (/^hq\.(prices|wallet)\./.test(key)) return 'money';
  if (key.startsWith('fleet.')) return 'fleet';
  return 'other';
}
