import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => false }));
import MetaAccountOverview, { dialogReason, paymentWords } from './MetaAccountOverview';
import { MetaBillingLoadError } from '@/lib/metaBilling/client';
import type { MetaBillingOverview } from '@/lib/metaBilling/overview';
import type { DialogSettings } from '@/lib/metaBilling/paymentDialog';

const ready: DialogSettings = { ready: true, appId: '123456789012345', origin: 'https://pay.example.test' };
const off: DialogSettings = { ready: false, reason: 'off' };
const ok = (payment: 'has_payment_method' | 'none' | 'unknown', extra: Partial<Extract<MetaBillingOverview, { state: 'ok' }>> = {}): MetaBillingOverview => ({
  state: 'ok', payment, readAt: '2026-11-15T12:00:00.000Z',
  account: { id: 'act_1234567890', currency: 'SAR', amountSpent: 1234.56, spendCap: null, balance: 25, accountStatus: 1 },
  campaigns: [{ metaId: '120200000000001', name: 'حملة الربيع', dailyBudget: null, lifetimeBudget: 3000, spend: 812.4 }],
  ...extra,
});

let renderer: ReactTestRenderer | null = null;
beforeEach(() => { vi.stubGlobal('window', globalThis); });
afterEach(async () => { if (renderer) await act(async () => { renderer!.unmount(); }); renderer = null; vi.unstubAllGlobals(); });

async function show(props: Parameters<typeof MetaAccountOverview>[0]) {
  await act(async () => { renderer = create(<MemoryRouter><MetaAccountOverview allowed settings={off} {...props} /></MemoryRouter>); });
  return renderer!;
}
const text = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());
type Instance = ReactTestRenderer['root'];
const words = (node: Instance | string): string => typeof node === 'string' ? node : node.children.map(words).join('');
const buttons = (r: ReactTestRenderer, label: string) => r.root.findAllByType('button').filter(node => words(node).includes(label));

describe('Meta ad account overview on /m/spend (B23)', () => {
  it('shows nothing without the permission and never loads', async () => {
    const load = vi.fn();
    await act(async () => { renderer = create(<MemoryRouter><MetaAccountOverview load={load} settings={off} /></MemoryRouter>); });
    expect(renderer!.toJSON()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('draws loading shapes while the account is read', async () => {
    const r = await show({ load: () => new Promise(() => {}) });
    expect(r.root.findAll(node => node.props.role === 'status').length).toBeGreaterThan(0);
    expect(text(r)).toContain('حساب إعلانات ميتا');
  });

  it('stays hidden when the switch is off or the account is Wassel\'s', async () => {
    expect((await show({ load: async () => ({ state: 'off' }) })).toJSON()).toBeNull();
    await act(async () => { renderer!.unmount(); });
    renderer = null;
    expect((await show({ load: async () => ({ state: 'not_client_owned' }) })).toJSON()).toBeNull();
  });

  it('says how to retry when loading failed', async () => {
    const load = vi.fn(async (): Promise<MetaBillingOverview> => { throw new MetaBillingLoadError('unavailable'); });
    const r = await show({ load });
    expect(text(r)).toContain('تعذر تحميل حساب إعلانات ميتا. لم يتغير شيء؛ أعد المحاولة.');
    expect(text(r)).toContain('إعادة المحاولة');
  });

  it('sends the person to the connections page when no account is chosen', async () => {
    const r = await show({ load: async () => ({ state: 'choice_required', need: 'ad_account' }) });
    expect(text(r)).toContain('بعد اختيار الحساب في صفحة الربط');
    expect(buttons(r, 'فتح صفحة الربط')).toHaveLength(1);
  });

  it('shows the missing payment method with Meta\'s pop-up button, then reads the account again', async () => {
    const load = vi.fn<() => Promise<MetaBillingOverview>>().mockResolvedValueOnce(ok('none')).mockResolvedValueOnce(ok('has_payment_method'));
    const openDialog = vi.fn(async () => {});
    const r = await show({ load, openDialog, settings: ready });
    expect(text(r)).toContain('لا توجد وسيلة دفع');
    expect(text(r)).toContain('لن تعرض ميتا إعلاناتك حتى تضيف وسيلة دفع.');
    const [add] = buttons(r, 'إضافة وسيلة دفع');
    expect(add).toBeDefined();
    await act(async () => { add!.props.onClick(); });
    expect(openDialog).toHaveBeenCalledWith('act_1234567890');
    expect(load).toHaveBeenCalledTimes(2);
    expect(text(r)).toContain('قرأنا الحساب من ميتا: توجد وسيلة دفع الآن.');
    expect(buttons(r, 'إضافة وسيلة دفع')).toHaveLength(0);
  });

  it('shows the account money, active campaigns and no button when a payment method exists', async () => {
    const r = await show({ load: async () => ok('has_payment_method') });
    const json = text(r);
    expect(json).toContain('توجد وسيلة دفع');
    expect(json).toContain('1,234.56');
    expect(json).toContain('بلا حد');
    expect(json).toContain('حملة الربيع');
    expect(json).toContain('3,000.00');
    expect(json).toContain('812.40');
    expect(json).not.toMatch(/[٠-٩]/);
    expect(buttons(r, 'إضافة وسيلة دفع')).toHaveLength(0);
  });

  it('explains a missing payment method when the pop-up cannot open here', async () => {
    const r = await show({ load: async () => ok('none'), settings: off });
    expect(buttons(r, 'إضافة وسيلة دفع')).toHaveLength(0);
    expect(text(r)).toContain('أضف وسيلة الدفع من مدير الإعلانات في ميتا');
  });

  it('words every payment state plainly in Arabic and English', () => {
    expect(paymentWords('has_payment_method', undefined, true).chip).toBe('توجد وسيلة دفع');
    expect(paymentWords('none', undefined, false).chip).toBe('No payment method');
    expect(paymentWords('unknown', 'manage_task_missing', true).line).toContain('«الإدارة»');
    expect(paymentWords('unknown', undefined, false).chip).toBe('Payment state unknown');
    expect(dialogReason({ ready: false, reason: 'other_origin', origin: 'https://pay.example.test' }, true)).toContain('https://pay.example.test');
    expect(dialogReason(ready, true)).toBe('');
  });
});
