// The sales list (P13.K2): the companies with their key-figure boxes as filters, one filter row, the table on a computer
// and compact cards on a phone; the same filtered companies on a map (SalesMap.tsx); «زيارات اليوم», the person's plan
// of visits (VisitsView.tsx); the brokers are the page's last view. Companies are added to the plan from the map's card
// or several at once from the list.
import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { ListControls, type ActiveFilter, type QuickFilter } from '@/components/ui/standard/ListControls';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { EmptyState } from '@/components/ui/standard/States';
import { SelectField } from '@/components/ui/standard/SelectField';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { searchMatches } from '@/components/ui/standard/search';
import { icons } from '@/components/ui/standard/icons';
import { money } from '@/components/ui/standard/format';
import type { StatusTone } from '@/components/ui/standard/Chips';
import type { HqSource } from '../../../data/hq';
import {
  BROKERS_MANAGE, BROKERS_VIEW, CHECKED, LEAD_SOURCES, OPEN_STAGES, SALES_MANAGE, SIZES, STAGES, VISITS, FOLLOWUPS, VISITS_ALL, VISITS_PLAN_ALL, isLate, isQuiet, loadBrokers, loadSales,
  type SalesBroker, type SalesList, type SalesRow,
} from '../../../data/sales';
import { useCan } from '../access';
import { useLoad } from '../ui';
import type { Navigate } from '../routes';
import { AddBroker, AddCompany } from './AddRecords';
import SalesMap from './SalesMap';
import { rememberOpenedFromMap } from './salesMapPins';
import { SalesState, dayWords, lateBy, ownerName, stageTone, stepWords, termsText, useSaveFailure, useSalesWords, whenWords } from './salesUi';
import FollowupsView from './FollowupsView';
import VisitsView from './VisitsView';
import { useVisitPlanner, type VisitPlanner } from './visitPlan';

const PAGE_SIZE = 50;
// The boxes answer the field questions first (owner, 21 Dec): whom we have not visited, whom we have, who is
// interested; then who needs following up. Each counts and filters the list and the map. Four, as P13.S3 allows:
// signed companies are the stage filter «تعاقد».
const BOXES = ['notvisited', 'visited', 'interested', 'late'] as const;
type Box = typeof BOXES[number];
const EXTRAS = ['stage', 'size', 'region', 'city', 'district', 'owner', 'checked', 'source'] as const;
const NO_OWNER = 'none';
/** The size filter's «لم يُقدَّر». */
const NO_SIZE = 'none';

type CompanyRow = DataRow & {
  id: string; name: string; stage: { label: string; tone: StatusTone }; city: string; owner: string; next: string;
  nextOn: string; lateBy: string; nextOnSort: string; lastContact: string; broker: string; late: string; closed: boolean;
  place: string; deal: number | null; planned: string; lastVisit: string;
};

/** «مهتمة»: past the first touch and still open — the companies worth following now. */
// «مهتمة»: the last visit found it interested (and it is still open), or it is past a first contact (a meeting, a demo,
// a trial). A company only called once, at «تواصل أولي», is not counted.
const LATER = new Set(['meeting', 'demo', 'trial']);
const interested = (row: SalesRow) => LATER.has(row.stage) || (row.lastVisitResult === 'interested' && row.stage !== 'lost' && row.stage !== 'won');

/** The city a company is filtered by: the picked city's Arabic name, else the research list's city text (one list). */
export const cityKey = (row: Pick<SalesRow, 'cityAr' | 'city'>) => (row.cityAr ?? row.city?.trim()) || '';
const named = (ar: string | null, en: string | null, language: string) => (language === 'en' ? en || ar : ar || en) ?? '';

export type SalesView = 'companies' | 'map' | 'visits' | 'followups' | 'brokers';

export default function SalesListPage({ source, view, focus, navigate }: {
  source: HqSource; view: SalesView; focus?: string; navigate: Navigate;
}) {
  const { w } = useSalesWords();
  const phone = useNarrowScreen();
  const seeBrokers = useCan(BROKERS_VIEW);
  const canAddCompany = useCan(SALES_MANAGE);
  const canAddBroker = useCan(BROKERS_MANAGE);
  const planOwn = useCan(VISITS);
  const planAll = useCan(VISITS_ALL);
  const planOthers = useCan(VISITS_PLAN_ALL);
  const seeVisits = planOwn || planAll || planOthers;
  const seeFollowups = useCan(FOLLOWUPS);
  const [state, reload, , refresh] = useLoad(() => loadSales(source), [source]);
  const [adding, setAdding] = useState(false);
  const [brokerCount, setBrokerCount] = useState<number | undefined>(undefined);
  const shown: SalesView = view === 'brokers' ? (seeBrokers ? 'brokers' : 'companies') : view === 'visits' ? (seeVisits ? 'visits' : 'companies')
    : view === 'followups' ? (seeFollowups ? 'followups' : 'companies') : view;
  const ownPage = shown === 'visits' || shown === 'followups';
  const ready = state.kind === 'ready' ? state.data : null;
  const failure = useSaveFailure();
  const planner = useVisitPlanner(source, ready, refresh, failure.report);
  const goTo = (key: string) => navigate(key === 'companies' ? { name: 'sales' } : { name: 'sales', view: key as Exclude<SalesView, 'companies'> });
  // P13.S1.6: the page's views sit in the header row; each only for those who may see it. P6.1: a phone shows three (the
  // day's work first) and the rest under «المزيد»; one opened from there takes the third place.
  const allViews = [{ key: 'companies', label: w.companies }, { key: 'map', label: w.map }, ...(seeVisits ? [{ key: 'visits', label: w.visits }] : []),
    ...(seeFollowups ? [{ key: 'followups', label: w.followups }] : []), ...(seeBrokers ? [{ key: 'brokers', label: w.brokers }] : [])];
  const crowded = phone && allViews.length > 3;
  const first = [...allViews.filter((one) => one.key !== 'map' && one.key !== 'brokers'), ...allViews.filter((one) => one.key === 'map' || one.key === 'brokers')].slice(0, 3);
  const shownViews = !crowded ? allViews : first.some((one) => one.key === shown) ? first : [...first.slice(0, 2), ...allViews.filter((one) => one.key === shown)];
  const views = (
    <div className="flex min-w-0 items-center gap-2">
      <ViewSwitch id="sales-views" panelId="sales-panel" label={w.viewsLabel} items={shownViews} value={shown} onChange={goTo} />
      {crowded && (
        <ActionsMenu compact label={w.moreViews}
          items={allViews.filter((one) => !shownViews.includes(one)).map((one) => ({ key: one.key, label: one.label, onClick: () => goTo(one.key) }))} />
      )}
    </div>
  );
  // A phone's map is the whole screen with its card at the bottom: no bar over it.
  const primary = ownPage ? undefined : shown !== 'brokers'
    ? (canAddCompany && ready && !(phone && shown === 'map') ? { label: w.addCompany, onClick: () => setAdding(true) } : undefined)
    : (canAddBroker ? { label: w.addBroker, onClick: () => setAdding(true) } : undefined);

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {/* L1.1: the count sits beside the title, so the filter row does not repeat it (P13.S5.6). */}
      <PageTop title={w.title} count={ownPage ? undefined : shown !== 'brokers' ? ready?.items.length : brokerCount} views={views} primary={primary} phone={phone} />
      {failure.banner}
      {planner.window}
      <div id="sales-panel" role="tabpanel" aria-labelledby={viewSwitchTabId('sales-views', shown)}
        className="flex flex-col gap-4">
        {shown === 'visits' ? (
          <VisitsView source={source} navigate={navigate} onPlanChanged={refresh} companies={ready?.items} />
        ) : shown === 'followups' ? (
          <FollowupsView source={source} navigate={navigate} onChanged={refresh} />
        ) : shown === 'brokers' ? (
          <BrokersView source={source} navigate={navigate} adding={adding} onAddingEnd={() => setAdding(false)} onAdd={() => setAdding(true)}
            onCount={setBrokerCount} />
        ) : (
          <>
            <SalesState state={state} onRetry={reload} loading={w.loadingCompanies} failed={w.listFailed} denied={w.noAccess} />
            {ready && (ready.items.length === 0
              ? <EmptyState message={w.companiesEmpty} action={canAddCompany ? { label: w.addCompany, icon: <icons.plus />, onClick: () => setAdding(true) } : undefined} />
              : <Companies data={ready} navigate={navigate} phone={phone} map={shown === 'map'} focus={focus} planner={planner} />)}
            {ready && (
              <AddCompany source={source} open={adding} onClose={() => setAdding(false)} existing={ready.items}
                onAdded={(id) => navigate({ name: 'salesCompany', id })} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Companies({ data, navigate, phone, map, focus, planner }: {
  data: SalesList; navigate: Navigate; phone: boolean; map: boolean; focus?: string; planner: VisitPlanner;
}) {
  const { language, w } = useSalesWords();
  const list = useListState('sales', { extras: [...EXTRAS], pageSize: PAGE_SIZE });
  const [selected, setSelected] = useState<string[]>([]);
  const sizeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of data.items) counts.set(row.size ?? NO_SIZE, (counts.get(row.size ?? NO_SIZE) ?? 0) + 1);
    return counts;
  }, [data.items]);
  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of data.items) counts.set(row.stage, (counts.get(row.stage) ?? 0) + 1);
    return counts;
  }, [data.items]);
  const { today, items, owners, brokersVisible } = data;
  const view = (BOXES as readonly string[]).includes(list.view) ? list.view as Box : '';
  const extra = (name: typeof EXTRAS[number]) => list.extras[name] ?? '';

  // Each company's flags once per load, so typing in the search does not recount about 900 rows.
  const flags = useMemo(() => new Map(items.map((row) => [row.id, {
    notvisited: !row.lastVisitAt, visited: Boolean(row.lastVisitAt), interested: interested(row),
    late: isLate(row, today), quiet: isQuiet(row, today),
  }])), [items, today]);
  const counts = useMemo(() => {
    const result = { notvisited: 0, visited: 0, interested: 0, late: 0 };
    for (const flag of flags.values()) for (const box of BOXES) if (flag[box]) result[box] += 1;
    return result;
  }, [flags]);
  // The place filters offer only what the companies have, each narrowed by the level above it.
  const places = useMemo(() => {
    const regions = new Map<string, string>();
    const cities = new Map<string, string>();
    const districts = new Map<string, string>();
    for (const row of items) {
      if (row.regionId) regions.set(row.regionId, named(row.regionAr, row.regionEn, language));
      if (extra('region') && row.regionId !== extra('region')) continue;
      const city = cityKey(row);
      if (city) cities.set(city, row.cityAr ? named(row.cityAr, row.cityEn, language) : city);
      if (extra('city') && city !== extra('city')) continue;
      if (row.districtId) districts.set(row.districtId, named(row.districtAr, row.districtEn, language));
    }
    const sorted = (map: Map<string, string>) => [...map].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'ar'));
    return { regions: sorted(regions), cities: sorted(cities), districts: sorted(districts) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, language, extra('region'), extra('city')]);

  const matching = useMemo(() => items.filter((row) => {
    const flag = flags.get(row.id)!;
    if (view && !flag[view]) return false;
    if (list.filters.includes('nonext') && (!OPEN_STAGES.includes(row.stage) || row.nextStep)) return false;
    if (list.filters.includes('broker') && !(row.brokers && row.brokers.length > 0)) return false;
    if (list.filters.includes('quiet') && !flag.quiet) return false;
    if (extra('stage') && row.stage !== extra('stage')) return false;
    if (extra('size') && (extra('size') === NO_SIZE ? Boolean(row.size) : row.size !== extra('size'))) return false;
    if (extra('region') && row.regionId !== extra('region')) return false;
    if (extra('city') && cityKey(row) !== extra('city')) return false;
    if (extra('district') && row.districtId !== extra('district')) return false;
    if (extra('owner') && (extra('owner') === NO_OWNER ? row.ownerId !== null : row.ownerId !== extra('owner'))) return false;
    if (extra('checked') && row.checked !== extra('checked')) return false;
    if (extra('source') && row.source !== extra('source')) return false;
    return !list.search.trim() || searchMatches(list.search, row.name, row.city ?? undefined, row.cityAr ?? undefined, row.districtAr ?? undefined,
      row.nextStep ?? undefined, ...(row.brokers ?? []));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [items, flags, view, list.search, list.filters.join(','), EXTRAS.map(extra).join('|')]);

  const rows = useMemo(() => matching.map((row): CompanyRow => toRow(row)), [matching, language, data.myVisits]); // eslint-disable-line react-hooks/exhaustive-deps
  // A company already in the person's plan for today or tomorrow says so beside its name.
  function plannedWords(id: string): string {
    const visit = planner.can ? planner.of(id) : null;
    if (!visit) return '';
    return visit.status === 'visited' ? w.visitedToday : visit.day === planner.today ? w.inToday : w.inTomorrow;
  }
  function toRow(row: SalesRow): CompanyRow {
    const lateness = flags.get(row.id)!.late ? lateBy(row.nextStepOn!, today, language) : '';
    const late = lateness ? `${w.colNext} ${lateness}` : '';
    const next = stepWords(row.nextStep, w) || (OPEN_STAGES.includes(row.stage) ? w.notSet : '');
    return {
      id: row.id,
      name: row.name,
      stage: { label: w.stage[row.stage], tone: stageTone(row.stage) },
      city: row.city ?? '',
      owner: ownerName(owners, row.ownerId, w.noName) ?? '',
      next,
      nextOn: row.nextStepOn ? dayWords(row.nextStepOn, today, w, language) : '',
      nextOnSort: row.nextStepOn ?? '',
      lateBy: lateness,
      lastContact: row.lastContactAt ? whenWords(row.lastContactAt, language, new Date(), true) : w.notYet,
      broker: (row.brokers ?? []).join('، '),
      late,
      closed: row.stage === 'lost',
      place: row.districtId ? named(row.districtAr, row.districtEn, language) : row.cityId ? named(row.cityAr, row.cityEn, language) : row.city ?? '',
      deal: row.dealValueSar === null ? null : Number(row.dealValueSar),
      planned: plannedWords(row.id),
      lastVisit: row.lastVisitAt
        ? `${whenWords(row.lastVisitAt, language, new Date(), true)}${row.lastVisitResult ? ` · ${w.visitResult[row.lastVisitResult]}` : ''}` : '',
    };
  }

  // U4: one line a row on a computer — the step cut with «…», its day and lateness in their own column; the city is a
  // filter and on the company page, so the row keeps room for the name. U8: a phone card
  // is the name, the stage (with its lateness) and the step with its day, without labels.
  const text = (value: string, cut = false) => (value ? <bdi className={cut ? 'block max-w-[18rem] truncate' : undefined} title={cut ? value : undefined}>{value}</bdi> : '—');
  const plannedMark = (row: CompanyRow) => (row.planned ? (
    <span className="ms-2 inline-flex items-center align-middle text-brand-copper" title={row.planned}>
      <CalendarCheck aria-hidden="true" size={16} /><span className="sr-only">{row.planned}</span>
    </span>
  ) : null);
  const columns: DataColumn<CompanyRow>[] = phone ? [
    { key: 'name', label: w.colCompany, kind: 'text', primary: true, phone: 'title', render: (row) => <>{text(row.name)}{plannedMark(row)}</> },
    { key: 'stage', label: w.colStage, kind: 'status', phone: 'chip' },
    { key: 'next', label: '', kind: 'text', phone: 'fact',
      render: (row) => (row.next ? <bdi>{row.next}{row.nextOn ? ` · ${row.nextOn}` : ''}</bdi> : '—') },
    // In the street the question is whether we have been there: the last visit on the card itself.
    { key: 'lastVisit', label: w.colLastVisit, kind: 'text', phone: 'fact',
      render: (row) => (row.lastVisit || '') },
  ] : [
    { key: 'name', label: w.colCompany, kind: 'text', primary: true, render: (row) => <span className="whitespace-nowrap"><bdi>{row.name}</bdi>{plannedMark(row)}</span> },
    { key: 'stage', label: w.colStage, kind: 'status' },
    { key: 'next', label: w.colNext, kind: 'text', render: (row) => text(row.next, true) },
    { key: 'nextOn', label: w.colNextOn, kind: 'text', render: (row) => (row.nextOn ? (
      <span className="whitespace-nowrap">{row.nextOn}{row.lateBy && <span className="block text-sm font-bold text-[#8E2F22]">{row.lateBy}</span>}</span>
    ) : '—') },
    { key: 'lastVisit', label: w.colLastVisit, kind: 'text', render: (row) => (row.lastVisit ? <span className="whitespace-nowrap">{row.lastVisit}</span> : '—') },
    { key: 'place', label: w.colPlace, kind: 'text', render: (row) => text(row.place, true) },
    { key: 'owner', label: w.colOwner, kind: 'text', render: (row) => text(row.owner) },
    { key: 'lastContact', label: w.colLastContact, kind: 'text', render: (row) => <span className="whitespace-nowrap">{row.lastContact}</span> },
    ...(brokersVisible ? [{ key: 'broker', label: w.colBroker, kind: 'text' as const, render: (row: CompanyRow) => text(row.broker, true) }] : []),
    // Sortable like every money column; an empty value is a dash.
    { key: 'deal', label: w.colDeal, kind: 'money' },
  ];

  const figures: KeyFigureItem[] = [
    { key: 'notvisited', label: w.notVisitedFilter, value: counts.notvisited },
    { key: 'visited', label: w.visitedFilter, value: counts.visited },
    { key: 'interested', label: w.interestedFilter, value: counts.interested, hint: w.meetingsThisWeek(String(data.meetingsThisWeek)) },
    { key: 'late', label: w.late, value: counts.late, tone: counts.late > 0 ? 'danger' : 'default' },
  ];
  const quickFilters: QuickFilter[] = [
    { key: 'quiet', label: w.quiet },
    { key: 'nonext', label: w.noNextStep },
    ...(brokersVisible ? [{ key: 'broker', label: w.fromBroker }] : []),
  ];
  // A filter an older link still carries (the visit chips became boxes on 21 Dec) is dropped: nothing shows it.
  const activeFilters = list.filters.filter((key) => quickFilters.some((filter) => filter.key === key));
  const boxes = <KeyFigures label={w.figuresLabel} items={figures} selected={view || null} onSelect={(key) => list.setView(key === view ? '' : key)} />;

  const ownerOptions = [{ value: '', label: w.allOwners }, ...owners.map((owner) => ({ value: owner.id, label: ownerName(owners, owner.id, w.noName) ?? '—' })), { value: NO_OWNER, label: w.noOwner }];
  const choices: Record<typeof EXTRAS[number], { label: string; options: { value: string; label: string }[] }> = {
    // Each stage with its count: «تعاقد (4)» says how many signed now that it has no box.
    stage: { label: w.stageFilter, options: [{ value: '', label: w.allStages }, ...STAGES.map((stage) => ({ value: stage, label: w.sizeOption(w.stage[stage], stageCounts.get(stage) ?? 0) }))] },
    // Each size with how many companies have it, so «لم يُقدَّر» shows how much is still unknown.
    size: { label: w.sizeFilter, options: [{ value: '', label: w.allSizes },
      ...SIZES.map((size) => ({ value: size, label: w.sizeOption(w.sizes[size], sizeCounts.get(size) ?? 0) })),
      { value: NO_SIZE, label: w.sizeOption(w.noSize, sizeCounts.get(NO_SIZE) ?? 0) }] },
    region: { label: w.regionFilter, options: [{ value: '', label: w.allRegions }, ...places.regions] },
    city: { label: w.cityFilter, options: [{ value: '', label: w.allCities }, ...places.cities] },
    district: { label: w.districtFilter, options: [{ value: '', label: w.allDistricts }, ...places.districts] },
    owner: { label: w.ownerFilter, options: ownerOptions },
    checked: { label: w.checkedFilter, options: [{ value: '', label: w.allChecked }, ...CHECKED.map((value) => ({ value, label: w.checked[value] }))] },
    source: { label: w.sourceFilter, options: [{ value: '', label: w.allSources }, ...LEAD_SOURCES.map((value) => ({ value, label: w.source[value] }))] },
  };
  const moreFilters = (
    <div className="flex flex-col gap-4">
      {EXTRAS.map((name) => (
        <SelectField key={name} label={choices[name].label} value={extra(name)} options={choices[name].options}
          onChange={(value) => {
            list.setExtra(name, value);
            if (name === 'region') { list.setExtra('city', ''); list.setExtra('district', ''); }
            if (name === 'city') list.setExtra('district', '');
          }} />
      ))}
    </div>
  );
  const extraFilters: ActiveFilter[] = EXTRAS.filter((name) => extra(name)).map((name) => ({
    key: name,
    label: `${choices[name].label}: ${choices[name].options.find((option) => option.value === extra(name))?.label ?? extra(name)}`,
    onRemove: () => list.setExtra(name, ''),
  }));

  const controls = (
    <ListControls
      search={list.search}
      onSearchChange={list.setSearch}
      searchLabel={w.searchCompanies}
      searchPlaceholder={w.searchCompanies}
      quickFilters={quickFilters}
      activeFilters={activeFilters}
      onActiveFiltersChange={list.setFilters}
      extraFilters={extraFilters}
      moreFilters={moreFilters}
      outsideFiltersOn={view ? 1 : 0}
      resultCount={rows.length}
      onClearFilters={list.clear}
      totalShownElsewhere
    />
  );

  return (
    <>
      {/* A phone's map keeps the screen for the map (UI-M2): the boxes and filters open from its «بحث وتصفية». */}
      {!(phone && map) && boxes}
      {!(phone && map) && controls}
      {map ? <SalesMap rows={matching} data={data} navigate={navigate} focusId={focus} phone={phone} planner={planner}
        filters={phone ? <>{boxes}{controls}</> : undefined} filtersOn={activeFilters.length + extraFilters.length + (view ? 1 : 0) + (list.search.trim() ? 1 : 0)} /> : <DataList
        rows={rows}
        columns={columns}
        // Several companies into today's or tomorrow's visits at once.
        selectedKeys={planner.canAny ? selected : undefined}
        onSelectionChange={planner.canAny ? setSelected : undefined}
        selectionActions={planner.canAny ? [
          ...(planner.can ? [
          { key: 'today', label: w.addToday, onClick: (chosen: CompanyRow[]) => { setSelected([]); void planner.add(chosen.map((row) => ({ id: row.id, name: row.name })), false); } },
          { key: 'tomorrow', label: w.addTomorrowLong, tone: 'secondary' as const, onClick: (chosen: CompanyRow[]) => { setSelected([]); void planner.add(chosen.map((row) => ({ id: row.id, name: row.name })), true); } },
          ] : []),
          { key: 'other', label: w.otherDayOrPerson, tone: 'secondary' as const, onClick: (chosen: CompanyRow[]) => { setSelected([]); planner.choose(chosen.map((row) => ({ id: row.id, name: row.name }))); } },
        ] : undefined}
        onOpen={(row) => { rememberOpenedFromMap(null); navigate({ name: 'salesCompany', id: row.id }); }}
        lateReason={(row) => row.late || undefined}
        lateReasonLine={phone}
        quietRow={(row) => row.closed}
        openCue
        totalShownElsewhere
        total={rows.length}
        filtered={list.filtered}
        resetKey={list.resetKey}
        limit={list.limit}
        onLimitChange={list.setLimit}
        empty={{ text: w.viewEmpty }}
      />}
    </>
  );
}

type BrokerRow = DataRow & {
  id: string; name: string; kind: string; terms: string; referred: number; won: number; due: number; paidSar: number;
  status: { label: string; tone: StatusTone } | null; inactive: boolean;
};
const BROKER_BOXES = ['due', 'paid', 'inactive'] as const;

function BrokersView({ source, navigate, adding, onAddingEnd, onAdd, onCount }: {
  source: HqSource; navigate: Navigate; adding: boolean; onAddingEnd: () => void; onAdd: () => void; onCount: (count: number | undefined) => void;
}) {
  const { language, w } = useSalesWords();
  const canAdd = useCan(BROKERS_MANAGE);
  const [state, reload] = useLoad(() => loadBrokers(source), [source]);
  const list = useListState('brokers', { pageSize: PAGE_SIZE });
  const items = useMemo(() => (state.kind === 'ready' ? state.data.items : []), [state]);
  useEffect(() => { onCount(state.kind === 'ready' ? items.length : undefined); }, [state, items, onCount]);
  const view = (BROKER_BOXES as readonly string[]).includes(list.view) ? list.view : '';
  const isIn = (broker: SalesBroker, box: string) => (box === 'due' ? broker.due > 0 : box === 'paid' ? broker.paid > 0 : !broker.active);
  const rows = useMemo(() => items
    .filter((broker) => (!view || isIn(broker, view)) && (!list.search.trim() || searchMatches(list.search, broker.name, broker.phone ?? undefined)))
    .map((broker): BrokerRow => ({
      id: broker.id,
      name: broker.name,
      kind: broker.kind === 'company' ? w.companyKind : w.person,
      terms: termsText(broker.commissionKind, broker.commissionPercent, broker.commissionSar, w, language),
      referred: broker.referred,
      won: broker.won,
      due: broker.due,
      paidSar: Number(broker.paidSar),
      status: broker.active ? null : { label: w.inactive, tone: 'quiet' },
      inactive: !broker.active,
    })), [items, view, list.search, w, language]); // eslint-disable-line react-hooks/exhaustive-deps
  // A percentage commission has no amount until the first-year subscription is known, so the due box counts and its
  // hint says plainly how much of it is fixed money and how many are percentages (no total that mixes the two).
  const dueFixed = items.reduce((sum, broker) => sum + Number(broker.dueFixedSar), 0);
  const duePercent = items.reduce((sum, broker) => sum + broker.duePercent, 0);
  const figures: KeyFigureItem[] = [
    { key: 'due', label: w.dueBox, value: items.reduce((sum, broker) => sum + broker.due, 0),
      hint: w.dueHint(dueFixed > 0 ? money(dueFixed, language) : '', duePercent) || undefined },
    { key: 'paid', label: w.paidBox, value: money(items.reduce((sum, broker) => sum + Number(broker.paidSar), 0), language), kind: 'figure' },
    { key: 'inactive', label: w.inactiveBox, value: items.filter((broker) => !broker.active).length },
  ];
  const columns: DataColumn<BrokerRow>[] = [
    { key: 'name', label: w.broker, kind: 'text', primary: true, phone: 'title', render: (row) => <bdi>{row.name}</bdi> },
    { key: 'status', label: w.colStatus, kind: 'status', phone: 'chip' },
    { key: 'kind', label: w.colKind, kind: 'text', phone: 'fact' },
    { key: 'terms', label: w.colTerms, kind: 'text', phone: 'fact' },
    { key: 'referred', label: w.colReferred, kind: 'number', phone: false },
    { key: 'won', label: w.colWon, kind: 'number', phone: false },
    { key: 'due', label: w.colDue, kind: 'number', phone: false },
    { key: 'paidSar', label: w.colPaid, kind: 'money', phone: false },
  ];
  return (
    <>
      <SalesState state={state} onRetry={reload} loading={w.loadingCompanies} failed={w.brokersFailed} denied={w.noBrokersAccess} />
      {state.kind === 'ready' && (items.length === 0
        ? <EmptyState message={w.brokersEmpty} action={canAdd ? { label: w.addBroker, icon: <icons.plus />, onClick: onAdd } : undefined} />
        : (
          <>
            <KeyFigures label={w.brokersLabel} items={figures} selected={view || null} onSelect={(key) => list.setView(key === view ? '' : key)} />
            <ListControls search={list.search} onSearchChange={list.setSearch} searchLabel={w.searchBrokers} searchPlaceholder={w.searchBrokers}
              quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} outsideFiltersOn={view ? 1 : 0}
              resultCount={rows.length} onClearFilters={list.clear} totalShownElsewhere />
            <DataList rows={rows} columns={columns} onOpen={(row) => navigate({ name: 'salesBroker', id: row.id })} openCue
              quietRow={(row) => row.inactive} totalShownElsewhere total={rows.length} filtered={list.filtered} resetKey={list.resetKey}
              limit={list.limit} onLimitChange={list.setLimit} empty={{ text: w.brokersViewEmpty }} />
          </>
        ))}
      <AddBroker source={source} open={adding} onClose={onAddingEnd} onAdded={(id) => navigate({ name: 'salesBroker', id })} />
    </>
  );
}
