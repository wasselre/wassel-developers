import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => false }));
import MetaAccountOverview, { currencyWords, dialogReason, paymentWords } from './MetaAccountOverview';
import { MetaBillingLoadError } from '@/lib/metaBilling/client';
import type { MetaBillingOverview } from '@/lib/metaBilling/overview';
import type { DialogSettings } from '@/lib/metaBilling/paymentDialog';

const ready: DialogSettings = { ready: true, appId: '123456789012345', origin: 'https://pay.example.test' };
const off: DialogSettings = { ready: false, reason: 'off' };
const ok = (payment: 'has_payment_method' | 'none' | 'unknown', extra: Partial<Extract<MetaBillingOverview, { state: 'ok' }>> = {}): MetaBillingOverview => ({
  state: 'ok', payment, readAt: '2026-11-15T12:00:00.000Z',
  account: { id: 'act_1234567890', currency: 'SAR', amountSpent: 1234.56, spendCap: null, balance: 25, accountStatus: 1, disableReason: null },
  campaigns: [{ metaId: '120200000000001', name: 'حملة الربيع', dailyBudget: null, lifetimeBudget: 3000, spend: 812.4 }],
  spendReadAt: '2026-11-15T09:30:00.000Z', feeOnSpend: false,
  ...extra,
});

let renderer: ReactTestRenderer | null = null;
beforeEach(() => { vi.stubGlobal('window', globalThis); });
afterEach(async () => { if (renderer) await act(async () => { renderer!.unmount(); }); renderer = null; vi.unstubAllGlobals(); });

async function show(props: Parameters<typeof MetaAccountOverview>[0]) {
  await act(async () => { renderer = create(<MemoryRouter><MetaAccountOverview allowed settings={off} preload={async () => {}} {...props} /></MemoryRouter>); });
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

  it('asks to sign in again when the session ended', async () => {
    const r = await show({ load: async () => { throw new MetaBillingLoadError('signed_out'); } });
    expect(text(r)).toContain('انتهت جلستك');
    expect(buttons(r, 'تسجيل الدخول')).toHaveLength(1);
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
    expect(text(r)).toContain('سجّل الدخول إلى فيسبوك بحساب شخص يدير المدفوعات');
    const [add] = buttons(r, 'إضافة وسيلة دفع في ميتا');
    expect(add).toBeDefined();
    await act(async () => { add!.props.onClick(); });
    expect(openDialog).toHaveBeenCalledWith('act_1234567890');
    expect(load).toHaveBeenCalledTimes(2);
    expect(text(r)).toContain('قرأنا الحساب من ميتا: توجد وسيلة دفع الآن.');
    expect(buttons(r, 'إضافة وسيلة دفع')).toHaveLength(0);
  });

  it('loads the SDK when the button is shown, and words a failed pop-up in an alert with retry', async () => {
    const preload = vi.fn(async () => {});
    const openDialog = vi.fn(async () => { throw new Error('popup_blocked'); });
    const r = await show({ load: async () => ok('none'), openDialog, preload, settings: ready });
    expect(preload).toHaveBeenCalledTimes(1);
    await act(async () => { buttons(r, 'إضافة وسيلة دفع في ميتا')[0]!.props.onClick(); });
    expect(r.root.findAll(node => node.props.role === 'alert').length).toBeGreaterThan(0);
    expect(text(r)).toContain('اسمح بالنوافذ المنبثقة');
    expect(buttons(r, 'إعادة المحاولة').length).toBeGreaterThan(0);
    // Retrying from the banner keeps the banner while Meta's window is tried again (UI-12).
    await act(async () => { await Promise.resolve(buttons(r, 'إعادة المحاولة')[0]!.props.onClick()).catch(() => undefined); });
    expect(openDialog).toHaveBeenCalledTimes(2);
    expect(r.root.findAll(node => node.props.role === 'alert').length).toBeGreaterThan(0);
  });

  it('treats an SDK that will not load as a setup problem and falls back to Meta\'s billing page', async () => {
    const r = await show({ load: async () => ok('none'), preload: async () => { throw new Error('meta_sdk_unavailable'); }, settings: ready });
    expect(buttons(r, 'إضافة وسيلة دفع في ميتا')).toHaveLength(0);
    const link = r.root.findAll(node => node.type === 'a');
    expect(link[0]?.props.href).toBe('https://business.facebook.com/billing_hub/payment_settings/?asset_id=1234567890');
    expect(link[0]?.props.target).toBe('_blank');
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
    expect(json).toContain('ريال سعودي');
    expect(json).toContain('أُنفق منذ بدء الحملة');
    expect(json).not.toMatch(/[٠-٩]/);
    expect(buttons(r, 'إضافة وسيلة دفع')).toHaveLength(0);
  });

  it('explains a missing payment method when the pop-up cannot open here, with Meta\'s billing link and no raw address', async () => {
    const r = await show({ load: async () => ok('none'), settings: { ready: false, reason: 'other_origin', origin: 'https://pay.example.test' } });
    expect(buttons(r, 'إضافة وسيلة دفع')).toHaveLength(0);
    expect(text(r)).toContain('من عنوان وصل المسجّل لدى ميتا فقط');
    expect(text(r)).not.toContain('pay.example.test');
    expect(text(r)).toContain('فتح الفوترة في مدير إعلانات ميتا');
  });

  it('tells an unpaid account to pay or change the card, and offers the pop-up to change it', async () => {
    const r = await show({ load: async () => ok('has_payment_method', { account: { ...(ok('none') as { account: never }).account, accountStatus: 3 } }), settings: ready });
    expect(text(r)).toContain('لم تستطع ميتا تحصيل المبلغ من بطاقتك');
    expect(buttons(r, 'تغيير وسيلة الدفع في ميتا')).toHaveLength(1);
    expect(text(r)).toContain('فتح الفوترة في مدير إعلانات ميتا');
  });

  it('words a disabled account\'s reason and offers only the billing page', async () => {
    const base = (ok('none') as Extract<MetaBillingOverview, { state: 'ok' }>).account;
    const r = await show({ load: async () => ok('unknown', { paymentNote: 'account_closed', account: { ...base, accountStatus: 2, disableReason: 3 } }), settings: ready });
    expect(text(r)).toContain('عطّلت ميتا هذا الحساب بسبب مخاطر في الدفع');
    expect(buttons(r, 'وسيلة دفع')).toHaveLength(0);
    expect(text(r)).toContain('فتح الفوترة في مدير إعلانات ميتا');
  });

  it('names who connected the account when the MANAGE task is missing, with Check again beside it', async () => {
    const r = await show({ load: async () => ok('unknown', { paymentNote: 'manage_task_missing', connection: { name: 'Client Co', connectedBy: { ar: 'سارة', en: 'Sara' } } }) });
    expect(text(r)).toContain('ربط سارة الحساب عبر «Client Co»');
    expect(buttons(r, 'قراءة الحالة من ميتا مجدداً')).toHaveLength(1);
    expect(buttons(r, 'وسيلة دفع')).toHaveLength(0);
  });

  it('shows the read times and follows the fee switch in its sentence', async () => {
    const off1 = await show({ load: async () => ok('has_payment_method') });
    expect(text(off1)).toContain('قُرئ من ميتا');
    expect(text(off1)).toContain('إنفاق الحملات حتى آخر استيراد');
    expect(text(off1)).toContain('ولا تخصم من محفظتك شيئاً');
    await act(async () => { renderer!.unmount(); });
    renderer = null;
    const on1 = await show({ load: async () => ok('has_payment_method', { feeOnSpend: true }) });
    expect(text(on1)).toContain('رسوم خدمتها فقط على الإنفاق الفعلي');
  });

  it('words every payment state plainly in Arabic and English', () => {
    expect(paymentWords('has_payment_method', undefined, true).chip).toBe('توجد وسيلة دفع');
    expect(paymentWords('none', undefined, false).chip).toBe('No payment method');
    expect(paymentWords('unknown', 'manage_task_missing', true).line).toContain('«الإدارة»');
    expect(paymentWords('unknown', undefined, false).chip).toBe('Payment state unknown');
    expect(dialogReason({ ready: false, reason: 'other_origin', origin: 'https://pay.example.test' }, true)).not.toContain('https://');
    expect(currencyWords('SAR', false)).toBe('Saudi riyal');
    expect(currencyWords('USD', false)).toBe('US Dollar');
    expect(dialogReason(ready, true)).toBe('');
  });
});
