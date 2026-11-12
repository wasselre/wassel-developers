import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientPageKind, placeName, registerSectionNames, resetSectionNames, shellPlace } from './shellTrail';
import { phoneFit, WorkspaceFrame, WorkspaceSectionBar, type WorkspaceTab } from './WorkspaceFrame';
import Header from './Header';

const state = vi.hoisted(() => ({
  value: {
    language: 'ar',
    setLanguage: () => undefined,
    models: [] as unknown[],
    users: [{ id: 'u1', name_ar: 'مستخدم', name_en: 'User', profile_id: 'p1', can_preview_profiles: false }],
    profiles: [{ id: 'p1', is_admin: true }],
    currentUserId: 'u1',
    setCurrentUser: () => undefined,
    previewProfileId: null as string | null,
    setPreviewProfile: () => undefined,
    authEmail: 'user@example.test',
    signOutAndClear: async () => undefined,
  },
}));
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (s: typeof state.value) => unknown) => selector(state.value),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/auth', () => ({ isAuthAvailable: () => true }));
vi.mock('@/lib/navigation/useReturnTarget', () => ({ useReturnTarget: () => '/sales-workspace/clients' }));
// The notices and the bell are other features' files; here they are one marked button each.
vi.mock('@/components/WhatsAppOwnerBell', () => ({ default: () => <button type="button" data-part="bell">bell</button> }));
vi.mock('@/components/WhatsAppLineNotices', () => ({ default: () => <button type="button" data-part="line">line</button> }));
vi.mock('@/components/AiBillingNotices', () => ({ default: () => null }));
vi.mock('@/components/billing/BillingNotices', () => ({ default: () => null }));
vi.mock('@/components/billing/WalletBadge', () => ({ default: () => null }));
vi.mock('@/components/CallingHealthBanner', () => ({ default: () => null }));
vi.mock('react-dom', async (original) => ({
  ...await original<typeof import('react-dom')>(),
  createPortal: (children: unknown) => children,
}));

function screen(narrow: boolean) {
  vi.stubGlobal('window', Object.assign(globalThis, {
    innerWidth: narrow ? 390 : 1366,
    matchMedia: () => ({ matches: narrow, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  state.value.language = 'ar';
  resetSectionNames();
  screen(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const tabs: WorkspaceTab[] = ['work-queue', 'clients', 'kit', 'brokers', 'commissions', 'collections', 'whatsapp', 'flows', 'broadcasts', 'overview', 'settings']
  .map((key) => ({ key, label: `قسم ${key}`, href: `/sales-workspace/${key}` }));

const at = (path: string, node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>);
const count = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length;

describe('shellTrail', () => {
  it('names the workspace and, once the bar has registered it, the open section (F2)', () => {
    expect(shellPlace('/hr/people', 'ar')).toMatchObject({ trail: [{ label: 'الموارد البشرية' }], record: false });
    registerSectionNames('ar', { '/hr/people': 'الموظفون' });
    expect(shellPlace('/hr/people?x=1', 'ar', { '/hr/people': 'الموظفون' })?.trail).toEqual([
      { label: 'الموارد البشرية', href: '/hr' },
      { label: 'الموظفون' },
    ]);
    expect(shellPlace('/sales-workspace/whatsapp/abc', 'en', { '/sales-workspace/whatsapp': 'WhatsApp' })?.trail.at(-1)).toEqual({ label: 'WhatsApp' });
  });

  it('gives the client page a breadcrumb back to the list, never "Edit Record" (UI-SI-09)', () => {
    expect(clientPageKind('/model/clients/42')).toBe('record');
    expect(clientPageKind('/model/clients/new')).toBe('new');
    expect(clientPageKind('/model/clients/42/projects')).toBeNull();
    const place = shellPlace('/model/clients/42', 'ar');
    expect(place?.record).toBe(true);
    expect(place?.trail).toEqual([{ label: 'المبيعات', href: '/sales-workspace' }, { label: 'العملاء', href: '/sales-workspace/clients' }]);
    expect(JSON.stringify(place)).not.toMatch(/تعديل|Edit/);
  });

  it('names Projects & Inventory instead of Home (UI-SI-15) and leaves other routes their bar title', () => {
    expect(shellPlace('/projects-inventory', 'en')?.trail).toEqual([{ label: 'Projects & Inventory' }]);
    expect(shellPlace('/settings', 'ar')).toBeNull();
    expect(shellPlace('/procurement/requests', 'ar')).toBeNull();
    expect(shellPlace('/model/followups/1', 'ar')).toBeNull();
  });

  it('names where back goes (F3)', () => {
    expect(placeName('/sales-workspace/clients?stage=new', 'ar')).toBe('العملاء');
    expect(placeName('/sales-workspace/work-queue', 'ar', { '/sales-workspace/work-queue': 'عملي' })).toBe('عملي');
    expect(placeName('/', 'en')).toBe('Home');
    expect(placeName('/legal/requests', 'en')).toBe('Legal');
    expect(placeName('/model/units', 'ar')).toBeNull();
  });
});

describe('WorkspaceSectionBar (P6)', () => {
  it('shows every tab on a computer as a link that wraps, with no «المزيد» (P6.2)', () => {
    const html = at('/sales-workspace/clients', <WorkspaceSectionBar label="أقسام المبيعات" tabs={tabs} active="clients" />);
    expect(count(html, /class="shell-tabs__tab/g)).toBe(11);
    expect(html).toContain('shell-tabs--computer');
    expect(html).toContain('href="/sales-workspace/clients" aria-current="page"');
    expect(count(html, /aria-current="page"/g)).toBe(1);
    expect(html).not.toContain('المزيد');
  });

  it('fits a phone row: three or fewer always together, tighter if needed, never with «المزيد» (SHELL-R1-01)', () => {
    // The simple view at 360: three tabs that need 280 px in 263 px are drawn tighter, all three still shown.
    expect(phoneFit({ widths: [59, 129, 74], gap: 4, chrome: 10, room: 263, more: 104 })).toEqual({ slots: 3, tight: true });
    expect(phoneFit({ widths: [59, 129, 74], gap: 4, chrome: 10, room: 300, more: 104 })).toEqual({ slots: 3, tight: false });
    expect(phoneFit({ widths: [80, 90], gap: 4, chrome: 10, room: 100, more: 104 })).toEqual({ slots: 2, tight: true });
  });

  it('takes «المزيد» off the row before counting slots, at most three of the first ones (P6.1)', () => {
    const widths = [70, 80, 120, 60, 60, 60];
    // 70+80+120 + 2 gaps + chrome = 288; with More (104) it needs 392.
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 400, more: 104 })).toEqual({ slots: 3, tight: false });
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 300, more: 104 })).toEqual({ slots: 2, tight: false });
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 190, more: 104 })).toEqual({ slots: 1, tight: false });
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 150, more: 104 })).toEqual({ slots: 1, tight: true });
    // Even when every tab would fit, a phone shows three plus «المزيد».
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 2000, more: 104 }).slots).toBe(3);
  });

  it('measures every tab, «المزيد» included, before the first paint on a phone', () => {
    screen(true);
    const html = at('/sales-workspace/overview', <WorkspaceSectionBar label="أقسام المبيعات" tabs={tabs} active="overview" />);
    expect(html).toContain('shell-tabs--measuring');
    expect(count(html, /class="shell-tabs__tab/g)).toBe(11);
    expect(html).toContain('shell-tabs__more');
    // The open tab is sand with an outline, not an earth-filled main button (UI-SI-08).
    expect(html).not.toContain('standard-button--main');
  });

  it('never measures «المزيد» for three or fewer sections (the simple view)', () => {
    screen(true);
    const html = at('/sales-workspace/kit', <WorkspaceSectionBar label="أقسام المبيعات" tabs={tabs.slice(0, 3)} active="kit" />);
    expect(count(html, /class="shell-tabs__tab/g)).toBe(3);
    expect(html).not.toContain('shell-tabs__more');
  });

  it('wraps the frame in shell-frame, so the standard title size reaches only these workspaces (SH-1)', () => {
    const html = at('/hr/today', <WorkspaceFrame label="x" tabs={tabs} active="kit"><p>body</p></WorkspaceFrame>);
    expect(html.startsWith('<div class="shell-frame">')).toBe(true);
  });

  it('draws one h1 for a section without its own title, none for one that has it, and a hidden one for the inbox (B2.4)', () => {
    const shown = at('/sales-workspace/kit', <WorkspaceFrame label="x" tabs={tabs} active="kit"><p>body</p></WorkspaceFrame>);
    expect(count(shown, /<h1/g)).toBe(1);
    expect(shown).toContain('قسم kit');
    const own = at('/sales-workspace/clients', <WorkspaceFrame label="x" tabs={tabs} active="clients" title="own"><p>body</p></WorkspaceFrame>);
    expect(count(own, /<h1/g)).toBe(0);
    const hidden = at('/sales-workspace/whatsapp', <WorkspaceFrame label="x" tabs={tabs} active="whatsapp" title="hidden"><p>body</p></WorkspaceFrame>);
    expect(hidden).toContain('<h1 class="standard-visually-hidden">قسم whatsapp</h1>');
  });
});

describe('Header (F2, F3, B3.2)', () => {
  it('shows a breadcrumb and no h1 on a workspace page on a computer (UI-SI-01)', () => {
    const html = at('/sales-workspace/clients', <Header onMenuClick={() => undefined} />);
    expect(html).toContain('shell-bar--computer');
    expect(html).toContain('shell-bar__breadcrumb');
    expect(html).toContain('المبيعات');
    expect(count(html, /<h1/g)).toBe(0);
    // Account, sign out and language stay in the bar on a computer.
    expect(html).toContain('تسجيل الخروج');
    expect(html).toContain('English');
  });

  it('keeps the title in the bar on a page not yet on the standard', () => {
    const html = at('/settings', <Header onMenuClick={() => undefined} />);
    expect(count(html, /<h1/g)).toBe(1);
    expect(html).toContain('الإعدادات');
  });

  it('keeps the phone bar to the menu, the place and two icons; account, sign out and language move to the sheet (UI-SI-03)', () => {
    screen(true);
    const html = at('/sales-workspace/clients', <Header onMenuClick={() => undefined} />);
    expect(html).toContain('shell-bar--phone');
    const tools = html.slice(html.indexOf('shell-bar__tools'), html.indexOf('shell-bar__notices'));
    expect(count(tools, /<button/g)).toBe(2);
    expect(tools).toContain('data-part="bell"');
    expect(tools).toContain('aria-label="الحساب واللغة"');
    expect(tools).not.toContain('تسجيل الخروج');
    expect(html).toContain('aria-label="فتح القائمة"');
    expect(count(html, /<h1/g)).toBe(0);
    // A raised notice sits in the strip under the bar, not among its icons.
    expect(html.slice(html.indexOf('shell-bar__notices'))).toContain('data-part="line"');
  });

  it('names every workspace in the bar, Projects & Inventory included, never Home (UI-SI-15)', () => {
    for (const narrow of [true, false]) {
      screen(narrow);
      for (const [path, name] of [['/projects-inventory', 'المشاريع والمخزون'], ['/projects-inventory/portfolio', 'المشاريع والمخزون'], ['/m', 'التسويق'],
        ['/procurement/requests', 'المشتريات'], ['/finance/bills', 'المالية'], ['/legal/requests', 'الشؤون القانونية'], ['/hr/my', 'الموارد البشرية'],
        ['/property-management/today', 'إدارة الأملاك'], ['/sales-workspace/kit', 'المبيعات'], ['/property-portal', 'بوابتي']]) {
        const html = at(path, <Header onMenuClick={() => undefined} />);
        expect(html, path).toContain(name);
        expect(html, path).not.toContain('nav.home');
      }
    }
  });

  it('puts back, named for where it goes, in the phone bar of a record page (F3)', () => {
    screen(true);
    const html = at('/model/clients/42', <Header onMenuClick={() => undefined} />);
    expect(html).toContain('class="shell-bar__back" href="/sales-workspace/clients" aria-label="رجوع إلى العملاء"');
    expect(html).not.toContain('فتح القائمة');
    expect(html).not.toMatch(/records\.edit_record/);
  });
});
