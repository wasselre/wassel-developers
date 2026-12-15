import { useRef } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { number } from '@/components/ui/standard/format';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EmptyState } from '@/components/ui/standard/States';
import { useListState } from '@/components/ui/standard/useListState';
import { inventoryTotals, linkedId, STATUS_OPTIONS } from '@/lib/inventory/commercial';
import type { ProjectView } from '@/lib/projects/projectView';
import { normalizeForSearch } from '@/lib/recordSearch';
import type { AppRecord } from '@/types';
import { ProjectFilter } from './ProjectFilter';
import { inventoryText } from './inventoryText';
import { useReturnFocus } from './returnFocus';

type Totals = ReturnType<typeof inventoryTotals>;

interface ProjectRow {
  id: string;
  view: ProjectView;
  name: string;
  location: string;
  totals: Totals;
  handover: string;
  progress: number | null;
  [key: string]: unknown;
}

const VIEWS = ['all', 'open'] as const;
const PAGE = 50;

/**
 * The projects list (L1). From the top: the saved views «كل المشاريع» and «متاح للبيع» (the old checkbox), the search
 * (name, city, district), the construction stages as quick chips (one at a time, as the old dropdown), and the city and
 * project in «المزيد من التصفية»; each chosen filter is a removable chip (P8.4). Then the list: a table on a computer,
 * cards on a phone (P10); a row opens the project's page. The view, search and filters live in the address (F5).
 */
export function ProjectsList({ views, units, projectId, onProjectChange, onOpen, focusName, onFocused, language }: {
  views: ProjectView[];
  units: AppRecord[];
  projectId: string;
  onProjectChange: (id: string) => void;
  onOpen: (id: string) => void;
  focusName?: string | null;
  onFocused?: () => void;
  language: StandardLanguage;
}) {
  const root = useRef<HTMLDivElement>(null);
  useReturnFocus(root, focusName, onFocused);
  const t = inventoryText(language);
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();
  const list = useListState('projects', { view: 'all', extras: ['city'], pageSize: PAGE });
  const view = (VIEWS as readonly string[]).includes(list.view) ? list.view : 'all';
  const city = list.extras.city ?? '';
  const construction = list.filters[0] ?? '';
  const totalsOf = (id: string) => inventoryTotals(units.filter((u) => linkedId(u.data.project_id) === id));

  const all: ProjectRow[] = views.map((v) => {
    const progress = Number(v.raw.data.construction_progress);
    return {
      id: v.id,
      view: v,
      name: v.name ?? '—',
      location: [v.city, v.district].filter(Boolean).join(' · ') || '—',
      totals: totalsOf(v.id),
      handover: String(v.raw.data.handover_date ?? ''),
      progress: v.raw.data.construction_progress != null && Number.isFinite(progress) ? progress : null,
    };
  });
  const q = normalizeForSearch(list.search);
  // The old page's filters, in the same order (PARITY D1–D4, A12).
  const shown = (row: ProjectRow, withView = true) => (!q || normalizeForSearch([row.view.name, row.view.city, row.view.district].join(' ')).includes(q))
    && (!city || row.view.city === city)
    && (!construction || row.view.construction?.value === construction)
    && (!withView || view !== 'open' || row.totals.open > 0)
    && (!projectId || row.id === projectId);
  const rows = all.filter((row) => shown(row));
  const counts = { all: all.filter((row) => shown(row, false)).length, open: all.filter((row) => shown(row, false) && row.totals.open > 0).length };

  const cities = [...new Set(views.map((v) => v.city).filter((c): c is string => Boolean(c)))];
  const stages = [...new Map(views.filter((v) => v.construction).map((v) => [v.construction!.value, v.construction!])).values()];
  const stageLabel = (value: string) => {
    const stage = stages.find((s) => s.value === value);
    return stage ? (isAr ? stage.label_ar : stage.label_en) : value;
  };
  const projectName = views.find((v) => v.id === projectId)?.name ?? '—';
  const extraFilters: ActiveFilter[] = [
    ...(city ? [{ key: 'city', label: t.cityChip(city), onRemove: () => list.setExtra('city', '') }] : []),
    ...(projectId ? [{ key: 'project', label: t.projectChip(projectName), onRemove: () => onProjectChange('') }] : []),
  ];
  const cityChoice = cities.length <= 6
    ? (
      <ChoiceButtons
        label={t.city}
        options={[{ value: '', label: t.allCities }, ...cities.map((c) => ({ value: c, label: c }))]}
        value={city}
        onChange={(value) => list.setExtra('city', value)}
      />
    )
    : (
      <SearchPicker
        label={t.city}
        options={[{ value: '', label: t.allCities }, ...cities.map((c) => ({ value: c, label: c }))]}
        value={city}
        valueLabel={city || t.allCities}
        onChange={(value) => list.setExtra('city', value)}
        recentKey="inventory-projects-city"
      />
    );
  const moreFilters = (
    <div className="inventory-more-filters">
      {cityChoice}
      <ProjectFilter views={views} value={projectId} onChange={onProjectChange} language={language} />
    </div>
  );

  // The statuses the project has, with their counts; units with no status the list knows are «دون حالة» (none at all:
  // «متاحة 0»). Each pair stays on one line.
  const statusLine = (totals: Totals) => {
    const count = (value: string) => totals[value as keyof Totals] as number;
    const present = STATUS_OPTIONS.filter((s) => count(s.value) > 0);
    return (
    <span className="inventory-status-line">
      {(present.length || totals.unknown ? present : STATUS_OPTIONS.slice(0, 1)).map((s) => (
        <span key={s.value} className="inventory-nowrap">
          {isAr ? s.label_ar : s.label_en} <Num>{number(count(s.value))}</Num>
        </span>
      ))}
      {totals.unknown > 0 && <span className="inventory-nowrap">{isAr ? 'دون حالة' : 'No status'} <Num>{number(totals.unknown)}</Num></span>}
    </span>
    );
  };
  const columns: DataColumn<ProjectRow>[] = [
    { key: 'name', label: t.project, kind: 'text', primary: true, phone: 'title', render: (row) => <span>{row.name}</span> },
    { key: 'total', label: t.total, kind: 'number', phone: 'number', value: (row) => row.totals.total, render: (row) => <Num>{narrow ? t.unitsCount(row.totals.total) : number(row.totals.total)}</Num> },
    { key: 'location', label: t.location, kind: 'text', phone: 'fact', render: (row) => <span>{row.location}</span> },
    {
      key: 'construction',
      label: t.construction,
      kind: 'status',
      phone: 'chip',
      value: (row) => (row.view.construction ? stageLabel(row.view.construction.value) : ''),
      render: (row) => (row.view.construction
        ? <span className="inventory-nowrap"><StatusChip tone="sand">{stageLabel(row.view.construction.value)}</StatusChip></span>
        : <span>—</span>),
    },
    { key: 'handover', label: t.handover, kind: 'date', phone: 'fact', value: (row) => row.handover || null },
    {
      key: 'progress',
      label: t.progress,
      kind: 'number',
      phone: false,
      value: (row) => row.progress,
      render: (row) => (row.progress === null ? <span>—</span> : <Num>{`${number(row.progress)}%`}</Num>),
    },
    { key: 'statuses', label: t.unitStatuses, kind: 'text', phone: 'fact', render: (row) => statusLine(row.totals) },
  ];

  return (
    <div ref={root} className="inventory-section">
      <ListControls
        views={VIEWS.map((key) => ({ key, label: t.views[key], count: counts[key] }))}
        activeView={view}
        onViewChange={list.setView}
        search={list.search}
        onSearchChange={list.setSearch}
        searchLabel={t.searchProjects}
        searchPlaceholder={t.searchPlaceholder}
        quickFilters={stages.map((s) => ({ key: s.value, label: isAr ? s.label_ar : s.label_en }))}
        activeFilters={construction ? [construction] : []}
        // One stage at a time, as the old «الإنشاء» dropdown: a new chip replaces the one before.
        onActiveFiltersChange={(keys) => {
          const added = keys.find((key) => key !== construction);
          list.setFilters(added ? [added] : []);
        }}
        extraFilters={extraFilters}
        moreFilters={moreFilters}
        moreFiltersLabel={t.moreFilters}
        resultCount={rows.length}
        onClearFilters={() => {
          list.clear();
          if (projectId) onProjectChange('');
        }}
      />
      {/* The «متاح للبيع» view alone is not a filter ListControls reports on, so its empty line is said here (D8). */}
      {rows.length === 0 && all.length > 0 && view === 'open' && !list.filtered && !projectId && <EmptyState message={t.noMatch} />}
      <DataList
        rows={rows}
        columns={columns}
        onOpen={(row) => onOpen(row.id)}
        total={rows.length}
        filtered={list.filtered || Boolean(projectId) || view !== 'all'}
        resetKey={`${list.resetKey}|${projectId}`}
        limit={list.limit}
        onLimitChange={list.setLimit}
        sort={list.sort}
        onSortChange={list.setSort}
        empty={{ text: t.noProjects }}
      />
    </div>
  );
}
