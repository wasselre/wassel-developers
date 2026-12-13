/** Esri's streets in Wassel's colours, drawn by MapLibre. Its code loads only when a map opens. */
import { useEffect, useState } from 'react';
import { DEFAULT_MAP_CENTER } from '@/lib/locationUtils';
import type { LatLng, MapEngine, UseMapEngine } from './mapEngine';

/** Past this the map counts as not answering, and the caller falls back to the other one. */
const ANSWER_MS = 12_000;
/** Refused, or the month's free amount is used up. */
const REFUSED = new Set([401, 402, 403, 429, 498, 499]);

export const useEsriEngine: UseMapEngine = (box, isAr) => {
  const [engine, setEngine] = useState<MapEngine | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let over = false, stop = () => undefined as void;
    setFailed(false);
    const fail = (why: unknown) => {
      if (over) return;
      over = true;
      // The address carries the key: say what happened, never the request itself.
      console.error('[places-map] Esri did not answer, using Google:', why instanceof Error ? why.name : why);
      stop(); setEngine(null); setFailed(true);
    };
    const late = window.setTimeout(() => fail('no answer in time'), ANSWER_MS);
    void (async () => {
      try {
        const [ml, esri] = await Promise.all([import('@/lib/map/maplibre'), import('@/lib/map/esriBasemap')]);
        const style = await esri.loadWasselStyle(isAr ? 'ar' : 'en');
        if (over || !box.current) return;
        const map = new ml.Map({ container: box.current, style, center: [DEFAULT_MAP_CENTER.lng, DEFAULT_MAP_CENTER.lat], zoom: 10, attributionControl: false, dragRotate: false, pitchWithRotate: false, fadeDuration: 0 });
        stop = () => map.remove();
        map.touchZoomRotate.disableRotation();
        map.addControl(new ml.AttributionControl({ compact: false, customAttribution: esri.ESRI_ATTRIBUTION }), 'bottom-left');
        map.on('error', (event) => { const status = (event.error as { status?: number } | undefined)?.status; if (status && REFUSED.has(status)) fail(`status ${status}`); });
        map.once('load', () => {
          if (over) return;
          window.clearTimeout(late);
          const spot = (at: LatLng): [number, number] => [at.lng, at.lat];
          setEngine({
            project: (at) => { const p = map.project(spot(at)); return { x: p.x, y: p.y }; },
            attach(element, at, anchor, zIndex = 0) {
              const holder = document.createElement('div');
              holder.style.zIndex = String(zIndex); holder.append(element);
              const marker = new ml.Marker({ element: holder, anchor }).setLngLat(spot(at)).addTo(map);
              return () => { marker.remove(); };
            },
            on(name, handler) {
              const event = ({ moved: 'move', settled: 'moveend', grabbed: 'dragstart' } as const)[name];
              map.on(event, handler);
              return () => { map.off(event, handler); };
            },
            fit(places, padding, maxZoom) {
              const bounds = new ml.LngLatBounds();
              places.forEach((at) => bounds.extend(spot(at)));
              map.fitBounds(bounds, { padding, maxZoom: maxZoom - 1, animate: false });
            },
            // MapLibre counts zoom on 512 px tiles.
            zoom: () => map.getZoom() + 1,
            zoomBy: (step) => { map.zoomTo(map.getZoom() + step, { duration: 200 }); },
            look(at, minZoom) { map.jumpTo({ center: spot(at), zoom: Math.max(minZoom - 1, map.getZoom()) }); },
            bring(at, y) { map.easeTo({ center: spot(at), offset: [0, y - map.getContainer().clientHeight / 2], duration: 250 }); },
            contains: (at) => map.getBounds().contains(spot(at)),
            centerLat: () => map.getCenter().lat,
          });
        });
      } catch (error) { fail(error); }
    })();
    return () => { over = true; window.clearTimeout(late); setEngine(null); stop(); };
  }, [isAr, box]);
  return { engine, failed };
};
