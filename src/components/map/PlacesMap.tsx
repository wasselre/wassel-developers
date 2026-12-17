/**
 * Places on a map: named pins and a card straight above the pin under the mouse (Saad, 13 Dec 2026). The projects window
 * uses it. The pins, the card, the district names and the controls are ours, so they look the same on any map service;
 * mapEngine.ts is all that is asked of one.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, MapPin, MapPinned, Maximize2, Minimize2, Minus, Plus, X } from 'lucide-react';
import { isArcgisKeyConfigured } from '@/lib/map/arcgisKey';
import { pickVisibleLabels, type LabelCandidate } from '@/lib/geo/labelDeclutter';
import { IconButton } from '@/components/ui/standard/Button';
import { useGoogleEngine } from './googleEngine';
import MapDataAttribution from './MapDataAttribution';
import { useEsriEngine } from './esriEngine';
import { firstMapService, type EngineState, type UseMapEngine } from './mapEngine';
import { groupPins, nameHidden, nameWidth, within } from './pinGroups';
import { placePinCard, SHEET_BELOW, type PinCardBox } from './pinCardPlace';
import './placesMap.css';

/**
 * color: the pin's own colour (a CSS colour); approx: drawn outlined, for a place known only roughly (HQ sales);
 * alone: never gathered with other pins (a marker that already stands for many, such as a city's companies);
 * marked: carries a small check badge (HQ sales: a company in the person's plan of visits);
 * visited: ringed in dark (HQ sales: a company visited before);
 * label: the pin's name read aloud, when it should say more than the name (a marked pin says why).
 */
export interface PlacePin { id: string; lat: number; lng: number; name: string; color?: string; approx?: boolean; alone?: boolean; marked?: boolean; visited?: boolean; label?: string }
/** The district names a map writes for some cities. */
export type DistrictNames = (cityIds: string[], isAr: boolean) => Promise<LabelCandidate[]>;
/** The company app's names, read only when a map asks for a city's names: HQ, which has none, never loads them. */
const appDistrictNames: DistrictNames = (cityIds, isAr) => import('@/lib/geo/districtShapes').then((shapes) => shapes.districtNames(cityIds, isAr));
/** What the map says, for a map of something other than projects. */
export interface PlacesMapWords { region?: string; group?: (count: number) => string }

/** Past this many places, pins that lie on each other become one numbered pin. */
const NAMED_PINS = 80;
/** From here on even places on one spot are drawn one by one. */
const ALONE_ZOOM = 18;
/** Passing over many pins opens nothing; leaving a pin leaves time to reach its card. */
const OPEN_MS = 150, CLOSE_MS = 350;
/** Long enough for a service to have moved after a press on a gathered pin. */
const NEARER_MS = 600;
/** The controls' row at the top of the map: an opened pin on a phone stays under it. */
const CONTROLS = 60;
const canHover = () => typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;

/** One service's streets. Only the one in use is mounted, so the other's script is never asked for. */
function Streets({ use: useEngine, isAr, onChange }: { use: UseMapEngine; isAr: boolean; onChange: (state: EngineState) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { engine, failed } = useEngine(box, isAr);
  useEffect(() => { onChange({ engine, failed }); }, [engine, failed, onChange]);
  return <div ref={box} />;
}

export default function PlacesMap({ pins, isAr, focus = null, cityIds, missing = 0, renderCard, districtNames = appDistrictNames, words, showCount = true, here = null }: {
  pins: PlacePin[]; isAr: boolean;
  /** «Show on map» from a list: open this pin. A new nonce asks again. */
  focus?: { id: string; nonce: number } | null;
  /** The cities whose district names the map writes. */
  cityIds: string[];
  /** Places without coordinates, said under the map. */
  missing?: number;
  renderCard: (id: string) => ReactNode;
  /** Where the district names come from; the company app's by default. */
  districtNames?: DistrictNames;
  words?: PlacesMapWords;
  /** False when the page says how many are on the map itself. */
  showCount?: boolean;
  /** «موقعي»: the person's own place, drawn as a dot and brought to the middle; a new nonce asks again. */
  here?: { lat: number; lng: number; label: string; nonce: number } | null;
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const wrap = useRef<HTMLDivElement>(null), cardRef = useRef<HTMLDivElement>(null);
  const esriFirst = firstMapService(isArcgisKeyConfigured(), import.meta.env.DEV, window.location.search) === 'esri';
  // Once Esri has not answered, this map stays on Google until it is opened again.
  const [esriDown, setEsriDown] = useState(false);
  const onEsri = esriFirst && !esriDown;
  const [{ engine, failed }, setStreets] = useState<EngineState>({ engine: null, failed: false });
  const onStreets = useCallback((next: EngineState) => { if (onEsri && next.failed) setEsriDown(true); else setStreets(next); }, [onEsri]);
  const state = engine ? 'ready' : failed ? 'failed' : 'loading';

  // ---- The card ----
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [box, setBox] = useState<PinCardBox | null>(null);
  const pinnedRef = useRef(false); pinnedRef.current = pinned;
  const shownRef = useRef<string | null>(null); shownRef.current = selectedId;
  const drawRef = useRef<() => void>(() => undefined);
  const bringIntoView = useRef(false);
  const openTimer = useRef(0), closeTimer = useRef(0);
  const pinNodes = useRef(new Map<string, { holder: HTMLElement; button: HTMLButtonElement }>());
  const stopTimers = useCallback(() => { window.clearTimeout(openTimer.current); window.clearTimeout(closeTimer.current); }, []);
  const openCard = useCallback((id: string, keep: boolean) => { stopTimers(); bringIntoView.current = keep; setSelectedId(id); setPinned(keep); }, [stopTimers]);
  const closeCard = useCallback(() => { stopTimers(); setSelectedId(null); setPinned(false); }, [stopTimers]);
  const leaveCard = useCallback(() => {
    stopTimers();
    if (pinnedRef.current) return;
    // "Left the pin" may arrive after the mouse is already on the card: what counts is where the mouse is now.
    closeTimer.current = window.setTimeout(() => { if (!cardRef.current?.matches(':hover')) closeCard(); }, CLOSE_MS);
  }, [stopTimers, closeCard]);
  useEffect(() => stopTimers, [stopTimers]);
  /** Back on the pin without opening its card again. */
  const quiet = useRef(false);
  const backToPin = useCallback((id: string) => { quiet.current = true; pinNodes.current.get(id)?.button.focus({ preventScroll: true }); quiet.current = false; }, []);
  const focusCard = () => requestAnimationFrame(() => cardRef.current?.focus({ preventScroll: true }));

  const pinsKey = pins.map((pin) => `${pin.id}:${pin.lat}:${pin.lng}:${pin.name}:${pin.color ?? ''}:${pin.approx ? 1 : 0}:${pin.alone ? 1 : 0}:${pin.marked ? 1 : 0}:${pin.visited ? 1 : 0}:${pin.label ?? ''}`).join('|');
  // Where the pins stand, without their marks: a mark changing (a company planned, a visit recorded) keeps the view.
  const placesKey = pins.map((pin) => `${pin.id}:${pin.lat}:${pin.lng}`).join('|');
  const fittedFor = useRef<string | null>(null);
  const selected = pins.find((pin) => pin.id === selectedId) ?? null;
  useEffect(() => { if (selectedId && !pins.some((pin) => pin.id === selectedId)) closeCard(); }, [pinsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- The pins ----
  /** The person moved the map (dragged, zoomed, a pin or «موقعي»): a new size no longer fits it to the pins. */
  const moved = useRef(false);
  useEffect(() => {
    if (!engine) return;
    let off: Array<() => void> = [];
    const nodes = pinNodes.current;
    let shown: Array<{ pin: PlacePin; button: HTMLButtonElement }> = [];
    // A name by the side of the map moves inwards to stay whole; its tip keeps pointing at the place.
    const keepInside = () => {
      const wide = wrap.current?.clientWidth ?? 0;
      for (const { pin, button } of shown) {
        const x = engine.project(pin)?.x ?? -1, half = button.offsetWidth / 2, most = Math.max(0, half - 18);
        const shift = x < 0 || x > wide ? 0 : x - half < 4 ? Math.min(most, 4 - (x - half)) : x + half > wide - 4 ? -Math.min(most, x + half - (wide - 4)) : 0;
        button.style.setProperty('--shift', `${Math.round(shift)}px`);
      }
    };
    // The zoom the pins were last gathered for; null: gather them again once the map has settled, whatever its zoom.
    let gatheredAt: number | null = null, nearer = 0;
    const draw = () => {
      // Without every position the pins would all lie on one spot and become one: wait for the next time it settles.
      const at = new Map(pins.map((pin) => [pin.id, engine.project(pin)]));
      if ([...at.values()].some((point) => !point)) { gatheredAt = null; return; }
      gatheredAt = engine.zoom();
      off.forEach((remove) => remove()); off = []; nodes.clear(); shown = [];
      // Names may touch; places whose names would cover each other gather into one pin. An open one stands alone.
      const many = pins.length > NAMED_PINS && engine.zoom() < 16, alone = pins.filter((pin) => pin.id === shownRef.current);
      // A name by the side is drawn further in (keepInside), so that is where it can cover another.
      const wide = wrap.current?.clientWidth ?? 0;
      const where = (pin: PlacePin) => { const { x, y } = at.get(pin.id)!, half = Math.min(nameWidth(pin.name), wide) / 2; return { x: many || x < 0 || x > wide ? x : Math.max(half, Math.min(wide - half, x)), y }; };
      const rest = pins.filter((pin) => pin.id !== shownRef.current && !pin.alone);
      const apart = pins.filter((pin) => pin.id !== shownRef.current && pin.alone);
      const groups = [...(engine.zoom() >= ALONE_ZOOM ? rest.map((pin) => ({ key: pin.id, pins: [pin] })) : groupPins(rest, where, many ? within(72) : nameHidden)),
        ...[...apart, ...alone].map((pin) => ({ key: pin.id, pins: [pin] }))];
      for (const group of groups) {
        const pin = group.pins[0]!, holder = document.createElement('div'), button = document.createElement('button');
        holder.className = 'place-pin'; button.type = 'button'; holder.append(button); shown.push({ pin, button });
        if (group.pins.length > 1) {
          holder.classList.add(many ? 'place-pin--count' : 'place-pin--group');
          // Coloured places gathered: their colour when they share one, else a plain pin that claims none.
          const colours = new Set(group.pins.map((one) => one.color ?? ''));
          if (colours.size === 1 && pin.color) button.style.setProperty('--pin', pin.color);
          else if (colours.size > 1) holder.classList.add('place-pin--mixed');
          const first = document.createElement('span'); first.dir = 'auto'; first.textContent = many ? String(group.pins.length) : `${pin.name} +${group.pins.length - 1}`; button.append(first);
          button.setAttribute('aria-label', words?.group?.(group.pins.length) ?? L(`${group.pins.length} مشاريع هنا، اضغط للتقريب`, `${group.pins.length} projects here, zoom in`));
          button.addEventListener('click', () => {
            moved.current = true;
            const before = engine.zoom();
            gatheredAt = null;
            const side = (wrap.current?.clientWidth ?? 0) < SHEET_BELOW ? 50 : 130;
            engine.fit(group.pins, { top: 110, bottom: 90, left: side, right: side }, ALONE_ZOOM);
            // A press always comes nearer, also when the map finds that the places fit already.
            window.clearTimeout(nearer);
            // To the middle of them all, so none of them leaves the map.
            const middle = (of: (one: PlacePin) => number) => (Math.min(...group.pins.map(of)) + Math.max(...group.pins.map(of))) / 2;
            nearer = window.setTimeout(() => { if (engine.zoom() < before + 0.5) engine.look({ lat: middle((one) => one.lat), lng: middle((one) => one.lng) }, before + 1); }, NEARER_MS);
          });
          off.push(engine.attach(holder, pin, 'bottom', 2));
          continue;
        }
        const name = document.createElement('span'); name.dir = 'auto'; name.textContent = pin.name; button.append(name);
        if (pin.color) button.style.setProperty('--pin', pin.color);
        if (pin.approx) holder.classList.add('place-pin--approx');
        if (pin.marked) holder.classList.add('place-pin--marked');
        if (pin.visited) holder.classList.add('place-pin--visited');
        button.setAttribute('aria-label', pin.label ?? pin.name);
        button.addEventListener('mouseenter', () => {
          if (!canHover()) return;
          if (holder.parentElement) holder.parentElement.style.zIndex = '5';
          if (pinnedRef.current) return;
          stopTimers();
          openTimer.current = window.setTimeout(() => openCard(pin.id, false), OPEN_MS);
        });
        button.addEventListener('mouseleave', () => { if (holder.parentElement && !holder.classList.contains('place-pin--open')) holder.parentElement.style.zIndex = pin.alone ? '1' : '2'; leaveCard(); });
        button.addEventListener('click', (event) => { moved.current = true; openCard(pin.id, true); if (event.detail === 0) focusCard(); });
        button.addEventListener('focus', () => { if (!quiet.current && button.matches(':focus-visible') && !pinnedRef.current) openCard(pin.id, false); });
        button.addEventListener('blur', (event) => { if (!cardRef.current?.contains(event.relatedTarget as Node | null)) leaveCard(); });
        nodes.set(pin.id, { holder, button });
        // A marker that stands alone (a city's companies) sits under the group badges, so their «+N» stays readable.
        off.push(engine.attach(holder, pin, 'bottom', pin.alone ? 1 : 2));
      }
      keepInside();
      setDrawn((n) => n + 1);
    };
    drawRef.current = draw;
    draw();
    // Listening before the first view is set: Esri's map moves at once, and says so only then.
    const listeners = [
      engine.on('settled', () => { if (engine.zoom() !== gatheredAt) draw(); else keepInside(); }),
      engine.on('grabbed', () => { if (!pinnedRef.current) closeCard(); }),
    ];
    // Every pin in sight: now, or once the map's box has its size (a map drawn before its box is laid out would fit
    // into nothing and stay where it started), and again whenever the box changes size until the person moves the map.
    // Fitted again only when the places themselves change (a filter, a search); only a mark changing leaves the map
    // where the person put it (17 Dec: adding a company to the plan zoomed the map out).
    const freshPlaces = fittedFor.current !== placesKey;
    fittedFor.current = placesKey;
    if (freshPlaces) moved.current = false;
    let sized = freshPlaces || !wrap.current ? '' : `${wrap.current.clientWidth}x${wrap.current.clientHeight}`;
    const fitAll = () => {
      const area = wrap.current;
      if (!pins.length || !area || area.clientWidth < 80 || area.clientHeight < 80 || moved.current) return;
      const size = `${area.clientWidth}x${area.clientHeight}`;
      if (size === sized) return;
      sized = size;
      const small = area.clientWidth < SHEET_BELOW;
      // The service may give the new zoom before it has drawn it: the pins above were gathered for the old view.
      gatheredAt = null;
      engine.fit(pins, small ? { top: 100, bottom: 90, left: 44, right: 44 } : { top: 90, bottom: 60, left: 110, right: 110 }, 15);
    };
    fitAll();
    const resized = typeof ResizeObserver === 'undefined' || !wrap.current ? null : new ResizeObserver(() => fitAll());
    if (resized && wrap.current) resized.observe(wrap.current);
    listeners.push(engine.on('grabbed', () => { moved.current = true; }));
    return () => { resized?.disconnect(); window.clearTimeout(nearer); listeners.forEach((remove) => remove()); off.forEach((remove) => remove()); nodes.clear(); };
    // Keyed on the pins' content, not on the array a parent makes anew on every render.
  }, [engine, pinsKey, isAr, openCard, closeCard, leaveCard, stopTimers]); // eslint-disable-line react-hooks/exhaustive-deps
  const [drawn, setDrawn] = useState(0);

  // The pin whose card is open comes to the front and is marked, out of any group it was in.
  useEffect(() => {
    if (selectedId && engine && !pinNodes.current.has(selectedId)) drawRef.current();
    const node = selectedId ? pinNodes.current.get(selectedId) : undefined;
    const layer = node?.holder.parentElement;
    node?.holder.classList.add('place-pin--open');
    if (layer) layer.style.zIndex = '6';
    node?.button.setAttribute('aria-expanded', 'true');
    return () => { node?.holder.classList.remove('place-pin--open'); node?.button.removeAttribute('aria-expanded'); if (layer) layer.style.zIndex = pins.find((one) => one.id === selectedId)?.alone ? '1' : '2'; };
  }, [selectedId, drawn, engine]);

  const asked = useRef<number | null>(null);
  useEffect(() => {
    if (!focus || !engine || asked.current === focus.nonce) return;
    const pin = pins.find((one) => one.id === focus.id);
    if (!pin) return;
    asked.current = focus.nonce;
    moved.current = true;
    engine.look(pin, 14);
    openCard(pin.id, true);
  }, [focus, engine, pinsKey, openCard]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- «موقعي»: the person's own place ----
  useEffect(() => {
    if (!engine || !here) return undefined;
    const dot = document.createElement('div');
    dot.className = 'place-here'; dot.setAttribute('role', 'img'); dot.setAttribute('aria-label', here.label); dot.title = here.label;
    const remove = engine.attach(dot, here, 'center', 3);
    moved.current = true;
    engine.look(here, 13);
    return remove;
  }, [engine, here?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Where the card goes ----
  const place = useCallback(() => {
    const area = wrap.current, card = cardRef.current?.querySelector<HTMLElement>('[data-card-body]');
    const point = selected && engine?.project(selected);
    if (!engine || !area || !selected || !point) { setBox(null); return; }
    const size = pinNodes.current.get(selected.id)?.holder;
    const next = placePinCard({ width: area.clientWidth, height: area.clientHeight }, { x: point.x, top: point.y - (size?.offsetHeight ?? 36), bottom: point.y, halfWidth: (size?.offsetWidth ?? 60) / 2 }, card?.offsetHeight ?? 260);
    setBox((prev) => (prev && (Object.keys(next) as Array<keyof PinCardBox>).every((key) => prev[key] === next[key]) ? prev : next));
    // No room beside the pin on a phone: bring it between the controls and the card.
    if (next.side === 'sheet' && card && bringIntoView.current) {
      bringIntoView.current = false;
      engine.bring(selected, (CONTROLS + next.top) / 2 + (size?.offsetHeight ?? 36) / 2);
    }
  }, [engine, selected?.id, selected?.lat, selected?.lng]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    place();
    if (!engine || !selected) return;
    const still = engine.on('moved', place);
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    const card = cardRef.current?.querySelector('[data-card-body]');
    if (card) watch?.observe(card);
    if (wrap.current) watch?.observe(wrap.current);
    return () => { still(); watch?.disconnect(); };
  }, [place, engine, selected, box !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the card first, and only then the window around the map.
  useEffect(() => {
    if (!selectedId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // A window opened on top of the card (sending) keeps its own Escape.
      const at = document.activeElement, top = at?.closest('[role="dialog"], [role="alertdialog"]');
      if (top && !top.contains(wrap.current)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const inCard = cardRef.current?.contains(at);
      closeCard();
      if (inCard) backToPin(selectedId);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedId, closeCard, backToPin]);

  // ---- Our own district names (the map service's own are switched off) ----
  const [names, setNames] = useState<LabelCandidate[]>([]);
  const cityKey = [...new Set(cityIds)].sort().join(',');
  useEffect(() => {
    let cancelled = false;
    setNames([]);
    if (cityKey) districtNames(cityKey.split(','), isAr).then((list) => { if (!cancelled) setNames(list); }, (error: unknown) => console.error('[places-map] district names could not load:', error));
    return () => { cancelled = true; };
  }, [cityKey, isAr, districtNames]);
  useEffect(() => {
    if (!engine || !names.length) return;
    let off: Array<() => void> = [];
    const draw = () => {
      off.forEach((remove) => remove()); off = [];
      // A name a pin would cover is left out, never shown in part.
      const covered = [...pinNodes.current.values()].map(({ holder }) => holder.getBoundingClientRect()), area = wrap.current?.getBoundingClientRect();
      const free = names.filter((one) => {
        if (!engine.contains(one)) return false;
        const at = engine.project(one);
        if (!at || !area) return false;
        const x = area.left + at.x, y = area.top + at.y, half = one.text.length * 3.6 + 8;
        return !covered.some((box) => x + half > box.left && x - half < box.right && y + 12 > box.top && y - 12 < box.bottom);
      });
      const keep = pickVisibleLabels(free, { zoom: engine.zoom(), centerLat: engine.centerLat(), padPx: 14 });
      for (const one of free) {
        if (!keep.has(one.id)) continue;
        const element = document.createElement('div'); element.className = 'place-name'; element.dir = 'auto'; element.textContent = one.text;
        off.push(engine.attach(element, one, 'center', 0));
      }
    };
    draw();
    const settled = engine.on('settled', draw);
    return () => { settled(); off.forEach((remove) => remove()); };
  }, [engine, names, drawn]);

  // ---- Full screen ----
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => setFull(!!wrap.current && document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const fullLabel = full ? L('إنهاء العرض الكامل', 'Exit full screen') : L('ملء الشاشة', 'Full screen');

  return (
    <div className="places-map">
      <div ref={wrap} className="places-map__area" data-sheet={box?.side === 'sheet' ? '' : undefined}>
        <div className="places-map__canvas" role="region" aria-label={words?.region ?? L('خريطة المشاريع', 'Projects map')} data-map={onEsri ? 'esri' : 'google'} dir="ltr">
          {onEsri ? <Streets key="esri" use={useEsriEngine} isAr={isAr} onChange={onStreets} /> : <Streets key="google" use={useGoogleEngine} isAr={isAr} onChange={onStreets} />}
        </div>
        {state !== 'ready' && <div className="places-map__state" role="status">
          {state === 'loading' ? <><Loader2 className="animate-spin" aria-hidden="true" /><p>{L('جارٍ تحميل الخريطة…', 'Loading the map…')}</p></>
            : <><MapPinned aria-hidden="true" /><p>{L('تعذّر تحميل الخريطة. القائمة تعمل كالمعتاد.', 'The map could not load. The list works as usual.')}</p></>}
        </div>}
        {state === 'ready' && <>
          {names.length > 0 && <MapDataAttribution className="places-map__credit" />}
          <span className="places-map__zoom">
            <IconButton label={L('تقريب', 'Zoom in')} icon={<Plus aria-hidden="true" />} onClick={() => { moved.current = true; engine?.zoomBy(1); }} />
            <IconButton label={L('إبعاد', 'Zoom out')} icon={<Minus aria-hidden="true" />} onClick={() => { moved.current = true; engine?.zoomBy(-1); }} />
          </span>
          {showCount && <p className="places-map__count"><MapPin aria-hidden="true" />{L(`${pins.length} على الخريطة`, `${pins.length} on the map`)}{missing > 0 && <span> · {L(`${missing} بدون إحداثيات`, `${missing} without coordinates`)}</span>}</p>}
          <span className="places-map__full"><IconButton label={fullLabel} title={fullLabel} icon={full ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
            onClick={() => { if (full) void document.exitFullscreen(); else void wrap.current?.requestFullscreen?.(); }} /></span>
        </>}
        {selected && <div ref={cardRef} tabIndex={-1} role="group" aria-label={selected.name} data-pin-card={pinned ? 'open' : 'hover'} data-side={box?.side} className="pin-card"
          style={box ? { left: box.left, top: box.top, width: box.width } : { visibility: 'hidden', left: 0, top: 0, width: Math.min(560, (wrap.current?.clientWidth ?? 560) - 16) }}
          onMouseEnter={stopTimers} onMouseLeave={leaveCard} onFocus={stopTimers}>
          {box && box.side !== 'sheet' && <span className="pin-card__arrow" aria-hidden="true" style={box.side === 'left' || box.side === 'right' ? { top: box.arrow } : { left: box.arrow }} />}
          <div className="pin-card__scroll" style={box ? { maxHeight: box.maxHeight } : undefined}><div data-card-body>{renderCard(selected.id)}</div></div>
          <span className="pin-card__close"><IconButton label={L('إغلاق', 'Close')} icon={<X aria-hidden="true" />}
            onClick={() => { const id = selected.id; closeCard(); backToPin(id); }} /></span>
        </div>}
      </div>
    </div>
  );
}
