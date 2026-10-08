import { describe, expect, it } from 'vitest';
import { hasAnyPermission } from './workspaceAccess';

const db = (grants: Record<string, boolean>, missing = false, legacy = false) => ({
  rpc: async (name: string, args?: Record<string, unknown>) => {
    if (name === 'alkhoyool_instagram_authorize') return { data: legacy, error: null };
    if (missing) return { data: null, error: { message: 'function public.alk_authorize does not exist' } };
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
  it('falls back to the legacy administrator check before the migration exists', async () => {
    expect(await hasAnyPermission(db({}, true, true), [['marketing', 'campaigns.push']])).toBe(true);
    expect(await hasAnyPermission(db({}, true, false), [['marketing', 'campaigns.push']])).toBe(false);
  });
});
