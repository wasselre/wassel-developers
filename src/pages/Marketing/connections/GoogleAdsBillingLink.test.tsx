import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleAdsApi, GoogleBillingView } from '@/lib/googleAds/client';

const flags = vi.hoisted(() => ({ enabled: true, canSetup: true }));
vi.mock('@/lib/services', () => ({ serviceOn: (path: string) => path === '/api/google-ads' && flags.enabled }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => flags.canSetup }));
vi.mock('@/components/ui/standard/Button', () => ({
  Button: ({ children, busy, disabled, onClick }: { children: ReactNode; busy?: boolean; disabled?: boolean; onClick?: () => void }) =>
    <button disabled={disabled || busy} onClick={onClick}>{children}</button>,
}));

import GoogleAdsBillingLink from './GoogleAdsBillingLink';

const view = (): GoogleBillingView => ({
  enabled: true, manager_id: '1234567890', manager_id_dashed: '123-456-7890',
  customer: { id: '123456789012', customer_id_dashed: '123-456-789012', display_name: 'Synthetic client', currency: 'SAR', connected: true },
  billing: {
    customer_id: '123456789012', manager_id: '1234567890', manager_link_id: '7788', link_status: 'active',
    billing_setup_id: '8899', billing_status: 'pending', payments_account: 'customers/123456789012/paymentsAccounts/1234-5678-9012-3456',
    detail: null, checked_at: null, updated_by: null, updated_at: null, wassel_payer: false,
  },
});
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));

function fixture() {
  const api = {
    billing: vi.fn(async () => view()),
    billingLink: vi.fn(async () => ({ billing: view().billing! })),
    billingSetup: vi.fn(async () => ({ billing: view().billing! })),
    billingRecheck: vi.fn(async () => ({ billing: view().billing! })),
  } satisfies Pick<GoogleAdsApi, 'billing' | 'billingLink' | 'billingSetup' | 'billingRecheck'>;
  return { api };
}
async function render(api: ReturnType<typeof fixture>['api']) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<GoogleAdsBillingLink ar api={api} />); });
  return renderer;
}

beforeEach(() => { flags.enabled = true; flags.canSetup = true; });

describe('Google Wassel billing link panel', () => {
  it('renders nothing without its service or permission and does no request', async () => {
    const f = fixture();
    flags.enabled = false;
    expect((await render(f.api)).toJSON()).toBeNull();
    flags.enabled = true;
    flags.canSetup = false;
    expect((await render(f.api)).toJSON()).toBeNull();
    expect(f.api.billing).not.toHaveBeenCalled();
  });

  it('renders nothing when the API reports that billing is disabled', async () => {
    const f = fixture();
    f.api.billing.mockResolvedValue({ enabled: false });
    expect((await render(f.api)).toJSON()).toBeNull();
    expect(f.api.billing).toHaveBeenCalledOnce();
  });

  it('shows the dashed manager and billing states, and performs setup and recheck actions', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('123-456-7890');
    expect(all(renderer)).toContain('الربط بمدير وصل: نشط');
    expect(all(renderer)).toContain('تدفع وصل لـ Google: بانتظار الموافقة');
    await act(async () => { button(renderer, 'اجعل وصل الجهة الدافعة').props.onClick(); });
    expect(f.api.billingSetup).toHaveBeenCalledOnce();
    expect(f.api.billing).toHaveBeenCalledTimes(2);
    await act(async () => { button(renderer, 'تحقق مرة أخرى').props.onClick(); });
    expect(f.api.billingRecheck).toHaveBeenCalledOnce();
  });

  it('offers the manager link when none is active', async () => {
    const f = fixture();
    const unlinked = view();
    unlinked.billing!.link_status = 'none';
    unlinked.billing!.billing_status = 'none';
    f.api.billing.mockResolvedValue(unlinked);
    const renderer = await render(f.api);
    await act(async () => { button(renderer, 'الربط بوصل').props.onClick(); });
    expect(f.api.billingLink).toHaveBeenCalledOnce();
  });
});
