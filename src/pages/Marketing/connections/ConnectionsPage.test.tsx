import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Connection } from '@/lib/socialConnections';

const state = vi.hoisted(() => ({ canManage: true, rows: [] as Connection[], picker: false, google: false, erase: true }));
type EraseProps = { connection: { id: string }; accountsUnder: { display_name: string }[]; onErased: (code: string) => void; onGone: () => void };
const erase = vi.hoisted(() => ({ props: [] as EraseProps[] }));
vi.mock('@/components/platformData/EraseConnectionData', async importOriginal => ({
  ...await importOriginal<typeof import('@/components/platformData/EraseConnectionData')>(),
  default: (props: EraseProps) => { erase.props.push(props); return `ERASE:${props.connection.id}`; },
}));
vi.mock('./client', async importOriginal => ({
  ...await importOriginal<typeof import('./client')>(),
  listConnections: vi.fn(async () => state.rows), startConnection: vi.fn(), disconnectConnection: vi.fn(), readdGoogleAdsAccount: vi.fn(),
  listMetaAdAccounts: vi.fn(async () => ({ accounts: [], identities: [], managedPresent: false, blockers: [{ name: 'Launch campaign', state: 'active' }] })),
}));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'marketing.connections_manage' ? state.canManage : true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/connect/start' || (state.erase && path === '/api/connect/erase') || (state.picker && path === '/api/connect/ad-accounts') || (state.google && path === '/api/connect/google-ads-account') }));
vi.mock('./GoogleAdsAccountChoice', () => ({ default: () => <section aria-label="Google Ads account choice">GOOGLE-ADS-ACCOUNT-CHOICE</section> }));
vi.mock('./MetaAdAccountPicker', async () => {
  const { useEffect } = await import('react');
  return { default: ({ onSummary }: { onSummary?: (summary: { needsChoice: boolean; needsReconnect: boolean }) => void }) => {
    useEffect(() => { onSummary?.({ needsChoice: true, needsReconnect: true }); }, [onSummary]);
    return <section aria-label="Meta ad account picker">META-AD-ACCOUNT-PICKER</section>;
  } };
});
vi.mock('@/lib/isolation/socialConnect', () => ({ socialConnectPlatformEnabled: (key: string) => key === 'meta' || key === 'tiktok' || key === 'google_ads' || key === 'x' }));
vi.mock('@/lib/metaConnection/client', () => ({ loadMetaConnection: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (value: { language: string; users: unknown[] }) => T) => select({ language: 'ar', users: [{ id: 'user-1', auth_uid: '00000000-0000-4000-8000-000000000010', name_ar: 'سارة', name_en: 'Sara' }] }) }));
vi.mock('@/components/ui/ConfirmModal', () => ({ default: ({ open, message }: { open: boolean; message: unknown }) => open ? message : null }));
import ConnectionsPage from './ConnectionsPage';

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

describe('Connections page', () => {
  it('keeps revoked accounts out of the list and count, in a quiet group without Disconnect', async () => {
    state.canManage = true;
    state.rows = [row('live', 'tiktok', 'connected'), row('old', 'tiktok', 'revoked')];
    const f = await render();
    const tiktok = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-tiktok');
    const text = textOf(tiktok as unknown as Node);
    expect(JSON.stringify(f.renderer.toJSON())).toContain('حساب واحد');
    expect(text).toContain('فُصلت سابقاً');
    const disconnects = tiktok.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('فصل الحساب'));
    expect(disconnects).toHaveLength(1);
    const details = tiktok.findByType('details');
    expect(details.findAll(node => node.type === 'button')).toHaveLength(0);
    await act(async () => { f.renderer.unmount(); });
  });

  it('puts available platforms first and labels unavailable platforms without an approval promise (UI-2, UI-3)', async () => {
    state.canManage = true;
    state.rows = [];
    const f = await render();
    const cards = f.renderer.root.findAll(node => node.type === 'article' && typeof node.props['aria-labelledby'] === 'string');
    expect(cards.map(card => card.props['aria-labelledby'])).toEqual([
      'connection-meta', 'connection-tiktok', 'connection-google_ads', 'connection-x', 'connection-snapchat', 'connection-linkedin',
    ]);
    const snapchat = cards.find(card => card.props['aria-labelledby'] === 'connection-snapchat')!;
    const text = textOf(snapchat as unknown as Node);
    expect(text).toContain('غير متاح بعد');
    expect(text).toContain('سنفعّل الربط عندما يكتمل');
    expect(text).not.toContain('بانتظار موافقة المنصة');
    expect(text).not.toContain('لا حسابات');
    await act(async () => { f.renderer.unmount(); });
  });

  it('offers only one main Connect button and reads the platform answer once', async () => {
    state.canManage = true;
    state.rows = [];
    const f = await render('/m/connections?connected=tiktok');
    const connects = f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).trim() === 'ربط الحساب');
    expect(connects.length).toBe(4);
    expect(connects.filter(node => !String(node.props.className).includes('bg-white'))).toHaveLength(1);
    expect(f.json()).toContain('اكتمل ربط تيك توك');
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
      const meta = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-meta');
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
    const meta = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-meta');
    expect(meta.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة الربط'))).toHaveLength(1);
    await act(async () => { f.renderer.unmount(); });
    state.picker = false;
  });

  it('warns before disconnecting a Meta login that its campaigns keep spending in Meta (BW-11)', async () => {
    state.canManage = true;
    state.picker = true;
    state.rows = [{ ...row('login', 'meta', 'connected'), account_kind: 'business', mode: 'client_owned' }];
    const f = await render();
    const meta = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-meta');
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
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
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
    const x = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-x');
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
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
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
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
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
    const text = f.json();
    expect(text).toContain('ERASE:page');
    expect(text).toContain('ERASE:old');
    const forPage = erase.props.filter(props => props.connection.id === 'page').at(-1)!;
    expect(forPage.accountsUnder.map(account => account.display_name)).toEqual(['IG account']);
    await act(async () => { f.renderer.unmount(); });
  });

  it('hides Delete stored data from people who cannot manage connections', async () => {
    state.canManage = false;
    erase.props = [];
    state.rows = [row('live', 'tiktok', 'connected')];
    const f = await render();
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
    expect(f.json()).not.toContain('ERASE:');
    await act(async () => { f.renderer.unmount(); });
  });

  it('still offers Delete stored data when the platform is switched off (BW-1)', async () => {
    state.canManage = true;
    state.rows = [{ ...row('li', 'linkedin', 'connected'), account_kind: 'organization', mode: 'client_owned' }];
    const f = await render();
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
    const linkedin = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-linkedin');
    const item = linkedin.findByType('li');
    expect(item.findAll(node => node.type === 'div' && String(node.props.className ?? '').startsWith('mt-2 flex'))).toHaveLength(0);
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
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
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

  it('gives the unavailable Add-back button a reason during another row action', async () => {
    state.canManage = true;
    state.google = true;
    state.rows = ['first', 'second'].map(id => ({ ...row(id, 'google_ads', 'revoked'), account_kind: 'customer', mode: 'client_owned' }));
    const { readdGoogleAdsAccount } = await import('./client');
    vi.mocked(readdGoogleAdsAccount).mockReset().mockReturnValue(new Promise<void>(() => {}));
    const f = await render();
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
    const addBacks = google.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('إعادة إضافة الحساب'));
    expect(addBacks).toHaveLength(2);
    await act(async () => { addBacks[0]!.props.onClick(); await Promise.resolve(); });
    const unavailable = addBacks[1]!;
    expect(unavailable.props.disabled).toBe(true);
    expect(unavailable.props['aria-disabled']).toBe(true);
    const reason = google.find(node => node.props.id === unavailable.props['aria-describedby']);
    expect(textOf(reason as unknown as Node)).toBe('انتظر حتى ينتهي الإجراء الجاري.');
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
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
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
    const google = f.renderer.root.find(node => node.type === 'article' && node.props['aria-labelledby'] === 'connection-google_ads');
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
});
