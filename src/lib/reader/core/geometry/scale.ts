/**
 * Works out real metres per PDF point from the page's own dimension labels.
 *
 * A printed scale note cannot be trusted: sheets are plotted to fit, and two
 * pages of one real file came out at 1:109 and 1:145. So each dimension label
 * is paired with the dimension line beside it, and the page's scale is the
 * line that fits those pairs.
 *
 * Labels come in metres with two decimals ("4.00"), on CAD unit sheets in bare
 * millimetres ("3425"), and on American drawings in feet and inches
 * ("12' - 6 1/2\"", "24'-0\""). A dimension line is often drawn a little longer
 * than the distance it states (the ticks overshoot its extension lines by a
 * fixed amount), so the fit allows a constant: length = k · value + c. On the
 * first real millimetre sheet c was 11.7 pt, enough to spread plain ratios by
 * 6% and hide the scale; Revit's lines overshoot by about 14 pt.
 */
import type { Box, PageData } from '../types.ts';

export type DimensionUnit = 'm' | 'mm' | 'ft';

export interface PageScale {
  metersPerPoint: number;
  /** Labels matched to a line; 0 when the file itself states its units. */
  samples: number;
  /** Of those, how many the fitted line explains within 2%. */
  agreeing: number;
  /** Paired dimension labels on a plotted page, or the units a DWG declares. */
  source: 'dimensions' | 'file_units';
  /** What the labels were printed in, when they were paired. */
  labelUnit?: DimensionUnit;
  /** The ground the measured drawing covers: the extent of the dimension labels that
   *  set the scale, with a margin. A sheet's notes and title block lie outside it. */
  extent?: Box;
  /** Where the page carries a drawing at another scale (an enlarged bathroom beside
   *  the plan): the extent of that drawing's own dimension labels. */
  foreign?: Box[];
}

/** "4.00", "1.675": metres, with however many decimals the drafter kept. */
const DIMENSION_M = /^\d{1,3}\.\d{1,3}$/;
/** "3425": a bare integer of 3 to 5 digits is a millimetre dimension. */
const DIMENSION_MM = /^\d{3,5}$/;
/** "12'-6\"", "12' - 6 1/2\"", "12'", "27'-11" (an export that dropped the inch mark), "6\"". A
 *  trailing hyphen with nothing after it ("109'-") is a label cut in two, and states nothing. */
const FEET_INCHES = /^(?:(\d{1,3})')?(?:(?:\s*-\s*|\s*)(\d{1,2})(?:\s+(\d{1,2})\/(\d{1,2})|\s*([½¼¾⅛⅜⅝⅞]))?\s*"?)?$/;
const VULGAR: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
/** Notes drafters hang on a dimension that change nothing about its length. */
const QUALIFIER = /(?:\s*(?:\+\/-|±)|\s+(?:V\.?I\.?F\.?|EXIST(?:ING)?\.?|EX\.?|MIN\.?|MAX\.?|CLR\.?|CLEAR|TYP\.?|NOM\.?|R\.?O\.?|A\.?F\.?F\.?))+$/i;
const METERS_PER_FOOT = 0.3048;
const MIN_SAMPLES = 5;
/** Fewer pairs, or pairs stating fewer than three different lengths, are trusted only when
 *  every one was measured tick to tick and they all share one ratio to this tolerance. */
const MIN_UNANIMOUS_SAMPLES = 4;
const UNANIMOUS_TOLERANCE = 0.01;
/** A page is trusted only when this share of its labels fit the line. */
const MIN_AGREEMENT = 0.7;
const TOLERANCE = 0.02;
/** The most a dimension line may overshoot what it states, in points. */
const MAX_OVERSHOOT_PT = 30;
/** The overshoot may not carry the fit: on a ceiling plan every "8' - 6\"" note sits
 *  by a light fixture of the same size, and a constant would explain them all. */
const MAX_OVERSHOOT_SHARE = 0.3;
/** Drawings are plotted between 1:5 and 1:2500; anything else is a mis-pairing. */
const PLAUSIBLE_M_PER_PT: readonly [number, number] = [0.0018, 0.9];
/** Tick-measured pairs within this of one ratio belong to one drawing. */
const FAMILY_TOLERANCE = 0.015;
/** The share of a page's pairs the dominant drawing must hold to set the page's scale. */
const MIN_FAMILY_SHARE = 0.35;
/** Pairs it takes to mark a second drawing as foreign ground, stating this many
 *  different lengths at a ratio this far from the page's: mis-paired labels on
 *  the measured drawing never make a family like that. */
const MIN_FOREIGN_PAIRS = 4;
const MIN_FOREIGN_VALUES = 3;
const MIN_FOREIGN_RATIO_GAP = 0.2;
/** A label sits on the middle of its own dimension line: one that is further along a
 *  line than this share of its length belongs to another dimension (a chain's overall
 *  line runs under every label of the chain). */
const CENTRED_SHARE = 0.15;

/** A white (or near-white) line is the edge of a mask under a label, never a dimension line. */
function isWhite(color: string): boolean {
  if (color.length !== 7) return false;
  return parseInt(color.slice(1, 3), 16) >= 240 && parseInt(color.slice(3, 5), 16) >= 240 && parseInt(color.slice(5, 7), 16) >= 240;
}

function isDimensionLine(layer: string, color: string): boolean {
  if (/dim/i.test(layer)) return true;
  // AutoCAD plots dimension layers in red on the sets seen so far. A page with
  // no colour information (every segment '') can still name its layers.
  if (color.length !== 7) return false;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  return r > 200 && g < 150 && b < 150;
}

export interface DimensionPair {
  /** The label as printed. */
  label: string;
  /** Where the label sits on the page. */
  box: Box;
  /** The label's value in metres. */
  value: number;
  /** The paired line's drawn length in points. */
  length: number;
  unit: DimensionUnit;
  /** Measured between the line's extension lines, so it carries no overshoot. */
  ticked: boolean;
}
type Pair = DimensionPair;

/** Reads a label as a dimension in metres, with the unit it was printed in. */
export function dimensionValue(label: string): { value: number; unit: DimensionUnit } | null {
  const trimmed = label.trim();
  if (DIMENSION_M.test(trimmed)) return { value: Number(trimmed), unit: 'm' };
  if (DIMENSION_MM.test(trimmed)) return { value: Number(trimmed) / 1000, unit: 'mm' };
  const imperial = trimmed.replace(/[′’]/g, "'").replace(/[″”]|''/g, '"').replace(QUALIFIER, '').trim();
  if (!/['"]/.test(imperial)) return null;
  const match = FEET_INCHES.exec(imperial);
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  const feet = Number(match[1] ?? 0);
  const inches = Number(match[2] ?? 0);
  if (inches >= 12) return null;
  const fraction = match[3] ? Number(match[3]) / Number(match[4]) : match[5] ? VULGAR[match[5]]! : 0;
  if (!(fraction < 1)) return null;
  return { value: (feet + (inches + fraction) / 12) * METERS_PER_FOOT, unit: 'ft' };
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

/**
 * Fits length = k · value + c to the pairs: k is the median of pairwise slopes
 * (Theil–Sen, so a mis-paired label cannot pull it) and c the median residual.
 * When every label states the same distance no slope exists, so the plain
 * ratio is used with no overshoot.
 */
function fitLine(pairs: readonly Pair[]): { k: number; c: number } {
  const slopes: number[] = [];
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      const dv = pairs[j]!.value - pairs[i]!.value;
      if (Math.abs(dv) < 0.2) continue;
      slopes.push((pairs[j]!.length - pairs[i]!.length) / dv);
    }
  }
  if (!slopes.length) return { k: median(pairs.map((p) => p.length / p.value)), c: 0 };
  const k = median(slopes);
  const c = median(pairs.map((p) => p.length - k * p.value));
  return { k, c };
}

interface Line { ax: number; ay: number; bx: number; by: number; length: number; horizontal: boolean; dimensionLayer: boolean }
/** A short segment across a dimension line: an extension line or a tick. `at` is its fixed
 *  coordinate (x for a vertical tick), `lo`..`hi` its extent along the other axis. */
interface Tick { horizontal: boolean; at: number; lo: number; hi: number }
/** The longest segment taken for an extension line or a tick. */
const MAX_TICK_PT = 60;

/**
 * The distance a dimension line states is the one between its two extension lines,
 * which its ticks also mark; the line itself overshoots them. Each end takes the
 * crossing whose overshoot matches the other end's best, because at a chain's
 * joint the neighbour's extension line stands a wall's width away.
 */
function tickLength(line: Line, ticks: readonly Tick[]): number | null {
  const lo = line.horizontal ? Math.min(line.ax, line.bx) : Math.min(line.ay, line.by);
  const hi = line.horizontal ? Math.max(line.ax, line.bx) : Math.max(line.ay, line.by);
  const at = line.horizontal ? line.ay : line.ax;
  const left: number[] = [];
  const right: number[] = [];
  for (const tick of ticks) {
    if (tick.horizontal === line.horizontal || tick.lo > at + 3 || tick.hi < at - 3) continue;
    if (tick.at >= lo - 2 && tick.at <= lo + MAX_OVERSHOOT_PT) left.push(tick.at - lo);
    if (tick.at <= hi + 2 && tick.at >= hi - MAX_OVERSHOOT_PT) right.push(hi - tick.at);
  }
  let best: [number, number] | null = null;
  for (const l of left) {
    for (const r of right) {
      if (!best || Math.abs(l - r) < Math.abs(best[0] - best[1])) best = [l, r];
    }
  }
  if (!best || Math.abs(best[0] - best[1]) > 3) return null;
  const length = hi - lo - best[0] - best[1];
  return length >= 4 ? length : null;
}

/** Every dimension label on the page with the line it stands on, for the fit and for checking. */
export function pairDimensions(page: PageData): DimensionPair[] {
  const { vector } = page;
  const lines: Line[] = [];
  const ticks: Tick[] = [];
  for (let i = 0; i < vector.count; i++) {
    const layer = vector.layers[vector.layer[i]!]!;
    const color = vector.colors[vector.color[i]!]!;
    const ax = vector.xy[i * 4]!;
    const ay = vector.xy[i * 4 + 1]!;
    const bx = vector.xy[i * 4 + 2]!;
    const by = vector.xy[i * 4 + 3]!;
    const horizontal = Math.abs(ay - by) < 0.3;
    const vertical = Math.abs(ax - bx) < 0.3;
    if ((!horizontal && !vertical) || isWhite(color)) continue;
    const length = Math.hypot(bx - ax, by - ay);
    if (length > 8) lines.push({ ax, ay, bx, by, length, horizontal, dimensionLayer: isDimensionLine(layer, color) });
    if (length <= MAX_TICK_PT) {
      ticks.push(horizontal
        ? { horizontal, at: ay, lo: Math.min(ax, bx), hi: Math.max(ax, bx) }
        : { horizontal, at: ax, lo: Math.min(ay, by), hi: Math.max(ay, by) });
    }
  }
  const pairs: Pair[] = [];
  for (const item of page.text) {
    if (item.source !== 'page') continue;
    const dimension = dimensionValue(item.str);
    if (!dimension || dimension.value < 0.5 || dimension.value > 300) continue;
    // A bare number pairs only with a line drawn as a dimension; a label in feet and
    // inches is unmistakable, and American exports plot everything black on no layer.
    const anyLine = dimension.unit === 'ft';
    const cx = (item.box.x0 + item.box.x1) / 2;
    const cy = (item.box.y0 + item.box.y1) / 2;
    // A label turned with a diagonal wall has no horizontal or vertical line to pair with.
    const turn = ((item.angle % 180) + 180) % 180;
    const wantHorizontal = turn < 10 || turn > 170;
    if (!wantHorizontal && Math.abs(turn - 90) >= 10) continue;
    // The text sits just above its line: Revit leaves up to one and a half text heights.
    const maxOffset = Math.max(10, item.size * 2);
    let best: Line | null = null;
    let bestScore = Infinity;
    for (const line of lines) {
      if (line.horizontal !== wantHorizontal || !(anyLine || line.dimensionLayer)) continue;
      const mx = (line.ax + line.bx) / 2;
      const my = (line.ay + line.by) / 2;
      const along = wantHorizontal ? Math.abs(cx - mx) : Math.abs(cy - my);
      const offset = wantHorizontal ? Math.abs(cy - my) : Math.abs(cx - mx);
      if (offset >= maxOffset || along > line.length * CENTRED_SHARE + 2) continue;
      const score = along / line.length + offset / (maxOffset * 1000);
      if (score < bestScore) {
        best = line;
        bestScore = score;
      }
    }
    if (best) {
      const ticked = tickLength(best, ticks);
      pairs.push({ label: item.str, box: item.box, value: dimension.value, length: ticked ?? best.length, unit: dimension.unit, ticked: ticked !== null });
    }
  }
  return pairs;
}

export function detectScale(page: PageData): PageScale | null {
  return fitScale(pairDimensions(page));
}

const distinctValues = (pairs: readonly DimensionPair[]): number => new Set(pairs.map((p) => p.value)).size;

/** Tick-measured pairs grouped by their ratio, largest group first: one group per drawing on the page. */
function ratioFamilies(pairs: readonly DimensionPair[]): DimensionPair[][] {
  const sorted = pairs.filter((p) => p.ticked).sort((a, b) => a.length / a.value - b.length / b.value);
  const families: DimensionPair[][] = [];
  for (const pair of sorted) {
    const last = families[families.length - 1];
    const ratio = pair.length / pair.value;
    const anchor = last ? median(last.map((p) => p.length / p.value)) : 0;
    if (last && Math.abs(ratio - anchor) <= FAMILY_TOLERANCE * anchor) last.push(pair);
    else families.push([pair]);
  }
  return families.sort((a, b) => b.length - a.length);
}

/** The ground a family's labels cover, with a margin on each axis for the drawing they stand around. */
function extentOf(pairs: readonly DimensionPair[], share: number): Box {
  const box = {
    x0: Math.min(...pairs.map((p) => p.box.x0)),
    y0: Math.min(...pairs.map((p) => p.box.y0)),
    x1: Math.max(...pairs.map((p) => p.box.x1)),
    y1: Math.max(...pairs.map((p) => p.box.y1)),
  };
  const padX = (box.x1 - box.x0) * share + 20;
  const padY = (box.y1 - box.y0) * share + 20;
  return { x0: box.x0 - padX, y0: box.y0 - padY, x1: box.x1 + padX, y1: box.y1 + padY };
}

/** The line through all the pairs, when most of them lie on it. */
function fitAll(pairs: readonly DimensionPair[]): { k: number; fits: readonly DimensionPair[] } | null {
  let { k, c } = fitLine(pairs);
  if (!(k > 0) || Math.abs(c) > MAX_OVERSHOOT_PT || Math.abs(c) > MAX_OVERSHOOT_SHARE * median(pairs.map((p) => p.length))) return null;
  let fits: readonly DimensionPair[] = pairs.filter((p) => Math.abs(p.length - (k * p.value + c)) <= Math.max(TOLERANCE * p.length, 1));
  if (fits.length / pairs.length < MIN_AGREEMENT) return null;
  if (pairs.length < MIN_SAMPLES || distinctValues(fits) < 3) {
    // Too few points to fit a line with an overshoot of its own: every pair must be
    // measured tick to tick, and one plain ratio must explain them all.
    if (!pairs.every((p) => p.ticked) || distinctValues(pairs) < 2) return null;
    k = median(pairs.map((p) => p.length / p.value));
    c = 0;
    if (!pairs.every((p) => Math.abs(p.length - k * p.value) <= Math.max(UNANIMOUS_TOLERANCE * p.length, 0.5))) return null;
    fits = pairs;
  }
  return { k, fits };
}

/** The dominant drawing's scale on a page that carries several (a plan with an
 *  enlarged bathroom beside it): the largest family of tick-measured pairs, with
 *  the line-measured pairs it explains once their overshoot is allowed for. */
function fitDominant(pairs: readonly DimensionPair[]): { k: number; fits: readonly DimensionPair[] } | null {
  const main = ratioFamilies(pairs)[0];
  if (!main || main.length < MIN_SAMPLES || distinctValues(main) < 3) return null;
  const k = median(main.map((p) => p.length / p.value));
  const rest = pairs.filter((p) => !p.ticked);
  const c = rest.length ? median(rest.map((p) => p.length - k * p.value)) : 0;
  if (Math.abs(c) > MAX_OVERSHOOT_PT) return null;
  const fits = pairs.filter((p) => Math.abs(p.length - (k * p.value + (p.ticked ? 0 : c))) <= Math.max(TOLERANCE * p.length, 1));
  return fits.length >= pairs.length * MIN_FAMILY_SHARE ? { k, fits } : null;
}

/** The scale the pairs agree on, or null when no drawing on the page can be trusted. */
export function fitScale(pairs: readonly DimensionPair[]): PageScale | null {
  if (pairs.length < MIN_UNANIMOUS_SAMPLES) return null;
  const chosen = fitAll(pairs) ?? fitDominant(pairs);
  if (!chosen) return null;
  const { k, fits } = chosen;
  if (1 / k < PLAUSIBLE_M_PER_PT[0] || 1 / k > PLAUSIBLE_M_PER_PT[1]) return null;
  const tally = new Map<DimensionUnit, number>();
  for (const p of fits) tally.set(p.unit, (tally.get(p.unit) ?? 0) + 1);
  const labelUnit = [...tally].sort((a, b) => b[1] - a[1])[0]![0];
  // Other drawings on the page: families the chosen scale does not explain.
  const foreign = ratioFamilies(pairs.filter((p) => !fits.includes(p)))
    .filter((family) => family.length >= MIN_FOREIGN_PAIRS && distinctValues(family) >= MIN_FOREIGN_VALUES
      && Math.abs(median(family.map((p) => p.length / p.value)) / k - 1) >= MIN_FOREIGN_RATIO_GAP)
    .map((family) => extentOf(family, 0.05));
  // Dimensions stand around the drawing they measure; the margin reaches a wall left undimensioned on one side.
  const extent = extentOf(fits, 0.15);
  return { metersPerPoint: 1 / k, samples: pairs.length, agreeing: fits.length, source: 'dimensions', labelUnit, extent, ...(foreign.length ? { foreign } : {}) };
}
