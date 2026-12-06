import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import type { Row } from '@/lib/propertyManagement/api';
import { repairStage, overOfficeLimit } from './repairStage';
import { statementTerms, withRunningBalance } from './statementSummary';
import { statementSheetHtml } from './pmStatementPdf';
import { RepairApproval } from './RepairApproval';

vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
const originalApp = useAppStore.getState();
beforeEach(() => useAppStore.setState({ language: 'en' } as never));
afterEach(() => useAppStore.setState(originalApp, true));

const request = (o: Row = {}): Row => ({ id: 'r1', status: 'triaged', office_limit: 1000, owners: [{ party_id: 'p1', name: 'Owner One', share: 100 }], quotes: [], bills: [], can: { manage: true, approve: true }, ...o });
const quote = (amount: number, status = 'submitted'): Row => ({ id: 'q' + amount, version_no: 1, amount, status });

describe('the six repair stages', () => {
  it('maps every stored status to one step, with the owner step only above the office limit', () => {
    expect(repairStage(request({ status: 'new' }))).toBe('new');
    expect(repairStage(request({ status: 'quoting' }))).toBe('new');
    expect(repairStage(request({ quotes: [quote(400)] }))).toBe('quoted');
    expect(repairStage(request({ quotes: [quote(1450)] }))).toBe('owner');
    expect(repairStage(request({ status: 'scheduled', quotes: [quote(1450, 'approved')] }))).toBe('in_progress');
    expect(repairStage(request({ status: 'completed' }))).toBe('done');
    expect(repairStage(request({ status: 'closed', bills: [{ status: 'posted' }] }))).toBe('billed');
    expect(repairStage(request({ status: 'closed', bills: [{ status: 'cancelled' }] }))).toBe('done');
    expect(repairStage(request({ status: 'cancelled', quotes: [quote(5)] }))).toBe('cancelled');
  });
  it('reads a list row (quote, office_limit) the same way as a request read', () => {
    expect(repairStage({ status: 'awaiting_approval', office_limit: 1000, quote: { amount: 1450, status: 'submitted', version_no: 1 } })).toBe('owner');
    expect(repairStage({ status: 'awaiting_approval', office_limit: 1000, quote: { amount: 900, status: 'submitted', version_no: 1 } })).toBe('quoted');
    expect(overOfficeLimit({ quote: { amount: 5, status: 'submitted' } })).toBe(false);
  });
});

describe('the owner-approval block', () => {
  it('always shows both buttons; above the limit the office button is grey and says why', () => {
    const html = renderToStaticMarkup(<RepairApproval row={request({ quotes: [quote(1450)] })} routing={null} onCommand={() => undefined} />);
    expect(html).toContain('Record the owner’s approval');
    expect(html).toContain('Approve within the office’s limit');
    expect(html).toContain('is above the office limit of');
    expect(html).toContain('Owner One');
  });
  it('keeps both buttons, grey with a reason, when there is no quote yet', () => {
    const html = renderToStaticMarkup(<RepairApproval row={request()} routing={null} onCommand={() => undefined} />);
    expect(html).toContain('Record the owner’s approval');
    expect(html).toContain('No quote is waiting for approval');
  });
  it('shows the facts but no buttons to someone who may not approve', () => {
    const html = renderToStaticMarkup(<RepairApproval row={request({ quotes: [quote(1450)], can: { manage: true, approve: false } })} routing={null} onCommand={() => undefined} />);
    expect(html).not.toContain('Record the owner’s approval');
    expect(html).toContain('maintenance approval permission');
  });
});

describe('the owner statement explained', () => {
  const value: Row = { owner: { id: 'o', name: 'Owner <One>' }, from: '2026-01-01', to: '2026-12-31', opening: 100, rent_accrued: 1000, fees: -25, expenses: -50, settlements: -200, other: 0, collected_direct_by_owner: 0, deposit_deductions: 0, closing: 825,
    lines: [{ journal_id: 'a', amount: 1000, posted_on: '2026-02-01', source: 'due' }, { journal_id: 'b', amount: -25, posted_on: '2026-02-02', source: 'fee' }, { journal_id: 'c', amount: -50, posted_on: '2026-03-01', source: 'bill' }, { journal_id: 'd', amount: -200, posted_on: '2026-04-01', source: 'settlement' }] };
  it('lists opening, the non-zero movements and closing', () => {
    const terms = statementTerms(value);
    expect(terms.opening.amount).toBe(100);
    expect(terms.moves.map((m) => m.key)).toEqual(['rent_accrued', 'fees', 'expenses', 'settlements']);
    expect(terms.opening.amount + terms.moves.reduce((n, m) => n + m.amount, 0)).toBe(terms.closing.amount);
  });
  it('carries each line’s balance from the opening to the closing', () => {
    const lines = withRunningBalance(value);
    expect(lines.map((l) => l.balance)).toEqual([1100, 1075, 1025, 825]);
    expect(lines.at(-1)?.balance).toBe(value.closing);
  });
  it('escapes names in the PDF sheet and prints the running balance', () => {
    const html = statementSheetHtml(value, { display_name_ar: 'شركة', display_name_en: 'Company' } as never, null);
    expect(html).toContain('Owner &lt;One&gt;');
    expect(html).toContain('1,025.00');
    expect(html).toContain('825.00');
  });
});
