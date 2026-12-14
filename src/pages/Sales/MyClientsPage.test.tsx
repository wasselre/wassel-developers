import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { buildClientsScreenFixture, SCREEN_CLIENT_TOTAL, type ScreenFixtureStatus, type ScreenRole } from '@/dev/designStandardScreensFixture';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { ListControls } from '@/components/ui/standard/ListControls';
import { PageTop } from '@/components/ui/standard/PageTop';
import MyClientsPage from './MyClientsPage';
import { ConditionFilter } from './myClientsFilterSheet';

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
// DC-1: lets a test give the page keys an older-style profile can hold apart (my_clients and sw_clients).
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

function setUp({ role = 'agent', status = 'ready', search = '', phone = false, language = 'ar' }: {
  role?: ScreenRole;
  status?: ScreenFixtureStatus;
  search?: string;
  phone?: boolean;
  language?: 'ar' | 'en';
} = {}) {
  const fixture = buildClientsScreenFixture({ role, status });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  const href = `http://localhost/sales-workspace/clients${search}`;
  vi.stubGlobal('window', {
    location: new URL(href),
    history: { state: null, replaceState: vi.fn() },
    matchMedia: () => ({ matches: phone, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    localStorage: { getItem: () => null, setItem: vi.fn() },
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
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/sales-workspace/clients${options.search ?? ''}`]}><MyClientsPage /></MemoryRouter>);
}

function Opened() {
  const location = useLocation();
  return <p data-opened={`${location.pathname}${location.search}`} />;
}

const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;
// Identify data rows independently of the shared focus-return data attributes and attribute order.
const tableRows = (html: string) => [...html.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)].flatMap((body) => body[1].match(/<tr\b[^>]*>/g) ?? []);
const rowsWithClass = (html: string, value: string) => tableRows(html).filter((row) => row.includes(`class="${value}"`)).length;

const mainButtons = (html: string) => count(html, /data-tone="main"/g);
/** P13.S3.4: the count of a view is its key-figure box. */
const boxValue = (html: string, label: string) => Number(html.match(new RegExp(`title="${label}">${label}</span><span[^>]*><bdi[^>]*>(\\d+)</bdi>`))?.[1]);
/** The rows' own «إجراءات أخرى» menus (the page row keeps an empty one it does not draw). */
const rowMenus = (renderer: ReactTestRenderer) => renderer.root.findAllByType(ActionsMenu).filter((menu) => String(menu.props.ariaLabel ?? '').startsWith('إجراءات أخرى لـ'));
const boxPressed = (html: string, label: string) => new RegExp(`aria-pressed="true"><span class="standard-key-figure__label" title="${label}">`).test(html);

afterEach(() => {
  pageAccess.override = null;
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp);
  useAccessStore.setState(originalAccess);
});

describe('MyClientsPage on the design standard (L1)', () => {
  it('draws the title, the views as boxes that filter, one search box, chips and a computer table (P13.K2)', () => {
    const html = render();
    // P13.S2.2: the «كل العملاء» box holds the count, so the title does not repeat it.
    expect(html).toContain('<h1>عملائي</h1>');
    expect(boxValue(html, 'كل العملاء')).toBe(60);
    expect(boxPressed(html, 'كل العملاء')).toBe(true);
    for (const view of ['المتأخرون', 'آخر التعاملات', 'عملائي اليوم']) expect(boxValue(html, view)).toBeGreaterThanOrEqual(0);
    // The fifth view is a chip in the one filter row (P13.S3.1, owner rule 12).
    // UI-CL-2: the week's appointments are chosen in «المزيد من التصفية», so the filter row stays one line.
    expect(html).not.toMatch(/class="standard-filter-chip"[^>]*>مواعيد هذا الأسبوع</);
    // P13.S1.6: list or board is the compact switch in the header row.
    expect(html).toMatch(/standard-page-top__views"><div class="standard-view-switch" role="tablist" aria-label="طريقة العرض"/);
    expect(count(html, /type="search"/g)).toBe(1);
    expect(html).toContain('بدون إجراء');
    expect(html).toContain('المزيد من التصفية');
    expect(html).toContain('<table');
    expect(count(html, /class="standard-data-list__row-open"/g)).toBe(50);
    expect(html).not.toContain('<select');
    // One main button: «إضافة عميل» in the title row, for someone who may add clients.
    expect(mainButtons(html)).toBe(1);
    expect(html).toMatch(/standard-page-top__actions">[\s\S]*إضافة عميل/);
    // P13.S5.8: each row shows it opens.
    expect(count(html, /standard-data-list__cue"/g)).toBe(50);
  });

  it('puts late clients first with a red edge and the reason, the stage as a chip and phones as 050 000 1234', () => {
    const html = render();
    const firstRow = html.slice(html.indexOf('<tbody>'), html.indexOf('</tr>', html.indexOf('<tbody>')));
    expect(firstRow).toContain('standard-data-list__row--late');
    // P13.S5.2: how late is a tag in its own column; the reason stays for screen readers on the open button.
    // The column is «التأخير», so its tag says only how long (P13.S5.4).
    expect(firstRow).toMatch(/standard-status-chip--danger"[^>]*><span>\d+ (أيام|يوماً)</);
    expect(firstRow).toMatch(/standard-data-list__late-reason standard-visually-hidden">[^<]*متأخرة/);
    expect(html).toContain('<th scope="col">التأخير</th>');
    expect(html).toMatch(/aria-label="اتصال 050 000 \d{4}"/);
    // P13.S5.4: the budget's unit is said once, in its column header.
    expect(html).toMatch(/aria-label="ترتيب حسب الميزانية \(ر\.س\)"/);
    expect(html).toContain('standard-status-chip--sand');
    expect(html).toMatch(/ريال|ألف|مليون/);
    // RV-1: a range says its shared unit once («1–1.6 مليون»), so the budget column fits beside the side menu.
    expect(html).toMatch(/>[\d.]+–[\d.]+ (مليون|ألف)</);
    expect(html).not.toMatch(/[\d.]+ مليون – [\d.]+ مليون/);
  });

  it('«آخر التعاملات» lists clients by the outcome recorded last, with the outcome and no late client pulled to the top', () => {
    const html = render({ search: '?clients-view=recent' });
    expect(html).toMatch(/aria-pressed="true"(?:(?!<\/button>)[\s\S])*?آخر التعاملات/);
    expect(html).toContain('آخر نتيجة');
    const body = html.slice(html.indexOf('<tbody>'));
    const rows = body.split('<tr').slice(1);
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) expect(row).toContain('data-latest-outcome');
    expect(body).not.toContain('standard-data-list__row--late');
    // The rows follow the recorded times, newest first.
    const { models, records } = useAppStore.getState();
    const followups = records[models.find((m) => m.name === 'followups')!.id]!;
    const clients = records[models.find((m) => m.name === 'clients')!.id]!;
    const latest = new Map<string, number>();
    for (const f of followups) if (f.data.followup_status === 'completed') latest.set(String(f.data.client_id), Math.max(latest.get(String(f.data.client_id)) ?? 0, Date.parse(String(f.data.actual_datetime))));
    const times = rows.map((row) => {
      const client = clients.find((c) => row.includes(`فتح ${String(c.data.client_name)}"`));
      return latest.get(client!.id)!;
    });
    expect(times).toEqual([...times].sort((x, y) => y - x));
    expect(new Set(times).size).toBeGreaterThan(1);
  });

  it('keeps a rep to their own book: no «عملائي» chip, no person filter, no rep column', () => {
    const html = render();
    expect(html).not.toContain('>المستشار<');
    expect(html).not.toContain('المستشار: ');
    expect(html).not.toMatch(/aria-pressed="false"[^>]*>عملائي</);
  });

  it('gives a manager everyone, the «عملائي» chip and the rep column', () => {
    const html = render({ role: 'manager' });
    expect(boxValue(html, 'كل العملاء')).toBe(90);
    expect(html).toMatch(/aria-pressed="false"[^>]*>عملائي</);
    // P13.S5.1: rows are two lines, so the rep has a column of their own; the status still sits under the stage, and
    // the row's actions are one button and a menu, so they fit beside the side menu.
    expect(html).toContain('<th scope="col">المستشار</th>');
    expect(html).not.toContain('المستشار: ');
    expect(html).not.toContain('>الحالة<');
  });

  it('reads the view, the chips and the sheet filters back from the URL (F5)', () => {
    const late = render({ search: '?clients-view=late' });
    const rows = rowsWithClass(late, 'standard-data-list__row--late');
    expect(rows).toBeGreaterThan(0);
    expect(count(late, /<tbody>[\s\S]*<\/tbody>/g)).toBe(1);
    expect(tableRows(late).length - rows).toBe(0);
    expect(late).toMatch(new RegExp(`النتائج: <bdi[^>]*>${rows}</bdi>`));

    const rep2 = '00000000-0000-4000-8000-000000000002';
    const person = render({ role: 'manager', search: `?clients-x-person=${rep2}` });
    expect(person).toContain('مسؤول المبيعات: مستشار تجريبي 2');
    expect(person).not.toContain('مستشار تجريبي 1<');

    const mine = render({ role: 'manager', search: '?clients-f=mine' });
    expect(mine).toMatch(/aria-pressed="true"[^>]*>عملائي</);
    expect(mine).not.toContain('>المستشار<');

    // A box is a view: the late box shows pressed, and the week chip is the fifth view.
    expect(boxPressed(late, 'المتأخرون')).toBe(true);
    // The week's view, chosen in the sheet, shows on the list as a removable chip and presses no box.
    const week = render({ search: '?clients-view=week' });
    expect(week).toContain('مواعيد هذا الأسبوع');
    for (const box of ['كل العملاء', 'المتأخرون', 'آخر التعاملات', 'عملائي اليوم']) expect(boxPressed(week, box)).toBe(false);

    const stage = render({ search: `?clients-x-stage=${encodeURIComponent(`any:${encodeURIComponent('حجز')}`)}` });
    expect(stage).toContain('<span>المرحلة: حجز</span>');
    const booked = count(stage, /class="standard-data-list__row-open"/g);
    expect(booked).toBeGreaterThan(0);
    expect(booked).toBeLessThan(SCREEN_CLIENT_TOTAL);
    expect(count(stage, /<span>حجز<\/span>/g)).toBe(booked);
  });

  it('shows two- or three-line cards and the bottom main button on a phone (P13.S9.2, S9.4)', () => {
    const html = render({ phone: true });
    expect(html).not.toContain('<table');
    expect(html).toContain('standard-data-list__card standard-data-list__card--late');
    // The header keeps the title; the main button is in the fixed bottom bar (a portal, drawn below).
    expect(html).not.toContain('standard-page-top__actions');
    expect(html).not.toContain('standard-view-switch');
    // A card is the name and budget, then the stage, how late and the next step: no row of buttons under it.
    expect(html).not.toContain('standard-data-list__card-actions');
    const card = html.slice(html.indexOf('<article'), html.indexOf('</article>'));
    expect(card).toMatch(/standard-data-list__late-reason">متأخرة/);
    expect(card).toContain('standard-data-list__cue');
    setUp({ phone: true });
    let renderer: ReactTestRenderer | null = null;
    act(() => { renderer = create(<MemoryRouter initialEntries={['/sales-workspace/clients']}><MyClientsPage /></MemoryRouter>); });
    const top = renderer!.root.findByType(PageTop);
    expect(top.props.phone).toBe(true);
    expect(top.props.primary?.label).toBe('إضافة عميل');
    expect(top.props.views).toBeUndefined();
    act(() => renderer!.unmount());
  });

  it('draws loading, empty, failed and no-access through ScreenState', () => {
    const loading = render({ status: 'loading' });
    expect(loading).toContain('standard-loading standard-loading--list');
    expect(mainButtons(loading)).toBe(0);

    const empty = render({ status: 'empty' });
    expect(empty).toContain('standard-state--empty');
    expect(empty).toContain('لا يوجد عملاء مسندون إليك بعد');
    expect(mainButtons(empty)).toBe(1);
    expect(empty).not.toContain('standard-page-top__actions');

    const failed = render({ status: 'failed' });
    expect(failed).toContain('لم نتمكن من تحميل العملاء');
    expect(failed).toContain('إعادة المحاولة');
    expect(mainButtons(failed)).toBe(0);

    const noAccess = render({ status: 'no-access' });
    expect(noAccess).toContain('لا تملك صلاحية هنا');
    expect(noAccess).toContain('يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار');
    expect(mainButtons(noAccess)).toBe(0);
  });

  it('keeps English', () => {
    const html = render({ language: 'en', role: 'manager' });
    expect(html).toContain('<h1>My Clients</h1>');
    expect(boxValue(html, 'All clients')).toBe(90);
    for (const text of ['All clients', 'Late', 'Recent interactions', 'No next action', 'Mine', 'More filters', 'Add client', 'Sales rep']) expect(html).toContain(text);
    expect(html).toContain('dir="ltr"');
  });

  it('gives each row its next step as one button and the rest in one menu, outside the open button (K1, P13.S4.4)', () => {
    setUp();
    let renderer: ReactTestRenderer | null = null;
    act(() => { renderer = create(<MemoryRouter initialEntries={['/sales-workspace/clients']}><MyClientsPage /></MemoryRouter>); });
    const table = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/clients']}><MyClientsPage /></MemoryRouter>);
    expect(table).toContain('<th scope="col">إجراءات</th>');
    const firstRow = table.slice(table.indexOf('<tbody>'), table.indexOf('</tr>', table.indexOf('<tbody>')));
    // The first late client's next step is a booking call: a real link, named with the number.
    expect(firstRow).toMatch(/standard-button--compact" data-tone="secondary" href="tel:\+9665\d{8}" aria-label="اتصال 050 000 \d{4}"/);
    expect(firstRow).toMatch(/aria-label="إجراءات أخرى لـعميل تجريبي \d+"/);
    // Recording its result, WhatsApp and financing are in the row's one menu.
    const menu = rowMenus(renderer!)[0]!;
    expect(menu.props.items.map((item: { label: string }) => item.label)).toEqual(['تسجيل النتيجة', 'واتساب', 'التمويل']);
    act(() => renderer!.unmount());
    // The low-value «آخر إجراء» column stays off the computer table.
    expect(table).not.toContain('>آخر إجراء<');

    const phone = render({ phone: true });
    const card = phone.slice(phone.indexOf('<article'), phone.indexOf('</article>'));
    // On a phone the actions are on the client's page, one tap away (P13.S9.4).
    expect(card).not.toContain('href="tel:');
    expect(card).toMatch(/aria-describedby="[^"]+-late [^"]+-chip"/);
  });

  it('records the next follow-up and comes back to the list with its filters (K1, BW-7)', () => {
    const search = '?clients-view=late&clients-q=%D8%B9%D9%85%D9%8A%D9%84';
    setUp({ search });
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(
        <MemoryRouter initialEntries={[`/sales-workspace/clients${search}`]}>
          <Routes>
            <Route path="/sales-workspace/clients" element={<MyClientsPage />} />
            <Route path="/model/followups/:id" element={<Opened />} />
          </Routes>
        </MemoryRouter>,
      );
    });
    const record = rowMenus(renderer!)[0]!.props.items.find((item: { label: string }) => item.label === 'تسجيل النتيجة')!;
    act(() => record.onClick());
    const opened = new URL(String(renderer!.root.findByType('p').props['data-opened']), 'https://app.invalid');
    expect(opened.pathname).toMatch(/^\/model\/followups\/0{8}-0000-4000-8000-0000000200\d\d$/);
    expect(opened.searchParams.get('returnTo')).toBe(`/sales-workspace/clients${search}`);
    act(() => renderer!.unmount());
  });

  it('draws closed and lost clients quieter, as the old card did', () => {
    const html = render({ search: `?clients-x-stage=${encodeURIComponent(`any:${encodeURIComponent('خاسر')}`)}` });
    expect(rowsWithClass(html, 'standard-data-list__row--quiet')).toBeGreaterThan(0);
    // Overdue rows may keep their accepted late tone; no matching row is left unstyled.
    expect(tableRows(html).filter((row) => !row.includes('class=')).length).toBe(0);
  });

  it('keeps a chosen rep and «عملائي» apart, and the views and count follow the scope (BW-3, BW-5)', () => {
    const everyone = render({ role: 'manager' });
    expect(boxValue(everyone, 'اليوم')).toBeGreaterThanOrEqual(0);
    expect(everyone).not.toContain('عملائي اليوم');

    const mine = render({ role: 'manager', search: '?clients-f=mine' });
    const own = boxValue(mine, 'كل العملاء');
    expect(own).toBeGreaterThan(0);
    expect(own).toBeLessThan(SCREEN_CLIENT_TOTAL);
    expect(mine).toContain('عملائي اليوم');

    const rep2 = '00000000-0000-4000-8000-000000000002';
    // Both in the address (an old link): «عملائي» wins and the rep is not applied.
    const both = render({ role: 'manager', search: `?clients-f=mine&clients-x-person=${rep2}` });
    expect(both).not.toContain('مسؤول المبيعات: مستشار تجريبي 2');
    expect(boxValue(both, 'كل العملاء')).toBe(own);
    // A rep's book counts the clients they have an open follow-up on, as their own list does.
    const person = render({ role: 'manager', search: `?clients-x-person=${rep2}` });
    expect(boxValue(person, 'كل العملاء')).toBeGreaterThan(0);
  });

  it('offers few projects as quick chips and names projects, never ids, in a filter chip (K3, BW-4)', () => {
    const html = render();
    for (const name of ['مشروع تجريبي أ', 'مشروع تجريبي ب', 'مشروع تجريبي ج']) expect(html).toMatch(new RegExp(`class="standard-filter-chip" aria-pressed="false"[^>]*>${name}<`));
    // UI-CL-2: a manager's row holds «عملائي», so three projects stay in «المزيد من التصفية».
    expect(render({ role: 'manager' })).not.toMatch(/class="standard-filter-chip"[^>]*>مشروع تجريبي/);
    const project = '00000000-0000-4000-8000-000000000101';
    const excluded = render({ search: `?clients-x-projects=none:${project}` });
    expect(excluded).toContain('المشاريع: ليس مشروع تجريبي أ');
    expect(excluded).not.toContain(project);
    const chosen = render({ search: `?clients-x-projects=any:${project}` });
    expect(chosen).toMatch(/class="standard-filter-chip" aria-pressed="true"[^>]*>مشروع تجريبي أ</);
  });

  it('still applies what an older saved view or link holds, and names it plainly with a ✕ (fix-filter)', () => {
    const [a, b] = ['00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102'];
    const results = (html: string) => Number(html.match(/النتائج: <bdi[^>]*>(\d+)<\/bdi>/)?.[1]);
    const all = results(render());
    const cases: [string, string][] = [
      [`none:${b}`, 'المشاريع: ليس مشروع تجريبي ب'],
      [`all:${a},${b}`, 'المشاريع: كل من مشروع تجريبي أ، مشروع تجريبي ب'],
      ['empty:', 'المشاريع: غير محدد'],
      ['not_empty:', 'المشاريع: أي قيمة مسجلة'],
    ];
    const counts = cases.map(([value, chip]) => {
      const html = render({ search: `?clients-x-projects=${encodeURIComponent(value)}` });
      expect(html).toContain(`<span>${chip}</span>`);
      expect(html).toContain(`aria-label="إزالة تصفية ${chip}"`);
      return results(html);
    });
    // Each one narrows the list, and "not set" and "any value set" split it exactly.
    for (const n of counts) expect(n).toBeLessThan(all);
    expect(counts[2]! + counts[3]!).toBe(all);
    expect(counts[2]!).toBeGreaterThan(0);

    const english = render({ language: 'en', search: `?clients-x-projects=none:${a}` });
    expect(english).toContain('<span>Projects: not مشروع تجريبي أ</span>');
    // An operator the field never had, or a broken value, is ignored rather than guessed at.
    expect(results(render({ search: '?clients-x-stage=all:%D8%AD%D8%AC%D8%B2' }))).toBe(all);
  });

  it('applies an older link\'s "any one condition is enough" and says so, with a ✕ back to all', () => {
    const results = (html: string) => Number(html.match(/النتائج: <bdi[^>]*>(\d+)<\/bdi>/)?.[1]);
    const both = `?clients-x-stage=${encodeURIComponent(`any:${encodeURIComponent('حجز')}`)}&clients-x-status=${encodeURIComponent(`any:${encodeURIComponent('جديد')}`)}`;
    const and = render({ search: both });
    const or = render({ search: `${both}&clients-x-match=or` });
    const note = 'يكفي أن يطابق العميل شرطاً واحداً';
    expect(and).not.toContain(note);
    expect(or).toContain(`<span>${note}</span>`);
    expect(or).toContain(`aria-label="إزالة تصفية ${note}"`);
    expect(results(or)).toBeGreaterThan(results(and));
    // With no condition to combine, the old setting changes nothing and is not shown.
    expect(render({ search: '?clients-x-match=or' })).not.toContain(note);

    // Client preferences kept their own "any one" too: no client has a villa preference, every one has no city.
    const prefs = `?clients-x-unitType=${encodeURIComponent(`any:${encodeURIComponent('فيلا')}`)}&clients-x-city=empty:`;
    expect(results(render({ search: prefs }))).toBe(0);
    const anyPref = render({ search: `${prefs}&clients-x-prefMatch=or` });
    expect(anyPref).toContain('<span>تفضيلات العميل: يكفي تفضيل واحد</span>');
    expect(results(anyPref)).toBe(results(render()));
    expect(render({ language: 'en', search: `${both}&clients-x-match=or` })).toContain('<span>Matching any one condition is enough</span>');
  });

  it('hides clients whose sale is over with one quick chip, «بدون المغلقين», kept in the URL (FF-BW-1)', () => {
    const results = (html: string) => Number(html.match(/النتائج: <bdi[^>]*>(\d+)<\/bdi>/)?.[1]);
    const all = render();
    expect(all).toMatch(/class="standard-filter-chip" aria-pressed="false"[^>]*>بدون المغلقين</);
    // The chip sits right after «بدون إجراء».
    expect(all.indexOf('>بدون المغلقين<')).toBeGreaterThan(all.indexOf('>بدون إجراء<'));
    expect(all.indexOf('>بدون المغلقين<') - all.indexOf('>بدون إجراء<')).toBeLessThan(400);
    const closedRows = rowsWithClass(all, 'standard-data-list__row--quiet');
    expect(closedRows).toBeGreaterThan(0);

    const open = render({ search: '?clients-f=open' });
    expect(open).toMatch(/class="standard-filter-chip" aria-pressed="true"[^>]*>بدون المغلقين</);
    expect(count(open, /standard-data-list__row--quiet/g)).toBe(0);
    expect(results(open)).toBeGreaterThan(0);
    expect(results(open)).toBeLessThan(results(all));
    // Lost clients are among those it leaves out.
    const lost = `clients-x-stage=${encodeURIComponent(`any:${encodeURIComponent('خاسر')}`)}`;
    expect(results(render({ search: `?${lost}` }))).toBeGreaterThan(0);
    // It combines with «بدون إجراء» and with a manager's «عملائي».
    expect(render({ search: '?clients-f=no-action,open' })).toMatch(/aria-pressed="true"[^>]*>بدون إجراء</);
    expect(render({ role: 'manager', search: '?clients-f=mine,open' })).toMatch(/aria-pressed="true"[^>]*>بدون المغلقين</);
    expect(render({ language: 'en' })).toContain('>Hide closed<');
  });

  it('turns «بدون المغلقين» off when a closed stage such as «خاسر» is picked in the sheet (FF-BW-3)', () => {
    const pick = (search: string, values: string[]) => {
      setUp({ search });
      let renderer: ReactTestRenderer | null = null;
      act(() => {
        renderer = create(<MemoryRouter initialEntries={[`/sales-workspace/clients${search}`]}><MyClientsPage /></MemoryRouter>);
      });
      // The sheet's content is ListControls' moreFilters; draw it on its own and change its «المرحلة» field.
      const sheet = renderer!.root.findByType(ListControls).props.moreFilters as React.ReactElement;
      let content: ReactTestRenderer | null = null;
      act(() => { content = create(<MemoryRouter>{sheet}</MemoryRouter>); });
      const stage = content!.root.findAll((node) => node.type === ConditionFilter && node.props.fieldKey === 'stage')[0]!;
      act(() => stage.props.onChange({ op: 'any', values }));
      const replace = window.history.replaceState as unknown as ReturnType<typeof vi.fn>;
      const url = new URL(String(replace.mock.calls.at(-1)?.[2]), 'https://app.invalid');
      act(() => { content!.unmount(); renderer!.unmount(); });
      return url.searchParams;
    };
    const lost = pick('?clients-f=no-action,open', ['خاسر']);
    expect(lost.get('clients-x-stage')).toBe(`any:${encodeURIComponent('خاسر')}`);
    // «بدون المغلقين» is off; the other chip stays.
    expect(lost.get('clients-f')).toBe('no-action');
    // An open stage leaves it on.
    const booked = pick('?clients-f=open', ['حجز']);
    expect(booked.get('clients-f')).toBe('open');
    expect(booked.get('clients-x-stage')).toBe(`any:${encodeURIComponent('حجز')}`);
  });

  it('marks a lost client who still wants to buy, with why they said no, in place of the status', () => {
    const line = 'يريد الشراء · رفض السعر';
    const html = render({ role: 'manager', search: `?clients-x-stage=any:${encodeURIComponent('خاسر')}` });
    expect(html).toContain(line);
    expect(html).toContain('يريد الشراء · الوحدة لا تناسبه');
    // Lost for another reason: no line. «خاسر» stays the only stage chip on every row.
    const rows = [...html.matchAll(/<tr\b[\s\S]*?<\/tr>/g)].map((match) => match[0]).filter((row) => row.includes('عميل تجريبي'));
    expect(rows).toHaveLength(7);
    expect(rows.filter((row) => row.includes('data-wants-to-buy'))).toHaveLength(4);
    for (const row of rows) expect(row.includes('data-wants-to-buy') && row.includes('data-stage-status')).toBe(false);
    // Once on a phone card too, and in English.
    expect(count(render({ role: 'manager', search: `?clients-x-stage=any:${encodeURIComponent('خاسر')}`, phone: true }), /data-wants-to-buy/g)).toBe(4);
    expect(render({ role: 'manager', search: '?clients-x-lostReason=any:price', language: 'en' })).toContain('Wants to buy · refused: price');
  });

  it('filters by loss reason: the group first, then the reasons in use, a company\'s own under its name', () => {
    const open = (search: string) => {
      setUp({ role: 'manager', search });
      let renderer: ReactTestRenderer | null = null;
      act(() => { renderer = create(<MemoryRouter initialEntries={[`/sales-workspace/clients${search}`]}><MyClientsPage /></MemoryRouter>); });
      const sheet = renderer!.root.findByType(ListControls).props.moreFilters as React.ReactElement;
      let content: ReactTestRenderer | null = null;
      act(() => { content = create(<MemoryRouter>{sheet}</MemoryRouter>); });
      return content!.root.findAll((node) => node.type === ConditionFilter && node.props.fieldKey === 'lostReason')[0]!;
    };
    const field = open('?clients-f=open,mine');
    expect(field.props.label).toBe('سبب الخسارة');
    const all = open('');
    expect(all.props.options.map((o: { label: string }) => o.label.replace(/[\u2068\u2069]/g, ''))).toEqual([
      'يريد الشراء ولم يناسبه العرض (4)', 'السعر (2)', 'الوحدة غير مناسبة (1)', 'اشترى من جهة أخرى (2)', 'التوقيت (1)', 'معرض منافس (1)']);
    // Choosing one asks for lost clients, so «بدون المغلقين» goes off.
    const before = open('?clients-f=open');
    act(() => before.props.onChange({ op: 'any', values: ['wants-to-buy'] }));
    const replace = window.history.replaceState as unknown as ReturnType<typeof vi.fn>;
    const url = new URL(String(replace.mock.calls.at(-1)?.[2]), 'https://app.invalid');
    expect(url.searchParams.get('clients-x-lostReason')).toBe('any:wants-to-buy');
    expect(url.searchParams.get('clients-f') ?? '').not.toContain('open');
    expect(tableRows(render({ role: 'manager', search: '?clients-x-lostReason=any:wants-to-buy' }))).toHaveLength(4);
  });

  it('puts the count after an Arabic name in English, isolated as <bdi> does', () => {
    setUp({ language: 'en', search: '?clients-x-tags=any:%D8%B9%D9%85%D9%8A%D9%84%20%D9%85%D9%85%D9%8A%D8%B2' });
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/clients']}><MyClientsPage /></MemoryRouter>);
    // The active chip names the tag without the isolating marks or its count.
    expect(html).toContain('<span>Tags: عميل مميز</span>');
  });

  it('turns an older link\'s unused "any one condition" back to all when a second condition is picked (FF-BW-2)', () => {
    const stage = `clients-x-stage=${encodeURIComponent(`any:${encodeURIComponent('حجز')}`)}`;
    const search = `?${stage}&clients-x-match=or`;
    setUp({ search });
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(<MemoryRouter initialEntries={[`/sales-workspace/clients${search}`]}><MyClientsPage /></MemoryRouter>);
    });
    const replace = window.history.replaceState as unknown as ReturnType<typeof vi.fn>;
    const lastUrl = () => new URL(String(replace.mock.calls.at(-1)?.[2] ?? search), 'https://app.invalid');
    // One condition: "any one" changes nothing, so nothing is said about it.
    const text = () => JSON.stringify(renderer!.toJSON());
    expect(text()).not.toContain('يكفي أن يطابق العميل شرطاً واحداً');
    const chip = renderer!.root.findAll((node) => node.type === 'button' && node.props['aria-pressed'] === false
      && node.findAll((inner) => inner.children?.includes?.('مشروع تجريبي أ')).length > 0)[0]!;
    act(() => chip.props.onClick());
    expect(lastUrl().searchParams.get('clients-x-match')).toBeNull();
    expect(lastUrl().searchParams.get('clients-x-projects')).toBe('any:00000000-0000-4000-8000-000000000101');
    expect(text()).not.toContain('يكفي أن يطابق العميل شرطاً واحداً');
    act(() => renderer!.unmount());

    // An "any one" that already combines two conditions keeps working when a third is picked.
    const both = `?${stage}&clients-x-status=${encodeURIComponent(`any:${encodeURIComponent('جديد')}`)}&clients-x-match=or`;
    setUp({ search: both });
    act(() => {
      renderer = create(<MemoryRouter initialEntries={[`/sales-workspace/clients${both}`]}><MyClientsPage /></MemoryRouter>);
    });
    expect(text()).toContain('يكفي أن يطابق العميل شرطاً واحداً');
    const chip2 = renderer!.root.findAll((node) => node.type === 'button' && node.props['aria-pressed'] === false
      && node.findAll((inner) => inner.children?.includes?.('مشروع تجريبي أ')).length > 0)[0]!;
    act(() => chip2.props.onClick());
    const replace2 = window.history.replaceState as unknown as ReturnType<typeof vi.fn>;
    const url2 = new URL(String(replace2.mock.calls.at(-1)?.[2]), 'https://app.invalid');
    expect(url2.searchParams.get('clients-x-match')).toBe('or');
    expect(url2.searchParams.get('clients-x-projects')).toBe('any:00000000-0000-4000-8000-000000000101');
    act(() => renderer!.unmount());
  });

  it('dials the same normalised number the card shows, as the rest of the app does (RV-3)', () => {
    const callLinks = (stored: string) => {
      setUp();
      const state = useAppStore.getState();
      const clients = state.models.find((model) => model.name === 'clients')!;
      const records = state.records[clients.id]!.map((record, index) => (index === 7 ? { ...record, data: { ...record.data, phone_number: stored } } : record));
      useAppStore.setState({ records: { ...state.records, [clients.id]: records } });
      const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/clients']}><MyClientsPage /></MemoryRouter>);
      // TEST-008 is the first, late row: its call link, named with the number it dials.
      const row = html.slice(html.indexOf('<tbody>'), html.indexOf('</tr>', html.indexOf('<tbody>')));
      return {
        href: row.match(/href="(tel:[^"]*)"/)?.[1] ?? null,
        shown: row.match(/aria-label="اتصال ([^"]*)"/)?.[1] ?? null,
      };
    };
    for (const stored of ['0501234567', '966501234567', '+966501234567', '\u0660\u0665\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667']) {
      expect(callLinks(stored)).toEqual({ href: 'tel:+966501234567', shown: '050 123 4567' });
    }
    // Nothing a phone can dial: no call action at all.
    expect(callLinks('12').href).toBeNull();
  });

  it('opens for either guard it renders behind — its route (my_clients) or the Clients tab (sw_clients) (DC-1)', () => {
    const noAccess = (html: string) => html.includes('standard-state--no-access');
    pageAccess.override = { my_clients: false, sw_clients: true };
    const tabOnly = render();
    expect(noAccess(tabOnly)).toBe(false);
    expect(tabOnly).toContain('<table');
    pageAccess.override = { my_clients: true, sw_clients: false };
    expect(noAccess(render())).toBe(false);
    pageAccess.override = { my_clients: false, sw_clients: false };
    const neither = render();
    expect(noAccess(neither)).toBe(true);
    expect(neither).not.toContain('<table');
  });
});
