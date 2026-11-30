// The development space's screens against sample mode (the real control chain on PGlite): menu and landing for a
// product owner who holds only hq.dev.use, the tabs, routes and refusals. The whiteboard needs a browser and is
// checked there (docs/hq/dev-space.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import type { HqSource } from '../app/src/data/hq';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import { parseRoute, routeHref, type HqRoute } from '../app/src/pages/hq/routes';

// The whiteboard needs a real browser; here it is a list of the board's processes, loaded the same way.
vi.mock('../app/src/pages/hq/dev/Whiteboard', async () => {
  const React = await import('react');
  const data = await import('../app/src/data/dev');
  const actual = await vi.importActual<typeof import('../app/src/pages/hq/dev/Whiteboard')>('../app/src/pages/hq/dev/Whiteboard');
  return {
    counted: actual.counted,
    WORDS: actual.WORDS,
    default: ({ source, workspace }: { source: HqSource; workspace: { key: string } }) => {
      const [board, setBoard] = React.useState<Awaited<ReturnType<typeof data.loadBoard>> | null>(null);
      React.useEffect(() => { void data.loadBoard(source, workspace.key).then(setBoard); }, [source, workspace.key]);
      return <ul aria-label="board">{board?.processes.map((p) => <li key={p.id}>{p.title}</li>)}</ul>;
    },
  };
});

// The shared standard frame reads the screen width. Sample mode runs PGlite, which treats any \`window\` as a browser, so
// these tests keep \`window\` undefined and draw the computer layout.
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));

const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '' });
});

afterEach(async () => {
  for (const renderer of mounted.splice(0)) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
});

async function settle(renderer: ReactTestRenderer, text: string, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
    if (JSON.stringify(renderer.toJSON()).includes(text)) return;
  }
  throw new Error(`"${text}" never appeared`);
}

async function render(route: HqRoute | undefined, source: HqSource, language: Language = 'en') {
  let renderer: ReactTestRenderer | undefined;
  await act(async () => {
    renderer = create(
      <ControlI18nProvider initialLanguage={language}>
        <HqRoot hqSource={source} fleetSource={createFakeFleetSource()} fakeMode initialRoute={route} />
      </ControlI18nProvider>,
    );
  });
  mounted.push(renderer!);
  return renderer!;
}

const textOf = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');
const menuLabels = (renderer: ReactTestRenderer) => renderer.root.findAll((node) => node.type === 'nav').at(0)!
  .findAll((node) => node.type === 'a').map(textOf);

describe('development space routes', () => {
  it('round-trips every development-space address', () => {
    const routes: HqRoute[] = [
      { name: 'dev' }, { name: 'dev', ws: 'property' }, { name: 'dev', ws: 'sales', tab: 'tickets' },
      { name: 'devProcess', id: 'p1' }, { name: 'devSource', id: 's1' },
      { name: 'devTicket', id: 'new', ws: 'property', targets: 'step:00000000-0000-4000-8000-000000000001,process:00000000-0000-4000-8000-000000000002' },
    ];
    for (const route of routes) expect(parseRoute(routeHref(route))).toEqual(route);
    expect(parseRoute('#/dev/Not-A-Key')).toEqual({ name: 'dev', ws: undefined, tab: undefined });
  });
});

describe('development space screens', () => {
  it('opens a product owner on the development space and shows only what they may open', async () => {
    const renderer = await render(undefined, createFakeHqSource({ keys: ['hq.dev.use'] }));
    await settle(renderer, 'Property management');
    await settle(renderer, 'تحصيل الإيجار');
    const labels = menuLabels(renderer);
    // Development goals (2026-11-29) sit right after the development space.
    expect(labels).toHaveLength(2);
    expect(labels[0]).toContain('Development space');
    expect(labels[1]).toContain('Goals');
  }, 60_000);

  it('keeps the full menu for the owner, with the development space in it', async () => {
    const renderer = await render({ name: 'clients' }, createFakeHqSource());
    await settle(renderer, 'Sample Developer A');
    const labels = menuLabels(renderer).join(' ');
    for (const label of ['Clients', 'Tickets', 'Development space', 'Prices', 'Fleet']) expect(labels).toContain(label);
  }, 60_000);

  it('hides the development space without the key, and refuses the address', async () => {
    const renderer = await render({ name: 'dev' }, createFakeHqSource({ keys: ['hq.clients.view'] }));
    await settle(renderer, 'You do not have access to this page');
    expect(menuLabels(renderer).join(' ')).not.toContain('Development space');
  }, 60_000);

  it('lists the sample tickets in order and the sources of a workspace, in Arabic', async () => {
    const source = createFakeHqSource();
    const tickets = await render({ name: 'dev', ws: 'property', tab: 'tickets' }, source, 'ar');
    await settle(tickets, 'تسجيل الدفعة النقدية');
    const text = JSON.stringify(tickets.toJSON());
    expect(text.indexOf('تسجيل الدفعة النقدية')).toBeLessThan(text.indexOf('التنبيه قبل انتهاء العقد'));
    const sources = await render({ name: 'dev', ws: 'property', tab: 'sources' }, source, 'ar');
    await settle(sources, 'منافس نموذجي لإدارة الأملاك');
  }, 60_000);

  it('shows the Claude connection page and makes a connection shown once', async () => {
    const source = createFakeHqSource();
    const renderer = await render({ name: 'dev', ws: 'property', tab: 'connect' }, source);
    await settle(renderer, 'What Claude can do');
    const button = renderer.root.findAll((node) => node.type === 'button' && textOf(node).includes('Make the connection'))[0]!;
    await act(async () => { button.props.onClick?.(); });
    const form = renderer.root.findAll((node) => node.type === 'form')[0]!;
    await act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
    await settle(renderer, 'hqd_');
    await settle(renderer, 'Valid until');
  }, 60_000);
});
