// The sales map (owner, 14 Dec 2026): the filtered companies on Wassel's own map (src/components/map/PlacesMap.tsx,
// docs/places-map.md), coloured by stage; a company known only by its city or district stands at that centre as an
// outlined pin, and one with no place is counted under «بلا موقع» and listed there. The streets are Esri's with HQ's
// key, else Google's; a build with neither key says so instead of a broken map.
import { useEffect, useMemo, useState } from 'react';
import PlacesMap, { type PlacePin } from '@/components/map/PlacesMap';
import { firstMapService } from '@/components/map/mapEngine';
import { isArcgisKeyConfigured } from '@/lib/map/arcgisKey';
import { isMapsKeyConfigured } from '@/lib/mapsLoader';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { money } from '@/components/ui/standard/format';
import type { SalesList, SalesRow, SalesStage } from '../../../data/sales';
import type { Navigate } from '../routes';
import { lastOpenedFromMap, placeCompanies, rememberOpenedFromMap, stageColour, STAGE_COLOURS } from './salesMapPins';
import { ownerName, stageTone, useSalesWords } from './salesUi';

/** Whether this build can draw streets at all: a key for either service, or Esri's public style on a developer's machine. */
export function mapAvailable(search = typeof window === 'undefined' ? '' : window.location.search ?? ''): boolean {
  return isArcgisKeyConfigured() || isMapsKeyConfigured() || firstMapService(false, Boolean(import.meta.env.DEV), search) === 'esri';
}

const named = (ar: string | null, en: string | null, language: string) => (language === 'en' ? en || ar : ar || en) ?? '';

export default function SalesMap({ rows, data, navigate, focusId, phone }: {
  rows: SalesRow[]; data: SalesList; navigate: Navigate; focusId?: string; phone: boolean;
}) {
  const { language, w } = useSalesWords();
  const isAr = language === 'ar';
  const places = useMemo(() => placeCompanies(rows), [rows]);
  const byId = useMemo(() => new Map(places.pins.map((pin) => [pin.row.id, pin])), [places]);
  const pins: PlacePin[] = useMemo(() => places.pins.map((pin) => ({
    id: pin.row.id, lat: pin.lat, lng: pin.lng, name: pin.row.name, color: stageColour(pin.row.stage), approx: pin.approx !== null,
  })), [places]);
  const [showMissing, setShowMissing] = useState(false);
  // «عرض على الخريطة» from a company, or the company last opened from here: its pin with its card open.
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null);
  useEffect(() => {
    const id = focusId ?? lastOpenedFromMap();
    if (id && byId.has(id)) setFocus({ id, nonce: Date.now() });
  }, [focusId, byId]);
  const available = mapAvailable();

  const open = (id: string) => { rememberOpenedFromMap(id); navigate({ name: 'salesCompany', id }); };
  const place = (row: SalesRow) => (row.districtId ? named(row.districtAr, row.districtEn, language)
    : row.cityId ? named(row.cityAr, row.cityEn, language) : row.city ?? '');

  function card(id: string) {
    const pin = byId.get(id);
    if (!pin) return null;
    const { row } = pin;
    const where = [place(row), row.districtId && row.cityId ? named(row.cityAr, row.cityEn, language) : ''].filter(Boolean).join(isAr ? '، ' : ', ');
    const facts = [
      { label: w.colOwner, value: ownerName(data.owners, row.ownerId, w.noName) },
      { label: w.colNext, value: row.nextStep },
      { label: w.colDeal, value: row.dealValueSar === null ? null : money(Number(row.dealValueSar), language) },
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
        <div><Button tone="main" onClick={() => open(row.id)}>{w.mapOpen}</Button></div>
      </div>
    );
  }

  const counts = (
    <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-brand-earth" role="status">
      <span>{w.mapAll} <b className="text-brand-shade">{rows.length}</b></span>
      <span aria-hidden="true">·</span>
      <span>{w.mapOn} <b className="text-brand-shade">{places.pins.length}</b>{places.approx > 0 && <> ({w.mapApproxCount(String(places.approx))})</>}</span>
      <span aria-hidden="true">·</span>
      <button type="button" className="rounded px-1 font-bold text-brand-earth underline-offset-4 hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper"
        aria-expanded={showMissing} aria-controls="sales-map-missing" onClick={() => setShowMissing((on) => !on)}>
        {w.mapNone} <b className="text-brand-shade">{places.missing.length}</b>
      </button>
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
    </ul>
  );
  const missing = showMissing && (
    <section id="sales-map-missing" aria-labelledby="sales-map-missing-title" className="rounded-3xl border border-brand-sand bg-white p-4">
      <h2 id="sales-map-missing-title" className="m-0 text-lg font-bold text-brand-shade">{w.mapNoneTitle}</h2>
      {places.missing.length === 0 ? <p className="m-0 mt-2 text-base text-brand-earth">{w.mapNoneAll}</p> : <>
        <p className="m-0 mt-1 text-base text-brand-earth">{w.mapNoneHint}</p>
        <ul className="m-0 mt-3 grid list-none gap-1 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {places.missing.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => open(row.id)}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 text-start text-base hover:bg-brand-sand/40 focus-visible:outline-2 focus-visible:outline-brand-copper">
                <bdi className="truncate font-bold text-brand-shade">{row.name}</bdi>
                <span className="shrink-0 text-sm text-brand-earth">{w.stage[row.stage]}</span>
              </button>
            </li>
          ))}
        </ul>
      </>}
    </section>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">{counts}{available && legend}</div>
      {missing}
      {!available || pins.length === 0 ? (
        <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-3xl border border-brand-sand bg-white p-6 text-center">
          <p className="m-0 text-lg font-bold text-brand-shade">{available ? w.mapEmpty : w.mapUnavailable}</p>
          {!available && <p className="m-0 text-base text-brand-earth">{w.mapUnavailableHint}</p>}
        </div>
      ) : (
        <div className={phone ? '-mx-4 h-[calc(100dvh-13rem)] min-h-[24rem]' : 'h-[calc(100dvh-24rem)] min-h-[28rem]'}>
          <PlacesMap pins={pins} isAr={isAr} focus={focus} cityIds={[]} showCount={false} renderCard={card}
            words={{ region: w.mapRegion, group: w.mapGroup }} />
        </div>
      )}
    </div>
  );
}
