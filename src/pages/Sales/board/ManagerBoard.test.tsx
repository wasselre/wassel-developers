import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { buildBoardFixture, type BoardRole, type BoardStatus } from '@/dev/screens/managerboard/fixture';
import type { Attention } from '@/lib/salesBoard/client';
import AttentionZone, { AttentionCounters } from './AttentionZone';
import ManagerBoard from './ManagerBoard';
import { exceptionWindow } from './AlarmRow';
import { day, latin, n, when } from './boardFormat';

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
  // useCan reads the store inside its own module; read the current state here too.
  const rank = { none: 0, own: 1, team: 2, all: 3 } as Record<string, number>;
  const useCan = (kind: Parameters<typeof actual.scopeFor>[1], key: string) => actual.scopeFor(actual.useAccessStore.getState().me, kind, key);
  const useHas = (kind: Parameters<typeof actual.scopeFor>[1], key: string, need = 'own') => (rank[useCan(kind, key)] ?? 0) >= (rank[need] ?? 1);
  return { ...actual, useAccessStore: hook, useCan, useHas };
});

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();

function setUp(role: BoardRole, status: BoardStatus = 'ready', { phone = false, language = 'ar' as 'ar' | 'en' } = {}) {
  const fixture = buildBoardFixture({ role, status, now: Date.parse('2026-11-12T09:00:00Z') });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({ users: fixture.users, profiles: fixture.profiles, currentUserId: fixture.currentUserId, previewProfileId: null, language, models: [], records: {} });
  vi.stubGlobal('window', {
    location: new URL('http://localhost/sales-workspace/overview'),
    matchMedia: () => ({ matches: phone, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
  return fixture;
}
const attention = (fixture: ReturnType<typeof setUp>) => fixture.boardRpc('app_sales_board_attention', {}) as Attention;
const mainButtons = (html: string) => (html.match(/data-tone="main"/g) ?? []).length;
const zone = (fixture: ReturnType<typeof setUp>, props: { person?: string | null; kind?: 'overdue' | null } = {}) => renderToStaticMarkup(
  <MemoryRouter><AttentionZone data={attention(fixture)} failure={null} onRetry={async () => undefined} timeZone="Asia/Riyadh" person={props.person ?? null} kind={props.kind ?? null} onChanged={() => undefined} /></MemoryRouter>);

afterEach(() => {
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp);
  useAccessStore.setState(originalAccess);
});

describe('the manager board on the design standard (L3)', () => {
  it('draws one h1, the refresh as the one main button, and the three views as tabs with ?view=deals chosen', () => {
    setUp('manager');
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={['/sales-workspace/overview?view=deals&deal=d1']}><ManagerBoard /></MemoryRouter>);
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(html).toContain('لوحة المدير');
    expect(mainButtons(html)).toBe(1);
    expect(html).toContain('القواعد والأهداف');
    // MB-BW-2: on the Deals tab the board's person choice is not offered.
    expect(html).not.toContain('كل من في نطاقي');
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/aria-selected="true"[^>]*>[\s\S]{0,200}الصفقات/);
    expect(html).not.toContain('<select');
    expect(html).not.toContain('type="date"');
  });

  it('gives a salesperson only the counters they can act on (MB-UI-2)', () => {
    const fixture = setUp('agent');
    const html = renderToStaticMarkup(<AttentionCounters data={attention(fixture)} person={null} kind={null} onKind={() => undefined} />);
    expect((html.match(/<button type="button" class="board__counter/g) ?? []).length).toBe(2);
    expect(html).not.toContain('بانتظار حكمك');
    expect(html).not.toContain('أعطال الربط');
  });

  it('counts the counters and the list from the same person-filtered items (MB-BW-1)', () => {
    const fixture = setUp('manager');
    const hindId = '00000000-0000-4000-8000-000000000003';
    const counters = renderToStaticMarkup(<AttentionCounters data={attention(fixture)} person={hindId} kind={null} onKind={() => undefined} />);
    const values = [...counters.matchAll(/board__counter-number">(\d+)</g)].map((m) => Number(m[1]));
    const list = zone(fixture, { person: hindId });
    expect(values.reduce((a, b) => a + b, 0)).toBe(list.split('<li class="board__item').length - 1);
    expect(counters).toContain('للجميع');
    expect(list).toContain('للجميع');
  });

  it('offers only review dates the server accepts (MB-RV-01)', () => {
    expect(exceptionWindow(new Date('2026-11-12T06:00:00Z'), 31)).toEqual({ min: '2026-11-12', max: '2026-12-12' });
    expect(exceptionWindow(new Date('2026-11-12T10:00:00Z'), 31)).toEqual({ min: '2026-11-13', max: '2026-12-13' });
    expect(exceptionWindow(new Date('2026-11-12T10:00:00Z'), 7)).toEqual({ min: '2026-11-13', max: '2026-11-19' });
  });

  it('keeps rules and targets from someone without board.settings.manage', () => {
    setUp('agent');
    const html = renderToStaticMarkup(<MemoryRouter><ManagerBoard /></MemoryRouter>);
    expect(html).not.toContain('القواعد والأهداف');
    expect(html).not.toContain('الصفقات');
  });

  it('says the board is not open, with who gives access, when no zone is', () => {
    setUp('manager', 'no-access');
    const html = renderToStaticMarkup(<MemoryRouter><ManagerBoard /></MemoryRouter>);
    expect(html).toContain('هذه اللوحة غير متاحة لحسابك.');
    expect(html).toContain('standard-state--no-access');
    expect(mainButtons(html)).toBe(0);
  });

  it('shows at most four counters, red only for late work', () => {
    const fixture = setUp('manager');
    const html = renderToStaticMarkup(<AttentionCounters data={attention(fixture)} person={null} kind={null} onKind={() => undefined} />);
    expect((html.match(/<button type="button" class="board__counter/g) ?? []).length).toBe(4);
    expect((html.match(/board__counter--late/g) ?? []).length).toBe(2);
    expect(html).toContain('تنبيهات مصعّدة');
    expect(html).toContain('بانتظار حكمك');
  });

  it('lists what needs you late first, each with its owner, and filters by counter and by person', () => {
    const fixture = setUp('manager');
    const html = zone(fixture);
    const items = html.split('<li class="board__item').slice(1);
    expect(items[0]).toMatch(/^ board__item--late/);
    const lastLate = items.map((i) => i.startsWith(' board__item--late')).lastIndexOf(true);
    expect(items.slice(0, lastLate + 1).every((i) => i.startsWith(' board__item--late'))).toBe(true);
    expect(items.filter((i) => !i.includes('lucide-unplug')).every((i) => i.includes('المسؤول'))).toBe(true);
    expect(zone(fixture, { kind: 'overdue' }).split('<li class="board__item').length - 1).toBe(1);
    const hind = zone(fixture, { person: '00000000-0000-4000-8000-000000000003' });
    expect(hind).not.toContain('فهد · نموذج');
  });

  it('writes the board in English too', () => {
    const fixture = setUp('manager', 'ready', { language: 'en' });
    const html = zone(fixture);
    expect(html).toContain('What needs you now');
    expect(html).toContain('Owner');
  });
});

describe('the board\'s numbers and dates (B6)', () => {
  it('uses Latin digits, the weekday form and the year only when it is another year', () => {
    const now = new Date('2026-11-12T09:00:00Z');
    expect(n(1234.56)).toBe('1,234.6');
    expect(n(null)).toBe('—');
    expect(latin('٩٢٫٥٪')).toBe('92.5٪');
    expect(when('2026-11-16T13:30:00Z', 'Asia/Riyadh', true, now)).toBe('الاثنين 16 نوفمبر · 4:30 م');
    expect(day('2027-01-03T09:00:00Z', 'Asia/Riyadh', true, now)).toBe('الأحد 3 يناير 2027');
    expect(when('2026-11-16T13:30:00Z', 'Asia/Riyadh', false, now)).toBe('Monday 16 November · 4:30 pm');
    expect(when(null, 'Asia/Riyadh', true, now)).toBe('—');
  });
});
