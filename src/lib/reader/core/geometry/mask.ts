/**
 * Raster helpers for reading drawings. Lines are burned into a pixel grid, and
 * rooms and plots are found as the spaces those lines enclose. This is far more
 * forgiving than following vectors, because CAD lines rarely meet exactly.
 */
import type { VectorData } from '../types.ts';

export interface Mask {
  width: number;
  height: number;
  /** Pixels per PDF point. */
  scale: number;
  /** 1 where a line was drawn. */
  data: Uint8Array;
}

export function emptyMask(pageWidth: number, pageHeight: number, scale: number): Mask {
  const width = Math.ceil(pageWidth * scale);
  const height = Math.ceil(pageHeight * scale);
  return { width, height, scale, data: new Uint8Array(width * height) };
}

function plot(mask: Mask, x: number, y: number, radius: number): void {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const px = x + dx;
      const py = y + dy;
      if (px >= 0 && py >= 0 && px < mask.width && py < mask.height) mask.data[py * mask.width + px] = 1;
    }
  }
}

export function drawLine(mask: Mask, x0: number, y0: number, x1: number, y1: number, radius: number): void {
  let ax = Math.round(x0 * mask.scale);
  let ay = Math.round(y0 * mask.scale);
  const bx = Math.round(x1 * mask.scale);
  const by = Math.round(y1 * mask.scale);
  const dx = Math.abs(bx - ax);
  const dy = -Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    plot(mask, ax, ay, radius);
    if (ax === bx && ay === by) return;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; ax += sx; }
    if (e2 <= dx) { err += dx; ay += sy; }
  }
}

/** Burns every segment the predicate accepts. Returns how many it drew. */
export function drawSegments(
  mask: Mask,
  vector: VectorData,
  accept: (layer: string, color: string) => boolean,
  radius: number,
): number {
  const layerOk = vector.layers.map(() => new Map<number, boolean>());
  let drawn = 0;
  for (let i = 0; i < vector.count; i++) {
    const l = vector.layer[i]!;
    const c = vector.color[i]!;
    let ok = layerOk[l]!.get(c);
    if (ok === undefined) {
      ok = accept(vector.layers[l]!, vector.colors[c]!);
      layerOk[l]!.set(c, ok);
    }
    if (!ok) continue;
    drawLine(mask, vector.xy[i * 4]!, vector.xy[i * 4 + 1]!, vector.xy[i * 4 + 2]!, vector.xy[i * 4 + 3]!, radius);
    drawn++;
  }
  return drawn;
}

/** Distance in pixels from every free pixel to the nearest set pixel
 *  (Felzenszwalb and Huttenlocher's linear-time method). */
export function distanceTransform(mask: Mask): Float32Array {
  const { width, height, data } = mask;
  const INF = 1e12;
  const grid = new Float64Array(width * height);
  for (let i = 0; i < grid.length; i++) grid[i] = data[i] ? 0 : INF;
  const n = Math.max(width, height);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < length; q++) {
      let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k--;
        s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q++) {
      while (z[k + 1]! < q) k++;
      const p = v[k]!;
      d[q] = (q - p) * (q - p) + f[p]!;
    }
  };
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = grid[y * width + x]!;
    pass(height);
    for (let y = 0; y < height; y++) grid[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = grid[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x++) grid[y * width + x] = d[x]!;
  }
  const out = new Float32Array(grid.length);
  for (let i = 0; i < grid.length; i++) out[i] = Math.sqrt(grid[i]!);
  return out;
}

/** 4-connected labelling of pixels that pass the test. Labels start at 1. */
export function labelRegions(
  width: number,
  height: number,
  inside: (index: number) => boolean,
): { labels: Int32Array; count: number } {
  const labels = new Int32Array(width * height);
  const stack: number[] = [];
  let count = 0;
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] || !inside(start)) continue;
    count++;
    labels[start] = count;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const try_ = (j: number): void => {
        if (!labels[j] && inside(j)) {
          labels[j] = count;
          stack.push(j);
        }
      };
      if (x > 0) try_(i - 1);
      if (x < width - 1) try_(i + 1);
      if (i >= width) try_(i - width);
      if (i < labels.length - width) try_(i + width);
    }
  }
  return { labels, count };
}

function grown(mask: Mask, radius: number): Mask {
  const distance = distanceTransform(mask);
  const data = new Uint8Array(distance.length);
  for (let i = 0; i < data.length; i++) data[i] = distance[i]! <= radius ? 1 : 0;
  return { ...mask, data };
}

function shrunk(mask: Mask, radius: number): Mask {
  const inverse = { ...mask, data: mask.data.map((v) => (v ? 0 : 1)) };
  const distance = distanceTransform(inverse);
  const data = new Uint8Array(distance.length);
  for (let i = 0; i < data.length; i++) data[i] = distance[i]! > radius ? 1 : 0;
  return { ...mask, data };
}

/** Fills gaps narrower than twice the radius: hatching becomes a solid band. */
export const closeMask = (mask: Mask, radius: number): Mask => shrunk(grown(mask, radius), radius);

/** Removes anything thinner than twice the radius: lone lines vanish, walls stay. */
export const openMask = (mask: Mask, radius: number): Mask => grown(shrunk(mask, radius), radius);

/**
 * Grows labelled seeds into the free space, widest parts first, so two rooms
 * joined by a door meet at the door. `depth` is the distance transform.
 */
export function growSeeds(seeds: Int32Array, depth: Float32Array, free: Uint8Array, width: number): Int32Array {
  const labels = seeds.slice();
  const height = labels.length / width;
  let top = 0;
  for (let i = 0; i < depth.length; i++) if (free[i] && depth[i]! > top) top = depth[i]!;
  const levels = Math.ceil(top) + 1;
  const buckets: number[][] = Array.from({ length: levels }, () => []);
  const queued = new Uint8Array(labels.length);
  const enqueue = (i: number): void => {
    if (queued[i] || labels[i] || !free[i]) return;
    queued[i] = 1;
    buckets[Math.floor(depth[i]!)]!.push(i);
  };
  const neighbours = (i: number, visit: (j: number) => void): void => {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < width * (height - 1)) visit(i + width);
  };
  for (let i = 0; i < labels.length; i++) if (labels[i]) neighbours(i, enqueue);
  for (let level = levels - 1; level >= 0; level--) {
    const bucket = buckets[level]!;
    while (bucket.length) {
      const i = bucket.pop()!;
      let label = 0;
      neighbours(i, (j) => {
        if (!label && labels[j]) label = labels[j]!;
      });
      if (!label) continue;
      labels[i] = label;
      neighbours(i, (j) => {
        const before = queued[j];
        enqueue(j);
        // A neighbour deeper than this level goes back into this level's bucket.
        if (!before && queued[j] && Math.floor(depth[j]!) > level) {
          buckets[Math.floor(depth[j]!)]!.pop();
          bucket.push(j);
        }
      });
    }
  }
  return labels;
}
