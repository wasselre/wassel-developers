import { expect, it } from 'vitest';
import type { StyleSpecification } from '@/lib/map/maplibre';
import { GEO_MAP_STYLE } from '@/lib/locationUtils';
import { SEA, wasselizeStyle } from './esriBasemap';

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
