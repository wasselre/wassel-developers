/**
 * The company's real reference geography in the local preview (?map=live or ?geo=real), read from the bundle the fleet
 * loads into every company (data/geography, docs/geography.md). It answers like app_pm_places / app_pm_place_at:
 * levels under their parent, a search of districts, cities, roads and landmarks, and the district whose outline holds a
 * pin (the database uses district_for_point over the same outlines). Loaded once, on first use (about 10 MB).
 */
type Row = Record<string, unknown>;
type Ring = number[][];
interface Outline { district: string; box: [number, number, number, number]; polygons: Ring[][]; area: number }

async function readBundle(name: string): Promise<Row[]> {
  const response = await fetch(`/data/geography/${name}.ndjson.gz`);
  if (!response.ok) throw new Error(`The geography file ${name} could not be read.`);
  // The dev server may send the file already unzipped (Content-Encoding: gzip); unzip only when it is still gzip.
  const bytes = new Uint8Array(await response.arrayBuffer());
  const zipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = zipped ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(bytes);
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row);
}

let loading: Promise<{ countries: Row[]; regions: Row[]; cities: Row[]; districts: Row[]; outlines: Outline[]; elements: Row[] }> | null = null;
function load() {
  loading ??= (async () => {
    const [countries, regions, cities, districts, boundaries, elements] = await Promise.all(
      ['countries', 'regions', 'cities', 'districts', 'district_boundaries', 'geo_elements'].map(readBundle));
    const outlines: Outline[] = [];
    for (const b of boundaries!) {
      const geom = b.geom as { type: string; coordinates: unknown } | null;
      if (!geom || b.is_active === false) continue;
      const polygons = (geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : []) as Ring[][];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const polygon of polygons) for (const [x, y] of polygon[0] ?? []) { minX = Math.min(minX, x!); maxX = Math.max(maxX, x!); minY = Math.min(minY, y!); maxY = Math.max(maxY, y!); }
      outlines.push({ district: String(b.district_record_id), box: [minX, minY, maxX, maxY], polygons, area: (maxX - minX) * (maxY - minY) });
    }
    return { countries: countries!, regions: regions!, cities: cities!, districts: districts!, outlines, elements: elements!.filter((e) => e.is_active !== false && e.latitude != null) };
  })();
  return loading;
}

function inRing(x: number, y: number, ring: Ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi! > y) !== (yj! > y) && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}
const inPolygon = (x: number, y: number, polygon: Ring[]) => inRing(x, y, polygon[0] ?? []) && !polygon.slice(1).some((hole) => inRing(x, y, hole));
const plain = (value: unknown) => String(value ?? '').toLowerCase().normalize('NFKC').replace(/[ً-ٰٟ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/(^|\s)ال/g, '$1').replace(/^حي\s+/, '').replace(/(^|\s)al[-\s]+/g, '$1').replace(/['’`-]/g, '').replace(/ee|ii|ie/g, 'i').replace(/oo|ou/g, 'u').replace(/aa/g, 'a').replace(/(a|e)h(\s|$)/g, 'a$2').trim();
const short = (row: Row | undefined, name = (r: Row) => [r.name_ar, r.name_en]) => row ? { id: row.id, name_ar: name(row)[0], name_en: name(row)[1] } : null;
const metres = (a: number, b: number, c: number, d: number) => { const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r; return Math.sqrt(x * x + y * y) * 6371000; };

export async function realPlaces(filters: { level?: string; parent?: string; search?: string }): Promise<{ rows: Row[] }> {
  const g = await load();
  const pick = (r: Row) => ({ id: r.id, name_ar: r.name_ar, name_en: r.name_en });
  if (filters.search) {
    const q = plain(filters.search);
    if (q.length < 2) return { rows: [] };
    const hit = (...values: unknown[]) => values.some((v) => plain(v).includes(q));
    // As app_pm_places: the bigger city (more districts) first, so a common name does not cut off Riyadh's.
    const size = new Map<unknown, number>();
    for (const d of g.districts) size.set(d.city_lookup, (size.get(d.city_lookup) ?? 0) + 1);
    // The company's main country first (the one with the most districts), as app_pm_places.
    const countryOf = new Map(g.regions.map((r) => [r.id, r.country_lookup]));
    const countrySize = new Map<unknown, number>();
    for (const d of g.districts) { const c = countryOf.get(d.region_lookup); countrySize.set(c, (countrySize.get(c) ?? 0) + 1); }
    const inCountry = (d: Row) => countrySize.get(countryOf.get(d.region_lookup)) ?? 0;
    // As app_pm_places: only the name exactly as typed comes first (not a loose spelling match), then the bigger city.
    const typed = filters.search.trim();
    const exact = (d: Row) => d.name_ar === typed || d.display_name === typed || String(d.name_en ?? '').toLowerCase() === typed.toLowerCase() ? 1 : 0;
    const districts = g.districts.filter((d) => d.is_active !== false && d.centroid_lat != null && hit(d.name_ar, d.name_en, d.display_name))
      .sort((a, b) => exact(b) - exact(a) || inCountry(b) - inCountry(a) || (size.get(b.city_lookup) ?? 0) - (size.get(a.city_lookup) ?? 0)).slice(0, 10)
      .map((d) => ({ kind: 'district', ...pick(d), lat: d.centroid_lat, lng: d.centroid_lng, note_ar: [d.city_name_ar, d.region_name_ar].filter(Boolean).join('، '), note_en: [d.city_name_en, d.region_name_en].filter(Boolean).join(', ') }));
    const cities = g.cities.filter((c) => c.is_active !== false && hit(c.name_ar, c.name_en)).slice(0, 3).map((c) => {
      const inside = g.districts.filter((d) => d.city_lookup === c.id && d.centroid_lat != null);
      const avg = (k: string) => inside.length ? inside.reduce((s, d) => s + Number(d[k]), 0) / inside.length : null;
      return { kind: 'city', ...pick(c), lat: avg('centroid_lat'), lng: avg('centroid_lng'), note_ar: c.region_name_ar, note_en: c.region_name_en };
    }).filter((c) => c.lat != null);
    // A landmark keeps its city as typed (usually English); show the city's name in the screen's language.
    const cityNote = (name: unknown) => { const c = g.cities.find((x) => plain(x.name_en) === plain(name) || plain(x.name_ar) === plain(name)); return { note_ar: c?.name_ar ?? name, note_en: c?.name_en ?? name }; };
    const marks = g.elements.filter((e) => e.is_searchable !== false && hit(e.name_ar, e.name_en, e.display_name)).slice(0, 6)
      .map((e) => ({ kind: ['roads_major', 'ring_roads'].includes(String(e.category)) ? 'road' : 'landmark', ...pick(e), lat: e.latitude, lng: e.longitude, ...cityNote(e.city) }));
    return { rows: [...districts, ...cities, ...marks] };
  }
  const level = filters.level ?? 'country';
  if (level === 'country') return { rows: g.countries.map((c) => ({ id: c.id, name_ar: (c.data as Row)?.name_ar, name_en: (c.data as Row)?.name_en })) };
  const list = level === 'region' ? g.regions.filter((r) => r.country_lookup === filters.parent) : level === 'city' ? g.cities.filter((c) => c.region_lookup === filters.parent)
    : g.districts.filter((d) => d.city_lookup === filters.parent);
  // As app_pm_places: cities and districts carry their centre, so the map opens on the one chosen.
  const centre = (r: Row) => {
    if (level === 'district') return { lat: r.centroid_lat ?? r.center_lat ?? null, lng: r.centroid_lng ?? r.center_lng ?? null };
    if (level !== 'city') return {};
    const inside = g.districts.filter((d) => d.city_lookup === r.id && d.centroid_lat != null);
    const avg = (k: string) => inside.length ? inside.reduce((s, d) => s + Number(d[k]), 0) / inside.length : null;
    return { lat: avg('centroid_lat'), lng: avg('centroid_lng') };
  };
  return { rows: list.filter((r) => r.is_active !== false).map((r) => ({ ...pick(r), ...centre(r) })).sort((a, b) => String(a.name_ar).localeCompare(String(b.name_ar), 'ar')) };
}

export async function realPlaceAt(lat: number, lng: number): Promise<Row> {
  const g = await load();
  const holding = g.outlines.filter((o) => lng >= o.box[0] && lng <= o.box[2] && lat >= o.box[1] && lat <= o.box[3] && o.polygons.some((p) => inPolygon(lng, lat, p)))
    .sort((a, b) => a.area - b.area)[0];
  const district = holding ? g.districts.find((d) => d.id === holding.district) : undefined;
  const city = district ? g.cities.find((c) => c.id === district.city_lookup) : undefined;
  const region = g.regions.find((r) => r.id === (district?.region_lookup ?? city?.region_lookup));
  const country = region ? g.countries.find((c) => c.id === region.country_lookup) : undefined;
  let near: Row | null = null, best = 500;
  for (const e of g.elements) {
    if (Math.abs(Number(e.latitude) - lat) > 0.01 || Math.abs(Number(e.longitude) - lng) > 0.01) continue;
    const m = metres(lat, lng, Number(e.latitude), Number(e.longitude));
    if (m < best) { best = m; near = { name_ar: e.name_ar, name_en: e.name_en }; }
  }
  return { country: short(country, (c) => [(c.data as Row)?.name_ar, (c.data as Row)?.name_en]), region: short(region), city: short(city), district: short(district), near };
}
