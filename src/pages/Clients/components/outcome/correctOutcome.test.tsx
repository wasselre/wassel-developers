import { readFileSync } from 'node:fs';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canOfferCorrection, correctionErrorText, isDealOutcome, type CorrectionApi, type CorrectionReport, type CorrectionStart } from '@/lib/appSales/outcomeCorrection';
import { CLIENT_STATUS_VALUES } from '@/lib/salesProcess/arabicEnums.generated';
import { statusLabel } from '@/lib/salesProcess/statusLabel';
import { describeFollowup } from '../../lib/followupTimeline';

const state = { language: 'en', models: [], records: {}, users: [{ id: 'u1', name_en: 'Sara', name_ar: 'سارة' }, { id: 'u2', name_en: 'Omar', name_ar: 'عمر' }], refreshRecordById: vi.fn(async () => undefined) };
vi.mock('@/stores/appStore', () => ({ useAppStore: (pick: (s: typeof state) => unknown) => pick(state) }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/levelZero/liveCatalog', async () => { const { getSalesProcessConfig } = await import('@/lib/salesProcess'); return { useLiveSalesProcess: () => getSalesProcessConfig() }; });
vi.mock('@/components/ui/standard/Overlay', () => ({
  Overlay: ({ children, primary, secondary }: { children: React.ReactNode; primary?: { label: string; disabledReason?: string; onClick: () => void }; secondary?: { label: string; onClick: () => void } }) => <div>
    {children}{primary && <button type="button" data-main={primary.disabledReason ?? ''} onClick={primary.onClick}>{primary.label}</button>}{secondary && <button type="button" data-second onClick={secondary.onClick}>{secondary.label}</button>}</div>,
}));
vi.mock('@/components/ui/standard/DateTimePicker', () => ({ DateTimePicker: ({ label }: { label: string }) => <span>{label}</span> }));
const { default: CorrectOutcomeWindow } = await import('./CorrectOutcomeWindow');

const start = (more: Partial<CorrectionStart> = {}): CorrectionStart => ({
  gate: { mode: 'direct', blocked: null, why: [], recorded_at: '2026-12-13T07:00:00Z', approver: false }, later_outcome: false, stage: { now: 'خاسر', stage: 'زيارة', ours: true, confirm: false, allowed: null },
  followup: { id: 'f1', type: 'follow_up_call_after_visit', result: 'not_interested', lost_reason: 'price', notes: null, at: '2026-12-13T07:00:00Z', by: 'u1' },
  client: { id: 'c1', name: 'Synthetic', stage: 'خاسر', status: 'غير مهتم' }, appointments: [], request: null, ...more,
});
const report = (more: Partial<CorrectionReport> = {}): CorrectionReport => ({
  gate: start().gate, to: 'no_answer', later_outcome: false, needs: [], stage_choice: start().stage!, client: { stage: ['خاسر', 'زيارة'], status: ['غير مهتم', 'لا يوجد رد'], lost_reason: ['price', null] },
  open: [{ id: 't1', type: 'whatsapp_follow_up', due_at: '2026-12-14T07:00:00Z', person: 'u1', how: 'back', needs_time: false }], stopped: [], stays_cancelled: [], appointments: [], messages: { back: 0, left: 0, stopped: 0 }, series: [], ...more,
});
const fake = (s: CorrectionStart, r: CorrectionReport = report()) => ({
  open: vi.fn(async () => s), preview: vi.fn(async () => r), correct: vi.fn(async () => ({ status: s.gate.mode === 'request' ? 'requested' as const : 'corrected' as const, replayed: false, correction_id: 'g1' })),
  decide: vi.fn(async () => ({ status: 'approved' as const, replayed: false, correction_id: 'g1' })), waiting: vi.fn(async () => ({ approver: false, requests: [] })),
}) satisfies CorrectionApi;

let view: ReactTestRenderer | null = null;
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const show = async (api: CorrectionApi) => { await act(async () => { view = create(<CorrectOutcomeWindow followupId="f1" onClose={() => undefined} api={api} />); }); await settle(); };
const text = () => JSON.stringify(view!.toJSON());
const button = (label: string): ReactTestInstance => view!.root.findAll((n) => n.type === 'button' && JSON.stringify(n.children.map((c) => (typeof c === 'string' ? c : text1(c)))).includes(label))[0]!;
const text1 = (n: ReactTestInstance): string => n.children.map((c) => (typeof c === 'string' ? c : text1(c))).join('');
const main = () => view!.root.findAll((n) => n.type === 'button' && n.props['data-main'] !== undefined)[0];
const press = async (b: ReactTestInstance) => { await act(async () => { b.props.onClick({ preventDefault: () => undefined }); }); await settle(400); };

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', globalThis); state.refreshRecordById.mockClear(); });
afterEach(() => { if (view) act(() => view!.unmount()); view = null; vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Correct outcome window', () => {
  it('asks for the right outcome, shows what the database says will change, then corrects', async () => {
    const api = fake(start()); await show(api);
    expect(main()!.props['data-main']).toBe('Choose the right outcome'); expect(api.preview).not.toHaveBeenCalled();
    await press(button('No Answer'));
    expect(api.preview).toHaveBeenCalledWith('f1', 'no_answer', {}, {});
    expect(text()).toContain('The report still counts the first outcome.'); expect(text()).toContain('Visited'); expect(text()).toContain('Comes back');
    expect(main()!.props['data-main']).toBe('');
    await press(main()!);
    expect(api.correct).toHaveBeenCalledWith('f1', 'no_answer', {}, {}, expect.stringMatching(/^oc_[a-z0-9]{32}$/), null);
    expect(state.refreshRecordById.mock.calls.flat()).toEqual(expect.arrayContaining(['c1', 'f1', 'g1', 't1']));
  });
  it('holds the button until a passed time or an appointment is settled', async () => {
    const api = fake(start(), report({ needs: ['time'], open: [{ ...report().open[0]!, needs_time: true }] })); await show(api); await press(button('No Answer'));
    expect(main()!.props['data-main']).toBe('Choose a new time for the follow-up that comes back');
    act(() => view!.unmount()); view = null;
    const other = fake(start(), report({ needs: ['appointment'], appointments: [{ id: 'a1', at: '2026-12-20T13:00:00Z', now_at: null, now_status: 'cancelled', project_id: null, back: false, why: 'choose', issues: ['unit_sold'] }] }));
    await show(other); await press(button('No Answer'));
    expect(main()!.props['data-main']).toBe('Choose whether the appointment goes back'); expect(text()).toContain('This appointment’s unit has been sold.');
    await press(button('Leave it as it is'));
    expect(other.preview).toHaveBeenLastCalledWith('f1', 'no_answer', {}, { appointments: { a1: 'leave' } });
  });
  it('on another day sends a request and says why', async () => {
    const api = fake(start({ gate: { ...start().gate, mode: 'request', why: ['day'] } })); await show(api);
    expect(text()).toContain('recorded on an earlier day'); expect(main()!.children).toEqual(['Send to the manager']);
  });
  it('a manager approves or rejects with a reason; whoever asked can only withdraw', async () => {
    const request = { id: 'q1', result: 'no_answer', fields: {}, choices: {}, note: 'Wrong button', why: ['day'], requested_by: 'u1', requested_at: '2026-12-14T07:00:00Z', mine: false };
    const api = fake(start({ gate: { ...start().gate, approver: true, why: ['day'] }, request })); await show(api); await settle(400);
    expect(text()).toContain('Wrong button');
    await press(button('Reject the request')); expect(main()!.props['data-main']).toBe('Write why it is rejected');
    act(() => view!.unmount()); view = null;
    const approve = fake(start({ gate: { ...start().gate, approver: true }, request })); await show(approve); await settle(400); await press(main()!);
    expect(approve.decide).toHaveBeenCalledWith('q1', 'approve', null, {});
    act(() => view!.unmount()); view = null;
    const mine = fake(start({ gate: { ...start().gate, mode: 'request', why: ['day'] }, request: { ...request, mine: true } })); await show(mine); await settle(400);
    expect(main()).toBeUndefined(); expect(mine.preview).not.toHaveBeenCalled(); await press(button('Withdraw the request'));
    expect(mine.decide).toHaveBeenCalledWith('q1', 'withdraw', null, null);
  });
  it('sends the proposed stage for an old outcome, and only says so when nothing can be corrected', async () => {
    const api = fake(start({ stage: { now: 'خاسر', stage: 'زيارة', ours: true, confirm: true, allowed: ['مهتم', 'زيارة'] } })); await show(api); await press(button('No Answer'));
    expect(api.preview).toHaveBeenLastCalledWith('f1', 'no_answer', {}, { stage: 'زيارة' });
    await press(button('Interested')); // the stage of that name comes after the outcome of that name
    act(() => view!.unmount()); view = null;
    const deal = fake(start({ gate: { ...start().gate, mode: 'blocked', blocked: 'deal' } })); await show(deal);
    expect(text()).toContain('This outcome is corrected on the deal.'); expect(main()).toBeUndefined();
  });
});

describe('what the app knows without asking', () => {
  it('offers the button on a closed outcome only, never on a corrected one or one about a deal', () => {
    expect(canOfferCorrection({ followup_status: 'completed', call_result: 'no_answer' })).toBe(true);
    for (const more of [{ followup_status: 'open' }, { call_result: null }, { result_corrected_by: 'g1' }, { call_result: 'sale_completed' }, { call_result: 'financing_rejected', financing_next_step: 'switch_to_cash' }]) {
      expect(canOfferCorrection({ followup_status: 'completed', call_result: 'no_answer', ...more })).toBe(false);
    }
  });
  it('has the same deal outcomes as the database, and words for each of its refusals', () => {
    const sql = readFileSync('supabase/migrations/20261216100000_correct_outcome.sql', 'utf8');
    const list = /coalesce\(p_result, ''\) IN \(([^)]+)\)/.exec(sql)![1]!.split(',').map((v) => v.trim().replace(/'/g, ''));
    expect(list.length).toBe(3); expect(list.every(isDealOutcome)).toBe(true);
    const unknown = correctionErrorText('something else', false);
    for (const refusal of ['This request was already decided', 'Choose a time before the appointment', 'Outcomes about a deal are corrected on the deal', 'This client is retired; bring them back first', 'A correction of this follow-up is already waiting for the manager']) {
      expect(sql).toContain(refusal); expect(correctionErrorText(refusal, false)).not.toBe(unknown); expect(correctionErrorText(refusal, true)).toMatch(/[؀-ۿ]/);
    }
  });
  it('every status the catalog can set has English words', () => {
    expect(CLIENT_STATUS_VALUES.filter((status) => /[\u0600-\u06FF]/.test(statusLabel(status, 'en')))).toEqual([]);
  });
  it('the timeline says what replaced an outcome and what a correction replaced', () => {
    const base = { followup_status: 'completed', followup_type: ['appointment_booking_call'], default_next_action: { kind: 'none' } };
    expect(describeFollowup({ ...base, call_result: 'not_interested', result_corrected_by: 'g1', result_corrected_to: 'no_answer' }, false).lines).toEqual(['Corrected to: No Answer']);
    expect(describeFollowup({ ...base, call_result: 'no_answer', corrects_followup_id: 'f1', corrected_result_from: 'not_interested' }, false).lines[0]).toBe('Corrects the outcome: Not Interested');
  });
});
