/**
 * Sample money for the deals of the brokers preview: enough of docs/sales/deal-money.md to use the cancel window and
 * the «مبلغ العميل» card without a database. The real rules and their checks are in the migrations and
 * scripts/test-deal-money-database.mjs; nothing here is a second source of them.
 */
import { typedNeedsColleague, type DealLabel, type DealMoneyApi, type DealMoneyFull, type DepositCheck, type MoneyState, type MoneyStep, type PersonNames, type ReversedPayment, type Unconfirmed } from '@/lib/deals/money';

export interface SampleMoney {
  closed: boolean; fee: number; confirmed: boolean; behind?: Unconfirmed; deposit: number | null; payments: number;
  settlement: DealMoneyFull['settlement']; steps: MoneyStep[]; checks: DepositCheck[]; reversed: ReversedPayment[]; movedIn: DealMoneyFull['moved_in']; targets: DealMoneyFull['targets'];
}
const ME: PersonNames = { name_ar: 'يوسف · نموذج', name_en: 'Yousef · sample' };
const LINA: PersonNames = { name_ar: 'لينا · نموذج', name_en: 'Lina · sample' };
const OMAR: PersonNames = { name_ar: 'عمر · نموذج', name_en: 'Omar · sample' };
const now = () => new Date().toISOString();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const id = () => crypto.randomUUID();
export const unit = (tx: string, number: string, project = 'مشروع نموذج الشمال'): DealLabel => ({ id: tx, unit_number: number, project_name: project, status: 'draft' });
const blank = (o: Partial<SampleMoney> = {}): SampleMoney => ({ closed: false, fee: 20_000, confirmed: true, deposit: null, payments: 0, settlement: null, steps: [], checks: [], reversed: [], movedIn: [], targets: [], ...o });
const decided = (decision: 'refund' | 'keep' | 'move', source: 'confirmed' | 'typed' = 'confirmed', by = ME, agreed = true): DealMoneyFull['settlement'] =>
  ({ decision, reason: 'العميل غيّر رأيه', at: ago(2), by, deposit_source: source, deposit_note: source === 'typed' ? 'كشف حساب نوفمبر' : null, deposit_agreed: agreed });

export function sampleMoney(deals: Array<{ id: string; unit: string; status: string }>): Record<string, SampleMoney> {
  const at = (number: string) => deals.find((d) => d.unit === number)?.id ?? '';
  const other = (number: string, need: number, same = true) => ({ ...unit(`t-${number}`, number, same ? undefined : 'مشروع نموذج الجنوب'), need, same_project: same });
  const all: Record<string, SampleMoney> = Object.fromEntries(deals.map((d) => [d.id, blank({ closed: d.status === 'cancelled' || d.status === 'expired', confirmed: d.status !== 'draft' })]));
  // Cancelling: a confirmed deal with an instalment paid, one reversed, and two other reservations to move to.
  Object.assign(all[at('21')] ?? {}, { payments: 100_000, targets: [other('30', 780_000), other('B-07', 615_000, false)],
    reversed: [{ id: 'rv1', amount: 35_000, paid_on: ago(9).slice(0, 10), method: 'bank_transfer', reference: 'IN-22', instalment_id: 'i1', recorded_by: LINA, reversed_at: ago(6), reversed_by: OMAR, reason: 'سُجّلت على الصفقة الخطأ', status: 'waiting' }] } satisfies Partial<SampleMoney>);
  // Cancelling: a request whose receipt nobody confirmed.
  Object.assign(all[at('30')] ?? {}, { confirmed: false });
  // The card while several things wait: 120,000 paid, 5,000 kept, 40,000 moved, a refund approved by this person, another asked for by a colleague.
  const busy = all[at('33')];
  if (busy) Object.assign(busy, blank({ closed: true, payments: 100_000, settlement: decided('refund'), targets: [other('30', 780_000)], steps: [
    { id: 's1', kind: 'deduction', deduction_type: 'admin_fee', amount: 5_000, reason: 'رسوم إدارية حسب العقد', evidence: 'البند 7', status: 'approved', requested_at: ago(5), requested_by: ME, approved_at: ago(4), approved_by: LINA },
    { id: 's2', kind: 'move', amount: 40_000, reason: 'العميل اختار وحدة أخرى', status: 'approved', requested_at: ago(4), requested_by: ME, approved_at: ago(3), approved_by: LINA, target: unit('t-30', '30'), to_deposit: 20_000 },
    { id: 's3', kind: 'refund', amount: 50_000, reason: 'العميل غيّر رأيه', status: 'approved', requested_at: ago(2), requested_by: LINA, approved_at: ago(1), approved_by: ME, blocked: 'own_approval' },
    { id: 's4', kind: 'refund', amount: 15_000, reason: 'دفعها والده', status: 'requested', requested_at: ago(1), requested_by: LINA, payee: 'محمد الزهراني · نموذج', payee_reason: 'والد العميل هو من حوّل العربون' },
  ] as MoneyStep[] }));
  // The card while the amount itself is not agreed: typed by a colleague, and a reversed payment.
  const checks = all[at('36')];
  if (checks) Object.assign(checks, blank({ closed: true, confirmed: false, deposit: 5_000, settlement: decided('refund', 'typed', LINA, false), targets: [other('30', 780_000)],
    checks: [{ id: 'c1', amount: 5_000, reservation_amount: 20_000, note: 'كشف الحساب يبيّن 5,000 فقط', status: 'requested', requested_at: ago(1), requested_by: LINA }],
    reversed: [{ id: 'rv2', amount: 60_000, paid_on: ago(12).slice(0, 10), method: 'bank_transfer', instalment_id: 'i1', recorded_by: LINA, reversed_at: ago(3), reversed_by: OMAR, reason: 'خطأ في الإدخال', status: 'waiting' }],
    steps: [{ id: 's9', kind: 'move', amount: 5_000, reason: 'العميل يريد وحدة أخرى', status: 'requested', requested_at: ago(1), requested_by: LINA }] as MoneyStep[] }));
  // Cancelled before anybody decided.
  const undecided = all[at('39')];
  if (undecided) Object.assign(undecided, blank({ closed: true, targets: [other('30', 780_000)] }));
  // Ran out with a cheque nobody confirmed: undecided, and with the whole amount typed by a colleague.
  Object.assign(all[at('45')] ?? {}, { confirmed: false, behind: 'cheque', targets: [other('30', 780_000)] } satisfies Partial<SampleMoney>);
  Object.assign(all[at('48')] ?? {}, { confirmed: false, behind: 'cheque', deposit: 20_000, settlement: decided('refund', 'typed', LINA, false),
    checks: [{ id: 'c2', amount: 20_000, reservation_amount: 20_000, note: 'كشف حساب 2 ديسمبر', status: 'requested', requested_at: ago(1), requested_by: LINA }],
    steps: [{ id: 's11', kind: 'refund', amount: 20_000, reason: 'العميل غيّر رأيه', status: 'requested', requested_at: ago(1), requested_by: LINA }] as MoneyStep[] } satisfies Partial<SampleMoney>);
  // Settled, with every kind of step behind it: 50,000 refunded, 40,000 moved, the rest kept.
  const done = all[at('42')];
  if (done) Object.assign(done, blank({ closed: true, payments: 100_000, settlement: decided('refund'), steps: [
    { id: 's5', kind: 'refund', amount: 50_000, reason: 'العميل غيّر رأيه', status: 'paid', requested_at: ago(11), requested_by: LINA, approved_at: ago(10), approved_by: ME, paid_at: ago(9), paid_on: ago(9).slice(0, 10), paid_by: OMAR, reference: 'TRX-5512' },
    { id: 's6', kind: 'move', amount: 40_000, reason: 'العميل اختار وحدة أخرى', status: 'approved', requested_at: ago(8), requested_by: LINA, approved_at: ago(7), approved_by: ME, target: unit('t-30', '30'), to_deposit: 20_000 },
    { id: 's7', kind: 'deduction', deduction_type: 'no_refund', amount: 30_000, reason: 'حسب العقد', status: 'approved', requested_at: ago(6), requested_by: LINA, approved_at: ago(5), approved_by: ME },
  ] as MoneyStep[] }));
  // The new deal a move paid for.
  const into = all[at('24')];
  if (into) into.movedIn = [{ id: 's2', amount: 40_000, from: { ...unit(at('33'), '33'), status: 'cancelled' }, to_deposit: 20_000, unplaced: 20_000, approved_at: ago(3) }];
  return all;
}

function answer(m: SampleMoney, twoPeople: boolean, can: DealMoneyFull['can']): DealMoneyFull {
  const sum = (f: (s: MoneyStep) => boolean) => m.steps.filter(f).reduce((n, s) => n + s.amount, 0);
  const movedIn = m.movedIn.reduce((n, k) => n + k.amount, 0);
  const known = !!m.settlement || m.confirmed;
  const deposit = m.settlement && m.deposit !== null ? m.deposit : movedIn ? 0 : m.confirmed ? m.fee : 0;
  const refunded = sum((s) => s.kind === 'refund' && s.status === 'paid'), kept = sum((s) => s.kind === 'deduction' && s.status === 'approved'), moved = sum((s) => s.kind === 'move' && s.status === 'approved');
  const waiting = sum((s) => s.status === 'requested' || (s.kind === 'refund' && s.status === 'approved'));
  const paid = deposit + m.payments + movedIn, available = paid - refunded - kept - moved - waiting;
  const state: MoneyState | null = !m.closed ? null : !m.settlement ? 'decision' : m.checks.some((c) => c.status === 'requested') ? 'deposit_check' : !m.settlement.deposit_agreed ? 'deposit_retype'
    : m.reversed.some((p) => p.status === 'waiting') ? 'reversal_check' : m.reversed.some((p) => p.status === 'refused') ? 'reversal_record'
      : m.steps.some((s) => s.kind === 'move' && s.status === 'requested' && !s.target) ? 'choose_target' : m.steps.some((s) => s.status === 'requested') ? 'to_approve'
        : m.steps.some((s) => s.kind === 'refund' && s.status === 'approved') ? 'to_pay' : available > 0 ? 'open' : 'settled';
  return {
    visible: true, state, two_people: twoPeople, evidence_file_id: m.behind === 'cheque' ? null : 'receipt', unconfirmed: m.confirmed ? null : m.behind ?? 'receipt', moved_in: m.movedIn, targets: m.targets, deposit_checks: m.checks, reversed_payments: m.reversed, settlement: m.settlement, can,
    totals: { deposit, deposit_known: known, payments: m.payments, paid, refunded, kept, moved, moved_in: movedIn, waiting, available, reservation_amount: m.fee, own_deposit: movedIn ? 0 : m.fee },
    steps: m.steps.map((s) => (s.kind === 'move' && s.status === 'requested' && s.target ? { ...s, preview: { to_deposit: Math.min(20_000, s.amount), unplaced: 0,
      lines: s.amount > 20_000 ? [{ label_ar: 'الدفعة الأولى', label_en: 'First instalment', due_date: ago(-30).slice(0, 10), amount: s.amount - 20_000 }] : [] } } : s)),
    payment_methods: [{ value: 'bank_transfer', label_ar: 'تحويل بنكي', label_en: 'Bank transfer' }, { value: 'cheque', label_ar: 'شيك', label_en: 'Cheque' }, { value: 'cash', label_ar: 'نقداً', label_en: 'Cash' }],
  };
}

/** The cancellation's own decision, as inventory_action passes it on. Throws the database's refusals people meet most. */
export function decideSample(m: SampleMoney, p: Record<string, unknown> | undefined) {
  const typed = !m.confirmed && !m.settlement;
  if (!p && (typed || m.payments > 0 || m.confirmed)) throw new Error('money_decision_required: x');
  if (!p) { m.closed = true; return; }
  const received = Number(p.received_amount ?? 0), waits = typed && typedNeedsColleague(received, m.fee, m.behind ?? 'receipt');
  if (typed) m.deposit = received;
  m.closed = true;
  m.settlement = { decision: (p.kind as 'refund') ?? null, reason: String(p.reason ?? ''), at: now(), by: ME, deposit_source: typed ? 'typed' : 'confirmed', deposit_note: String(p.received_note ?? '') || null, deposit_agreed: !waits };
  if (waits) m.checks.unshift({ id: id(), amount: received, reservation_amount: m.fee, note: String(p.received_note ?? ''), status: 'requested', requested_at: now(), requested_by: ME, mine: true, blocked: 'own_request' });
  if (p.kind) request(m, p);
}
function request(m: SampleMoney, p: Record<string, unknown>) {
  const left = answer(m, true, { request: true, approve: true, pay: true }).totals.available;
  const kind = p.kind === 'keep' ? 'deduction' : (p.kind as MoneyStep['kind']);
  const target = m.targets.find((t) => t.id === p.target_reservation_id);
  m.steps.push({ id: id(), kind, amount: p.kind === 'keep' ? left : Number(p.amount), reason: String(p.reason || 'العميل غيّر رأيه'), status: 'requested', requested_at: now(), requested_by: ME, mine: true,
    ...(kind === 'refund' ? {} : { blocked: 'own_request' as const }), ...(p.kind === 'keep' ? { deduction_type: 'no_refund' as const } : p.deduction_type ? { deduction_type: p.deduction_type as 'other' } : {}),
    ...(p.payee ? { payee: String(p.payee), payee_reason: String(p.payee_reason) } : {}), ...(target ? { target } : {}), ...(p.transfer_reference ? { transfer_reference: String(p.transfer_reference) } : {}) });
}

export function moneyApiOf(all: Record<string, SampleMoney>, can: DealMoneyFull['can'], write: (work: () => void) => Promise<unknown>): DealMoneyApi {
  let two = true;
  return {
    rules: async () => ({ two_people: two }),
    saveRules: async (next) => { await write(() => { two = next.two_people; }); return { two_people: two }; },
    load: async (tx) => answer(all[tx] ?? blank(), true, can),
    uploadReceipt: async (file) => `sample-${file.name}`,
    openFile: async () => undefined,
    action: async (action, tx, p) => { await write(() => {
      const m = all[tx] ?? blank();
      const step = m.steps.find((s) => s.id === p.step_id), check = m.checks.find((c) => c.id === p.check_id), back = m.reversed.find((r) => r.id === p.payment_id);
      if (action === 'decide') decideSample(m, p);
      else if (action === 'request') request(m, p);
      else if (action === 'choose_target' && step) Object.assign(step, { target: m.targets.find((t) => t.id === p.target_reservation_id), transfer_reference: p.transfer_reference || undefined, blocked: 'own_request' });
      else if (action === 'approve' && step) Object.assign(step, { status: 'approved', approved_at: now(), approved_by: ME, blocked: step.kind === 'refund' ? 'own_approval' : undefined });
      else if ((action === 'reject' || action === 'withdraw' || action === 'reverse') && step) Object.assign(step, { status: action === 'reverse' ? 'reversed' : 'rejected', closed_at: now(), closed_by: ME, close_reason: p.reason, blocked: undefined });
      else if (action === 'pay' && step) Object.assign(step, { status: 'paid', paid_at: now(), paid_on: p.paid_on, paid_by: ME, reference: p.reference, receipt_file_id: p.receipt_file_id });
      else if (action === 'approve_deposit' && check) { check.status = 'approved'; check.closed_at = now(); check.closed_by = ME; m.deposit = check.amount; if (m.settlement) m.settlement.deposit_agreed = true; }
      else if (action === 'reject_deposit' && check) Object.assign(check, { status: 'rejected', closed_at: now(), closed_by: ME, close_reason: p.reason });
      else if (action === 'correct_deposit') { m.deposit = Number(p.received_amount); if (m.settlement) m.settlement.deposit_agreed = true; m.checks.forEach((c) => { if (c.status === 'requested') c.status = 'replaced'; }); }
      else if ((action === 'agree_reversal' || action === 'refuse_reversal') && back) Object.assign(back, { status: action === 'agree_reversal' ? 'agreed' : 'refused', answer: { agreed: action === 'agree_reversal', reason: p.reason, at: now(), by: ME } });
    }); },
  };
}
