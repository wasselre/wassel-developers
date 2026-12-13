/** Whether this build carries our Esri key, without loading the map's own code (esriBasemap.ts reads the key itself). */
export function isArcgisKeyConfigured(): boolean {
  return Boolean((import.meta.env.VITE_ARCGIS_API_KEY as string | undefined)?.trim());
}
