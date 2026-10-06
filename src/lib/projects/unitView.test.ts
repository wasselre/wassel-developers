import { describe, expect, it } from 'vitest';
import type { AppModel, AppRecord } from '@/types';
import { resolveUnitView, unitLevelCounts, unitOccupiesLevel } from './unitView';

const options = [
  { id: 'ground', value: 'ارضي', label_ar: 'أرضي', label_en: 'Ground' },
  { id: 'first', value: 'اول', label_ar: 'أول', label_en: '1st' },
  { id: 'annex', value: 'ملحق', label_ar: 'ملحق', label_en: 'Annex' },
];
const model = {
  id: 'units', name: 'units', schema: { sections: [{ id: 'layout', fields: [
    { id: 'floor', name: 'floor', type: 'dropdown', options },
    { id: 'levels', name: 'unit_levels', type: 'multiselect', options },
    { id: 'components', name: 'unit_components', type: 'multiselect', options: [
      { id: 'wash', value: 'مغاسل', label_ar: 'مغاسل', label_en: 'Washbasins' },
      { id: 'stairs', value: 'درج', label_ar: 'درج', label_en: 'Staircase' },
    ] },
  ] }] },
} as AppModel;
const resolve = (data: Record<string, unknown>) => resolveUnitView(
  { models: [model], records: {} },
  { id: 'unit', model_id: 'units', data, created_at: '2026-10-06' } as AppRecord,
);

describe('occupied unit levels', () => {
  it('shows both levels, filters by either, and does not guess from legacy floor', () => {
    const unit = resolve({ floor: 'ارضي', unit_levels: ['اول', 'ملحق'] });
    expect(unit.floor?.label_ar).toBe('أول + ملحق');
    expect(unit.floor?.label_en).toBe('1st + Annex');
    expect(unitOccupiesLevel(unit, 'اول')).toBe(true);
    expect(unitOccupiesLevel(unit, 'ملحق')).toBe(true);
    expect(unitOccupiesLevel(unit, 'ارضي')).toBe(false);
  });
  it('retains single-floor behavior for existing and empty-level records', () => {
    for (const unit_levels of [undefined, [], null]) {
      const unit = resolve({ floor: 'ارضي', unit_levels });
      expect(unit.floor?.label_en).toBe('Ground');
      expect(unit.levels.map(level => level.value)).toEqual(['ارضي']);
    }
  });
  it('counts each unit once per occupied level despite repeated source values', () => {
    const units = [resolve({ unit_levels: ['ارضي', 'اول', 'اول'] }), resolve({ floor: 'اول' })];
    expect(units).toHaveLength(2);
    expect([...unitLevelCounts(units)]).toEqual([['ارضي', 1], ['اول', 2]]);
  });
  it('does not invent absent levels and retains unknown source labels', () => {
    expect(resolve({}).floor).toBeNull();
    expect(resolve({}).levels).toEqual([]);
    expect(resolve({ unit_levels: ['ميزانين'] }).floor?.label_ar).toBe('ميزانين');
  });
  it('keeps commercial and registered areas separate', () => {
    const unit = resolve({ unit_area: 260, total_area: 314, private_area: 54,
      registered_unit_area: 237.65, registered_private_area: 93.95,
      ownership_land_share_percent: 7.614, total_price: 2450000 });
    expect(unit.area).toBe(260);
    expect(unit.privateArea).toBe(54);
    expect(unit.totalArea).toBe(314);
    expect(unit.pricePerM2).toBe(Math.round(2450000 / 260));
  });
  it('shares explicit component quantities with drawer, PDF, comparison and AI labels', () => {
    const unit = resolve({ unit_components: ['درج'], unit_component_counts: [{component:'مغاسل',quantity:2}] });
    expect(unit.components.map(component=>component.label_en)).toEqual(['Staircase','Washbasins × 2']);
    expect(unit.components.map(component=>component.label_ar)).toEqual(['درج','مغاسل × 2']);
    expect(unit.components.map(component=>component.value)).toEqual(['درج','مغاسل']);
  });
});
