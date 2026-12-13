import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import ClientDetailPage, { cancelledOnRetire } from '@/pages/Clients/ClientDetailPage';
import { wantsSentence, whenText } from '@/pages/Clients/components/tabs/OverviewTab';
import type { ClientView } from '@/pages/Clients/lib/clientView';
import {
  buildClientPageFixture,
  CLIENT_LATE_CALL,
  CLIENT_MISSING,
  CLIENT_NO_NEXT,
  CLIENT_WANTS,
  CLIENT_WHATSAPP,
  type ClientPageAccess,
  type ClientPageStatus,
} from './fixture';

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
// The other tabs keep their old content, which needs a browser document; here they only mark where a link landed.
vi.mock('@/pages/Clients/components/tabs/ActivityTab', () => ({ default: ({ initialSection }: { initialSection?: string }) => <p data-tab="activity">{initialSection}</p> }));
vi.mock('@/pages/Clients/components/tabs/LinkedRecordsTab', () => ({ default: ({ section }: { section?: string }) => <p data-tab="linked">{section}</p> }));
vi.mock('@/pages/Clients/components/tabs/ProfileTab', () => ({ default: ({ section }: { section?: string }) => <p data-tab="profile">{section}</p> }));
vi.mock('@/lib/valueTranslation/runtime', () => ({ useValueTranslationVersion: () => 0, resolveDisplayText: (text: string) => text }));

const originalApp = useAppStore.getState();
const originalAccess = useAccessStore.getState();

afterEach(() => {
  vi.unstubAllGlobals();
  useAppStore.setState(originalApp, true);
  useAccessStore.setState(originalAccess, true);
});

function render({ client = CLIENT_LATE_CALL, status = 'ready', access = 'edit', search = '', language = 'ar', phone = false }: {
  client?: string;
  status?: ClientPageStatus;
  access?: ClientPageAccess;
  search?: string;
  language?: 'ar' | 'en';
  phone?: boolean;
} = {}) {
  const fixture = buildClientPageFixture({ status, access });
  useAccessStore.setState({ me: fixture.access, status: 'ready', error: '' });
  useAppStore.setState({
    models: fixture.models, records: fixture.records, users: fixture.users, profiles: fixture.profiles,
    currentUserId: fixture.currentUserId, previewProfileId: null, initialized: fixture.initialized, language,
  });
  if (phone) {
    vi.stubGlobal('window', {
      location: new URL(`http://localhost/model/clients/${client}${search}`),
      history: { state: null, replaceState: vi.fn() },
      matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
  }
  return renderToStaticMarkup(
    <UndoProvider>
      <MemoryRouter initialEntries={[`/model/clients/${client}${search}`]}>
        <Routes><Route path="/model/clients/:recordId" element={<ClientDetailPage />} /></Routes>
      </MemoryRouter>
    </UndoProvider>,
  );
}

const selectedTab = (html: string) => /<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*><span>([^<]+)<\/span>/.exec(html)?.[1];

describe('client page (L2 record page)', () => {
  it('opens on the overview: who, stage, then the next step, «تبحث عن», then what was sent or done', () => {
    const html = render();
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('سارة · عميلة تجريبية');
    expect(html).toContain('TEST-201');
    expect(html).toContain('standard-stage-bar');
    expect(selectedTab(html)).toBe('نظرة عامة');
    const next = html.indexOf('client-next-title');
    const wants = html.indexOf('client-wants-title');
    const sent = html.indexOf('client-sent-title');
    expect(next).toBeGreaterThan(-1);
    expect(next).toBeLessThan(wants);
    expect(wants).toBeLessThan(sent);
    expect(html).toContain('متأخرة ساعتين');
    expect(html).toContain('اتصل الآن');
    expect(html).toContain('سجّل نتيجة المكالمة');
    expect(html).toContain('سألت أمس عن دفعة أولى أقل من 10%');
    expect(html).toContain('شقة بميزانية من 1 مليون إلى 1.5 مليون');
    expect(html.match(/data-tone="main"/g)).toHaveLength(1);
  });

  it('keeps the contact actions in the computer side column and the phone bottom bar', () => {
    const computer = render();
    expect(computer).toContain('standard-contact-bar--column');
    expect(computer).not.toContain('standard-contact-bar--bar');
    expect(computer).toContain('href="tel:+966500000201"');
    const phone = render({ phone: true });
    expect(phone).toContain('standard-contact-bar--bar');
    expect(phone).toContain('standard-frame__bottom');
  });

  it('keeps every old ?tab= link landing where it did', () => {
    expect(selectedTab(render({ search: '?tab=timeline' }))).toBe('النشاط');
    expect(selectedTab(render({ search: '?tab=whatsapp' }))).toBe('النشاط');
    const portals = render({ search: '?tab=portals' });
    expect(selectedTab(portals)).toBe('السجلات المرتبطة');
    expect(portals).toContain('<p data-tab="linked">portals</p>');
    const preferences = render({ search: '?tab=preferences' });
    expect(selectedTab(preferences)).toBe('ملف العميل');
    expect(preferences).toContain('<p data-tab="profile">preferences</p>');
    expect(render({ search: '?tab=calls' })).toContain('<p data-tab="activity">calls</p>');
    expect(selectedTab(render({ search: '?tab=profile' }))).toBe('ملف العميل');
    expect(selectedTab(render({ search: '?tab=overview' }))).toBe('نظرة عامة');
  });

  it('offers a new follow-up when there is no next step, and says why a view-only person cannot', () => {
    const html = render({ client: CLIENT_NO_NEXT });
    expect(html).toContain('لا توجد خطوة تالية');
    expect(html).toContain('متابعة جديدة');
    expect(html).not.toContain('تحتاج صلاحية تعديل هذا العميل.');
    const viewOnly = render({ client: CLIENT_NO_NEXT, access: 'view' });
    expect(viewOnly).toContain('تحتاج صلاحية تعديل هذا العميل.');
  });

  it('turns a WhatsApp step without a phone into a reason, not a dead button', () => {
    const html = render({ client: CLIENT_WHATSAPP });
    expect(html).toContain('راسل على واتساب');
    expect(html).toContain('لا يوجد رقم جوال لهذا العميل.');
    expect(html).not.toContain('href="tel:');
  });

  it('draws the four other states', () => {
    expect(render({ status: 'loading' })).toContain('standard-loading');
    expect(render({ client: CLIENT_MISSING })).toContain('العميل غير موجود');
    expect(render({ status: 'failed' })).toContain('standard-state--failed');
    const denied = render({ status: 'no-access' });
    expect(denied).toContain('لا تملك صلاحية عرض هذا العميل');
    expect(denied).not.toContain('سارة · عميلة تجريبية');
    expect(denied).not.toContain('standard-contact-bar');
  });

  it('keeps the English page and its old strings', () => {
    const html = render({ language: 'en' });
    expect(html).toContain('dir="ltr"');
    expect(selectedTab(html)).toBe('Overview');
    for (const text of ['Back', 'Tools', 'Call now', 'Profile', 'Activity', 'Linked records']) expect(html).toContain(text);
    expect(render({ language: 'en', client: CLIENT_MISSING })).toContain('Client not found');
    expect(render({ language: 'en', status: 'no-access' })).toContain('You do not have permission to view this client');
  });

  it('keeps the advanced view and its way back', () => {
    const html = render({ search: '?generic=1' });
    expect(html).toContain('العودة إلى ملف العميل');
    expect(html).not.toContain('client-next-title');
  });
});

describe('wantsSentence', () => {
  const view = (patch: Partial<ClientView>) => ({ preferredUnitType: [], budget: null, preferredCity: null, preferredDistrict: null, locationAreas: [], ...patch }) as ClientView;
  it('says what the client wants in one sentence, money with its unit', () => {
    expect(wantsSentence(view({ preferredUnitType: ['شقة', 'فيلا'], preferredCity: 'الرياض', budget: { min: 900_000, max: 1_200_000 } }), 'ar'))
      .toBe('شقة أو فيلا في الرياض بميزانية من 900 ألف إلى 1.2 مليون');
    expect(wantsSentence(view({ budget: { min: null, max: 3_000_000 } }), 'en')).toBe('a property with a budget up to 3m');
  });
  it('is null when nothing is known yet', () => {
    expect(wantsSentence(view({}), 'ar')).toBeNull();
  });
});

describe('whenText (B6.8)', () => {
  const now = Date.parse('2026-11-12T12:00:00+03:00');
  it('is relative for the last two days and a full date otherwise', () => {
    expect(whenText('2026-11-12T10:00:00+03:00', 'ar', now)).toBe('قبل ساعتين');
    expect(whenText('2026-11-12T07:00:00+03:00', 'ar', now)).toBe('قبل 5 ساعات');
    expect(whenText('2026-11-12T11:59:30+03:00', 'ar', now)).toBe('الآن');
    expect(whenText('2026-11-11T21:12:00+03:00', 'ar', now)).toBe('أمس 9:12 م');
    expect(whenText('2026-11-11T21:12:00+03:00', 'en', now)).toMatch(/^Yesterday 9:12/);
    expect(whenText('2026-11-08T16:30:00+03:00', 'ar', now)).toBe('الأحد 8 نوفمبر · 4:30 م');
    expect(whenText(null, 'ar', now)).toBeNull();
  });
});

describe('a lost client who still wants to buy', () => {
  it('says why they said no, with the employee\'s newest words under it, and only for them', () => {
    const html = render({ client: CLIENT_WANTS });
    expect(html).toContain('يريد الشراء. رفض بسبب السعر');
    expect(html.match(/data-wants-to-buy[\s\S]*?<\/section>/)![0]).toContain('السعر أعلى من ميزانيته');
    expect(html.indexOf('data-wants-to-buy'), 'above the next step').toBeLessThan(html.indexOf('client-next-title'));
    expect(html.match(/data-wants-to-buy[\s\S]*?<\/section>/)![0]).not.toContain('كلام قديم');
    expect(render({ client: CLIENT_WANTS, language: 'en' })).toContain('Wants to buy. Said no because of the price');
    expect(render({ client: CLIENT_LATE_CALL })).not.toContain('data-wants-to-buy');
  });
});

describe('cancelledOnRetire (the retire trigger\'s count)', () => {
  const id = 'c1';
  it('matches data->>client_id as text and treats an empty status as open', () => {
    expect(cancelledOnRetire({ client_id: id }, id)).toBe(true);
    expect(cancelledOnRetire({ client_id: id, followup_status: '' }, id)).toBe(true);
    expect(cancelledOnRetire({ client_id: id, followup_status: null }, id)).toBe(true);
    expect(cancelledOnRetire({ client_id: id, followup_status: 'scheduled' }, id)).toBe(true);
    expect(cancelledOnRetire({ client_id: id, followup_status: 'completed' }, id)).toBe(false);
    expect(cancelledOnRetire({ client_id: [id] }, id)).toBe(false);
    expect(cancelledOnRetire({ client: id }, id)).toBe(false);
    expect(cancelledOnRetire({ client_id: 'other' }, id)).toBe(false);
  });
});

describe('the sample client\'s last activity (B6.8, C4)', () => {
  // It failed between midnight and 2 am Riyadh when it sat a fixed 26 hours back (two Riyadh days back).
  it.each(['2026-11-14T00:13:00+03:00', '2026-11-14T01:59:00+03:00', '2026-11-14T02:01:00+03:00', '2026-11-14T12:00:00+03:00', '2026-11-14T23:59:00+03:00'])(
    'reads «أمس 9:12 م» at %s',
    (time) => {
      const now = Date.parse(time);
      const fixture = buildClientPageFixture({ now });
      const client = Object.values(fixture.records).flat().find((record) => record.id === CLIENT_LATE_CALL)!;
      expect(whenText(String(client.data.last_activity_at), 'ar', now)).toBe('أمس 9:12 م');
      expect(whenText(String(client.data.last_activity_at), 'en', now)).toMatch(/^Yesterday 9:12/);
    },
  );
});
