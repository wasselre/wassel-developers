import { expect, it, vi } from 'vitest';
import type { StyleSpecification } from '@/lib/map/maplibre';
import { GEO_MAP_STYLE } from '@/lib/locationUtils';
import { resolveEsriVectorSources, SEA, wasselizeStyle } from './esriBasemap';

const fill = (id: string) => ({ id, type: 'fill', source: 'esri', 'source-layer': id, paint: { 'fill-color': '#FFFFFF', 'fill-pattern': 'x' } });
const line = (id: string) => ({ id, type: 'line', source: 'esri', 'source-layer': id, paint: { 'line-color': '#FFFFFF' } });

it('draws every water layer of the Esri map in the sea colour, and nothing else', () => {
  const water = ['Marine area', 'Bathymetry/depth 2', 'Water area/Lake or river', 'Special area of interest/Water'].map(fill).concat([line('Water line/Stream or river'), line('Coastline')] as never);
  const land = ['Land/Not ice', 'Urban area', 'Park or farming', 'Building'].map(fill).concat([line('Road/Freeway Motorway/1'), line('Boundary line/Admin0/0')] as never);
  const style = wasselizeStyle({ version: 8, sources: {}, layers: [...water, ...land] } as unknown as StyleSpecification);
  const colour = Object.fromEntries(style.layers.map((layer) => { const paint = (layer.paint ?? {}) as Record<string, unknown>; return [layer.id, paint['fill-color'] ?? paint['line-color']]; }));
  for (const { id } of water) expect([id, colour[id]]).toEqual([id, SEA]);
  for (const { id } of land) expect(colour[id], id).not.toBe(SEA);
});

it("leaves Google's map as it is", () => {
  expect(JSON.stringify(GEO_MAP_STYLE).toUpperCase()).not.toContain(SEA);
});

it('a source with its tiles listed keeps no address, so MapLibre makes no call of its own; one without is read once', async () => {
  const read = vi.fn(async () => ({ ok: true, json: async () => ({ tiles: ['tile/{z}/{y}/{x}.pbf'], minLOD: 0, maxLOD: 16 }) }));
  vi.stubGlobal('fetch', read);
  try {
    const style = (source: object) => ({ version: 8, sources: { esri: source }, layers: [] }) as unknown as StyleSpecification;
    const listed = { type: 'vector', url: 'https://tiles.example/VectorTileServer', tiles: ['https://tiles.example/{z}/{y}/{x}.pbf?token=x'], maxzoom: 15, attribution: 'Esri' };
    expect((await resolveEsriVectorSources(style(listed))).sources.esri).toEqual({ type: 'vector', tiles: listed.tiles, maxzoom: 15, attribution: 'Esri' });
    expect(read).not.toHaveBeenCalled();
    expect((await resolveEsriVectorSources(style({ type: 'vector', url: 'https://tiles.example/VectorTileServer?token=x' }))).sources.esri)
      .toEqual({ type: 'vector', tiles: ['https://tiles.example/VectorTileServer/tile/{z}/{y}/{x}.pbf?token=x'], minzoom: 0, maxzoom: 16 });
    expect(read).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllGlobals(); }
});
