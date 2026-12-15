import { useMemo } from 'react';
import { useAppStore } from '@/stores/appStore';
import { optionForValue } from '@/lib/optionLabels';
import { pickLocalized } from '@/lib/geo/localizedName';
import { fieldBySlug, geoLocalized, modelByName } from '@/lib/projects/projectView';
import type { FactNames } from './facts';

/**
 * The names a marketing screen gives a project's facts: each status and unit type by the label of the project's own
 * field (the company's projects model), and places by their city and district names. A value nothing names stays
 * for factValue to word; an id is never shown.
 */
export function useFactNames(): FactNames {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  return useMemo<FactNames>(() => {
    const projects = modelByName(models, 'all_projects');
    return {
      option: (key, value, ar) => {
        const field = fieldBySlug(projects, key);
        const opt = field ? optionForValue(field, value) : null;
        if (!opt) return null;
        return ((ar ? opt.label_ar : opt.label_en) || opt.label_ar || opt.label_en || '').trim() || null;
      },
      place: (model, id, ar) => {
        const name = geoLocalized({ models, records }, model, id);
        return name ? (pickLocalized(name, ar) || name.ar).trim() || null : null;
      },
    };
  }, [models, records]);
}
