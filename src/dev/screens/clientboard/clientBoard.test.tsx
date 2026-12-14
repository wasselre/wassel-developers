import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import type { ScreenRole } from '@/dev/designStandardScreensFixture';
import MyClientsPage from '@/pages/Sales/MyClientsPage';
import { recentWords } from '@/pages/Sales/components/ClientBoard';
import { buildClientBoardFixture } from './clientBoardFixture';

// Zustand's server snapshot is the initial (empty) store: read the current state instead, keeping the real setters.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});
vi.mock('@/lib/access/useAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/access/useAccess')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAccessStore.getState>) => unknown) => {
    const state = actual.useAccessStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAccessStore);
  return { ...actual, useAccessStore: hook };
});
const pageAccess = vi.hoisted(() => ({ override: null as Record<string, boolean> | null }));
vi.mock('@/hooks/usePermission', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/usePermission')>();
  return {
    ...actual,
    useCanAccessPage: (pageId: string) => {
      const real = actual.useCanAccessPage(pageId);
      return pageAccess.override && pageId in pageAccess.override ? pageAccess.override[pageId]! : real;
    },
  };
});
vi.mock('@/lib/recordTranslation/store', () => ({ useRecordTranslationVersion: () => 0, getEntityFieldText: () => null }));

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();
const PATH = '/sales-workspace/clients';

/** The page with «لوحة» remembered (MyClientsPage LAYOUT_KEY), on a computer. */
function setUp({ role = 'agent', search = '', language = 'ar', group = 'action' }: {
  role?: ScreenRole;
  search?: string;
  language?: 'ar' | 'en';
  group?: string;
} = {}) {
  const fixture = buildClientBoardFixture({ role });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  const stored: Record<string, string> = { sales_clients_layout: 'board', sales_clients_board_grouping: group };
  vi.stubGlobal('window', {
    location: new URL(`http://localhost${PATH}${search}`),
    history: { state: null, replaceState: vi.fn() },
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    localStorage: { getItem: (key: string) => stored[key] ?? null, setItem: vi.fn() },
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    // The list keeps its scroll on its history entry (useBackWithState, RV-D87-3).
    scrollY: 0,
    scrollTo: vi.fn(),
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
  });
}

function render(options: Parameters<typeof setUp>[0] = {}) {
  setUp(options);
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`${PATH}${options.search ?? ''}`]}><MyClientsPage /></MemoryRouter>);
}

function Opened() {
  const location = useLocation();
  return <p data-opened={`${location.pathname}${location.search}`} />;
}

const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;
const cards = (html: string) => html.split('<article class="client-board__card').slice(1).map((part) => part.slice(0, part.indexOf('</article>')));

afterEach(() => {
  pageAccess.override = null;
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp);
  useAccessStore.setState(originalAccess);
});

describe('recentWords (B6.8)', () => {
  const now = Date.parse('2026-11-12T12:00:00+03:00');
  it('says recent times in correct Arabic and English, yesterday with its time, and older ones as full dates', () => {
    expect(recentWords(new Date(now - 30_000).toISOString(), now, 'ar')).toBe('الآن');
    expect(recentWords(new Date(now - 60_000).toISOString(), now, 'ar')).toBe('قبل دقيقة');
    expect(recentWords(new Date(now - 2 * 60_000).toISOString(), now, 'ar')).toBe('قبل دقيقتين');
    expect(recentWords(new Date(now - 5 * 60_000).toISOString(), now, 'ar')).toBe('قبل 5 دقائق');
    expect(recentWords(new Date(now - 25 * 60_000).toISOString(), now, 'ar')).toBe('قبل 25 دقيقة');
    expect(recentWords(new Date(now - 3_600_000).toISOString(), now, 'ar')).toBe('قبل ساعة');
    expect(recentWords(new Date(now - 2 * 3_600_000).toISOString(), now, 'ar')).toBe('قبل ساعتين');
    expect(recentWords(new Date(now - 3 * 3_600_000).toISOString(), now, 'ar')).toBe('قبل 3 ساعات');
    expect(recentWords('2026-11-11T09:12:00+03:00', now, 'ar')).toMatch(/^أمس 9:12 ص$/);
    expect(recentWords('2026-11-09T16:30:00+03:00', now, 'ar')).toMatch(/^الاثنين 9 نوفمبر · 4:30 م$/);
    expect(recentWords(new Date(now - 2 * 3_600_000).toISOString(), now, 'en')).toBe('2 hours ago');
    expect(recentWords(new Date(now - 60_000).toISOString(), now, 'en')).toBe('1 minute ago');
    expect(recentWords('2026-11-11T09:12:00+03:00', now, 'en')).toMatch(/^Yesterday 9:12/);
    expect(recentWords('2026-11-11T21:12:00+03:00', now, 'ar')).toBe('قبل 14 ساعة');
    expect(recentWords(null, now, 'ar')).toBeNull();
    expect(recentWords('not a date', now, 'ar')).toBeNull();
  });
});

describe('ClientBoard on the design standard (L3, P10, P11)', () => {
  it('draws columns of cards, each with its next step, with no clickable non-button and no old wording', () => {
    const html = render();
    expect(html).toContain('class="client-board"');
    expect(html).not.toContain('role="button"');
    expect(html).not.toMatch(/كان قبل|قبل \d+ يوم|خلال \d+ يوم/);
    // No off-palette classes from the old board (sky, emerald, WhatsApp teal) and no text under 13 px.
    expect(html).not.toMatch(/sky-|emerald-|#25D366|#128C7E|text-\[1[012]px\]|text-xs/);
    const all = cards(html);
    expect(all.length).toBeGreaterThan(0);
    for (const card of all) {
      // The name is isolated (<bdi>), so «عميل تجريبي 8» never reads «8 عميل تجريبي» in English.
      expect(card).toMatch(/<h3 class="client-board__card-title"><button type="button" class="client-board__open"><bdi>[^<]+<\/bdi><\/button><\/h3>/);
    }
    // The late column comes first; its cards say how late in words (P11.2).
    expect(html.indexOf('data-column="late"')).toBe(html.indexOf('data-column='));
    const late = all.filter((card) => card.startsWith(' client-board__card--late'));
    expect(late.length).toBeGreaterThan(0);
    for (const card of late) expect(card).toMatch(/client-board__late"><bdi[^>]*>متأخرة /);
    // A column that is itself the condition does not repeat it as a counter; elsewhere no-next-step is a sand chip.
    const column = (key: string) => html.slice(html.indexOf(`data-column="${key}"`), html.indexOf('client-board__cards', html.indexOf(`data-column="${key}"`)));
    expect(column('late')).not.toContain('متأخر: ');
    expect(column('nothing')).not.toContain('بلا خطوة تالية: ');
    const byStage = render({ role: 'manager', group: 'stage' });
    expect(byStage).toMatch(/standard-status-chip--sand"[^>]*><span>بلا خطوة تالية: <bdi/);
    expect(byStage).not.toMatch(/standard-status-chip--quiet"[^>]*><span>بلا خطوة تالية/);
    expect(byStage).toMatch(/standard-status-chip--danger"[^>]*><span>متأخر: <bdi/);
    // The page keeps its one main button; the board adds none.
    expect(count(html, /data-tone="main"/g)).toBe(1);
  });

  it('gives each card the list row actions: the normalised call, record the result, WhatsApp and financing', () => {
    const html = render();
    // The Arabic-Indic local number dials +966 and the call names the number as the list does.
    expect(html).toContain('href="tel:+966501234567" aria-label="اتصال 050 123 4567"');
    const withRecord = cards(html).find((card) => card.includes('aria-label="تسجيل النتيجة"'))!;
    expect(withRecord).toBeDefined();
    expect(withRecord).toMatch(/aria-label="إجراءات [^"]+"/);
    expect(withRecord).toContain('aria-label="التمويل"');
    // The next step's channel is worded and outlined; the others are named icons.
    expect(withRecord).toMatch(/client-board__action client-board__action--next/);
    // Without the calculator page, no financing.
    pageAccess.override = { financing_calculator: false };
    expect(render()).not.toContain('aria-label="التمويل"');
  });

  it('offers neither call nor WhatsApp for a client without a number', () => {
    const html = render({ role: 'manager' });
    const bare = cards(html).find((card) => card.includes('>عميل تجريبي 15<'))!;
    expect(bare).toBeDefined();
    expect(bare).not.toContain('href="tel:');
    expect(bare).not.toContain('aria-label="واتساب"');
    expect(bare).not.toContain('<span>واتساب</span>');
  });

  it('shows the owner on a team board only where the column does not already say it (BW-1), and the stage outside the stage grouping', () => {
    // A rep's own board: no owner line (it would be their own name on every card).
    expect(render()).not.toContain('المستشار: ');
    // A manager's team board: every card names its owner, «بدون مسؤول» for the unowned client.
    const team = render({ role: 'manager' });
    // The label is said to screen readers; the name shows beside the quick actions (Sales design move 3).
    expect(cards(team).every((card) => /المستشار: <\/span><bdi>(مستشار تجريبي \d|مدير تجريبي|بدون مسؤول)<\/bdi>/.test(card))).toBe(true);
    expect(cards(team).some((card) => card.includes('المستشار: </span><bdi>بدون مسؤول</bdi>'))).toBe(true);
    // Grouped by rep, the column is the owner: no card repeats it, the «بدون مسؤول» column included.
    const byRep = render({ role: 'manager', group: 'rep' });
    expect(cards(byRep).length).toBeGreaterThan(0);
    expect(byRep).not.toContain('المستشار: ');
    expect(byRep).toContain('aria-label="بدون مسؤول"');
    const byStage = render({ role: 'manager', group: 'stage' });
    expect(byStage).toContain('data-column="مهتم"');
    expect(cards(byStage).some((card) => / · (<span[^>]*>)?مهتم(<\/span>)?\s*<\/p>/.test(card))).toBe(false);
  });

  it('speaks English when the app does', () => {
    const html = render({ language: 'en', role: 'manager' });
    expect(html).toContain('Next: ');
    expect(html).toContain('class="client-board__open"><bdi>عميل تجريبي 8</bdi>');
    expect(html).toContain('Sales rep: ');
    expect(html).toMatch(/\d+ days? late|\d+ hours? late/);
    expect(html).toContain('aria-label="Record the result"');
    expect(html).toMatch(/Show .*\(\d+\)/);
  });

  it('records the next follow-up and comes back to the board with its filters (K1, BW-7)', () => {
    const search = '?clients-view=late&clients-q=%D8%B9%D9%85%D9%8A%D9%84';
    setUp({ search });
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(
        <MemoryRouter initialEntries={[`${PATH}${search}`]}>
          <Routes>
            <Route path={PATH} element={<MyClientsPage />} />
            <Route path="/model/followups/:id" element={<Opened />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    expect(renderer!.root.findAll((node) => node.props.className === 'client-board').length).toBe(1);
    const record = renderer!.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'تسجيل النتيجة')[0]!;
    act(() => record.props.onClick());
    const opened = new URL(String(renderer!.root.findByType('p').props['data-opened']), 'https://app.invalid');
    expect(opened.pathname).toMatch(/^\/model\/followups\/0{8}-0000-4000-8000-0000000200\d\d$/);
    expect(opened.searchParams.get('returnTo')).toBe(`${PATH}${search}`);
    act(() => renderer!.unmount());
  });
});
