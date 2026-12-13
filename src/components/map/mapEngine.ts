/** What PlacesMap needs from a map service, so the pins, the card and the names are ours on either one. */
import type { RefObject } from 'react';

export interface LatLng { lat: number; lng: number }
export interface MapEngine {
  /** The point on the map's box, in px. */
  project(at: LatLng): { x: number; y: number } | null;
  /** Keeps our own element on a place while the map moves. Returns its removal. */
  attach(element: HTMLElement, at: LatLng, anchor: 'bottom' | 'center', zIndex?: number): () => void;
  /** moved: every frame of a move; settled: it stopped; grabbed: a person started to drag. */
  on(event: 'moved' | 'settled' | 'grabbed', handler: () => void): () => void;
  fit(places: LatLng[], padding: { top: number; bottom: number; left: number; right: number }, maxZoom: number): void;
  /** Zoom on 256 px tiles (Google's count). */
  zoom(): number;
  zoomBy(step: number): void;
  look(at: LatLng, minZoom: number): void;
  /** Moves the map so the place lies at this height of its box, in the middle across. */
  bring(at: LatLng, y: number): void;
  contains(at: LatLng): boolean;
  centerLat(): number;
}
export interface EngineState { engine: MapEngine | null; failed: boolean }
export type UseMapEngine = (box: RefObject<HTMLDivElement>, isAr: boolean) => EngineState;

/**
 * Which service draws the streets. Esri only with our own key: its terms do not allow the public style in a live app
 * (docs/places-map.md). Without a key, or once Esri has not answered, today's Google map. `?map=esri` shows Esri's public
 * style on a developer's own machine only; a built app never reads it.
 */
export function firstMapService(hasKey: boolean, development: boolean, search: string): 'esri' | 'google' {
  return hasKey || (development && new URLSearchParams(search).get('map') === 'esri') ? 'esri' : 'google';
}
