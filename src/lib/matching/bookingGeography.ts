import type { AppRecord } from '@/types';
import type { MatchRequirementsInput } from './requirements';
import { inZone, relPos, ZONES, type Zone } from '@/lib/market/zones';
import { pointInPolygon } from '../../../api/_lib/geoMatch';

export type LocationFit = 'matched' | 'unverified' | 'excluded';
export interface ZoneOverride { city_id: string; zone: string; district_id: string }
export interface BookingGeography {
  cities: AppRecord[];
  districts: AppRecord[];
  /** null means the authoritative overrides could not be loaded. */
  overrides: ZoneOverride[] | null;
}
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
export const ids = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && !!x.trim());
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
const names = (row: AppRecord | undefined) => [row?.data.name_ar, row?.data.name_en, row?.data.display_name].map(norm).filter(Boolean);
const num = (v: unknown): number | null => v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;

function zoneFit(project: AppRecord, zone: string, geo: BookingGeography): LocationFit {
  if (!ZONES.includes(zone as Zone)) return 'unverified';
  const loc = object(project.data.location);
  const district = geo.districts.find(d => ids(loc.district).includes(d.id));
  if (!district || geo.overrides === null) return 'unverified';
  const cityCode = norm(district.data.city_id);
  const curated = geo.overrides.filter(o => norm(o.city_id) === cityCode && o.zone === zone);
  if (curated.length) return curated.some(o => o.district_id === district.id) ? 'matched' : 'excluded';
  // Same fallback as wassell_city_zone_geometric. Never build a city bounding
  // box from the small project catalogue, or from one lone district.
  if (!cityCode) return 'unverified';
  const cityDistricts = geo.districts.filter(d => norm(d.data.city_id) === cityCode);
  const points = cityDistricts.map(d => ({ id: d.id, lat: num(d.data.centroid_lat), lng: num(d.data.centroid_lng) }))
    .filter((p): p is { id: string; lat: number; lng: number } => p.lat !== null && p.lng !== null);
  const point = points.find(p => p.id === district.id);
  if (!point || points.length < 2) return 'unverified';
  const lat = points.map(p => p.lat), lng = points.map(p => p.lng);
  return inZone(zone as Zone, relPos(point.lat, Math.min(...lat), Math.max(...lat)), relPos(point.lng, Math.min(...lng), Math.max(...lng))) ? 'matched' : 'excluded';
}

/** OR include areas, then subtract exclusions. Unknown geometry never passes
 * as an exact match; known wrong locations are never suggested. */
export function bookingLocationFit(project: AppRecord, req: MatchRequirementsInput, location: unknown, rawItems: unknown, geo: BookingGeography): LocationFit {
  const loc = object(project.data.location), wanted = object(location);
  const projectCities = ids(loc.city), projectDistricts = ids(loc.district);
  let uncertain = false;
  for (const key of ['region', 'city'] as const) {
    const selected = ids(wanted[key]);
    if (!selected.length) continue;
    const actual = ids(loc[key]);
    if (!actual.length) uncertain = true;
    else if (!selected.some(id => actual.includes(id))) return 'excluded';
  }
  const wantedCities = (req.cities?.length ? req.cities : req.city ? [req.city] : []).map(norm);
  if (wantedCities.length && !ids(wanted.city).length) {
    const city = geo.cities.find(c => projectCities.includes(c.id));
    const district = geo.districts.find(d => projectDistricts.includes(d.id));
    const actual = [...names(city), norm(district?.data.city_name_ar), norm(district?.data.city_name_en)].filter(Boolean);
    if (!actual.length) uncertain = true;
    else if (!wantedCities.some(c => actual.includes(c))) return 'excluded';
  }
  const items = Array.isArray(rawItems) ? rawItems.map(object) : [];
  const includes: LocationFit[] = [];
  const excludedDistricts = new Set(items.filter(i => i.kind === 'district' && i.polarity === 'exclude').flatMap(i => ids(i.district_id)));
  const wantedDistricts = (req.district_ids ?? []).filter(id => !excludedDistricts.has(id));
  if (wantedDistricts.length) includes.push(!projectDistricts.length ? 'unverified' : projectDistricts.some(id => wantedDistricts.includes(id)) ? 'matched' : 'excluded');
  else if (req.districts?.length || req.district) {
    const district = geo.districts.find(d => projectDistricts.includes(d.id));
    const actual = names(district);
    const selected = (req.districts?.length ? req.districts : [req.district!]).map(norm);
    includes.push(!actual.length ? 'unverified' : selected.some(n => actual.includes(n)) ? 'matched' : 'excluded');
  }
  const itemFit = (item: Record<string, unknown>): LocationFit => {
    if (item.kind === 'district') return !projectDistricts.length || !ids(item.district_id).length ? 'unverified' : projectDistricts.some(id => ids(item.district_id).includes(id)) ? 'matched' : 'excluded';
    if (item.kind === 'drawn_area') {
      const ring = item.coordinates;
      const lat = num(project.data.latitude), lng = num(project.data.longitude);
      if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !Array.isArray(ring) || ring.length < 4 ||
        !ring.every(p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === 'number' && Number.isFinite(n)) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) ||
        ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) return 'unverified';
      return pointInPolygon(lng, lat, { type: 'Polygon', coordinates: [ring] }) ? 'matched' : 'excluded';
    }
    // Road/landmark rules require verified anchor geometry, which the task's
    // loaded inventory does not carry. Keep them visibly unverified.
    return 'unverified';
  };
  for (const item of items) {
    const fit = itemFit(item);
    if (item.polarity === 'exclude') {
      if (fit === 'matched') return 'excluded';
      if (fit === 'unverified') uncertain = true;
    } else includes.push(fit);
  }
  // Detailed include districts/shapes take precedence over the simple area.
  if (!includes.length && req.zone) includes.push(zoneFit(project, req.zone, geo));
  if (includes.length && !includes.includes('matched')) {
    if (!includes.includes('unverified')) return 'excluded';
    uncertain = true;
  }
  return uncertain ? 'unverified' : 'matched';
}
