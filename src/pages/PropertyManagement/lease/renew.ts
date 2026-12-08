/** Renewing a lease in one task (app_pm_lease_renew, migration 20261208920000): what the form starts from, its end day, what
 * it still waits for, and the database's reasons in plain words. */
import type { Row } from '@/lib/propertyManagement/api';
import { leaseMoneyValid } from '../leaseDesign';
import { leaseEndDay } from './VacantLeaseTask';

type Words = readonly [string, string];
export type RenewPeriod = '6' | '12' | '24' | 'other';
export const RENEW_PERIODS: RenewPeriod[] = ['6', '12', '24', 'other'];

export interface RenewDraft {
  period: RenewPeriod;
  ends_on: string;
  annual_rent: string;
  payment_cycle: string;
  ejar_number: string;
}

/** Whether the lease page offers «تجديد العقد»: an approved, running or ended lease not already continued by another. */
export function renewOffered(lease: Row | null | undefined): boolean {
  return !!lease && ['approved', 'active', 'ended'].includes(String(lease.status ?? '')) && !lease.continued_by;
}

/** The old term, when it is one of the chips; otherwise a year. */
export function renewPeriodOf(months: unknown): RenewPeriod {
  const m = String(months ?? '');
  return m === '6' || m === '24' ? m : '12';
}

export function blankRenew(o: Row): RenewDraft {
  const lease = (o.lease ?? {}) as Row;
  return {
    period: renewPeriodOf(lease.term_months),
    ends_on: '',
    annual_rent: lease.annual_rent == null ? '' : String(Number(lease.annual_rent)),
    payment_cycle: String(lease.payment_cycle ?? 'quarterly'),
    ejar_number: '',
  };
}

/** The renewal's last day: from the chips, or the day typed for «تاريخ آخر». */
export function renewEnds(startsOn: string, f: RenewDraft): string {
  return f.period === 'other' ? f.ends_on : leaseEndDay(startsOn, f.period);
}

/** What the save still waits for, or nothing. */
export function renewWaits(startsOn: string, f: RenewDraft): Words | undefined {
  const ends = renewEnds(startsOn, f);
  if (!ends) return ['اختر يوم انتهاء التجديد.', 'Choose the day the renewal ends.'];
  if (ends <= startsOn) return ['اختر يوم انتهاء بعد يوم البدء.', 'Choose an end after the start.'];
  if (!leaseMoneyValid(f.annual_rent, true)) return ['اكتب إيجاراً سنوياً موجباً بدقة هللة.', 'Write a positive yearly rent with halala precision.'];
  if (f.ejar_number.trim() && !/^[0-9A-Za-z-]{5,30}$/.test(f.ejar_number.trim())) return ['اكتب رقم العقد كما يظهر في «إيجار».', 'Write the contract number as Ejar shows it.'];
  return undefined;
}

export function renewPayload(leaseId: string, key: string, startsOn: string, f: RenewDraft): Row {
  return {
    lease_id: leaseId,
    request_key: key,
    ends_on: renewEnds(startsOn, f),
    annual_rent: f.annual_rent,
    payment_cycle: f.payment_cycle,
    ...(f.ejar_number.trim() ? { ejar_number: f.ejar_number.trim().toUpperCase() } : {}),
  };
}

/** Why a lease cannot be renewed (the options' blocker, or the save's refusal), naming the lease it is about. */
export function renewBlockerWords(code: string, lease?: string): Words | undefined {
  const n = lease || '—';
  switch (code) {
    case 'lease_renewed': return [`جُدِّد هذا العقد من قبل بالعقد ${n}.`, `This lease was already renewed by lease ${n}.`];
    case 'renew_later_lease': return [`العقد ${n} يأتي بعد هذا العقد في الوحدة؛ لا يُجدَّد.`, `Lease ${n} comes after this one on the unit, so it is not renewed.`];
    case 'renew_too_late': return ['غادر المستأجر، أو انتهى العقد قبل أكثر من 60 يوماً؛ أنشئ عقداً جديداً بدلاً من التجديد.', 'The tenant has left, or the lease ended more than 60 days ago; create a new lease instead.'];
    case 'renew_state': return ['يُجدَّد العقد المعتمد أو الساري أو المنتهي حديثاً فقط.', 'Only an approved, running or recently ended lease is renewed.'];
    default: return undefined;
  }
}

/** The lease a refusal names, from its message (“… by lease L-2026-0004”). */
export function renewRefusalLease(reason: unknown): string | undefined {
  const raw = reason instanceof Error ? reason.message : String(reason ?? '');
  // The last «lease <number>» in the message: a number has a digit («This lease was …» does not).
  const all = [...raw.matchAll(/lease ([A-Za-z0-9-]*\d[A-Za-z0-9-]*)/gi)];
  return all[all.length - 1]?.[1];
}
