import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkedinAccountsView, LinkedinAdsApi, LinkedinBillingAdminView } from '@/lib/linkedinAds/client';

const flags = vi.hoisted(() => ({ enabled: true, canBilling: true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/linkedin-ads' && flags.enabled }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.canBilling }));
vi.mock('@/components/ui/standard/Button', () => ({
  Button: ({ children, busy, disabled, onClick, icon }: { children: ReactNode; busy?: boolean; disabled?: boolean; onClick?: () => void; icon?: ReactNode }) =>
    <button disabled={disabled || busy} onClick={onClick}>{icon}{children}</button>,
}));
vi.mock('@/components/ui/standard/HelpButton', () => ({ HelpButton: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/ui/standard/States', () => ({
  EmptyState: ({ message }: { message: string }) => <p>{message}</p>,
  LoadingShapes: ({ label }: { label: string }) => <p role="status">{label}</p>,
}));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({
  ConfirmAction: ({ open, consequence, actionLabel, onConfirm, onClose }: { open: boolean; consequence: string; actionLabel: string; onConfirm: () => Promise<void>; onClose: () => void }) =>
    open ? <div role="dialog"><p>{consequence}</p><button onClick={async () => { await onConfirm(); onClose(); }}>{actionLabel}</button></div> : null,
}));

import LinkedInAdsBillingAdmin from './LinkedInAdsBillingAdmin';

const accounts = (change: Partial<LinkedinAccountsView> = {}): LinkedinAccountsView => ({
  enabled: true, guide: true, login: true, ads_scopes: true,
  accounts: [
    { ad_account_id: '516986977', name: 'Synthetic SAR account', currency: 'SAR', status: 'ACTIVE', type: 'BUSINESS', test: false, role: 'ACCOUNT_MANAGER', serving_statuses: ['RUNNABLE'], usable: true },
    { ad_account_id: '516880883', name: 'Synthetic USD account', currency: 'USD', status: 'ACTIVE', type: 'BUSINESS', test: false, role: 'ACCOUNT_MANAGER', serving_statuses: ['RUNNABLE'], usable: false },
  ],
  ...change,
});
type State = 'unknown' | 'not_wassel' | 'wassel' | 'stop_requested';
const view = (status: State = 'unknown', change: Record<string, unknown> = {}, canStop = false): LinkedinBillingAdminView => ({
  enabled: true, billing_enabled: true, wassel_member_name: 'Wassel Billing', can_stop: canStop,
  account: { ad_account_id: '516986977', name: 'Synthetic SAR account', currency: 'SAR', status: 'ACTIVE', connected: true, ads_scopes: true },
  billing_admin: { ad_account_id: '516986977', status, serving_statuses: [], detail: null, checked_at: '2026-11-17T09:00:00Z',
    wassel_since: status === 'wassel' || status === 'stop_requested' ? '2026-11-17T09:00:00Z' : null, stop_requested_at: null,
    last_read: null, removed_confirmed_at: null, ...change },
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
const has = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes(label)).length > 0;
async function render(api: ReturnType<typeof fixture>, ar = true, onReconnect = vi.fn(), canManage = true) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<LinkedInAdsBillingAdmin ar={ar} canManage={canManage} api={api} onReconnect={onReconnect} />, { createNodeMock: () => ({ focus() {}, scrollIntoView() {} }) });
  });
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

  it('with the guide off still offers the account choice, but not the billing-admin steps (minor 2)', async () => {
    const renderer = await render(fixture({ enabled: false }, accounts({ guide: false })), false);
    expect(all(renderer)).toContain('1. The ad account');
    expect(all(renderer)).not.toContain('2. Make Wassel billing admin');
    expect((await render(fixture({ enabled: false }, accounts({ guide: false, login: false, ads_scopes: false, accounts: [] })))).toJSON()).toBeNull();
  });

  it('walks the client through LinkedIn’s own steps and checks again', async () => {
    const api = fixture();
    const renderer = await render(api, false);
    const text = all(renderer);
    expect(text).toContain('Account settings, then Manage access');
    expect(text).toContain('Add Wassel Billing as Account manager');
    expect(text).toContain('Change Wassel Billing’s role to Billing admin');
    expect(text).toContain('billing');
    await act(async () => { button(renderer, 'Check again').props.onClick(); });
    expect(api.checkBillingAdmin).toHaveBeenCalledOnce();
    expect(all(renderer)).toContain('LinkedIn was checked.');
  });

  it('chooses only a usable SAR account', async () => {
    const renderer = await render(fixture(), false);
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

  it('with no ad accounts, says what to do and offers Check again (U-M5)', async () => {
    const api = fixture(view(), accounts({ accounts: [] }));
    const renderer = await render(api);
    expect(all(renderer)).toContain('حسابك على لينكدإن ليس له دور في أي حساب إعلانات');
    const recheck = renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('تحقق مرة أخرى'))[0]!;
    await act(async () => { recheck.props.onClick(); });
    expect(api.accounts).toHaveBeenCalledTimes(2);
  });

  it('without the billing permission shows the steps read-only and who should finish (minor 6)', async () => {
    flags.canBilling = false;
    const api = fixture();
    const renderer = await render(api, false);
    expect(api.billingAdmin).not.toHaveBeenCalled();
    expect(all(renderer)).toContain('Add Wassel’s member as Account manager');
    expect(all(renderer)).toContain('Ask someone who manages billing in your workspace to finish this');
    expect(has(renderer, 'Check again')).toBe(false);
  });

  it('offers the stop whenever the server allows it, whatever the latest read, and confirms it (W-M2, U-M3)', async () => {
    const api = fixture(view('unreadable' as State, {}, true));
    const renderer = await render(api);
    expect(all(renderer)).not.toMatch(/[٠-٩]/);
    await act(async () => { button(renderer, 'إيقاف دفع وصل').props.onClick(); });
    const dialog = renderer.root.find(node => node.props.role === 'dialog');
    expect(textOf(dialog as unknown as Node)).toContain('يعود غير المستخدم إلى المحفظة بعد 24 ساعة');
    await act(async () => { dialog.find(node => node.type === 'button').props.onClick(); });
    expect(api.stopBilling).toHaveBeenCalledOnce();
    expect(all(renderer)).toContain('سُجّل إيقاف دفع وصل');
    expect(has(await render(fixture(view('wassel', {}, false))), 'إيقاف دفع وصل')).toBe(false);
  });

  it('after a stop keeps Check again and says whether Wassel was removed (W-M3)', async () => {
    const still = await render(fixture(view('stop_requested', { last_read: 'wassel', stop_requested_at: '2026-11-17T10:00:00Z' })), false);
    expect(all(still)).toContain('Wassel is still billing admin: remove Wassel in Manage access');
    expect(has(still, 'Check again')).toBe(true);
    expect(has(still, 'Stop Wassel paying')).toBe(false);
    const done = await render(fixture(view('stop_requested', { last_read: 'not_wassel', removed_confirmed_at: '2026-11-17T11:00:00Z', stop_requested_at: '2026-11-17T10:00:00Z' })), false);
    expect(all(done)).toContain('Done: Wassel is no longer billing admin');
  });

  it('when the account is on billing hold, says it is Wassel’s step and what to do (minor 1)', async () => {
    const renderer = await render(fixture(view('wassel', { serving_statuses: ['BILLING_HOLD'] })), false);
    expect(all(renderer)).toContain('That is Wassel’s step, not yours');
  });
});
