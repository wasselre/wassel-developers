// The sales map (owner, 14 Dec 2026): the filtered companies on Wassel's own map (src/components/map/PlacesMap.tsx,
// docs/places-map.md), coloured by stage. A company known only by its district stands near that centre as an outlined
// pin; those known only by their city gather into one marker at its centre that opens their list (BW-2); one with no
// place is counted under «بلا موقع» and listed there. The streets are Esri's with HQ's key, else Google's; a build with
// neither key says so instead of a broken map. On a phone the map takes the screen between the top and bottom bars,
// and the counts, colour key and «بلا موقع» list open in a sheet over it (UI-M2).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Info, LocateFixed, SlidersHorizontal, X } from 'lucide-react';
import PlacesMap, { type PlacePin } from '@/components/map/PlacesMap';
import { firstMapService } from '@/components/map/mapEngine';
import { isArcgisKeyConfigured } from '@/lib/map/arcgisKey';
import { isMapsKeyConfigured } from '@/lib/mapsLoader';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Switch } from '@/components/ui/standard/Field';
import { money } from '@/components/ui/standard/format';
import type { SalesList, SalesRow, SalesStage } from '../../../data/sales';
import type { Navigate } from '../routes';
import { lastOpenedFromMap, placeCompanies, rememberOpenedFromMap, stageColour, STAGE_COLOURS, type SalesCityGroup } from './salesMapPins';
import { ownerName, sizeWords, stageTone, stepWords, useSalesWords, whenWords } from './salesUi';
import { PlanButtons, type VisitPlanner } from './visitPlan';

/** Whether this build can draw streets at all: a key for either service, or Esri's public style on a developer's machine. */
export function mapAvailable(search = typeof window === 'undefined' ? '' : window.location.search ?? ''): boolean {
  return isArcgisKeyConfigured() || isMapsKeyConfigured() || firstMapService(false, Boolean(import.meta.env.DEV), search) === 'esri';
}

const named = (ar: string | null | undefined, en: string | null | undefined, language: string) => (language === 'en' ? en || ar : ar || en) ?? '';
/** The city markers' colour: Wassel's earth, outlined like every approximate place. */
const CITY_COLOUR = '#6B4226';
/** The phone's top bar and bottom bar, which the map stays between. */
const PHONE_BARS = 120;

/**
 * The map's height on a computer: from where it starts to the bottom of the window (no empty strip under it, whatever
 * the header above it holds), never under 28rem.
 */
function useFillHeight(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!on || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const measure = () => {
      const box = ref.current?.getBoundingClientRect?.();
      if (!box) return;
      setHeight(Math.max(448, Math.round(window.innerHeight - (box.top + window.scrollY) - 24)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [on]);
  return { ref, height };
}

export default function SalesMap({ rows, data, navigate, focusId, phone, filters, filtersOn = 0, planner }: {
  rows: SalesRow[]; data: SalesList; navigate: Navigate; focusId?: string; phone: boolean;
  /** Adds a company to the person's visit plan from its card; planned companies' pins carry a check. */
  planner?: VisitPlanner;
  /** On a phone: the list's search and filters, opened from «بحث وتصفية» on the map instead of standing above it. */
  filters?: ReactNode; filtersOn?: number;
}) {
  const { language, w } = useSalesWords();
  const isAr = language === 'ar';
  const places = useMemo(() => placeCompanies(rows), [rows]);
  // «المواقع الدقيقة وما على مستوى الحي فقط»: the city markers step aside.
  const [precise, setPrecise] = useState(false);
  const cities = useMemo(() => (precise ? [] : places.cities), [precise, places]);
  const byId = useMemo(() => new Map(places.pins.map((pin) => [pin.row.id, pin])), [places]);
  const cityById = useMemo(() => new Map(places.cities.map((group) => [group.id, group])), [places]);
  const cityName = (group: SalesCityGroup) => named(group.cityAr, group.cityEn, language);
  const pins: PlacePin[] = useMemo(() => [
    ...places.pins.map((pin) => {
      const planned = Boolean(planner?.can && planner.of(pin.row.id)), visited = Boolean(pin.row.lastVisitAt);
      return { id: pin.row.id, lat: pin.lat, lng: pin.lng, name: pin.row.name, color: stageColour(pin.row.stage), approx: pin.approx !== null,
        ...(planned ? { marked: true } : {}), ...(visited ? { visited: true } : {}),
        ...(planned || visited ? { label: planned && visited ? w.pinPlannedVisited(pin.row.name) : planned ? w.pinPlanned(pin.row.name) : w.pinVisited(pin.row.name) } : {}) };
    }),
    ...cities.map((group) => ({ id: group.id, lat: group.lat, lng: group.lng, name: w.cityGroup(cityName(group), String(group.rows.length)), color: CITY_COLOUR, approx: true, alone: true })),
  ], [places, cities, language, data.myVisits]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showMissing, setShowMissing] = useState(false);
  const [sheet, setSheet] = useState<'info' | 'filters' | null>(null);
  // N1: a phone opens with the map box at the top of the screen, under the top bar, its zoom controls in sight.
  const phoneBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!phone || typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    const box = phoneBox.current?.getBoundingClientRect?.();
    if (!box) return;
    const bar = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
    window.scrollTo({ top: Math.max(0, window.scrollY + box.top - bar) });
  }, [phone]);
  // «عرض على الخريطة» from a company, or the company last opened from here: its pin with its card open (or its city's).
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null);
  // Once per company: the list reloading (a company planned, a visit recorded) must not move the map back to it.
  const focusedOn = useRef<string | null>(null);
  useEffect(() => {
    const id = focusId ?? lastOpenedFromMap();
    if (!id || focusedOn.current === id) return;
    focusedOn.current = id;
    if (byId.has(id)) { setFocus({ id, nonce: Date.now() }); return; }
    const group = cities.find((one) => one.rows.some((row) => row.id === id));
    if (group) setFocus({ id: group.id, nonce: Date.now() });
  }, [focusId, byId, cities]);
  const available = mapAvailable();
  const fill = useFillHeight(!phone && available && pins.length > 0);

  // BW-7 «موقعي»: the person's own place on the map, as a dot.
  const [here, setHere] = useState<{ lat: number; lng: number; label: string; nonce: number } | null>(null);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'refused' | 'failed'>('idle');
  const locate = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setLocating('failed'); return; }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (position) => { setLocating('idle'); setHere({ lat: position.coords.latitude, lng: position.coords.longitude, label: w.youAreHere, nonce: Date.now() }); },
      (error) => setLocating(error.code === 1 ? 'refused' : 'failed'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  };

  const open = (id: string) => { rememberOpenedFromMap(id); navigate({ name: 'salesCompany', id }); };
  const place = (row: SalesRow) => (row.districtId ? named(row.districtAr, row.districtEn, language)
    : row.cityId ? named(row.cityAr, row.cityEn, language) : row.city ?? '');

  function companyList(list: SalesRow[], columns: string) {
    return (
      <ul className={`m-0 grid list-none gap-1 p-0 ${columns}`}>
        {list.map((row) => (
          <li key={row.id}>
            <button type="button" onClick={() => open(row.id)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 text-start text-base hover:bg-brand-sand/40 focus-visible:outline-2 focus-visible:outline-brand-copper">
              <bdi className="truncate font-bold text-brand-shade">{row.name}</bdi>
              <span className="shrink-0 text-sm text-brand-earth">{w.stage[row.stage]}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  function cityCard(group: SalesCityGroup) {
    return (
      <div className="flex flex-col gap-2 p-5 pe-16" dir={isAr ? 'rtl' : 'ltr'}>
        <h3 className="m-0 text-lg font-bold text-brand-shade"><bdi>{w.cityGroupTitle(cityName(group))}</bdi> <span className="text-brand-earth">{group.rows.length}</span></h3>
        <p className="m-0 text-base text-brand-earth">{w.cityGroupHint}</p>
        <div className="max-h-72 overflow-y-auto">{companyList(group.rows, '')}</div>
      </div>
    );
  }

  function card(id: string) {
    const group = cityById.get(id);
    if (group) return cityCard(group);
    const pin = byId.get(id);
    if (!pin) return null;
    const { row } = pin;
    const where = [place(row), row.districtId && row.cityId ? named(row.cityAr, row.cityEn, language) : ''].filter(Boolean).join(isAr ? '، ' : ', ');
    const facts = [
      { label: w.colOwner, value: ownerName(data.owners, row.ownerId, w.noName) },
      { label: w.colNext, value: stepWords(row.nextStep, w) || null },
      { label: w.colDeal, value: row.dealValueSar === null ? null : money(Number(row.dealValueSar), language) },
      { label: w.size, value: row.size ? sizeWords(row.size, row.sizeFrom ?? null, w) : null },
      { label: w.lastVisit, value: row.lastVisitAt
        ? `${whenWords(row.lastVisitAt, language, new Date(), true)}${row.lastVisitResult ? ` · ${w.visitResult[row.lastVisitResult]}` : ''}` : null },
    ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value));
    return (
      <div className="flex flex-col gap-3 p-5 pe-16" dir={isAr ? 'rtl' : 'ltr'}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 text-lg font-bold text-brand-shade"><bdi>{row.name}</bdi></h3>
          <StatusChip tone={stageTone(row.stage)}>{w.stage[row.stage]}</StatusChip>
        </div>
        {where && <p className="m-0 text-base text-brand-earth"><bdi>{where}</bdi></p>}
        {pin.approx && <p className="m-0 text-base font-bold text-brand-earth">{pin.approx === 'district' ? w.mapApproxDistrict : w.mapApproxCity}</p>}
        {facts.length > 0 && (
          <dl className="m-0 grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0">
                <dt className="text-sm font-bold text-brand-earth">{fact.label}</dt>
                <dd className="m-0 truncate text-base text-brand-shade" title={fact.value}><bdi>{fact.value}</bdi></dd>
              </div>
            ))}
          </dl>
        )}
        {planner && <PlanButtons planner={planner} prospect={row} />}
        <div><Button tone="main" onClick={() => open(row.id)}>{w.openCompany}</Button></div>
      </div>
    );
  }

  const shownCity = cities.reduce((sum, group) => sum + group.rows.length, 0);
  // N-2: with the city markers hidden, their companies are still counted, so the line adds up to «الكل».
  const hiddenCity = places.city - shownCity;
  const onMap = places.pins.length + shownCity;
  const rough = places.district + shownCity;
  const counts = (
    <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-brand-earth" role="status">
      <span>{w.mapAll} <b className="text-brand-shade">{rows.length}</b></span>
      {/* N4: each «·» stays with the item after it, never alone at a line's end. */}
      <span><span className="whitespace-nowrap"><span aria-hidden="true">· </span>{w.mapOn} <b className="text-brand-shade">{onMap}</b></span>{rough > 0 && <> ({w.mapApproxCount(String(rough))})</>}</span>
      {hiddenCity > 0 && <span className="whitespace-nowrap"><span aria-hidden="true">· </span>{w.cityHidden} <b className="text-brand-shade">{hiddenCity}</b></span>}
      <span className="inline-flex items-center gap-2 whitespace-nowrap">
        <span aria-hidden="true">·</span>
        {/* m4: a quiet chip that opens the list, not a link in the sentence. */}
        <button type="button" aria-expanded={showMissing} aria-controls="sales-map-missing" onClick={() => setShowMissing((on) => !on)}
          className={`inline-flex ${phone ? 'min-h-11' : 'min-h-10'} items-center gap-1.5 rounded-full border px-3 text-sm font-bold focus-visible:outline-2 focus-visible:outline-brand-copper ${
            showMissing ? 'border-brand-earth bg-brand-sand text-brand-shade' : 'border-brand-sand bg-white text-brand-earth hover:bg-brand-sand/40'}`}>
          {w.mapNone} <span className="text-brand-shade">{places.missing.length}</span>
        </button>
      </span>
    </p>
  );
  const legend = (
    <ul className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-sm text-brand-earth" aria-label={w.mapLegend}>
      {STAGE_COLOURS.map((entry) => (
        <li key={entry.colour} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block size-3 rounded-full" style={{ background: entry.colour }} />
          {(entry.stages as readonly SalesStage[]).map((stage) => w.stage[stage]).join(isAr ? '، ' : ', ')}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block size-3 rounded-full border-2 border-dashed border-brand-earth bg-white" />{w.mapApprox}
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block size-3 rounded-full bg-brand-sand shadow-[0_0_0_2px_#fff,0_0_0_4px_#302820]" />{w.visitedMark}
      </li>
      {planner?.can && (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-grid size-4 place-items-center rounded-full bg-brand-copper text-white"><Check size={11} strokeWidth={3} /></span>{w.plannedMark}
        </li>
      )}
    </ul>
  );
  const preciseSwitch = places.cities.length > 0 && (
    <Switch label={w.preciseOnly} description={w.preciseOnlyHint} checked={precise} onChange={setPrecise} />
  );
  const missing = showMissing && (
    <section id="sales-map-missing" aria-labelledby="sales-map-missing-title" className={phone ? '' : 'rounded-3xl border border-brand-sand bg-white p-4'}>
      <h2 id="sales-map-missing-title" className="m-0 text-lg font-bold text-brand-shade">{w.mapNoneTitle}</h2>
      {places.missing.length === 0 ? <p className="m-0 mt-2 text-base text-brand-earth">{w.mapNoneAll}</p> : <>
        <p className="m-0 mt-1 text-base text-brand-earth">{w.mapNoneHint}</p>
        <div className="mt-3">{companyList(places.missing, 'sm:grid-cols-2 lg:grid-cols-3')}</div>
      </>}
    </section>
  );
  const locateMessage = locating === 'refused' ? w.locateRefused : locating === 'failed' ? w.locateFailed : null;
  const locateButton = (
    <Button tone="secondary" icon={<LocateFixed aria-hidden="true" />} busy={locating === 'busy'} onClick={locate}>
      {locating === 'busy' ? w.locating : w.locateMe}
    </Button>
  );

  if (!available || pins.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {counts}
        {missing}
        <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-3xl border border-brand-sand bg-white p-6 text-center">
          <p className="m-0 text-lg font-bold text-brand-shade">{available ? w.mapEmpty : w.mapUnavailable}</p>
          {!available && <p className="m-0 text-base text-brand-earth">{w.mapUnavailableHint}</p>}
        </div>
      </div>
    );
  }

  const map = (
    <PlacesMap pins={pins} isAr={isAr} focus={focus} cityIds={[]} showCount={false} renderCard={card} here={here}
      words={{ region: w.mapRegion, group: w.mapGroup }} />
  );

  if (phone) {
    // The whole screen between the bars; what the computer shows above the map opens in a sheet over it.
    return (
      <div ref={phoneBox} className="relative -mx-4" style={{ height: `calc(100dvh - ${PHONE_BARS}px)`, minHeight: '24rem' }}>
        {map}
        <div className="absolute start-3 top-3 z-20 flex flex-col items-start gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setSheet('info')} aria-expanded={sheet === 'info'} aria-controls="sales-map-sheet"
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-bold text-brand-shade shadow-md focus-visible:outline-2 focus-visible:outline-brand-copper">
              <Info aria-hidden="true" size={18} className="text-brand-earth" />
              <span>{w.mapOn} {onMap}</span><span aria-hidden="true">·</span><span>{w.mapNone} {places.missing.length}</span>
            </button>
            {filters && (
              <button type="button" onClick={() => setSheet('filters')} aria-expanded={sheet === 'filters'} aria-controls="sales-map-sheet"
                aria-label={filtersOn > 0 ? `${w.searchFilter} (${filtersOn})` : w.searchFilter}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white px-3 text-sm font-bold text-brand-shade shadow-md focus-visible:outline-2 focus-visible:outline-brand-copper">
                <SlidersHorizontal aria-hidden="true" size={18} className="text-brand-earth" />
                {filtersOn > 0 && <span className="rounded-full bg-brand-sand px-1.5 text-brand-shade">{filtersOn}</span>}
              </button>
            )}
          </div>
          <div className="rounded-full bg-white shadow-md">{locateButton}</div>
          {locateMessage && <p role="alert" className="m-0 max-w-[16rem] rounded-2xl bg-white p-3 text-sm text-[#8E2F22] shadow-md">{locateMessage}</p>}
        </div>
        {sheet && (
          <section id="sales-map-sheet" aria-label={sheet === 'filters' ? w.searchFilter : w.mapInfo}
            className="absolute inset-x-0 bottom-0 z-30 flex max-h-[75%] flex-col gap-3 overflow-y-auto rounded-t-3xl border-t border-brand-sand bg-white p-4 pb-6 shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 text-lg font-bold text-brand-shade">{sheet === 'filters' ? w.searchFilter : w.mapInfo}</h2>
              <IconButton label={w.closeInfo} icon={<X aria-hidden="true" />} onClick={() => setSheet(null)} />
            </div>
            {sheet === 'filters' ? <>{filters}{counts}</> : <>
              {counts}
              {missing}
              {legend}
              {preciseSwitch}
            </>}
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">{counts}{legend}</div>
      {preciseSwitch && <div className="max-w-xl">{preciseSwitch}</div>}
      {missing}
      <div ref={fill.ref} style={fill.height ? { height: fill.height } : undefined}
        className={`relative ${fill.height ? '' : 'h-[calc(100dvh-24rem)] min-h-[28rem]'}`}>
        {map}
        <div className="absolute start-3 top-3 z-20 flex flex-col items-start gap-2">
          <div className="rounded-full bg-white shadow-md">{locateButton}</div>
          {locateMessage && <p role="alert" className="m-0 max-w-xs rounded-2xl bg-white p-3 text-base text-[#8E2F22] shadow-md">{locateMessage}</p>}
        </div>
      </div>
    </div>
  );
}
