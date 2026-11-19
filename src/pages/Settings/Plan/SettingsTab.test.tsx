import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import SettingsTab from './SettingsTab';
import { button, change, click, deferred, flush, input, makeApi, renderPlan, resetPlanTestEnvironment, settings, showLoading, text } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);
afterEach(() => vi.useRealTimers());

describe('Plan alert settings', () => {
  it('covers loading, error and retry, and no available recipients', async () => {
    const pending = deferred<typeof settings>();
    const api = makeApi({ alertSettings: vi.fn().mockReturnValueOnce(pending.promise) });
    const renderer = await renderPlan(<SettingsTab api={api} />);
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.alertSettings as Mock).mockResolvedValueOnce({ ...settings, people: [], recipients: [] });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Active people available to receive alerts will appear here.');
    expect(text(renderer)).toContain('Leave empty for the automatic amount.');
  });

  it('retains settings after a failed refresh and recovers', async () => {
    const api = makeApi({ alertSettings: vi.fn().mockResolvedValueOnce(settings).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(settings) });
    const renderer = await renderPlan(<SettingsTab api={api} />);
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(input(renderer, 'Protected floor').props.value).toBe('200');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });

  it('saves empty automatic limits as null and the floor to the halala', async () => {
    const saved = { ...settings, low_balance_sar: null, daily_alarm_sar: null, floor_sar: 250.5 };
    const api = makeApi({ alertSettings: vi.fn().mockResolvedValue(settings), saveAlertSettings: vi.fn().mockResolvedValue(saved) });
    const renderer = await renderPlan(<SettingsTab api={api} />);
    await change(input(renderer, 'Low-balance amount'), '');
    await change(input(renderer, 'Daily spending alarm'), '');
    await change(input(renderer, 'Protected floor'), '250.50');
    await click(button(renderer, 'Save now'));
    expect(api.saveAlertSettings).toHaveBeenCalledWith({ p_low: null, p_alarm: null, p_floor: 250.5, p_recipients: ['p1'], p_pause_ai: true });
    expect(text(renderer)).toContain('Saved');
  });

  it('auto-saves after 600ms and clears the saved state after two seconds', async () => {
    vi.useFakeTimers();
    const api = makeApi({ alertSettings: vi.fn().mockResolvedValue(settings), saveAlertSettings: vi.fn().mockResolvedValue({ ...settings, floor_sar: 250.5 }) });
    const renderer = await renderPlan(<SettingsTab api={api} />);
    await change(input(renderer, 'Protected floor'), '250.50');
    expect(api.saveAlertSettings).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(599); });
    expect(api.saveAlertSettings).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(api.saveAlertSettings).toHaveBeenCalledTimes(1);
    expect(text(renderer)).toContain('Saved');
    await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
    expect(text(renderer)).toContain('Saved');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(text(renderer)).not.toContain('Saved');
    renderer.unmount();
  });

  it('shows automatic-save validation only after leaving the box', async () => {
    vi.useFakeTimers();
    const api = makeApi({ alertSettings: vi.fn().mockResolvedValue(settings), saveAlertSettings: vi.fn() });
    const renderer = await renderPlan(<SettingsTab api={api} />);
    await change(input(renderer, 'Protected floor'), '');
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(api.saveAlertSettings).not.toHaveBeenCalled();
    expect(input(renderer, 'Protected floor').props['aria-invalid']).not.toBe(true);
    expect(text(renderer)).not.toContain('protected floor is required');
    await act(async () => { input(renderer, 'Protected floor').props.onBlur(); await Promise.resolve(); });
    expect(input(renderer, 'Protected floor').props['aria-invalid']).toBe(true);
    expect(text(renderer)).toContain('protected floor is required');
    renderer.unmount();
  });

  it('rejects an empty required floor without calling the write RPC', async () => {
    const api = makeApi({ alertSettings: vi.fn().mockResolvedValue(settings), saveAlertSettings: vi.fn() });
    const renderer = await renderPlan(<SettingsTab api={api} />);
    await change(input(renderer, 'Protected floor'), '');
    await click(button(renderer, 'Save now'));
    expect(text(renderer)).toContain('protected floor is required');
    expect(api.saveAlertSettings).not.toHaveBeenCalled();
  });
});
