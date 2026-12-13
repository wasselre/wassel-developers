import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);

import StatementPage from './StatementPage';
import { button, click, deferred, flush, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, statement, text } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);

describe('Plan statement detail', () => {
  it('covers loading, error and retry, and an empty statement', async () => {
    const pending = deferred<typeof statement>();
    const api = makeApi({ statement: vi.fn().mockReturnValueOnce(pending.promise) });
    const renderer = await renderPlan(<StatementPage api={api} />, '/settings/plan/statement/2026-10');
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.statement as Mock).mockResolvedValueOnce({ ...statement, lines: [], charges_by_service: {} });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Statement entries and service charges will appear here.');
  });

  it('loads the route month, uses money in, and formats signed Riyadh entries', async () => {
    const api = makeApi({ statement: vi.fn().mockResolvedValue({ ...statement, money_in_sar: 1300 }) });
    const renderer = await renderPlan(<StatementPage api={api} />, '/settings/plan/statement/2026-10');
    expect(api.statement).toHaveBeenCalledWith('2026-10-01');
    expect(text(renderer)).toContain('Statement for October');
    expect(text(renderer)).toContain('Sunday 1 November · 2:30 am');
    expect(text(renderer)).toContain('1,300.00 SAR');
    expect(text(renderer)).toContain('-590.00 SAR');
    expect(text(renderer)).toContain('Main balance');
  });

  it('retains statement data after a failed refresh', async () => {
    const api = makeApi({ statement: vi.fn().mockResolvedValueOnce(statement).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(statement) });
    const renderer = await renderPlan(<StatementPage api={api} />, '/settings/plan/statement/2026-10');
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('-590.00 SAR');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });

  it('rejects an invalid month without calling the API', async () => {
    const api = makeApi({ statement: vi.fn() });
    const renderer = await renderPlan(<StatementPage api={api} />, '/settings/plan/statement/not-a-month');
    expect(api.statement).not.toHaveBeenCalled();
    expect(text(renderer)).toContain('The information could not be loaded');
  });
});
