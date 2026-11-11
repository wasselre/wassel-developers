import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineOrderApi } from '@/lib/whatsappLineOrders/client';
import type { WhatsAppLineOrder, WhatsAppLineOrderList, WhatsAppLineOrderState } from '@/lib/whatsappLineOrders/types';

const f = vi.hoisted(() => ({
  language: 'en',
  serviceOn: true,
  permissions: { 'whatsapp.lines.order': true, 'whatsapp.lines.cancel': true, 'whatsapp.usage.view': true } as Record<string, boolean>,
  api: { list: vi.fn(), get: vi.fn(), create: vi.fn(), cancel: vi.fn(), sendCode: vi.fn(), sendPin: vi.fn() },
}));

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => f.permissions[key] === true }));
vi.mock('@/lib/services', () => ({ serviceOn: () => f.serviceOn }));
vi.mock('@/lib/whatsappLineOrders/client', () => ({
  lineOrderApi: f.api,
  LineOrderRequestError: class extends Error { constructor(message: string, readonly code?: string, readonly reason?: string) { super(message); } },
}));

import WhatsAppAddLinePanel from './WhatsAppAddLinePanel';

const id = '123e4567-e89b-42d3-a456-426614174000';
const api = f.api as LineOrderApi;
const order = (state: WhatsAppLineOrderState = 'ordered', attempts = 0): WhatsAppLineOrder => ({
  id, kind: 'wassel', state, phone_e164: '+966555000111', connection_session: null,
  wallet_subscription_ref: null, requested_by: null, risk_notice_accepted_at: '2026-11-11T00:00:00Z',
  attempts, failure_reason: null, last_event_id: null,
  created_at: '2026-11-11T00:00:00Z', updated_at: '2026-11-11T00:00:00Z',
});
const data = (current: WhatsAppLineOrder | null = null, ordering = true): WhatsAppLineOrderList => ({
  orders: current ? [current] : [],
  settings: { ordering_enabled: ordering, line_service_configured: false, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, included_proxy_gb: 5, grace_days: 7, updated_at: '2026-11-11T00:00:00Z' },
  prices: { wassel: null, official: null },
});
const html = (current: WhatsAppLineOrder | null = null, initial = data(current)) => renderToStaticMarkup(<WhatsAppAddLinePanel api={api} initialData={initial} />);
let renderer: ReactTestRenderer | null = null;
const mount = async (current: WhatsAppLineOrder) => {
  await act(async () => { renderer = create(<WhatsAppAddLinePanel api={api} initialData={data(current)} />); });
  return renderer!;
};

beforeEach(() => {
  f.language = 'en';
  f.serviceOn = true;
  f.permissions = { 'whatsapp.lines.order': true, 'whatsapp.lines.cancel': true, 'whatsapp.usage.view': true };
  for (const mock of Object.values(f.api)) mock.mockReset();
  f.api.list.mockImplementation(async () => data(order('waiting_for_code')));
  f.api.get.mockImplementation(async () => order());
  f.api.create.mockImplementation(async () => ({ order: order() }));
  f.api.cancel.mockImplementation(async () => ({ order: order('cancelled') }));
  f.api.sendCode.mockImplementation(async () => ({ order: order('code_checking') }));
  f.api.sendPin.mockImplementation(async () => ({ order: order('code_checking') }));
});

afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const labels: Record<WhatsAppLineOrderState, [string, string]> = {
  ordered: ['Order received', 'تم استلام الطلب'],
  phone_ready: ['The phone is ready', 'الهاتف جاهز'],
  number_sent: ['Your number was sent to WhatsApp', 'أُرسل رقمك إلى واتساب'],
  waiting_for_code: ['Enter the 6-digit WhatsApp code', 'أدخل رمز واتساب المكوّن من 6 أرقام'],
  code_checking: ['WhatsApp is checking the code', 'يتحقق واتساب من الرمز'],
  pin_needed: ['Enter your 6-digit WhatsApp PIN', 'أدخل رمز واتساب PIN المكوّن من 6 أرقام'],
  registered: ['The number is registered', 'تم تسجيل الرقم'],
  linking: ['The line is being linked', 'جارٍ ربط الخط'],
  checking_number: ['The number is being checked', 'جارٍ التحقق من الرقم'],
  live: ['Your line is live', 'خطك يعمل الآن'],
  wrong_code: ['The code was not correct', 'الرمز غير صحيح'],
  code_expired: ['The code expired', 'انتهت صلاحية الرمز'],
  number_banned: ['WhatsApp banned this number', 'حظر واتساب هذا الرقم'],
  needs_help: ['A Wassel person is finishing your setup; we will contact you', 'سيتولى أحد أعضاء وصل إكمال الإعداد؛ وسنتواصل معك'],
  cancelled: ['The order was cancelled', 'أُلغي الطلب'],
};

describe('Add a WhatsApp line, in both languages', () => {
  it.each(Object.keys(labels) as WhatsAppLineOrderState[])('renders the %s state in English and Arabic', (state) => {
    f.language = 'en';
    const english = html(order(state, state === 'wrong_code' ? 2 : 0));
    expect(english).toContain(`data-order-state="${state}"`);
    expect(english).toContain(labels[state][0]);
    expect(english).toContain('dir="ltr"');
    f.language = 'ar';
    const arabic = html(order(state, state === 'wrong_code' ? 2 : 0));
    expect(arabic).toContain(`data-order-state="${state}"`);
    expect(arabic).toContain(labels[state][1]);
    expect(arabic).toContain('dir="rtl"');
  });

  it('puts the official card first and leaves only its Meta-approval slot while sign-up is off', () => {
    const out = html();
    expect(out.indexOf('<h3 class="text-base font-bold text-chocolate">Official line</h3>')).toBeLessThan(out.indexOf('<h3 class="text-base font-bold text-chocolate">Wassel line</h3>'));
    expect(out).toContain('Your own card pays Meta directly for each message');
    expect(out).toContain('Wassel monthly fee');
    expect(out.replaceAll('&#x27;', "'")).toContain("Official sign-up opens after Meta's approval.");
    expect(out).toContain('data-slot="official-signup"');
    expect(out).not.toContain('Order an official line');
  });

  it('shows the complete risk notice and unset-price wording in English', () => {
    const out = html();
    for (const text of ['unofficial WhatsApp connection', 'restrict or permanently ban', 'there is no refund', 'cannot appeal', 'broadcasts or marketing', 'Use an official line for marketing']) expect(out).toContain(text);
    expect(out.match(/Price set by Wassel before the first charge/g)).toHaveLength(2);
    expect(out).toContain('I understand and accept these risks.');
    expect(out).toContain('disabled=""');
  });

  it('shows the risk notice and unset-price wording in Arabic', () => {
    f.language = 'ar';
    const out = html();
    for (const text of ['اتصال غير رسمي بواتساب', 'يقيّد واتساب هذا الرقم أو يحظره نهائياً', 'لا يُسترد أي مبلغ', 'لا تستطيع وصل الاعتراض', 'الجماعية', 'التسويق', 'استخدم الخط الرسمي']) expect(out).toContain(text);
    expect(out.match(/يحدد وصل السعر قبل أول خصم/g)).toHaveLength(2);
    expect(out).toContain('أفهم هذه المخاطر وأوافق عليها.');
  });

  it('uses wallet prices when they exist and never supplies a fallback amount', () => {
    const initial = { ...data(), prices: { wassel: 75, official: 140 } };
    const out = html(null, initial);
    expect(out).toContain('SAR');
    expect(out).toContain('75.00');
    expect(out).toContain('140.00');
    expect(out).not.toContain('Price set by Wassel before the first charge');
  });

  it('shows code and PIN fields only in their own states', () => {
    const waiting = html(order('waiting_for_code'));
    expect(waiting).toContain('aria-label="WhatsApp code"');
    expect(waiting).toMatch(/autocomplete="one-time-code"/i);
    expect(waiting).not.toContain('aria-label="WhatsApp PIN"');
    const pin = html(order('pin_needed'));
    expect(pin).toContain('aria-label="WhatsApp PIN"');
    expect(pin).not.toContain('aria-label="WhatsApp code"');
    expect(html(order('wrong_code', 2))).toContain('Attempt 2 of 3');
    expect(html(order('wrong_code', 2))).not.toContain('type="password"');
  });

  it('shows the exact assisted-setup message and permission-controlled cancellation', () => {
    expect(html(order('needs_help'))).toContain('A Wassel person is finishing your setup; we will contact you');
    f.permissions['whatsapp.lines.cancel'] = false;
    expect(html(order('ordered'))).not.toContain('aria-label="Cancel order"');
    f.permissions['whatsapp.lines.cancel'] = true;
    expect(html(order('ordered'))).toContain('aria-label="Cancel order"');
    expect(html(order('cancelled'))).not.toContain('aria-label="Cancel order"');
    expect(html(order('number_banned'))).not.toContain('aria-label="Cancel order"');
  });

  it('keeps a 360px layout single-column with shrinkable content', () => {
    const out = renderToStaticMarkup(<div style={{ width: '360px' }}><WhatsAppAddLinePanel api={api} initialData={data(order('waiting_for_code'))} /></div>);
    expect(out).toContain('width:360px');
    expect(out).toContain('grid grid-cols-1 lg:grid-cols-2');
    expect(out).toContain('grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3');
    expect(out).toContain('max-w-5xl min-w-0');
    expect(out).toContain('break-words');
  });

  it('hides the panel when its service or company ordering switch is off', () => {
    f.serviceOn = false;
    expect(html()).toBe('');
    f.serviceOn = true;
    expect(html(null, data(null, false))).toBe('');
    f.permissions = { 'whatsapp.usage.view': true };
    expect(html(order('ordered'))).toContain('Your line orders');
    expect(html(order('ordered'))).not.toContain('Order a Wassel line');
  });
});

describe('one-time browser input and polling', () => {
  function storageSpy() {
    const Base = globalThis.Storage ?? class { setItem(_key: string, _value: string) {} };
    vi.stubGlobal('Storage', Base);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined);
    vi.stubGlobal('localStorage', new Base());
    vi.stubGlobal('sessionStorage', new Base());
    return spy;
  }

  it.each([
    { state: 'waiting_for_code' as const, label: 'WhatsApp code', method: 'sendCode' as const },
    { state: 'pin_needed' as const, label: 'WhatsApp PIN', method: 'sendPin' as const },
  ])('clears the $label on submission, sends it once, and never stores it', async ({ state, label, method }) => {
    const setItem = storageSpy();
    f.api.list.mockImplementation(async () => data(order(state)));
    const view = await mount(order(state));
    const input = () => view.root.find((node) => node.type === 'input' && node.props['aria-label'] === label);
    act(() => { input().props.onChange({ target: { value: '12a34567' } }); });
    expect(input().props.value).toBe('123456');
    let finish!: (value: { order: WhatsAppLineOrder }) => void;
    f.api[method].mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const form = view.root.findByType('form');
    await act(async () => {
      form.props.onSubmit({ preventDefault: vi.fn() });
      await Promise.resolve();
    });
    expect(f.api[method]).toHaveBeenCalledWith(id, '123456');
    expect(f.api[method]).toHaveBeenCalledTimes(1);
    expect(input().props.value).toBe('');
    expect(JSON.stringify(view.toJSON())).not.toContain('123456');
    await act(async () => { form.props.onSubmit({ preventDefault: vi.fn() }); await Promise.resolve(); });
    expect(f.api[method]).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ order: order('code_checking') }); await Promise.resolve(); });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('polls the open order every five seconds', async () => {
    vi.useFakeTimers();
    await mount(order('waiting_for_code'));
    expect(f.api.list).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(4999); });
    expect(f.api.list).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(f.api.list).toHaveBeenCalledTimes(2);
  });
});
