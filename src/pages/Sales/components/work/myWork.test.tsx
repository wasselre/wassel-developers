import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { buildWorkFixture, WORK_CALL_TASKS, WORK_HOT_TASK_ID, WORK_REGISTER_TASK_ID, type WorkFixtureStatus, type WorkRole } from '@/dev/screens/mywork/myWorkFixture';
import AppMyWork from '../../AppMyWork';
import type { FollowupTask } from '../../lib/myWork';
import { followupFiltersFrom } from './AllFollowups';
import { fullWhen, groupWork, workGroupOf } from './workRules';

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

afterEach(() => {
  useAppStore.setState(originalApp);
  useAccessStore.setState(originalAccess);
  vi.unstubAllGlobals();
});

function render({ role = 'agent', status = 'ready', search = '', phone = false, language = 'ar', simple = false }: {
  role?: WorkRole; status?: WorkFixtureStatus; search?: string; phone?: boolean; language?: 'ar' | 'en'; simple?: boolean;
} = {}) {
  const fixture = buildWorkFixture({ role, status });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  vi.stubGlobal('window', {
    location: new URL(`http://localhost/sales-workspace/work-queue${search}`),
    history: { state: null, replaceState: vi.fn() },
    matchMedia: () => ({ matches: phone, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    localStorage: { getItem: () => null, setItem: vi.fn() },
    setInterval: vi.fn(() => 1), clearInterval: vi.fn(), setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/sales-workspace/work-queue${search}`]}><AppMyWork simple={simple} /></MemoryRouter>);
}

const mains = (html: string) => (html.match(/data-tone="main"/g) ?? []).length;

const task = (patch: Partial<FollowupTask>): FollowupTask => ({
  followupId: 'x', clientId: 'c', clientName: 'n', phone: '', typeKey: 'appointment_confirmation_call', channel: 'call', scheduledISO: null,
  followupStatus: 'open', whatsappState: null, clientMessagedAt: null, result: null, priority: null, salesRep: null, bucket: 'today',
  createdAtISO: null, clientStage: null, clientCreatedAtISO: null, listBadge: null, campaignDay: null, campaignRepliedAt: null,
  firstCall: false, callSlot: null, clientCalledAt: null, callerKind: null, recontactLater: false, ...patch,
});

describe('My Work rules', () => {
  it('groups a lane «الآن», «متأخرة», «اليوم», then waiting, keeping the order inside each', () => {
    const now = Date.now();
    const list = [
      task({ followupId: 'replied', channel: 'whatsapp', whatsappState: 'replied' }),
      task({ followupId: 'late', bucket: 'late', scheduledISO: new Date(now - 86_400_000).toISOString() }),
      task({ followupId: 'today', scheduledISO: new Date(now).toISOString() }),
      task({ followupId: 'waiting', channel: 'whatsapp', whatsappState: 'message_sent_waiting_response', bucket: 'late' }),
    ];
    expect(list.map((t) => workGroupOf(t, now))).toEqual(['now', 'late', 'today', 'waiting']);
    expect(groupWork([list[2]!, list[0]!], now).map((g) => g.group)).toEqual(['now', 'today']);
  });

  it('writes dates in full with Latin digits and refuses a broken one', () => {
    expect(fullWhen('2026-11-16T13:30:00Z', Date.parse('2026-11-12T00:00:00Z'), 'ar')).toBe('الاثنين 16 نوفمبر · 4:30 م');
    expect(fullWhen('nonsense', Date.now(), 'ar')).toBeNull();
    expect(fullWhen(null, Date.now(), 'en')).toBeNull();
  });

  it('reads the «كل المتابعات» filters from the URL, falling back to «الكل»', () => {
    expect(followupFiltersFrom({ when: 'past', status: 'bogus', from: '2026-11-01', to: '1/2/2026' }, 'x'))
      .toMatchObject({ when: 'past', status: 'all', from: '2026-11-01', to: '', search: 'x' });
  });
});

describe('My Work screen', () => {
  it('draws the L6 order with one main button on the first card, late before today', () => {
    const html = render();
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(html).toContain('عملي');
    expect(mains(html)).toBe(1);
    // The calls section comes first, and its first card holds the main button.
    const calls = html.indexOf('id="my-work-calls"');
    const counters = html.indexOf('class="my-work-counters"');
    const lane = html.indexOf('id="my-work-lane"');
    expect(calls).toBeGreaterThan(0);
    expect(counters).toBeGreaterThan(calls);
    expect(lane).toBeGreaterThan(counters);
    expect(html.indexOf('data-tone="main"')).toBeLessThan(counters);
    // L6.1 inside the lane: now, then late, then today.
    const now = html.indexOf('id="my-work-group-now"');
    const late = html.indexOf('id="my-work-group-late"');
    const today = html.indexOf('id="my-work-group-today"');
    expect(now).toBeGreaterThan(lane);
    expect(late).toBeGreaterThan(now);
    expect(today).toBeGreaterThan(late);
    expect(html).toContain('my-work-card my-work-card--late');
    expect(html).toMatch(/متأخرة \d+ (ساعة|ساعات|يوم|يومين|أيام|دقيقة)/);
    // The counters are the lanes, with the late count in words.
    expect(html).toContain(`<bdi dir="auto" class="my-work-counter__number">${WORK_CALL_TASKS + 3}</bdi>`);
    expect(html).toContain('منها 14 متأخرة');
    expect(html).toContain('aria-pressed="true"');
    // Loads 50 at a time with the total (P10.5).
    expect(html).toContain('المجموع: <bdi dir="auto">61</bdi>');
  });

  it('uses no browser dropdown, date box or Arabic-Indic digit', () => {
    for (const search of ['', '?work-view=all', '?work-view=appointments', '?work-view=whatsapp']) {
      const html = render({ search });
      expect(html).not.toMatch(/<select|type="date"|type="datetime-local"/);
      expect(html).not.toMatch(/[٠-٩۰-۹]/);
      expect(mains(html)).toBeLessThanOrEqual(1);
    }
  });

  it('records the result first on a call that already happened (BW-1), and counts whole groups (BW-2)', () => {
    const html = render();
    const first = html.slice(html.indexOf('id="my-work-calls"'), html.indexOf('id="my-work-messages"') > 0 ? html.indexOf('id="my-work-messages"') : undefined);
    expect(first).toContain('سجّل النتيجة');
    expect(html.indexOf('سجّل النتيجة')).toBeLessThan(html.indexOf('data-tone="main"') + 400);
    expect(html).toMatch(/id="my-work-group-today">اليوم <bdi dir="auto">44<\/bdi>/);
  });

  it('shows the hot lead countdown and the incoming call badge', () => {
    const html = render();
    expect(html).toContain(`data-task="${WORK_HOT_TASK_ID}"`);
    expect(html).toContain(`data-task="${WORK_REGISTER_TASK_ID}"`);
    expect(html).toContain('مكالمة واردة — سجّل النتيجة');
    expect(html).toContain('عميل جديد — اتصل الآن');
    expect(html).toContain('050 000 0777');
  });

  it('keeps the team switch for managers and leaves it and «عميل جديد» out of the simple view', () => {
    expect(render({ role: 'manager' })).toContain('>الفريق<');
    expect(render()).not.toContain('>الفريق<');
    const simple = render({ role: 'manager', simple: true });
    expect(simple).not.toContain('>الفريق<');
    expect(simple).not.toContain('عميل جديد');
  });

  it('lets the team switch show everyone’s work', () => {
    const own = render({ role: 'manager' });
    expect(own).not.toContain('عميل تجريبي لدى زميل');
    expect(render({ role: 'manager', search: '?work-f=team' })).toContain('عميل تجريبي لدى زميل');
  });

  it('opens a lane, a kind and a search from the URL (F5)', () => {
    const whatsapp = render({ search: '?work-view=whatsapp' });
    expect(whatsapp).toContain('id="my-work-group-waiting"');
    expect(whatsapp).toContain('بانتظار رد العميل');
    const searched = render({ search: '?work-q=%D8%B9%D9%85%D9%8A%D9%84%20%D8%AA%D8%AC%D8%B1%D9%8A%D8%A8%D9%8A%2012' });
    expect(searched).toContain('عميل تجريبي 12');
    expect(searched).not.toContain('عميل تجريبي 13<');
    const all = render({ search: '?work-view=all&work-x-when=past' });
    expect(all).toContain('السابقة');
    expect(all).toContain('12 متابعة');
    const appointments = render({ search: '?work-view=appointments' });
    expect(appointments).toContain('عميل تجريبي زيارة 1');
  });

  it('draws the four other states', () => {
    expect(render({ status: 'loading' })).toContain('standard-loading');
    expect(render({ status: 'failed' })).toContain('بيانات المتابعات غير متاحة لهذا الحساب.');
    expect(render({ status: 'no-access' })).toContain('standard-state--no-access');
  });

  it('keeps the English strings', () => {
    const html = render({ language: 'en' });
    expect(html).toContain('My Work');
    expect(html).toContain('Search work');
    expect(html).toContain('Calls');
    expect(html).toContain('Call tasks');
    expect(html).toContain('Incoming call — record the result');
    expect(html).toContain('dir="ltr"');
  });
});
