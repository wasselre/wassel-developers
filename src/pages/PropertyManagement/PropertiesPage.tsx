/**
 * Property management → «الأملاك» on the design standard (SPEC L1): buildings and managed units with their four
 * rental states (app_pm_portfolio). The title with its count, saved views by occupancy, one search box with quick
 * chips and the other states in «المزيد من التصفية», then the list — cards on a phone, a table on a computer — with
 * units that need attention first. The view, search and filters live in the URL, so back keeps them (F5).
 *
 * Buildings first (prototype 2): whoever may see the buildings (pm_building) opens on them (properties/BuildingsList.tsx)
 * and «كل الوحدات» is the second view, kept in the URL (pm-props-view). In the same section, `?building=<id>` opens a
 * building as its page (properties/BuildingRecord.tsx; `none` for the units with no building), `?unit=<id>` a unit as its
 * record page (properties/UnitRecord.tsx, L2), `?edit=building|unit` the same form as «جديد», filled in, and
 * `?add=building|unit` the add forms (properties/AddForms.tsx, L4). A state changes by a recorded step; a correction by
 * hand needs a reason, and the database names what blocks it. Every permission is the database's (`can` in its
 * answers); this screen adds none.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, History, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList, type DataColumn, type DataRow } from './PmDataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { usePmCards } from './pmRoom';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { openKeepingPlace, useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useListState } from '@/components/ui/standard/useListState';
import type { Portfolio, Row, Unit } from '@/lib/propertyManagement/api';
import { ALERTS, word } from '@/lib/propertyManagement/labels';
import { useIsAr, useT } from './parts';
import { BuildingEditForm, BuildingForm, UnitEditForm, UnitForm } from './properties/AddForms';
import BuildingRecord from './properties/BuildingRecord';
import { BuildingsList, PropsViewPanel, PropsViewSwitch, VIEW_LIST_KEY, type PropertiesView } from './properties/BuildingsList';
import { PropsHeader } from './properties/PropsHeader';
import { useCanAccessPage } from '@/hooks/usePermission';
import { EjarDetailsTask } from './EjarDetailsTask';
import { DIMENSIONS, Pick, StateChip, buildingName, personName, useLatestLoad, HistoryList, type Dimension } from './properties/pieces';
import UnitRecord from './properties/UnitRecord';

// Other property management screens import these from here (PeoplePage's party history).
export { HistoryList, StatePills } from './properties/pieces';

const URL_KEY = 'pm-units';
/** The filters that are not the saved view (occupancy), kept in the URL by name. */
const EXTRAS = ['readiness', 'marketing', 'lease_state', 'building'] as const;
type Extra = (typeof EXTRAS)[number];
/** Quick chips: the states a property manager has to act on, one state of one dimension each (UI-PROP-2). */
const QUICK: Array<{ key: string; dimension: Exclude<Extra, 'building'>; value: string }> = [
  { key: 'inspection', dimension: 'readiness', value: 'inspection_required' },
  { key: 'repair', dimension: 'readiness', value: 'repair' },
  { key: 'approved', dimension: 'marketing', value: 'approved' },
];
const VIEWS = ['all', 'vacant', 'occupied', 'unknown'] as const;
/** The URL parameters of a record or form opened in this section; the list's own parameters stay as they are. */
// returnTo belongs to the record it was opened with; a step inside this page drops it (UI-PB-BK-01).
const RECORD_PARAMS = ['unit', 'building', 'edit', 'add', 'in', 'from', 'returnTo'] as const;
const ALL = 'all';

interface UnitRow extends DataRow { id: string; name: string; unit: Unit }

export default function PropertiesPage() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const openUnit = params.get('unit');
  const openBuilding = params.get('building');
  const editing = params.get('edit');
  const adding = params.get('add');
  const addIn = params.get('in');
  const list = useListState(URL_KEY, { view: ALL, extras: [...EXTRAS], pageSize: 50 });
  // Buildings first for whoever may see them; «كل الوحدات» stays the second view (prototype 2, change 1).
  const canBuildings = useCanAccessPage('pm_building');
  const views = useListState(VIEW_LIST_KEY, { view: '' });
  const shown: PropertiesView = canBuildings && views.view !== 'units' ? 'buildings' : 'units';
  // The building or unit whose edit form has just saved: its page's edit button says «حُفظ» (P5.1).
  const [saved, setSaved] = useState<string | null>(null);
  const portfolioNeeded = shown === 'units' || Boolean(openUnit) || Boolean(adding);
  const [search, setSearch] = useState(list.search);
  // The search waits for a pause in typing before asking the database again.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(list.search), 250);
    return () => window.clearTimeout(timer);
  }, [list.search]);
  const view = (VIEWS as readonly string[]).includes(list.view) ? list.view : ALL;
  const filters = useMemo(() => ({
    q: search, occupancy: view === ALL ? '' : view, readiness: list.extras.readiness ?? '', marketing: list.extras.marketing ?? '',
    lease_state: list.extras.lease_state ?? '', building: list.extras.building ?? '',
  }), [search, view, list.extras.readiness, list.extras.marketing, list.extras.lease_state, list.extras.building]);
  const portfolio = useLatestLoad<Portfolio>((api) => api.portfolio(filters), JSON.stringify(filters), portfolioNeeded);
  const staff = useLatestLoad((api) => api.staff(), 'staff');
  const [notice, setNotice] = useState<{ text: string; warn: boolean } | null>(null);
  // C2: the unit last opened from the list, whose open button takes focus again on the way back.
  const [lastOpened, setLastOpened] = useState<string | null>(null);
  // The same for a building opened from the buildings list (polish 14 Dec: back returns to the list at the same place).
  const [lastBuilding, setLastBuilding] = useState<string | null>(null);

  const listHref = useCallback(() => {
    // The list's own filters are written with replaceState, so the address bar is the latest word on them.
    const next = new URLSearchParams(typeof window === 'undefined' ? location.search : window.location.search);
    for (const k of RECORD_PARAMS) next.delete(k);
    const query = next.toString();
    return `${location.pathname}${query ? `?${query}` : ''}`;
  }, [location.pathname, location.search]);
  /** Opens a record, a form or the units view on top of where the person is; back returns with the place kept (F5). */
  const open = (set: Partial<Record<(typeof RECORD_PARAMS)[number], string>>) => {
    setNotice(null);
    if (set.unit && !set.edit) setLastOpened(set.unit);
    const next = new URLSearchParams(window.location.search);
    for (const k of RECORD_PARAMS) next.delete(k);
    for (const [k, v] of Object.entries(set)) if (v) next.set(k, v);
    openKeepingPlace(`${location.pathname}?${next.toString()}`, navigate);
  };
  const recordHref = (set: Partial<Record<(typeof RECORD_PARAMS)[number], string>>) => {
    const next = new URLSearchParams(listHref().split('?')[1] ?? '');
    for (const [k, v] of Object.entries(set)) if (v) next.set(k, v);
    return `${location.pathname}?${next.toString()}`;
  };
  const fallbackHref = listHref();
  const backLabel = t('رجوع إلى الأملاك', 'Back to properties');
  const data = portfolio.data;
  const status: ScreenStatus = data ? 'ready'
    : portfolio.code === 'permission_required' ? 'no-access'
      : portfolio.error ? 'failed' : 'loading';
  const failed = { message: portfolio.error, onRetry: async () => { if (!await portfolio.reload()) throw new Error(portfolio.error); } };

  const crumbsHome = { label: t('الأملاك', 'Properties'), href: fallbackHref };
  if (editing === 'building' && openBuilding) {
    return <BuildingEditForm key={openBuilding} id={openBuilding} staff={staff.data ?? []} fallbackHref={recordHref({ building: openBuilding })}
      backLabel={t('رجوع إلى المبنى', 'Back to the building')} crumbs={[crumbsHome]} onSaved={() => setSaved(`building:${openBuilding}`)} />;
  }
  if (editing === 'unit' && openUnit) {
    return <UnitEditForm key={openUnit} id={openUnit} fallbackHref={recordHref({ unit: openUnit, ...(params.get('from') ? { from: params.get('from')! } : {}) })}
      backLabel={t('رجوع إلى الوحدة', 'Back to the unit')} crumbs={[crumbsHome]} onSaved={() => setSaved(`unit:${openUnit}`)} />;
  }
  if (openUnit) {
    // Opened from a building's page: back names that page and returns there without history (UI-R1-05).
    const fromBuilding = params.get('from');
    return <UnitRecord key={openUnit} id={openUnit} buildings={data?.buildings ?? []} staff={staff.data ?? []}
      fallbackHref={fromBuilding ? recordHref({ building: fromBuilding }) : fallbackHref}
      backLabel={fromBuilding ? t('رجوع إلى المبنى', 'Back to the building') : backLabel}
      onChanged={() => void portfolio.reload()} notice={notice && <NoticeLine notice={notice} onClose={() => setNotice(null)} />}
      saved={saved === `unit:${openUnit}`} onEdit={() => open({ unit: openUnit, edit: 'unit', ...(fromBuilding ? { from: fromBuilding } : {}) })} />;
  }
  if (openBuilding && !adding) {
    return <BuildingRecord key={openBuilding} id={openBuilding} fallbackHref={fallbackHref} backLabel={backLabel} saved={saved === `building:${openBuilding}`}
      onEdit={() => open({ building: openBuilding, edit: 'building' })}
      onAddUnit={() => open({ add: 'unit', ...(openBuilding !== 'none' ? { in: openBuilding } : {}) })}
      onOpenUnit={(id) => open({ unit: id, from: openBuilding })} notice={notice && <NoticeLine notice={notice} onClose={() => setNotice(null)} />} />;
  }
  if (adding === 'building' || adding === 'unit') {
    const frame = {
      status: status === 'ready' && !data?.can.manage ? 'no-access' as const : status,
      failed, buildings: data?.buildings ?? [], staff: staff.data ?? [], fallbackHref, backLabel,
      onSaved: (text: string, warn = false) => { setNotice({ text, warn }); void portfolio.reload(); },
      // A new unit opens as its record in place of the form, so its next step guides the person; back goes to the list.
      onOpenUnit: (id: string) => {
        setLastOpened(id);
        const next = new URLSearchParams(window.location.search);
        next.delete('add');
        next.set('unit', id);
        navigate(`${location.pathname}?${next.toString()}`, { replace: true });
      },
    };
    return adding === 'building' ? <BuildingForm {...frame} /> : <UnitForm {...frame} canOwnership={Boolean(data?.can.ownership)} initialBuilding={addIn ?? undefined} />;
  }
  const switchView = (v: PropertiesView) => { setNotice(null); views.setView(v === 'units' ? 'units' : 'buildings'); };
  if (shown === 'buildings') {
    return <BuildingsList fallbackHref={fallbackHref} notice={notice && <NoticeLine notice={notice} onClose={() => setNotice(null)} />}
      onAdd={(kind) => open({ add: kind })} onOpenBuilding={(id) => { setLastBuilding(id); open({ building: id }); }} onOpenUnit={(id) => open({ unit: id })} switchView={switchView}
      focusBuilding={lastBuilding}
      onOpenUnits={(occupancy) => {
        // A portfolio number opens a list: it gets its own history entry, so Back returns to the buildings (F5).
        navigate({ pathname: location.pathname, search: window.location.search });
        list.setView(occupancy ?? ALL); switchView('units'); window.scrollTo({ top: 0 });
      }} />;
  }
  return <UnitList onSwitch={canBuildings ? switchView : undefined} list={list} view={view} data={data} status={status} failed={failed} loading={portfolio.loading} fallbackHref={fallbackHref}
    refreshFailure={data && portfolio.error ? { message: portfolio.error, attempt: portfolio.attempt } : null}
    onReload={() => portfolio.reload()} notice={notice} onNotice={() => setNotice(null)} focusUnit={lastOpened}
    onOpen={(id) => open({ unit: id })} onAdd={(kind) => open({ add: kind })} />;
}

function NoticeLine({ notice, onClose }: { notice: { text: string; warn: boolean }; onClose: () => void }) {
  const t = useT();
  return <div className={`pm-props__notice${notice.warn ? ' pm-props__notice--warn' : ''}`} role="status">
    <p>{notice.text}</p>
    <IconButton label={t('إغلاق الرسالة', 'Close the message')} icon={<X />} onClick={onClose} />
  </div>;
}

function UnitList({ list, view, data, status, failed, loading, fallbackHref, refreshFailure, onReload, notice, onNotice, onOpen, onAdd, focusUnit, onSwitch }: {
  focusUnit: string | null;
  /** The «المباني | كل الوحدات» switch in the header row (P13.S1.6), for whoever may see the buildings. */
  onSwitch?: (v: PropertiesView) => void;
  list: ReturnType<typeof useListState>; view: string; data: Portfolio | null; status: ScreenStatus; fallbackHref: string;
  failed: { message: string; onRetry: () => Promise<void> }; loading: boolean; refreshFailure: { message: string; attempt: number } | null;
  onReload: () => Promise<boolean>; notice: { text: string; warn: boolean } | null; onNotice: () => void;
  onOpen: (id: string) => void; onAdd: (kind: 'building' | 'unit') => void;
}) {
  const isAr = useIsAr();
  const t = useT();
  const language = useStandardLanguage();
  const narrow = usePmCards();
  const navigate = useNavigate();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [buildingEjar, setBuildingEjar] = useState(false);
  const [dismissed, setDismissed] = useState(0);
  // F5: the list's scroll is kept on its history entry and comes back with it once the units have loaded.
  useBackWithState({ fallbackHref, navigate, ready: Boolean(data) });
  // C2: back from a unit puts the focus on that unit's open button again (without moving the kept scroll). Only the
  // unit known when the list (re)appears counts, not one opened while the list is still on screen.
  const [returning] = useState(focusUnit);
  const refocused = useRef(false);
  useEffect(() => {
    if (refocused.current || !data || !returning) return;
    refocused.current = true;
    const unit = data.units.find((u) => u.id === returning);
    const name = unit ? `${isAr ? 'فتح' : 'Open'} ${unit.label}` : '';
    const target = [...document.querySelectorAll<HTMLElement>('.standard-data-list__row-open, .standard-data-list__card-open')].find((b) => b.getAttribute('aria-label') === name);
    target?.focus({ preventScroll: true });
  }, [data, returning, isAr]);
  const counts = data?.counts;
  const canManage = Boolean(data?.can.manage);
  const dimensionLabel: Record<Exclude<Extra, 'building'>, string> = { readiness: t('الجاهزية', 'Readiness'), marketing: t('التسويق', 'Marketing'), lease_state: t('العقد', 'Lease') };
  // Each chip says how many units are in that state, from the database's counts (over every unit this person sees).
  const quickLabel = (q: (typeof QUICK)[number]) => {
    const name = q.value === 'approved' ? t('معتمدة ولم تُنشر', 'Approved, not published') : word(DIMENSIONS[q.dimension], q.value, isAr);
    return counts ? `${name} · ${counts[q.dimension]?.[q.value] ?? 0}` : name;
  };
  const activeQuick = QUICK.filter((q) => list.extras[q.dimension] === q.value).map((q) => q.key);
  const building = data?.buildings.find((b) => String(b.id) === list.extras.building);
  const extraFilters: ActiveFilter[] = [
    ...(['readiness', 'marketing', 'lease_state'] as const)
      .filter((d) => list.extras[d] && !QUICK.some((q) => q.dimension === d && q.value === list.extras[d]))
      .map((d) => ({ key: d, label: `${dimensionLabel[d]}: ${word(DIMENSIONS[d], list.extras[d], isAr)}`, onRemove: () => list.setExtra(d, '') })),
    ...(list.extras.building ? [{ key: 'building', label: `${t('المبنى', 'Building')}: ${building ? buildingName(building, isAr) : '…'}`, onRemove: () => list.setExtra('building', '') }] : []),
  ];
  // Two chips share the readiness filter: the chip just tapped wins (PROP-RV-4); a chip turned off clears its state.
  const setQuick = (keys: string[]) => {
    for (const q of QUICK) if (activeQuick.includes(q.key) && !keys.includes(q.key) && list.extras[q.dimension] === q.value) list.setExtra(q.dimension, '');
    for (const q of QUICK) if (keys.includes(q.key) && !activeQuick.includes(q.key)) list.setExtra(q.dimension, q.value);
  };
  const choice = (d: Exclude<Extra, 'building'>) => {
    const present = Object.entries(counts?.[d] ?? {});
    const chosen = list.extras[d];
    if (chosen && !present.some(([state]) => state === chosen)) present.push([chosen, 0]);
    return <div className="pm-props__pick" key={d}>
      <span className="pm-props__pick-label">{dimensionLabel[d]}</span>
      <ChoiceButtons label={dimensionLabel[d]} value={chosen || ALL} onChange={(v) => list.setExtra(d, v === ALL ? '' : v)}
        options={[{ value: ALL, label: t('الكل', 'All') }, ...present.map(([state, n]) => ({ value: state, label: `${word(DIMENSIONS[d as Dimension], state, isAr)} · ${n}` }))]} />
    </div>;
  };
  const moreFilters = <div className="pm-props__stack pm-props__stack--wide">
    <Pick label={t('المبنى', 'Building')} recentKey="pm-units-building" value={list.extras.building || ALL} onChange={(v) => list.setExtra('building', v === ALL ? '' : v)}
      options={[{ value: ALL, label: t('كل المباني', 'All buildings') }, ...(data?.buildings ?? []).map((b) => ({ value: String(b.id), label: buildingName(b, isAr) }))]} />
    {choice('readiness')}
    {choice('marketing')}
    {choice('lease_state')}
  </div>;

  const rows: UnitRow[] = (data?.units ?? []).map((u) => ({ id: u.id, name: u.label, unit: u }));
  // On a phone the line under the name is the building alone; the project and owners are on the opened unit (P13.S9.4).
  const context = (u: Unit) => (narrow ? [u.building ? buildingName(u.building as Row, isAr) : '']
    : [u.building ? buildingName(u.building as Row, isAr) : '', u.project?.name, u.owners.map((o) => o.name).join(isAr ? '، ' : ', ')]).filter(Boolean).join(' · ');
  // A phone card's state: the lease and readiness; marketing shows on the opened unit and in the «التسويق» filter.
  const phoneStates = (u: Unit) => [word(DIMENSIONS.lease_state, u.lease_state, isAr), word(DIMENSIONS.readiness, u.readiness, isAr)].join(' · ');
  const managerText = (u: Unit) => (u.manager ? personName(u.manager, isAr) : t('بلا مسؤول', 'No manager'));
  const columns: DataColumn<UnitRow>[] = [
    { key: 'name', label: t('الوحدة', 'Unit'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name,
      // On a phone the building sits on the name's line, so a card is name, then state and reason (P13.S9.4).
      render: (r) => <span className={narrow ? 'pm-props__unit-cell pm-props__unit-cell--one-line' : 'pm-props__unit-cell'}>
        <span className="pm-props__unit-name"><bdi>{r.name}</bdi></span>
        {context(r.unit) && <span className="pm-props__unit-context"><bdi>{context(r.unit)}</bdi></span>}
      </span> },
    { key: 'occupancy', label: t('الإشغال', 'Occupancy'), kind: 'status', phone: 'chip', value: (r) => word(DIMENSIONS.occupancy, r.unit.occupancy, isAr), render: (r) => <StateChip dimension="occupancy" code={r.unit.occupancy} prefix={narrow ? t('الإشغال', 'Occupancy') : undefined} /> },
    { key: 'lease', label: t('العقد', 'Lease'), kind: 'status', phone: narrow ? false : 'fact', value: (r) => word(DIMENSIONS.lease_state, r.unit.lease_state, isAr), render: (r) => <StateChip dimension="lease_state" code={r.unit.lease_state} /> },
    // RV-QC-PC-2 / UI-SP-02: on a phone, lease and readiness are one fact with no label (its words say what
    // they are), so a card stays within three lines (P13.S9.4); the manager is on the opened unit.
    ...(narrow ? [{ key: 'states', label: '', kind: 'text' as const, phone: 'fact' as const,
      value: (r: UnitRow) => phoneStates(r.unit), render: (r: UnitRow) => <span>{phoneStates(r.unit)}</span> }] : []),
    { key: 'readiness', label: t('الجاهزية', 'Readiness'), kind: 'status', phone: narrow ? false : 'fact', value: (r) => word(DIMENSIONS.readiness, r.unit.readiness, isAr), render: (r) => <StateChip dimension="readiness" code={r.unit.readiness} /> },
    { key: 'marketing', label: t('التسويق', 'Marketing'), kind: 'status', phone: false, value: (r) => word(DIMENSIONS.marketing, r.unit.marketing, isAr), render: (r) => <StateChip dimension="marketing" code={r.unit.marketing} /> },
    ...(narrow ? [] : [{ key: 'manager', label: t('المسؤول', 'Manager'), kind: 'text' as const, phone: false as const, value: (r: UnitRow) => managerText(r.unit), render: (r: UnitRow) => <span>{managerText(r.unit)}</span> }]),
  ];
  // L1.3: a unit with something open (no owner, a move-out, an open repair…) comes first, with the reason.
  const lateReason = (r: UnitRow) => {
    // RV-DC-1: on a phone the occupancy chip already says «غير معروف», so the reason line does not say it again.
    const alerts = r.unit.alerts.filter((a) => a !== 'no_manager' && !(narrow && a === 'occupancy_unknown'));
    if (!alerts.length) return undefined;
    // On a phone the first reason and a count of the rest (P13.S9.4); all of them show on the opened unit.
    // «+n» isolated left to right (U+2066…U+2069, as <bdi dir="ltr">) so Arabic shows «+1», not «1+».
    return narrow && alerts.length > 1 ? `${word(ALERTS, alerts[0], isAr)} · \u2066+${alerts.length - 1}\u2069` : alerts.map((a) => word(ALERTS, a, isAr)).join(' · ');
  };

  // S1: with no units at all, the empty state's own «إضافة وحدة» is the one main button.
  const screen: ScreenStatus = status === 'ready' && data?.counts.total === 0 ? 'empty' : status;
  const viewLabel: Record<string, string> = { all: t('كل الوحدات', 'All units'), vacant: word(DIMENSIONS.occupancy, 'vacant', isAr), occupied: word(DIMENSIONS.occupancy, 'occupied', isAr), unknown: t('الإشغال غير معروف', 'Occupancy unknown') };

  // P13.S1: one header row. The total is the «كل الوحدات» view's own count, so it is not repeated beside the title
  // (P13.S2.2); the page's description sits behind ⓘ (P13.S7.1).
  return <div className="pm-props" dir={standardDirection(language)}>
    <PropsHeader title={t('الأملاك', 'Properties')}
      help={{ topic: t('الأملاك', 'Properties'), content: <p>{t('الوحدات التي تديرها الشركة، بحالاتها الأربع: الإشغال والعقد والجاهزية والتسويق.', 'The units the company manages, with their four states: occupancy, lease, readiness and marketing.')}</p> }}
      views={onSwitch ? <PropsViewSwitch view="units" onChange={onSwitch} /> : undefined}
      refresh={status === 'ready' ? { busy: loading && Boolean(data), onClick: () => { void onReload(); } } : undefined}
      main={canManage && screen === 'ready' ? { key: 'add-unit', label: t('إضافة وحدة', 'Add a unit'), onClick: () => onAdd('unit') } : null}
      secondary={status === 'ready' && canManage ? { key: 'add-building', label: t('إضافة مبنى', 'Add a building'), onClick: () => onAdd('building') } : null} />
    {notice && <NoticeLine notice={notice} onClose={onNotice} />}
    {(onSwitch ? (body: ReactNode) => <PropsViewPanel view="units">{body}</PropsViewPanel> : (body: ReactNode) => body)(<ScreenState
      status={screen}
      loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
      empty={{
        message: canManage ? t('ستظهر هنا الوحدات التي تديرها الشركة. ابدأ بإضافة وحدة.', 'The units the company manages will appear here. Start by adding a unit.')
          : t('ستظهر هنا الوحدات التي تديرها الشركة.', 'The units the company manages will appear here.'),
        action: canManage ? { label: t('إضافة وحدة', 'Add a unit'), onClick: () => onAdd('unit') } : undefined,
      }}
      failed={failed}
      noAccess={{ message: t('لا تملك صلاحية عرض الأملاك.', 'You do not have access to the properties.') }}
    >
      <div className="pm-props__list">
        <ListControls
          views={VIEWS.map((key) => ({ key, label: viewLabel[key]!, count: key === ALL ? counts?.total ?? 0 : Number(counts?.occupancy?.[key] ?? 0) }))}
          activeView={view}
          onViewChange={list.setView}
          search={list.search}
          onSearchChange={list.setSearch}
          searchLabel={t('بحث في الوحدات', 'Search the units')}
          searchPlaceholder={t('بحث بالوحدة أو المبنى أو المشروع', 'Search unit, building or project')}
          quickFilters={QUICK.map((q) => ({ key: q.key, label: quickLabel(q) }))}
          activeFilters={activeQuick}
          onActiveFiltersChange={setQuick}
          extraFilters={extraFilters}
          moreFilters={moreFilters}
          // The «كل الوحدات» view already counts the units, so the result count shows only once a filter narrows (P13.S5.6).
          totalShownElsewhere
          resultCount={data?.total ?? 0}
          onClearFilters={list.clear}
        />
        {list.extras.building && <div className="pm-props__building-line">
          <span>{t('المبنى', 'Building')}: <strong>{building ? buildingName(building, isAr) : '…'}</strong></span>
          {data?.can.history && <Button tone="quiet" icon={<History aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setHistoryOpen(true)}>{t('سجل المبنى', 'Building history')}</Button>}
          {/* The building's Ejar details: anyone who sees it reads them, pm.properties.manage changes them (the database decides). */}
          <Button tone="quiet" icon={<FileText aria-hidden="true" />} onClick={() => setBuildingEjar(true)}>{t('بيانات إيجار للمبنى', 'The building\'s Ejar details')}</Button>
        </div>}
        {refreshFailure && refreshFailure.attempt !== dismissed && <FailureBanner message={refreshFailure.message} attempt={refreshFailure.attempt}
          onRetry={async () => { if (!await onReload()) throw new Error(refreshFailure.message); }} onClose={() => setDismissed(refreshFailure.attempt)} />}
        {/* display: contents; it scopes the phone card's one-line reason (properties.css). */}
        <div className="pm-props__units-cards">
        <DataList
          rows={rows}
          columns={columns}
          onOpen={(r) => onOpen(r.id)}
          keepPlace="pm-units"
          lateReason={lateReason}
          total={rows.length}
          filtered={list.filtered}
          // The «كل الوحدات» view counts them; the total line returns once a search or filter narrows (P13.S5.6).
          totalShownElsewhere
          openCue
          resetKey={list.resetKey}
          limit={list.limit}
          onLimitChange={list.setLimit}
          empty={{ text: t('لا توجد وحدات في هذا العرض.', 'No units in this view.') }}
        />
        </div>
        {data && data.total > data.units.length && <p className="pm-props__more-line">{t(`يظهر ${data.units.length} من ${data.total}؛ ضيّق البحث.`, `Showing ${data.units.length} of ${data.total}; narrow the search.`)}</p>}
      </div>
    </ScreenState>)}
    {list.extras.building && <Overlay open={historyOpen} onClose={() => setHistoryOpen(false)} title={t('سجل تغييرات المبنى', 'The building\'s change history')}>
      {historyOpen && <HistoryList entity="building" id={list.extras.building} />}
    </Overlay>}
    {list.extras.building && buildingEjar && <EjarDetailsTask entity="building" id={list.extras.building}
      name={building ? buildingName(building, isAr) : undefined} onClose={() => setBuildingEjar(false)} />}
  </div>;
}
