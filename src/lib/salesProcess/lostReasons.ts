import type { ClientStageValue } from './arabicEnums.generated';
import type { ClientUpdatePreview, SalesProcessConfig } from './types';

/**
 * Reasons that mean "wants to buy, the offer didn't fit". The database has the same list in
 * app_private.client_wants_to_buy; lostReasons.test.ts keeps them equal. To add a reason, change both.
 * A reason a company added itself does not count until it is added here.
 */
export const WANTS_TO_BUY_REASONS = ['price', 'location', 'unit_not_suitable', 'timing_issue', 'financing_issue'] as const;

/** The stage an outcome sets: the recorded loss reason can choose another one. */
export function stageForReason(preview: ClientUpdatePreview | undefined, reason: unknown): ClientStageValue | undefined {
  return (typeof reason === 'string' && preview?.stage_by_lost_reason?.[reason]) || preview?.stage;
}

/** Every stage an outcome can set, its usual one first. */
export function stagesOf(preview: ClientUpdatePreview | undefined): ClientStageValue[] {
  if (!preview?.stage) return [];
  return [...new Set([preview.stage, ...Object.values(preview.stage_by_lost_reason ?? {})])];
}

/** The stage in words: "Lost", or "Lost or Not qualified, by reason" when the loss reason decides. */
export function stageWords(catalog: Pick<SalesProcessConfig, 'stages'>, preview: ClientUpdatePreview | undefined, lang: 'ar' | 'en'): string {
  const names = stagesOf(preview).map((value) => {
    const stage = catalog.stages.find((s) => s.value === value);
    return stage ? (lang === 'ar' ? stage.label_ar : stage.label_en) : value;
  });
  if (names.length < 2) return names[0] ?? '';
  return lang === 'ar' ? `${names.join(' أو ')} حسب السبب` : `${names.join(' or ')}, by reason`;
}

type WantsToBuyReason = (typeof WANTS_TO_BUY_REASONS)[number];

/** What stopped them, as a person would say it: a full sentence for the client's page, a few words for a list. */
const STOPPED_BY: Record<WantsToBuyReason, Record<'line' | 'short', { ar: string; en: string }>> = {
  price: { line: { ar: 'رفض بسبب السعر', en: 'Said no because of the price' }, short: { ar: 'رفض السعر', en: 'refused: price' } },
  location: { line: { ar: 'رفض لأن الموقع لا يناسبه', en: 'Said no because of the location' }, short: { ar: 'الموقع لا يناسبه', en: 'wrong location' } },
  unit_not_suitable: { line: { ar: 'رفض لأن الوحدة لا تناسبه', en: 'Said no because the unit did not suit them' }, short: { ar: 'الوحدة لا تناسبه', en: 'unit didn’t fit' } },
  timing_issue: { line: { ar: 'رفض لأن التوقيت لا يناسبه', en: 'Said no because the timing was not right' }, short: { ar: 'التوقيت لا يناسبه', en: 'bad timing' } },
  financing_issue: { line: { ar: 'لم يكمل بسبب مشكلة في التمويل', en: 'Stopped because of a financing problem' }, short: { ar: 'مشكلة في التمويل', en: 'financing problem' } },
};

/**
 * Why a lost client who still wants to buy said no, or null for anyone else: the same rule as
 * app_private.client_wants_to_buy (lost, not retired, one of the reasons above).
 */
export function wantsToBuyReason(client: { stage: string | null; lostReason: string | null; isRetired: boolean }): WantsToBuyReason | null {
  if (client.stage !== 'خاسر' || client.isRetired) return null;
  return WANTS_TO_BUY_REASONS.find((reason) => reason === client.lostReason) ?? null;
}

/** «يريد الشراء. رفض بسبب السعر» / "Wants to buy. Said no because of the price". */
export function wantsToBuyLine(reason: WantsToBuyReason, lang: 'ar' | 'en'): string {
  return `${lang === 'ar' ? 'يريد الشراء' : 'Wants to buy'}. ${STOPPED_BY[reason].line[lang]}`;
}

/** The same for a list, always one line: «يريد الشراء · رفض السعر» / "Wants to buy · refused: price". */
export function wantsToBuyShort(reason: WantsToBuyReason, lang: 'ar' | 'en'): string {
  return `${lang === 'ar' ? 'يريد الشراء' : 'Wants to buy'} · ${STOPPED_BY[reason].short[lang]}`;
}

/** A loss reason's key in words, where the company's own list has no label for it. */
export function lostReasonWords(value: string, lang: 'ar' | 'en'): string {
  const words = STOPPED_BY[value as WantsToBuyReason]?.short[lang] ?? value.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
