/**
 * The streets under the projects map come from Esri. The browser may read exactly the two services that map uses, and only
 * read them: the style (basemapstyles-api) and the tiles that style names (basemaps-api). Owner's decision, 13 December 2026:
 * "Open the safety rule". Every other address of Esri's, and every other method, stays blocked.
 */
const STYLE = 'https://basemapstyles-api.arcgis.com', STYLE_PATH = '/arcgis/rest/services/styles/v2/styles/arcgis/streets';
const TILES = 'https://basemaps-api.arcgis.com', TILES_PATH = /^\/arcgis\/rest\/services\/World_Basemap_v2\/VectorTileServer(?:\/|\/tile\/\d+\/\d+\/\d+\.pbf)?$/;

export function permitsEsriMapReads(url: URL, method: string): boolean {
  if (method !== 'GET' || url.username || url.password || url.hash) return false;
  return (url.origin === STYLE && url.pathname === STYLE_PATH) || (url.origin === TILES && TILES_PATH.test(url.pathname));
}
