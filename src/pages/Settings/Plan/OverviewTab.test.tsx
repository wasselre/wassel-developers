import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import OverviewTab from './OverviewTab';
import { button, click, deferred, flush, hasButton, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, summary, testEnvironment, text } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);

describe('Plan overview', () => {
  it('delays loading, shows an error with retry, and treats a zero balance as real data', async () => {
    const pending = deferred<typeof summary>();
    const api = makeApi({ summary: vi.fn().mockReturnValueOnce(pending.promise) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).not.toContain('Loading…');
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.summary as Mock).mockResolvedValueOnce({ ...summary, balance_sar: 0, included_sar: 0, available_sar: 0, held_sar: 0, runway_days: null });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Available');
    expect(text(renderer)).toContain('0 SAR');
    expect(text(renderer)).not.toContain('days');
  });

  it('retains the last good balance after a failed refresh and recovers on retry', async () => {
    const api = makeApi({ summary: vi.fn().mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...summary, available_sar: 2000 }) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('1,737.50 SAR');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('1,737.50 SAR');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('2,000 SAR');
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });

  it('shows Top up only with both the permission and service', async () => {
    const api = makeApi({ summary: vi.fn().mockResolvedValue(summary) });
    testEnvironment.permissions['billing.pay'] = true;
    let renderer = await renderPlan(<OverviewTab api={api} />);
    expect(hasButton(renderer, 'Top up')).toBe(false);
    renderer.unmount();
    testEnvironment.services['/api/billing/pay'] = true;
    testEnvironment.permissions['billing.pay'] = false;
    renderer = await renderPlan(<OverviewTab api={api} />);
    expect(hasButton(renderer, 'Top up')).toBe(false);
    renderer.unmount();
    testEnvironment.permissions['billing.pay'] = true;
    renderer = await renderPlan(<OverviewTab api={api} />);
    expect(hasButton(renderer, 'Top up')).toBe(true);
  });

  it('uses calm Arabic wording while the wallet is not switched on', async () => {
    testEnvironment.language = 'ar';
    const api = makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, shadow: true, mode: 'ai_postpaid' }) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('المحفظة غير مفعّلة بعد لهذه الشركة. الاستخدام يُحتسب كما هو اليوم.');
    expect(text(renderer)).toContain('محجوز لعمليات جارية');
    expect(text(renderer)).not.toContain('shadow');
  });
});
