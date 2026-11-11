import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accessRpc, loadMyAccess } from '@/lib/access/client';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { getModuleSnapshot, getModuleState, moduleClosed, moduleOn } from './state';
import { MODULES } from './manifest';
import { applyDeviceModules, loadModules, resetModules } from './useModules';
import type { ModuleRow } from './state';

vi.mock('@/lib/access/client', () => ({ accessRpc: vi.fn(), loadMyAccess: vi.fn() }));

const access = { user_id: 'u1', is_owner: false, kinds: [], model_grants: [], workspaces: [] } as MyAccess;
const modules: ModuleRow[] = [{
  key: 'sales', kind: 'workspace', workspace_kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات',
  always_on: false, entitled: true, source: 'grandfathered', paid_until: null, on: false,
}];

describe('module boot loading', () => {
  beforeEach(() => {
    resetModules();
    vi.mocked(accessRpc).mockReset();
    vi.mocked(loadMyAccess).mockReset();
    useAccessStore.setState({ me: null, status: 'idle', error: '' });
  });

  it('shares one read and reuses its answer', async () => {
    vi.mocked(accessRpc).mockResolvedValue(modules);
    await Promise.all([loadModules(), loadModules()]);
    await loadModules();
    expect(accessRpc).toHaveBeenCalledOnce();
    expect(accessRpc).toHaveBeenCalledWith('app_modules_me');
    expect(getModuleState()).toEqual(modules);
    expect(getModuleSnapshot().loading).toBe(false);
  });

  it('does not let a late device copy overwrite the network-first answer', async () => {
    vi.mocked(accessRpc).mockResolvedValue(modules);
    await loadModules();
    applyDeviceModules([{ ...modules[0], name_en: 'Cached sales' }]);
    expect(getModuleState()).toEqual(modules);
    expect(getModuleSnapshot().settled).toBe(true);
  });

  it('still loads the server answer when the device copy paints first', async () => {
    applyDeviceModules([{ ...modules[0], name_en: 'Cached sales' }]);
    expect(getModuleState()?.[0].name_en).toBe('Cached sales');
    vi.mocked(accessRpc).mockResolvedValue(modules);
    await loadModules();
    expect(accessRpc).toHaveBeenCalledOnce();
    expect(getModuleState()).toEqual(modules);
  });

  it('keeps the last answer after a failed refresh', async () => {
    vi.mocked(accessRpc).mockResolvedValueOnce(modules).mockRejectedValueOnce(new Error('offline'));
    await loadModules();
    await loadModules(true);
    expect(getModuleState()).toEqual(modules);
    expect(getModuleSnapshot().loading).toBe(false);
  });

  it('stays open after an initial failure', async () => {
    vi.mocked(accessRpc).mockRejectedValue(new Error('offline'));
    await loadModules();
    expect(getModuleState()).toBeNull();
    expect(moduleOn('sales')).toBe(true);
  });

  it('leaves every page open when the entitlement function is not installed', async () => {
    vi.mocked(accessRpc).mockRejectedValue({ code: 'PGRST202', message: 'function not found' });
    await loadModules();
    const pages = MODULES.flatMap((module) => [...module.pages, ...(module.planned?.pages ?? [])]);
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) expect(moduleClosed(page)).toBe(false);
    expect(MODULES.every((module) => moduleOn(module.key))).toBe(true);
    expect(getModuleState()).toBeNull();
  });

  it('makes no browser database request for always-on modules', () => {
    expect(moduleOn('core')).toBe(true);
    expect(moduleOn('technical')).toBe(true);
    expect(accessRpc).not.toHaveBeenCalled();
  });

  it('does not let the previous user\'s in-flight answer replace a reset session', async () => {
    let finishOld!: (rows: ModuleRow[]) => void;
    vi.mocked(accessRpc)
      .mockImplementationOnce(() => new Promise<ModuleRow[]>((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce([]);
    const old = loadModules();
    resetModules();
    await loadModules();
    finishOld(modules);
    await old;
    expect(getModuleState()).toEqual([]);
  });

  it('loads modules with workspace access without a module failure denying access', async () => {
    vi.mocked(loadMyAccess).mockResolvedValue(access);
    vi.mocked(accessRpc).mockRejectedValue(new Error('modules unavailable'));
    await useAccessStore.getState().load();
    expect(useAccessStore.getState()).toMatchObject({ me: access, status: 'ready' });
    expect(loadMyAccess).toHaveBeenCalledOnce();
    expect(accessRpc).toHaveBeenCalledWith('app_modules_me');
    expect(getModuleState()).toBeNull();
  });
});
