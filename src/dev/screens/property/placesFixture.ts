/**
 * A few reference places for the local preview of a building's location (app_pm_places / app_pm_place_at). Public
 * geography only, in the shape the functions answer; the real list is the company's geography (docs/geography.md).
 */
import { realPlaceAt, realPlaces } from './realGeography';
type Row = Record<string, unknown>;
const SA = { id: 'd15a0003-0000-4000-8000-000000000001', name_ar: 'السعودية', name_en: 'Saudi Arabia' };
const AE = { id: 'd15a0003-0000-4000-8000-000000000002', name_ar: 'الإمارات', name_en: 'United Arab Emirates' };
const RIYADH_REGION = { id: 'r-riyadh', name_ar: 'منطقة الرياض', name_en: 'Riyadh Region', parent: SA.id };
const EASTERN = { id: 'r-eastern', name_ar: 'المنطقة الشرقية', name_en: 'Eastern Province', parent: SA.id };
const DUBAI_E = { id: 'r-dubai', name_ar: 'دبي', name_en: 'Dubai', parent: AE.id };
const RIYADH = { id: 'c-riyadh', name_ar: 'الرياض', name_en: 'Riyadh', parent: RIYADH_REGION.id };
const DAMMAM = { id: 'c-dammam', name_ar: 'الدمام', name_en: 'Dammam', parent: EASTERN.id };
const DUBAI = { id: 'c-dubai', name_ar: 'دبي', name_en: 'Dubai', parent: DUBAI_E.id };
const DISTRICTS = [
  { id: 'd-malqa', name_ar: 'حي الملقا', name_en: 'Al Malqa', parent: RIYADH.id, lat: 24.8125, lng: 46.6105 },
  { id: 'd-yasmin', name_ar: 'حي الياسمين', name_en: 'Al Yasmin', parent: RIYADH.id, lat: 24.8231, lng: 46.6413 },
  { id: 'd-olaya', name_ar: 'حي العليا', name_en: 'Al Olaya', parent: RIYADH.id, lat: 24.6957, lng: 46.6847 },
  { id: 'd-narjis', name_ar: 'حي النرجس', name_en: 'An Narjis', parent: RIYADH.id, lat: 24.8484, lng: 46.6633 },
  { id: 'd-faisaliyah', name_ar: 'حي الفيصلية', name_en: 'Al Faisaliyah', parent: DAMMAM.id, lat: 26.4206, lng: 50.0571 },
  { id: 'd-marina', name_ar: 'دبي مارينا', name_en: 'Dubai Marina', parent: DUBAI.id, lat: 25.0805, lng: 55.1403 },
];
const LANDMARKS = [
  { id: 'l-kfr', kind: 'road', name_ar: 'طريق الملك فهد', name_en: 'King Fahd Road', lat: 24.7116, lng: 46.6744, district: 'd-olaya' },
  { id: 'l-kingdom', kind: 'landmark', name_ar: 'برج المملكة', name_en: 'Kingdom Centre', lat: 24.7113, lng: 46.6744, district: 'd-olaya' },
  { id: 'l-north', kind: 'road', name_ar: 'طريق أنس بن مالك', name_en: 'Anas Ibn Malik Road', lat: 24.8146, lng: 46.6271, district: 'd-malqa' },
];
const LEVEL: Record<string, Row[]> = { country: [SA, AE], region: [RIYADH_REGION, EASTERN, DUBAI_E], city: [RIYADH, DAMMAM, DUBAI], district: DISTRICTS };
const byId = (id: string) => [SA, AE, RIYADH_REGION, EASTERN, DUBAI_E, RIYADH, DAMMAM, DUBAI, ...DISTRICTS].find((row) => row.id === id) as Row | undefined;
const short = (row: Row | undefined) => row ? { id: row.id, name_ar: row.name_ar, name_en: row.name_en } : null;
/** The chain above a district: {country, region, city, district}. */
function chain(districtId: string): Row {
  const district = byId(districtId), city = byId(String(district?.parent ?? '')), region = byId(String(city?.parent ?? '')), country = byId(String(region?.parent ?? ''));
  return { country: short(country), region: short(region), city: short(city), district: short(district) };
}
const words = (value: string) => value.toLowerCase().replace(/^ال|\s+ال/g, ' ').trim();
/** ?map=live, ?geo=real or the workspace preview: the real bundle; otherwise the small sample the rendered checks use. */
/** The whole-workspace preview (Saad's hand review) sets window.pmRealGeography: real places there by default. */
const real = () => typeof window !== 'undefined' && ((window as unknown as { pmRealGeography?: boolean }).pmRealGeography === true || /[?&](map=live|geo=real)(&|$)/.test(window.location.search));
export async function previewPlaces(filters: { level?: string; parent?: string; search?: string }): Promise<{ rows: Row[] }> {
  if (real()) return realPlaces(filters);
  if (filters.search) {
    const q = words(filters.search);
    const hit = (row: Row) => words(String(row.name_ar)).includes(q) || words(String(row.name_en)).includes(q);
    const districts = DISTRICTS.filter(hit).map((d) => { const c = chain(d.id); return { kind: 'district', id: d.id, name_ar: d.name_ar, name_en: d.name_en, lat: d.lat, lng: d.lng, note_ar: [(c.city as Row).name_ar, (c.region as Row).name_ar].join('، '), note_en: [(c.city as Row).name_en, (c.region as Row).name_en].join(', ') }; });
    const marks = LANDMARKS.filter(hit).map((l) => { const c = chain(l.district); return { kind: l.kind, id: l.id, name_ar: l.name_ar, name_en: l.name_en, lat: l.lat, lng: l.lng, note_ar: [(c.district as Row).name_ar, (c.city as Row).name_ar].join('، '), note_en: [(c.district as Row).name_en, (c.city as Row).name_en].join(', ') }; });
    return { rows: [...districts, ...marks] };
  }
  const rows = (LEVEL[filters.level ?? 'country'] ?? []).filter((row) => !filters.parent || row.parent === filters.parent);
  return { rows: rows.map((row) => ({ id: row.id, name_ar: row.name_ar, name_en: row.name_en, ...('lat' in row ? { lat: row.lat, lng: row.lng } : {}) })) };
}
export async function previewPlaceAt(lat: number, lng: number): Promise<Row> {
  if (real()) return realPlaceAt(lat, lng);
  const nearest = [...DISTRICTS].sort((a, b) => Math.hypot(a.lat - lat, a.lng - lng) - Math.hypot(b.lat - lat, b.lng - lng))[0]!;
  const near = [...LANDMARKS].sort((a, b) => Math.hypot(a.lat - lat, a.lng - lng) - Math.hypot(b.lat - lat, b.lng - lng))[0]!;
  return { ...chain(nearest.id), near: Math.hypot(near.lat - lat, near.lng - lng) < 0.02 ? { name_ar: near.name_ar, name_en: near.name_en } : null };
}
