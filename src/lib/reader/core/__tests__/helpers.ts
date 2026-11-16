import type { Box, PageData, TextItem, VectorData } from '../types.ts';

export const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });

export function text(str: string, at: Box, source: TextItem['source'] = 'page', size = 10, angle = 0): TextItem {
  return { str, box: at, angle, size, source };
}

/** Segments as [x0, y0, x1, y1, layer, color, width?]; the pen is 1 pt wide unless given. */
export function vectorOf(segments: Array<[number, number, number, number, string, string, number?]>): VectorData {
  const layers = [''];
  const colors = [''];
  const index = (list: string[], value: string): number => {
    const at = list.indexOf(value);
    if (at >= 0) return at;
    list.push(value);
    return list.length - 1;
  };
  const xy = new Float32Array(segments.length * 4);
  const layer = new Uint16Array(segments.length);
  const color = new Uint16Array(segments.length);
  const width = new Float32Array(segments.length);
  segments.forEach(([x0, y0, x1, y1, l, c, w], i) => {
    xy.set([x0, y0, x1, y1], i * 4);
    layer[i] = index(layers, l);
    color[i] = index(colors, c);
    width[i] = w ?? 1;
  });
  return { layers, colors, xy, layer, color, width, count: segments.length };
}

export function pageOf(partial: Partial<PageData>): PageData {
  return { pageNumber: 1, width: 1190, height: 842, text: [], vector: vectorOf([]), images: [], ...partial };
}
