import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import UsageTab from './UsageTab';
import { button, click, deferred, flush, instanceText, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, testEnvironment, text, usage } from './planTestUtils';

beforeEach(() => {
  resetPlanTestEnvironment();
  // The tab opens on the current month and the fixtures are November 2026's, so the clock is pinned there (issue #23).
  // Only Date is faked: timers stay real, so loading and retries run as before.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T09:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Plan usage', () => {
  it('covers loading, error and retry, and an empty month', async () => {
    const pending = deferred<typeof usage>();
    const api = makeApi({ usage: vi.fn().mockReturnValueOnce(pending.promise) });
    const renderer = await renderPlan(<UsageTab api={api} />);
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.usage as Mock).mockResolvedValueOnce({ ...usage, by_service: [], by_day: [] });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Charged service use for this month will appear here once the wallet is switched on. AI use stays on the AI use page.');
  });

  it('retains service usage after a failed refresh and recovers', async () => {
    const api = makeApi({ usage: vi.fn().mockResolvedValueOnce(usage).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(usage) });
    const renderer = await renderPlan(<UsageTab api={api} />);
    expect(text(renderer)).toContain('138.65 SAR');
    expect(instanceText(button(renderer, 'Usage month'))).toContain('November');
    expect(button(renderer, 'Usage month').props['aria-expanded']).toBe(false);
    expect(text(renderer)).toContain('Open AI use');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('138.65 SAR');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });

  it('does not show the previous month while a newly selected month is loading', async () => {
    const next = deferred<typeof usage>();
    const api = makeApi({ usage: vi.fn().mockResolvedValueOnce(usage).mockReturnValueOnce(next.promise) });
    const renderer = await renderPlan(<UsageTab api={api} />);
    expect(text(renderer)).toContain('138.65 SAR');
    await click(button(renderer, 'Usage month'));
    const october = renderer.root.find((node) => node.type === 'button' && node.props.role === 'option' && instanceText(node).includes('October'));
    await click(october);
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    expect(text(renderer)).not.toContain('138.65 SAR');
    next.resolve({ ...usage, month: '2026-10-01', by_service: [], by_day: [] });
    await flush();
    expect(text(renderer)).toContain('Charged service use for this month will appear here once the wallet is switched on. AI use stays on the AI use page.');
    expect(api.usage).toHaveBeenLastCalledWith('2026-10-01');
  });

  it('maps known unit keys and hides unknown unit names', async () => {
    testEnvironment.language = 'ar';
    const localized = {
      ...usage,
      by_service: [
        { ...usage.by_service[0]!, service_key: 'messages', unit: 'message' },
        { ...usage.by_service[0]!, service_key: 'minutes', unit: 'minute' },
        { ...usage.by_service[0]!, service_key: 'posts', unit: 'post' },
        { ...usage.by_service[0]!, service_key: 'internal', unit: 'private-unit' },
      ],
    };
    const renderer = await renderPlan(<UsageTab api={makeApi({ usage: vi.fn().mockResolvedValue(localized) })} />);
    expect(text(renderer)).toContain('رسالة');
    expect(text(renderer)).toContain('دقيقة');
    expect(text(renderer)).toContain('منشور');
    expect(text(renderer)).not.toContain('private-unit');
    expect(renderer.root.find((node) => node.type === 'p' && node.props.role === 'status' && node.props.className === 'sr-only').children.join(' ')).toContain('نوفمبر');
  });
});
