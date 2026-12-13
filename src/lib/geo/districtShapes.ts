/**
 * The districts of a city with their names, for a map that draws its own names (the Esri basemap carries none). Same
 * read as the district picker: app function wassell_city_district_shapes, open to whoever may view geography.
 */
import { supabase } from '@/lib/supabase';
import { toEnglishDisplay } from '@/lib/geo/localizedName';
import { geometryExtent, type LabelCandidate } from './labelDeclutter';

export interface DistrictShapeRow { district_id: string; name: string; name_en?: string | null; geojson: unknown }
type Source = (cityId: string) => Promise<DistrictShapeRow[]>;

const fromDatabase: Source = async (cityId) => {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('wassell_city_district_shapes', { p_city_id: cityId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as DistrictShapeRow[]) : [];
};
let source = fromDatabase;
/** The local preview has no database: it gives its own names. */
export function setDistrictShapeSource(next: Source) { source = next; cache.clear(); }

const cache = new Map<string, Promise<DistrictShapeRow[]>>();
/** One read per city and visit; a failed read is asked again next time. */
function shapes(cityId: string) {
  const known = cache.get(cityId);
  if (known) return known;
  const read = source(cityId).catch((error: unknown) => { cache.delete(cityId); throw error; });
  cache.set(cityId, read);
  return read;
}

export async function districtNames(cityIds: string[], isAr: boolean): Promise<LabelCandidate[]> {
  const lists = await Promise.all(cityIds.map(shapes));
  return lists.flat().flatMap((row) => {
    const at = geometryExtent(row.geojson);
    const text = (isAr ? row.name : toEnglishDisplay(row.name_en || row.name)).trim();
    return at && text ? [{ id: row.district_id, text, ...at }] : [];
  });
}
