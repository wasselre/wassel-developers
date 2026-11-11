import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('../../pages/Settings/Plan/planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('../../pages/Settings/Plan/planTestUtils')).accessModule);

import WalletBadge from './WalletBadge';
import { makeApi, renderPlan, resetPlanTestEnvironment, summary, testEnvironment, text } from '../../pages/Settings/Plan/planTestUtils';

beforeEach(resetPlanTestEnvironment);
afterEach(() => vi.useRealTimers());

describe('Wallet header badge', () => {
  it('does not read or render without billing.view', async () => {
    const api = makeApi({ summary: vi.fn() });
    const renderer = await renderPlan(<WalletBadge api={api} />);
    expect(api.summary).not.toHaveBeenCalled();
    expect(text(renderer)).toBe('');
  });

  it('stays hidden for a healthy wallet and silent on read errors', async () => {
    testEnvironment.permissions['billing.view'] = true;
    const api = makeApi({ summary: vi.fn().mockResolvedValueOnce(summary).mockRejectedValueOnce(new Error('offline')) });
    const renderer = await renderPlan(<WalletBadge api={api} />);
    expect(text(renderer)).toBe('');
    renderer.unmount();
    const failed = await renderPlan(<WalletBadge api={api} />);
    expect(text(failed)).toBe('');
  });

  it.each([
    [{ ...summary, low: true }, 'Low balance'],
    [{ ...summary, owed_sar: 20 }, 'Amount due'],
    [{ ...summary, state: 'grace' as const }, 'Amount due'],
    [{ ...summary, state: 'read_only' as const }, 'Paid services paused'],
  ])('renders the required warning and plan link', async (value, label) => {
    testEnvironment.permissions['billing.view'] = true;
    const api = makeApi({ summary: vi.fn().mockResolvedValue(value) });
    const renderer = await renderPlan(<WalletBadge api={api} />);
    expect(text(renderer)).toContain(label);
    expect(renderer.root.find((node) => node.type === 'a').props.href).toBe('/settings/plan');
  });

  it('uses a short read-only label with the full sentence accessible', async () => {
    testEnvironment.permissions['billing.view'] = true;
    testEnvironment.language = 'ar';
    const renderer = await renderPlan(<WalletBadge api={makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, state: 'read_only', owed_sar: 20 }) })} />);
    const link = renderer.root.find((node) => node.type === 'a');
    expect(text(renderer)).toContain('الخدمات المدفوعة متوقفة');
    expect(text(renderer)).not.toContain('تم إيقاف الخدمات المدفوعة الجديدة');
    expect(link.props['aria-label']).toContain('تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق');
    expect(link.props.title).toBe('تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق');
  });

  it('stays hidden in shadow mode and does not treat a future pause date as read only', async () => {
    testEnvironment.permissions['billing.view'] = true;
    const shadow = await renderPlan(<WalletBadge api={makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, shadow: true, low: true, owed_sar: 20 }) })} />);
    expect(text(shadow)).toBe('');
    shadow.unmount();
    const grace = await renderPlan(<WalletBadge api={makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, state: 'grace', owed_sar: 20, read_only_on: '2026-12-01T00:00:00Z' }) })} />);
    expect(text(grace)).toContain('Amount due');
    expect(text(grace)).not.toContain('New paid services are paused');
  });

  it('fetches immediately and every ten minutes', async () => {
    vi.useFakeTimers();
    testEnvironment.permissions['billing.view'] = true;
    const api = makeApi({ summary: vi.fn().mockResolvedValue({ ...summary, low: true }) });
    const renderer = await renderPlan(<WalletBadge api={api} />);
    expect(api.summary).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(599_999); });
    expect(api.summary).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(api.summary).toHaveBeenCalledTimes(2);
    renderer.unmount();
  });
});
