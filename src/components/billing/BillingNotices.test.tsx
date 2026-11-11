import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('../../pages/Settings/Plan/planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('../../pages/Settings/Plan/planTestUtils')).accessModule);
vi.mock('@/components/ui/Modal', async () => (await import('../../pages/Settings/Plan/planTestUtils')).modalModule);

import BillingNotices from './BillingNotices';
import { button, click, makeApi, renderPlan, resetPlanTestEnvironment, testEnvironment, text } from '../../pages/Settings/Plan/planTestUtils';

const notice = { id: 'notice-1', kind: 'low', title_ar: 'الرصيد منخفض', title_en: 'Low balance', body_ar: 'اشحن المحفظة.', body_en: 'Top up the wallet.', url: '/settings/plan', created_at: '2026-11-11T09:00:00Z' };
beforeEach(resetPlanTestEnvironment);

describe('Billing header notices', () => {
  it('does not call the notice RPC without billing.view', async () => {
    const api = makeApi({ billingNotices: vi.fn() });
    const renderer = await renderPlan(<BillingNotices api={api} />);
    expect(api.billingNotices).not.toHaveBeenCalled();
    expect(text(renderer)).toBe('');
  });

  it('lists notices and marks one read with its id', async () => {
    testEnvironment.permissions['billing.view'] = true;
    const api = makeApi({ billingNotices: vi.fn().mockResolvedValue([notice]), readBillingNotice: vi.fn().mockResolvedValue(undefined) });
    const renderer = await renderPlan(<BillingNotices api={api} />);
    expect(api.billingNotices).toHaveBeenCalledTimes(1);
    await click(button(renderer, 'Billing notices: 1'));
    expect(text(renderer)).toContain('Low balance');
    expect(text(renderer)).toContain('Top up the wallet.');
    await click(button(renderer, 'Mark as read'));
    expect(api.readBillingNotice).toHaveBeenCalledWith('notice-1');
    expect(text(renderer)).toBe('');
  });

  it('renders the unread count at 14px rather than the clipped 12px size', async () => {
    testEnvironment.permissions['billing.view'] = true;
    const renderer = await renderPlan(<BillingNotices api={makeApi({ billingNotices: vi.fn().mockResolvedValue([notice]) })} />);
    const count = renderer.root.find((node) => node.type === 'span' && String(node.props.className).includes('absolute'));
    expect(count.props.className).toContain('text-sm');
    expect(count.props.className).not.toContain('text-xs');
  });

  it('stays silent on a failed read and retains a notice if marking read fails', async () => {
    testEnvironment.permissions['billing.view'] = true;
    const failed = await renderPlan(<BillingNotices api={makeApi({ billingNotices: vi.fn().mockRejectedValue(new Error('offline')) })} />);
    expect(text(failed)).toBe('');
    failed.unmount();
    const api = makeApi({ billingNotices: vi.fn().mockResolvedValue([notice]), readBillingNotice: vi.fn().mockRejectedValue(new Error('offline')) });
    const renderer = await renderPlan(<BillingNotices api={api} />);
    await click(button(renderer, 'Billing notices: 1'));
    await click(button(renderer, 'Mark as read'));
    expect(text(renderer)).toContain('Low balance');
    expect(button(renderer, 'Mark as read').props.disabled).toBe(false);
  });
});
