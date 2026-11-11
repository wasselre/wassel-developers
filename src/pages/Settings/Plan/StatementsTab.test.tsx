import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);

import StatementsTab from './StatementsTab';
import { button, click, deferred, flush, makeApi, renderPlan, resetPlanTestEnvironment, showLoading, statementMonth, text } from './planTestUtils';

const statements = { months: [statementMonth], topups: [{ payment_id: 'p1', net_sar: 1000, vat_sar: 150, gross_sar: 1150, paid_at: '2026-11-03T10:00:00Z', method: 'card', bank_ref: null, tax_export_status: 'pending' }] };
beforeEach(resetPlanTestEnvironment);

describe('Plan statements', () => {
  it('covers loading, error and retry, and no statements', async () => {
    const pending = deferred<typeof statements>();
    const api = makeApi({ statements: vi.fn().mockReturnValueOnce(pending.promise) });
    const renderer = await renderPlan(<StatementsTab api={api} />);
    await showLoading();
    expect(text(renderer)).toContain('Loading…');
    pending.reject(new Error('offline'));
    await flush();
    expect(text(renderer)).toContain('The information could not be loaded');
    (api.statements as Mock).mockResolvedValueOnce({ months: [], topups: [] });
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).toContain('Monthly statements and wallet top-ups will appear here.');
  });

  it('shows the actual statement totals, links and pending tax invoice', async () => {
    const api = makeApi({ statements: vi.fn().mockResolvedValue(statements) });
    const renderer = await renderPlan(<StatementsTab api={api} />);
    expect(text(renderer)).toContain('1,400 SAR');
    expect(text(renderer)).toContain('1,150 SAR');
    expect(text(renderer)).toContain('Tax invoice: being issued');
    const links = renderer.root.findAll((node) => node.type === 'a' && node.props.href === '/settings/plan/statement/2026-10');
    expect(links).toHaveLength(2);
  });

  it('retains a statement after a failed refresh and recovers on retry', async () => {
    const api = makeApi({ statements: vi.fn().mockResolvedValueOnce(statements).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(statements) });
    const renderer = await renderPlan(<StatementsTab api={api} />);
    await click(button(renderer, 'Refresh'));
    expect(text(renderer)).toContain('The last successfully read information remains visible.');
    expect(text(renderer)).toContain('1,400 SAR');
    await click(button(renderer, 'Retry'));
    expect(text(renderer)).not.toContain('The last successfully read information remains visible.');
  });
});
