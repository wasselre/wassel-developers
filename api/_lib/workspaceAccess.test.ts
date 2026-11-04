import { describe, expect, it } from 'vitest';
import { hasAnyPermission } from './workspaceAccess';

const db = (grants: Record<string, boolean>, missing = false, legacy = false) => ({
  rpc: async (name: string, args?: Record<string, unknown>) => {
    if (name === 'app_instagram_authorize') return { data: legacy, error: null };
    if (missing) return { data: null, error: { message: 'function public.app_authorize does not exist' } };
    return { data: grants[`${args?.p_kind}:${args?.p_key}`] === true, error: null };
  },
}) as never;

describe('hasAnyPermission', () => {
  it('passes when any permission is held', async () => {
    expect(await hasAnyPermission(db({ 'technical:connections.view': true }), [['marketing', 'publishing.schedule'], ['technical', 'connections.view']])).toBe(true);
  });
  it('denies when none is held', async () => {
    expect(await hasAnyPermission(db({}), [['marketing', 'campaigns.push']])).toBe(false);
  });
  it('refuses when the check fails, never asking the legacy administrator check', async () => {
    await expect(hasAnyPermission(db({}, true, true), [['marketing', 'campaigns.push']])).rejects.toMatchObject({ status: 503 });
    await expect(hasAnyPermission(db({}, true, false), [['marketing', 'campaigns.activate']])).rejects.toMatchObject({ status: 503 });
  });
});
