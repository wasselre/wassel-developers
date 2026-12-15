/**
 * One unit, its parts (docs/shared-unit.md). The database works out every part from the real records
 * (app_unit_parts, migration 20261218300000); this module is the typed door to it and the words the
 * strip shows. It decides nothing. Local QA injects a stand-in through UnitPartsApiContext.
 */
import { createContext, useContext } from 'react';
import { supabase } from '@/lib/supabase';
import type { StandardLanguage } from '@/components/ui/standard/language';
import type { StatusTone } from '@/components/ui/standard/Chips';

export type UnitView = 'inventory' | 'sales' | 'property';
export type SaleState = 'available' | 'under_offer' | 'reservation_requested' | 'reserved' | 'sold' | 'transferred' | 'not_for_sale';
export type RentState = 'available' | 'lease_being_prepared' | 'leased' | 'lease_ending' | 'not_for_rent';
export type ConditionState = 'ready' | 'under_construction' | 'under_maintenance' | 'not_usable';
export type SaleCommitment = 'transferred' | 'sold' | 'reserved' | 'paid_reservation';

export interface UnitOffers {
  for_sale: boolean;
  for_rent: boolean;
  sale_with_tenant: boolean;
  /** Someone chose; false while the unit follows the defaults (for sale, and for rent once in Property Management). */
  chosen: boolean;
  version: number;
}

export interface UnitOwnerShare { party_id: string; name: string | null; share: number | string; since: string }

export interface UnitParts {
  unit_id: string | null;
  pm_unit_id: string | null;
  project_id: string | null;
  offers: UnitOffers;
  sale: { state: SaleState; closed_by: 'leased' | null; paused: boolean; with_tenant: boolean; price: unknown; legacy_status: string | null };
  rent: {
    state: RentState;
    closed_by: SaleCommitment | null;
    paused: boolean;
    until: string | null;
    from: string | null;
    lease_id: string | null;
    asking_rent: number | string | null;
  };
  owner:
    | { kind: 'buyer'; client_id: string | null; name: string | null; since: string | null; history: unknown[] }
    | { kind: 'managed_landlord'; owners: UnitOwnerShare[]; history: unknown[] }
    | { kind: 'developer'; developer: { id: string; name: string | null } | null; history: unknown[] };
  management: {
    managed: boolean;
    pending: boolean;
    agreement: { id: string; number: string; status: string; starts_on: string | null; ends_on: string | null } | null;
    buyer_question?: { transfer_id: string; answer: 'yes' | 'no' | null; answered_at: string | null; agreement_id: string | null };
  };
  condition: { state: ConditionState; legacy_readiness: string | null };
  marketing: { campaigns: Array<{ id: string; name: string | null; status: string }> };
  hold: { blocked: boolean; reason?: string | null };
  can: { offers: boolean; block: boolean; management_offer: boolean };
}

export interface OffersChoice { for_sale: boolean; for_rent: boolean; sale_with_tenant: boolean; reason?: string; version?: number }

export interface UnitPartsApi {
  parts: (ref: { unit?: string | null; pmUnit?: string | null }, view: UnitView) => Promise<UnitParts>;
  setOffers: (unit: string, choice: OffersChoice) => Promise<unknown>;
  answerManagement: (transfer: string, answer: 'yes' | 'no', note?: string) => Promise<unknown>;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const unitPartsApi: UnitPartsApi = {
  parts: (ref, view) => rpc<UnitParts>('app_unit_parts', { p_unit: ref.unit ?? null, p_pm_unit: ref.pmUnit ?? null, p_view: view }),
  setOffers: (unit, c) => rpc('app_unit_offers_set', {
    p_unit: unit, p_for_sale: c.for_sale, p_for_rent: c.for_rent, p_sale_with_tenant: c.sale_with_tenant,
    p_reason: c.reason?.trim() || null, p_version: c.version ?? null,
  }),
  answerManagement: (transfer, answer, note) => rpc('app_unit_management_offer', { p_transfer: transfer, p_answer: answer, p_note: note?.trim() || null }),
};

export const UnitPartsApiContext = createContext<UnitPartsApi>(unitPartsApi);
export const useUnitPartsApi = () => useContext(UnitPartsApiContext);

// ---------------------------------------------------------------- words

type Words = { text: string; tone: StatusTone };
const pick = (language: StandardLanguage, ar: string, en: string) => (language === 'ar' ? ar : en);

/** «مارس 2027»: the month a lease runs to. */
export function monthOf(date: string | null, language: StandardLanguage): string {
  if (!date) return '';
  const d = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(d);
}

export function saleWords(p: UnitParts, language: StandardLanguage): Words {
  const t = (ar: string, en: string) => pick(language, ar, en);
  const tenant = p.sale.with_tenant ? t(' مع المستأجر', ' with its tenant') : '';
  // The building or hold part beside it says why (under repair, not usable, blocked), so the offer says only that it waits.
  if (p.sale.paused) return p.hold.blocked ? { text: t('تنتظر فك الإيقاف', 'Waits for the block to lift'), tone: 'sand' } : { text: t('موقوفة', 'Paused'), tone: 'sand' };
  switch (p.sale.state) {
    case 'available': return { text: t('متاحة', 'Available') + tenant, tone: 'success' };
    case 'under_offer': return { text: t('عليها عرض سعر', 'Price offer sent') + tenant, tone: 'sand' };
    case 'reservation_requested': return { text: t('عليها طلب حجز', 'Reservation requested') + tenant, tone: 'sand' };
    case 'reserved': return { text: t('محجوزة', 'Reserved') + tenant, tone: 'sand' };
    case 'sold': return { text: t('مباعة', 'Sold') + tenant, tone: 'quiet' };
    case 'transferred': return { text: t('أُفرغت للمشتري', 'Transferred to the buyer'), tone: 'quiet' };
    default: return {
      text: p.sale.closed_by === 'leased' ? t('غير معروضة لأنها مؤجرة', 'Not offered: it is leased') : t('غير معروضة', 'Not offered'),
      tone: 'quiet',
    };
  }
}

export function rentWords(p: UnitParts, language: StandardLanguage): Words {
  const t = (ar: string, en: string) => pick(language, ar, en);
  const until = monthOf(p.rent.until, language);
  if (p.rent.paused) return p.hold.blocked ? { text: t('تنتظر فك الإيقاف', 'Waits for the block to lift'), tone: 'sand' } : { text: t('موقوفة', 'Paused'), tone: 'sand' };
  switch (p.rent.state) {
    case 'available': return { text: t('متاحة', 'Available'), tone: 'success' };
    case 'lease_being_prepared': return { text: t('عقد قيد الإعداد', 'Lease being prepared'), tone: 'sand' };
    case 'leased': return { text: until ? t(`مؤجرة حتى ${until}`, `Leased until ${until}`) : t('مؤجرة', 'Leased'), tone: 'quiet' };
    case 'lease_ending': return { text: until ? t(`ينتهي عقدها في ${until}`, `Lease ends ${until}`) : t('عقدها قارب على الانتهاء', 'Lease ending soon'), tone: 'sand' };
    default: {
      const why: Record<SaleCommitment, [string, string]> = {
        transferred: ['أُفرغت للمشتري', 'transferred to the buyer'],
        sold: ['بيعت', 'it is sold'],
        reserved: ['حُجزت للبيع', 'reserved for sale'],
        paid_reservation: ['دُفع عربون حجزها', 'a reservation is paid'],
      };
      const reason = p.rent.closed_by ? why[p.rent.closed_by] : null;
      return { text: reason ? t(`غير معروضة، ${reason[0]}`, `Not offered: ${reason[1]}`) : t('غير معروضة', 'Not offered'), tone: 'quiet' };
    }
  }
}

export function ownerWords(p: UnitParts, language: StandardLanguage): string {
  const t = (ar: string, en: string) => pick(language, ar, en);
  const o = p.owner;
  if (o.kind === 'buyer') return o.name || t('المشتري', 'The buyer');
  if (o.kind === 'managed_landlord') {
    const names = o.owners.map((x) => x.name).filter(Boolean) as string[];
    if (!names.length) return t('لم يُسجَّل بعد', 'Not recorded yet');
    if (names.length === 1) return names[0] as string;
    const more = names.length - 1;
    return language === 'ar'
      ? `${names[0] ?? ""} ${more === 1 ? 'وشريك' : more === 2 ? 'وشريكان' : `و${more} شركاء`}`
      : `${names[0]} and ${more} other${more === 1 ? '' : 's'}`;
  }
  // A unit only in Property Management has no developer: its owner is simply not recorded yet.
  if (!o.developer) return p.unit_id ? t('المطور', 'The developer') : t('لم يُسجَّل بعد', 'Not recorded yet');
  return o.developer.name || t('المطور', 'The developer');
}

export function conditionWords(p: UnitParts, language: StandardLanguage): Words {
  const t = (ar: string, en: string) => pick(language, ar, en);
  switch (p.condition.state) {
    case 'under_construction': return { text: t('تحت الإنشاء', 'Under construction'), tone: 'sand' };
    case 'under_maintenance': return { text: t('تحت الصيانة', 'Under repair'), tone: 'sand' };
    case 'not_usable': return { text: t('لا يصلح للاستخدام الآن', 'Not fit for use now'), tone: 'danger' };
    default: return { text: t('جاهز', 'Ready'), tone: 'success' };
  }
}

export function managementWords(p: UnitParts, language: StandardLanguage): Words | null {
  const t = (ar: string, en: string) => pick(language, ar, en);
  if (p.management.managed) return { text: t('نديرها', 'We manage it'), tone: 'success' };
  if (p.management.pending) return { text: t('اتفاقية إدارة بانتظار الاعتماد', 'Management agreement awaiting approval'), tone: 'sand' };
  return null;
}

export function marketingWords(p: UnitParts, language: StandardLanguage): string | null {
  const n = p.marketing.campaigns.length;
  if (!n) return null;
  if (language === 'en') return n === 1 ? 'In 1 live campaign' : `In ${n} live campaigns`;
  return n === 1 ? 'في حملة جارية' : n === 2 ? 'في حملتين جاريتين' : n <= 10 ? `في ${n} حملات جارية` : `في ${n} حملة جارية`;
}

/** A refusal from the database, in words the person can act on (W4, W5). */
export function refusalWords(error: unknown, language: StandardLanguage): string {
  const t = (ar: string, en: string) => pick(language, ar, en);
  const message = error instanceof Error ? error.message : String(error ?? '');
  const code = /^([a-z_]+):/.exec(message)?.[1] ?? '';
  const words: Record<string, [string, string]> = {
    sign_in_required: ['سجّل الدخول ثم أعد المحاولة.', 'Sign in, then try again.'],
    permission_required: ['ليست لديك صلاحية لهذا. يمنحها من يدير أدوار مساحة العمل.', 'You do not have permission for this. Whoever manages the workspace roles can give it.'],
    unit_not_found: ['لم نجد هذه الوحدة. ربما حُذفت أو ليست ضمن ما تراه.', 'This unit was not found. It may be deleted or outside what you can see.'],
    stale: ['غيّر أحدٌ عرض هذه الوحدة قبل قليل. أعد فتحها ثم اختر من جديد.', 'Someone just changed this unit’s offers. Reopen it and choose again.'],
    unit_transferred: ['أصبحت الوحدة ملكاً للمشتري، وخياراته تُسجَّل في إدارة الأملاك.', 'The buyer owns this unit now; their choices are recorded in Property Management.'],
    offers_invalid: ['البيع مع المستأجر يحتاج أن تكون الوحدة معروضة للبيع.', 'Selling with the tenant needs the unit offered for sale.'],
    no_property_workspace: ['التأجير والإدارة يحتاجان مساحة عمل إدارة الأملاك، وهي غير مفعّلة.', 'Renting and managing need the Property Management workspace, which is not on.'],
    already_answered: ['أُجيب عن هذا السؤال من قبل.', 'This question was already answered.'],
    not_found: ['لم نجد هذا الإفراغ. ربما ليس ضمن ما تراه.', 'This transfer was not found. It may be outside what you can see.'],
    buyer_needs_pm_confirmation: ['رقم جوال المشتري مسجّل لشخص آخر في إدارة الأملاك، ويلزم أن تؤكد إدارة الأملاك أولاً من هو المشتري.', 'The buyer’s phone belongs to another person in Property Management. Property Management confirms who the buyer is first.'],
    unit_blocked: ['الوحدة موقوفة في المشاريع والوحدات، وتنتظر عروضها حتى يُفك إيقافها.', 'This unit is blocked in Projects & Inventory; its offers wait until it is released.'],
  };
  const hit = words[code];
  if (hit) return t(hit[0], hit[1]);
  return t('لم يُحفظ شيء. تحقق من الاتصال ثم أعد المحاولة.', 'Nothing was saved. Check the connection and try again.');
}
