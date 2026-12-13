import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/components/ui/ConfirmModal', async () => (await import('./planTestUtils')).confirmModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import StorageTab from './StorageTab';
import { button, click, deferred, flush, hasButton, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, storage, storageHistory, subscriptions, summary, testEnvironment, text } from './planTestUtils';

beforeEach(() => {
  resetPlanTestEnvironment();
  testEnvironment.permissions['billing.view'] = true;
});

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
    expect(text(renderer)).toContain('27.2 GB');
    await click(button(renderer, 'Refresh'));
    expect(api.storage).toHaveBeenNthCalledWith(2, true);
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('27.2 GB');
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
    expect(hasButton(renderer, 'Add pack')).toBe(false);
    renderer.unmount();
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = false;
    renderer = await renderPlan(<StorageTab api={api} />);
    expect(hasButton(renderer, 'Add pack')).toBe(false);
    renderer.unmount();
    testEnvironment.services['/api/billing/subscriptions'] = true;
    renderer = await renderPlan(<StorageTab api={api} />);
    expect(hasButton(renderer, 'Add pack')).toBe(true);
  });

  it('does not offer a storage pack while the wallet is not switched on (BW-D3)', async () => {
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const api = makeApi({ storage: vi.fn().mockResolvedValue(storage), storageHistory: vi.fn().mockResolvedValue([]), subscriptions: vi.fn().mockResolvedValue(subscriptions),
      summary: vi.fn().mockResolvedValue({ ...summary, mode: 'ai_postpaid', shadow: true }) });
    const renderer = await renderPlan(<StorageTab api={api} />);
    expect(hasButton(renderer, 'Add pack')).toBe(false);
    expect(api.requestSubscription).not.toHaveBeenCalled();
  });

  it('shows plain file-type names and expands seven history rows to 30 days', async () => {
    const history = Array.from({ length: 30 }, (_, index) => ({ ...storageHistory[0]!, day: `2026-10-${String(index + 1).padStart(2, '0')}` }));
    const api = makeApi({
      storage: vi.fn().mockResolvedValue({ ...storage, by_bucket: [{ bucket: 'project-files', bytes: 1000 }, { bucket: 'internal-private-id', bytes: 2000 }] }),
      storageHistory: vi.fn().mockResolvedValue(history), subscriptions: vi.fn().mockResolvedValue(subscriptions),
    });
    const renderer = await renderPlan(<StorageTab api={api} />);
    expect(text(renderer)).toContain('Files by type');
    expect(text(renderer)).toContain('Project files');
    expect(text(renderer)).toContain('Other files');
    expect(text(renderer)).not.toContain('internal-private-id');
    expect(renderer.root.findAll((node) => node.type === 'span' && node.props.role === 'img')).toHaveLength(7);
    await click(button(renderer, 'Show 30 days'));
    expect(renderer.root.findAll((node) => node.type === 'span' && node.props.role === 'img')).toHaveLength(30);
  });

  it('shows Added with the actual zero charge and refreshes the quota after immediate activation', async () => {
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    let currentStorage = storage;
    let currentSubscriptions = { ...subscriptions, items: [], catalogue: [subscriptions.catalogue[0]!], requests: [] };
    const api = makeApi({
      storage: vi.fn(async () => currentStorage), storageHistory: vi.fn().mockResolvedValue([]), subscriptions: vi.fn(async () => currentSubscriptions),
      requestSubscription: vi.fn(async () => {
        currentStorage = { ...storage, cached: false, quota_bytes: 200_000_000_000 };
        currentSubscriptions = { ...currentSubscriptions, items: [subscriptions.items[0]!] };
        return { ok: true, state: 'active', activated: true, charged_sar: 0 };
      }),
    });
    const renderer = await renderPlan(<StorageTab api={api} />);
    expect(text(renderer)).toContain('100.0 GB');
    await click(button(renderer, 'Add pack'));
    expect(api.requestSubscription).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('Price to be set; nothing will be charged now.');
    expect(text(renderer)).toContain('Cancelling takes effect at the end of the paid period.');
    await click(button(renderer, 'Add pack; nothing is charged now'));
    expect(api.requestSubscription).toHaveBeenCalledWith('storage_100', 1);
    expect(api.storage).toHaveBeenNthCalledWith(2, true);
    expect(text(renderer)).toContain('Storage pack added. Charged SAR 0.00 today. The storage quota has been refreshed.');
    expect(text(renderer)).toContain('Added');
    expect(text(renderer)).toContain('200.0 GB');
  });

  it('keeps a topup_first refusal in the dialog and opens top up only with its key and service', async () => {
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.permissions['billing.pay'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    testEnvironment.services['/api/billing/pay'] = true;
    const api = makeApi({
      storage: vi.fn().mockResolvedValue(storage), storageHistory: vi.fn().mockResolvedValue([]),
      subscriptions: vi.fn().mockResolvedValue({ ...subscriptions, catalogue: [subscriptions.catalogue[0]!], requests: [] }),
      requestSubscription: vi.fn().mockResolvedValue({ ok: false, reason: 'topup_first' }),
    });
    const renderer = await renderPlan(<StorageTab api={api} />);
    await click(button(renderer, 'Add pack'));
    await click(button(renderer, 'Add pack; nothing is charged now'));
    expect(text(renderer)).toContain('Add storage pack?');
    expect(text(renderer)).toContain("The pack was not added: the available balance does not cover today's charge. Nothing was charged.");
    expect(text(renderer)).not.toContain('Storage pack added.');
    expect(api.storage).toHaveBeenCalledTimes(1);
    await click(button(renderer, 'Top up'));
    expect(text(renderer)).toContain('Top up your wallet');
    expect(text(renderer)).not.toContain('Add storage pack?');
    expect(api.startTopup).not.toHaveBeenCalled();
  });

  it('disables paid pack additions with the full reason when the wallet is read-only', async () => {
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const requestSubscription = vi.fn();
    const api = makeApi({
      storage: vi.fn().mockResolvedValue(storage), storageHistory: vi.fn().mockResolvedValue([]),
      subscriptions: vi.fn().mockResolvedValue(subscriptions), summary: vi.fn().mockResolvedValue({ ...summary, state: 'read_only' as const }), requestSubscription,
    });
    const renderer = await renderPlan(<StorageTab api={api} />);
    expect(button(renderer, 'Add pack').props.disabled).toBe(true);
    expect(text(renderer)).toContain('New paid services are paused until the amount due is paid.');
    expect(requestSubscription).not.toHaveBeenCalled();
  });

  it('shows and disables an existing storage request instead of adding a duplicate', async () => {
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const existing = { id: 'storage-request', item: 'storage_100', quantity: 1, state: 'in_progress', created_at: '2026-11-10T10:00:00Z', note: null };
    let currentSubscriptions = { ...subscriptions, catalogue: [subscriptions.catalogue[0]!], requests: [] as typeof subscriptions.requests };
    const api = makeApi({
      storage: vi.fn().mockResolvedValue(storage), storageHistory: vi.fn().mockResolvedValue([]), subscriptions: vi.fn(async () => currentSubscriptions),
      requestSubscription: vi.fn(async () => {
        currentSubscriptions = { ...currentSubscriptions, requests: [existing] };
        return { already: true, ...existing };
      }),
    });
    const renderer = await renderPlan(<StorageTab api={api} />);
    await click(button(renderer, 'Add pack'));
    expect(api.requestSubscription).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('Price to be set; nothing will be charged now.');
    expect(text(renderer)).toContain('Cancelling takes effect at the end of the paid period.');
    await click(button(renderer, 'Add pack; nothing is charged now'));
    expect(text(renderer)).toContain('The existing request is shown below.');
    expect(text(renderer)).toContain('Being reviewed');
    expect(text(renderer)).toContain('A request for this pack is already open.');
    expect(button(renderer, 'Add pack').props.disabled).toBe(true);
    expect(text(renderer)).not.toContain('Added');
    expect(api.storage).toHaveBeenNthCalledWith(2, true);
  });
});
