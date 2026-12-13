import { describe, expect, it, vi } from 'vitest';
import { esriStyleUrl } from '../map/esriBasemap';
import { permitsEsriMapReads } from './esriMap';
import { guardedFetch } from './network';

const style = 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/streets?token=sample&language=ar';
const tiles = 'https://basemaps-api.arcgis.com/arcgis/rest/services/World_Basemap_v2/VectorTileServer';
const allowed = (url: string, method = 'GET') => permitsEsriMapReads(new URL(url), method);

describe('the browser guard and the Esri map', () => {
  it('lets the map read its style and its tiles', () => {
    for (const url of [style, tiles, `${tiles}/?f=json`, `${tiles}/tile/5/13/19.pbf?token=sample`]) expect(allowed(url), url).toBe(true);
  });

  it('is the address the map asks for when a key is set', () => {
    const asked = new URL(esriStyleUrl('ar'));
    if (asked.origin === 'https://basemapstyles-api.arcgis.com') expect(permitsEsriMapReads(asked, 'GET')).toBe(true);
  });

  it('refuses every other method', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) expect(allowed(style, method), method).toBe(false);
  });

  it('refuses every other address, also of Esri and look-alikes', () => {
    for (const url of [
      'https://www.arcgis.com/sharing/rest/generateToken', 'https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer',
      'https://cdn.arcgis.com/sharing/rest/content/items/x', 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/self',
      'https://basemaps-api.arcgis.com/arcgis/rest/services/Other/VectorTileServer/tile/1/1/1.pbf', `${tiles}/tile/5/13/19.pbf/extra`,
      'http://basemaps-api.arcgis.com/arcgis/rest/services/World_Basemap_v2/VectorTileServer', 'https://basemapstyles-api.arcgis.com.example.com/arcgis/rest/services/styles/v2/styles/arcgis/streets',
      'https://user:word@basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/streets', 'https://example.com/',
    ]) expect(allowed(url), url).toBe(false);
  });

  it('works inside the guard, which still blocks the rest', async () => {
    const original = vi.fn(async () => new Response('{}'));
    const guarded = guardedFetch(original as unknown as typeof fetch, 'https://app.invalid', permitsEsriMapReads);
    await expect(guarded(style)).resolves.toBeInstanceOf(Response);
    await expect(guarded(style, { method: 'POST' })).rejects.toThrow(/External network actions are disabled/);
    await expect(guarded('https://example.com/')).rejects.toThrow(/External network actions are disabled/);
    expect(original).toHaveBeenCalledTimes(1);
  });
});
