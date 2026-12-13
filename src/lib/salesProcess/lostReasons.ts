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

/** Why they said no, after «رفض» / "Said no". */
const SAID_NO: Record<WantsToBuyReason, { ar: string; en: string; short: { ar: string; en: string } }> = {
  price: { ar: 'بسبب السعر', en: 'because of the price', short: { ar: 'السعر', en: 'price' } },
  location: { ar: 'بسبب الموقع', en: 'because of the location', short: { ar: 'الموقع', en: 'location' } },
  unit_not_suitable: { ar: 'لأن الوحدة لم تناسبه', en: 'because the unit did not suit them', short: { ar: 'الوحدة', en: 'unit' } },
  timing_issue: { ar: 'بسبب التوقيت', en: 'because of the timing', short: { ar: 'التوقيت', en: 'timing' } },
  financing_issue: { ar: 'بسبب التمويل', en: 'because of financing', short: { ar: 'التمويل', en: 'financing' } },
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
  return lang === 'ar' ? `يريد الشراء. رفض ${SAID_NO[reason].ar}` : `Wants to buy. Said no ${SAID_NO[reason].en}`;
}

/** The same for a list, always one line: «يريد الشراء · رفض السعر» / "Wants to buy · refused: price". */
export function wantsToBuyShort(reason: WantsToBuyReason, lang: 'ar' | 'en'): string {
  return lang === 'ar' ? `يريد الشراء · رفض ${SAID_NO[reason].short.ar}` : `Wants to buy · refused: ${SAID_NO[reason].short.en}`;
}
