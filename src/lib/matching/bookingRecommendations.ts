import type { AppRecord } from '@/types';
import type { UnitView } from '@/lib/projects/unitView';
import type { MatchRequirementsInput } from './requirements';
import { matchingUnits } from './unitScore';
import { bookingLocationFit, ids, type BookingGeography, type LocationFit } from './bookingGeography';

export interface BookingRecommendation {
  project: AppRecord;
  bestUnit: UnitView;
  matchingUnitCount: number;
  locationFit: LocationFit;
  amenitiesToConfirm: string[];
}
export interface BookingRecommendationInput {
  /** Caller must pass view-scoped projects and units, never raw store lists. */
  projects: AppRecord[];
  units: UnitView[];
  requirements: MatchRequirementsInput;
  location?: unknown;
  locationItems?: unknown;
  geography: BookingGeography;
}
const normalize = (s: string) => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[\s_-]+/g, '');

export function hasBookingCriteria(req: MatchRequirementsInput, location?: unknown, items?: unknown): boolean {
  return Object.entries(req).some(([k, v]) => k !== 'constraints' && hasValue(v)) || hasValue(location) || hasValue(items);
}

/** Whether the client asked for anything about the unit itself. A place alone says nothing about which unit suits them. */
export function hasUnitCriteria(req: MatchRequirementsInput): boolean {
  return !!(req.property_type || req.property_types?.length || req.amenities?.length || req.required_amenities?.length)
    || [req.budget_min, req.budget_max, req.area_min, req.area_max, req.bedrooms, req.max_unit_age].some(v => v != null);
}

const hasValue = (v: unknown): boolean => v != null && v !== '' && (Array.isArray(v) ? v.some(hasValue) : typeof v === 'object' ? Object.values(v as object).some(hasValue) : true);
/** Whether the client asked for a place at all: without one no project is inside or outside it. */
export function hasPlaceCriteria(req: MatchRequirementsInput, location?: unknown, items?: unknown): boolean {
  return [req.zone, req.city, req.cities, req.district, req.districts, req.district_ids, location, items].some(hasValue);
}

/** One project's free units that meet the request, best first: what the suggestions offer and what «suits the client» means. */
export function bookingUnitFits(project: AppRecord, projectUnits: UnitView[], req: MatchRequirementsInput): Array<{ unit: UnitView; amenitiesToConfirm: string[] }> {
  const fits = matchingUnits(projectUnits, req).flatMap(unit => {
    if (req.max_unit_age != null) {
      const raw = unit.raw.data.unit_age ?? project.data.unit_age;
      const age = raw != null && raw !== '' ? Number(raw) : NaN;
      if (!Number.isFinite(age) || age < 0 || age > req.max_unit_age) return [];
    }
    const have = [...ids(unit.raw.data.preferred_amenities), ...unit.components.map(c => c.value)].map(normalize);
    const missing = (wanted: string[]) => wanted.filter(a => !have.includes(normalize(a)));
    // A project brochure's general amenity list is not proof for each unit.
    const required = req.required_amenities?.length ? req.required_amenities : req.constraints?.amenities?.mode === 'hard' ? req.amenities ?? [] : [];
    if (missing(required).length) return [];
    return [{ unit, amenitiesToConfirm: missing(req.amenities ?? []) }];
  });
  return fits.sort((a, b) => a.amenitiesToConfirm.length - b.amenitiesToConfirm.length ||
    (a.unit.totalPrice ?? Infinity) - (b.unit.totalPrice ?? Infinity) || a.unit.id.localeCompare(b.unit.id));
}

/** Pure matching, no network, AI or rollup-only guesses. Every offered unit
 * satisfies budget ceiling, minimum bedrooms, type and area in the shared
 * unit matcher. Preferences update this result before the client's autosave. */
export function recommendBookingProjects(input: BookingRecommendationInput): BookingRecommendation[] {
  const { requirements: req, units, geography, location, locationItems } = input;
  if (!hasBookingCriteria(req, location, locationItems)) return [];
  const results: BookingRecommendation[] = [];
  for (const project of input.projects) {
    if (['sold', 'sold_out', 'blocked', 'archived', 'cancelled'].includes(String(project.data.project_status ?? project.data.status))) continue;
    const locationFit = bookingLocationFit(project, req, location, locationItems, geography);
    if (locationFit === 'excluded') continue;
    const fits = bookingUnitFits(project, units.filter(u => u.projectId === project.id), req);
    if (fits.length) results.push({ project, bestUnit: fits[0]!.unit, matchingUnitCount: fits.length, locationFit, amenitiesToConfirm: fits[0]!.amenitiesToConfirm });
  }
  return results.sort((a, b) => Number(a.locationFit === 'unverified') - Number(b.locationFit === 'unverified') ||
    a.amenitiesToConfirm.length - b.amenitiesToConfirm.length ||
    (a.bestUnit.totalPrice ?? Infinity) - (b.bestUnit.totalPrice ?? Infinity) || a.project.id.localeCompare(b.project.id));
}
