import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMyAccess } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { resetModules } from '@/lib/modules/useModules';
import { useAppStore } from '@/stores/appStore';
import type { AppModel, AppRecord, Profile, User } from '@/types';
import { useApplyViewScope, useViewScopeState, type ViewScopeState } from './usePermission';

vi.mock('@/lib/access/client', () => ({ accessRpc: vi.fn(async () => []), loadMyAccess: vi.fn() }));

const USER = 'u-manager';
const model = { id: 'm-followups', name: 'followups', schema: { sections: [] } } as unknown as AppModel;
const rows = [{ id: 'r1', model_id: model.id, data: {} }, { id: 'r2', model_id: model.id, data: {} }] as unknown as AppRecord[];
// The older account profile holds no grant for follow-ups: before workspace access loads it hides every row.
const legacyProfile = { id: 'p-member', is_admin: false, model_permissions: [] } as unknown as Profile;
const user = { id: USER, is_active: true, profile_id: legacyProfile.id } as unknown as User;
const access: MyAccess = {
  user_id: USER,
  is_owner: false,
  kinds: [],
  model_grants: [{ model: 'followups', kind: 'sales', view: 'followups.view', edit: null, delete: null, hidden: false, guarded: {} }],
  workspaces: [{ id: 'w', kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: { 'followups.view': 'team' } }],
};

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();
let seen: { rows: number; scope: ViewScopeState } | null = null;
let mounted: ReturnType<typeof create> | null = null;

function Probe() {
  const scoped = useApplyViewScope(model, rows);
  seen = { rows: scoped.length, scope: useViewScopeState() };
  return null;
}

beforeEach(() => {
  resetModules();
  vi.mocked(loadMyAccess).mockReset();
  seen = null;
  useAccessStore.setState({ me: null, status: 'idle', error: '' });
  useAppStore.setState({ currentUserId: USER, previewProfileId: null, users: [user], profiles: [legacyProfile], roles: [], models: [model] });
});

afterEach(() => {
  act(() => { mounted?.unmount(); });
  mounted = null;
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

describe('record view scope follows workspace access (DB-BW-1)', () => {
  it('is pending while access loads, then shows the rows the loaded access opens', async () => {
    let resolve: (me: MyAccess) => void = () => undefined;
    vi.mocked(loadMyAccess).mockImplementation(() => new Promise<MyAccess>((r) => { resolve = r; }));
    await act(async () => { mounted = create(<Probe />); });
    // Before access arrives the list must not read the empty legacy scope as «no records».
    expect(seen).toMatchObject({ rows: 0, scope: { pending: true, failed: false } });
    await act(async () => { resolve(access); });
    expect(seen).toMatchObject({ rows: 2, scope: { pending: false, failed: false } });
  });

  it('says the scope failed when access cannot be read, and a retry reads it again', async () => {
    vi.mocked(loadMyAccess).mockRejectedValueOnce(new Error('network'));
    await act(async () => { mounted = create(<Probe />); });
    expect(seen).toMatchObject({ rows: 0, scope: { pending: false, failed: true } });
    // A retry that fails again rejects, so the failed banner says the retry failed; while it runs the state stays
    // failed (D2-UI-5), never the first load's loading.
    let reject: (e: Error) => void = () => undefined;
    vi.mocked(loadMyAccess).mockImplementationOnce(() => new Promise<MyAccess>((_r, j) => { reject = j; }));
    let retrying: Promise<void> = Promise.resolve();
    await act(async () => { retrying = seen!.scope.retry(); });
    expect(seen).toMatchObject({ scope: { pending: false, failed: true } });
    await act(async () => { reject(new Error('network')); await expect(retrying).rejects.toThrow('network'); });
    vi.mocked(loadMyAccess).mockResolvedValueOnce(access);
    await act(async () => { await seen!.scope.retry(); });
    expect(seen).toMatchObject({ rows: 2, scope: { pending: false, failed: false } });
  });
});
