import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import {
  resolveClientView,
  fieldBySlug,
  type ClientView,
  type ClientViewCtx,
} from '@/pages/Clients/lib/clientView';
import type { FilterOption } from '@/pages/Clients/components/ClientsFilterBar';
import { nextActionTypeLabel } from '@/pages/Clients/lib/lifecycleDisplay';
import { getSalesProcessConfig } from '@/lib/salesProcess';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
import { isRetiredClient } from '@/lib/clients/retirement';
import { indexClientFollowups } from './lib/myWork';
import { buildRelatedCountsIndex, enrichClients, type SalesClient } from './lib/salesClients';
import {
  EMPTY_SALES_FILTERS,
  buildSalesClientFacts,
  factsFor,
  nextActionKey,
  salesClientMatches,
  splitDistricts,
  type SalesClientFilters,
} from './lib/salesClientFilters';
import MyClientCard from './components/MyClientCard';
import SalesClientsFilterBar, { type SalesFilterOptions } from './components/SalesClientsFilterBar';
import ClientPagination from '@/pages/Clients/components/ClientPagination';
import { useClientPagination } from '@/pages/Clients/lib/clientPagination';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';

/** Read an assignee field's user id (scalar, array, or { user_id } shapes). */
function ownerIdOf(v: unknown): string | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const id = ownerIdOf(x);
      if (id) return id;
    }
    return null;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const id = o.user_id ?? o.id;
    return typeof id === 'string' && id ? id : null;
  }
  return typeof v === 'string' && v ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

/**
 * My Clients — the sales rep's own book of business. Reps see clients they own;
 * managers/admins can switch to everyone's clients. One list, narrowed by the
 * name/phone search and the field filters.
 */
export default function MyClientsPage() {
  const navigate = useNavigate();
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const language = useAppStore((s) => s.language);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const initialized = useAppStore((s) => s.initialized);
  const isManager = useCanAccessPage('sw_overview');
  const isAr = language === 'ar';

  const { openWhatsApp, whatsAppModals } = useClientWhatsApp();

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  const ctx: ClientViewCtx = useMemo(() => ({ models, records, users, language }), [models, records, users, language]);

  const [filters, setFilters] = useState<SalesClientFilters>(EMPTY_SALES_FILTERS);
  // Scope toggle (D14): reps always see their own book; managers can switch
  // between their own clients and everyone's.
  const [scope, setScope] = useState<'mine' | 'all'>(isManager ? 'all' : 'mine');

  const now = useClientListClock();

  // Scope the raw client records. Retired clients are excluded everywhere here
  // (list, counts, header) — they reappear only if they message us again.
  const scopedRecords = useMemo(() => {
    if (!clientsModel) return [];
    const all = (records[clientsModel.id] ?? []).filter((r) => !isRetiredClient(r));
    const followupsModel = models.find(m => m.name === 'followups');
    const covered = new Set((followupsModel ? records[followupsModel.id] ?? [] : []).filter(t => ownerIdOf(t.data.sales_rep) === currentUserId && ['open','in_progress','scheduled'].includes(String(t.data.followup_status ?? 'open'))).map(t => ownerIdOf(t.data.client_id)));
    const mineOnly = all.filter((r) => ownerIdOf((r.data as Record<string, unknown>).client_owner) === currentUserId || covered.has(r.id));
    if (!isManager) return mineOnly; // reps: always their own book
    return scope === 'all' ? all : mineOnly; // managers can switch
  }, [clientsModel, models, records, isManager, currentUserId, scope]);

  // Resolve + enrich into SalesClients (views + related counts + follow-up summary).
  const sales: SalesClient[] = useMemo(() => {
    if (!clientsModel) return [];
    const views: ClientView[] = scopedRecords.map((r) => resolveClientView(r, ctx));
    const codeById = new Map(scopedRecords.map((r) => [r.id, str((r.data as Record<string, unknown>).client_id)]));
    const relatedIndex = buildRelatedCountsIndex(models, records, clientsModel.id);
    const followupsModel = models.find((m) => m.name === 'followups');
    const followups = followupsModel ? records[followupsModel.id] ?? [] : [];
    const followupIndex = indexClientFollowups(followups, now);
    return enrichClients(views, relatedIndex, followupIndex, codeById);
  }, [clientsModel, scopedRecords, ctx, models, records, now]);

  // Projects / units / ready-or-off-plan per client (Client Options,
  // reservations, offers) — the facts the filters read beyond the view.
  const facts = useMemo(() => buildSalesClientFacts(models, records, scopedRecords), [models, records, scopedRecords]);

  // Apply the name/phone search and the field filters.
  const visible = useMemo(() => {
    const list = sales.filter((sc) => salesClientMatches(sc, factsFor(facts, sc.view.id), filters));
    // Overdue first, then by soonest scheduled follow-up, then name.
    return list.sort((a, b) => {
      if (a.followup.late !== b.followup.late) return a.followup.late ? -1 : 1;
      const an = a.followup.next?.scheduledISO ? Date.parse(a.followup.next.scheduledISO) : Infinity;
      const bn = b.followup.next?.scheduledISO ? Date.parse(b.followup.next.scheduledISO) : Infinity;
      if (an !== bn) return an - bn;
      return (a.view.name ?? '').localeCompare(b.view.name ?? '', isAr ? 'ar' : 'en');
    });
  }, [sales, facts, filters, isAr]);

  const pagination = useClientPagination(visible, JSON.stringify([filters, scope, isManager, currentUserId, language]));

  // Filter dropdown sources. Stage / status / preference values come from the
  // live schema; projects, units, places and next actions from the scoped set.
  const options: SalesFilterOptions = useMemo(() => {
    const locale = isAr ? 'ar' : 'en';
    const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, locale);
    const toOpts = (slug: string): FilterOption[] => {
      const f = fieldBySlug(clientsModel, slug);
      return (f?.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }));
    };
    const uniq = (vals: (string | null)[]): FilterOption[] =>
      [...new Set(vals.filter((v): v is string => !!v))].map((v) => ({ value: v, label: v })).sort(byLabel);
    const withCounts = (counts: Map<string, number>, name: (id: string) => string): FilterOption[] =>
      [...counts.entries()].map(([value, n]) => ({ value, label: `${name(value)} (${n})` })).sort(byLabel);
    const recordsOf = (modelName: string) => {
      const m = models.find((x) => x.name === modelName);
      return new Map((m ? records[m.id] ?? [] : []).map((r) => [r.id, r.data as Record<string, unknown>]));
    };

    // Project names: the project record, else the name saved on the client's option.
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

    // With projects chosen (any / all of), list only their units — plus any
    // unit already selected, so a selection never disappears from the list.
    const projectCond = filters.fields.projects;
    const unitScope = (projectCond.op === 'any' || projectCond.op === 'all') && projectCond.values.length ? new Set(projectCond.values) : null;
    const selectedUnits = new Set(filters.fields.units.values);
    const unitListed = (id: string) => !unitScope || selectedUnits.has(id) || unitScope.has(unitProject(id) ?? '');

    const projectCounts = new Map<string, number>();
    const unitCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    const nextKeys = new Set<string>();
    sales.forEach((sc) => {
      const f = factsFor(facts, sc.view.id);
      f.projectIds.forEach((id) => projectCounts.set(id, (projectCounts.get(id) ?? 0) + 1));
      f.unitIds.forEach((id) => {
        if (unitListed(id)) unitCounts.set(id, (unitCounts.get(id) ?? 0) + 1);
      });
      f.tags.forEach((t) => tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1));
      const key = nextActionKey(sc);
      if (key) nextKeys.add(key);
    });

    // Every configured follow-up type, plus any other key present in the data.
    const followupTypes = getSalesProcessConfig().followup_types;
    const known = new Set(followupTypes.map((t) => t.type as string));
    const nextActions: FilterOption[] = [
      ...followupTypes.map((t) => ({ value: t.type as string, label: isAr ? t.label_ar : t.label_en })),
      ...[...nextKeys].filter((k) => !known.has(k)).map((k) => ({ value: k, label: nextActionTypeLabel(k, isAr) ?? k })),
    ];

    return {
      stage: toOpts('client_stage'),
      status: toOpts('client_status'),
      nextAction: nextActions,
      projects: withCounts(projectCounts, projectName),
      units: withCounts(unitCounts, unitName),
      // Schema tag options in their defined order, plus any stray stored value.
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

  if (!initialized) {
    return <div className="p-6 text-sm text-charcoal/50">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</div>;
  }
  if (!clientsModel) {
    return <div className="p-6 text-terracotta">{isAr ? 'نموذج العملاء غير موجود' : 'Clients model not found'}</div>;
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-4 p-4 sm:p-6">
      {whatsAppModals}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-chocolate">
          <Users size={22} className="text-copper" />
          {isAr ? 'عملائي' : 'My Clients'}
          <span className="text-sm font-semibold text-charcoal/40">
            ({visible.length === sales.length ? sales.length : `${visible.length} / ${sales.length}`})
          </span>
        </h1>
        {isManager && (
          <div className="inline-flex rounded-lg border border-sand/50 p-0.5 text-xs font-bold">
            {(['mine', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={`rounded-md px-2.5 py-1 transition ${scope === s ? 'bg-copper text-white' : 'text-charcoal/55 hover:text-charcoal'}`}
              >
                {s === 'mine' ? (isAr ? 'عملائي' : 'Mine') : (isAr ? 'كل العملاء' : 'All clients')}
              </button>
            ))}
          </div>
        )}
      </div>

      <SalesClientsFilterBar
        filters={filters}
        onChange={setFilters}
        options={options}
        isAr={isAr}
      />

      <ClientPagination {...pagination} isAr={isAr} />

      {sales.length === 0 ? (
        <div className="card p-10 text-center text-sm text-charcoal/50">
          {isAr ? 'لا يوجد عملاء مسندون إليك بعد.' : 'No clients are assigned to you yet.'}
        </div>
      ) : visible.length === 0 ? (
        <div className="card p-10 text-center text-sm text-charcoal/50">
          {isAr ? 'لا يوجد عملاء مطابقون في هذا العرض.' : 'No clients match this view.'}
        </div>
      ) : (
        <div className="space-y-2">
          {pagination.items.map((sc) => (
            <MyClientCard
              key={sc.view.id}
              sc={sc}
              isAr={isAr}
              now={now}
              returnTo="/sales-workspace/clients"
              onOpen={(id) => navigate(`/model/clients/${id}`)}
              onWhatsApp={openWhatsApp}
            />
          ))}
        </div>
      )}
      {visible.length > pagination.pageSize && <ClientPagination {...pagination} isAr={isAr} />}
    </div>
  );
}
