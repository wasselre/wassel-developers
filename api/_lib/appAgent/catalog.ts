import type { AgentContext, AvailableUnit, SearchCriteria } from '../../../src/lib/whatsappAgent/types.js';
import {validComponentCounts} from '../../../src/lib/projects/unitComponentCounts.js';
import { normalizeUnitType } from '../salesAgent/decide.js';
import { componentsOf, resolveFeatures } from '../salesAgent/features.js';
export function fold(value: string): string {
    return value.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[ًٌٍَُِّْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').trim().toLowerCase();
}
function type(value: string) { return normalizeUnitType(value) ?? fold(value); }
export function validateCriteria(input: Record<string, unknown>): SearchCriteria {
    const allowed = ['project_id', 'city', 'district', 'readiness', 'unit_type', 'bedrooms', 'budget_max', 'area_min', 'floor', 'floor_min', 'floor_max', 'features', 'profile_id', 'unit_code'];
    if (Object.keys(input).some(k => !allowed.includes(k)))
        throw new Error('Unsupported search field');
    for (const key of ['bedrooms', 'budget_max', 'area_min', 'floor_min', 'floor_max']) {
        const n = input[key];
        if (n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100000000))
            throw new Error('Invalid numeric condition');
    }
    for (const key of ['project_id', 'city', 'district', 'readiness', 'unit_type', 'floor', 'profile_id', 'unit_code']) {
        if (input[key] !== undefined && (typeof input[key] !== 'string' || (input[key] as string).length > 160))
            throw new Error('Invalid search text');
    }
    if (input.features !== undefined && (!Array.isArray(input.features) || input.features.length > 12 || input.features.some(v => typeof v !== 'string' || v.length > 100)))
        throw new Error('Invalid features');
    return input as SearchCriteria;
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
        if ((criteria.city && fold(project.city ?? '') !== fold(criteria.city)) || (criteria.district && fold(project.district ?? '') !== fold(criteria.district)) || (criteria.readiness && fold(project.readiness ?? '') !== fold(criteria.readiness)))
            return false;
        if(criteria.unit_code && fold(u.code??'').replace(/^u-0+(\d+)/,'u-$1')!==fold(criteria.unit_code).replace(/^u-0+(\d+)/,'u-$1')) return false;
        if (criteria.unit_type && type(u.type ?? '') !== type(criteria.unit_type))
            return false;
        if (criteria.bedrooms !== undefined && u.bedrooms !== criteria.bedrooms)
            return false;
        if (criteria.budget_max !== undefined && (u.price === null || u.price > criteria.budget_max))
            return false;
        if (criteria.area_min !== undefined && (u.area === null || u.area < criteria.area_min))
            return false;
        if (criteria.floor && fold(u.floor ?? '') !== fold(criteria.floor))
            return false;
        const floor = u.floor === null ? null : /^\d+$/.test(fold(u.floor)) ? Number(fold(u.floor)) : /أرض|ارض|ground/i.test(u.floor) ? 0 : null;
        if (criteria.floor_min !== undefined && (floor === null || floor < criteria.floor_min))
            return false;
        if (criteria.floor_max !== undefined && (floor === null || floor > criteria.floor_max))
            return false;
        const have = componentsOf([...u.components,...validComponentCounts(u.component_counts).map(row=>row.component)]);
        return features.known.every(f => have.includes(f));
    }).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.id.localeCompare(b.id));
    // Unknown features must never appear to have matched.
    return { matched: features.unknown.length ? [] : matched, unknown_features: features.unknown };
}
export function searchCatalog(ctx: AgentContext, criteria: SearchCriteria) {
    criteria = profileCriteria(ctx, criteria);
    const { matched, unknown_features } = fittingUnits(ctx, criteria);
    const unitFiltered = ['unit_code','unit_type', 'bedrooms', 'budget_max', 'area_min', 'floor', 'floor_min', 'floor_max', 'features'].some(k => criteria[k as keyof SearchCriteria] !== undefined);
    const projects = ctx.projects.filter(p => (!criteria.project_id || p.id === criteria.project_id)
        && (!criteria.city || fold(p.city ?? '') === fold(criteria.city))
        && (!criteria.district || fold(p.district ?? '') === fold(criteria.district))
        && (!criteria.readiness || fold(p.readiness ?? '') === fold(criteria.readiness))
        && (!unitFiltered || matched.some(u => u.project_id === p.id)));
    const fits = projects.map(p => {
        const units = matched.filter(u => u.project_id === p.id);
        return { ...p, fit: { units: units.length, price_from: Math.min(...units.map(u => u.price ?? Infinity)) === Infinity ? null : Math.min(...units.map(u => u.price ?? Infinity)), from_by_bedrooms: Object.fromEntries([...new Set(units.map(u => u.bedrooms).filter(n => n !== null))].map(n => [n, Math.min(...units.filter(u => u.bedrooms === n).map(u => u.price ?? Infinity)) === Infinity ? null : Math.min(...units.filter(u => u.bedrooms === n).map(u => u.price ?? Infinity))])) } };
    });
    return { total: fits.length, projects: fits, unknown_features, relaxed: null,
        facets: { districts: [...new Set(fits.map(p => p.district).filter(Boolean))], readiness: [...new Set(fits.map(p => p.readiness).filter(Boolean))], types: [...new Set(matched.filter(u => fits.some(p => p.id === u.project_id)).map(u => u.type).filter(Boolean))] } };
}
