/**
 * A quick look at one building's units from the buildings list (owner finding 3, 6 Dec): «عرض الوحدات» on a building
 * row opens this panel with its units, searchable and in occupancy views, without leaving the list. A unit opens its
 * page; «فتح المبنى» opens the building as before. The figures are app_pm_building's, as on the building page.
 */
import { useContext, useMemo, useState } from 'react';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { ListControls } from '@/components/ui/standard/ListControls';
import { number } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { word } from '@/lib/propertyManagement/labels';
import { useIsAr, useT } from '../parts';
import { BuildingsApiContext, type BuildingUnit } from './buildingsApi';
import { DIMENSIONS, StateChip, dayWords, useLoadWith } from './pieces';

/** The occupancy views of a building's units list. */
export type UnitView = 'all' | 'occupied' | 'vacant';

/** The units the search and the view leave: the search matches the unit's name or its tenant's (owner finding 5). */
export function filterUnits(units: BuildingUnit[], search: string, view: UnitView): BuildingUnit[] {
  const q = search.trim().toLowerCase();
  return units.filter((u) => (view === 'all' || u.occupancy === view)
    && (!q || [u.label, u.lease?.tenant?.name].some((v) => String(v ?? '').toLowerCase().includes(q))));
}

interface PeekRow extends DataRow { id: string; name: string; u: BuildingUnit }

export function UnitPeek({ id, name, onClose, onOpenUnit, onOpenBuilding }: {
  /** A building's id, or 'none' for the units with no building. */
  id: string;
  name: string;
  onClose: () => void;
  onOpenUnit: (unitId: string) => void;
  onOpenBuilding: () => void;
}) {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(BuildingsApiContext);
  const load = useLoadWith(api, (a) => a.building(id === 'none' ? (null as unknown as string) : id), `peek|${id}`);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<UnitView>('all');
  const units = load.data?.units ?? [];
  const shown = useMemo(() => filterUnits(units, search, view), [units, search, view]);
  const rows: PeekRow[] = shown.map((u) => ({ id: u.id, name: u.label, u }));
  const status: ScreenStatus = load.data ? 'ready' : load.code === 'permission_required' || load.code === 'building_not_found' ? 'no-access' : load.error ? 'failed' : 'loading';
  const tenancy = Boolean(load.data?.can.tenancy);
  const columns: DataColumn<PeekRow>[] = [
    { key: 'name', label: t('الوحدة', 'Unit'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name },
    { key: 'occupancy', label: t('الإشغال', 'Occupancy'), kind: 'status', phone: 'chip', value: (r) => word(DIMENSIONS.occupancy, r.u.occupancy, isAr),
      render: (r) => <StateChip dimension="occupancy" code={r.u.occupancy} /> },
    ...(tenancy ? [
      { key: 'tenant', label: t('المستأجر', 'Tenant'), kind: 'text' as const, phone: 'fact' as const, value: (r: PeekRow) => r.u.lease?.tenant?.name ?? '—' },
      { key: 'ends', label: t('ينتهي العقد', 'Lease ends'), kind: 'date' as const, phone: 'fact' as const, value: (r: PeekRow) => r.u.lease?.ends_on ?? '',
        render: (r: PeekRow) => (r.u.lease ? <Num>{dayWords(r.u.lease.ends_on, isAr)}</Num> : <span>—</span>) },
    ] : []),
  ];
  const lateOf = (r: PeekRow) => (r.u.late && Number(r.u.late.amount) > 0 ? t(`إيجار متأخر ${number(r.u.late.days)} يوماً`, `Rent ${number(r.u.late.days)} days late`) : undefined);
  const filtered = Boolean(search.trim()) || view !== 'all';

  return <Overlay open onClose={onClose} size="wide" title={id === 'none' ? t('الوحدات بلا مبنى', 'Units with no building') : t(`وحدات ${name}`, `Units in ${name}`)}
    primary={{ label: id === 'none' ? t('فتح الصفحة', 'Open the page') : t('فتح المبنى', 'Open the building'), onClick: onOpenBuilding }}
    secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
    <ScreenState status={status} loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
      failed={{ message: load.error, onRetry: async () => { if (!await load.reload()) throw new Error(load.error); } }}
      noAccess={{ message: t('هذا المبنى غير متاح لك.', 'This building is not available to you.') }}>
      <div className="pm-props__stack">
        {units.length > 0 && <ListControls
          views={[
            { key: 'all', label: t('الكل', 'All'), count: units.length },
            { key: 'occupied', label: t('المشغولة', 'Occupied'), count: units.filter((u) => u.occupancy === 'occupied').length },
            { key: 'vacant', label: t('الشاغرة', 'Vacant'), count: units.filter((u) => u.occupancy === 'vacant').length },
          ]}
          activeView={view} onViewChange={(key) => setView(key as UnitView)}
          search={search} onSearchChange={setSearch}
          searchLabel={t('بحث في وحدات المبنى', 'Search the building\'s units')}
          searchPlaceholder={t('بحث بالوحدة أو المستأجر', 'Search unit or tenant')}
          quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined}
          resultCount={rows.length} onClearFilters={() => { setSearch(''); setView('all'); }} />}
        <DataList rows={rows} columns={columns} onOpen={(r) => onOpenUnit(r.id)} lateReason={lateOf} total={rows.length}
          filtered={filtered} resetKey={`${search}|${view}`}
          empty={{ text: t('لا وحدات في هذا المبنى بعد.', 'No units in this building yet.') }} />
      </div>
    </ScreenState>
  </Overlay>;
}
