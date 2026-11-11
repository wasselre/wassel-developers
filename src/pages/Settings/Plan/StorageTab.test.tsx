import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);

import StorageTab from './StorageTab';
import { button, click, deferred, flush, hasButton, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, storage, storageHistory, subscriptions, testEnvironment, text } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);

describe('Plan storage', () => {
  it('covers loading, error and retry, and empty storage readings', async () => {
    const pending = deferred<typeof storage>();
    const api = makeApi({ storage: vi.fn().mockReturnValueOnce(pending.promise), storageHistory: vi.fn().mockResolvedValue([]), subscriptions: vi.fn().mockResolvedValue({ items: [], catalogue: [], requests: [] }) });
    const renderer = await renderPlan(<StorageTab api={api} />);
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.storage as Mock).mockResolvedValueOnce({ ...storage, db_bytes: 0, files_bytes: 0, total_bytes: 0, by_bucket: [], quota_bytes: 0, used_pct: 0 });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Storage use, history and available packs will appear here.');
  });

  it('reads cached storage first, refreshes live data, and retains the last good reading on failure', async () => {
    const api = makeApi({
      storage: vi.fn().mockResolvedValueOnce(storage).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...storage, cached: false }),
      storageHistory: vi.fn().mockResolvedValue(storageHistory), subscriptions: vi.fn().mockResolvedValue(subscriptions),
    });
    const renderer = await renderPlan(<StorageTab api={api} />);
    expect(api.storage).toHaveBeenNthCalledWith(1, false);
    expect(api.storageHistory).toHaveBeenCalledWith(30);
    expect(text(renderer)).toContain('25.33 GB');
    await click(button(renderer, 'Refresh'));
    expect(api.storage).toHaveBeenNthCalledWith(2, true);
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('25.33 GB');
    expect(button(renderer, /Refresh in/.source).props.disabled).toBe(true);
    await click(button(renderer, 'Retry'));
    expect(api.storage).toHaveBeenNthCalledWith(3, true);
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });

  it('warns at 80% and 100% of quota', async () => {
    const api = makeApi({ storage: vi.fn().mockResolvedValueOnce({ ...storage, used_pct: 85, level: 'warn80' }).mockResolvedValueOnce({ ...storage, used_pct: 100, level: 'full' }), storageHistory: vi.fn().mockResolvedValue([]), subscriptions: vi.fn().mockResolvedValue(subscriptions) });
    const renderer = await renderPlan(<StorageTab api={api} />);
    expect(text(renderer)).toContain('Storage has reached 80% of its quota.');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The storage quota is full.');
  });

  it('hides pack requests without the key or service and shows them with both', async () => {
    const api = makeApi({ storage: vi.fn().mockResolvedValue(storage), storageHistory: vi.fn().mockResolvedValue([]), subscriptions: vi.fn().mockResolvedValue(subscriptions) });
    testEnvironment.services['/api/billing/subscriptions'] = true;
    let renderer = await renderPlan(<StorageTab api={api} />);
    expect(hasButton(renderer, 'Request')).toBe(false);
    renderer.unmount();
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = false;
    renderer = await renderPlan(<StorageTab api={api} />);
    expect(hasButton(renderer, 'Request')).toBe(false);
    renderer.unmount();
    testEnvironment.services['/api/billing/subscriptions'] = true;
    renderer = await renderPlan(<StorageTab api={api} />);
    expect(hasButton(renderer, 'Request')).toBe(true);
  });
});
