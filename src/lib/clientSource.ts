/**
 * Where a client came from, in one place for every screen and report (Saad, 13 Dec 2026).
 *
 * Three facts stay apart: how the client was added (`creation_source`), the sources that calls, WhatsApp and ads write
 * (`client_sources`), and what the client answered to «كيف عرفت عنا؟» (`heard_about_us`). The rule:
 *   1. an ad made the client: the ad, whatever was answered later;
 *   2. otherwise the answer;
 *   3. no answer, but an ad is recorded on the client: the ad;
 *   4. otherwise not recorded. Nothing is guessed from how the client was added.
 */

/** The answers, in the order they are asked; migration 20261215110000. */
export const HEARD_ABOUT = ['exhibition', 'billboard', 'referral', 'ad', 'broker', 'other'] as const;
export type HeardAbout = (typeof HEARD_ABOUT)[number];

export const HEARD_ABOUT_FIELD = 'heard_about_us';
/** What the rule reads. A list that loads chosen fields only must load these. */
export const CLIENT_SOURCE_FIELDS = [HEARD_ABOUT_FIELD, 'creation_source', 'client_sources', 'original_ad_id', 'original_campaign_id', 'ad_id', 'campaign_id'] as const;

/** `creation_source` of a client an ad made: the sales intake's, and the ad capture's. */
const MADE_BY_AD = new Set(['whatsapp_ad', 'lead_form', 'campaign', 'ad_inbound']);
/** What the ads write in `client_sources`. */
const AD_SOURCES = new Set(['whatsapp_ad', 'lead_form', 'campaign', 'ترويج']);

export interface ClientSource {
  /** The value to count and filter by; null is «غير مسجل». A company's own answer keeps its value. */
  value: string | null;
  /** It comes from a recorded ad, not from what the client said. */
  recordedAd: boolean;
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const list = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === 'string');

/** True when an ad made this client. */
export const madeByAd = (data: Record<string, unknown>) => MADE_BY_AD.has(text(data.creation_source) ?? '');

export function clientSource(data: Record<string, unknown> | null | undefined): ClientSource {
  const d = data ?? {};
  if (madeByAd(d)) return { value: 'ad', recordedAd: true };
  const answer = text(d[HEARD_ABOUT_FIELD]);
  if (answer) return { value: answer, recordedAd: false };
  const adRecorded = ['original_ad_id', 'original_campaign_id', 'ad_id', 'campaign_id'].some((key) => text(d[key]) !== null)
    || list(d.client_sources).some((source) => AD_SOURCES.has(source));
  return { value: adRecorded ? 'ad' : null, recordedAd: adRecorded };
}

const LABELS: Record<HeardAbout, { ar: string; en: string }> = {
  exhibition: { ar: 'معرض', en: 'Exhibition' },
  billboard: { ar: 'لوحة', en: 'Billboard' },
  referral: { ar: 'توصية', en: 'Referral' },
  ad: { ar: 'إعلان', en: 'Ad' },
  broker: { ar: 'وسيط', en: 'Broker' },
  other: { ar: 'غيره', en: 'Other' },
};
export const NOT_RECORDED = { ar: 'غير مسجل', en: 'Not recorded' } as const;

/** The name of a source value; `options` are the company's own for the field, when it has them. */
export function clientSourceLabel(value: string | null, isAr: boolean, options?: { value: string; label_ar: string; label_en: string }[]): string {
  if (!value) return isAr ? NOT_RECORDED.ar : NOT_RECORDED.en;
  const own = options?.find((option) => option.value === value);
  const name = own ? (isAr ? own.label_ar : own.label_en) : LABELS[value as HeardAbout]?.[isAr ? 'ar' : 'en'];
  return name || value;
}
