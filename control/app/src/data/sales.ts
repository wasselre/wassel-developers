// HQ sales (docs/hq/sales.md): the companies Wassel sells to, their people, every contact with them, their stage, and
// the brokers who referred them with each broker's commission. Every call is a public.hq_sales_* function of the
// control database, which checks the operator's key; the app only hides what the database would refuse.
import { call, type HqSource } from './hq';

export const SALES_VIEW = 'hq.sales.view';
export const SALES_MANAGE = 'hq.sales.manage';
export const BROKERS_VIEW = 'hq.sales.brokers.view';
export const BROKERS_MANAGE = 'hq.sales.brokers.manage';

export type SalesStage = 'lead' | 'contacted' | 'meeting' | 'demo' | 'trial' | 'won' | 'lost';
/** The pipeline in order; won and lost close it. */
export const STAGES: SalesStage[] = ['lead', 'contacted', 'meeting', 'demo', 'trial', 'won', 'lost'];
export const OPEN_STAGES: SalesStage[] = ['lead', 'contacted', 'meeting', 'demo', 'trial'];
export type Checked = 'confirmed' | 'confirmed_web' | 'wafi' | 'maybe_not_residential' | 'unverified';
export const CHECKED: Checked[] = ['confirmed', 'confirmed_web', 'wafi', 'maybe_not_residential', 'unverified'];
export type LeadSource = 'referral' | 'personal' | 'event' | 'linkedin' | 'cold_call' | 'whatsapp' | 'website' | 'other';
export const LEAD_SOURCES: LeadSource[] = ['referral', 'personal', 'event', 'linkedin', 'cold_call', 'whatsapp', 'website', 'other'];
export type LostReason = 'price' | 'other_system' | 'timing' | 'no_need' | 'no_reply' | 'not_developer' | 'other';
export const LOST_REASONS: LostReason[] = ['price', 'other_system', 'timing', 'no_need', 'no_reply', 'not_developer', 'other'];
export type ActivityKind = 'call' | 'whatsapp' | 'email' | 'meeting' | 'demo' | 'visit' | 'other';
export const ACTIVITY_KINDS: ActivityKind[] = ['call', 'whatsapp', 'email', 'meeting', 'demo', 'visit', 'other'];
export type CommissionKind = 'percent' | 'fixed';
export type CommissionStatus = 'pending' | 'due' | 'paid' | 'cancelled';
export const COMMISSION_STATUSES: CommissionStatus[] = ['pending', 'due', 'paid', 'cancelled'];

export type SalesOwner = { id: string; name: string | null; email: string | null };

export type SalesRow = {
  id: string; number: number; name: string; city: string | null; checked: Checked; stage: SalesStage;
  ownerId: string | null; source: LeadSource | null; nextStep: string | null; nextStepOn: string | null;
  lastContactAt: string | null; contacts: number; units: string | null; projects: number | null;
  stageChangedAt: string; updatedAt: string;
  /** Names of the brokers who referred it; null without hq.sales.brokers.view. */
  brokers: string[] | null;
};

export type SalesList = {
  today: string; brokersVisible: boolean; owners: SalesOwner[]; items: SalesRow[]; meetingsThisWeek: number;
};

export type SalesProspect = {
  id: string; number: number; ref: string | null; name: string; city: string | null; cities: string | null;
  checked: Checked; dataSource: string | null; wafiLicences: string | null; crNumber: string | null;
  projects: number | null; units: string | null; projectTypes: string | null; sizeClass: string | null;
  website: string | null; phone: string | null; email: string | null; social: string | null; about: string | null;
  ownerId: string | null; stage: SalesStage; source: LeadSource | null; nextStep: string | null; nextStepOn: string | null;
  lostReason: LostReason | null; notes: string | null; clientSlug: string | null; websiteRequestId: string | null;
  stageChangedAt: string; createdAt: string; updatedAt: string;
};

export type SalesContact = { id: string; name: string; role: string | null; phone: string | null; email: string | null; main: boolean };
export type SalesActivity = { id: number; at: string; kind: ActivityKind; withWhom: string | null; outcome: string; byName: string | null };
export type SalesStageMove = { from: SalesStage | null; to: SalesStage; at: string; byName: string | null };

export type SalesReferral = {
  id: string; prospectId: string; brokerId: string; brokerName: string; referredOn: string;
  commissionKind: CommissionKind; commissionPercent: number | null; commissionSar: number | null;
  status: CommissionStatus; paidOn: string | null; paidSar: number | null; note: string | null;
  /** Present in a broker's list. */
  prospectName?: string; prospectStage?: SalesStage;
};

export type SalesDetail = {
  prospect: SalesProspect; contacts: SalesContact[]; activities: SalesActivity[]; history: SalesStageMove[];
  brokersVisible: boolean; referrals: SalesReferral[] | null;
};

export type SalesBroker = {
  id: string; number: number; name: string; kind: 'person' | 'company'; phone: string | null; email: string | null;
  commissionKind: CommissionKind; commissionPercent: number | null; commissionSar: number | null;
  note: string | null; active: boolean; referred: number; won: number; due: number; paid: number;
  /** Fixed amounts due; a due percentage is only counted, as its amount waits for the subscription. */
  dueFixedSar: number; duePercent: number; paidSar: number;
  referrals: SalesReferral[];
};

export type ProspectFields = Partial<{
  name: string; city: string | null; checked: Checked; website: string | null; phone: string | null; email: string | null;
  social: string | null; about: string | null; crNumber: string | null; projects: number | null; units: string | null;
  projectTypes: string | null; ownerId: string | null; stage: SalesStage; source: LeadSource | null;
  nextStep: string | null; nextStepOn: string | null; lostReason: LostReason | null; notes: string | null;
  websiteRequestId: string | null;
}>;

export type ActivityInput = {
  kind: ActivityKind; outcome: string; at?: string | null; withWhom?: string | null;
  /** Present to change the company's next step in the same save. */
  nextStep?: string | null; nextStepOn?: string | null;
};
export type ContactInput = { name: string; role?: string | null; phone?: string | null; email?: string | null; main?: boolean };
export type BrokerInput = {
  name: string; kind: 'person' | 'company'; phone?: string | null; email?: string | null;
  commissionKind: CommissionKind; commissionPercent?: number | null; commissionSar?: number | null;
  note?: string | null; active?: boolean;
};
/** Status: left out keeps a cancelled referral cancelled and otherwise follows the stage; 'active' reopens a cancelled
 * one; 'paid' needs its day and amount. Pending and due are the stage's, never chosen; a paid referral is final. */
export type ReferralStatusInput = 'active' | 'cancelled' | 'paid';
export type ReferralInput = Partial<{
  referredOn: string; commissionKind: CommissionKind; commissionPercent: number | null; commissionSar: number | null;
  status: ReferralStatusInput | null; paidOn: string | null; paidSar: number | null; note: string | null;
}>;

type Saved = { ok: true; id: string; number?: number; stage?: SalesStage; status?: CommissionStatus };

export const loadSales = (source: HqSource) => call<SalesList>(source, 'hq_sales_list');
export const loadProspect = (source: HqSource, id: string) => call<SalesDetail>(source, 'hq_sales_prospect', { p_id: id });
export const saveProspect = (source: HqSource, id: string | null, fields: ProspectFields) =>
  call<Saved>(source, 'hq_sales_prospect_save', { p_id: id, p_fields: fields });
export const addActivity = (source: HqSource, prospectId: string, activity: ActivityInput) =>
  call<Saved>(source, 'hq_sales_activity_add', { p_prospect: prospectId, p_activity: activity });
export const saveContact = (source: HqSource, prospectId: string, id: string | null, contact: ContactInput) =>
  call<Saved>(source, 'hq_sales_contact_save', { p_prospect: prospectId, p_id: id, p_contact: contact });
export const deleteContact = (source: HqSource, id: string) => call<Saved>(source, 'hq_sales_contact_delete', { p_id: id });
export const loadBrokers = (source: HqSource) => call<{ items: SalesBroker[] }>(source, 'hq_sales_brokers');
export const saveBroker = (source: HqSource, id: string | null, broker: BrokerInput) =>
  call<Saved>(source, 'hq_sales_broker_save', { p_id: id, p_broker: broker });
export const saveReferral = (source: HqSource, prospectId: string, brokerId: string, referral: ReferralInput) =>
  call<Saved>(source, 'hq_sales_referral_save', { p_prospect: prospectId, p_broker: brokerId, p_referral: referral });
export const deleteReferral = (source: HqSource, id: string) => call<Saved>(source, 'hq_sales_referral_delete', { p_id: id });
/** Takes a payment back: right after recording it ('undo') or because it was recorded by mistake. */
export const unpayReferral = (source: HqSource, id: string, reason: 'undo' | 'mistake') =>
  call<Saved>(source, 'hq_sales_referral_unpay', { p_id: id, p_reason: reason });

/** Whole days from today to a YYYY-MM-DD date (negative when the date has passed). */
export function daysFrom(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** A next step is late when its date has passed and the company is still in the pipeline. */
export function isLate(row: Pick<SalesRow, 'stage' | 'nextStepOn'>, today: string): boolean {
  return Boolean(row.nextStepOn) && OPEN_STAGES.includes(row.stage) && daysFrom(today, row.nextStepOn!) < 0;
}

/** In the middle of the pipeline and no contact for more than 14 days (or never). */
export function isQuiet(row: Pick<SalesRow, 'stage' | 'lastContactAt'>, today: string): boolean {
  if (!['contacted', 'meeting', 'demo', 'trial'].includes(row.stage)) return false;
  if (!row.lastContactAt) return true;
  return daysFrom(row.lastContactAt.slice(0, 10), today) > 14;
}
