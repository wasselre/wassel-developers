import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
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
    expect(text(renderer)).toContain('SAR 0.00');
    expect(text(renderer)).not.toContain('days');
  });

  it('retains the last good balance after a failed refresh and recovers on retry', async () => {
    const api = makeApi({ summary: vi.fn().mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...summary, available_sar: 2000 }) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('SAR 1,737.50');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('SAR 1,737.50');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('SAR 2,000.00');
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

  it('shows only calm information while the wallet is not switched on', async () => {
    testEnvironment.language = 'ar';
    testEnvironment.permissions['billing.pay'] = true;
    testEnvironment.services['/api/billing/pay'] = true;
    const api = makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, shadow: true, low: true, owed_sar: 100, mode: 'ai_postpaid' }) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('المحفظة غير مفعّلة بعد لهذه الشركة. الاستخدام يُحتسب كما هو اليوم.');
    expect(text(renderer)).toContain('للعلم فقط، لا يُخصم شيء.');
    expect(text(renderer)).not.toContain('محجوز لعمليات جارية');
    expect(text(renderer)).not.toContain('المبلغ المستحق');
    expect(hasButton(renderer, 'شحن المحفظة')).toBe(false);
    expect(text(renderer)).not.toContain('shadow');
  });

  it('uses the pause date during grace and the required paid-service wording when read only', async () => {
    const api = makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, state: 'grace', owed_sar: 20, read_only_on: '2026-12-01T09:00:00Z' }) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('Paid services pause on');
    expect(text(renderer)).not.toContain('limited time');
    renderer.unmount();
    const stopped = makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, state: 'read_only', owed_sar: 20 }) });
    const next = await renderPlan(<OverviewTab api={stopped} />);
    expect(text(next)).toContain('New paid services are paused until the amount due is paid.');
    expect(text(next)).toContain('Ask an admin who can pay to top up the wallet.');
    expect(text(next)).not.toContain('Changes');
  });

  it('does not tell someone who can pay to ask another admin', async () => {
    testEnvironment.permissions['billing.pay'] = true;
    testEnvironment.services['/api/billing/pay'] = true;
    const api = makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, low: true }) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).not.toContain('Ask an admin who can pay');
    expect(hasButton(renderer, 'Top up')).toBe(true);
  });
});


describe('Plan access refusal state', () => {
  it('does not retry a known permission refusal as a network failure', async () => {
    const api = makeApi({ summary: vi.fn().mockRejectedValue(new Error('permission denied: 42501')) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('You do not have permission to open this');
    expect(hasButton(renderer, 'Retry')).toBe(false); expect(text(renderer)).not.toContain('42501');
  });
  it('hides a previously readable balance when its refreshed permission is refused', async () => {
    const api = makeApi({ summary: vi.fn().mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error('permission required')) });
    const renderer = await renderPlan(<OverviewTab api={api} />);
    expect(text(renderer)).toContain('SAR 1,700.00');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('You do not have permission to open this');
    expect(text(renderer)).not.toContain('SAR 1,700.00');
  });
});
