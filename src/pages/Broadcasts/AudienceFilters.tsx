import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { resolveClientView, fieldBySlug, type ClientView, type ClientViewCtx } from '@/pages/Clients/lib/clientView';
import type { FilterOption } from '@/pages/Clients/components/ClientsFilterBar';
import { nextActionTypeLabel } from '@/pages/Clients/lib/lifecycleDisplay';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';
import { getSalesProcessConfig } from '@/lib/salesProcess';
import { isRetiredClient } from '@/lib/clients/retirement';
import { indexClientFollowups } from '@/pages/Sales/lib/myWork';
import { buildRelatedCountsIndex, enrichClients, type SalesClient } from '@/pages/Sales/lib/salesClients';
import {
  EMPTY_SALES_FILTERS, buildSalesClientFacts, factsFor, nextActionKey, salesClientMatches, salesFiltersAreEmpty, splitDistricts,
  type SalesClientFilters,
} from '@/pages/Sales/lib/salesClientFilters';
import SalesClientsFilterBar, { type SalesFilterOptions } from '@/pages/Sales/components/SalesClientsFilterBar';

export interface AudienceState {
  /** False until the client store has loaded; the picker waits for it. */
  ready: boolean;
  /** True when any Sales filter or search is set. */
  active: boolean;
  filter: SalesClientFilters;
  clientIds: string[];
  /** Every client the filters run over (for rules applied without a Sales filter). */
  allIds: string[];
  total: number;
}
export interface AudienceFiltersProps { isAr: boolean; onChange: (state: AudienceState) => void }

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/**
 * Every non-retired client as the Sales → Clients filters see it (broadcasts
 * are for Sales managers, so there is no "my clients" scope). Mirrors the
 * pipeline in src/pages/Sales/MyClientsPage.tsx so a filter selects the same
 * clients in both places.
 */
export function useSalesAudience() {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const language = useAppStore((s) => s.language);
  const initialized = useAppStore((s) => s.initialized);
  const now = useClientListClock();

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  const ctx: ClientViewCtx = useMemo(() => ({ models, records, users, language }), [models, records, users, language]);
  const clients = useMemo(() => (clientsModel ? (records[clientsModel.id] ?? []).filter((r) => !isRetiredClient(r)) : []), [clientsModel, records]);

  const sales: SalesClient[] = useMemo(() => {
    if (!clientsModel) return [];
    const views: ClientView[] = clients.map((r) => resolveClientView(r, ctx));
    const codeById = new Map(clients.map((r) => [r.id, str((r.data as Record<string, unknown>).client_id)]));
    const relatedIndex = buildRelatedCountsIndex(models, records, clientsModel.id);
    const followupsModel = models.find((m) => m.name === 'followups');
    const followupIndex = indexClientFollowups(followupsModel ? records[followupsModel.id] ?? [] : [], now);
    return enrichClients(views, relatedIndex, followupIndex, codeById);
  }, [clientsModel, clients, ctx, models, records, now]);

  const facts = useMemo(() => buildSalesClientFacts(models, records, clients), [models, records, clients]);
  const match = useCallback((filters: SalesClientFilters) =>
    sales.filter((sc) => salesClientMatches(sc, factsFor(facts, sc.view.id), filters)).map((sc) => sc.view.id), [sales, facts]);
  return { ready: initialized && !!clientsModel, clientsModel, models, records, sales, facts, match };
}

export default function AudienceFilters({ isAr, onChange }: AudienceFiltersProps) {
  const { ready, clientsModel, models, records, sales, facts, match } = useSalesAudience();
  const [filters, setFilters] = useState<SalesClientFilters>(EMPTY_SALES_FILTERS);
  const active = !salesFiltersAreEmpty(filters);
  const clientIds = useMemo(() => (active ? match(filters) : []), [active, match, filters]);

  const allIds = useMemo(() => sales.map((sc) => sc.view.id), [sales]);
  useEffect(() => { onChange({ ready, active, filter: filters, clientIds, allIds, total: sales.length }); }, [ready, active, filters, clientIds, allIds, sales.length, onChange]);

  // Same option sources and labels as the Sales Clients page.
  const options: SalesFilterOptions = useMemo(() => {
    const locale = isAr ? 'ar' : 'en';
    const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, locale);
    const toOpts = (slug: string): FilterOption[] =>
      (fieldBySlug(clientsModel, slug)?.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }));
    const uniq = (vals: (string | null)[]): FilterOption[] =>
      [...new Set(vals.filter((v): v is string => !!v))].map((v) => ({ value: v, label: v })).sort(byLabel);
    const withCounts = (counts: Map<string, number>, name: (id: string) => string): FilterOption[] =>
      [...counts.entries()].map(([value, n]) => ({ value, label: `${name(value)} (${n})` })).sort(byLabel);
    const recordsOf = (modelName: string) => {
      const m = models.find((x) => x.name === modelName);
      return new Map((m ? records[m.id] ?? [] : []).map((r) => [r.id, r.data as Record<string, unknown>]));
    };
    const projectRecords = recordsOf('all_projects');
    const optionProjectNames = new Map<string, string>();
    sales.forEach((sc) => sc.view.preferredProjects.forEach((p) => p.name && optionProjectNames.set(p.id, p.name)));
    const projectName = (id: string) =>
      str(projectRecords.get(id)?.project_name) ?? optionProjectNames.get(id) ?? (isAr ? 'مشروع غير معروف' : 'Unknown project');
    const unitRecords = recordsOf('units');
    const unitProject = (id: string) => str(unitRecords.get(id)?.project_id);
    const unitName = (id: string) => {
      const u = unitRecords.get(id);
      const code = str(u?.unit_code) ?? (u?.unit_number != null ? String(u.unit_number) : null) ?? (isAr ? 'وحدة' : 'Unit');
      const project = unitProject(id);
      return project ? `${projectName(project)} · ${code}` : code;
    };
    const projectCond = filters.fields.projects;
    const unitScope = (projectCond.op === 'any' || projectCond.op === 'all') && projectCond.values.length ? new Set(projectCond.values) : null;
    const selectedUnits = new Set(filters.fields.units.values);
    const unitListed = (id: string) => !unitScope || selectedUnits.has(id) || unitScope.has(unitProject(id) ?? '');
    const projectCounts = new Map<string, number>(), unitCounts = new Map<string, number>(), tagCounts = new Map<string, number>();
    const nextKeys = new Set<string>();
    sales.forEach((sc) => {
      const f = factsFor(facts, sc.view.id);
      f.projectIds.forEach((id) => projectCounts.set(id, (projectCounts.get(id) ?? 0) + 1));
      f.unitIds.forEach((id) => { if (unitListed(id)) unitCounts.set(id, (unitCounts.get(id) ?? 0) + 1); });
      f.tags.forEach((t) => tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1));
      const key = nextActionKey(sc);
      if (key) nextKeys.add(key);
    });
    const followupTypes = getSalesProcessConfig().followup_types;
    const known = new Set(followupTypes.map((t) => t.type as string));
    return {
      stage: toOpts('client_stage'),
      status: toOpts('client_status'),
      nextAction: [
        ...followupTypes.map((t) => ({ value: t.type as string, label: isAr ? t.label_ar : t.label_en })),
        ...[...nextKeys].filter((k) => !known.has(k)).map((k) => ({ value: k, label: nextActionTypeLabel(k, isAr) ?? k })),
      ],
      projects: withCounts(projectCounts, projectName),
      units: withCounts(unitCounts, unitName),
      tags: [
        ...toOpts('tags'),
        ...[...tagCounts.keys()].filter((t) => !fieldBySlug(clientsModel, 'tags')?.options?.some((o) => o.value === t)).map((t) => ({ value: t, label: t })),
      ].map((o) => ({ ...o, label: `${o.label} (${tagCounts.get(o.value) ?? 0})` })),
      unitType: toOpts('preferred_unit_type'),
      readiness: toOpts('preferred_readiness'),
      city: uniq(sales.map((sc) => sc.view.preferredCity)),
      district: uniq(sales.flatMap((sc) => splitDistricts(sc.view.preferredDistrict))),
    };
  }, [clientsModel, models, records, sales, facts, filters.fields.projects, filters.fields.units.values, isAr]);

  if (!ready) return <p className="text-xs text-charcoal/60">{isAr ? 'جارٍ تحميل العملاء…' : 'Loading clients…'}</p>;
  return <SalesClientsFilterBar filters={filters} onChange={setFilters} options={options} isAr={isAr} />;
}
