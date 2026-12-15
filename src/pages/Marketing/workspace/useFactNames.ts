import { useMemo } from 'react';
import { useAppStore } from '@/stores/appStore';
import { optionForValue } from '@/lib/optionLabels';
import { pickLocalized } from '@/lib/geo/localizedName';
import { fieldBySlug, geoLocalized, geoName, modelByName } from '@/lib/projects/projectView';
import type { AppModel, AppRecord } from '@/types';
import type { FactNames } from './facts';

/**
 * The names a marketing screen gives a project's facts: each status and unit type by the label of the project's own
 * field (the company's projects model), and places by their city and district names. A value nothing names stays
 * for factValue to word; an id is never shown.
 */
export function useFactNames(): FactNames {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  return useMemo(() => factNamesFrom(models, records), [models, records]);
}

/** The names, from the app's models and records (the hook's work, apart for tests). */
export function factNamesFrom(models: AppModel[], records: Record<string, AppRecord[]>): FactNames {
  const projects = modelByName(models, 'all_projects');
  return {
    option: (key, value, ar) => {
      const field = fieldBySlug(projects, key);
      const opt = field ? optionForValue(field, value) : null;
      if (!opt) return null;
      return ((ar ? opt.label_ar : opt.label_en) || opt.label_ar || opt.label_en || '').trim() || null;
    },
    place: (model, id, ar) => {
      // A place with no English name still has its Arabic one, on either screen (as the project page does).
      const store = { models, records };
      const name = geoLocalized(store, model, id);
      const said = name ? pickLocalized(name, ar) || name.ar : geoName(store, model, id);
      return said?.trim() || null;
    },
  };
}
