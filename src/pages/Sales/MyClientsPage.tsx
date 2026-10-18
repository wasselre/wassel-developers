import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Columns3, List, Users } from 'lucide-react';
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
import ClientBoard from './components/ClientBoard';
import { buildBoard, type BoardGrouping } from './lib/clientBoard';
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

function strings(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter((x): x is string => !!x);
  const s = str(v);
  return s ? [s] : [];
}

type Layout = 'list' | 'board';
const LAYOUT_KEY = 'sales_clients_layout';
const GROUPING_KEY = 'sales_clients_board_grouping';

const GROUPINGS: { key: BoardGrouping; ar: string; en: string; managerOnly?: boolean }[] = [
  { key: 'action', ar: 'ما يحتاج عمل', en: 'What needs doing' },
  { key: 'stage', ar: 'المرحلة', en: 'Stage' },
  { key: 'project', ar: 'المشروع', en: 'Project' },
  { key: 'rep', ar: 'مسؤول المبيعات', en: 'Sales rep', managerOnly: true },
  { key: 'source', ar: 'مصدر العميل', en: 'Lead source' },
  { key: 'budget', ar: 'الميزانية', en: 'Budget' },
  { key: 'age', ar: 'العملاء الجدد', en: 'New clients' },
];

/** A choice remembered per browser; storage can be missing or blocked. */
function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveChoice(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* not remembered — the choice still applies for this visit */
  }
}

/**
 * My Clients — the sales rep's own book of business. Reps see clients they own;
 * managers/admins can switch to everyone's clients. One list, narrowed by the
 * name/phone search and the field filters — shown as a paged list or as a
 * board of columns (components/ClientBoard.tsx).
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

  // List or board, and how the board groups — remembered per browser.
  const [layout, setLayoutState] = useState<Layout>(() => readChoice<Layout>(LAYOUT_KEY, ['list', 'board'], 'list'));
  const [groupingChoice, setGroupingState] = useState<BoardGrouping>(() =>
    readChoice<BoardGrouping>(GROUPING_KEY, GROUPINGS.map((g) => g.key), 'action'));
  const setLayout = (l: Layout) => { setLayoutState(l); saveChoice(LAYOUT_KEY, l); };
  const setGrouping = (g: BoardGrouping) => { setGroupingState(g); saveChoice(GROUPING_KEY, g); };
  const groupings = GROUPINGS.filter((g) => !g.managerOnly || isManager);
  const grouping: BoardGrouping = groupings.some((g) => g.key === groupingChoice) ? groupingChoice : 'action';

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

  // What the board reads beyond the client view: projects (main project
  // first, then the client's other project options), sources, created date.
  const boardFacts = useMemo(() => {
    const byId = new Map(scopedRecords.map((r) => [r.id, r]));
    const projectsModel = models.find((m) => m.name === 'all_projects');
    const projectNames = new Map(
      (projectsModel ? records[projectsModel.id] ?? [] : []).map((r) => [r.id, str((r.data as Record<string, unknown>).project_name)]),
    );
    const projects = new Map<string, { key: string; label: string }[]>();
    for (const sc of sales) {
      const out: { key: string; label: string }[] = [];
      const add = (pid: string | null, name: string | null) => {
        if (!pid || out.some((p) => p.key === pid)) return;
        out.push({ key: pid, label: projectNames.get(pid) ?? name ?? (isAr ? 'مشروع' : 'Project') });
      };
      add(ownerIdOf((byId.get(sc.view.id)?.data as Record<string, unknown> | undefined)?.main_project_id), null);
      sc.view.preferredProjects.forEach((p) => add(p.id, p.name));
      projects.set(sc.view.id, out);
    }
    return {
      projectsOf: (id: string) => projects.get(id) ?? [],
      createdAt: (id: string) => byId.get(id)?.created_at ?? null,
      sourcesOf: (id: string) => strings((byId.get(id)?.data as Record<string, unknown> | undefined)?.client_sources),
    };
  }, [scopedRecords, models, records, sales, isAr]);

  // Board columns — the same filtered, sorted clients as the list, all of them
  // (each column shows more on demand).
  const columns = useMemo(() => {
    if (layout !== 'board' || !clientsModel) return [];
    const toOpts = (slug: string) =>
      (fieldBySlug(clientsModel, slug)?.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }));
    // Stage columns follow the sales process (lifecycle order and labels);
    // any other schema option is a leftover, shown only while someone is in it.
    const processStages = getSalesProcessConfig().stages;
    const processValues = new Set<string>(processStages.map((s) => s.value));
    const stageOptions = [
      ...processStages.map((s) => ({ value: s.value as string, label: isAr ? s.label_ar : s.label_en })),
      ...toOpts('client_stage').filter((o) => !processValues.has(o.value)).map((o) => ({ ...o, optional: true })),
    ];
    return buildBoard(grouping, {
      rows: visible,
      stageOptions,
      sourceOptions: toOpts('client_sources'),
      ...boardFacts,
      now,
      isAr,
    });
  }, [layout, clientsModel, grouping, visible, boardFacts, now, isAr]);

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
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-sand/50 p-0.5 text-xs font-bold">
            {(['list', 'board'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLayout(l)}
                aria-pressed={layout === l}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${layout === l ? 'bg-copper text-white' : 'text-charcoal/55 hover:text-charcoal'}`}
              >
                {l === 'list' ? <List size={13} /> : <Columns3 size={13} />}
                {l === 'list' ? (isAr ? 'قائمة' : 'List') : (isAr ? 'لوحة' : 'Board')}
              </button>
            ))}
          </div>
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
      </div>

      <SalesClientsFilterBar
        filters={filters}
        onChange={setFilters}
        options={options}
        isAr={isAr}
      />

      {layout === 'board' ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
          <span className="text-charcoal/50">{isAr ? 'تجميع حسب' : 'Group by'}</span>
          {groupings.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => setGrouping(g.key)}
              aria-pressed={grouping === g.key}
              className={`rounded-full border px-2.5 py-1 transition ${
                grouping === g.key ? 'border-copper bg-copper text-white' : 'border-sand/60 bg-white text-charcoal/65 hover:border-copper/60'
              }`}
            >
              {isAr ? g.ar : g.en}
            </button>
          ))}
        </div>
      ) : (
        <ClientPagination {...pagination} isAr={isAr} />
      )}

      {sales.length === 0 ? (
        <div className="card p-10 text-center text-sm text-charcoal/50">
          {isAr ? 'لا يوجد عملاء مسندون إليك بعد.' : 'No clients are assigned to you yet.'}
        </div>
      ) : visible.length === 0 ? (
        <div className="card p-10 text-center text-sm text-charcoal/50">
          {isAr ? 'لا يوجد عملاء مطابقون في هذا العرض.' : 'No clients match this view.'}
        </div>
      ) : layout === 'board' ? (
        <ClientBoard
          columns={columns}
          projectName={(id) => boardFacts.projectsOf(id)[0]?.label ?? null}
          isAr={isAr}
          now={now}
          showOwner={isManager && scope === 'all'}
          showStage={grouping !== 'stage'}
          returnTo="/sales-workspace/clients"
          onOpen={(id) => navigate(`/model/clients/${id}`)}
          onWhatsApp={openWhatsApp}
        />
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
      {layout === 'list' && visible.length > pagination.pageSize && <ClientPagination {...pagination} isAr={isAr} />}
    </div>
  );
}
