/** The map service of today: Google, in Wassel's colours, with every control and name left to us. */
import { useEffect, useState } from 'react';
import { useJsApiLoader } from '@react-google-maps/api';
import { DEFAULT_MAP_CENTER, GEO_MAP_STYLE } from '@/lib/locationUtils';
import { getMapsLoaderOptions, isMapsKeyConfigured } from '@/lib/mapsLoader';
import type { LatLng, MapEngine, UseMapEngine } from './mapEngine';

interface Held { element: HTMLElement; at: LatLng; anchor: 'bottom' | 'center'; holder: HTMLElement }

function makeEngine(map: google.maps.Map, onReady: () => void): { engine: MapEngine; stop: () => void } {
  const held = new Set<Held>();
  const overlay = new google.maps.OverlayView();
  const put = (one: Held) => {
    const pane = overlay.getPanes()?.overlayMouseTarget, point = overlay.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(one.at.lat, one.at.lng));
    if (!pane || !point) return;
    if (one.holder.parentNode !== pane) pane.append(one.holder);
    one.holder.style.left = `${point.x}px`; one.holder.style.top = `${point.y}px`;
  };
  overlay.onAdd = () => held.forEach(put);
  // Google gives no position before the overlay's first drawing, some time after it is added: nothing is asked of it until then.
  let told = false;
  overlay.draw = () => { held.forEach(put); if (!told && overlay.getProjection()) { told = true; onReady(); } };
  overlay.onRemove = () => held.forEach((one) => one.holder.remove());
  overlay.setMap(map);
  const point = (at: LatLng) => overlay.getProjection()?.fromLatLngToContainerPixel(new google.maps.LatLng(at.lat, at.lng)) ?? null;
  const engine: MapEngine = {
    project: (at) => { const p = point(at); return p && { x: p.x, y: p.y }; },
    attach(element, at, anchor, zIndex = 0) {
      const holder = document.createElement('div');
      holder.style.cssText = `position:absolute;width:max-content;transform:translate(-50%,${anchor === 'bottom' ? '-100%' : '-50%'});z-index:${zIndex}`;
      holder.append(element);
      // A press on a pin is the pin's, not the map's under it.
      if (anchor === 'bottom') google.maps.OverlayView.preventMapHitsFrom(holder);
      const one = { element, at, anchor, holder };
      held.add(one); put(one);
      return () => { held.delete(one); holder.remove(); };
    },
    on(event, handler) {
      const listener = map.addListener({ moved: 'bounds_changed', settled: 'idle', grabbed: 'dragstart' }[event], handler);
      return () => listener.remove();
    },
    fit(places, padding, maxZoom) {
      const bounds = new google.maps.LatLngBounds();
      places.forEach((at) => bounds.extend(at));
      map.fitBounds(bounds, padding);
      google.maps.event.addListenerOnce(map, 'idle', () => { if ((map.getZoom() ?? 0) > maxZoom) map.setZoom(maxZoom); });
    },
    zoom: () => map.getZoom() ?? 11,
    zoomBy: (step) => map.setZoom((map.getZoom() ?? 11) + step),
    look(at, minZoom) { map.setCenter(at); if ((map.getZoom() ?? 0) < minZoom) map.setZoom(minZoom); },
    bring(at, y) { map.panTo(at); map.panBy(0, Math.round(map.getDiv().clientHeight / 2 - y)); },
    contains: (at) => map.getBounds()?.contains(at) ?? true,
    centerLat: () => map.getCenter()?.lat() ?? DEFAULT_MAP_CENTER.lat,
  };
  return { engine, stop: () => { overlay.setMap(null); google.maps.event.clearInstanceListeners(map); } };
}

export const useGoogleEngine: UseMapEngine = (box, isAr) => {
  const { isLoaded, loadError } = useJsApiLoader(getMapsLoaderOptions(isAr ? 'ar' : 'en'));
  const [engine, setEngine] = useState<MapEngine | null>(null);
  const ready = isLoaded && isMapsKeyConfigured();
  useEffect(() => {
    if (!ready || !box.current) return;
    const map = new google.maps.Map(box.current, { center: DEFAULT_MAP_CENTER, zoom: 11, styles: GEO_MAP_STYLE, disableDefaultUI: true, clickableIcons: false, gestureHandling: 'greedy' });
    let made: ReturnType<typeof makeEngine> | null = null;
    const first = google.maps.event.addListenerOnce(map, 'idle', () => { made = makeEngine(map, () => setTimeout(() => { if (made) setEngine(made.engine); }, 0)); });
    return () => { first.remove(); made?.stop(); made = null; setEngine(null); };
  }, [ready, box]);
  return { engine, failed: !!loadError || !isMapsKeyConfigured() };
};
