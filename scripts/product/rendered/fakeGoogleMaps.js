/*
 * A stand-in for Google Maps in the rendered checks: no key, no network. It draws a plain background, puts each marker
 * where its coordinates fall and sends the same events (mouseover, mouseout, click, dragstart, bounds_changed, idle),
 * so a check can hover a pin and look at what the app does. It is never part of the app.
 *
 * It answers late, as Google does: getZoom() and getCenter() give the new view at once, but an overlay has no projection
 * until it is added, and its projection follows a move only once the view is drawn (live fault, 13 Dec 2026).
 */
(() => {
  const DRAWN_MS = 40;
  const listeners = new WeakMap();
  const add = (target, name, fn) => { const map = listeners.get(target) ?? new Map(); listeners.set(target, map); const set = map.get(name) ?? new Set(); map.set(name, set); set.add(fn); return { remove: () => set.delete(fn) }; };
  const fire = (target, name, ...args) => { for (const fn of [...(listeners.get(target)?.get(name) ?? [])]) fn(...args); };
  class MVC { addListener(name, fn) { return add(this, name, fn); } set() {} setOptions() {} bindTo() {} }
  class LatLng { constructor(a, b) { const of = (v, k) => (typeof v === 'object' ? (typeof v[k] === 'function' ? v[k]() : v[k]) : null); this.a = of(a, 'lat') ?? a; this.b = of(a, 'lng') ?? b; } lat() { return this.a; } lng() { return this.b; } toJSON() { return { lat: this.a, lng: this.b }; } }
  class LatLngBounds { constructor() { this.p = []; } extend(x) { this.p.push(new LatLng(x)); return this; } union(o) { this.p.push(...o.p); return this; } isEmpty() { return !this.p.length; } contains() { return true; }
    getNorthEast() { return new LatLng(Math.max(...this.p.map((x) => x.a)), Math.max(...this.p.map((x) => x.b))); } getSouthWest() { return new LatLng(Math.min(...this.p.map((x) => x.a)), Math.min(...this.p.map((x) => x.b))); }
    getCenter() { const n = this.getNorthEast(), s = this.getSouthWest(); return new LatLng((n.a + s.a) / 2, (n.b + s.b) / 2); } }
  class Size { constructor(w, h) { this.width = w; this.height = h; } }
  class Point { constructor(x, y) { this.x = x; this.y = y; } }
  class Map_ extends MVC {
    constructor(div, options) {
      super(); this.div = div; this.center = new LatLng(options.center ?? { lat: 24.7, lng: 46.7 }); this.zoom = options.zoom ?? 11; this.markers = new Set(); this.overlays = new Set(); this.controls = new Proxy([], { get: (t, k) => t[k] ?? (t[k] = []) });
      div.style.position = 'relative'; div.style.overflow = 'hidden'; div.style.isolation = 'isolate'; div.dataset.fakeMap = '';
      div.style.background = 'repeating-linear-gradient(32deg,#e6dcc6 0 2px,transparent 2px 90px),repeating-linear-gradient(122deg,#e6dcc6 0 2px,transparent 2px 120px),#f2ead9';
      div.addEventListener('click', (e) => { if (e.target === div) fire(this, 'click', {}); });
      this.drawn = { center: this.center, zoom: this.zoom };
      setTimeout(() => { fire(this, 'bounds_changed'); fire(this, 'idle'); }, 0);
    }
    // World pixels at this zoom, close enough to Mercator for a city.
    world(p, zoom = this.zoom) { const s = 256 * 2 ** zoom; return { x: ((new LatLng(p).b + 180) / 360) * s, y: ((1 - Math.asinh(Math.tan((new LatLng(p).a * Math.PI) / 180)) / Math.PI) / 2) * s }; }
    pixel(p) { const a = this.world(p), c = this.world(this.center); return new Point(a.x - c.x + this.div.clientWidth / 2, a.y - c.y + this.div.clientHeight / 2); }
    /** Where the view on screen puts a place: after a move that is the old view until the new one is drawn. */
    shown(p) { const a = this.world(p, this.drawn.zoom), c = this.world(this.drawn.center, this.drawn.zoom); return new Point(a.x - c.x + this.div.clientWidth / 2, a.y - c.y + this.div.clientHeight / 2); }
    moved() {
      for (const m of this.markers) m.place();
      fire(this, 'center_changed'); clearTimeout(this.soon);
      this.soon = setTimeout(() => { this.drawn = { center: this.center, zoom: this.zoom }; for (const o of this.overlays) if (o.added) o.draw?.(); fire(this, 'bounds_changed'); fire(this, 'idle'); }, DRAWN_MS);
    }
    panTo(p) { this.center = new LatLng(p); window.fakeMapMoves = (window.fakeMapMoves ?? 0) + 1; this.moved(); } setCenter(p) { this.center = new LatLng(p); this.moved(); }
    panBy(x, y) { const s = 256 * 2 ** this.zoom; const c = this.world(this.center); const wy = c.y + y, wx = c.x + x; this.center = new LatLng((Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / s))) * 180) / Math.PI, (wx / s) * 360 - 180); this.moved(); }
    getCenter() { return this.center; } getZoom() { return this.zoom; } setZoom(z) { this.zoom = z; this.moved(); fire(this, 'zoom_changed'); } getDiv() { return this.div; } getBounds() { return new LatLngBounds().extend({ lat: 24, lng: 46 }).extend({ lat: 25, lng: 47 }); } setOptions() {}
    /** With the room asked for at each side and as near as the places allow, as Google's. */
    fitBounds(b, room = 55) {
      const pad = typeof room === 'number' ? { top: room, bottom: room, left: room, right: room } : room, n = b.getNorthEast(), s = b.getSouthWest(); this.center = b.getCenter();
      for (this.zoom = 21; this.zoom > 3; this.zoom -= 1) { const a = this.world(n), c = this.world(s); if (Math.abs(a.x - c.x) < this.div.clientWidth - pad.left - pad.right && Math.abs(a.y - c.y) < this.div.clientHeight - pad.top - pad.bottom) break; }
      this.panBy((pad.right - pad.left) / 2, (pad.bottom - pad.top) / 2);
    }
  }
  class Marker extends MVC {
    constructor(o = {}) { super(); this.o = o; if (o.map) this.setMap(o.map); }
    setMap(map) { this.map?.markers.delete(this); this.el?.remove(); this.el = null; this.map = map; if (!map) return; map.markers.add(this);
      const icon = this.o.icon, el = document.createElement('div'); this.el = el; el.dataset.fakeMarker = this.o.title ?? ''; el.style.cssText = 'position:absolute;cursor:pointer;line-height:0';
      if (icon?.url) { const img = new Image(); img.src = icon.url; el.append(img); el.style.width = `${icon.scaledSize?.width}px`; el.style.height = `${icon.scaledSize?.height}px`; } else if (!this.o.label) el.style.display = 'none';
      el.addEventListener('mouseenter', () => fire(this, 'mouseover', {})); el.addEventListener('mouseleave', () => fire(this, 'mouseout', {})); el.addEventListener('click', (e) => { e.stopPropagation(); fire(this, 'click', {}); });
      map.div.append(el); this.place(); }
    place() { if (!this.el) return; const p = this.map.pixel(this.o.position), a = this.o.icon?.anchor ?? { x: 0, y: 0 }; this.el.style.left = `${p.x - a.x}px`; this.el.style.top = `${p.y - a.y}px`; this.el.style.zIndex = String(Math.min(this.o.zIndex ?? Math.round(p.y), 2e9)); }
    getMap() { return this.map; } getIcon() { return this.o.icon; } setIcon(i) { this.o.icon = i; const img = this.el?.querySelector('img'); if (img && i?.url) { img.src = i.url; this.el.style.width = `${i.scaledSize.width}px`; this.el.style.height = `${i.scaledSize.height}px`; this.place(); } } getPosition() { return new LatLng(this.o.position); } setPosition(p) { this.o.position = p; this.place(); } setZIndex(z) { this.o.zIndex = z ?? undefined; this.place(); } getZIndex() { return this.o.zIndex; } setVisible() {} getVisible() { return true; } setOptions(o) { Object.assign(this.o, o); this.place(); } setTitle() {}
  }
  Marker.MAX_ZINDEX = 1000000;
  class OverlayView extends MVC {
    setMap(map) {
      this.map?.overlays.delete(this); this.pane?.remove(); this.added = false;
      const before = this.map; this.map = map;
      if (!map) { if (before) this.onRemove?.(); return; }
      this.pane = document.createElement('div'); this.pane.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:3'; map.div.append(this.pane); map.overlays.add(this);
      setTimeout(() => { if (this.map !== map) return; this.added = true; this.onAdd?.(); this.draw?.(); }, DRAWN_MS);
    }
    getMap() { return this.map; } getPanes() { return this.added ? { overlayMouseTarget: this.pane, overlayLayer: this.pane, floatPane: this.pane } : null; }
    getProjection() { return this.added ? { fromLatLngToContainerPixel: (p) => this.map.shown(p), fromLatLngToDivPixel: (p) => this.map.shown(p) } : undefined; }
    static preventMapHitsFrom(element) { element.addEventListener('click', (e) => e.stopPropagation()); }
  }
  class Shape extends MVC { setMap() {} setStyle() {} addGeoJson() { return []; } forEach() {} remove() {} setPath() {} setPaths() {} }
  // Google's own starter code already made google.maps and waits for its callback there, so add to it.
  const maps = ((window.google ??= {}).maps ??= {});
  Object.assign(maps, { Map: Map_, Marker, OverlayView, LatLng, LatLngBounds, Size, Point, MVCObject: MVC, Data: Shape, Polygon: Shape, Polyline: Shape, Circle: Shape, InfoWindow: Shape, TrafficLayer: Shape, TransitLayer: Shape,
    SymbolPath: { CIRCLE: 0 }, ControlPosition: {}, MapTypeId: { ROADMAP: 'roadmap' }, version: 'fake',
    event: { addListener: add, removeListener: (l) => l?.remove(), addListenerOnce: (t, n, fn) => { const l = add(t, n, (...a) => { l.remove(); fn(...a); }); return l; }, clearInstanceListeners: (t) => listeners.delete(t), trigger: fire }, importLibrary: async () => maps });
  maps.__ib__?.();
})();
