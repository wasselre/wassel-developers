// The sales list (P13.K2): the companies with their key-figure boxes as filters, one filter row, the table on a computer
// and compact cards on a phone; the brokers are the page's second view.
import { useEffect, useMemo, useState } from 'react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { ListControls, type ActiveFilter, type QuickFilter } from '@/components/ui/standard/ListControls';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { EmptyState } from '@/components/ui/standard/States';
import { SelectField } from '@/components/ui/standard/SelectField';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useListState } from '@/components/ui/standard/useListState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { searchMatches } from '@/components/ui/standard/search';
import { icons } from '@/components/ui/standard/icons';
import { money } from '@/components/ui/standard/format';
import type { StatusTone } from '@/components/ui/standard/Chips';
import type { HqSource } from '../../../data/hq';
import {
  BROKERS_MANAGE, BROKERS_VIEW, CHECKED, LEAD_SOURCES, OPEN_STAGES, SALES_MANAGE, STAGES, isLate, isQuiet, loadBrokers, loadSales,
  type SalesBroker, type SalesList, type SalesRow,
} from '../../../data/sales';
import { useCan } from '../access';
import { useLoad } from '../ui';
import type { Navigate } from '../routes';
import { AddBroker, AddCompany } from './AddRecords';
import { SalesState, dayWords, lateBy, ownerName, stageTone, termsText, useSalesWords, whenWords } from './salesUi';

const PAGE_SIZE = 50;
const BOXES = ['late', 'open', 'quiet', 'won'] as const;
type Box = typeof BOXES[number];
const EXTRAS = ['stage', 'city', 'owner', 'checked', 'source'] as const;
const NO_OWNER = 'none';

type CompanyRow = DataRow & {
  id: string; name: string; stage: { label: string; tone: StatusTone }; city: string; owner: string; next: string;
  nextOn: string; lateBy: string; nextOnSort: string; lastContact: string; broker: string; late: string; closed: boolean;
};

export default function SalesListPage({ source, view, navigate }: { source: HqSource; view: 'companies' | 'brokers'; navigate: Navigate }) {
  const { w } = useSalesWords();
  const phone = useNarrowScreen();
  const seeBrokers = useCan(BROKERS_VIEW);
  const canAddCompany = useCan(SALES_MANAGE);
  const canAddBroker = useCan(BROKERS_MANAGE);
  const [state, reload] = useLoad(() => loadSales(source), [source]);
  const [adding, setAdding] = useState(false);
  const [brokerCount, setBrokerCount] = useState<number | undefined>(undefined);
  const shown = view === 'brokers' && seeBrokers ? 'brokers' : 'companies';
  const ready = state.kind === 'ready' ? state.data : null;
  // P13.S1.6: the page's two views sit in the header row; brokers only for those who may see them.
  const views = seeBrokers ? (
    <ViewSwitch id="sales-views" panelId="sales-panel" label={w.viewsLabel}
      items={[{ key: 'companies', label: w.companies }, { key: 'brokers', label: w.brokers }]}
      value={shown} onChange={(key) => navigate(key === 'brokers' ? { name: 'sales', view: 'brokers' } : { name: 'sales' })} />
  ) : undefined;
  const primary = shown === 'companies'
    ? (canAddCompany && ready ? { label: w.addCompany, onClick: () => setAdding(true) } : undefined)
    : (canAddBroker ? { label: w.addBroker, onClick: () => setAdding(true) } : undefined);

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
      {/* L1.1: the count sits beside the title, so the filter row does not repeat it (P13.S5.6). */}
      <PageTop title={w.title} count={shown === 'companies' ? ready?.items.length : brokerCount} views={views} primary={primary} phone={phone} />
      <div id="sales-panel" role={views ? 'tabpanel' : undefined} aria-labelledby={views ? viewSwitchTabId('sales-views', shown) : undefined}
        className="flex flex-col gap-4">
        {shown === 'brokers' ? (
          <BrokersView source={source} navigate={navigate} adding={adding} onAddingEnd={() => setAdding(false)} onAdd={() => setAdding(true)}
            onCount={setBrokerCount} />
        ) : (
          <>
            <SalesState state={state} onRetry={reload} loading={w.loadingCompanies} failed={w.listFailed} denied={w.noAccess} />
            {ready && (ready.items.length === 0
              ? <EmptyState message={w.companiesEmpty} action={canAddCompany ? { label: w.addCompany, icon: <icons.plus />, onClick: () => setAdding(true) } : undefined} />
              : <Companies data={ready} navigate={navigate} phone={phone} />)}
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

function Companies({ data, navigate, phone }: { data: SalesList; navigate: Navigate; phone: boolean }) {
  const { language, w } = useSalesWords();
  const list = useListState('sales', { extras: [...EXTRAS], pageSize: PAGE_SIZE });
  const { today, items, owners, brokersVisible } = data;
  const view = (BOXES as readonly string[]).includes(list.view) ? list.view as Box : '';
  const extra = (name: typeof EXTRAS[number]) => list.extras[name] ?? '';

  // Each company's flags once per load, so typing in the search does not recount about 900 rows.
  const flags = useMemo(() => new Map(items.map((row) => [row.id, {
    late: isLate(row, today), quiet: isQuiet(row, today), open: OPEN_STAGES.includes(row.stage), won: row.stage === 'won',
  }])), [items, today]);
  const counts = useMemo(() => {
    const result = { late: 0, open: 0, quiet: 0, won: 0 };
    for (const flag of flags.values()) for (const box of BOXES) if (flag[box]) result[box] += 1;
    return result;
  }, [flags]);
  const cities = useMemo(() => [...new Set(items.map((row) => row.city).filter((city): city is string => Boolean(city)))]
    .sort((a, b) => a.localeCompare(b, 'ar')), [items]);

  const matching = useMemo(() => items.filter((row) => {
    const flag = flags.get(row.id)!;
    if (view && !flag[view]) return false;
    if (list.filters.includes('nonext') && (!OPEN_STAGES.includes(row.stage) || row.nextStep)) return false;
    if (list.filters.includes('broker') && !(row.brokers && row.brokers.length > 0)) return false;
    if (extra('stage') && row.stage !== extra('stage')) return false;
    if (extra('city') && row.city !== extra('city')) return false;
    if (extra('owner') && (extra('owner') === NO_OWNER ? row.ownerId !== null : row.ownerId !== extra('owner'))) return false;
    if (extra('checked') && row.checked !== extra('checked')) return false;
    if (extra('source') && row.source !== extra('source')) return false;
    return !list.search.trim() || searchMatches(list.search, row.name, row.city ?? undefined, row.nextStep ?? undefined, ...(row.brokers ?? []));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [items, flags, view, list.search, list.filters.join(','), EXTRAS.map(extra).join('|')]);

  const rows = useMemo(() => matching.map((row): CompanyRow => toRow(row)), [matching, language]); // eslint-disable-line react-hooks/exhaustive-deps
  function toRow(row: SalesRow): CompanyRow {
    const lateness = flags.get(row.id)!.late ? lateBy(row.nextStepOn!, today, language) : '';
    const late = lateness ? `${w.colNext} ${lateness}` : '';
    const next = row.nextStep ?? (OPEN_STAGES.includes(row.stage) ? w.notSet : '');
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
    };
  }

  // U4: one line a row on a computer — the step cut with «…», its day and lateness in their own column; the city is a
  // filter and on the company page, so the row keeps room for the name. U8: a phone card
  // is the name, the stage (with its lateness) and the step with its day, without labels.
  const text = (value: string, cut = false) => (value ? <bdi className={cut ? 'block max-w-[18rem] truncate' : undefined} title={cut ? value : undefined}>{value}</bdi> : '—');
  const columns: DataColumn<CompanyRow>[] = phone ? [
    { key: 'name', label: w.colCompany, kind: 'text', primary: true, phone: 'title', render: (row) => text(row.name) },
    { key: 'stage', label: w.colStage, kind: 'status', phone: 'chip' },
    { key: 'next', label: '', kind: 'text', phone: 'fact',
      render: (row) => (row.next ? <bdi>{row.next}{row.nextOn ? ` · ${row.nextOn}` : ''}</bdi> : '—') },
  ] : [
    { key: 'name', label: w.colCompany, kind: 'text', primary: true, render: (row) => <bdi className="whitespace-nowrap">{row.name}</bdi> },
    { key: 'stage', label: w.colStage, kind: 'status' },
    { key: 'next', label: w.colNext, kind: 'text', render: (row) => text(row.next, true) },
    { key: 'nextOn', label: w.colNextOn, kind: 'text', render: (row) => (row.nextOn ? (
      <span className="whitespace-nowrap">{row.nextOn}{row.lateBy && <span className="block text-sm font-bold text-[#8E2F22]">{row.lateBy}</span>}</span>
    ) : '—') },
    { key: 'owner', label: w.colOwner, kind: 'text', render: (row) => text(row.owner) },
    { key: 'lastContact', label: w.colLastContact, kind: 'text', render: (row) => <span className="whitespace-nowrap">{row.lastContact}</span> },
    ...(brokersVisible ? [{ key: 'broker', label: w.colBroker, kind: 'text' as const, render: (row: CompanyRow) => text(row.broker, true) }] : []),
  ];

  const figures: KeyFigureItem[] = [
    { key: 'late', label: w.late, value: counts.late, tone: counts.late > 0 ? 'danger' : 'default' },
    { key: 'open', label: w.open, value: counts.open, hint: w.meetingsThisWeek(String(data.meetingsThisWeek)) },
    { key: 'quiet', label: w.quiet, value: counts.quiet, hint: w.quietHint },
    { key: 'won', label: w.won, value: counts.won },
  ];
  const quickFilters: QuickFilter[] = [
    { key: 'nonext', label: w.noNextStep },
    ...(brokersVisible ? [{ key: 'broker', label: w.fromBroker }] : []),
  ];

  const ownerOptions = [{ value: '', label: w.allOwners }, ...owners.map((owner) => ({ value: owner.id, label: ownerName(owners, owner.id, w.noName) ?? '—' })), { value: NO_OWNER, label: w.noOwner }];
  const choices: Record<typeof EXTRAS[number], { label: string; options: { value: string; label: string }[] }> = {
    stage: { label: w.stageFilter, options: [{ value: '', label: w.allStages }, ...STAGES.map((stage) => ({ value: stage, label: w.stage[stage] }))] },
    city: { label: w.cityFilter, options: [{ value: '', label: w.allCities }, ...cities.map((city) => ({ value: city, label: city }))] },
    owner: { label: w.ownerFilter, options: ownerOptions },
    checked: { label: w.checkedFilter, options: [{ value: '', label: w.allChecked }, ...CHECKED.map((value) => ({ value, label: w.checked[value] }))] },
    source: { label: w.sourceFilter, options: [{ value: '', label: w.allSources }, ...LEAD_SOURCES.map((value) => ({ value, label: w.source[value] }))] },
  };
  const moreFilters = (
    <div className="flex flex-col gap-4">
      {EXTRAS.map((name) => (
        <SelectField key={name} label={choices[name].label} value={extra(name)} options={choices[name].options}
          onChange={(value) => list.setExtra(name, value)} />
      ))}
    </div>
  );
  const extraFilters: ActiveFilter[] = EXTRAS.filter((name) => extra(name)).map((name) => ({
    key: name,
    label: `${choices[name].label}: ${choices[name].options.find((option) => option.value === extra(name))?.label ?? extra(name)}`,
    onRemove: () => list.setExtra(name, ''),
  }));

  return (
    <>
      <KeyFigures label={w.figuresLabel} items={figures} selected={view || null} onSelect={(key) => list.setView(key === view ? '' : key)} />
      <ListControls
        search={list.search}
        onSearchChange={list.setSearch}
        searchLabel={w.searchCompanies}
        searchPlaceholder={w.searchCompanies}
        quickFilters={quickFilters}
        activeFilters={list.filters}
        onActiveFiltersChange={list.setFilters}
        extraFilters={extraFilters}
        moreFilters={moreFilters}
        outsideFiltersOn={view ? 1 : 0}
        resultCount={rows.length}
        onClearFilters={list.clear}
        totalShownElsewhere
      />
      <DataList
        rows={rows}
        columns={columns}
        onOpen={(row) => navigate({ name: 'salesCompany', id: row.id })}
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
      />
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
