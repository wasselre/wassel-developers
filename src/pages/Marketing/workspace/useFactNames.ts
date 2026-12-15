import { useMemo } from 'react';
import { useAppStore } from '@/stores/appStore';
import { placeName, projectOptionLabel } from '@/lib/projects/factWords';
import type { AppModel, AppRecord } from '@/types';
import type { FactNames } from './facts';

/**
 * The names a marketing screen gives a project's facts: each status and unit type by the label of the project's own
 * field (the company's projects model), and places by their city and district names. A value nothing names stays
 * for factValue to word (src/lib/projects/factWords.ts); an id is never shown.
 */
export function useFactNames(): FactNames {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  return useMemo(() => factNamesFrom(models, records), [models, records]);
}

/** The names, from the app's models and records (the hook's work, apart for tests). */
export function factNamesFrom(models: AppModel[], records: Record<string, AppRecord[]>): FactNames {
  return {
    option: (key, value, ar) => projectOptionLabel(models, key, value, ar),
    place: (model, id, ar) => placeName(models, records, model, id, ar),
  };
}
