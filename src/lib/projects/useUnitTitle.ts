import { useCallback, useMemo } from 'react';
import { useAppStore } from '@/stores/appStore';
import { unitRefSearch, unitRefTitle, unitTitleById, type UnitRef } from './unitTitle';

/** The name of a unit by its id («وحدة 105 · مبنى A»); "…" while the units are landing, null when this person has no units. */
export function useUnitTitle(isAr: boolean): (unitId: string | null | undefined) => string | null {
  const units = useAppStore((s) => { const model = s.models.find((m) => m.name === 'units'); return model ? s.records[model.id] : undefined; });
  return useCallback((id) => unitTitleById(units, id, isAr), [units, isAr]);
}

/** The name of a deal's, an instalment's or a commission's unit, and what search finds it by (unitTitle.ts, UnitRef). */
export function useUnitRefTitle(isAr: boolean): { title: (unit: UnitRef) => string | null; search: (unit: UnitRef) => string } {
  const units = useAppStore((s) => { const model = s.models.find((m) => m.name === 'units'); return model ? s.records[model.id] : undefined; });
  return useMemo(() => ({ title: (unit) => unitRefTitle(units, unit, isAr), search: (unit) => unitRefSearch(units, unit) }), [units, isAr]);
}
