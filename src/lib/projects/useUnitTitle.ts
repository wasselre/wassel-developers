import { useCallback } from 'react';
import { useAppStore } from '@/stores/appStore';
import { unitTitleById } from './unitTitle';

/** The name of a unit by its id («وحدة 105 · مبنى A»); "…" while the units are landing, null when this person has no units. */
export function useUnitTitle(isAr: boolean): (unitId: string | null | undefined) => string | null {
  const units = useAppStore((s) => { const model = s.models.find((m) => m.name === 'units'); return model ? s.records[model.id] : undefined; });
  return useCallback((id) => unitTitleById(units, id, isAr), [units, isAr]);
}
