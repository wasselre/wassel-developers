import type { AgentContext, AvailableUnit, SearchCriteria } from '../../../src/lib/whatsappAgent/types.js';
import {validComponentCounts} from '../../../src/lib/projects/unitComponentCounts.js';
import { normalizeUnitType } from '../salesAgent/decide.js';
import { componentsOf, resolveFeatures } from '../salesAgent/features.js';
import { projectZones, regionOf, zoneDistricts, zoneKey, type CityZone } from './regions.js';
export function fold(value: string): string {
    return value.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[ًٌٍَُِّْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').trim().toLowerCase();
}
// The old CRM knew five unit types; the app's projects also sell studios, penthouses and more, and
// customers write them in English or Arabic. Lab 9 Dec: "studio" and "penthouse" found nothing.
const MORE_TYPES: Array<[RegExp, string]> = [
    [/^(استوديو|استديو|ستوديو|ستديو|studio|studios)$/i, 'استوديو'],
    [/^(بنتهاوس|بينتهاوس|بنت هاوس|penthouse|penthouses|pent house)$/i, 'بنتهاوس'],
    [/^(روف|شقه روف|roof|rooftop)$/i, 'روف'],
    [/^(ارض|أرض|اراضي|أراضي|land|plot|plots)$/i, 'أرض'],
    [/^(مكتب|مكاتب|office|offices)$/i, 'مكتب'],
    [/^(محل|محلات|shop|shops|retail)$/i, 'محل'],
    [/^(عماره|عمارة|building)$/i, 'عمارة'],
];
function type(value: string) {
    const v = value.trim();
    return normalizeUnitType(v) ?? MORE_TYPES.find(([re]) => re.test(v))?.[1] ?? fold(v);
}
// A city or district as one key: Arabic or English, with or without «ال» / «حي» / "Al".
const CITY_NAMES: Array<[RegExp, string]> = [
    [/^(الرياض|رياض|riyadh|riyad)$/i, 'riyadh'], [/^(جده|جدة|jeddah|jedda|jidda|jiddah)$/i, 'jeddah'],
    [/^(الدمام|دمام|dammam)$/i, 'dammam'], [/^(الخبر|خبر|khobar|al khobar|alkhobar)$/i, 'khobar'],
    [/^(الظهران|ظهران|dhahran)$/i, 'dhahran'], [/^(مكه|مكة|مكه المكرمه|mecca|makkah)$/i, 'makkah'],
    [/^(المدينه|المدينة|المدينه المنوره|medina|madinah)$/i, 'madinah'], [/^(الطائف|طائف|taif)$/i, 'taif'],
    [/^(ابها|أبها|abha)$/i, 'abha'], [/^(تبوك|tabuk)$/i, 'tabuk'], [/^(بريده|بريدة|buraidah|buraydah)$/i, 'buraidah'],
];
export function placeKey(value: string): string {
    const v = fold(value).replace(/^(حي|district)\s+/, '').replace(/\s+(district)$/, '').trim();
    const city = CITY_NAMES.find(([re]) => re.test(v))?.[1];
    if (city) return city;
    return v.replace(/^(al[\s-]+|ال)/, '').replace(/\s+/g, ' ');
}
const samePlace = (a: string | null | undefined, b: string) => placeKey(a ?? '') === placeKey(b);

// ---------------------------------------------------------------- project names
// Customers write a project's name in Arabic or in Latin letters ("Tilal Al Saada 2" for تلال السعادة 2),
// and the model sometimes sends both at once. Each name is compared as letters (folded Arabic) and as a
// consonant outline both scripts share, so a transliteration finds the Arabic-only record.
const AR_OUTLINE: Record<string, string> = {
    'ب': 'b', 'ت': 't', 'ث': 't', 'ج': 'j', 'ح': 'h', 'خ': 'k', 'د': 'd', 'ذ': 'd', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 's', 'ص': 's', 'ض': 'd',
    'ط': 't', 'ظ': 'z', 'غ': 'j', 'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h',
};
const ARABIC = /[؀-ۿ]/;
const LATIN = /[A-Za-z]/;
const digits = (s: string) => s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
const squeeze = (s: string) => s.replace(/(.)\1+/g, '$1');
function arabicOutline(words: string[]): string {
    return squeeze(words.map(w => digits(w).replace(/^ال(?=.{2,})/, '').split('').map(ch => /[0-9]/.test(ch) ? ch : AR_OUTLINE[ch] ?? '').join('')).join(''));
}
function latinOutline(words: string[]): string {
    const ws = words.map(w => digits(w).toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean);
    const kept = ws.filter((w, i) => !(w === 'al' || w === 'el'
        // An article written as it sounds before a sun letter: "Ash Shuhada", "At Tilal".
        || (/^[ae][a-z]{1,2}$/.test(w) && ws[i + 1]?.startsWith(w.slice(1, 2)) && w.length <= 3 && /^[ae](?:[tdszrnl]|sh|th)$/.test(w))));
    return squeeze(kept.map(w => w.replace(/^(?:al|el)-?(?=[a-z]{3,})/, '').replace(/([aeiou])h$/, '$1')
        .replace(/kh/g, 'k').replace(/sh/g, 's').replace(/th/g, 't').replace(/dh/g, 'd').replace(/gh/g, 'j').replace(/ph/g, 'f')
        .replace(/q/g, 'k').replace(/c/g, 'k').replace(/g/g, 'j').replace(/x/g, 'ks').replace(/v/g, 'f').replace(/p/g, 'b')
        .replace(/[aeiouyw']/g, '')).join(''));
}
/** A query as the parts a customer or the model may have joined: each run of one script, digits with the run before. */
function queryParts(query: string): Array<{ arabic: boolean; words: string[] }> {
    const parts: Array<{ arabic: boolean; words: string[] }> = [];
    for (const word of query.split(/[\s/|,،\-–()]+/).filter(Boolean)) {
        const script = ARABIC.test(word) ? true : LATIN.test(word) ? false : null;
        const last = parts[parts.length - 1];
        if (last && (script === null || script === last.arabic)) last.words.push(word);
        else parts.push({ arabic: script ?? true, words: [word] });
    }
    return parts;
}
// Words that name no project on their own (lab 16 Dec): "Tower" or "The" alone must not pick one project.
const GENERIC_WORDS = new Set(['the', 'and', 'by', 'of', 'al', 'el', 'project', 'projects', 'compound', 'tower', 'towers', 'burj', 'residence',
    'residences', 'residency', 'residential', 'villa', 'villas', 'village', 'garden', 'gardens', 'park', 'heights', 'view', 'views', 'city',
    'plaza', 'place', 'places', 'home', 'homes', 'living', 'luxury', 'phase', 'office', 'offices', 'apartments', 'resort', 'plus', 'one']);
const FILLER_WORDS = new Set(['project', 'projects', 'compound']);
/** Latin words and digits of a text, folded: «مايباخ 6 (Maybach 6)» gives 6, maybach, 6. */
export const latinWords = (s: string) => digits(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/**
 * The catalogue keeps one name field, «مايباخ ألتيميت لاكشري (Maybach Ultimate Luxury)» (lab 16 Dec, L1): a Latin
 * query is also compared as written with the name's own Latin words, in order, whole words. Words of 1-2 letters
 * are left out; a query of generic words only must be the whole Latin name ("The Park"), never part of one.
 */
function latinWordsMatch(queryWords: string[], name: string, strict = false): boolean {
    const nameWords = latinWords(name);
    if (!nameWords.length) return false;
    const q = queryWords.flatMap(latinWords).filter(w => /^[0-9]+$/.test(w) || w.length >= 3)
        .filter(w => strict || !FILLER_WORDS.has(w) || nameWords.includes(w));
    if (!q.length) return false;
    if (!q.some(w => !/^[0-9]+$/.test(w) && !GENERIC_WORDS.has(w)))
        return q.join(' ') === nameWords.filter(w => w.length >= 3 || /^[0-9]+$/.test(w)).join(' ');
    let i = 0;
    for (const w of nameWords) if (w === q[i]) i++;
    return i === q.length;
}
/**
 * The projects a customer's name names. A name matched as written (Arabic letters, or the English words in the
 * brackets) wins over one matched only by its sound outline: "Binghatti Elite" is one project, not every
 * «بن غاطي» whose outline it contains (real catalogue, 16 Dec).
 */
export function matchProjects<T extends { name: string }>(query: string, projects: T[]): T[] {
    const written = (strict: boolean) => projects.filter(p => queryParts(query).some(part => part.arabic
        ? fold(part.words.join(' ')).length >= 2 && fold(p.name).includes(fold(part.words.join(' ')))
        : latinWordsMatch(part.words, p.name, strict)));
    // Every word as written first ("Project Maybach" is a name), then without "project" ("Maybach project").
    for (const found of [written(true), written(false)]) if (found.length) return found;
    return projects.filter(p => projectNameMatches(query, p.name));
}
/** True when the customer's name for a project names this project. */
export function projectNameMatches(query: string, name: string): boolean {
    const nameWords = name.split(/\s+/).filter(Boolean);
    const nameFolded = fold(name), nameOutline = arabicOutline(nameWords);
    return queryParts(query).some(part => {
        if (part.arabic && nameFolded.includes(fold(part.words.join(' '))) && fold(part.words.join(' ')).length >= 2) return true;
        if (!part.arabic && latinWordsMatch(part.words, name)) return true;
        // Generic words alone ("Park", "the tower") are not compared by sound either: «ذا بارك» is not every park.
        if (!part.arabic && !latinWords(part.words.join(' ')).some(w => w.length >= 3 && !/^[0-9]+$/.test(w) && !GENERIC_WORDS.has(w))) return false;
        const outline = part.arabic ? arabicOutline(part.words) : latinOutline(part.words);
        // A short outline would match too much: it must then be the whole name.
        return outline.length >= 3 ? nameOutline.includes(outline) : outline.length > 0 && outline === nameOutline;
    });
}
// v2: a facing direction as compass letters, from Arabic or English ("شمالي شرقي", "north-east", "NE").
const DIRECTIONS: Array<[RegExp, string]> = [[/شمال|north|^n$|^n[ew]$/i, 'n'], [/جنوب|south|^s$|^s[ew]$/i, 's'], [/شرق|east|^e$|^[ns]e$/i, 'e'], [/غرب|west|^w$|^[ns]w$/i, 'w']];
/**
 * Readiness in Arabic or English to one key (Stage 3 real-data test, 9 Dec): real projects say «جاهز» or «تحت الإنشاء»,
 * the model may search for "ready"; both must meet. Unknown words keep their folded text.
 */
export function readinessKey(value: string | null | undefined): string {
    const v = fold(value ?? '').replace(/[-_]/g, ' ').trim();
    if (!v) return '';
    if (/^(ready|ready to move|جاهز|جاهزه|جاهزة|جاهز للتسليم|جاهز للسكن|فوري|تسليم فوري)$/.test(v)) return 'ready';
    if (/^(under construction|building|تحت الانشاء|تحت الإنشاء|تحت التطوير|تحت البناء|قيد الانشاء)$/.test(v)) return 'building';
    if (/^(off plan|on plan|على الخارطه|على الخارطة|علي الخارطه|بيع على الخارطه)$/.test(v)) return 'off_plan';
    return v;
}
export function facingKey(value: string | null | undefined): Set<string> {
    const v = fold(value ?? '').replace(/[-_/]+/g, ' ');
    return new Set(DIRECTIONS.filter(([re]) => v.split(/\s+/).some(w => re.test(w)) || re.test(v.replace(/\s+/g, ''))).map(([, d]) => d));
}
export function validateCriteria(input: Record<string, unknown>): SearchCriteria {
    const allowed = ['project_id', 'city', 'district', 'zone', 'readiness', 'unit_type', 'bedrooms', 'budget_max', 'area_min', 'area_max', 'floor', 'floor_min', 'floor_max', 'features', 'profile_id', 'unit_code', 'view', 'facing'];
    if (Object.keys(input).some(k => !allowed.includes(k)))
        throw new Error('Unsupported search field');
    for (const key of ['bedrooms', 'budget_max', 'area_min', 'area_max', 'floor_min', 'floor_max']) {
        const n = input[key];
        if (n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100000000))
            throw new Error('Invalid numeric condition');
    }
    for (const key of ['project_id', 'city', 'district', 'zone', 'readiness', 'unit_type', 'floor', 'profile_id', 'unit_code', 'view', 'facing']) {
        if (input[key] !== undefined && (typeof input[key] !== 'string' || (input[key] as string).length > 160))
            throw new Error('Invalid search text');
    }
    if (input.features !== undefined && (!Array.isArray(input.features) || input.features.length > 12 || input.features.some(v => typeof v !== 'string' || v.length > 100)))
        throw new Error('Invalid features');
    return regionCriteria(input as SearchCriteria);
}
/**
 * A region is a list of districts, never a district (replay C085, 9 Dec): «شمال الرياض» sent as a district or
 * city becomes zone north (the built-in zones are Riyadh's). An unknown zone word is refused, so the model can correct it.
 */
function regionCriteria(c: SearchCriteria): SearchCriteria {
    const out: SearchCriteria = { ...c };
    for (const key of ['district', 'city'] as const) {
        const value = out[key];
        const z = regionOf(value);
        if (!z) continue;
        delete out[key];
        out.zone ??= z;
    }
    if (out.zone !== undefined) {
        const z = zoneKey(out.zone);
        if (!z) throw new Error('Invalid zone: use north, south, east, west or center');
        out.zone = z;
    }
    return out;
}
/** Profile defaults are kept together; explicit turn criteria can refine that same profile. */
export function profileCriteria(ctx: AgentContext, criteria: SearchCriteria): SearchCriteria {
    if (!criteria.profile_id)
        return criteria;
    const profile = ctx.profiles.find(p => p.id === criteria.profile_id);
    if (!profile)
        throw new Error('Unknown preference profile');
    const p = profile.preferences;
    const defaults: SearchCriteria = {};
    if (typeof p.preferred_unit_type === 'string')
        defaults.unit_type = p.preferred_unit_type;
    if (typeof p.preferred_bedrooms === 'number')
        defaults.bedrooms = p.preferred_bedrooms;
    if (typeof p.preferred_readiness === 'string')
        defaults.readiness = p.preferred_readiness;
    const budget = p.budget;
    if (budget && typeof budget === 'object' && typeof (budget as {
        max?: unknown;
    }).max === 'number')
        defaults.budget_max = (budget as {
            max: number;
        }).max;
    return validateCriteria({ ...defaults, ...criteria });
}
/** Unit codes match folded, with leading zeros ignored (U-0049682 is U-49682). */
export function sameUnitCode(a: string | null | undefined, b: string | null | undefined): boolean {
    const n = (x: string) => fold(x).replace(/^u-0+(\d+)/, 'u-$1');
    return !!a && !!b && n(a) === n(b);
}
export function fittingUnits(ctx: AgentContext, criteria: SearchCriteria): {
    matched: AvailableUnit[];
    unknown_features: string[];
} {
    criteria = profileCriteria(ctx, criteria);
    const allowed = new Set(ctx.projects.map(p => p.id));
    const features = resolveFeatures(criteria.features);
    const matched = ctx.units.filter(u => {
        if (!allowed.has(u.project_id) || (criteria.project_id && criteria.project_id !== u.project_id))
            return false;
        const project = ctx.projects.find(p => p.id === u.project_id)!;
        if ((criteria.city && !samePlace(project.city, criteria.city)) || (criteria.district && !samePlace(project.district, criteria.district)) || (criteria.zone && !projectZones(project).includes(criteria.zone as CityZone)) || (criteria.readiness && readinessKey(project.readiness) !== readinessKey(criteria.readiness)))
            return false;
        if (criteria.unit_code && !sameUnitCode(u.code, criteria.unit_code)) return false;
        if (criteria.unit_type && type(u.type ?? '') !== type(criteria.unit_type))
            return false;
        if (criteria.bedrooms !== undefined && u.bedrooms !== criteria.bedrooms)
            return false;
        if (criteria.budget_max !== undefined && (u.price === null || u.price > criteria.budget_max))
            return false;
        if (criteria.area_min !== undefined && (u.area === null || u.area < criteria.area_min))
            return false;
        if (criteria.area_max !== undefined && (u.area === null || u.area > criteria.area_max))
            return false;
        if (criteria.floor && fold(u.floor ?? '') !== fold(criteria.floor))
            return false;
        const floor = u.floor === null ? null : /^\d+$/.test(fold(u.floor)) ? Number(fold(u.floor)) : /أرض|ارض|ground/i.test(u.floor) ? 0 : null;
        if (criteria.floor_min !== undefined && (floor === null || floor < criteria.floor_min))
            return false;
        if (criteria.floor_max !== undefined && (floor === null || floor > criteria.floor_max))
            return false;
        // v2: view words must appear in the unit's recorded view; every asked direction in its facing.
        if (criteria.view && !fold(u.view ?? '').includes(fold(criteria.view)))
            return false;
        if (criteria.facing) {
            const want = facingKey(criteria.facing), have = facingKey(u.facing);
            if (!want.size || [...want].some(d => !have.has(d)))
                return false;
        }
        const have = componentsOf([...u.components,...validComponentCounts(u.component_counts).map(row=>row.component)]);
        return features.known.every(f => have.includes(f));
    }).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.id.localeCompare(b.id));
    // Unknown features must never appear to have matched.
    return { matched: features.unknown.length ? [] : matched, unknown_features: features.unknown };
}
const lowest = (units: AvailableUnit[]) => {
    const n = Math.min(...units.map(u => u.price ?? Infinity));
    return n === Infinity ? null : n;
};
/** The conditions an alternative may miss, one at a time, each with what it costs the customer. */
const CONDITIONS: ReadonlyArray<{ without: string; keys: Array<keyof SearchCriteria> }> = [
    { without: 'budget', keys: ['budget_max'] }, { without: 'size', keys: ['area_min', 'area_max'] }, { without: 'bedrooms', keys: ['bedrooms'] },
    { without: 'unit_type', keys: ['unit_type'] }, { without: 'features', keys: ['features'] }, { without: 'floor', keys: ['floor', 'floor_min', 'floor_max'] },
    { without: 'view', keys: ['view', 'facing'] },
    { without: 'readiness', keys: ['readiness'] }, { without: 'area', keys: ['district', 'zone'] },
];
export interface CatalogAlternative {
    without: string;
    misses: string;
    over_budget_sar?: number;
    over_budget_pct?: number;
    projects: Array<{ id: string; name: string; district: string | null; readiness: string | null; fit: { units: number; price_from: number | null } }>;
}
/**
 * Nothing fits exactly: real approved options that each miss one condition and keep all
 * the others, closest first. Only the company's own projects, because a developer has
 * nothing else to offer, and never presented as a fit.
 */
export function alternativesFor(ctx: AgentContext, criteria: SearchCriteria): CatalogAlternative[] {
    const out: CatalogAlternative[] = [];
    for (const { without, keys } of CONDITIONS) {
        if (!keys.some(k => criteria[k] !== undefined))
            continue;
        const relaxed: SearchCriteria = { ...criteria };
        for (const k of keys)
            delete relaxed[k];
        const units = fittingUnits(ctx, relaxed).matched;
        const byProject = new Map<string, AvailableUnit[]>();
        for (const u of units)
            byProject.set(u.project_id, [...(byProject.get(u.project_id) ?? []), u]);
        const projects = [...byProject].map(([id, list]) => {
            const p = ctx.projects.find(x => x.id === id)!;
            return { id, name: p.name, district: p.district, readiness: p.readiness, fit: { units: list.length, price_from: lowest(list) } };
        }).sort((a, b) => (a.fit.price_from ?? Infinity) - (b.fit.price_from ?? Infinity)).slice(0, 2);
        if (!projects.length)
            continue;
        const alternative: CatalogAlternative = { without, misses: `Everything asked for except ${without.replace('_', ' ')}`, projects };
        const cheapest = projects[0]!.fit.price_from;
        if (without === 'budget' && cheapest !== null && criteria.budget_max) {
            alternative.over_budget_sar = cheapest - criteria.budget_max;
            alternative.over_budget_pct = Math.round((alternative.over_budget_sar / criteria.budget_max) * 1000) / 10;
        }
        out.push(alternative);
    }
    // A small overrun with everything they asked for is the closest thing to a fit.
    return out.sort((a, b) => (a.over_budget_pct ?? Infinity) - (b.over_budget_pct ?? Infinity)).slice(0, 3);
}
export function searchCatalog(ctx: AgentContext, criteria: SearchCriteria) {
    criteria = profileCriteria(ctx, criteria);
    const { matched, unknown_features } = fittingUnits(ctx, criteria);
    const unitFiltered = ['unit_code','unit_type', 'bedrooms', 'budget_max', 'area_min', 'area_max', 'floor', 'floor_min', 'floor_max', 'features', 'view', 'facing'].some(k => criteria[k as keyof SearchCriteria] !== undefined);
    const projects = ctx.projects.filter(p => (!criteria.project_id || p.id === criteria.project_id)
        && (!criteria.city || samePlace(p.city, criteria.city))
        && (!criteria.district || samePlace(p.district, criteria.district))
        && (!criteria.zone || projectZones(p).includes(criteria.zone as CityZone))
        && (!criteria.readiness || readinessKey(p.readiness) === readinessKey(criteria.readiness))
        && (!unitFiltered || matched.some(u => u.project_id === p.id)));
    const fits = projects.map(p => {
        const units = matched.filter(u => u.project_id === p.id);
        return { ...p, fit: { units: units.length, price_from: lowest(units),
            from_by_bedrooms: Object.fromEntries([...new Set(units.map(u => u.bedrooms).filter(n => n !== null))].map(n => [n, lowest(units.filter(u => u.bedrooms === n))])),
            from_by_type: Object.fromEntries([...new Set(units.map(u => u.type).filter((t): t is string => !!t))].map(t => [t, lowest(units.filter(u => u.type === t))])) } };
    });
    // A zone search says which districts it counted, so "none" is never read as "none anywhere in the north".
    const zone = criteria.zone ? { zone: criteria.zone, districts_counted: zoneDistricts(ctx.projects, criteria.zone as CityZone), note: 'Projects with no district on record are in no zone.' } : null;
    return { total: fits.length, projects: fits, unknown_features, relaxed: null, ...(zone ? { zone } : {}), alternatives: fits.length ? [] : alternativesFor(ctx, criteria),
        facets: { districts: [...new Set(fits.map(p => p.district).filter(Boolean))], readiness: [...new Set(fits.map(p => p.readiness).filter(Boolean))], types: [...new Set(matched.filter(u => fits.some(p => p.id === u.project_id)).map(u => u.type).filter(Boolean))] } };
}

/** v2 prepare step: a customer's word as a unit type the catalog knows, or null. «دور» is left out: it is also "floor". */
export function unitTypeOf(word: string): string | null {
    const v = fold(word);
    if (/^(دور|ادوار)$/.test(v)) return null;
    return normalizeUnitType(v) ?? normalizeUnitType(word.trim()) ?? MORE_TYPES.find(([re]) => re.test(v))?.[1] ?? null;
}
/** v2 prepare step: a word as a known city, or null. */
export function cityOf(word: string): string | null {
    const v = fold(word).replace(/^(ب|في|ف)(?=ال)/, '');
    return CITY_NAMES.find(([re]) => re.test(v))?.[1] ?? null;
}
