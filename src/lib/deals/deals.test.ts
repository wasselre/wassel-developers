import { describe, expect, it } from 'vitest';
import { CARD_FLAGS, dealFlags, FLAG_LABEL, dealLines, dealStage, filterDeals, stageCounts, DEFAULT_FILTERS, type DealRow } from './deals';
import { dealError } from './errors';
import { commerceError } from '@/lib/commerce/errors';
import { money } from '@/components/ui/standard/format';

const NOW = new Date('2026-10-25T09:00:00Z');
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString();
const row = (patch: Partial<DealRow> = {}): DealRow => ({
  id: 'd1', created_at: at(-10), updated_at: at(-1), number: 'R-1', status: 'confirmed', reservation_date: at(-10), expires_at: at(20),
  sent_at: at(-9), client_signed_at: at(-9), receipt_at: at(-8), confirmed_at: at(-8), sold_at: null, cancelled_at: null,
  payment_method: null, agreed_price: 1000000, reservation_amount: 20000, refund_status: null, refund_amount: null, hold_extended_at: null,
  handover: {}, client: { id: 'c1', name: 'عميل', phone: '966551234567' }, unit: { id: 'u1', number: '11', status: 'reserved' },
  project: { id: 'p1', name: 'مشروع الواحة' }, sales_rep: { id: 'a1', name_ar: 'يوسف', name_en: 'Yousef' }, financing: null, transfer: null,
  ...patch,
});

describe('deal stage', () => {
  it('follows the recorded facts from request to handover', () => {
    expect(dealStage(row({ status: 'draft' }))).toBe('requested');
    expect(dealStage(row())).toBe('confirmed');
    expect(dealStage(row({ payment_method: 'financing' }))).toBe('financing');
    expect(dealStage(row({ payment_method: 'financing', financing: { id: 'f', status: 'approval', bank_name: null, last_step_at: at(-1) } }))).toBe('financing');
    expect(dealStage(row({ payment_method: 'financing', financing: { id: 'f', status: 'completed', bank_name: null, last_step_at: at(-1) } }))).toBe('transfer');
    expect(dealStage(row({ payment_method: 'cash' }))).toBe('transfer');
    expect(dealStage(row({ status: 'sold', payment_method: 'cash', transfer: { id: 't', status: 'completed', transfer_date: at(-1), last_step_at: at(-1) } }))).toBe('handover');
    expect(dealStage(row({ status: 'sold', payment_method: 'cash', transfer: { id: 't', status: 'completed', transfer_date: null, last_step_at: null }, handover: { completed_at: at(0) } }))).toBe('completed');
  });
  it('closes expired and cancelled deals, keeping owed refunds apart', () => {
    expect(dealStage(row({ status: 'expired' }))).toBe('closed');
    expect(dealStage(row({ status: 'cancelled', money_state: 'to_approve' }))).toBe('refund');
    expect(dealStage(row({ status: 'cancelled', money_state: 'decision' }))).toBe('refund');
    expect(dealStage(row({ status: 'cancelled', money_state: 'settled' }))).toBe('closed');
  });
});

describe('what a deal waits for', () => {
  const requestedUnit = { id: 'u1', number: '11', status: 'requested_reservation' };
  it('flags requests that need sending, confirming or are about to expire', () => {
    expect(dealFlags(row({ status: 'draft', sent_at: null, receipt_at: null, expires_at: at(1), unit: requestedUnit }), NOW)).toEqual(['not_sent', 'expiring']);
    expect(dealFlags(row({ status: 'draft', receipt_at: at(-1), expires_at: at(-1), unit: requestedUnit }), NOW)).toEqual(['awaiting_confirmation']);
  });
  it('flags a request whose unit another reservation won, first', () => {
    expect(dealFlags(row({ status: 'draft', receipt_at: at(-1), unit: { ...requestedUnit, status: 'reserved' } }), NOW)).toEqual(['unit_taken', 'awaiting_confirmation']);
    expect(dealFlags(row({ status: 'draft', receipt_at: at(-1), unit: { ...requestedUnit, status: 'sold' } }), NOW)[0]).toBe('unit_taken');
    expect(dealFlags(row({ unit: { ...requestedUnit, status: 'reserved' } }), NOW)).not.toContain('unit_taken');
    for (const status of ['leased', 'under_repair', 'not_usable', 'blocked']) {
      expect(dealFlags(row({ status: 'draft', unit: { ...requestedUnit, status } }), NOW)[0]).toBe('unit_paused');
      expect(dealLines(row({ status: 'draft', unit: { ...requestedUnit, status } }), NOW).now).toEqual(FLAG_LABEL.unit_paused);
    }
  });
  it('flags a confirmed hold ending, a missing method and stale or refused financing', () => {
    expect(dealFlags(row({ expires_at: at(2) }), NOW)).toEqual(['expiring', 'choose_method']);
    expect(dealFlags(row({ expires_at: at(-1), payment_method: 'cash' }), NOW)).toEqual(['hold_ended']);
    expect(dealFlags(row({ payment_method: 'financing', financing: { id: 'f', status: 'valuation', bank_name: null, last_step_at: at(-9) } }), NOW)).toEqual(['financing_stale']);
    expect(dealFlags(row({ payment_method: 'financing', financing: { id: 'f', status: 'rejected', bank_name: null, last_step_at: at(-1) } }), NOW)).toEqual(['financing_decision']);
  });
  it('flags missed transfer and handover dates; a sold deal has no hold', () => {
    expect(dealFlags(row({ payment_method: 'cash', transfer: { id: 't', status: 'scheduled', transfer_date: '2026-10-20', last_step_at: at(-6) } }), NOW)).toEqual(['transfer_overdue']);
    const handed = { id: 't', status: 'completed' as const, transfer_date: '2026-10-20', last_step_at: at(-5) };
    expect(dealFlags(row({ status: 'sold', expires_at: at(-30), payment_method: 'cash', transfer: handed }), NOW)).toEqual(['handover_unplanned']);
    expect(dealFlags(row({ status: 'sold', payment_method: 'cash', transfer: handed, handover: { planned_date: '2026-10-24' } }), NOW)).toEqual(['handover_overdue']);
    expect(dealFlags(row({ status: 'sold', payment_method: 'cash', transfer: handed, handover: { planned_date: '2026-11-24' } }), NOW)).toEqual([]);
  });
});

describe('the two lines on a deal card', () => {
  const free = { id: 'u1', number: '11', status: 'requested_reservation' };
  const draft = { status: 'draft' as const, unit: free, sent_at: null, client_signed_at: null, receipt_at: null };
  const bank = (status: NonNullable<DealRow['financing']>['status']) => ({ payment_method: 'financing' as const, financing: { id: 'f', status, bank_name: null, last_step_at: at(-1) } });
  const moved = (status: NonNullable<DealRow['transfer']>['status'], date: string | null = null) => ({ payment_method: 'cash' as const, transfer: { id: 't', status, transfer_date: date, last_step_at: at(-1) } });
  const sold = { status: 'sold' as const, ...moved('completed', '2026-10-20') };
  const cases: Array<[string, Partial<DealRow>, string, string | null]> = [
    ['form not sent', draft, 'Form not sent yet', 'Sending the form to the client'],
    ['sent, not signed', { ...draft, sent_at: at(-2) }, 'Form sent to the client', 'The client’s signature'],
    ['signed, no receipt', { ...draft, sent_at: at(-2), client_signed_at: at(-1) }, 'The client signed the form', 'The client’s payment receipt'],
    ['receipt in', { ...draft, sent_at: at(-2), client_signed_at: at(-1), receipt_at: at(-1) }, 'Payment receipt received', 'Confirming the payment'],
    ['receipt before the signature', { ...draft, sent_at: at(-2), receipt_at: at(-1) }, 'Payment receipt received', 'The client’s signature'],
    ['unit taken', { ...draft, unit: { ...free, status: 'reserved' } }, 'The unit is reserved for another client', 'Cancelling the request or choosing another unit'],
    ['confirmed', {}, 'Reservation confirmed', 'Choosing the payment method'],
    ['hold ended', { ...bank('approval'), expires_at: at(-1) }, 'The bank approved', 'A manager to extend or cancel the hold'],
    ['financing not started', { payment_method: 'financing' }, 'Financing not started yet', 'The financing documents'],
    ['with the bank', bank('bank_submitted'), 'File submitted to the bank', 'The bank’s valuation'],
    ['bank refused', bank('rejected'), 'The bank refused the financing', 'A decision after the bank’s refusal'],
    ['low valuation', bank('valuation_below_price'), 'Valuation below the price', 'A decision after the valuation'],
    ['cash', { payment_method: 'cash' }, 'Ready for the title transfer', 'Issuing the transfer form'],
    ['transfer form', moved('form_issued'), 'Transfer form issued', 'Setting the transfer date'],
    ['transfer date', moved('scheduled', '2026-11-03'), 'Transfer scheduled · 3 November', 'Completing the title transfer'],
    ['transferred', sold, 'Title transferred', 'Setting the handover date'],
    ['handover date', { ...sold, handover: { planned_date: '2026-11-20' } }, 'Title transferred', 'Handing over the keys · 20 November'],
    ['keys', { ...sold, handover: { completed_at: at(0) } }, 'Keys handed over', null],
    ['a request waits', { status: 'cancelled', money_state: 'to_approve' }, 'A request was made', 'Approving the request'],
    ['no decision yet', { status: 'cancelled', money_state: 'decision' }, 'Cancelled, with money in it', 'A decision: refund, move or no refund'],
    ['ran out, no decision yet', { status: 'expired', money_state: 'decision' }, 'Expired, with money in it', 'A decision: refund, move or no refund'],
    ['ran out, a cheque nobody confirmed', { status: 'expired', money_state: 'decision', unconfirmed: 'cheque' }, 'Expired, the cheque isn’t confirmed', 'A decision: refund, move or no refund'],
    ['cancelled, a payment nobody confirmed', { status: 'cancelled', money_state: 'decision', unconfirmed: 'receipt' }, 'Cancelled, the payment isn’t confirmed', 'A decision: refund, move or no refund'],
    ['refund approved', { status: 'cancelled', money_state: 'to_pay' }, 'The refund was approved', 'Paying the client'],
    ['settled', { status: 'cancelled', money_state: 'settled' }, 'The money is settled', null],
    ['cancelled with nothing paid', { status: 'cancelled', money_state: null }, 'Reservation cancelled', null],
    ['cancelled, nothing paid', { status: 'cancelled', receipt_at: null }, 'Reservation cancelled', null],
    ['expired', { status: 'expired', receipt_at: null }, 'Reservation expired', null],
  ];
  it.each(cases)('%s', (_name, patch, status, waiting) => {
    const lines = dealLines(row(patch), NOW);
    expect([lines.now[1], lines.waiting?.[1] ?? null]).toEqual([status, waiting]);
    for (const words of [lines.now, lines.waiting ?? ['لا شيء', '']]) expect(words[0]).toMatch(/[\u0600-\u06FF]/);
  });
  it('keeps the warnings about time as chips and drops the ones the lines say', () => {
    const shown = (patch: Partial<DealRow>) => dealFlags(row(patch), NOW).filter((f) => CARD_FLAGS.has(f));
    expect(shown({ ...draft, expires_at: at(1) })).toEqual(['expiring']);
    expect(shown({ expires_at: at(-1) })).toEqual(['hold_ended']);
    expect(shown({ status: 'cancelled', money_state: 'to_approve' })).toEqual([]);
  });
});

describe('filters and counts', () => {
  const rows = [
    row({ id: 'a', status: 'draft', sent_at: null }),
    row({ id: 'b', payment_method: 'cash', project: { id: 'p2', name: 'الواحة 58' } }),
    row({ id: 'c', status: 'expired' }),
    row({ id: 'd', status: 'sold', payment_method: 'financing', financing: { id: 'f', status: 'completed', bank_name: null, last_step_at: at(-3) },
      transfer: { id: 't', status: 'completed', transfer_date: null, last_step_at: at(-2) }, handover: { completed_at: at(-1) }, client: { id: 'c9', name: 'سارة', phone: '966500000009' } }),
  ];
  it('shows open deals by default and narrows by stage, project, phone and needs-action', () => {
    expect(filterDeals(rows, DEFAULT_FILTERS, NOW).map((d) => d.id).sort()).toEqual(['a', 'b']);
    expect(filterDeals(rows, { ...DEFAULT_FILTERS, stage: 'all', project: 'p2' }, NOW).map((d) => d.id)).toEqual(['b']);
    expect(filterDeals(rows, { ...DEFAULT_FILTERS, stage: 'all', search: '0500000009' }, NOW).map((d) => d.id)).toEqual(['d']);
    expect(filterDeals(rows, { ...DEFAULT_FILTERS, needsAction: true }, NOW).map((d) => d.id)).toEqual(['a']);
  });
  it('finds a deal by every code of its unit that the page gives, in the list and in the counts', () => {
    const codes = () => 'JAW2-A05', f = { ...DEFAULT_FILTERS, search: 'jaw2-a05' };
    expect(filterDeals(rows, f, NOW)).toEqual([]);
    expect(filterDeals(rows, f, NOW, codes).map((d) => d.id).sort()).toEqual(['a', 'b']);
    expect(stageCounts(rows, NOW, f, codes).open).toBe(2);
  });
  it('counts each stage once', () => {
    const c = stageCounts(rows, NOW);
    expect([c.requested, c.transfer, c.closed, c.completed, c.open, c.needs_action]).toEqual([1, 1, 1, 1, 2, 1]);
  });
  it('with filters, every count is exactly the list its chip opens', () => {
    const filters = [DEFAULT_FILTERS, { ...DEFAULT_FILTERS, project: 'p2' }, { ...DEFAULT_FILTERS, stage: 'all' as const, search: 'سارة' },
      { ...DEFAULT_FILTERS, needsAction: true }, { ...DEFAULT_FILTERS, method: 'cash' as const }];
    for (const f of filters) {
      const c = stageCounts(rows, NOW, f);
      for (const s of ['requested', 'confirmed', 'financing', 'transfer', 'handover', 'completed', 'refund', 'closed', 'open'] as const) {
        expect(c[s], `${JSON.stringify(f)} ${s}`).toBe(filterDeals(rows, { ...f, stage: s }, NOW).length);
      }
      expect(c.needs_action).toBe(filterDeals(rows, { ...f, needsAction: true }, NOW).length);
    }
    expect(stageCounts(rows, NOW, { ...DEFAULT_FILTERS, project: 'p2' }).open).toBe(1);
  });
});

describe('refusals in the person\'s language', () => {
  it('names the reservation that holds the unit, in Arabic and English', () => {
    const e = new Error('unit_taken: This unit is already reserved for another client (reservation 2026-11-03-ABCD1234). This request cannot be confirmed: cancel it, or reserve another unit for the client.');
    expect(dealError(e, false)).toMatch(/^This unit is already reserved .*2026-11-03-ABCD1234/);
    expect(dealError(e, true)).toContain('الحجز 2026-11-03-ABCD1234');
    expect(dealError(e, true)).toContain('محجوزة');
  });
  it('words the reasons and evidence the database asks for, and shows anything else as it came', () => {
    expect(dealError(new Error('reason_required: Write why the reservation is cancelled'), true)).toBe('اكتب سبب إلغاء الحجز.');
    expect(dealError(new Error('reason_required: Write why the reservation is cancelled'), false)).toBe('Write why the reservation is cancelled');
    expect(dealError(new Error('evidence_required: Write the deed or sale contract number, or attach the transfer document'), true)).toContain('رقم الصك');
    expect(dealError(new Error('The reservation hold has ended; a sales manager extends it first'), true)).toContain('انتهت مدة الحجز');
    expect(dealError(new Error('Something new: unexpected'), true)).toBe('Something new: unexpected');
  });
});

describe('refusals about a deal’s money', () => {
  it('write the amount in the app’s shared format, with no amount lost', () => {
    for (const code of ['money_over', 'move_over']) for (const isAr of [true, false]) {
      expect(commerceError(new Error(`${code}: The amount is more than what is available (20000.50)`), isAr)).toContain(money(20000.5, isAr ? 'ar' : 'en'));
    }
    expect(commerceError(new Error('money_over: The amount is more than what is available (0)'), false)).toContain(money(0, 'en'));
  });
});
