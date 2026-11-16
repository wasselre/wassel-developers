/**
 * Finds the plots of a site plan: the outline layers are burned into a grid, and
 * every closed space that holds a type label becomes a plot with a real polygon.
 */
import type { Box, PageData, Point, TextItem } from '../types.ts';
import { normalizeText } from '../text/normalize.ts';
import { distanceTransform, drawSegments, emptyMask, growSeeds, labelRegions } from './mask.ts';
import { ink } from './ink.ts';

export interface Plot {
  id: number;
  /** Outline in page points. */
  polygon: Point[];
  box: Box;
  typeCode: string | null;
  plotNumber: string | null;
  areaM2: number | null;
  /** Where the number came from: printed inside the plot, a bubble beside it, or none. */
  numberSource: 'inside' | 'nearby' | 'none';
}

const GRID_SCALE = 3;
/** Which layers draw plot outlines differs by set, so the likely ones are tried. */
const OUTLINE_CANDIDATES = [/WALL-HAT|Axis/i, /A-WALL|Axis/i, /WALL/i, /WALL|Axis/i];
/** A seed must sit this far from any line, in page points. Dash-dot perimeters
 *  leave wide gaps, so a deeper seed is tried when a shallow one leaks outside. */
const SEED_DEPTHS_POINTS = [2.5, 12];
const LABEL_FRAME_POINTS = 5;
const TYPE_LABEL = /TYPE\s*[.:\-]?\s*-?\s*([A-Z]{1,3}\d?)\b/;
const PLOT_NUMBER = /^\d{1,3}$/;

function typeLabels(items: readonly TextItem[]): Array<{ code: string; box: Box }> {
  const out: Array<{ code: string; box: Box }> = [];
  for (const item of items) {
    const match = TYPE_LABEL.exec(normalizeText(item.str).toUpperCase());
    if (match) out.push({ code: match[1]!, box: item.box });
  }
  return out;
}

/** Douglas-Peucker: keeps the corners of a traced outline. */
function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    const a = points[start]!;
    const b = points[end]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let far = -1;
    let farDistance = tolerance;
    for (let i = start + 1; i < end; i++) {
      const p = points[i]!;
      const distance = Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / length;
      if (distance > farDistance) {
        far = i;
        farDistance = distance;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([start, far], [far, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Walks the border of a region clockwise (Moore tracing). */
function traceOutline(labels: Int32Array, width: number, height: number, region: number, startIndex: number): Point[] {
  const at = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === region;
  const directions: Array<[number, number]> = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const startX = startIndex % width;
  const startY = Math.floor(startIndex / width);
  const points: Point[] = [{ x: startX, y: startY }];
  let x = startX;
  let y = startY;
  let heading = 6;
  for (let steps = 0; steps < 400_000; steps++) {
    let moved = false;
    for (let turn = 0; turn < 8; turn++) {
      const d = (heading + 6 + turn) % 8;
      const [dx, dy] = directions[d]!;
      if (at(x + dx, y + dy)) {
        x += dx;
        y += dy;
        heading = d;
        moved = true;
        break;
      }
    }
    if (!moved || (x === startX && y === startY)) break;
    points.push({ x, y });
  }
  return points;
}

function contains(box: Box, x: number, y: number): boolean {
  return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
}

interface PlotRegions {
  regions: Int32Array;
  width: number;
  height: number;
  first: Int32Array;
  pixels: Float64Array;
  byRegion: Map<number, string>;
}

/** One attempt at the plots with one idea of which layers draw their outlines. */
function regionsFrom(page: PageData, labels: Array<{ code: string; box: Box }>, outline: RegExp | null, seedDepth: number): PlotRegions {
  const mask = emptyMask(page.width, page.height, GRID_SCALE);
  drawSegments(mask, page.vector, (layer, color) => {
    if (outline) return outline.test(layer);
    return color === ink(0x636466) || color === ink(0x000000);
  }, 0);
  // Each label sits in a small frame, sometimes on the outline layers: lift the
  // frames out, or the frame itself would be read as the plot.
  for (const { box } of labels) {
    const x0 = Math.max(0, Math.floor((box.x0 - LABEL_FRAME_POINTS) * GRID_SCALE));
    const x1 = Math.min(mask.width, Math.ceil((box.x1 + LABEL_FRAME_POINTS) * GRID_SCALE));
    const y0 = Math.max(0, Math.floor((box.y0 - LABEL_FRAME_POINTS) * GRID_SCALE));
    const y1 = Math.min(mask.height, Math.ceil((box.y1 + LABEL_FRAME_POINTS) * GRID_SCALE));
    for (let y = y0; y < y1; y++) mask.data.fill(0, y * mask.width + x0, y * mask.width + x1);
  }
  // Plot lines stop short at streets and corners, so plots are split where the
  // space narrows, the same way rooms are split at doors.
  const depth = distanceTransform(mask);
  const free = new Uint8Array(mask.data.length);
  for (let i = 0; i < free.length; i++) free[i] = mask.data[i] ? 0 : 1;
  const { labels: seeds, count } = labelRegions(mask.width, mask.height, (i) => depth[i]! > seedDepth * GRID_SCALE);
  const regions = growSeeds(seeds, depth, free, mask.width);

  const first = new Int32Array(count + 1).fill(-1);
  const pixels = new Float64Array(count + 1);
  const touchesEdge = new Uint8Array(count + 1);
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i]!;
    if (!r) continue;
    if (first[r] === -1) first[r] = i;
    pixels[r]!++;
    const x = i % mask.width;
    const y = Math.floor(i / mask.width);
    if (x === 0 || y === 0 || x === mask.width - 1 || y === mask.height - 1) touchesEdge[r] = 1;
  }

  const byRegion = new Map<number, string>();
  for (const label of labels) {
    const cx = Math.floor(((label.box.x0 + label.box.x1) / 2) * GRID_SCALE);
    const cy = Math.floor(((label.box.y0 + label.box.y1) / 2) * GRID_SCALE);
    const r = regions[cy * mask.width + cx] ?? 0;
    const labelPixels = (label.box.x1 - label.box.x0 + LABEL_FRAME_POINTS * 2) * (label.box.y1 - label.box.y0 + LABEL_FRAME_POINTS * 2) * GRID_SCALE * GRID_SCALE;
    // A plot is much larger than the label in it, and one label names one plot.
    if (r && !touchesEdge[r] && !byRegion.has(r) && pixels[r]! > labelPixels * 4) byRegion.set(r, label.code);
  }
  return { regions, width: mask.width, height: mask.height, first, pixels, byRegion };
}

export function findPlots(page: PageData, metersPerPoint: number | null): Plot[] {
  const labels = typeLabels(page.text);
  if (labels.length < 3) return [];
  const hasLayers = page.vector.layers.length > 1;
  let best: PlotRegions | null = null;
  search: for (const outline of hasLayers ? OUTLINE_CANDIDATES : [null]) {
    for (const seedDepth of SEED_DEPTHS_POINTS) {
      const attempt = regionsFrom(page, labels, outline, seedDepth);
      if (!best || attempt.byRegion.size > best.byRegion.size) best = attempt;
      if (attempt.byRegion.size === labels.length) break search;
    }
  }
  if (!best) return [];
  const { regions, first, pixels, byRegion } = best;
  const mask = { width: best.width, height: best.height };

  const plots: Plot[] = [];
  for (const [region, code] of byRegion) {
    const outline = traceOutline(regions, mask.width, mask.height, region, first[region]!)
      .map((p) => ({ x: p.x / GRID_SCALE, y: p.y / GRID_SCALE }));
    const polygon = simplify(outline, 1.2);
    const xs = polygon.map((p) => p.x);
    const ys = polygon.map((p) => p.y);
    const box: Box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    const pointsSquared = pixels[region]! / (GRID_SCALE * GRID_SCALE);
    plots.push({
      id: region,
      polygon,
      box,
      typeCode: code,
      plotNumber: null,
      numberSource: 'none',
      areaM2: metersPerPoint ? pointsSquared * metersPerPoint * metersPerPoint : null,
    });
  }

  // A plot's number is printed inside it, or in a bubble just outside.
  const numbers = page.text.filter((t) => t.source === 'page' && PLOT_NUMBER.test(normalizeText(t.str)));
  const taken = new Set<TextItem>();
  for (const plot of plots) {
    const inside = numbers.filter((n) => contains(plot.box, (n.box.x0 + n.box.x1) / 2, (n.box.y0 + n.box.y1) / 2));
    const pick = inside.find((n) => !taken.has(n));
    if (pick) {
      taken.add(pick);
      plot.plotNumber = normalizeText(pick.str);
      plot.numberSource = 'inside';
    }
  }
  const cx = (p: Plot): number => (p.box.x0 + p.box.x1) / 2;
  const cy = (p: Plot): number => (p.box.y0 + p.box.y1) / 2;
  for (const plot of plots.filter((p) => !p.plotNumber)) {
    let best: TextItem | null = null;
    let bestDistance = Infinity;
    for (const n of numbers) {
      if (taken.has(n)) continue;
      const distance = Math.hypot((n.box.x0 + n.box.x1) / 2 - cx(plot), (n.box.y0 + n.box.y1) / 2 - cy(plot));
      if (distance < bestDistance) {
        best = n;
        bestDistance = distance;
      }
    }
    const reach = Math.max(plot.box.x1 - plot.box.x0, plot.box.y1 - plot.box.y0) * 1.2;
    if (best && bestDistance < reach) {
      taken.add(best);
      plot.plotNumber = normalizeText(best.str);
      plot.numberSource = 'nearby';
    }
  }
  return plots.sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
}
