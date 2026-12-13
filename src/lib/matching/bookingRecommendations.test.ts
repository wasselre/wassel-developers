import { describe, expect, it } from 'vitest';
import type { AppRecord } from '@/types';
import { SEED_MODELS } from '@/data/seedModels';
import { resolveUnitView } from '@/lib/projects/unitView';
import { draftToMatchRequirements } from './requirements';
import { bookingUnitFits, hasUnitCriteria, recommendBookingProjects, hasBookingCriteria, type BookingRecommendationInput } from './bookingRecommendations';
import { bookingLocationFit, type BookingGeography } from './bookingGeography';

const row = (id: string, data: Record<string, unknown> = {}) => ({ id, data } as AppRecord);
const project = (id = 'project', district = 'north') => row(id, { project_name: id, location: { city: 'riyadh', district }, project_status: 'available' });
const unit = (id = 'unit', data: Record<string, unknown> = {}) => resolveUnitView({ models: SEED_MODELS, records: {} }, row(id, {
  project_id: 'project', unit_status: 'available', unit_type: 'apartment', total_price: 1_200_000, unit_area: 160, bedrooms: 3, ...data,
}));
const geography: BookingGeography = {
  cities: [row('riyadh', { name_ar: 'الرياض', name_en: 'Riyadh' })],
  districts: [row('north', { name_ar: 'الشمال', city_id: '3', city_lookup: 'riyadh', centroid_lat: 25, centroid_lng: 46 }),
    row('east', { name_ar: 'الشرق', city_id: '3', city_lookup: 'riyadh', centroid_lat: 24, centroid_lng: 47 }),
    row('south', { name_ar: 'الجنوب', city_id: '3', city_lookup: 'riyadh', centroid_lat: 23, centroid_lng: 46.5 })],
  overrides: [],
};
const recommend = (extra: Partial<BookingRecommendationInput> = {}) => recommendBookingProjects({
  projects: [project()], units: [unit()], requirements: { budget_max: 1_500_000, bedrooms: 3, property_type: 'شقة' }, geography, ...extra,
});

describe('booking inventory recommendations', () => {
  it('uses real available unit facts and Arabic/English type synonyms', () => {
    expect(recommend()[0]).toMatchObject({ bestUnit: { id: 'unit', totalPrice: 1_200_000 }, matchingUnitCount: 1, locationFit: 'matched' });
    expect(recommend({ requirements: { property_types: ['villa', 'شقة'] } })).toHaveLength(1);
  });
  it.each(['sold', 'reserved', 'under_offer', 'blocked', 'unknown'])('never offers a %s unit', status => {
    expect(recommend({ units: [unit('bad', { unit_status: status })] })).toEqual([]);
  });
  it('lists the units that suit the client in the open project with the same test as the suggestions', () => {
    const req = { budget_max: 1_500_000, bedrooms: 3 };
    const units = [unit('dear', { total_price: 1_400_000 }), unit('cheap', { total_price: 1_100_000 }), unit('sold', { unit_status: 'sold' }), unit('over', { total_price: 1_600_000 })];
    expect(bookingUnitFits(project(), units, req).map(f => f.unit.id)).toEqual(['cheap', 'dear']);
    expect(recommend({ units, requirements: req })[0]).toMatchObject({ bestUnit: { id: 'cheap' }, matchingUnitCount: 2 });
  });
  it('needs a wish about the unit itself: a place alone does not say which unit suits', () => {
    expect(hasUnitCriteria({ zone: 'north', city: 'الرياض', districts: ['الشمال'] })).toBe(false);
    expect(hasUnitCriteria({})).toBe(false);
    expect([{ bedrooms: 3 }, { budget_max: 1 }, { property_types: ['شقة'] }, { max_unit_age: 0 }, { amenities: ['pool'] }].every(hasUnitCriteria)).toBe(true);
  });
  it('ignores rollups when no available unit meets all criteria', () => {
    const p = project(); p.data.inventory_counts = { open: 100, price_range: { min: 100_000, max: 1_000_000 } };
    expect(recommend({ projects: [p], units: [unit('over', { total_price: 1_500_001 })] })).toEqual([]);
    expect(recommend({ projects: [p], units: [] })).toEqual([]);
  });
  it.each([
    { total_price: null }, { unit_type: null }, { bedrooms: null }, { bedrooms: 2 }, { unit_type: 'villa' },
  ])('fails closed on missing or wrong requested facts: %j', data => {
    expect(recommend({ units: [unit('bad', data)] })).toEqual([]);
  });
  it('applies the minimum bedrooms and area bounds', () => {
    expect(recommend({ units: [unit('four', { bedrooms: 4 })] })).toHaveLength(1);
    expect(recommend({ requirements: { area_min: 161 } })).toEqual([]);
    expect(recommend({ requirements: { area_max: 159 } })).toEqual([]);
    expect(recommend({ requirements: { area_max: 160 } })).toHaveLength(1);
  });
  it('never finds a hidden parent or unit outside the supplied permission scope', () => {
    expect(recommend({ projects: [project('other')] })).toEqual([]);
    expect(recommend({ units: [unit('hidden-parent', { project_id: 'hidden' })] })).toEqual([]);
    expect(recommend({ projects: [] })).toEqual([]);
  });
  it('returns one project with its cheapest matching unit, independent of record order', () => {
    const units = [unit('z', { total_price: 1_400_000 }), unit('b'), unit('a')];
    expect(recommend({ units })[0]).toMatchObject({ bestUnit: { id: 'a' }, matchingUnitCount: 3 });
    expect(recommend({ units: [...units].reverse() })[0]?.bestUnit.id).toBe('a');
  });
  it('uses the current draft immediately and does not resurrect cleared saved preferences', () => {
    const req = (prefDraft: Record<string, unknown>) => draftToMatchRequirements({ clientsModel: null, prefDraft, savedClientData: null });
    expect(recommend({ requirements: req({ budget: { max: 1_100_000 } }) })).toEqual([]);
    expect(recommend({ requirements: req({ budget: {} }) })).toEqual([]); // no criteria
    expect(recommend({ requirements: req({ preferred_bedrooms: { min: 3 } }) })).toHaveLength(1);
  });
  it('updates results when availability or pricing changes', () => {
    expect(recommend()).toHaveLength(1);
    expect(recommend({ units: [unit('unit', { unit_status: 'sold' })] })).toEqual([]);
    expect(recommend({ units: [unit('unit', { total_price: 2_000_000 })] })).toEqual([]);
  });
  it('does not promote a sold-out project based on stale available units', () => {
    const p = project(); p.data.project_status = 'sold_out';
    expect(recommend({ projects: [p] })).toEqual([]);
  });
  it('enforces requested maximum age without assuming a ready building is new', () => {
    expect(recommend({ requirements: { max_unit_age: 0 } })).toEqual([]);
    expect(recommend({ units: [unit('new', { unit_age: 0 })], requirements: { max_unit_age: 0 } })).toHaveLength(1);
    expect(recommend({ units: [unit('old', { unit_age: 3 })], requirements: { max_unit_age: 2 } })).toEqual([]);
  });
  it('requires unit evidence for mandatory amenities and discloses missing optional ones', () => {
    const p = project(); p.data.preferred_amenities = ['مصعد'];
    expect(recommend({ projects: [p], requirements: { required_amenities: ['مصعد'] } })).toEqual([]);
    expect(recommend({ units: [unit('yes', { preferred_amenities: ['مصعد'] })], requirements: { required_amenities: ['مصعد'] } })).toHaveLength(1);
    expect(recommend({ requirements: { amenities: ['مصعد'] } })[0]?.amenitiesToConfirm).toEqual(['مصعد']);
  });
  it('does not treat an empty preference or strictness settings alone as criteria', () => {
    expect(hasBookingCriteria({ constraints: { budget: { mode: 'hard' } } }, { city: [] }, [])).toBe(false);
    expect(hasBookingCriteria({}, { city: ['riyadh'] }, [])).toBe(true);
  });
});

describe('booking geography', () => {
  const fit = (req = {}, location: unknown = {}, items: unknown = [], p = project(), geo = geography) => bookingLocationFit(p, req, location, items, geo);
  it.each([['north', 'north'], ['south', 'south'], ['east', 'east'], ['west', 'north']])('uses the existing %s geometric zone bands', (zone, district) => {
    expect(fit({ city: 'Riyadh', zone }, {}, [], project('project', district))).toBe('matched');
  });
  it('honors curated membership before centroid bands', () => {
    const curated = { ...geography, overrides: [{ city_id: '3', zone: 'north', district_id: 'south' }] };
    expect(fit({ zone: 'north' }, {}, [], project(), curated)).toBe('excluded');
    expect(fit({ zone: 'north' }, {}, [], project('project', 'south'), curated)).toBe('matched');
  });
  it('marks a failed override read or lone/missing centroid as unverified', () => {
    expect(fit({ zone: 'north' }, {}, [], project(), { ...geography, overrides: null })).toBe('unverified');
    expect(fit({ zone: 'north' }, {}, [], project(), { ...geography, districts: [geography.districts[0]!] })).toBe('unverified');
    expect(fit({ zone: 'north' }, {}, [], project(), { ...geography, districts: [row('north', { city_lookup: 'riyadh' })] })).toBe('unverified');
  });
  it('does not mix same-named districts or cities when authoritative IDs are supplied', () => {
    expect(fit({ district_ids: ['elsewhere'] })).toBe('excluded');
    expect(fit({}, { city: ['jeddah'] })).toBe('excluded');
  });
  it('combines detailed includes with OR, takes precedence over cardinal area, and subtracts excludes', () => {
    const include = { kind: 'district', district_id: 'north', polarity: 'include' };
    expect(fit({ zone: 'south', district_ids: ['north', 'east'] }, {}, [include])).toBe('matched');
    expect(fit({}, {}, [include, { kind: 'district', district_id: 'east' }])).toBe('matched');
    expect(fit({}, {}, [include, { ...include, polarity: 'exclude' }])).toBe('excluded');
  });
  it('tests drawn areas against project pins without inventing pins from district centroids', () => {
    const shape = { kind: 'drawn_area', coordinates: [[46, 24], [47, 24], [47, 25], [46, 25], [46, 24]] };
    const p = project();
    expect(fit({}, {}, [shape], p)).toBe('unverified');
    p.data.latitude = 24.5; p.data.longitude = 46.5;
    expect(fit({}, {}, [shape], p)).toBe('matched');
    expect(fit({}, {}, [{ ...shape, polarity: 'exclude' }], p)).toBe('excluded');
    expect(fit({}, {}, [{ ...shape, coordinates: [[46, 24]] }], p)).toBe('unverified');
    p.data.longitude = 48;
    expect(fit({}, {}, [shape], p)).toBe('excluded');
  });
  it('marks unsupported road/landmark rules as requiring confirmation', () => {
    expect(fit({}, {}, [{ kind: 'element_rule', conditions: [{ rule: 'north_of', element_id: 'road' }] }])).toBe('unverified');
    expect(fit({}, {}, [{ kind: 'element_rule', polarity: 'exclude', conditions: [] }])).toBe('unverified');
  });
  it('ranks confirmed geographic matches ahead of cheaper unverified locations', () => {
    const unknown = row('unknown', { location: { city: 'riyadh' } });
    const results = recommend({ projects: [unknown, project()], units: [unit(), unit('cheap', { project_id: 'unknown', total_price: 1_000_000 })], requirements: { zone: 'north' } });
    expect(results.map(r => [r.project.id, r.locationFit])).toEqual([['project', 'matched'], ['unknown', 'unverified']]);
  });
});
