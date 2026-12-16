import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineOrderApi } from '@/lib/whatsappLineOrders/client';
import type { WhatsAppLineOrder, WhatsAppLineOrderList, WhatsAppLineOrderState } from '@/lib/whatsappLineOrders/types';

const f = vi.hoisted(() => ({
  language: 'en',
  serviceOn: true,
  signupOn: false,
  permissions: { 'whatsapp.lines.order': true, 'whatsapp.lines.cancel': true, 'whatsapp.usage.view': true } as Record<string, boolean>,
  api: { list: vi.fn(), get: vi.fn(), create: vi.fn(), cancel: vi.fn(), sendCode: vi.fn(), sendPin: vi.fn(), pinForgotten: vi.fn() },
}));

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => f.permissions[key] === true }));
vi.mock('@/lib/services', () => ({ serviceOn: () => f.serviceOn }));
// Each test states the sign-up switch it means instead of inheriting the shipped one.
vi.mock('@/lib/whatsappCloud/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/whatsappCloud/client')>();
  return { ...actual, cloudCapability: () => ({ ...actual.cloudCapability(), signupEnabled: f.signupOn }) };
});
vi.mock('@/lib/whatsappLineOrders/client', () => ({
  lineOrderApi: f.api,
  LineOrderRequestError: class extends Error { constructor(message: string, readonly code?: string, readonly reason?: string) { super(message); } },
}));

import WhatsAppAddLinePanel from './WhatsAppAddLinePanel';
import { TextField } from '@/components/ui/standard/Field';

const id = '123e4567-e89b-42d3-a456-426614174000';
const api = f.api as LineOrderApi;
const order = (state: WhatsAppLineOrderState = 'ordered', attempts = 0): WhatsAppLineOrder => ({
  id, kind: 'wassel', state, phone_e164: '+966555000111', connection_session: null, code_entry: 'app',
  wallet_subscription_ref: null, requested_by: null, risk_notice_accepted_at: '2026-11-11T00:00:00Z',
  attempts, failure_reason: null, last_event_id: null,
  created_at: '2026-11-11T00:00:00Z', updated_at: '2026-11-11T00:00:00Z',
});
const data = (current: WhatsAppLineOrder | null = null, ordering = true, automation = true): WhatsAppLineOrderList => ({
  orders: current ? [current] : [],
  settings: { ordering_enabled: ordering, new_contact_daily_cap: 20, gentle_period_days: 14, gentle_new_contact_daily_cap: 5, included_proxy_gb: 5, grace_days: 7, updated_at: '2026-11-11T00:00:00Z' },
  prices: { wassel: null, official: null },
  wassel_module_on: true, line_service_available: automation, line_service_automation: automation,
});
const html = (current: WhatsAppLineOrder | null = null, initial = data(current)) => renderToStaticMarkup(<WhatsAppAddLinePanel api={api} initialData={initial} usage={null} />);
let renderer: ReactTestRenderer | null = null;
const mount = async (current: WhatsAppLineOrder) => {
  await act(async () => { renderer = create(<WhatsAppAddLinePanel api={api} initialData={data(current)} usage={null} />); });
  return renderer!;
};

beforeEach(() => {
  // The card's ⓘ reads the screen width; this test runs without a browser.
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  f.language = 'en';
  f.serviceOn = true;
  f.signupOn = false;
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
  waiting_for_code: ['Waiting for the 6-digit WhatsApp code', 'بانتظار رمز واتساب المكوّن من 6 أرقام'],
  code_checking: ['WhatsApp is checking the code', 'يتحقق واتساب من الرمز'],
  pin_needed: ['WhatsApp asks for the 6-digit PIN', 'يطلب واتساب رمز PIN المكوّن من 6 أرقام'],
  registered: ['The number is registered', 'تم تسجيل الرقم'],
  linking: ['The line is being linked', 'جارٍ ربط الخط'],
  checking_number: ['The number is being checked', 'جارٍ التحقق من الرقم'],
  live: ['Your line is live', 'خطك يعمل الآن'],
  wrong_code: ['The code was not correct', 'الرمز غير صحيح'],
  code_expired: ['The code expired', 'انتهت صلاحية الرمز'],
  number_banned: ['WhatsApp banned this number', 'حظر واتساب هذا الرقم'],
  needs_help: ['A Wassel person is finishing your setup', 'يكمل أحد أعضاء وصل الإعداد'],
  cancelled: ['The order was cancelled', 'أُلغي الطلب'],
};

describe('Add a WhatsApp line, in both languages', () => {
  it('folds a cancelled order into «Earlier orders» instead of showing it as the current one (Saad, 12 Dec 2026)', () => {
    const english = html(order('cancelled'));
    expect(english).toContain('Earlier orders (1)');
    expect(english).not.toContain('Your line order');
    expect(english).not.toContain('data-order-state="cancelled"');
    f.language = 'ar';
    expect(html(order('cancelled'))).toContain('طلبات سابقة (1)');
    // Beside a current order, the cancelled one is history and the current one is shown.
    f.language = 'en';
    const both = renderToStaticMarkup(<WhatsAppAddLinePanel api={api} usage={null} initialData={{ ...data(order('waiting_for_code')), orders: [order('waiting_for_code'), { ...order('cancelled'), id: 'old', phone_e164: '+966555000222' }] }} />);
    expect(both).toContain('Your line order');
    expect(both).toContain('data-order-state="waiting_for_code"');
    expect(both).toContain('Earlier orders (1)');
    expect(both).not.toContain('+966555000222');
    expect(both).not.toContain('aria-pressed');
  });

  it('draws the setup as one connected chain: done steps ticked, the current one marked (Saad, 12 Dec 2026)', () => {
    const out = html(order('waiting_for_code'));
    expect(out).toContain('aria-label="Line setup steps"');
    expect(out.match(/wa-chain__step--done/g)).toHaveLength(2);
    expect(out).toMatch(/wa-chain__step--current" aria-current="step"><span class="wa-chain__marker" aria-hidden="true">3<\/span><span class="wa-chain__label">WhatsApp code</);
    expect(html(order('live')).match(/wa-chain__step--done/g)).toHaveLength(6);
  });

  it.each((Object.keys(labels) as WhatsAppLineOrderState[]).filter((state) => state !== 'cancelled'))('renders the %s state in English and Arabic', (state) => {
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
    f.signupOn = false;
    f.permissions['whatsapp.official.connect'] = true; // even someone who may connect sees only the slot while off
    const out = html();
    expect(out.indexOf('>Official line</h3>')).toBeLessThan(out.indexOf('>Wassel line</h3>'));
    expect(out).toContain('Your own card pays Meta directly for each message');
    expect(out).toContain('Wassel monthly fee');
    expect(out.replaceAll('&#x27;', "'")).toContain("Official sign-up opens after Meta's approval.");
    expect(out).toContain('data-slot="official-signup"');
    expect(out).not.toContain('Order an official line');
  });

  it('keeps the Meta-approval slot for someone without the connect permission, even with sign-up on', () => {
    f.signupOn = true;
    const out = renderToStaticMarkup(<WhatsAppAddLinePanel api={api} initialData={data()} usage={null} officialSignup={<span>official sign-up button</span>} />);
    expect(out.replaceAll('&#x27;', "'")).toContain("Official sign-up opens after Meta's approval.");
    expect(out).not.toContain('official sign-up button');
  });

  it('puts the sign-up button in its slot once sign-up is on, for someone who may connect', () => {
    f.signupOn = true;
    f.permissions['whatsapp.official.connect'] = true;
    const out = renderToStaticMarkup(<WhatsAppAddLinePanel api={api} initialData={data()} usage={null} officialSignup={<span>official sign-up button</span>} />);
    expect(out).toContain('data-slot="official-signup"');
    expect(out).toContain('official sign-up button');
    expect(out.replaceAll('&#x27;', "'")).not.toContain("Official sign-up opens after Meta's approval.");
  });

  it('draws only its own half on each page of «الخطوط» (Wassel line / official line, 12 Dec 2026)', () => {
    f.signupOn = true;
    f.permissions['whatsapp.official.connect'] = true;
    const wassel = renderToStaticMarkup(<WhatsAppAddLinePanel kind="wassel" api={api} initialData={data()} usage={null} officialSignup={<span>official sign-up button</span>} />);
    expect(wassel).toContain('>Order a Wassel line</h3>');
    expect(wassel).not.toContain('official sign-up button');
    expect(wassel).not.toContain('Wassel monthly fee');
    expect(wassel).not.toContain('>Add a line</h2>');
    const official = renderToStaticMarkup(<WhatsAppAddLinePanel kind="official" api={api} initialData={data()} usage={<span>usage card</span>} officialSignup={<span>official sign-up button</span>} />);
    expect(official).toContain('>Connect an official line</h3>');
    expect(official).toContain('official sign-up button');
    expect(official).toContain('Wassel monthly fee');
    expect(official).not.toContain('Before ordering a Wassel line');
    expect(official).not.toContain('usage card');
    // Without the connect key the official half is not this person's to see.
    f.permissions['whatsapp.official.connect'] = false;
    expect(renderToStaticMarkup(<WhatsAppAddLinePanel kind="official" api={api} initialData={data()} usage={null} />)).toBe('');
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
    expect(out).toContain('SAR\u00a075.00 a month');
    expect(out).toContain('SAR\u00a0140.00 a month');
    f.language = 'ar';
    expect(html(null, initial)).toContain('\u2067\u206675.00\u2069\u00a0ر.س\u061c\u2069 شهرياً');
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
    const help = html(order('needs_help'));
    expect(help).toContain('A Wassel person will phone you during working hours (Sunday to Thursday, 8 am to 6 pm Riyadh time) to finish the setup.');
    expect(help.match(/A Wassel person is finishing your setup/g)).toHaveLength(1);
    expect(help).not.toContain('<ol');
    f.permissions['whatsapp.lines.cancel'] = false;
    expect(html(order('ordered'))).not.toContain('Cancel order');
    f.permissions['whatsapp.lines.cancel'] = true;
    expect(html(order('ordered'))).toContain('Cancel order');
    expect(html(order('cancelled'))).not.toContain('Cancel order');
    expect(html(order('number_banned'))).not.toContain('Cancel order');
  });

  it('keeps a 360px layout single-column with shrinkable content', () => {
    const out = renderToStaticMarkup(<div style={{ width: '360px' }}><WhatsAppAddLinePanel api={api} initialData={data(order('waiting_for_code'))} /></div>);
    expect(out).toContain('width:360px');
    expect(out).toContain('wa-choose'); // one column, two from 720px of room (container query)
    expect(out).toContain('wa-chain-frame'); // the chain turns into a column below 520px of room
    expect(out).toContain('max-w-5xl min-w-0');
    expect(out).toContain('break-words');
  });

  it('hides the panel when its service or company ordering switch is off', () => {
    f.serviceOn = false;
    expect(html()).toBe('');
    f.serviceOn = true;
    const off = html(null, data(null, false));
    expect(off).toContain('Ordering Wassel lines is not switched on for your company yet.');
    expect(off).not.toContain('Order a Wassel line');
    f.permissions = { 'whatsapp.usage.view': true };
    expect(html(order('ordered'))).toContain('Your line order');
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

type Node = { children: Array<Node | string> };
const textOf = (node: Node): string => node.children.map((child) => typeof child === 'string' ? child : textOf(child)).join('');

describe('review round 1 corrections', () => {
  it('in assisted setup, says a Wassel person will call for the code and shows no code box', () => {
    const out = html(order('waiting_for_code'), data(order('waiting_for_code'), true, false));
    expect(out).toContain('A Wassel person will phone you during working hours (Sunday to Thursday, 8 am to 6 pm Riyadh time) and ask for the code that arrives by SMS. Never share it with anyone else.');
    expect(out).not.toContain('aria-label="WhatsApp code"');
    f.language = 'ar';
    expect(html(order('waiting_for_code'), data(order('waiting_for_code'), true, false))).toContain('سيتصل بك أحد أعضاء وصل هاتفياً');
  });

  it('words stopping a live line as stopping it, with the fee ending at period end', async () => {
    f.api.list.mockImplementation(async () => data(order('live')));
    const view = await mount(order('live'));
    const stop = view.root.findAll((node) => node.type === 'button' && textOf(node as unknown as Node).includes('Stop this line'))[0]!;
    act(() => { stop.props.onClick(); });
    const text = JSON.stringify(view.toJSON());
    expect(text).toContain('its monthly fee ends at the end of the current period');
    expect(text).toContain('Keep the line');
  });

  it('shows a plain sentence, never the raw server message, when an order fails', async () => {
    const { LineOrderRequestError } = await import('@/lib/whatsappLineOrders/client');
    f.api.create.mockRejectedValueOnce(new LineOrderRequestError('duplicate_open_order: raw database text', 'duplicate_open_order'));
    f.api.list.mockImplementation(async () => data(order('cancelled')));
    const view = await mount(order('cancelled'));
    const phone = view.root.findAllByType(TextField).find((node) => node.props.label === 'Phone number with country code')!;
    act(() => { phone.props.onChange('+966500000001'); });
    const tick = view.root.find((node) => node.type === 'input' && node.props.type === 'checkbox');
    act(() => { tick.props.onChange({ target: { checked: true } }); });
    const orderButton = view.root.findAll((node) => node.type === 'button' && textOf(node as unknown as Node).includes('Order a Wassel line'))[0]!;
    await act(async () => { orderButton.props.onClick(); await Promise.resolve(); });
    const text = JSON.stringify(view.toJSON());
    expect(text).toContain('This number already has a line or an open order.');
    expect(text).not.toContain('raw database text');
  });

  it('offers a retry when the orders cannot be loaded, instead of a blank page', async () => {
    f.permissions = { 'whatsapp.lines.order': true };
    f.api.list.mockRejectedValue(new Error('network'));
    let view!: ReactTestRenderer;
    await act(async () => { view = create(<WhatsAppAddLinePanel api={api} usage={null} />); });
    await act(async () => { await Promise.resolve(); });
    renderer = view;
    const text = JSON.stringify(view.toJSON());
    expect(text).toContain('Line orders could not be loaded. Nothing changed.');
    expect(text).toContain('Try again');
  });

  it('shows no code box for an order a Wassel person is setting up, even when the line service is connected', () => {
    const personOrder = { ...order('waiting_for_code'), code_entry: 'person' as const };
    const out = html(personOrder, data(personOrder, true, true));
    expect(out).toContain('and ask for the code that arrives by SMS.');
    expect(out).not.toContain('aria-label="WhatsApp code"');
  });

  it('keeps one main button while the app asks for a code', () => {
    const out = html(order('waiting_for_code'));
    expect(out.match(/background:#6B4226/g)).toHaveLength(1);
  });

  it('hides the Wassel card when the company plan has no WhatsApp line module', () => {
    const out = html(null, { ...data(), wassel_module_on: false });
    expect(out).not.toContain('Order a Wassel line');
    expect(out).toContain('Wassel lines are not part of your company’s plan yet.');
  });

  it('shows Saudi numbers as 050 000 1234 and names what the fee includes', () => {
    const out = html(order('ordered'));
    expect(out).toContain('055 500 0111');
    expect(out).not.toContain('+966555000111');
    expect(out).toContain('includes the cloud phone and 5 GB of data a month');
  });
});

describe('automatic setup (Sales V1 S3)', () => {
  it('asks the client for the SMS code and says the cloud phone enters it', () => {
    const out = html(order('waiting_for_code'));
    expect(out).toContain('Type it here and the cloud phone enters it in WhatsApp for you.');
    expect(out).not.toContain('A Wassel person will call you');
    f.language = 'ar';
    expect(html(order('waiting_for_code'))).toContain('وسيُدخله الهاتف السحابي في واتساب نيابةً عنك');
  });

  it('shows no code box while WhatsApp is between codes, and says what happens next', () => {
    for (const state of ['wrong_code', 'code_expired', 'code_checking'] as const) {
      expect(html(order(state, 1))).not.toContain('aria-label="WhatsApp code"');
    }
    expect(html(order('wrong_code', 1))).toContain('type the code again when the code box appears');
    expect(html(order('code_expired'))).toContain('The cloud phone is asking WhatsApp for a new one');
    expect(html(order('code_checking'))).toContain('The cloud phone is entering the code in WhatsApp now.');
  });

  it("shows WhatsApp's waiting time when it limits the code (robot test B run 4)", () => {
    const limited = { ...order('needs_help'), code_entry: 'person' as const, failure_reason: 'automation:enter_number:sms_limited_wait_22h_42m' };
    const out = html(limited, data(limited));
    expect(out).toContain('WhatsApp says wait 22 h 42 min before it sends a new code to this number.');
    expect(out).not.toContain('sms_limited');
    f.language = 'ar';
    expect(html(limited, data(limited))).toContain('يطلب واتساب الانتظار 22 ساعة و42 دقيقة');
    f.language = 'en';
  });

  it('names the step where the automation stopped when a Wassel person takes over', () => {
    const helped = { ...order('needs_help'), code_entry: 'person' as const, failure_reason: 'automation:enter_number:unexpected_screen' };
    const out = html(helped, data(helped));
    expect(out).toContain('The automatic setup stopped while entering your number in WhatsApp. A Wassel person is finishing it');
    expect(out).not.toContain('unexpected_screen');
    // The phone's Saudi internet (line service step set_proxy) has its own plain words.
    const proxy = { ...order('needs_help'), code_entry: 'person' as const, failure_reason: 'automation:set_proxy:proxy_details_missing' };
    expect(html(proxy, data(proxy))).toMatch(/stopped while setting the phone(&#x27;|')s Saudi internet\./);
    expect(html(proxy, data(proxy))).not.toContain('proxy_details_missing');
    f.language = 'ar';
    expect(html(helped, data(helped))).toContain('توقّف الإعداد التلقائي أثناء إدخال رقمك في واتساب');
    expect(html(proxy, data(proxy))).toContain('توقّف الإعداد التلقائي أثناء ضبط الإنترنت السعودي للهاتف');
    const plain = { ...order('needs_help'), failure_reason: 'needs_help' };
    expect(html(plain, data(plain))).not.toContain('stopped while');
  });

  it('shows the line’s own limits from Wassel HQ, else the company’s', () => {
    const live = order('waiting_for_code');
    const company = html(live, { ...data(live), settings: { ...data(live).settings, project_sends_per_hour: 30 } });
    expect(company).toContain('Limits for this line');
    expect(company).toMatch(/New chats the assistant starts a day<\/dt><dd[^>]*><bdi>20</);
    expect(company).toMatch(/in the gentle period \(first 14 days\)<\/dt><dd[^>]*><bdi>5</);
    expect(company).toMatch(/Projects sent an hour<\/dt><dd[^>]*><bdi>30</);
    // What the limits mean is behind the ⓘ beside their title (P13.S7.1).
    expect(company).toMatch(/aria-label="[^"]*Limits for this line[^"]*"/);
    const own = { ...data(live), line_caps: { '+966555000111': { new_contact_daily_cap: 8, gentle_period_days: 7, gentle_new_contact_daily_cap: 3, project_sends_per_hour: 10, included_proxy_gb: 5, grace_days: 7 } } };
    const out = html(live, own);
    expect(out).toMatch(/New chats the assistant starts a day<\/dt><dd[^>]*><bdi>8</);
    expect(out).toContain('(first 7 days)');
    expect(out).not.toMatch(/<dd[^>]*dir="ltr"/);
    expect(html(order('cancelled'))).not.toContain('Limits for this line');
    f.language = 'ar';
    expect(html(live, own)).toContain('حدود هذا الخط');
  });
});

describe('review round 1 (Sales V1 S3)', () => {
  it('tells the client a code was wrong and which attempt it was, without hiding the code box', () => {
    const wrong = { ...order('waiting_for_code', 1), failure_reason: 'wrong_code' };
    const out = html(wrong, data(wrong));
    expect(out).toContain('WhatsApp did not accept the last code (attempt 1 of 3). Check the SMS and type it again. After the third attempt a Wassel person takes over.');
    expect(out).toContain('aria-label="WhatsApp code"');
    f.language = 'ar';
    expect(html(wrong, data(wrong))).toContain('لم يقبل واتساب الرمز الأخير (المحاولة 1 من 3). تحقق من الرسالة واكتبه مرة أخرى. بعد المحاولة الثالثة يتولى موظف من وصل.');
  });

  it('tells the client a PIN was wrong and offers a person when they do not remember it', async () => {
    const pinOrder = { ...order('pin_needed'), wrong_pins: 1 };
    f.api.pinForgotten.mockImplementation(async () => ({ order: pinOrder }));
    f.api.list.mockImplementation(async () => data(pinOrder));
    const out = html(pinOrder, data(pinOrder));
    expect(out).toContain('WhatsApp did not accept the PIN (attempt 1 of 2)');
    expect(out).toContain('I do not remember the PIN');
    const renderer = await mount(pinOrder);
    const words = (node: { children: unknown[] }): string => node.children.map((child) => typeof child === 'string' ? child : words(child as { children: unknown[] })).join('');
    const button = renderer.root.findAllByType('button').find((node) => words(node).includes('I do not remember the PIN'))!;
    await act(async () => { button.props.onClick(); await Promise.resolve(); });
    expect(f.api.pinForgotten).toHaveBeenCalledWith(id);
    expect(JSON.stringify(renderer.toJSON())).toContain('entering the PIN');
  });

  it('puts the code box right under the order and folds the new-line form while a line is being set up', () => {
    const out = html(order('waiting_for_code'));
    expect(out.indexOf('aria-label="WhatsApp code"')).toBeLessThan(out.indexOf('Official line'));
    expect(out).toContain('Order another line');
    expect(out).not.toContain('aria-label="Phone number with country code"');
    expect(out).toContain('Now: Waiting for the 6-digit WhatsApp code');
    expect(out).not.toContain('<ol class="grid');
  });

  it('says what happens before ordering', () => {
    const out = html(null);
    expect(out).toContain('What happens next');
    expect(out).toContain('is signed out');
    expect(out).toContain('arrives by SMS within minutes');
    expect(out).toContain('two-step PIN');
    expect(out).toContain('business name goes on this number’s WhatsApp profile');
    expect(out.indexOf('What happens next')).toBeLessThan(out.indexOf('Order a Wassel line'));
  });

  it('says a person will ask for the code by phone when setup has passed to a person', () => {
    const helped = { ...order('needs_help'), code_entry: 'person' as const, failure_reason: 'automation:type_code:three_wrong_codes' };
    const out = html(helped, data(helped));
    expect(out).toContain('will phone you during working hours');
    expect(out).toContain('they ask for it on that call');
  });

  it('says which region «Earlier orders» opens and whether it is open', () => {
    const out = renderToStaticMarkup(<WhatsAppAddLinePanel api={api} usage={null} initialData={{ ...data(order('waiting_for_code')), orders: [order('waiting_for_code'), { ...order('cancelled'), id: 'old' }] }} />);
    expect(out).toMatch(/aria-expanded="false" aria-controls="line-order-history"/);
    expect(out).not.toContain('id="line-order-history"');
  });
});
