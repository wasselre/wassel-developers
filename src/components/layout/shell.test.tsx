import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientPageKind, placeName, recordPageKind, registerSectionNames, resetSectionNames, shellPlace } from './shellTrail';
import { computerFit, phoneFit, phoneShown, useFrameDrawsTitle, WorkspaceFrame, WorkspaceSectionBar, type WorkspaceTab } from './WorkspaceFrame';
import { Heading as PmHeading } from '@/pages/PropertyManagement/parts';
import { Heading as HrHeading } from '@/pages/HR/parts';
import { Heading as LegalHeading } from '@/pages/Legal/parts';
import { Heading as FinanceHeading } from '@/pages/Finance/parts';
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
  useAppStore: Object.assign((selector: (s: typeof state.value) => unknown) => selector(state.value), {
    getState: () => state.value,
    subscribe: () => () => undefined,
  }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/auth', () => ({ isAuthAvailable: () => true }));
const returnTarget = vi.hoisted(() => ({ value: '/sales-workspace/clients' }));
vi.mock('@/lib/navigation/useReturnTarget', () => ({ useReturnTarget: () => returnTarget.value }));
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
  });

  it('shows the path of the tabbed settings pages once, in the bar (P13.F3)', () => {
    expect(shellPlace('/settings/whatsapp', 'ar')).toEqual({ trail: [{ label: 'الإعدادات', href: '/settings' }, { label: 'واتساب' }], framed: true, name: 'الإعدادات', record: false });
    expect(shellPlace('/settings/team', 'en')?.trail.at(-1)).toEqual({ label: 'Team & access' });
    expect(shellPlace('/settings/website', 'ar')?.trail.at(-1)).toEqual({ label: 'الموقع الإلكتروني' });
    expect(shellPlace('/settings/health', 'ar')).toBeNull();
  });

  it('puts Procurement on the frame: its breadcrumb names the workspace and the open section', () => {
    expect(shellPlace('/procurement', 'ar')).toEqual({ trail: [{ label: 'المشتريات' }], framed: true, name: 'المشتريات', record: false });
    expect(shellPlace('/procurement/requests', 'en', { '/procurement/requests': 'Requests' })?.trail)
      .toEqual([{ label: 'Procurement', href: '/procurement' }, { label: 'Requests' }]);
    expect(placeName('/procurement', 'ar')).toBe('المشتريات');
  });

  it('puts the follow-up and the records pages on the frame, named for the page and the job (DB-UI-2, DB-BW-3)', () => {
    const modelLabel = (name: string) => ({ units: 'الوحدات', followups: 'المتابعات' } as Record<string, string>)[name] ?? null;
    // Follow-up: Sales › My Work › the client, back in the phone bar.
    expect(recordPageKind('/model/followups/1')).toEqual({ model: 'followups', kind: 'followup' });
    const followup = shellPlace('/model/followups/1?x=1', 'ar', {}, { modelLabel, pageName: 'نورة' });
    expect(followup).toMatchObject({ framed: true, record: true });
    expect(followup?.trail).toEqual([
      { label: 'المبيعات', href: '/sales-workspace' }, { label: 'عملي', href: '/sales-workspace/work-queue' }, { label: 'نورة' },
    ]);
    // Records: the model's list, then the model › the record's own name (or the job).
    expect(shellPlace('/model/units', 'ar', {}, { modelLabel })).toEqual({ trail: [{ label: 'الوحدات' }], framed: true, name: 'الوحدات', record: false });
    expect(shellPlace('/model/units/9', 'ar', {}, { modelLabel, pageName: 'A-101' })?.trail).toEqual([{ label: 'الوحدات', href: '/model/units' }, { label: 'A-101' }]);
    expect(shellPlace('/model/units/new', 'en', {}, { modelLabel: () => 'Units', pageName: 'New unit' })).toMatchObject({ record: true, trail: [{ label: 'Units', href: '/model/units' }, { label: 'New unit' }] });
    for (const path of ['/model/units', '/model/units/9', '/model/followups/1']) {
      expect(JSON.stringify(shellPlace(path, 'ar', {}, { modelLabel, pageName: 'x' }))).not.toMatch(/تعديل|Edit|سجل جديد|New Record/);
    }
    // Not on the frame: a model not loaded, sub-pages, and pages that are not the records list or form.
    expect(shellPlace('/model/units', 'ar')).toBeNull();
    expect(shellPlace('/model/followups/1/projects', 'ar', {}, { modelLabel })).toBeNull();
    for (const path of ['/model/chats/1', '/model/chats', '/model/all_projects/1', '/model/our_projects', '/model/chat_templates/new', '/model/clients']) {
      expect(recordPageKind(path), path).toBeNull();
    }
    // D1-BW-1: a project's «مشروع جديد» and its full form (?generic=1) are framed once the record form says it is open.
    const projects = (name: string) => (name === 'all_projects' ? 'المشاريع' : null);
    expect(shellPlace('/model/all_projects/new', 'ar', {}, { modelLabel: projects })).toBeNull();
    expect(shellPlace('/model/all_projects/new', 'ar', {}, { modelLabel: projects, recordForm: true, pageName: 'مشروع جديد' })).toMatchObject({
      record: true, trail: [{ label: 'المشاريع', href: '/model/all_projects' }, { label: 'مشروع جديد' }],
    });
    expect(shellPlace('/model/all_projects/p1?generic=1', 'ar', {}, { modelLabel: projects, recordForm: true, pageName: 'برج' })?.trail.at(-1)).toEqual({ label: 'برج' });
    expect(shellPlace('/model/chats/1', 'ar', {}, { modelLabel: () => 'المحادثات', recordForm: true })).toBeNull();
    // DF-BW-4: the projects lists draw their own h1, so the bar shows their name as the breadcrumb.
    expect(shellPlace('/model/all_projects?view=map', 'ar', {}, { modelLabel: projects })).toEqual({ trail: [{ label: 'المشاريع' }], framed: true, name: 'المشاريع', record: false });
    expect(shellPlace('/model/our_projects', 'en', {}, { modelLabel: () => 'Our Projects' })?.trail).toEqual([{ label: 'Our Projects' }]);
    expect(shellPlace('/model/chats', 'ar', {}, { modelLabel: () => 'المحادثات' })).toBeNull();
    // The settings record: its trail goes to Settings, where its back goes.
    expect(shellPlace('/model/site_settings/s1', 'en', {}, { modelLabel: () => 'Site settings', pageName: 'Website' })?.trail).toEqual([
      { label: 'Settings', href: '/settings' }, { label: 'Website' },
    ]);
    // DB-UI-3: the new-client form's own breadcrumb is gone; the bar names it.
    expect(shellPlace('/model/clients/new', 'ar')?.trail.at(-1)).toEqual({ label: 'عميل جديد' });
  });

  it('names where back goes (F3)', () => {
    expect(placeName('/sales-workspace/clients?stage=new', 'ar')).toBe('العملاء');
    expect(placeName('/sales-workspace/work-queue', 'ar', { '/sales-workspace/work-queue': 'عملي' })).toBe('عملي');
    expect(placeName('/', 'en')).toBe('Home');
    expect(placeName('/legal/requests', 'en')).toBe('Legal');
    expect(placeName('/model/units', 'ar')).toBeNull();
    expect(placeName('/model/units?q=1', 'ar', {}, { modelLabel: () => 'الوحدات' })).toBe('الوحدات');
    expect(placeName('/sales-workspace/work-queue', 'en')).toBe('My Work');
    // D1-BW-3: a client page by the client's name.
    expect(placeName('/model/clients/42?tab=x', 'ar', {}, { recordName: (m, id) => (m === 'clients' && id === '42' ? 'سارة' : null) })).toBe('سارة');
    expect(placeName('/model/clients/new', 'ar', {}, { recordName: () => 'x' })).toBeNull();
    expect(placeName('/settings', 'ar')).toBe('الإعدادات');
  });
});

describe('WorkspaceSectionBar (P6)', () => {
  // P13.F2 replaced P6.2 here (owner, 7 Dec 2026): the computer bar was every tab wrapping onto a second row with no
  // «المزيد»; it is now ONE row, measured before the first paint like the phone's, with the rest in «المزيد».
  it('measures every tab on a computer before the first paint, «المزيد» beside them, for the one row (P13.F2)', () => {
    const html = at('/sales-workspace/clients', <WorkspaceSectionBar label="أقسام المبيعات" tabs={tabs} active="clients" />);
    expect(html).toContain('shell-tabs--computer');
    expect(html).toContain('shell-tabs--measuring');
    expect(count(html, /class="shell-tabs__tab/g)).toBe(11);
    expect(html).toContain('shell-tabs__more');
    expect(html).toContain('href="/sales-workspace/clients" aria-current="page"');
    expect(count(html, /aria-current="page"/g)).toBe(1);
  });

  it('draws names only on the bar, so more places fit the row (P13.F2)', () => {
    const icon = () => <svg data-icon="" />;
    const html = at('/sales-workspace/clients', <WorkspaceSectionBar label="أقسام المبيعات" tabs={tabs.map((tab) => ({ ...tab, icon }))} active="clients" />);
    expect(html).not.toContain('shell-tabs__icon');
    expect(html).not.toContain('data-icon');
  });

  it('fits a computer row: all when they fit, else as many of the first as fit beside «المزيد», at least one (P13.F2)', () => {
    const widths = [100, 100, 100];
    // 3 × 100 + 2 gaps of 8 = 316.
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 316, more: 92 })).toBe(3);
    // One short: two beside «المزيد» (208 + 92 = 300).
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 315, more: 92 })).toBe(2);
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 250, more: 92 })).toBe(1);
    // Never none: the open section always shows.
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 50, more: 92 })).toBe(1);
    // Property management's eight places in English at 1366 × 900 (974 px of room), names only: all eight.
    const property = [71, 105, 77, 84, 111, 154, 124, 89];
    expect(computerFit({ widths: property, gap: 8, chrome: 0, room: 974, more: 92 })).toBe(8);
    // With a 20 px icon and its 8 px gap each, they would not (1,095 px): the reason the bar draws names only.
    expect(computerFit({ widths: property.map((width) => width + 28), gap: 8, chrome: 0, room: 974, more: 92 })).toBeLessThan(8);
  });

  it('keeps the open section on a computer row: it takes the last slot, measured at its own width (P13.F2)', () => {
    const widths = [100, 100, 100, 300];
    // Open is the fourth (300 px): with the first it needs 100 + 300 + 8 + 92 = 500; alone, 300 + 92 = 392.
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 500, more: 92, open: 3 })).toBe(2);
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 400, more: 92, open: 3 })).toBe(1);
    // Open among the first ones: they are measured as they are.
    expect(computerFit({ widths, gap: 8, chrome: 0, room: 400, more: 92, open: 0 })).toBe(2);
    expect(phoneShown(['a', 'b', 'c', 'd'], 2, 3)).toEqual(['a', 'd']);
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
    // Two that do not fit at 16 px: the tight style is tried first, from three down (ST-BW-6); one only once the bar
    // found two tight too wide.
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 190, more: 104 })).toEqual({ slots: 3, tight: true });
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 190, more: 104, tightFailed: true })).toEqual({ slots: 1, tight: false });
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 150, more: 104, tightFailed: true })).toEqual({ slots: 1, tight: true });
    // Even when every tab would fit, a phone shows three plus «المزيد».
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 2000, more: 104 }).slots).toBe(3);
  });

  it('keeps the open section on screen: it takes the last visible slot, measured at its own width (ST-UI-10)', () => {
    const widths = [70, 80, 120, 60, 200, 60];
    // Open is the fifth (200 px): beside 70 + 80 and «المزيد» it needs 70+80+200 + 2 gaps + 10 + 104 = 472.
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 480, more: 104, open: 4 })).toEqual({ slots: 3, tight: false });
    // Without room for three, two: 70 + the open 200 + 1 gap + 10 + 104 = 388.
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 400, more: 104, open: 4 })).toEqual({ slots: 2, tight: false });
    expect(phoneShown(['a', 'b', 'c', 'd', 'e', 'f'], 3, 4)).toEqual(['a', 'b', 'e']);
    expect(phoneShown(['a', 'b', 'c', 'd', 'e', 'f'], 2, 4)).toEqual(['a', 'e']);
    expect(phoneShown(['a', 'b', 'c', 'd', 'e', 'f'], 3, 1)).toEqual(['a', 'b', 'c']);
    expect(phoneShown(['a', 'b', 'c', 'd'], 3, -1)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the first section beside a long open one on a 360 px phone: two tight slots before one (ST-BW-6)', () => {
    // Sales at 360: «عملي» 64, … «التحصيل» 100 (open, the 7th); the bar has 290 px and «المزيد» takes 104.
    const widths = [64, 90, 80, 70, 76, 84, 100, 96, 120];
    // 64 + 100 + 1 gap + 10 = 178, + 104 = 282 fits: two natural slots.
    expect(phoneFit({ widths, gap: 4, chrome: 10, room: 290, more: 104, open: 6 })).toEqual({ slots: 2, tight: false });
    // At 250 px they do not fit at 16 px: the tight style, starting at three; when the bar finds those too wide it
    // steps to two, «عملي» and «التحصيل», never «التحصيل» alone.
    const fit = phoneFit({ widths, gap: 4, chrome: 10, room: 250, more: 104, open: 6 });
    expect(fit).toEqual({ slots: 3, tight: true });
    const names = ['عملي', 'العملاء', 'المتابعات', 'واتساب', 'الصفقات', 'الوسطاء', 'التحصيل', 'التقارير', 'حقيبة المبيعات'];
    expect(phoneShown(names, fit.slots, 6)).toEqual(['عملي', 'العملاء', 'التحصيل']);
    expect(phoneShown(names, 2, 6)).toEqual(['عملي', 'التحصيل']);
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

describe('WorkspaceSectionBar with the open section as a picker (P13.F2, choice B of 14 Dec 2026)', () => {
  const Icon = () => <svg data-icon="" />;
  const sections: WorkspaceTab[] = [
    { key: 'home', label: 'الرئيسية', href: '/m', icon: Icon },
    { key: 'studio', label: 'الاستوديو', href: '/m/content', icon: Icon },
    { key: 'social', label: 'السوشال', href: '/m/calendar', icon: Icon },
  ];
  const places: WorkspaceTab[] = ['content', 'studio', 'designer', 'brochures'].map((key) => ({ key, label: `مكان ${key}`, href: `/m/${key}` }));
  const section = { label: 'أقسام التسويق', tabs: sections, active: 'studio' };

  it('draws the open section as a named picker at the start of the one row, its places after it', () => {
    const html = at('/m/designer', <WorkspaceSectionBar label="الاستوديو" tabs={places} active="designer" section={section} />);
    const picker = html.indexOf('class="shell-tabs__section');
    expect(picker).toBeGreaterThan(-1);
    expect(picker).toBeLessThan(html.indexOf('<nav'));
    expect(html).toContain('aria-label="أقسام التسويق: الاستوديو"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('<span class="shell-tabs__section-name">الاستوديو</span>');
    // The places are the bar's tabs, measured for the one row; the open place is the only current one.
    expect(count(html, /class="shell-tabs__tab/g)).toBe(4);
    expect(html).toContain('href="/m/designer" aria-current="page"');
    expect(count(html, /aria-current="page"/g)).toBe(1);
    expect(html).toContain('<nav class="shell-tabs__nav" aria-label="الاستوديو">');
  });

  it('names a section with no open one plainly, and keeps the icon class only for a section that has one', () => {
    const none = at('/m', <WorkspaceSectionBar label="x" tabs={places} active={undefined} section={{ ...section, active: undefined }} />);
    expect(none).toContain('aria-label="أقسام التسويق: الأقسام"');
    expect(none).not.toContain('shell-tabs__section--icon');
    expect(at('/m', <WorkspaceSectionBar label="x" tabs={places} active={undefined} section={section} />)).toContain('shell-tabs__section--icon');
  });

  it('is drawn the same on a phone: the picker first, then the places with «المزيد» (P6.1)', () => {
    screen(true);
    const html = at('/m/designer', <WorkspaceSectionBar label="الاستوديو" tabs={places} active="designer" section={section} />);
    expect(html).toContain('shell-tabs--phone');
    expect(html.indexOf('shell-tabs__section')).toBeLessThan(html.indexOf('<nav'));
    expect(html).toContain('shell-tabs__more');
  });

  it('passes through the frame, which still titles the open place', () => {
    const html = at('/m/designer', <WorkspaceFrame label="الاستوديو" tabs={places} active="designer" section={section}><p>body</p></WorkspaceFrame>);
    expect(html).toContain('aria-label="أقسام التسويق: الاستوديو"');
    expect(count(html, /<h1/g)).toBe(1);
    expect(html).toContain('مكان designer');
  });

  it('draws no picker without a section, as before', () => {
    expect(at('/sales-workspace/clients', <WorkspaceSectionBar label="أقسام المبيعات" tabs={tabs} active="clients" />)).not.toContain('shell-tabs__section');
  });
});

describe('A section heading under the frame (DB-UI-1)', () => {
  const pmTabs: WorkspaceTab[] = [{ key: 'today', label: 'اليوم', href: '/property-management/today' }];
  const headings = [
    ['Property management', <PmHeading key="pm" eyebrow="إدارة الأملاك" title="اليوم" text="سطر الوصف" onReload={() => undefined} />],
    ['HR', <HrHeading key="hr" title="اليوم" text="سطر الوصف" onReload={() => undefined} />],
    ['Legal', <LegalHeading key="legal" eyebrow="الشؤون القانونية" title="اليوم" text="سطر الوصف" onReload={() => undefined} />],
    ['Finance', <FinanceHeading key="finance" eyebrow="المالية" title="اليوم" text="سطر الوصف" onReload={() => undefined} />],
  ] as const;

  it.each(headings)('%s: keeps only its line and «تحديث» when the frame draws the title', (_name, heading) => {
    const html = at('/property-management/today', <WorkspaceFrame label="أقسام" tabs={pmTabs} active="today">{heading}</WorkspaceFrame>);
    expect(count(html, /<h1/g)).toBe(1);
    expect(count(html, /<h2/g)).toBe(0);
    expect(html).not.toContain('app-eyebrow');
    expect(html).toContain('سطر الوصف');
    expect(html).toContain('تحديث');
    expect(html).toContain('standard-button--quiet');
  });

  it.each(headings)('%s: keeps its title where the section draws its own (title own) or outside the frame', (_name, heading) => {
    const own = at('/property-management/today', <WorkspaceFrame label="أقسام" tabs={pmTabs} active="today" title="own">{heading}</WorkspaceFrame>);
    // Legal uses the shared PageTop h1; the retained legacy heading helpers use h2.
    const level = _name === 'Legal' ? 1 : 2;
    expect(count(own, new RegExp(`<h${level}\\b`, 'g'))).toBe(1);
    expect(count(own, /<h[12]\b/g)).toBe(1);
    const outside = at('/x', heading);
    expect(count(outside, new RegExp(`<h${level}\\b`, 'g'))).toBe(1);
    expect(count(outside, /<h[12]\b/g)).toBe(1);
  });

  it('tells only the sections whose title it draws', () => {
    const Probe = () => <i data-framed={String(useFrameDrawsTitle())} />;
    expect(at('/p', <WorkspaceFrame label="أقسام" tabs={pmTabs} active="today"><Probe /></WorkspaceFrame>)).toContain('data-framed="true"');
    expect(at('/p', <WorkspaceFrame label="أقسام" tabs={pmTabs} active="today" title="hidden"><Probe /></WorkspaceFrame>)).toContain('data-framed="false"');
    expect(at('/p', <WorkspaceFrame label="أقسام" tabs={pmTabs} active={undefined}><Probe /></WorkspaceFrame>)).toContain('data-framed="false"');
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
    const tools = html.slice(html.indexOf('shell-bar__tools'), html.indexOf('</header>'));
    // The two icons, after the raised notice (below): the mocked line notice is the tools' third button.
    expect(count(tools, /<button/g)).toBe(3);
    expect(tools).toContain('data-part="bell"');
    expect(tools).toContain('aria-label="الحساب واللغة"');
    expect(tools).not.toContain('تسجيل الخروج');
    expect(html).toContain('aria-label="فتح القائمة"');
    expect(count(html, /<h1/g)).toBe(0);
    // P13 (8 Dec 2026): the bar is one row, so a raised notice sits in it, before the two icons. It used to be a strip
    // of its own under the bar, which made the bar two rows on a phone.
    expect(html).not.toContain('shell-bar__notices');
    expect(tools.indexOf('data-part="line"')).toBeGreaterThan(-1);
    expect(tools.indexOf('data-part="line"')).toBeLessThan(tools.indexOf('data-part="bell"'));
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

  it('draws no "Edit Record" h1 on a record page: the breadcrumb names the model (DB-UI-2)', () => {
    state.value.models = [{ name: 'units', label_ar: 'الوحدات', label_en: 'Units' }];
    try {
      const html = at('/model/units/9', <Header onMenuClick={() => undefined} />);
      expect(count(html, /<h1/g)).toBe(0);
      expect(html).toContain('shell-bar__breadcrumb');
      expect(html).toContain('href="/model/units"');
      expect(html).not.toMatch(/records\.edit_record|records\.new_record/);
      screen(true);
      const phone = at('/model/followups/1', <Header onMenuClick={() => undefined} />);
      expect(phone).toContain('class="shell-bar__back"');
      expect(phone).not.toContain('فتح القائمة');
      expect(count(phone, /<h1/g)).toBe(0);
    } finally {
      state.value.models = [];
    }
  });

  it('shows back on a computer too when it goes somewhere other than the trail\'s parent (D1-BW-3)', () => {
    // The page's back (mocked) goes to the clients list: from a follow-up that is off the trail (Sales › My Work) …
    const followup = at('/model/followups/1', <Header onMenuClick={() => undefined} />);
    expect(followup).toContain('class="shell-bar__back" href="/sales-workspace/clients" aria-label="رجوع إلى العملاء" title="رجوع إلى العملاء"');
    // Short on a computer, so the row stays one line with wide fonts; the full name is its accessible name and tooltip.
    expect(followup).toMatch(/shell-bar__back[^>]*>[^]*?<span>رجوع<\/span><\/a>/);
    expect(followup).toContain('shell-bar__breadcrumb');
    // … but on a client page it is the trail's parent, so the breadcrumb alone carries it.
    expect(at('/model/clients/42', <Header onMenuClick={() => undefined} />)).not.toContain('shell-bar__back');
  });

  it('sends the parent crumb exactly where back goes, query included (DF-BW-1)', () => {
    returnTarget.value = '/sales-workspace/work-queue?work-view=all';
    try {
      const html = at('/model/followups/1', <Header onMenuClick={() => undefined} />);
      expect(html).toContain('<a href="/sales-workspace/work-queue?work-view=all">عملي</a>');
      // The same place: no second back beside the breadcrumb.
      expect(html).not.toContain('shell-bar__back');
    } finally {
      returnTarget.value = '/sales-workspace/clients';
    }
  });

  it('adds no computer back on the client page, which draws its own (DF-RV-1)', () => {
    returnTarget.value = '/model/followups/9';
    try {
      expect(at('/model/clients/42', <Header onMenuClick={() => undefined} />)).not.toContain('shell-bar__back');
    } finally {
      returnTarget.value = '/sales-workspace/clients';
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
