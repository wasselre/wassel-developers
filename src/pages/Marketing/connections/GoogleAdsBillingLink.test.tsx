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
vi.mock('@/components/ui/standard/ConfirmAction', () => ({
  ConfirmAction: ({ open, consequence, actionLabel, onConfirm, onClose }: {
    open: boolean; consequence: string; actionLabel: string; onConfirm: () => Promise<void> | void; onClose: () => void;
  }) => open ? <div role="dialog"><p>{consequence}</p><button onClick={async () => { await onConfirm(); onClose(); }}>{actionLabel}</button><button onClick={onClose}>Cancel</button></div> : null,
}));

import GoogleAdsBillingLink from './GoogleAdsBillingLink';

const view = (): GoogleBillingView => ({
  enabled: true, manager_id: '1234567890', manager_id_dashed: '123-456-7890',
  customer: { id: '123456789012', customer_id_dashed: '123-456-789012', display_name: 'Synthetic client', currency: 'SAR', connected: true },
  billing: {
    customer_id: '123456789012', manager_id: '1234567890', manager_link_id: '7788', link_status: 'active',
    billing_setup_id: '8899', billing_status: 'pending', billing_start_date_time: '2026-11-17 10:00:00',
    payments_account: 'customers/123456789012/paymentsAccounts/1234-5678-9012-3456',
    detail: null, checked_at: null, updated_by: null, updated_at: null, wassel_payer: false,
  },
});
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node);
const button = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
const dialogButton = (renderer: ReactTestRenderer, label: string) => {
  const dialog = renderer.root.find(node => node.props.role === 'dialog');
  return dialog.find(node => node.type === 'button' && textOf(node as unknown as Node).includes(label));
};

function fixture() {
  const api = {
    billing: vi.fn(async () => view()),
    billingLink: vi.fn(async () => ({ billing: view().billing! })),
    billingSetup: vi.fn(async () => ({ billing: view().billing! })),
    billingStop: vi.fn(async () => ({ billing: view().billing! })),
    billingRecheck: vi.fn(async () => ({ billing: view().billing! })),
  } satisfies Pick<GoogleAdsApi, 'billing' | 'billingLink' | 'billingSetup' | 'billingStop' | 'billingRecheck'>;
  return { api };
}
async function render(api: ReturnType<typeof fixture>['api'], ar = true) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<GoogleAdsBillingLink ar={ar} api={api} />, { createNodeMock: () => ({ focus: () => { focused.count += 1; } }) }); });
  return renderer;
}

const focused = { count: 0 };
beforeEach(() => { flags.enabled = true; flags.canSetup = true; focused.count = 0; });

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

  it('keeps manager details disclosed and confirms the whole-account payer warning before setup', async () => {
    const f = fixture();
    const ready = view();
    ready.billing!.billing_status = 'none';
    f.api.billing.mockResolvedValue(ready);
    const renderer = await render(f.api);
    expect(textOf(renderer.root.findByType('details') as unknown as Node)).toContain('123-456-7890');
    expect(all(renderer).match(/123-456-7890/g)).toHaveLength(1);
    expect(all(renderer)).toContain('الربط بمدير وصل: نشط');
    await act(async () => { button(renderer, 'اجعل وصل الجهة الدافعة').props.onClick(); });
    expect(f.api.billingSetup).not.toHaveBeenCalled();
    expect(all(renderer)).toContain('ستدفع وصل لكل ما في حساب Google Ads هذا. لا تنشئ أو تشغّل حملات مباشرة في Google؛ الحملات خارج وصل غير مسموحة.');
    await act(async () => { dialogButton(renderer, 'اجعل وصل الجهة الدافعة').props.onClick(); });
    expect(f.api.billingSetup).toHaveBeenCalledOnce();
    expect(f.api.billing).toHaveBeenCalledTimes(2);
    await act(async () => { button(renderer, 'تحقق مرة أخرى').props.onClick(); });
    expect(f.api.billingRecheck).toHaveBeenCalledOnce();
  });

  it('explains pending approval without exposing a provider status code', async () => {
    const f = fixture();
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('تدفع وصل لـ Google: بانتظار الموافقة');
    expect(all(renderer)).toContain('إعداد الدفع بانتظار موافقة Google');
    expect(all(renderer)).not.toContain('PENDING');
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

  it('does not offer another invitation for refused or inactive links', async () => {
    for (const status of ['refused', 'inactive'] as const) {
      const f = fixture();
      const next = view();
      next.billing!.link_status = status;
      f.api.billing.mockResolvedValue(next);
      const renderer = await render(f.api);
      expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes('الربط بوصل'))).toEqual([]);
      expect(all(renderer)).toContain(status === 'refused' ? 'رفضت Google ربط المدير' : 'ربط المدير غير نشط');
    }
  });

  it('uses plain wording for a payer mismatch', async () => {
    const f = fixture();
    const mismatch = view();
    mismatch.billing!.detail = 'The account is billed to another payments account.';
    f.api.billing.mockResolvedValue(mismatch);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('حساب Google مسدد عبر حساب دفع آخر، وليس حساب وصل المختار');
    expect(all(renderer)).not.toContain('another payments account');
  });

  it('shows the payer-ready next step only when Wassel really is the payer', async () => {
    const f = fixture();
    const ready = view();
    ready.billing!.billing_status = 'approved';
    ready.billing!.wassel_payer = true;
    f.api.billing.mockResolvedValue(ready);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('وصل هي الجهة الدافعة؛ يمكن تشغيل الحملات');
    expect(all(renderer)).not.toContain('أكمل إعداد الدفع');
  });

  it('limits complete-billing guidance to none, failed or cancelled states', async () => {
    for (const status of ['none', 'failed', 'cancelled', 'pending', 'approved_held'] as const) {
      const f = fixture();
      const next = view();
      next.billing!.billing_status = status;
      f.api.billing.mockResolvedValue(next);
      const renderer = await render(f.api);
      if (['none', 'failed', 'cancelled'].includes(status)) expect(all(renderer)).toContain('أكمل إعداد الدفع');
      else expect(all(renderer)).not.toContain('أكمل إعداد الدفع');
    }
  });

  it('shows only the stop next step after a stop request, without mismatch or generic guidance', async () => {
    const f = fixture();
    const stopped = view();
    stopped.billing!.billing_status = 'stop_requested';
    stopped.billing!.detail = 'The account is billed to another payments account.';
    f.api.billing.mockResolvedValue(stopped);
    const renderer = await render(f.api);
    expect(all(renderer)).toContain('الخطوة التالية: أنهِ إعداد الدفع النشط من إعدادات الفوترة في Google Ads أو عبر دعم Google. لا تتيح وصل تشغيل أي حملة بعد طلب الإيقاف.');
    expect(all(renderer)).not.toContain('أكمل إعداد الدفع');
    expect(all(renderer)).not.toContain('تحقق من حالة إعداد الدفع');
    expect(all(renderer)).not.toContain('حساب Google مسدد عبر حساب دفع آخر');
  });

  it('confirms stopping in exactly three plain sentences in Arabic and English', async () => {
    for (const ar of [true, false]) {
      const f = fixture();
      const stopped = view();
      stopped.customer!.connected = false;
      stopped.billing!.billing_status = 'approved';
      f.api.billing.mockResolvedValue(stopped);
      const renderer = await render(f.api, ar);
      expect(renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node).includes(ar ? 'تحقق مرة أخرى' : 'Check again'))).toEqual([]);
      await act(async () => { button(renderer, ar ? 'إيقاف دفع وصل' : 'Stop Wassel paying').props.onClick(); });
      expect(f.api.billingStop).not.toHaveBeenCalled();
      const message = renderer.root.find(node => node.props.role === 'dialog').findByType('p');
      expect(textOf(message as unknown as Node)).toBe(ar
        ? 'توقف وصل حملاتها وأي حملات خارجها الآن. إذا كان الدفع نشطاً بالفعل، أنهِ إعداد الدفع من إعدادات الفوترة في Google Ads. يبقى الإنفاق الذي حدث بالفعل.'
        : 'Wassel pauses its campaigns and any outside campaigns now. If billing is already active, end it in Google Ads billing settings. Spend that already happened stays.');
      await act(async () => { dialogButton(renderer, ar ? 'إيقاف دفع وصل' : 'Stop Wassel paying').props.onClick(); });
      expect(f.api.billingStop).toHaveBeenCalledOnce();
    }
  });

  it('announces and focuses the result after a confirmed stop (m10)', async () => {
    const f = fixture();
    const renderer = await render(f.api, false);
    await act(async () => { button(renderer, 'Stop Wassel paying').props.onClick(); });
    await act(async () => { dialogButton(renderer, 'Stop Wassel paying').props.onClick(); });
    const status = renderer.root.find(node => node.type === 'p' && node.props.role === 'status');
    expect(status.props.tabIndex).toBe(-1);
    expect(textOf(status as unknown as Node)).toContain('The payment stop is recorded');
    expect(focused.count).toBeGreaterThan(0);
  });
});
