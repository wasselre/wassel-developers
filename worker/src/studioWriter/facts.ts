/**
 * A project's verified facts, from the shared facts engine (available-unit rollups,
 * never recomputed here), plus its available units per type as claimable facts
 * U1, U2, …: count, starting price, areas, bedrooms, bathrooms and floors, and the
 * components in every unit of a type and in only some. A project with several payment
 * plans also gets one fact per plan, P1, P2, …, with the plan's name.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildFactsPackage, loadProjectRecord, resolveLookupName } from '../marketing/script/facts.js';
import type { Fact } from '../marketing/script/types.js';
import type { GroundingFact } from './core/index.js';

export interface ProjectFacts {
  projectId: string;
  projectName: string;
  readiness: 'off_plan' | 'ready' | 'unknown' | 'conflict';
  facts: (GroundingFact & { source_field: string; id: string })[];
  warnings: string[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function nameOf(sb: SupabaseClient, v: unknown): Promise<string | null> {
  if (typeof v !== 'string' || !v.trim()) return null;
  if (!UUID_RE.test(v)) return v.trim();
  return resolveLookupName(sb, v);
}

async function unitsModelId(sb: SupabaseClient): Promise<string> {
  const r = await sb.from('models').select('id').eq('name', 'units').maybeSingle();
  if (r.error) throw new Error(`units model read failed: ${r.error.message}`);
  const id = (r.data as { id?: string } | null)?.id;
  if (!id) throw new Error('the units model is missing');
  return id;
}

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const spanOf = (a: number[], unit = '') => {
  const lo = Math.min(...a), hi = Math.max(...a);
  return lo === hi ? `${fmt(lo)}${unit}` : `من ${fmt(lo)} إلى ${fmt(hi)}${unit}`;
};

export async function addAvailableUnitFacts(sb: SupabaseClient, f: ProjectFacts): Promise<number> {
  const model = await unitsModelId(sb);
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 500) {
    const r = await sb.from('records').select('id, data').eq('model_id', model).eq('data->>project_id', f.projectId)
      .eq('data->>sale_status', 'available').order('id').range(from, from + 499);
    if (r.error) throw new Error(`units of ${f.projectId} read failed: ${r.error.message}`);
    const page = (r.data ?? []) as { data: Record<string, unknown> }[];
    rows.push(...page.map((x) => x.data));
    if (page.length < 500) break;
  }
  const byType = new Map<string, Record<string, unknown>[]>();
  for (const u of rows) {
    const t = typeof u.unit_type === 'string' && u.unit_type.trim() ? u.unit_type.trim() : 'وحدة';
    byType.set(t, [...(byType.get(t) ?? []), u]);
  }
  const clean = (c: string) => c.replace(/-/g, ' ').trim();
  const nums = (us: Record<string, unknown>[], k: string) => us.map((u) => Number(u[k])).filter((x) => Number.isFinite(x) && x > 0);
  let i = 0;
  for (const [type, units] of byType) {
    const prices = nums(units, 'total_price'), areas = nums(units, 'unit_area'), beds = nums(units, 'bedrooms'), baths = nums(units, 'bathrooms');
    const comps = units.map((u) => new Set((Array.isArray(u.unit_components) ? u.unit_components : []).filter((c): c is string => typeof c === 'string').map(clean)));
    const every = [...(comps[0] ?? [])].filter((c) => comps.every((s) => s.has(c)));
    const some = [...new Set(comps.flatMap((s) => [...s]))].filter((c) => !every.includes(c));
    const floors = [...new Set(units.map((u) => u.floor).filter((x): x is string => typeof x === 'string' && x.trim() !== ''))];
    f.facts.push({
      id: `U${++i}`, key: `unit:${type}`, claimable: true, source_field: 'units (available)',
      value: { type, available: units.length, price_from: prices.length ? Math.min(...prices) : null, price_to: prices.length ? Math.max(...prices) : null, areas, beds, baths },
      rendered: [`${type}: ${units.length} متاحة`, prices.length ? `تبدأ من ${fmt(Math.min(...prices))} ر.س (حتى ${fmt(Math.max(...prices))})` : '',
        areas.length ? `مساحات ${spanOf(areas, ' م²')}` : '', beds.length ? `غرف نوم ${spanOf(beds)}` : '', baths.length ? `دورات مياه ${spanOf(baths)}` : '',
        floors.length ? `الأدوار: ${floors.join('، ')}` : ''].filter(Boolean).join(' · '),
    });
    if (every.length) f.facts.push({ id: `U${++i}`, key: `unit:${type}:in_every_unit`, value: every, claimable: true, source_field: 'units.unit_components', rendered: `في كل وحدة ${type} متاحة: ${every.join('، ')}` });
    if (some.length) f.facts.push({ id: `U${++i}`, key: `unit:${type}:in_some_units`, value: some, claimable: true, source_field: 'units.unit_components', rendered: `في بعض وحدات ${type} المتاحة فقط: ${some.join('، ')}` });
  }
  return rows.length;
}

const PLAN_STAGES = [
  ['down', 'down_payment_percent', (n: string) => `دفعة أولى ${n}٪`],
  ['during_construction', 'during_construction_percent', (n: string) => `${n}٪ أثناء الإنشاء`],
  ['on_handover', 'on_handover_percent', (n: string) => `${n}٪ عند التسليم`],
  ['post_handover', null, (n: string) => `${n}٪ بعد التسليم`],
] as const;

/**
 * The record's own percentages belong to one plan, but do not say which. When the project
 * has several plans, each plan becomes a fact under its name, and those percentages name
 * the plan they match, so a post never gives one plan's terms as the project's only terms.
 * With one plan, or none, nothing changes.
 */
export function namePaymentPlans(f: ProjectFacts, schedule: unknown): void {
  const percent = (v: unknown) => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0; };
  const plans = (Array.isArray(schedule) ? schedule : [])
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({ name: typeof r.plan === 'string' ? r.plan.trim() : '', stages: PLAN_STAGES.map(([key]) => percent(r[key])) }))
    .filter((p) => p.stages.some((n) => n > 0))
    .map((p, i) => ({ ...p, name: p.name || `خطة ${i + 1}` }));
  if (plans.length < 2) return;
  const flat = PLAN_STAGES.map(([, key]) => (key ? f.facts.find((x) => x.key === key) : undefined));
  const matching = plans.filter((p) => flat.every((x, i) => PLAN_STAGES[i]![1] === null || Number(x?.value ?? 0) === p.stages[i]));
  const name = (x: ProjectFacts['facts'][number] | undefined, of: typeof plans) => {
    if (x) x.rendered = `${x.rendered} (${of.length === 1 ? `من خطة «${of[0]!.name}»` : 'من إحدى خطط الدفع'})`;
  };
  flat.forEach((x) => name(x, matching));
  // The months after handover belong to the plan that is paid after handover, whichever the percentages match.
  name(f.facts.find((x) => x.key === 'post_handover_months'), plans.filter((p) => p.stages[3]! > 0));
  plans.forEach((p, i) => f.facts.push({
    id: `P${i + 1}`, key: `payment_plan_summary:${i + 1}`, claimable: true, source_field: 'payment_plan_schedule',
    value: { plan: p.name, down: p.stages[0], during_construction: p.stages[1], on_handover: p.stages[2], post_handover: p.stages[3] },
    rendered: `إحدى خطط الدفع، «${p.name}»: ${PLAN_STAGES.flatMap(([, , text], k) => (p.stages[k]! > 0 ? [text(fmt(p.stages[k]!))] : [])).join('، ')}`,
  }));
}

export async function loadProjectFacts(sb: SupabaseClient, projectId: string): Promise<ProjectFacts> {
  const record = await loadProjectRecord(sb, projectId);
  if (!record) throw new Error(`project ${projectId} not found`);
  const developerName = await resolveLookupName(sb, record.developer);
  const pkg = buildFactsPackage(record, { developerName });
  // The record keeps district and city as record ids.
  const facts = await Promise.all(pkg.facts.map(async (f: Fact) => {
    if (f.key !== 'location') return f;
    const v = (f.value ?? {}) as { district?: string | null; city?: string | null };
    const district = await nameOf(sb, v.district);
    const city = await nameOf(sb, v.city);
    const rendered = [district, city].filter(Boolean).join('، ');
    return { ...f, value: { district, city }, rendered_ar: rendered || f.rendered_ar };
  }));
  const out: ProjectFacts = {
    projectId, projectName: pkg.project_name, readiness: pkg.readiness, warnings: pkg.warnings,
    facts: facts.map((f) => ({ id: f.id, key: f.key, rendered: f.rendered_ar, value: f.value, claimable: f.claimable, source_field: f.source_field })),
  };
  namePaymentPlans(out, record.payment_plan_schedule);
  await addAvailableUnitFacts(sb, out);
  return out;
}

/** One line per fact, for the prompt and the meaning check. */
export function factsCatalog(f: ProjectFacts): string {
  return f.facts.map((x) => `${x.id} · ${x.key} · ${x.rendered} (${x.source_field}) [${x.claimable ? 'claimable' : 'context-only'}]`).join('\n');
}
