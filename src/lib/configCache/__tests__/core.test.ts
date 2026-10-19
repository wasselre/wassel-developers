import { describe, it, expect } from 'vitest';
import type { User } from '@/types';
import { BOOT_CONFIG_KEYS, CONFIG_FORMAT, CONFIG_TABLES, MAX_CONFIG_AGE_MS, judgeConfigRow } from '../core';
import type { BootConfig, ConfigRow } from '../core';

const NOW = Date.UTC(2026, 9, 19, 12, 0, 0);
const user = (over: Partial<User> = {}): User =>
  ({ id: 'u1', auth_uid: 'auth-1', email: 'Rep@Example.com', is_active: true, profile_id: 'p1', ...over }) as unknown as User;
const access = { user_id: 'u1', is_owner: false, workspaces: [] };

function config(over: Partial<BootConfig> = {}): BootConfig {
  const empty = Object.fromEntries(BOOT_CONFIG_KEYS.map((k) => [k, []])) as unknown as BootConfig;
  return {
    ...empty,
    models: [{ id: 'm1', name: 'clients' }] as unknown as BootConfig['models'],
    users: [user()],
    profiles: [{ id: 'p1', is_admin: false, model_permissions: [] }] as unknown as BootConfig['profiles'],
    ...over,
  };
}
const row = (over: Partial<ConfigRow> = {}): ConfigRow => ({
  scope: 'auth-1', f: CONFIG_FORMAT, writtenAt: NOW - 60_000, userId: 'u1', config: config(), access, ...over,
});

describe('judgeConfigRow', () => {
  it('paints a fresh copy for the same account and resolves its app user and access', () => {
    const v = judgeConfigRow(row(), 'auth-1', 'auth-1', 'rep@example.com', NOW);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.user.id).toBe('u1');
      expect(v.access).toBe(access);
    }
  });

  it('resolves an unbound row by email, case-insensitively, as initialize() does', () => {
    const r = row({ config: config({ users: [user({ auth_uid: null as unknown as string })] }) });
    expect(judgeConfigRow(r, 'auth-1', 'auth-1', 'REP@example.com', NOW).ok).toBe(true);
  });

  it.each([
    ['no device copy', undefined],
    ['format changed', row({ f: CONFIG_FORMAT + 1 })],
    ['another user', row({ scope: 'auth-2' })],
    ['older than 14 days', row({ writtenAt: NOW - MAX_CONFIG_AGE_MS - 1 })],
    ['incomplete', row({ config: { ...config(), workflows: undefined } as unknown as BootConfig })],
    ['incomplete', row({ config: config({ models: [] }) })],
    ['no workspace access', row({ access: null })],
    ['no app user', row({ config: config({ users: [user({ auth_uid: 'auth-9', email: 'other@example.com' })] }) })],
    ['account disabled', row({ config: config({ users: [user({ is_active: false })] }) })],
    ['different app user', row({ userId: 'u2' })],
    ['no profile', row({ config: config({ users: [user({ profile_id: 'p9' })] }) })],
  ])('does not paint: %s', (reason, r) => {
    const v = judgeConfigRow(r as ConfigRow | undefined, 'auth-1', 'auth-1', 'rep@example.com', NOW);
    expect(v).toEqual({ ok: false, reason });
  });

  it('refuses writes to exactly the tables the copy holds', () => {
    expect(CONFIG_TABLES.size).toBe(BOOT_CONFIG_KEYS.length);
    for (const t of ['models', 'profiles', 'users', 'workflows', 'model_views']) expect(CONFIG_TABLES.has(t)).toBe(true);
    for (const t of ['records', 'workflow_runs', 'activity_log', 'whatsapp_numbers']) expect(CONFIG_TABLES.has(t)).toBe(false);
  });
});
