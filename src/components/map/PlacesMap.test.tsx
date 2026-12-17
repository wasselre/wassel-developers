// The map's first view holds every pin: it fits once its box has a size (not into a box still laid out at nothing),
// again when the box changes size, never after the person moved the map, and again for new pins (a new filter), but
// not when only a pin's mark changes.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LatLng, MapEngine } from './mapEngine';

const fake = vi.hoisted(() => ({ engine: null as unknown, fits: [] as Array<{ places: LatLng[] }>, handlers: new Map<string, Array<() => void>>() }));
vi.mock('@/lib/map/arcgisKey', () => ({ isArcgisKeyConfigured: () => true }));
vi.mock('./esriEngine', () => ({ useEsriEngine: () => ({ engine: fake.engine, failed: false }) }));
vi.mock('./googleEngine', () => ({ useGoogleEngine: () => ({ engine: null, failed: false }) }));
vi.mock('./MapDataAttribution', () => ({ default: () => null }));

/** Just enough of an element for the pins the map draws. */
function element(): Record<string, unknown> {
  const node: Record<string, unknown> = {
    style: { setProperty: () => undefined }, classList: { add: () => undefined, remove: () => undefined, contains: () => false },
    setAttribute: () => undefined, removeAttribute: () => undefined, addEventListener: () => undefined, append: () => undefined,
    offsetWidth: 80, offsetHeight: 36, parentElement: null, matches: () => false, focus: () => undefined,
  };
  return node;
}

const box = { clientWidth: 0, clientHeight: 0 };
let observed: Array<() => void> = [];

beforeEach(() => {
  fake.fits = [];
  fake.handlers = new Map();
  observed = [];
  box.clientWidth = 0; box.clientHeight = 0;
  const engine: MapEngine = {
    project: (at) => ({ x: (at.lng - 46) * 1000, y: (25 - at.lat) * 1000 }),
    attach: () => () => undefined,
    on: (event, handler) => { fake.handlers.set(event, [...(fake.handlers.get(event) ?? []), handler]); return () => undefined; },
    fit: (places) => { fake.fits.push({ places: [...places] }); },
    zoom: () => 10, zoomBy: () => undefined, look: () => undefined, bring: () => undefined, contains: () => true, centerLat: () => 24,
  };
  fake.engine = engine;
  vi.stubGlobal('document', { createElement: element, addEventListener: () => undefined, removeEventListener: () => undefined, fullscreenElement: null });
  vi.stubGlobal('window', Object.assign(globalThis, {
    location: { search: '' }, setTimeout, clearTimeout, addEventListener: () => undefined, removeEventListener: () => undefined,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  }));
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly run: () => void) {}
    observe() { observed.push(this.run); }
    disconnect() { observed = observed.filter((run) => run !== this.run); }
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

const pins = [
  { id: 'a', lat: 24.7, lng: 46.7, name: 'A' },
  { id: 'b', lat: 21.5, lng: 39.2, name: 'B' },
  { id: 'c', lat: 26.4, lng: 50.1, name: 'C' },
];

async function draw(list = pins) {
  const { default: PlacesMap } = await import('./PlacesMap');
  let renderer: ReactTestRenderer | null = null;
  const element = (shown: typeof pins) => <PlacesMap pins={shown} isAr cityIds={[]} renderCard={() => null} showCount={false} />;
  act(() => {
    renderer = create(element(list), { createNodeMock: (node) => (node.props?.className === 'places-map__area' ? box : {}) });
  });
  return { renderer: renderer!, again: (shown: typeof pins) => act(() => { renderer!.update(element(shown)); }) };
}
const resize = (width: number, height: number) => act(() => { box.clientWidth = width; box.clientHeight = height; observed.forEach((run) => run()); });

it('waits for the box to have a size, then fits every pin in it', async () => {
  await draw();
  expect(fake.fits).toEqual([]);
  resize(1200, 520);
  expect(fake.fits).toHaveLength(1);
  expect(fake.fits[0]!.places.map((place) => place.lat).sort()).toEqual([21.5, 24.7, 26.4]);
  // The same size again changes nothing; a new size fits again (a phone turned, the window made larger).
  resize(1200, 520);
  expect(fake.fits).toHaveLength(1);
  resize(390, 640);
  expect(fake.fits).toHaveLength(2);
});

it('leaves the view alone once the person moved the map, and fits new pins again', async () => {
  box.clientWidth = 1200; box.clientHeight = 520;
  const { again } = await draw();
  expect(fake.fits).toHaveLength(1);
  act(() => { fake.handlers.get('grabbed')?.forEach((run) => run()); });
  resize(900, 520);
  expect(fake.fits).toHaveLength(1);
  again(pins.slice(0, 2));
  expect(fake.fits).toHaveLength(2);
  expect(fake.fits[1]!.places).toHaveLength(2);
});

it('keeps the view when only a pin\'s mark changes (a company planned or visited)', async () => {
  box.clientWidth = 1200; box.clientHeight = 520;
  const { again } = await draw();
  expect(fake.fits).toHaveLength(1);
  act(() => { fake.handlers.get('grabbed')?.forEach((run) => run()); });
  again(pins.map((pin) => (pin.id === 'a' ? { ...pin, marked: true, label: 'A, in the plan' } : pin)));
  expect(fake.fits).toHaveLength(1);
  again(pins.map((pin) => (pin.id === 'b' ? { ...pin, visited: true } : pin)));
  expect(fake.fits).toHaveLength(1);
  // Not moved by the person either: a mark alone still leaves the view where it is.
  const { again: other } = await draw();
  const before = fake.fits.length;
  other(pins.map((pin) => ({ ...pin, color: '#000' })));
  expect(fake.fits).toHaveLength(before);
});
