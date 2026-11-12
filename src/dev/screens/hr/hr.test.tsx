import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { HrApiContext } from '@/lib/hr/api';
import { useAppStore } from '@/stores/appStore';
import MyHrPage, { LeaveForm } from '@/pages/HR/MyHrPage';
import PeoplePage from '@/pages/HR/PeoplePage';
import { failedLine, forgetRecent, HrChoice, hrDay, hrMoment, hrRange, latin } from '@/pages/HR/standard';
import { buildHrAccess, buildHrApi, buildHrProfiles, ME } from './fixture';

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

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();
afterEach(() => {
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

const NOW = new Date('2026-11-12T09:00:00Z');

function setup(role: 'employee' | 'manager', language: 'ar' | 'en' = 'ar') {
  const access = buildHrAccess(role, 'ready');
  useAccessStore.setState({ me: access, status: 'ready', error: '' });
  useAppStore.setState({ initialized: true, currentUserId: ME, language, previewProfileId: null,
    users: [{ id: ME, name_ar: 'مستخدم تجريبي', name_en: 'Sample user', profile_id: 'sample-profile', is_active: true }],
    profiles: buildHrProfiles(access) } as never);
}

function render(node: React.ReactNode, path = '/hr/my', role: 'employee' | 'manager' = 'employee') {
  return renderToStaticMarkup(
    <HrApiContext.Provider value={buildHrApi({ screen: 'my', role, status: 'ready', now: NOW })}>
      <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
    </HrApiContext.Provider>,
  );
}

describe('HR words on the standard', () => {
  it('writes days and moments as the standard does, in Latin digits and Riyadh time', () => {
    expect(hrDay('2026-11-16', 'ar', NOW)).toBe('الاثنين 16 نوفمبر');
    expect(hrDay('2027-01-03', 'ar', NOW)).toContain('2027');
    expect(hrDay(null, 'ar')).toBe('—');
    expect(hrRange('2026-11-16', '2026-11-16', 'ar')).not.toContain('–');
    expect(hrRange('2026-11-16', null, 'en', 'open')).toMatch(/– open$/);
    // 21:30 UTC is 00:30 the next day in Riyadh.
    expect(hrMoment('2026-11-15T21:30:00+00:00', 'ar')).toMatch(/^الاثنين 16 نوفمبر · 12:30/);
    expect(latin('متبقٍ ١٧ يوماً')).toBe('متبقٍ 17 يوماً');
    expect(failedLine('تعذّر الاتصال.', 'ar')).toContain('باقٍ كما هو');
  });
});

describe('HR screens render standard pieces only', () => {
  it('My HR starts on its loading shapes with one page title', () => {
    setup('employee');
    const html = render(<MyHrPage />);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('شؤوني');
    expect(html).toContain('standard-loading');
  });

  it('the leave form has no browser dropdown or date box and keeps its words', () => {
    setup('employee');
    const html = render(<LeaveForm onDone={() => undefined} />);
    expect(html).not.toMatch(/<select|type="date"/);
    expect(html).toContain('إرسال الطلب');
    expect(html).toContain('احسب الأيام');
    expect(html).toContain('يعتمد مديرك المباشر التواريخ');
    const other = render(<LeaveForm employee="e3" onDone={() => undefined} />);
    expect(other).toContain('يعتمد المدير المباشر للموظف التواريخ');
  });

  it('People opens the add form as its own view (P3.7) with standard boxes', () => {
    setup('manager');
    const html = render(<PeoplePage />, '/hr/people?hr-person=new', 'manager');
    expect(html).toContain('إضافة موظف');
    expect(html).not.toMatch(/<select|type="date"/);
    expect(html).toContain('رقم الموظف');
    expect(html).toContain('ربط حساب دخول لا يمنح أي صلاحية');
  });

  it('People in English keeps the old English strings', () => {
    setup('manager', 'en');
    const html = render(<PeoplePage />, '/hr/people', 'manager');
    expect(html).toContain('People');
    expect(html).toContain('One record per employee. A record never creates a sign-in, and linking one grants nothing.');
  });
});

describe('the preview stand-in behaves as the database', () => {
  it('cancels a leave, finishes an item, records time and refuses everything with fail=save', async () => {
    const api = buildHrApi({ screen: 'my', role: 'employee', status: 'ready', now: NOW });
    const my = await api.my();
    const leave = (my.leave as Array<{ id: string; version: number }>)[0]!;
    await api.leaveAction('cancel', { id: leave.id, version: leave.version, reason: 'Plans changed' });
    const after = await api.my();
    expect((after.leave as Array<{ id: string; status: string }>).find((l) => l.id === leave.id)?.status).toBe('cancelled');
    await api.caseAction('task_done', { task_id: 'k1' });
    expect((await api.my()).tasks as unknown[]).toHaveLength(1);
    const failing = buildHrApi({ screen: 'my', role: 'employee', status: 'ready', fail: 'save', now: NOW });
    await expect(failing.timeAction('record', { work_date: '2026-11-12', minutes: 480 })).rejects.toThrow('Failed to fetch');
  });

  it('sees only what the role sees: an employee lists only themself', async () => {
    const api = buildHrApi({ screen: 'people', role: 'employee', status: 'ready', now: NOW });
    const { people, can } = await api.people({ q: '', status: null, include_left: true });
    expect(people.map((p) => p.id)).toEqual(['e2']);
    expect(can.manage).toBe(false);
  });
});

describe('BW-1: HR choices are never kept on the device', () => {
  it('removes what the picker keeps after choosing a leave type, and old keys from the first build', () => {
    const store = new Map<string, string>();
    const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
    vi.stubGlobal('window', { localStorage });
    try {
      // What SearchPicker writes as it closes after a choice (standard-search:<recentKey>).
      store.set('standard-search:hr-no-recent-hr-leave-type', JSON.stringify(['sick']));
      store.set('standard-search:hr-leave-type', JSON.stringify(['maternity']));
      forgetRecent('hr-no-recent-hr-leave-type');
      forgetRecent('hr-leave-type');
      expect([...store.keys()]).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('draws up to seven choices as buttons, which keep nothing', () => {
    setup('employee');
    const html = renderToStaticMarkup(<HrChoice label="النوع" options={[{ value: 'a', label: 'أ' }, { value: 'b', label: 'ب' }]} value="a" onChange={() => undefined} recentKey="hr-test" />);
    expect(html).toContain('role="radio"');
    expect(html).not.toContain('standard-search-picker');
  });
});
