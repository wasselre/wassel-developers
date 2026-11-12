import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { buildClientsScreenFixture, SCREEN_CLIENT_TOTAL, type ScreenFixtureStatus, type ScreenRole } from '@/dev/designStandardScreensFixture';
import MyClientsPage from './MyClientsPage';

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
vi.mock('@/lib/recordTranslation/store', () => ({ useRecordTranslationVersion: () => 0, getEntityFieldText: () => null }));

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();

function render({ role = 'agent', status = 'ready', search = '', phone = false, language = 'ar' }: {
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
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/sales-workspace/clients${search}`]}><MyClientsPage /></MemoryRouter>);
}

const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;
const mainButtons = (html: string) => count(html, /data-tone="main"/g);

afterEach(() => {
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp);
  useAccessStore.setState(originalAccess);
});

describe('MyClientsPage on the design standard (L1)', () => {
  it('draws the title with its count, saved views, one search box, chips and a computer table', () => {
    const html = render();
    expect(html).toMatch(/<h1>عملائي <bdi[^>]*>60<\/bdi><\/h1>/);
    for (const view of ['كل العملاء', 'عملائي اليوم', 'المتأخرون', 'مواعيد هذا الأسبوع']) expect(html).toContain(view);
    expect(count(html, /type="search"/g)).toBe(1);
    expect(html).toContain('بدون إجراء');
    expect(html).toContain('المزيد من التصفية');
    expect(html).toContain('<table');
    expect(count(html, /class="standard-data-list__row-open"/g)).toBe(50);
    expect(html).not.toContain('<select');
    // One main button: «إضافة عميل» in the title row, for someone who may add clients.
    expect(mainButtons(html)).toBe(1);
    expect(html).toMatch(/standard-page-top__action[\s\S]*إضافة عميل/);
  });

  it('puts late clients first with a red edge and the reason, the stage as a chip and phones as 050 000 1234', () => {
    const html = render();
    const firstRow = html.slice(html.indexOf('<tbody>'), html.indexOf('</tr>', html.indexOf('<tbody>')));
    expect(firstRow).toContain('standard-data-list__row--late');
    expect(firstRow).toMatch(/standard-data-list__late-reason">[^<]*متأخرة/);
    expect(html).toMatch(/<bdi dir="ltr" class="whitespace-nowrap">050 000 \d{4}<\/bdi>/);
    expect(html).toContain('standard-status-chip--sand');
    expect(html).toMatch(/ريال|ألف|مليون/);
  });

  it('keeps a rep to their own book: no «عملائي» chip, no person filter, no rep column', () => {
    const html = render();
    expect(html).not.toContain('>المستشار<');
    expect(html).not.toMatch(/aria-pressed="false"[^>]*>عملائي</);
  });

  it('gives a manager everyone, the «عملائي» chip and the rep column', () => {
    const html = render({ role: 'manager' });
    expect(html).toMatch(/<h1>عملائي <bdi[^>]*>90<\/bdi><\/h1>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>عملائي</);
    expect(html).toContain('>المستشار<');
  });

  it('reads the view, the chips and the sheet filters back from the URL (F5)', () => {
    const late = render({ search: '?clients-view=late' });
    const rows = count(late, /<tr class="standard-data-list__row--late">/g);
    expect(rows).toBeGreaterThan(0);
    expect(count(late, /<tbody>[\s\S]*<\/tbody>/g)).toBe(1);
    expect(count(late, /<tr>/g) - 1).toBe(0);
    expect(late).toMatch(new RegExp(`النتائج: <bdi[^>]*>${rows}</bdi>`));

    const rep2 = '00000000-0000-4000-8000-000000000002';
    const person = render({ role: 'manager', search: `?clients-x-person=${rep2}` });
    expect(person).toContain('مسؤول المبيعات: مستشار تجريبي 2');
    expect(person).not.toContain('مستشار تجريبي 1<');

    const mine = render({ role: 'manager', search: '?clients-f=mine' });
    expect(mine).toMatch(/aria-pressed="true"[^>]*>عملائي</);
    expect(mine).not.toContain('>المستشار<');

    const stage = render({ search: `?clients-x-stage=${encodeURIComponent(`any:${encodeURIComponent('حجز')}`)}` });
    expect(stage).toContain('المرحلة: أيٌّ من');
    const booked = count(stage, /class="standard-data-list__row-open"/g);
    expect(booked).toBeGreaterThan(0);
    expect(booked).toBeLessThan(SCREEN_CLIENT_TOTAL);
    expect(count(stage, /<span>حجز<\/span>/g)).toBe(booked);
  });

  it('shows cards and the bottom main button on a phone', () => {
    const html = render({ phone: true });
    expect(html).not.toContain('<table');
    expect(html).toContain('standard-data-list__card standard-data-list__card--late');
    expect(html).toMatch(/standard-frame__phone-action">[\s\S]*إضافة عميل/);
    expect(html).not.toContain('standard-page-top__action');
    expect(mainButtons(html)).toBe(1);
  });

  it('draws loading, empty, failed and no-access through ScreenState', () => {
    const loading = render({ status: 'loading' });
    expect(loading).toContain('standard-loading standard-loading--list');
    expect(mainButtons(loading)).toBe(0);

    const empty = render({ status: 'empty' });
    expect(empty).toContain('standard-state--empty');
    expect(empty).toContain('لا يوجد عملاء مسندون إليك بعد');
    expect(mainButtons(empty)).toBe(1);
    expect(empty).not.toContain('standard-page-top__action');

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
    expect(html).toMatch(/<h1>My Clients <bdi[^>]*>90<\/bdi><\/h1>/);
    for (const text of ['All clients', 'Late', 'Appointments this week', 'No next action', 'Mine', 'More filters', 'Add client', 'Sales rep']) expect(html).toContain(text);
    expect(html).toContain('dir="ltr"');
  });
});
