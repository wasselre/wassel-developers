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
    [{ ...summary, state: 'read_only' as const }, 'Wallet read only'],
  ])('renders the required warning and plan link', async (value, label) => {
    testEnvironment.permissions['billing.view'] = true;
    const api = makeApi({ summary: vi.fn().mockResolvedValue(value) });
    const renderer = await renderPlan(<WalletBadge api={api} />);
    expect(text(renderer)).toContain(label);
    expect(renderer.root.find((node) => node.type === 'a').props.href).toBe('/settings/plan');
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
