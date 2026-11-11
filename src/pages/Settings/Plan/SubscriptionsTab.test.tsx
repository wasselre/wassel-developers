import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/components/ui/ConfirmModal', async () => (await import('./planTestUtils')).confirmModule);

import SubscriptionsTab from './SubscriptionsTab';
import { button, click, deferred, flush, hasButton, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, subscriptions, testEnvironment, text } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);

describe('Plan subscriptions', () => {
  it('covers loading, error and retry, and the fully empty state', async () => {
    const pending = deferred<typeof subscriptions>();
    const api = makeApi({ subscriptions: vi.fn().mockReturnValueOnce(pending.promise) });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.subscriptions as Mock).mockResolvedValueOnce({ items: [], catalogue: [], requests: [] });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Subscriptions, available add-ons and requests will appear here.');
  });

  it('shows null prices and due items, and retains data after a failed refresh', async () => {
    const api = makeApi({ subscriptions: vi.fn().mockResolvedValueOnce(subscriptions).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(subscriptions) });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(text(renderer)).toContain('Price to be set');
    expect(text(renderer)).toContain('Payment due');
    expect(text(renderer)).toContain('Being reviewed');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('Storage pack');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });

  it('hides management actions when either the key or service is unavailable', async () => {
    const api = makeApi({ subscriptions: vi.fn().mockResolvedValue(subscriptions) });
    testEnvironment.services['/api/billing/subscriptions'] = true;
    let renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(hasButton(renderer, 'Request')).toBe(false);
    expect(hasButton(renderer, 'Cancel')).toBe(false);
    renderer.unmount();
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = false;
    renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(hasButton(renderer, 'Request')).toBe(false);
    expect(hasButton(renderer, 'Cancel')).toBe(false);
    renderer.unmount();
    testEnvironment.services['/api/billing/subscriptions'] = true;
    renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(hasButton(renderer, 'Request')).toBe(true);
    expect(hasButton(renderer, 'Cancel')).toBe(true);
  });

  it('confirms self-serve cancellation and shows the changed subscription state', async () => {
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const cancelled = { ...subscriptions, items: subscriptions.items.map((item) => ({ ...item, cancel_at_period_end: true })) };
    const api = makeApi({ subscriptions: vi.fn().mockResolvedValueOnce(subscriptions).mockResolvedValue(cancelled), cancelSubscription: vi.fn().mockResolvedValue({ ok: true }) });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    await click(button(renderer, 'Cancel'));
    expect(text(renderer)).toContain('Cancel this subscription?');
    await click(button(renderer, 'Cancel subscription'));
    expect(api.cancelSubscription).toHaveBeenCalledWith('s1');
    expect(text(renderer)).toContain('Ends this period');
  });
});
