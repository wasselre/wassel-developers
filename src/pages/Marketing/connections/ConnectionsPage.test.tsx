import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@/lib/socialConnections';

const state = vi.hoisted(() => ({ canManage: true, rows: [] as Connection[], picker: false, google: false, erase: true, paidAds: true, language: 'ar' as 'ar' | 'en' }));
type EraseProps = { connection: { id: string }; accountsUnder: { display_name: string }[]; onErased: (code: string) => void; onGone: () => void };
const erase = vi.hoisted(() => ({ props: [] as EraseProps[] }));
vi.mock('@/components/platformData/EraseConnectionData', async importOriginal => ({
  ...await importOriginal<typeof import('@/components/platformData/EraseConnectionData')>(),
  default: (props: EraseProps) => { erase.props.push(props); return `ERASE:${props.connection.id}`; },
}));
vi.mock('./client', async importOriginal => ({
  ...await importOriginal<typeof import('./client')>(),
  listConnections: vi.fn(async () => state.rows), startConnection: vi.fn(), disconnectConnection: vi.fn(), readdGoogleAdsAccount: vi.fn(), unmarkGoogleAdsAccount: vi.fn(),
  listMetaAdAccounts: vi.fn(async () => ({ accounts: [], identities: [], managedPresent: false, blockers: [{ name: 'Launch campaign', state: 'active' }] })),
}));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'marketing.connections_manage' ? state.canManage : true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/connect/start' || (state.erase && path === '/api/connect/erase') || (state.picker && path === '/api/connect/ad-accounts') || (state.google && path === '/api/connect/google-ads-account') }));
vi.mock('@/lib/modules/useModules', () => ({ useModules: () => ({ modules: [], on: (key: string) => key !== 'paid_ads' || state.paidAds, loading: false, error: false }) }));
/** The setting that holds Meta's parts open while Meta reviews the app (metaReview.ts): as it is today, unless a test turns it off. */
const review = vi.hoisted(() => ({ open: true }));
vi.mock('./metaReview', () => ({ get KEEP_META_OPEN() { return review.open; } }));
const choice = vi.hoisted(() => ({ offered: undefined as undefined | ((offered: boolean) => void) }));
vi.mock('./GoogleAdsAccountChoice', () => ({ default: ({ onSignInOffered }: { onSignInOffered?: (offered: boolean) => void }) => { choice.offered = onSignInOffered; return <section aria-label="Google Ads account choice">GOOGLE-ADS-ACCOUNT-CHOICE</section>; } }));
vi.mock('./MetaAdAccountPicker', async () => {
  const { useEffect } = await import('react');
  return { default: ({ onSummary }: { onSummary?: (summary: { needsChoice: boolean; needsReconnect: boolean }) => void }) => {
    useEffect(() => { onSummary?.({ needsChoice: true, needsReconnect: true }); }, [onSummary]);
    return <section aria-label="Meta ad account picker">META-AD-ACCOUNT-PICKER</section>;
  } };
});
vi.mock('@/lib/isolation/socialConnect', () => ({ socialConnectPlatformEnabled: (key: string) => key === 'meta' || key === 'tiktok' || key === 'google_ads' || key === 'x' }));
vi.mock('@/lib/metaConnection/client', () => ({ loadMetaConnection: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (value: { language: string; users: unknown[] }) => T) => select({ language: state.language, users: [{ id: 'user-1', auth_uid: '00000000-0000-4000-8000-000000000010', name_ar: 'سارة', name_en: 'Sara' }] }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('@/components/ui/ConfirmModal', () => ({ default: ({ open, message }: { open: boolean; message: unknown }) => open ? message : null }));
import ConnectionsPage, { GOOGLE_READD_SESSION_KEY } from './ConnectionsPage';
import { PlatformCard } from './PlatformCard';
import { startConnection } from './client';

function row(id: string, platform: Connection['platform'], health: Connection['health']): Connection {
  return {
    id, platform, account_kind: 'profile', external_id: id, display_name: `Account ${id}`, scopes: [], token_expires_at: null, health, health_detail: null,
    mode: 'wassel_managed', parent_external_id: null, connected_by: null, last_checked_at: null, created_at: '2026-11-11T10:00:00Z', updated_at: '2026-11-11T10:00:00Z',
  };
}

type Node = { children: Array<Node | string> };
const textOf = (node: Node | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');

let search = '';
function Spy() { search = useLocation().search; return null; }

async function render(path = '/m/connections') {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter initialEntries={[path]}><ConnectionsPage /><Spy /></MemoryRouter>); });
  return { renderer, json: () => JSON.stringify(renderer.toJSON()) };
}

/** One platform's card with what its Details opens, which is drawn beside the card. Opens them first, as a person would. */
async function card(renderer: ReactTestRenderer, key: string, open = true) {
  const find = () => renderer.root.find(node => node.type === PlatformCard && node.props.platform === key);
  if (open && find().props.details?.open === false) await act(async () => { toggle(find()).props.onClick(); });
  return find();
}
const toggle = (found: ReactTestRenderer['root']) => found.find(node => node.type === 'button' && typeof node.props['aria-expanded'] === 'boolean');

describe('Connections page', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    review.open = true;
    state.canManage = true;
    state.rows = [];
    state.picker = false;
    state.google = false;
    state.erase = true;
    state.paidAds = true;
    state.language = 'ar';
  });

  it('keeps revoked accounts out of the list and count, in a quiet group without Disconnect', async () => {
    state.canManage = true;
    state.rows = [row('live', 'tiktok', 'connected'), row('old', 'tiktok', 'revoked')];
    const f = await render();
    const tiktok = await card(f.renderer, 'tiktok');
    const text = textOf(tiktok as unknown as Node);
    expect(JSON.stringify(f.renderer.toJSON())).toContain('حساب واحد');
    expect(text).toContain('فُصلت سابقاً');
    const disconnects = tiktok.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('فصل الحساب'));
    expect(disconnects).toHaveLength(1);
    const earlier = tiktok.find(node => node.type === 'ul' && node.props['aria-label'] === 'حسابات فُصلت سابقاً');
    expect(earlier.findAll(node => node.type === 'li')).toHaveLength(1);
    expect(earlier.findAll(node => node.type === 'button')).toHaveLength(0);
    await act(async () => { f.renderer.unmount(); });
  });

  it('puts available platforms first and labels unavailable platforms without an approval promise (UI-2, UI-3)', async () => {
    state.canManage = true;
    state.rows = [];
    const f = await render();
    const cards = f.renderer.root.findAll(node => node.type === 'article' && typeof node.props['aria-labelledby'] === 'string');
    expect(cards.map(card => card.props['aria-labelledby'])).toEqual([
      'connection-meta', 'connection-tiktok', 'connection-x', 'connection-google_ads', 'connection-snapchat', 'connection-linkedin',
    ]);
    const snapchat = cards.find(card => card.props['aria-labelledby'] === 'connection-snapchat')!;
    const text = textOf(snapchat as unknown as Node);
    expect(text).toContain('غير متاح بعد');
    expect(text).toContain('ستفعّله وصل عندما يصبح جاهزاً.');
    expect(text).not.toContain('بانتظار موافقة المنصة');
    expect(text).not.toContain('لا حسابات');
    await act(async () => { f.renderer.unmount(); });
  });

  it('explains the 30-day record retention before disconnect and under disconnected client accounts', async () => {
    state.canManage = true;
    state.rows = [{ ...row('live', 'tiktok', 'connected'), mode: 'client_owned' }, { ...row('old', 'tiktok', 'revoked'), mode: 'client_owned' }];
    const f = await render();
    const tiktok = await card(f.renderer, 'tiktok');
    const disconnect = tiktok.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('فصل الحساب'))[0]!;
    await act(async () => { disconnect.props.onClick(); });
    const text = textOf(f.renderer.root as unknown as Node);
    expect(text).toContain('يُحذف سجل الحساب من وصل نهائياً خلال 30 يوماً من الفصل.');
    expect(text).toContain('يُحذف سجل الحساب المفصول من هنا خلال 30 يوماً.');
    await act(async () => { f.renderer.unmount(); });
  });

  it('shows neither 30-day retention line for Wassel-managed accounts', async () => {
    state.canManage = true;
    state.rows = [row('live', 'tiktok', 'connected'), row('old', 'tiktok', 'revoked')];
    const f = await render();
    const tiktok = await card(f.renderer, 'tiktok');
    const disconnect = tiktok.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('فصل الحساب'))[0]!;
    await act(async () => { disconnect.props.onClick(); });
    const text = textOf(f.renderer.root as unknown as Node);
    expect(text).not.toContain('يُحذف سجل الحساب من وصل نهائياً خلال 30 يوماً من الفصل.');
    expect(text).not.toContain('يُحذف سجل الحساب المفصول من هنا خلال 30 يوماً.');
    await act(async () => { f.renderer.unmount(); });
  });

  it('offers only one main Connect button and reads the platform answer once', async () => {
    state.canManage = true;
    state.rows = [];
    const f = await render('/m/connections?connected=tiktok');
    const connects = f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).trim() === 'ربط الحساب');
    expect(connects.length).toBe(4);
    expect(connects.filter(node => node.props['data-tone'] === 'main')).toHaveLength(1);
    expect(f.json()).toContain('اكتمل ربط تيك توك');
    // Screen readers hear which platform each Connect button is for.
    expect(connects.map(node => node.props['aria-label'])).toEqual(expect.arrayContaining(['ربط الحساب في ميتا', 'ربط الحساب في تيك توك']));
    expect(search).toBe('');
    await act(async () => { f.renderer.unmount(); });
  });

  it('tells people without the permission who can connect', async () => {
    state.canManage = false;
    state.rows = [];
    const f = await render();
    expect(f.json()).toContain('«إدارة الحسابات المتصلة»');
    expect(f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).trim() === 'ربط الحساب')).toHaveLength(0);
    await act(async () => { f.renderer.unmount(); });
  });

  it.each([
    ['en', 'Connect Google Ads account', 'encrypted access credentials', 'Privacy policy for Google Ads data'],
    ['ar', 'ربط الحساب في إعلانات جوجل', 'رموز الوصول المشفّرة', 'سياسة الخصوصية لبيانات Google Ads'],
  ] as const)('describes Google Ads data use before consent in %s', async (language, action, copy, linkText) => {
    state.language = language;
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const notice = google.findByProps({ id: 'google-ads-data-use' });
    const connect = google.find(node => node.type === 'button' && node.props['aria-label'] === action);
    const privacy = google.findByType('a');
    expect(textOf(notice as unknown as Node)).toContain(copy);
    expect(connect.props['aria-describedby']).toBe(notice.props.id);
    expect(privacy.props.href).toBe('https://wassel.re/privacy');
    expect(textOf(privacy as unknown as Node)).toBe(linkText);
    await act(async () => { f.renderer.unmount(); });
  });

  it('explains plan refusals from the connect callback in plain words', async () => {
    state.canManage = true;
    state.rows = [];
    const plan = await render('/m/connections?error=module_not_in_plan');
    expect(plan.json()).toContain('ليس ضمن باقة شركتك');
    expect(plan.json()).not.toContain('module_not_in_plan');
    await act(async () => { plan.renderer.unmount(); });
    const unknown = await render('/m/connections?error=module_state_unavailable');
    expect(unknown.json()).toContain('تعذر التحقق من باقة شركتك الآن');
    await act(async () => { unknown.renderer.unmount(); });
  });

  it.each([
    ['not_configured', 'إعدادات ربط الحسابات غير مكتملة'],
    ['module_not_in_plan', 'ليس ضمن باقة شركتك'],
    ['unexpected_server_code', 'تعذر بدء الربط. لم يتغير أي حساب'],
  ])('explains Connect start failure %s in plain words (UI-4)', async (code, words) => {
    state.canManage = true;
    state.rows = [];
    const { startConnection } = await import('./client');
    const start = vi.mocked(startConnection);
    start.mockRejectedValueOnce(new Error(code));
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    const f = await render();
    try {
      const meta = await card(f.renderer, 'meta');
      const button = meta.findAll(node => node.type === 'button' && textOf(node as unknown as Node).trim() === 'ربط الحساب')[0]!;
      await act(async () => { button.props.onClick(); });
      expect(start).toHaveBeenCalledWith('meta');
      expect(assign).not.toHaveBeenCalled();
      expect(f.json()).toContain(words);
      expect(f.json()).not.toContain(code);
    } finally {
      await act(async () => { f.renderer.unmount(); });
      vi.unstubAllGlobals();
      start.mockReset();
    }
  });

  it('shows the Meta ad-account picker only with its service on and a stored client Meta login', async () => {
    state.canManage = true;
    const login: Connection = { ...row('login', 'meta', 'connected'), account_kind: 'business', mode: 'client_owned' };
    state.rows = [login];
    state.picker = false;
    let f = await render();
    expect(f.json()).not.toContain('META-AD-ACCOUNT-PICKER');
    await act(async () => { f.renderer.unmount(); });
    state.picker = true;
    f = await render();
    expect(f.json()).toContain('META-AD-ACCOUNT-PICKER');
    await act(async () => { f.renderer.unmount(); });
    state.rows = [{ ...login, health: 'revoked' }];
    f = await render();
    expect(f.json()).not.toContain('META-AD-ACCOUNT-PICKER');
    await act(async () => { f.renderer.unmount(); });
    state.picker = false;
  });

  it('after a Meta login with nothing chosen, points to the picker and keeps Reconnect on the Meta card', async () => {
    state.canManage = true;
    state.picker = true;
    const login: Connection = { ...row('login', 'meta', 'connected'), account_kind: 'business', mode: 'client_owned', health_detail: 'Ad accounts could not be read. Reconnect to list them again.' };
    state.rows = [login];
    const f = await render('/m/connections?connected=meta');
    const text = f.json();
    expect(text).toContain('اختر الآن حساب الإعلانات');
    expect(text).toContain('تعذر قراءة حسابات الإعلانات من Meta');
    const meta = await card(f.renderer, 'meta');
    expect(meta.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة الربط'))).toHaveLength(1);
    await act(async () => { f.renderer.unmount(); });
    state.picker = false;
  });

  it('warns before disconnecting a Meta login that its campaigns keep spending in Meta (BW-11)', async () => {
    state.canManage = true;
    state.picker = true;
    state.rows = [{ ...row('login', 'meta', 'connected'), account_kind: 'business', mode: 'client_owned' }];
    const f = await render();
    const meta = await card(f.renderer, 'meta');
    const disconnect = meta.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('فصل الحساب'))[0]!;
    await act(async () => { disconnect.props.onClick(); });
    await act(async () => { await Promise.resolve(); });
    const text = f.json();
    expect(text).toContain('ستبقى تعمل وتصرف في Meta');
    expect(text).toContain('Launch campaign');
    await act(async () => { f.renderer.unmount(); });
    state.picker = false;
  });

  it.each([
    ['no_accessible_customers', 'لا يفتح تسجيل الدخول هذا في Google أي حساب Google Ads، فلم يُحفظ شيء'],
    ['account_discovery_failed', 'تعذر قراءة الحسابات من المنصة، فلم يُحفظ شيء'],
    ['x_profile_failed', 'تعذر قراءة ملفك في X، فلم يُحفظ شيء'],
    ['tiktok_profile_failed', 'تعذر قراءة ملفك في TikTok، فلم يُحفظ شيء'],
  ])('says plainly what happened for %s, without the code', async (code, words) => {
    state.canManage = true;
    state.rows = [];
    const f = await render(`/m/connections?error=${code}`);
    expect(f.json()).toContain(words);
    expect(f.json()).not.toContain(code);
    await act(async () => { f.renderer.unmount(); });
  });

  it('shows a Google login whose token expired as connected, and folds its customers after five', async () => {
    state.canManage = true;
    const login: Connection = { ...row('login', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned', token_expires_at: '2020-01-01T00:00:00Z', display_name: 'Google login' };
    const customers = Array.from({ length: 6 }, (_, index): Connection => ({ ...row(`c${index}`, 'google_ads', 'connected'), account_kind: 'customer', mode: 'client_owned', parent_external_id: 'login' }));
    state.rows = [login, ...customers];
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const text = textOf(google as unknown as Node);
    expect(text).toContain('متصل');
    expect(text).not.toContain('يحتاج إعادة ربط');
    expect(google.findAll(node => node.type === 'li')).toHaveLength(5);
    const more = google.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('عرض كل الحسابات'));
    expect(more).toHaveLength(1);
    await act(async () => { more[0]!.props.onClick(); });
    expect(google.findAll(node => node.type === 'li')).toHaveLength(7);
    await act(async () => { f.renderer.unmount(); });
  });

  it('names an X account a profile («الحساب»)', async () => {
    state.canManage = true;
    state.rows = [{ ...row('x1', 'x', 'connected'), display_name: '@DocumentedUser', mode: 'client_owned' }];
    const f = await render();
    const x = await card(f.renderer, 'x');
    expect(textOf(x as unknown as Node)).toContain('الحساب');
    expect(textOf(x as unknown as Node)).not.toContain('الملف التجاري');
    await act(async () => { f.renderer.unmount(); });
  });

  it('shows the Google Ads account choice only with its service on and a stored client Google login', async () => {
    state.canManage = true;
    const login: Connection = { ...row('login', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned' };
    state.rows = [login];
    state.google = false;
    let f = await render();
    expect(f.json()).not.toContain('GOOGLE-ADS-ACCOUNT-CHOICE');
    await act(async () => { f.renderer.unmount(); });
    state.google = true;
    f = await render();
    expect(f.json()).toContain('GOOGLE-ADS-ACCOUNT-CHOICE');
    await act(async () => { f.renderer.unmount(); });
    state.rows = [{ ...login, health: 'revoked' }];
    f = await render();
    expect(f.json()).not.toContain('GOOGLE-ADS-ACCOUNT-CHOICE');
    await act(async () => { f.renderer.unmount(); });
    state.google = false;
  });

  it('renders exactly one Meta picker and one Google choice with both logins stored, including after a re-render (UI-1)', async () => {
    state.canManage = true;
    state.picker = true;
    state.google = true;
    state.rows = [
      { ...row('meta-login', 'meta', 'connected'), account_kind: 'business', mode: 'client_owned' },
      { ...row('google-login', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned' },
    ];
    const f = await render();
    const count = (label: string) => f.renderer.root.findAll(node => node.type === 'section' && node.props['aria-label'] === label);
    expect(count('Meta ad account picker')).toHaveLength(1);
    expect(count('Google Ads account choice')).toHaveLength(1);
    await act(async () => {
      f.renderer.update(<MemoryRouter initialEntries={['/m/connections']}><ConnectionsPage /><Spy /></MemoryRouter>);
    });
    expect(count('Meta ad account picker')).toHaveLength(1);
    expect(count('Google Ads account choice')).toHaveLength(1);
    await act(async () => { f.renderer.unmount(); });
    state.picker = false;
    state.google = false;
  });

  it('shows the Google card as needing reconnect when Google refused the sign-in renewal, with Reconnect (UI-4)', async () => {
    state.canManage = true;
    state.google = true;
    const login: Connection = { ...row('login', 'google_ads', 'needs_reconnect'), account_kind: 'login', mode: 'client_owned', health_detail: 'Consent was revoked or has expired. Reconnect to keep using this account.' };
    const customer: Connection = { ...row('c1', 'google_ads', 'connected'), account_kind: 'customer', mode: 'client_owned', parent_external_id: 'login' };
    state.rows = [login, customer];
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const text = textOf(google as unknown as Node);
    expect(text).toContain('يحتاج إعادة ربط');
    expect(text).toContain('سُحبت الموافقة على الوصول');
    expect(google.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة الربط'))).toHaveLength(1);
    expect(f.json()).toContain('GOOGLE-ADS-ACCOUNT-CHOICE');
    await act(async () => { f.renderer.unmount(); });
    state.google = false;
  });

  it('names the team member who connected a Google sign-in (N1)', async () => {
    state.canManage = true;
    state.rows = [{ ...row('login', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned', connected_by: '00000000-0000-4000-8000-000000000010' },
      { ...row('other', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned', connected_by: '00000000-0000-4000-8000-000000000099' }];
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const text = textOf(google as unknown as Node);
    expect(text).toContain('ربطه: سارة');
    expect(text.match(/ربطه:/g)).toHaveLength(1);
    await act(async () => { f.renderer.unmount(); });
  });

  it('offers Delete stored data on each live and earlier-disconnected account, naming the accounts under it (B12)', async () => {
    state.canManage = true;
    erase.props = [];
    const page = { ...row('page', 'meta', 'connected'), account_kind: 'page', mode: 'client_owned' } as Connection;
    const instagram = { ...row('ig', 'instagram', 'connected'), account_kind: 'ig_account', mode: 'client_owned', parent_external_id: 'page', display_name: 'IG account' } as Connection;
    state.rows = [page, instagram, { ...row('old', 'tiktok', 'revoked'), mode: 'client_owned' }];
    const f = await render();
    await card(f.renderer, 'meta');
    expect(f.json()).toContain('ERASE:page');
    await card(f.renderer, 'tiktok');
    expect(f.json()).toContain('ERASE:old');
    const forPage = erase.props.filter(props => props.connection.id === 'page').at(-1)!;
    expect(forPage.accountsUnder.map(account => account.display_name)).toEqual(['IG account']);
    await act(async () => { f.renderer.unmount(); });
  });

  it('hides Delete stored data from people who cannot manage connections', async () => {
    state.canManage = false;
    erase.props = [];
    state.rows = [row('live', 'tiktok', 'connected')];
    const f = await render();
    await card(f.renderer, 'tiktok');
    expect(f.json()).not.toContain('ERASE:');
    await act(async () => { f.renderer.unmount(); });
    state.canManage = true;
  });

  it('after an erase shows the lasting confirmation code and reloads; an account already gone says so', async () => {
    state.canManage = true;
    erase.props = [];
    state.rows = [{ ...row('live', 'tiktok', 'connected'), mode: 'client_owned', display_name: 'Shop TikTok' }];
    const { listConnections } = await import('./client');
    const f = await render();
    const calls = vi.mocked(listConnections).mock.calls.length;
    await card(f.renderer, 'tiktok');
    await act(async () => { erase.props.at(-1)!.onErased('ABCD1234EFGH5678IJKL'); });
    expect(f.json()).toContain('ABCD 1234 EFGH 5678 IJKL');
    expect(f.json()).toContain('Shop TikTok');
    expect(vi.mocked(listConnections).mock.calls.length).toBeGreaterThan(calls);
    await act(async () => { erase.props.at(-1)!.onGone(); });
    const text = f.json();
    expect(text).not.toContain('ABCD 1234');
    expect(text).toContain('لم تعد بيانات هذا الحساب محفوظة');
    await act(async () => { f.renderer.unmount(); });
  });

  it('never offers Delete stored data on a set that includes a Wassel-managed account (UI-3, BW-3)', async () => {
    state.canManage = true;
    const page = { ...row('page', 'meta', 'connected'), account_kind: 'page', mode: 'client_owned' } as Connection;
    const managedChild = { ...row('ig', 'instagram', 'connected'), account_kind: 'ig_account', parent_external_id: 'page' } as Connection;
    state.rows = [page, managedChild, row('managed', 'tiktok', 'connected')];
    const f = await render();
    for (const key of ['meta', 'tiktok']) {
      await card(f.renderer, key);
      expect(f.json()).not.toContain('ERASE:');
    }
    await act(async () => { f.renderer.unmount(); });
  });

  it('still offers Delete stored data when the platform is switched off (BW-1)', async () => {
    state.canManage = true;
    state.rows = [{ ...row('li', 'linkedin', 'connected'), account_kind: 'organization', mode: 'client_owned' }];
    const f = await render();
    await card(f.renderer, 'linkedin');
    const text = f.json();
    expect(text).toContain('ERASE:li');
    expect(text).not.toContain('فصل الحساب');
    await act(async () => { f.renderer.unmount(); });
  });

  it('lays out no erase row at all while erasing is switched off', async () => {
    state.canManage = true;
    state.erase = false;
    state.rows = [{ ...row('li', 'linkedin', 'connected'), account_kind: 'organization', mode: 'client_owned' }];
    const f = await render();
    const linkedin = await card(f.renderer, 'linkedin');
    const item = linkedin.findByType('li');
    expect(item.findAll(node => node.type === 'div' && String(node.props.className ?? '').includes('connections-row__action'))).toHaveLength(0);
    expect(f.json()).not.toContain('ERASE:');
    state.erase = true;
    await act(async () => { f.renderer.unmount(); });
  });

  it('marks one revoked Google customer for re-add, shows it busy, then starts Google sign-in', async () => {
    state.canManage = true;
    state.google = true;
    state.erase = true;
    state.rows = [{ ...row('readd', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned', parent_external_id: 'google-login' }];
    const { readdGoogleAdsAccount, startConnection } = await import('./client');
    const readd = vi.mocked(readdGoogleAdsAccount);
    const start = vi.mocked(startConnection);
    readd.mockReset();
    start.mockReset();
    const events: string[] = [];
    let finishMarking!: () => void;
    const marking = new Promise<void>(resolve => { finishMarking = resolve; });
    readd.mockImplementation(async id => { events.push(`readd:${id}`); await marking; });
    start.mockImplementation(async platform => { events.push(`connect:${platform}`); return new Promise<string>(() => {}); });
    vi.stubGlobal('window', { location: { assign: vi.fn() } });
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const addBack = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    expect(textOf(google as unknown as Node)).toContain('سننقلك إلى Google لتسجيل الدخول، ويعود الحساب إذا كان تسجيل الدخول يفتحه.');
    expect(f.json()).toContain('ERASE:readd');

    await act(async () => { addBack.props.onClick(); await Promise.resolve(); });
    expect(events).toEqual(['readd:readd']);
    expect(start).not.toHaveBeenCalled();
    expect(addBack.props['aria-busy']).toBe(true);
    finishMarking();
    for (let attempt = 0; attempt < 5 && start.mock.calls.length === 0; attempt += 1) {
      await act(async () => { await Promise.resolve(); });
    }
    expect(events).toEqual(['readd:readd', 'connect:google_ads']);
    expect(start).toHaveBeenCalledWith('google_ads');
    await act(async () => { f.renderer.unmount(); });
    vi.unstubAllGlobals();
    state.google = false;
  });

  it('gives all waiting Add-back buttons one shared reason and none on the busy button', async () => {
    state.canManage = true;
    state.google = true;
    state.rows = ['first', 'second', 'third'].map(id => ({ ...row(id, 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }));
    const { readdGoogleAdsAccount } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockReturnValue(new Promise<void>(() => {}));
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const addBacks = google.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    expect(addBacks).toHaveLength(3);
    await act(async () => { addBacks[0]!.props.onClick(); await Promise.resolve(); });
    for (const unavailable of addBacks.slice(1)) {
      expect(unavailable.props.disabled).toBe(true);
      expect(unavailable.props['aria-disabled']).toBe(true);
      expect(unavailable.props['aria-describedby']).toBe('readd-wait-google_ads');
    }
    expect(addBacks[0]!.props['aria-describedby']).toBeUndefined();
    const reasons = google.findAll(node => node.type === 'p' && textOf(node as unknown as Node) === 'انتظر حتى ينتهي الإجراء الجاري.');
    expect(reasons).toHaveLength(1);
    expect(reasons[0]!.props.id).toBe('readd-wait-google_ads');
    await act(async () => { f.renderer.unmount(); });
    state.google = false;
  });

  it('shows a plain failure when marking a customer for re-add cannot reach the server', async () => {
    state.canManage = true;
    state.google = true;
    state.rows = [{ ...row('readd-failure', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }];
    const { readdGoogleAdsAccount, startConnection } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockRejectedValue(new Error('network unavailable'));
    vi.mocked(startConnection).mockReset();
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const addBack = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    await act(async () => { addBack.props.onClick(); await Promise.resolve(); });
    expect(f.json()).toContain('لم يُضف الحساب: تعذر الوصول إلى الخادم. لم يتغير شيء؛ أعد المحاولة.');
    expect(startConnection).not.toHaveBeenCalled();
    expect(addBack.props['aria-busy']).not.toBe(true);
    await act(async () => { f.renderer.unmount(); });
    state.google = false;
  });

  it.each([
    { code: 'access_denied', status: 403, words: 'لا تملك صلاحية هنا. يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار.' },
    { code: 'MODULE_NOT_IN_PLAN', status: 403, words: 'الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.' },
  ])('shows the existing $code wording when re-add is refused', async ({ code, status, words }) => {
    state.canManage = true;
    state.google = true;
    state.rows = [{ ...row(`readd-${code}`, 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }];
    const { PickerRequestError, readdGoogleAdsAccount, startConnection } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockRejectedValue(new PickerRequestError(status, code));
    vi.mocked(startConnection).mockReset();
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const addBack = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    await act(async () => { addBack.props.onClick(); await Promise.resolve(); });
    expect(f.json()).toContain(words);
    expect(startConnection).not.toHaveBeenCalled();
    await act(async () => { f.renderer.unmount(); });
    state.google = false;
  });

  it('offers re-add only for an eligible Google customer with manage access and its service', async () => {
    const customer: Connection = { ...row('eligible', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' };
    const scenarios = [
      { manage: false, google: true, account: customer },
      { manage: true, google: false, account: customer },
      { manage: true, google: true, account: row('other-platform', 'tiktok', 'revoked') },
      { manage: true, google: true, account: { ...customer, id: 'managed', mode: 'wassel_managed' } as Connection },
    ];
    for (const scenario of scenarios) {
      state.canManage = scenario.manage;
      state.google = scenario.google;
      state.rows = [scenario.account];
      const f = await render();
      await card(f.renderer, scenario.account.platform);
      expect(f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'))).toHaveLength(0);
      await act(async () => { f.renderer.unmount(); });
    }
    state.canManage = true;
    state.google = false;
  });

  it.each([
    ['Comes back at the next Google sign-in.', 'يعود عند تسجيل الدخول التالي إلى Google.'],
    ['This Google login does not open this account. Sign in with a Google login that can.', 'تسجيل الدخول هذا إلى Google لا يفتح هذا الحساب. سجّل الدخول بحساب Google يفتحه.'],
  ])('renders the Arabic health detail for %s', async (detail, arabic) => {
    state.canManage = true;
    state.google = false;
    state.rows = [{ ...row('health-detail', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned', health_detail: detail }];
    const f = await render();
    expect(f.json()).toContain(arabic);
    expect(f.json()).not.toContain(detail);
    await act(async () => { f.renderer.unmount(); });
  });

  it.each([
    ['network', 0, 'network', 'لم يُضف الحساب: تعذر الوصول إلى الخادم. لم يتغير شيء؛ أعد المحاولة.', 'The account was not added back: the server could not be reached. Nothing changed; try again.'],
    ['missing', 404, 'choice_not_found', 'لم يعد ممكناً إعادة هذا الحساب. حدّث الصفحة.', 'This account can no longer be added back. Refresh the page.'],
    ['conflict', 409, 'not_connected', 'لم يعد ممكناً إعادة هذا الحساب. حدّث الصفحة.', 'This account can no longer be added back. Refresh the page.'],
    ['unavailable', 503, 'unavailable', 'الخدمة غير متاحة الآن. لم يتغير شيء؛ أعد المحاولة بعد قليل.', 'The service is unavailable right now. Nothing changed; try again shortly.'],
    ['permission', 403, 'access_denied', 'لا تملك صلاحية هنا. يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار.', 'You do not have access here. The workspace manager gives access in the roles settings.'],
    ['module', 403, 'MODULE_NOT_IN_PLAN', 'الإعلانات المدفوعة ليست ضمن باقة شركتك. تواصل مع وصل لإضافتها.', 'Paid ads are not part of your company’s plan. Contact Wassel to add them.'],
  ])('uses the $status re-add failure wording in Arabic and English', async (_name, status, code, arabic, english) => {
    const { PickerRequestError, readdGoogleAdsAccount, startConnection } = await import('./client');
    for (const language of ['ar', 'en'] as const) {
      state.language = language;
      state.google = true;
      state.rows = [{ ...row('wording', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }];
      vi.mocked(readdGoogleAdsAccount).mockReset().mockRejectedValue(new PickerRequestError(status, code));
      vi.mocked(startConnection).mockReset();
      const f = await render();
      const google = await card(f.renderer, 'google_ads');
      const button = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(language === 'ar' ? 'إعادة إضافة الحساب' : 'Add this account back'));
      await act(async () => { button.props.onClick(); await Promise.resolve(); });
      expect(f.json()).toContain(language === 'ar' ? arabic : english);
      expect(vi.mocked(startConnection)).not.toHaveBeenCalled();
      await act(async () => { f.renderer.unmount(); });
    }
  });

  it('keeps a start failure on its row, refreshes rows, and returns focus through the banner', async () => {
    state.google = true;
    const original = { ...row('start-failure', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' } as Connection;
    state.rows = [original];
    const { listConnections, readdGoogleAdsAccount, startConnection } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockResolvedValue(undefined);
    vi.mocked(startConnection).mockReset().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('window', { location: { assign: vi.fn() } });
    const f = await render();
    const before = vi.mocked(listConnections).mock.calls.length;
    vi.mocked(listConnections).mockImplementationOnce(async () => [{ ...original, health_detail: 'Comes back at the next Google sign-in.' }]);
    const google = await card(f.renderer, 'google_ads');
    const button = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    await act(async () => { button.props.onClick(); await Promise.resolve(); await Promise.resolve(); });
    const message = 'لم نتمكن من فتح Google. الحساب جاهز للعودة عند تسجيل الدخول التالي؛ أعد المحاولة.';
    expect(f.json()).toContain(message);
    expect(f.json()).not.toContain('تعذر بدء الربط. لم يتغير أي حساب');
    expect(vi.mocked(listConnections).mock.calls.length).toBe(before + 1);
    expect(f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('تسجيل الدخول إلى Google'))).toHaveLength(1);
    const banner = google.find(node => node.props.message === message && node.props.returnFocusRef);
    expect(banner.props.returnFocusRef).toHaveProperty('current');
    const refreshedButton = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('تسجيل الدخول إلى Google'));
    expect(refreshedButton.props['aria-busy']).not.toBe(true);
    expect(refreshedButton.props['aria-describedby']).toBeUndefined();
    await act(async () => { f.renderer.unmount(); });
  });

  it('stores the marked account immediately before navigation and keeps only that button busy', async () => {
    state.google = true;
    state.rows = [{ ...row('stored', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned', display_name: 'Name (123-456-7890)' }];
    const { readdGoogleAdsAccount, startConnection } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockResolvedValue(undefined);
    vi.mocked(startConnection).mockReset().mockResolvedValue('https://accounts.google.com/o/oauth2/v2/auth?state=fake');
    const events: string[] = [];
    const sessionStorage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(() => { events.push('store'); }),
      removeItem: vi.fn(),
    };
    const assign = vi.fn(() => { events.push('navigate'); });
    vi.stubGlobal('window', { sessionStorage, location: { assign } });
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const button = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    await act(async () => { button.props.onClick(); await Promise.resolve(); await Promise.resolve(); });
    expect(sessionStorage.setItem).toHaveBeenCalledWith(GOOGLE_READD_SESSION_KEY, JSON.stringify({ id: 'stored', displayName: 'Name (123-456-7890)' }));
    expect(assign).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?state=fake');
    expect(events).toEqual(['store', 'navigate']);
    expect(button.props['aria-busy']).toBe(true);
    expect(button.props['aria-disabled']).toBe(true);
    expect(button.props.disabled).toBe(false);
    expect(button.props['aria-describedby']).toBeUndefined();
    await act(async () => { f.renderer.unmount(); });
  });

  it('continues to Google when session storage is blocked', async () => {
    state.google = true;
    state.rows = [{ ...row('blocked-storage', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }];
    const { readdGoogleAdsAccount, startConnection } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockResolvedValue(undefined);
    vi.mocked(startConnection).mockReset().mockResolvedValue('https://accounts.google.com/o/oauth2/v2/auth?state=fake');
    const assign = vi.fn();
    vi.stubGlobal('window', { get sessionStorage(): never { throw new Error('blocked'); }, location: { assign } });
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const button = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    await act(async () => { button.props.onClick(); await Promise.resolve(); await Promise.resolve(); });
    expect(assign).toHaveBeenCalledOnce();
    expect(f.json()).not.toContain('standard-failure-banner');
    await act(async () => { f.renderer.unmount(); });
  });

  it.each([
    ['connected', null],
    ['revoked', 'This Google login does not open this account. Sign in with a Google login that can.'],
  ] as const)('names the marked account in the $0 callback result instead of generic success', async (health, healthDetail) => {
    const { unmarkGoogleAdsAccount } = await import('./client');
    vi.mocked(unmarkGoogleAdsAccount).mockReset().mockResolvedValue(undefined);
    for (const language of ['ar', 'en'] as const) {
      state.language = language;
      state.rows = [{ ...row('callback-account', 'google_ads', health), account_kind: 'customer', mode: 'client_owned', health_detail: healthDetail }];
      const displayName = 'Launch (123-456-7890)';
      const sessionStorage = {
        getItem: vi.fn(() => JSON.stringify({ id: 'callback-account', displayName })),
        setItem: vi.fn(), removeItem: vi.fn(),
      };
      vi.stubGlobal('window', { sessionStorage, location: { assign: vi.fn() } });
      const f = await render('/m/connections?connected=google_ads');
      const expected = health === 'connected'
        ? language === 'ar' ? `عاد الحساب ${displayName}.` : `${displayName} is back.`
        : language === 'ar'
          ? `لم يعد الحساب ${displayName}: تسجيل الدخول هذا في Google لا يفتحه. سجّل الدخول بحساب يملك الوصول.`
          : `${displayName} did not come back: this Google login cannot open it. Sign in with a login that can.`;
      const banners = f.renderer.root.findAll(node => node.type === 'p' && node.props.role === (health === 'connected' ? 'status' : 'alert'));
      const banner = banners.find(node => textOf(node as unknown as Node) === expected);
      expect(banner).toBeDefined();
      const numbers = banner!.findAll(node => node.type === 'bdi' && node.props.dir === 'ltr');
      expect(numbers).toHaveLength(1);
      expect(textOf(numbers[0] as unknown as Node)).toBe('123-456-7890');
      expect(f.json()).not.toContain(language === 'ar' ? 'اكتمل ربط Google Ads' : 'Google Ads is connected');
      expect(sessionStorage.removeItem).toHaveBeenCalledWith(GOOGLE_READD_SESSION_KEY);
      expect(unmarkGoogleAdsAccount).not.toHaveBeenCalled();
      if (health === 'revoked') {
        const google = await card(f.renderer, 'google_ads', false);
        expect(toggle(google).props['aria-expanded']).toBe(true);
      }
      await act(async () => { f.renderer.unmount(); });
      vi.unstubAllGlobals();
    }
  });

  it.each(['access_denied', 'token_exchange_failed'])('unmarks and clears stored state after %s even when unmark fails', async code => {
    state.rows = [{ ...row('failed-callback', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned', health_detail: 'Comes back at the next Google sign-in.' }];
    const { unmarkGoogleAdsAccount } = await import('./client');
    vi.mocked(unmarkGoogleAdsAccount).mockReset().mockRejectedValue(new Error('offline'));
    const sessionStorage = {
      getItem: vi.fn(() => JSON.stringify({ id: 'failed-callback', displayName: 'Failed account' })),
      setItem: vi.fn(), removeItem: vi.fn(),
    };
    vi.stubGlobal('window', { sessionStorage, location: { assign: vi.fn() } });
    const f = await render(`/m/connections?error=${code}`);
    await act(async () => { await Promise.resolve(); });
    expect(unmarkGoogleAdsAccount).toHaveBeenCalledWith('failed-callback');
    expect(sessionStorage.removeItem).toHaveBeenCalledWith(GOOGLE_READD_SESSION_KEY);
    expect(f.json()).toContain(code === 'access_denied' ? 'لم يكتمل الربط لأن الوصول رُفض' : 'تعذر تأكيد الربط مع المنصة');
    await act(async () => { f.renderer.unmount(); });
  });

  it('opens marked rows with a quiet Sign-in-with-Google button and no repeated helper', async () => {
    state.google = true;
    state.rows = [{ ...row('marked', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned', health_detail: 'Comes back at the next Google sign-in.' }];
    const f = await render();
    const google = await card(f.renderer, 'google_ads', false);
    expect(toggle(google).props['aria-expanded']).toBe(true);
    const button = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('تسجيل الدخول إلى Google'));
    expect(button.props['data-tone']).toBe('quiet');
    expect(textOf(google as unknown as Node)).not.toContain('سننقلك إلى Google لتسجيل الدخول، ويعود الحساب إذا كان تسجيل الدخول يفتحه.');
    await act(async () => { f.renderer.unmount(); });
  });

  it('requires the paid_ads module for re-add', async () => {
    state.google = true;
    state.paidAds = false;
    state.rows = [{ ...row('module-off', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }];
    const f = await render();
    await card(f.renderer, 'google_ads');
    expect(f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'))).toHaveLength(0);
    expect(f.json()).not.toContain('سننقلك إلى Google لتسجيل الدخول');
    await act(async () => { f.renderer.unmount(); });
  });

  it('shows the re-add helper once for the revoked list and quiet buttons', async () => {
    state.google = true;
    state.rows = ['one', 'two'].map(id => ({ ...row(id, 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }));
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const helper = 'سننقلك إلى Google لتسجيل الدخول، ويعود الحساب إذا كان تسجيل الدخول يفتحه.';
    expect(textOf(google as unknown as Node).split(helper)).toHaveLength(2);
    const buttons = google.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    expect(buttons.map(button => button.props['data-tone'])).toEqual(['quiet', 'quiet']);
    await act(async () => { f.renderer.unmount(); });
  });

  it('gives dashed and digit-only Google customer numbers their own left-to-right isolation', async () => {
    state.rows = [
      { ...row('dashed', 'google_ads', 'connected'), account_kind: 'customer', mode: 'client_owned', display_name: 'Name (123-456-7890)' },
      { ...row('digits', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned', display_name: '1234567890' },
    ];
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const numbers = google.findAll(node => node.type === 'bdi' && node.props.dir === 'ltr').map(node => textOf(node as unknown as Node));
    expect(numbers).toEqual(expect.arrayContaining(['123-456-7890', '1234567890']));
    await act(async () => { f.renderer.unmount(); });
  });

  it('explains where Google access remains when disconnecting a client Google login', async () => {
    state.rows = [{ ...row('google-login', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned' }];
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    const disconnect = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('فصل الحساب'));
    await act(async () => { disconnect.props.onClick(); });
    expect(f.json()).toContain('يبقى وصل ظاهراً في حسابك على Google حتى تزيله من هناك.');
    await act(async () => { f.renderer.unmount(); });
  });

  it('while Meta reviews the app, its accounts stand open beside another card’s, until the person folds them', async () => {
    state.language = 'en';
    state.rows = [{ ...row('m', 'meta', 'connected'), account_kind: 'business', mode: 'client_owned' }, row('t', 'tiktok', 'connected')];
    const f = await render();
    const found = (key: string) => card(f.renderer, key, false);
    const expanded = async () => [toggle(await found('meta')).props['aria-expanded'], toggle(await found('tiktok')).props['aria-expanded']];
    expect(await expanded()).toEqual([true, false]);
    const words = textOf(await found('meta') as unknown as Node);
    for (const word of ['Connected accounts', 'Company-owned account', 'Disconnect']) expect(words).toContain(word);
    await card(f.renderer, 'tiktok');
    expect(await expanded()).toEqual([true, true]);
    await act(async () => { toggle(await found('meta')).props.onClick(); });
    expect(await expanded()).toEqual([false, true]);
    await act(async () => { f.renderer.unmount(); });
  });

  it('after Meta approves: opens one card’s details at a time, and leaves them open after the list reloads', async () => {
    review.open = false;
    state.rows = [{ ...row('m', 'meta', 'connected'), account_kind: 'business' }, row('t', 'tiktok', 'connected')];
    const f = await render();
    const expanded = async (key: string) => toggle(await card(f.renderer, key, false)).props['aria-expanded'];
    expect([await expanded('meta'), await expanded('tiktok')]).toEqual([false, false]);
    await card(f.renderer, 'meta');
    expect([await expanded('meta'), await expanded('tiktok')]).toEqual([true, false]);
    await card(f.renderer, 'tiktok');
    expect([await expanded('meta'), await expanded('tiktok')]).toEqual([false, true]);
    const refresh = f.renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('تحديث الحالة'));
    await act(async () => { refresh.props.onClick(); });
    expect([await expanded('meta'), await expanded('tiktok')]).toEqual([false, true]);
    await act(async () => { f.renderer.unmount(); });
  });

  it('keeps a card connected while one account needs reconnecting, says so on the card, and adds no Reconnect', async () => {
    state.language = 'en';
    state.rows = [row('a', 'tiktok', 'connected'), row('b', 'tiktok', 'needs_reconnect'), row('c', 'tiktok', 'connected')];
    const f = await render();
    const tiktok = await card(f.renderer, 'tiktok', false);
    expect(tiktok.props.status.label).toBe('Connected');
    const text = textOf(tiktok as unknown as Node);
    expect(text).toContain('3 accounts');
    expect(text).toContain('1 of 3 needs reconnecting');
    expect(text).not.toMatch(/Reconnect/);
    await act(async () => { f.renderer.unmount(); });
  });

  describe('Google’s data notice', () => {
    const WORDS = {
      en: ['Wassel uses Google sign-in to find the Google Ads accounts you can access. Wassel stores account details and encrypted access credentials in your company workspace. With campaign tools enabled, Wassel sends your campaign changes to Google and displays performance data in your workspace reports.', 'Privacy policy for Google Ads data'],
      ar: ['تستخدم وصل تسجيل الدخول بحساب Google للعثور على حسابات Google Ads التي يمكنك الوصول إليها. تحفظ وصل تفاصيل الحساب ورموز الوصول المشفّرة في مساحة شركتك. عند تفعيل أدوات الحملات، ترسل وصل تعديلات حملاتك إلى Google وتعرض بيانات الأداء في تقارير مساحة شركتك.', 'سياسة الخصوصية لبيانات Google Ads'],
    } as const;
    const login = { ...row('login', 'google_ads', 'connected'), account_kind: 'login', mode: 'client_owned' } as Connection;
    const customer = { ...row('customer', 'google_ads', 'connected'), account_kind: 'customer', mode: 'client_owned', parent_external_id: 'login' } as Connection;
    const earlier = (detail: string | null) => ({ ...customer, id: 'earlier', health: 'revoked', health_detail: detail }) as Connection;
    const refused = 'Consent was revoked or has expired. Reconnect to keep using this account.';
    const many = Array.from({ length: 8 }, (_, index) => ({ ...customer, id: `c${index}`, external_id: `c${index}` }) as Connection);
    const STATES: [string, Connection[], 'card' | 'details', boolean?][] = [
      ['nothing connected', [], 'card'],
      ['nothing connected, no permission', [], 'card', false],
      ['another platform only', [row('t', 'tiktok', 'connected')], 'card'],
      ['waiting', [{ ...login, health: 'pending' }], 'card'],
      ['refused sign-in', [{ ...login, health: 'needs_reconnect', health_detail: refused }, customer], 'card'],
      ['one account needs reconnecting', [login, customer, { ...customer, id: 'c2', health: 'needs_reconnect', health_detail: refused }], 'card'],
      ['a sign-in with no account', [login], 'card'],
      ['an earlier account to add back', [login, customer, earlier(null)], 'card'],
      ['an earlier account that waits', [login, customer, earlier('Comes back at the next Google sign-in.')], 'card'],
      ['an earlier account this sign-in cannot open', [login, customer, earlier('This Google login does not open this account. Sign in with a Google login that can.')], 'card'],
      ['connected', [login, customer], 'details'],
      ['connected, no permission', [login, customer], 'details', false],
      ['more than five accounts', [login, ...many], 'details'],
    ];

    it.each(STATES)('%s: the full words and the link once, above any sign-in button whatever is open, else in Google’s Details', async (_name, rows, place, manage = true) => {
      state.google = true;
      state.canManage = manage;
      for (const language of ['en', 'ar'] as const) {
        state.language = language;
        state.rows = rows;
        const f = await render();
        for (const open of [false, true]) {
          const google = await card(f.renderer, 'google_ads', open);
          const notices = f.renderer.root.findAll(node => node.type === 'p' && node.props.id === 'google-ads-data-use');
          const seen = place === 'card' || open;
          expect(notices).toHaveLength(seen ? 1 : 0);
          if (!seen) continue;
          expect(textOf(notices[0] as unknown as Node)).toBe(WORDS[language][0]);
          const links = f.renderer.root.findAll(node => node.type === 'a' && node.props.href === 'https://wassel.re/privacy');
          expect(links.map(link => textOf(link as unknown as Node))).toEqual([WORDS[language][1]]);
          const inCard = google.find(node => node.type === 'article').findAll(node => node.props.id === 'google-ads-data-use');
          expect(inCard.length > 0).toBe(place === 'card');
          for (const panel of f.renderer.root.findAll(node => node.type === 'div' && node.props.className === 'platform-card__details')) {
            expect(panel.findAll(node => node.props.id === 'google-ads-data-use').length > 0).toBe(place === 'details');
          }
        }
        await act(async () => { f.renderer.unmount(); });
      }
    });

    it('moves into the card while the account choice offers a Google sign-in, and back into Details after', async () => {
      state.google = true;
      state.language = 'en';
      state.rows = [login, customer];
      const f = await render();
      const inCard = () => {
        const all = f.renderer.root.findAll(node => node.type === 'p' && node.props.id === 'google-ads-data-use');
        expect(all.map(node => textOf(node as unknown as Node))).toEqual(all.length ? [WORDS.en[0]] : []);
        return f.renderer.root.find(node => node.type === 'article' && node.props['data-platform'] === 'google_ads').findAll(node => node.props.id === 'google-ads-data-use').length > 0;
      };
      expect(inCard()).toBe(false);
      await act(async () => { choice.offered!(true); });
      expect(inCard()).toBe(true);
      await act(async () => { choice.offered!(false); });
      expect(inCard()).toBe(false);
      expect(textOf(await card(f.renderer, 'google_ads', true) as unknown as Node)).toContain(WORDS.en[0]);
      await act(async () => { f.renderer.unmount(); });
    });

    it('is no card of its own: the list of cards holds the six platforms and, when open, one card’s details', async () => {
      state.language = 'en';
      state.rows = [login, customer];
      const f = await render();
      const items = () => f.renderer.root.findAll(node => typeof node.type === 'string' && node.props.role === 'listitem').length;
      expect(items()).toBe(6);
      await card(f.renderer, 'google_ads', true);
      expect(items()).toBe(7);
      await act(async () => { f.renderer.unmount(); });
    });

    it('is what the sign-in button points to, in the card above it', async () => {
      state.rows = [{ ...login, health: 'needs_reconnect', health_detail: refused }, customer];
      const f = await render();
      const google = (await card(f.renderer, 'google_ads')).find(node => node.type === 'article');
      const reconnect = google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة الربط'));
      expect(reconnect.props['aria-describedby']).toBe('google-ads-data-use');
      const text = textOf(google as unknown as Node);
      expect(text.indexOf(WORDS.ar[0])).toBeLessThan(text.lastIndexOf('إعادة الربط'));
      await act(async () => { f.renderer.unmount(); });
    });
  });

  it('says a running or failed re-add on the card when its details are closed', async () => {
    state.google = true;
    state.rows = [{ ...row('old', 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }, row('t', 'tiktok', 'connected')];
    const { PickerRequestError, readdGoogleAdsAccount } = await import('./client');
    let refuse!: (error: Error) => void;
    vi.mocked(readdGoogleAdsAccount).mockReset().mockReturnValue(new Promise<void>((_resolve, reject) => { refuse = reject; }));
    const f = await render();
    const google = await card(f.renderer, 'google_ads');
    await act(async () => { google.find(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب')).props.onClick(); });
    await card(f.renderer, 'tiktok');
    expect(textOf(await card(f.renderer, 'google_ads', false) as unknown as Node)).toContain('انتظر حتى ينتهي الإجراء الجاري.');
    await act(async () => { refuse(new PickerRequestError(503, 'unavailable')); });
    // TikTok's details stay open (a confirmation may be open in them); the failure shows on Google's own card.
    expect(toggle(await card(f.renderer, 'tiktok', false)).props['aria-expanded']).toBe(true);
    const alert = (await card(f.renderer, 'google_ads', false)).find(node => node.type === 'p' && node.props.role === 'alert');
    expect(textOf(alert as unknown as Node)).toContain('الخدمة غير متاحة الآن');
    await act(async () => { f.renderer.unmount(); });
  });

  describe('Connect while Meta is connected', () => {
    const own = (id: string, platform: Connection['platform'], account_kind: Connection['account_kind'], health: Connection['health'] = 'connected'): Connection =>
      ({ ...row(id, platform, health), account_kind, mode: 'client_owned' });
    const connected = () => [own('login', 'meta', 'business'), own('page', 'facebook', 'page'), own('ig', 'instagram', 'ig_account'), own('ads', 'meta', 'ad_account')];
    const metaCard = (renderer: ReactTestRenderer) => renderer.root.find(node => node.type === PlatformCard && node.props.platform === 'meta');
    const buttons = (node: ReactTestRenderer['root'], label: string) => node.findAll(child => child.type === 'button' && textOf(child as unknown as Node).trim() === label);

    it('offers Connect on the card without opening Details, above the accounts, and every account keeps Disconnect', async () => {
      state.language = 'en';
      state.rows = connected();
      const f = await render();
      expect(buttons(metaCard(f.renderer), 'Connect')).toHaveLength(1);
      const opened = await card(f.renderer, 'meta');
      expect(buttons(opened, 'Connect')).toHaveLength(1);
      expect(buttons(opened, 'Connect')[0]!.props['aria-label']).toBe('Connect Meta account');
      expect(buttons(opened, 'Disconnect')).toHaveLength(4);
      const words = textOf(opened as unknown as Node);
      expect(words.indexOf('Connect', words.indexOf('4 accounts'))).toBeLessThan(words.indexOf('Account page'));
      await act(async () => { f.renderer.unmount(); });
    });

    it('asks first, names the accounts and campaigns at risk, and starts nothing when the person keeps the connection', async () => {
      state.language = 'en';
      state.rows = connected();
      state.picker = true;
      vi.mocked(startConnection).mockClear();
      const f = await render();
      // This picker sample asks for a reconnect; without it the card is plainly connected.
      expect(buttons(metaCard(f.renderer), 'Reconnect')).toHaveLength(1);
      await act(async () => { f.renderer.unmount(); });
      state.picker = false;
      const plain = await render();
      await act(async () => { buttons(metaCard(plain.renderer), 'Connect')[0]!.props.onClick(); });
      const words = textOf(plain.renderer.root as unknown as Node);
      expect(words).toContain('Cancel there and nothing changes.');
      expect(words).toContain('Account page, Account ig, Account ads');
      expect(words).toContain('To keep them, choose them all again.');
      expect(startConnection).not.toHaveBeenCalled();
      const question = plain.renderer.root.findAll(node => node.props.title === 'Connect Meta again?')[0]!;
      await act(async () => { question.props.onClose(); });
      expect(textOf(plain.renderer.root as unknown as Node)).not.toContain('Cancel there');
      expect(startConnection).not.toHaveBeenCalled();
      await act(async () => { plain.renderer.unmount(); });
    });

    it('opens Meta only after the question is confirmed', async () => {
      state.language = 'en';
      state.rows = connected();
      vi.stubGlobal('window', { location: { assign: vi.fn() }, sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, setTimeout, clearTimeout });
      vi.mocked(startConnection).mockReset().mockRejectedValue(new Error('not_configured'));
      const f = await render();
      await act(async () => { buttons(metaCard(f.renderer), 'Connect')[0]!.props.onClick(); });
      await act(async () => { await f.renderer.root.findAll(node => node.props.title === 'Connect Meta again?')[0]!.props.onConfirm(); });
      expect(startConnection).toHaveBeenCalledExactlyOnceWith('meta');
      expect(textOf(f.renderer.root as unknown as Node)).toContain('no account changed');
      expect(buttons(await card(f.renderer, 'meta'), 'Disconnect')).toHaveLength(4);
      await act(async () => { f.renderer.unmount(); });
    });

    it('shows no Connect on a healthy card for accounts Wassel manages, other platforms, or someone who cannot manage', async () => {
      state.language = 'en';
      state.rows = [{ ...own('login', 'meta', 'business'), mode: 'wassel_managed' }, own('tik', 'tiktok', 'profile')];
      const managed = await render();
      expect(buttons(metaCard(managed.renderer), 'Connect')).toHaveLength(0);
      expect(buttons(managed.renderer.root.find(node => node.type === PlatformCard && node.props.platform === 'tiktok'), 'Connect')).toHaveLength(0);
      await act(async () => { managed.renderer.unmount(); });
      state.rows = connected();
      state.canManage = false;
      const viewer = await render();
      expect(buttons(metaCard(viewer.renderer), 'Connect')).toHaveLength(0);
      await act(async () => { viewer.renderer.unmount(); });
    });

    it('a first connection is not asked about', async () => {
      state.language = 'en';
      state.rows = [];
      vi.stubGlobal('window', { location: { assign: vi.fn() }, sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, setTimeout, clearTimeout });
      vi.mocked(startConnection).mockReset().mockRejectedValue(new Error('not_configured'));
      const f = await render();
      await act(async () => { buttons(metaCard(f.renderer), 'Connect')[0]!.props.onClick(); });
      expect(startConnection).toHaveBeenCalledExactlyOnceWith('meta');
      await act(async () => { f.renderer.unmount(); });
    });
  });
});
