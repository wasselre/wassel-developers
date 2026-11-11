import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/components/ui/ConfirmModal', async () => (await import('./planTestUtils')).confirmModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import SubscriptionsTab from './SubscriptionsTab';
import { button, click, deferred, flush, hasButton, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, subscriptions, summary, testEnvironment, text } from './planTestUtils';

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

  it('keeps team requests but hides the storage pack while the wallet is not switched on (BW-D3)', async () => {
    testEnvironment.permissions['billing.view'] = true;
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const api = makeApi({ subscriptions: vi.fn().mockResolvedValue(subscriptions), summary: vi.fn().mockResolvedValue({ ...summary, mode: 'ai_postpaid', shadow: true }) });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(hasButton(renderer, 'Add pack')).toBe(false);
    expect(hasButton(renderer, 'Request')).toBe(true);
  });

  it('confirms a storage charge before adding it and keeps team requests separate', async () => {
    testEnvironment.permissions['billing.view'] = true;
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const priced = { ...subscriptions, catalogue: [{ ...subscriptions.catalogue[0]!, price_sar: 100 }, subscriptions.catalogue[1]!] };
    const api = makeApi({ subscriptions: vi.fn().mockResolvedValue(priced), requestSubscription: vi.fn().mockResolvedValue({ ok: true, state: 'active', charged_sar: 66.6667 }) });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(text(renderer)).toContain('Add a storage pack now, or request another add-on');
    expect(text(renderer)).toContain('The team will confirm this add-on with you.');
    expect(text(renderer)).not.toContain('self-serve');
    await click(button(renderer, 'Add pack'));
    expect(api.requestSubscription).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('Monthly price:');
    expect(text(renderer)).toContain('Charged today for the rest of this month:');
    expect(text(renderer)).toContain('Cancelling takes effect at the end of the paid period.');
    await click(button(renderer, 'Add and charge'));
    expect(api.requestSubscription).toHaveBeenNthCalledWith(1, 'storage_100', 1);
    expect(text(renderer)).toContain('Storage pack added. Charged 66.67 SAR today.');
    await click(button(renderer, 'Request'));
    expect(api.requestSubscription).toHaveBeenNthCalledWith(2, 'seats', 1);
  });

  it('keeps a thrown topup_first refusal open and directs people without payment access to an admin', async () => {
    testEnvironment.permissions['billing.view'] = true;
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const api = makeApi({
      subscriptions: vi.fn().mockResolvedValue(subscriptions),
      requestSubscription: vi.fn().mockRejectedValue(new Error('Request failed: topup_first')),
    });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    await click(button(renderer, 'Add pack'));
    await click(button(renderer, 'Add pack; nothing is charged now'));
    expect(text(renderer)).toContain('Add storage pack?');
    expect(text(renderer)).toContain("The pack was not added: the available balance does not cover today's charge. Nothing was charged.");
    expect(text(renderer)).toContain('Ask an admin who can pay to top up the wallet.');
    expect(hasButton(renderer, 'Top up')).toBe(false);
    expect(text(renderer)).not.toContain('Storage pack added.');
    expect(api.subscriptions).toHaveBeenCalledTimes(1);
  });

  it('disables only paid pack additions when the wallet is read-only', async () => {
    testEnvironment.permissions['billing.view'] = true;
    testEnvironment.permissions['billing.subscriptions_manage'] = true;
    testEnvironment.services['/api/billing/subscriptions'] = true;
    const requestSubscription = vi.fn();
    const api = makeApi({
      subscriptions: vi.fn().mockResolvedValue(subscriptions), summary: vi.fn().mockResolvedValue({ ...summary, state: 'read_only' as const }), requestSubscription,
    });
    const renderer = await renderPlan(<SubscriptionsTab api={api} />);
    expect(button(renderer, 'Add pack').props.disabled).toBe(true);
    expect(button(renderer, 'Request').props.disabled).toBe(false);
    expect(text(renderer)).toContain('New paid services are paused until the amount due is paid.');
    expect(requestSubscription).not.toHaveBeenCalled();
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
