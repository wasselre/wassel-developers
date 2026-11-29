// The development goals screens against sample mode (the real control chain on PGlite): routes, what the owner and a
// team member see, today's update, new asks and refusals (docs/hq/goals.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import type { HqSource } from '../app/src/data/hq';
import { addDays, endOfMonth, needsYou, shortName, type Goal } from '../app/src/data/goals';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import { parseRoute, routeHref, type HqRoute } from '../app/src/pages/hq/routes';

// The standard frame asks for the screen width; the sample database must not see a browser window.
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

async function settle(renderer: ReactTestRenderer, text: string, tries = 120) {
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
const buttons = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll((node) => node.type === 'button' && textOf(node).includes(label));
const field = (renderer: ReactTestRenderer, id: string) => renderer.root.find((node) => (node.type === 'input' || node.type === 'textarea') && node.props.id === id);
const type = async (renderer: ReactTestRenderer, id: string, value: string) => {
  await act(async () => { field(renderer, id).props.onChange({ target: { value } }); });
};

describe('goals routes and helpers', () => {
  it('round-trips every goals address', () => {
    const routes: HqRoute[] = [{ name: 'goals' }, { name: 'goals', tab: 'mine' }, { name: 'goals', tab: 'week' }, { name: 'goals', tab: 'asks' },
      { name: 'goals', tab: 'finished' }, { name: 'goal', id: 'new' }, { name: 'goal', id: '00000000-0000-4000-8000-000000000001' }];
    for (const route of routes) expect(parseRoute(routeHref(route))).toEqual(route);
    expect(parseRoute('#/goals/all')).toEqual({ name: 'goals' });
    expect(parseRoute('#/goals/nonsense')).toEqual({ name: 'goals' });
  });

  it('works out days, names and what needs the owner', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(endOfMonth('2027-02-10')).toBe('2027-02-28');
    expect(shortName('saad@wassel.example')).toBe('saad');
    const base = { status: 'on_track', late: false } as Goal;
    expect(needsYou(base)).toBe(false);
    expect(needsYou({ ...base, status: 'stuck' })).toBe(true);
    expect(needsYou({ ...base, status: 'ready_to_check' })).toBe(true);
    expect(needsYou({ ...base, late: true })).toBe(true);
  });
});

describe('goals screens', () => {
  it('shows the owner every goal, what needs him first, and lets him create one', async () => {
    const renderer = await render({ name: 'goals' }, createFakeHqSource(), 'ar');
    await settle(renderer, 'واتساب عبر Meta API (مثال)');
    const text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('تحتاجك');
    expect(text).toContain('هدف جديد');
    expect(text).toContain('متأخر');
    expect(text).toContain('بلا تحديث منذ يومَي عمل');
    // Arranging the order is one list with earlier / later.
    const arrange = buttons(renderer, 'رتّب الأهداف')[0]!;
    await act(async () => { arrange.props.onClick(); });
    expect(buttons(renderer, 'قبله').length).toBeGreaterThan(0);
    // The counts filter the list.
    const late = buttons(renderer, 'متأخرة')[0]!;
    await act(async () => { late.props.onClick(); });
    await settle(renderer, 'الأهداف المختارة');
  }, 60_000);

  it('shows a team member the goals without the managers\' controls', async () => {
    const renderer = await render({ name: 'goals' }, createFakeHqSource({ keys: ['hq.dev.use'] }));
    await settle(renderer, 'All goals in order');
    const text = JSON.stringify(renderer.toJSON());
    expect(text).not.toContain('New goal');
    expect(text).toContain('need attention');
    expect(buttons(renderer, 'Arrange the goals')).toHaveLength(0);
  }, 60_000);

  it('refuses the goals without the development space', async () => {
    const renderer = await render({ name: 'goals' }, createFakeHqSource({ keys: ['hq.clients.view'] }));
    await settle(renderer, 'You do not have access to this page');
  }, 60_000);

  it('saves today\'s update on a goal and shows it in the log', async () => {
    const source = createFakeHqSource();
    const list = await render({ name: 'goals' }, source);
    await settle(list, 'ربط واجهات التسويق (مثال)');
    const link = list.root.findAll((node) => node.type === 'a' && textOf(node) === 'ربط واجهات التسويق (مثال)')[0]!;
    const id = String(link.props.href).replace('#/goal/', '');
    const page = await render({ name: 'goal', id }, source);
    await settle(page, 'Today’s update');
    await type(page, 'update-happened', 'Snapchat connected on TEST.');
    await type(page, 'update-next', 'Connect TikTok.');
    const form = page.root.findAll((node) => node.type === 'form')[0]!;
    await act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
    await settle(page, 'Saved today’s update.');
    await settle(page, 'Snapchat connected on TEST.');
    await settle(page, 'Correct your update (today only)');
  }, 60_000);

  it('creates a goal from the new-goal page', async () => {
    const renderer = await render({ name: 'goal', id: 'new' }, createFakeHqSource());
    await settle(renderer, 'Create the goal');
    await type(renderer, 'goal-title', 'Owner monthly report');
    await type(renderer, 'goal-end', 'Every owner gets a monthly report by email without anyone sending it.');
    await type(renderer, 'goal-checks', 'Report designed\nEmail sent on TEST');
    await settle(renderer, 'Choose who is responsible.');
    const owner = buttons(renderer, 'product')[0]!;
    await act(async () => { owner.props.onClick(); });
    const form = renderer.root.findAll((node) => node.type === 'form')[0]!;
    await act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
    await settle(renderer, 'Owner monthly report');
    await settle(renderer, 'Email sent on TEST');
  }, 60_000);

  it('adds a new ask and lists it for a decision', async () => {
    const renderer = await render({ name: 'goals', tab: 'asks' }, createFakeHqSource());
    await settle(renderer, 'A new ask');
    await settle(renderer, 'تقرير شهري للمالك بالبريد');
    await type(renderer, 'ask-title', 'Export clients to Excel');
    const add = buttons(renderer, 'Add to New asks')[0]!;
    await act(async () => { await add.props.onClick(); });
    await settle(renderer, 'Added “\u2068Export clients to Excel\u2069” to New asks.');
    expect(buttons(renderer, 'Add to a goal').length).toBeGreaterThan(0);
    // Later can be undone.
    const later = buttons(renderer, 'Later')[0]!;
    await act(async () => { await later.props.onClick(); });
    await settle(renderer, 'to later.');
    const undo = buttons(renderer, 'Undo')[0]!;
    const laterBefore = buttons(renderer, 'Later').length;
    await act(async () => { await undo.props.onClick(); });
    for (let i = 0; i < 40 && buttons(renderer, 'Later').length === laterBefore; i += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
    }
    expect(buttons(renderer, 'Later').length).toBe(laterBefore + 1);
    expect(JSON.stringify(renderer.toJSON())).not.toContain('to later.');
  }, 60_000);
});
