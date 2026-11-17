import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkedinAccountsView, LinkedinAdsApi, LinkedinBillingAdminView } from '@/lib/linkedinAds/client';

const flags = vi.hoisted(() => ({ enabled: true, canBilling: true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/linkedin-ads' && flags.enabled }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.canBilling }));
vi.mock('@/components/ui/standard/Button', () => ({
  Button: ({ children, busy, disabled, onClick }: { children: ReactNode; busy?: boolean; disabled?: boolean; onClick?: () => void }) =>
    <button disabled={disabled || busy} onClick={onClick}>{children}</button>,
}));
vi.mock('@/components/ui/standard/States', () => ({
  EmptyState: ({ message }: { message: string }) => <p>{message}</p>,
  LoadingShapes: ({ label }: { label: string }) => <p role="status">{label}</p>,
}));
vi.mock('@/components/ui/ConfirmModal', () => ({
  default: ({ open, message, confirmLabel, onConfirm }: { open: boolean; message: string; confirmLabel: string; onConfirm: () => void }) =>
    open ? <div role="dialog"><p>{message}</p><button onClick={onConfirm}>{confirmLabel}</button></div> : null,
}));

import LinkedInAdsBillingAdmin from './LinkedInAdsBillingAdmin';

const accounts = (change: Partial<LinkedinAccountsView> = {}): LinkedinAccountsView => ({
  login: true, ads_scopes: true,
  accounts: [
    { ad_account_id: '516986977', name: 'Synthetic SAR account', currency: 'SAR', status: 'ACTIVE', type: 'BUSINESS', test: false, role: 'ACCOUNT_MANAGER', serving_statuses: ['RUNNABLE'], usable: true },
    { ad_account_id: '516880883', name: 'Synthetic USD account', currency: 'USD', status: 'ACTIVE', type: 'BUSINESS', test: false, role: 'ACCOUNT_MANAGER', serving_statuses: ['RUNNABLE'], usable: false },
  ],
  ...change,
});
const view = (status: 'unknown' | 'not_wassel' | 'wassel' = 'unknown', serving: string[] = []): LinkedinBillingAdminView => ({
  enabled: true, billing_enabled: true, wassel_member_name: 'Wassel Billing',
  account: { ad_account_id: '516986977', name: 'Synthetic SAR account', currency: 'SAR', status: 'ACTIVE', connected: true, ads_scopes: true },
  billing_admin: { ad_account_id: '516986977', status, serving_statuses: serving, detail: null, checked_at: '2026-11-17T09:00:00Z', wassel_since: status === 'wassel' ? '2026-11-17T09:00:00Z' : null, stop_requested_at: null },
});
function fixture(billing = view(), list = accounts()) {
  return {
    accounts: vi.fn(async () => list), billingAdmin: vi.fn(async () => billing), chooseAccount: vi.fn(async () => ({})),
    checkBillingAdmin: vi.fn(async () => ({ billing_admin: billing.billing_admin! })), stopBilling: vi.fn(async () => ({ billing_admin: billing.billing_admin! })),
  } satisfies Pick<LinkedinAdsApi, 'accounts' | 'billingAdmin' | 'chooseAccount' | 'checkBillingAdmin' | 'stopBilling'>;
}
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
async function render(api: ReturnType<typeof fixture>, ar = true, onReconnect = vi.fn()) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<LinkedInAdsBillingAdmin ar={ar} canManage api={api} onReconnect={onReconnect} />); });
  return renderer;
}

beforeEach(() => { flags.enabled = true; flags.canBilling = true; });

describe('LinkedIn billing-admin guide (B24)', () => {
  it('renders nothing and calls nothing while the service is off', async () => {
    flags.enabled = false;
    const api = fixture();
    expect((await render(api)).toJSON()).toBeNull();
    expect(api.accounts).not.toHaveBeenCalled();
    expect(api.billingAdmin).not.toHaveBeenCalled();
  });

  it('renders nothing when the guide switch is off', async () => {
    expect((await render(fixture({ enabled: false }))).toJSON()).toBeNull();
    expect((await render(fixture(view(), { enabled: false, login: false, ads_scopes: false, accounts: [] }))).toJSON()).toBeNull();
  });

  it('walks the client through LinkedIn’s own steps and checks again', async () => {
    const api = fixture();
    const renderer = await render(api, false);
    const text = all(renderer);
    expect(text).toContain('Account settings, then Manage access');
    expect(text).toContain('Add Wassel Billing as Account manager');
    expect(text).toContain('Change Wassel Billing’s role to Billing admin');
    expect(text).toContain('billing hold');
    await act(async () => { button(renderer, 'Check again').props.onClick(); });
    expect(api.checkBillingAdmin).toHaveBeenCalledOnce();
    expect(all(renderer)).toContain('LinkedIn was checked.');
  });

  it('chooses only a usable SAR account', async () => {
    const api = fixture();
    const renderer = await render(api, false);
    const choose = renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('Use this account for campaigns'));
    expect(choose).toHaveLength(1);
    expect(choose[0]!.props.disabled).toBe(true);
  });

  it('asks a Page-only connection to reconnect with the ads permissions', async () => {
    const onReconnect = vi.fn();
    const renderer = await render(fixture(view(), accounts({ ads_scopes: false, accounts: [] })), true, onReconnect);
    expect(all(renderer)).toContain('ربط لينكدإن الحالي يخص الصفحة فقط');
    await act(async () => { button(renderer, 'إعادة ربط لينكدإن').props.onClick(); });
    expect(onReconnect).toHaveBeenCalledOnce();
  });

  it('confirms Wassel as billing admin, then offers a confirmed stop', async () => {
    const api = fixture(view('wassel', ['RUNNABLE']));
    const renderer = await render(api);
    expect(all(renderer)).toContain('وصل مسؤولة الفوترة في هذا الحساب');
    expect(all(renderer)).not.toMatch(/[٠-٩]/);
    await act(async () => { button(renderer, 'إيقاف دفع وصل').props.onClick(); });
    const dialog = renderer.root.find(node => node.props.role === 'dialog');
    await act(async () => { dialog.find(node => node.type === 'button').props.onClick(); });
    expect(api.stopBilling).toHaveBeenCalledOnce();
  });
});
