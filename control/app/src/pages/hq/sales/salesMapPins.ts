// Where each company stands on the sales map (owner, 14 Dec 2026): its office point first; else the centre of its
// district or city (the list's approxLat/approxLng, from the picked place or the research file's city text), drawn as
// an approximate pin; else it has no place and is listed under «بلا موقع».
import type { SalesRow, SalesStage } from '../../../data/sales';

export interface SalesPin { row: SalesRow; lat: number; lng: number; approx: 'district' | 'city' | null }

/** About 250 m: companies at one city's centre stand around it, so zooming in parts them (their card says the place is approximate). */
const STEP = 0.0022;
export interface SalesPlaces { pins: SalesPin[]; exact: number; approx: number; missing: SalesRow[] }

const usable = (lat: number | null, lng: number | null) =>
  lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export function placeCompanies(rows: readonly SalesRow[]): SalesPlaces {
  const pins: SalesPin[] = [];
  const missing: SalesRow[] = [];
  for (const row of rows) {
    if (usable(row.officeLat, row.officeLng)) pins.push({ row, lat: Number(row.officeLat), lng: Number(row.officeLng), approx: null });
    else if (usable(row.approxLat, row.approxLng)) pins.push({ row, lat: Number(row.approxLat), lng: Number(row.approxLng), approx: row.approxOf ?? 'city' });
    else missing.push(row);
  }
  // Approximate pins on one centre are laid on a sunflower spiral around it, the first one on the centre itself.
  const onCentre = new Map<string, number>();
  for (const pin of pins) {
    if (!pin.approx) continue;
    const key = `${pin.lat},${pin.lng}`, k = onCentre.get(key) ?? 0;
    onCentre.set(key, k + 1);
    if (k === 0) continue;
    const radius = STEP * Math.sqrt(k), angle = k * 2.39996;
    const across = Math.cos((pin.lat * Math.PI) / 180);
    pin.lat = Math.round((pin.lat + radius * Math.sin(angle)) * 1e6) / 1e6;
    pin.lng = Math.round((pin.lng + (radius * Math.cos(angle)) / across) * 1e6) / 1e6;
  }
  const approx = pins.filter((pin) => pin.approx).length;
  return { pins, exact: pins.length - approx, approx, missing };
}

/** The company last opened from the map: its «back» returns to the map, which shows it again with its card. */
let openedFromMap: string | null = null;
export const rememberOpenedFromMap = (id: string | null) => { openedFromMap = id; };
export const lastOpenedFromMap = () => openedFromMap;

/** A pin's colour by stage, in Wassel's colours; stages that sit together share one, so the legend stays short. */
export const STAGE_COLOURS = [
  { stages: ['lead'], colour: '#8A7A6C' },
  { stages: ['contacted', 'meeting'], colour: '#B8734F' },
  { stages: ['demo', 'trial'], colour: '#6B4226' },
  { stages: ['won'], colour: '#2F5634' },
  { stages: ['lost'], colour: '#302820' },
] as const satisfies readonly { stages: readonly SalesStage[]; colour: string }[];

export const stageColour = (stage: SalesStage): string =>
  STAGE_COLOURS.find((entry) => (entry.stages as readonly SalesStage[]).includes(stage))?.colour ?? '#8A7A6C';
