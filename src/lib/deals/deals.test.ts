import { describe, expect, it } from 'vitest';
import { dealFlags, dealStage, filterDeals, stageCounts, DEFAULT_FILTERS, type DealRow } from './deals';
import { dealError } from './errors';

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
    expect(dealStage(row({ status: 'cancelled', refund_status: 'requested' }))).toBe('refund');
    expect(dealStage(row({ status: 'cancelled', refund_status: 'paid' }))).toBe('closed');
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
