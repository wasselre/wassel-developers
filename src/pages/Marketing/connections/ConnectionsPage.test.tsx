import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Connection } from '@/lib/socialConnections';

const state = vi.hoisted(() => ({ canManage: true, rows: [] as Connection[], picker: false }));
vi.mock('./client', () => ({ listConnections: vi.fn(async () => state.rows), startConnection: vi.fn(), disconnectConnection: vi.fn(),
  listMetaAdAccounts: vi.fn(async () => ({ accounts: [], identities: [], managedPresent: false, blockers: [{ name: 'Launch campaign', state: 'active' }] })) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key === 'marketing.connections_manage' ? state.canManage : true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/connect/start' || (state.picker && path === '/api/connect/ad-accounts') }));
vi.mock('./MetaAdAccountPicker', async () => {
  const { useEffect } = await import('react');
  return { default: ({ onSummary }: { onSummary?: (summary: { needsChoice: boolean; needsReconnect: boolean }) => void }) => {
    useEffect(() => { onSummary?.({ needsChoice: true, needsReconnect: true }); }, [onSummary]);
    return 'META-AD-ACCOUNT-PICKER';
  } };
});
vi.mock('@/lib/isolation/socialConnect', () => ({ socialConnectPlatformEnabled: (key: string) => key === 'meta' || key === 'tiktok' }));
vi.mock('@/lib/metaConnection/client', () => ({ loadMetaConnection: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (value: { language: string }) => T) => select({ language: 'ar' }) }));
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

  it('offers only one main Connect button and reads the platform answer once', async () => {
    state.canManage = true;
    state.rows = [];
    const f = await render('/m/connections?connected=tiktok');
    const connects = f.renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).trim() === 'ربط الحساب');
    expect(connects.length).toBe(2);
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
});
