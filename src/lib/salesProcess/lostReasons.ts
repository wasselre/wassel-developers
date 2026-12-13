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
