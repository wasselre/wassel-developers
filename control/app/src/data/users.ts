// HQ users: who can sign in to HQ and what each may open. Listing and changing access are database functions
// (hq_users, hq_user_access); creating a sign-in and setting a password go through the hq-users function, which holds
// the service key. The database decides who may do each.
import { call, HqRefusal, type HqSource } from './hq';

export type HqUser = { id: string; email: string; active: boolean; addedAt: string; lastSignInAt: string | null; keys: string[] };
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
export const setPassword = (s: HqSource, userId: string, password: string) => usersServer<{ ok: true }>(s, { op: 'password', userId, password });

/** The groups the permissions are shown in, by their key's start. */
export function permissionGroup(key: string): 'dev' | 'clients' | 'money' | 'fleet' | 'other' {
  if (key.startsWith('hq.dev')) return 'dev';
  if (/^hq\.(clients|switches|tickets|requests|jobs)/.test(key)) return 'clients';
  if (/^hq\.(prices|wallet)/.test(key)) return 'money';
  if (key.startsWith('fleet.')) return 'fleet';
  return 'other';
}
