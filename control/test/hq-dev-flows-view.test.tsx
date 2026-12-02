// The Wassel map's screens against sample mode (the real control chain on PGlite): the «خريطة وصل» tab beside the
// business map, a flow's page, its addresses, and a new flow. The whiteboard needs a browser and is not drawn here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createFakeFleetSource } from '../app/src/data/fake';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import { loadFlows } from '../app/src/data/flows';
import type { HqSource } from '../app/src/data/hq';
import { ControlI18nProvider, type Language } from '../app/src/i18n';
import HqRoot from '../app/src/pages/hq/HqRoot';
import { parseRoute, routeHref, type HqRoute } from '../app/src/pages/hq/routes';

vi.mock('../app/src/pages/hq/dev/Whiteboard', async () => {
  const actual = await vi.importActual<typeof import('../app/src/pages/hq/dev/Whiteboard')>('../app/src/pages/hq/dev/Whiteboard');
  return { counted: actual.counted, WORDS: actual.WORDS, default: () => <p>board</p> };
});
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));

const mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('document', { documentElement: { lang: '', dir: '', style: { setProperty() {}, removeProperty() {} } }, title: '', getElementById: () => null });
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

async function render(route: HqRoute, source: HqSource, language: Language = 'en') {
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
const mainButtons = (renderer: ReactTestRenderer) => renderer.root.findAll((node) => (node.type === 'button' || node.type === 'a')
  && typeof node.props.className === 'string' && node.props.className.includes('bg-brand-earth'));

describe('Wassel map routes', () => {
  it('round-trips the map tab and a flow (with a station to open on)', () => {
    const routes: HqRoute[] = [
      { name: 'dev', ws: 'property', tab: 'map' }, { name: 'devFlow', id: 'f1' }, { name: 'devFlow', id: 'f1', station: 's1' },
    ];
    for (const route of routes) expect(parseRoute(routeHref(route))).toEqual(route);
    expect(routeHref({ name: 'dev', ws: 'property', tab: 'map' })).toBe('#/dev/property/map');
  });
});

describe('Wassel map screens', () => {
  it('shows the business map and the Wassel map side by side, in Arabic, with the sample flow and the uncovered processes', async () => {
    const renderer = await render({ name: 'dev', ws: 'property', tab: 'map' }, createFakeHqSource({ keys: ['hq.dev.use'] }), 'ar');
    await settle(renderer, 'تحصيل الإيجار (مثال)');
    const text = JSON.stringify(renderer.toJSON());
    const tabs = renderer.root.findAll((node) => node.type === 'nav' && node.props['aria-label'] === 'أقسام مساحة التطوير')[0]!
      .findAll((node) => node.type === 'a').map(textOf);
    expect(tabs.slice(0, 2)).toEqual(['خريطة الأعمال', 'خريطة وصل']);
    expect(tabs).not.toContain('العمليات');
    expect(text).toContain('مسودة من الخريطة');
    // Partial coverage is said, not hidden in the count (review BW-1); each station shows its name (UI-6).
    expect(text).toContain('3 محطات · الخطوات المغطّاة: 3 من 3 (1 جزئياً) · 4 حقول · سؤالان مفتوحان');
    expect(text).toContain('تسجيل السداد');
    expect(text).toContain('عمليات لم يغطّها تدفق بعد');
    expect(text).toContain('تجديد عقد الإيجار');
    expect(mainButtons(renderer)).toHaveLength(1);
  }, 60_000);

  it('reads a flow top to bottom: starts, records and states, stations with fields, coverage and questions', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const renderer = await render({ name: 'dev', ws: 'property', tab: 'map' }, source, 'ar');
    await settle(renderer, 'تحصيل الإيجار (مثال)');
    const flow = (await loadFlows(source, 'property')).flows[0]!;
    const page = await render({ name: 'devFlow', id: flow.id }, source, 'ar');
    await settle(page, 'تسجيل السداد');
    const text = JSON.stringify(page.toJSON());
    for (const words of ['يبدأ من', 'عقد موثّق جديد', 'جدول الدفعات', 'قبل الاستحقاق بأسبوعين', 'رفع نزاع؟', 'طريقة السداد', 'من قائمة الشركة',
      'اقتراح بلا مصدر', 'التغطية', 'أسئلة مفتوحة', 'من خارج الخريطة', 'مستخدم النظام', 'لم يُقارَن']) {
      expect(text, words).toContain(words);
    }
    // One main button while nothing is being edited: add a station.
    expect(mainButtons(page).map(textOf)).toEqual(['أضف محطة']);
    // Coverage tells a step covered only in part from a full one.
    expect(text).toContain('جزئياً فقط');
  }, 60_000);

  it('opens one editor at a time and makes the open editor’s save the only main button', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const flow = await (async () => { const r = await render({ name: 'dev', ws: 'property', tab: 'map' }, source); await settle(r, 'Drafted from the map'); return (await loadFlows(source, 'property')).flows[0]!; })();
    const page = await render({ name: 'devFlow', id: flow.id }, source);
    await settle(page, 'Add a station');
    await act(async () => { buttons(page, 'Add a field')[0]!.props.onClick(); });
    await settle(page, 'Save the field');
    expect(mainButtons(page).map(textOf)).toEqual(['Save the field']);
    // Opening another editor closes this one and keeps what was typed for later.
    await act(async () => { buttons(page, 'Edit the flow')[0]!.props.onClick(); });
    await settle(page, 'Save the flow');
    expect(buttons(page, 'Save the field')).toHaveLength(0);
    // A refused save shows its message right above the editor's buttons (review UI-1).
    const flowForm = page.root.findAll((node) => node.type === 'form')[0]!;
    const title = page.root.findAll((node) => node.type === 'input' && node.props.id === 'flow-edit-title')[0]!;
    await act(async () => { title.props.onChange({ target: { value: '' } }); });
    await act(async () => { await flowForm.props.onSubmit({ preventDefault() {} }); });
    const alert = flowForm.findAll((node) => node.type === 'p' && node.props.role === 'alert')[0]!;
    expect(textOf(alert)).toContain('Write the flow’s name');
    const kids = flowForm.children.filter((c): c is ReactTestInstance => typeof c !== 'string');
    const at = kids.findIndex((c) => c.findAll((x) => x === alert).length > 0 || c === alert);
    expect(kids[at + 1]!.findAll((x) => x.type === 'button' && textOf(x).includes('Save the flow'))).toHaveLength(1);
  }, 60_000);

  it('creates a flow from the tab and opens its page', async () => {
    const source = createFakeHqSource({ keys: ['hq.dev.use'] });
    const renderer = await render({ name: 'dev', ws: 'sales', tab: 'map' }, source);
    await settle(renderer, 'No flows yet');
    await act(async () => { buttons(renderer, 'New flow')[0]!.props.onClick(); });
    await settle(renderer, 'Create the flow');
    const input = renderer.root.findAll((node) => node.type === 'input' && node.props.id === 'new-flow-title')[0]!;
    await act(async () => { input.props.onChange({ target: { value: 'Lead intake' } }); });
    const form = renderer.root.findAll((node) => node.type === 'form')[0]!;
    await act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
    await settle(renderer, 'No stations yet');
    expect((await loadFlows(source, 'sales')).flows.map((f) => f.title)).toEqual(['Lead intake']);
  }, 60_000);
});
