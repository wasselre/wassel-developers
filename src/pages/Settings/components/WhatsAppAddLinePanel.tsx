import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BadgeCheck, Check, Circle, Phone, Plus, ShieldAlert, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { whatsappLineServiceCapability } from '@/lib/isolation/whatsappLineService';
import { serviceOn } from '@/lib/services';
import { lineOrderApi, LineOrderRequestError, type LineOrderApi } from '@/lib/whatsappLineOrders/client';
import type { WhatsAppLineOrder, WhatsAppLineOrderKind, WhatsAppLineOrderList, WhatsAppLineOrderState } from '@/lib/whatsappLineOrders/types';
import { Button, Field, Panel, inputClass, useIsAr } from '../Workspaces/ui';

const SERVICE_PATH = '/api/whatsapp/line-order';
const TERMINAL: WhatsAppLineOrderState[] = ['cancelled', 'number_banned'];
const PROGRESS: WhatsAppLineOrderState[] = ['ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'live'];

const STATE_TEXT: Record<WhatsAppLineOrderState, { en: string; ar: string }> = {
  ordered: { en: 'Order received', ar: 'تم استلام الطلب' },
  phone_ready: { en: 'The phone is ready', ar: 'الهاتف جاهز' },
  number_sent: { en: 'Your number was sent to WhatsApp', ar: 'أُرسل رقمك إلى واتساب' },
  waiting_for_code: { en: 'Enter the 6-digit WhatsApp code', ar: 'أدخل رمز واتساب المكوّن من 6 أرقام' },
  code_checking: { en: 'WhatsApp is checking the code', ar: 'يتحقق واتساب من الرمز' },
  pin_needed: { en: 'Enter your 6-digit WhatsApp PIN', ar: 'أدخل رمز واتساب PIN المكوّن من 6 أرقام' },
  registered: { en: 'The number is registered', ar: 'تم تسجيل الرقم' },
  linking: { en: 'The line is being linked', ar: 'جارٍ ربط الخط' },
  checking_number: { en: 'The number is being checked', ar: 'جارٍ التحقق من الرقم' },
  live: { en: 'Your line is live', ar: 'خطك يعمل الآن' },
  wrong_code: { en: 'The code was not correct', ar: 'الرمز غير صحيح' },
  code_expired: { en: 'The code expired', ar: 'انتهت صلاحية الرمز' },
  number_banned: { en: 'WhatsApp banned this number', ar: 'حظر واتساب هذا الرقم' },
  needs_help: { en: 'A Wassel person is finishing your setup; we will contact you', ar: 'سيتولى أحد أعضاء وصل إكمال الإعداد؛ وسنتواصل معك' },
  cancelled: { en: 'The order was cancelled', ar: 'أُلغي الطلب' },
};

function stateText(state: WhatsAppLineOrderState, ar: boolean): string {
  return STATE_TEXT[state][ar ? 'ar' : 'en'];
}

function monthlyPrice(value: number | null, ar: boolean): string {
  if (value === null) return ar ? 'يحدد وصل السعر قبل أول خصم' : 'Price set by Wassel before the first charge';
  const amount = new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA', { style: 'currency', currency: 'SAR' }).format(value);
  return `${amount} ${ar ? 'شهرياً' : 'monthly'}`;
}

function progressIndex(state: WhatsAppLineOrderState): number {
  if (state === 'wrong_code' || state === 'code_expired') return PROGRESS.indexOf('waiting_for_code');
  if (state === 'number_banned') return PROGRESS.indexOf('checking_number');
  const index = PROGRESS.indexOf(state);
  return index < 0 ? 0 : index;
}

function failureText(order: WhatsAppLineOrder, ar: boolean): string | null {
  if (order.state === 'needs_help') return stateText(order.state, ar);
  if (order.state === 'wrong_code') {
    return ar
      ? `لم يقبل واتساب الرمز. المحاولة ${order.attempts} من 3. انتظر رمزاً جديداً ثم أدخله هنا.`
      : `WhatsApp did not accept the code. Attempt ${order.attempts} of 3. Wait for a new code, then enter it here.`;
  }
  if (order.state === 'code_expired') return ar ? 'انتظر رمزاً جديداً ثم أدخله هنا.' : 'Wait for a new code, then enter it here.';
  if (order.state === 'number_banned') return ar ? 'لا يمكن إكمال إعداد هذا الرقم. لا يُسترد مبلغ الحظر، ولا تستطيع وصل الاعتراض عليه.' : 'This number cannot be set up. A ban is not refunded, and Wassel cannot appeal it.';
  return null;
}

export interface WhatsAppAddLinePanelProps {
  api?: LineOrderApi;
  initialData?: WhatsAppLineOrderList;
  officialSignup?: ReactNode;
}

export default function WhatsAppAddLinePanel({ api = lineOrderApi, initialData, officialSignup }: WhatsAppAddLinePanelProps) {
  const ar = useIsAr();
  const canOrder = useHas('technical', 'whatsapp.lines.order');
  const canCancel = useHas('technical', 'whatsapp.lines.cancel');
  const canUsage = useHas('technical', 'whatsapp.usage.view');
  const canRead = canOrder || canCancel || canUsage;
  const [data, setData] = useState<WhatsAppLineOrderList | null>(initialData ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initialData);
  const actionLock = useRef(false);

  useEffect(() => {
    if (!serviceOn(SERVICE_PATH) || !canRead) return;
    let alive = true;
    const load = async () => {
      try {
        const next = await api.list();
        if (alive) { setData(next); setError(null); }
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    const timer = globalThis.setInterval(() => void load(), 5000);
    return () => { alive = false; globalThis.clearInterval(timer); };
  }, [api, canRead]);

  if (!serviceOn(SERVICE_PATH) || !canRead) return null;
  if (loading && !data) return <p className="text-sm text-charcoal/70" role="status">{ar ? 'جارٍ تحميل طلبات الخطوط…' : 'Loading line orders…'}</p>;
  if (!data || !data.settings.ordering_enabled) return null;

  const orders = data.orders;
  const selected = orders.find((order) => order.id === selectedId)
    ?? orders.find((order) => !TERMINAL.includes(order.state))
    ?? orders[0]
    ?? null;

  const saveOrder = (order: WhatsAppLineOrder) => {
    setSelectedId(order.id);
    setData((current) => current ? { ...current, orders: [order, ...current.orders.filter((row) => row.id !== order.id)] } : current);
  };

  const create = async (kind: WhatsAppLineOrderKind) => {
    if (actionLock.current || !canOrder || !phone.trim() || (kind === 'wassel' && !riskAccepted)) return;
    actionLock.current = true;
    setBusy(`create:${kind}`);
    setError(null);
    try {
      const response = await api.create(kind, phone.trim(), kind === 'wassel' ? riskAccepted : false);
      saveOrder(response.order);
      setPhone('');
      setRiskAccepted(false);
    } catch (cause) {
      setError(cause instanceof LineOrderRequestError && cause.code === 'INSUFFICIENT_FUNDS'
        ? (ar ? 'رصيد المحفظة غير كافٍ لهذا الطلب.' : 'The wallet balance is too low for this order.')
        : cause instanceof Error ? cause.message : String(cause));
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  };

  const cancel = async (order: WhatsAppLineOrder) => {
    if (actionLock.current || !canCancel) return;
    actionLock.current = true;
    setBusy(`cancel:${order.id}`);
    setError(null);
    try {
      saveOrder((await api.cancel(order.id)).order);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  };

  const sendSecret = async (kind: 'code' | 'pin') => {
    const value = kind === 'code' ? code : pin;
    if (!selected || actionLock.current || !canOrder || !/^\d{6}$/.test(value)) return;
    actionLock.current = true;
    setBusy(kind);
    setError(null);
    if (kind === 'code') setCode(''); else setPin('');
    try {
      const response = kind === 'code' ? await api.sendCode(selected.id, value) : await api.sendPin(selected.id, value);
      saveOrder(response.order);
    } catch (cause) {
      setError(cause instanceof LineOrderRequestError && cause.code === 'NOT_CONFIGURED'
        ? (ar ? 'سيتولى أحد أعضاء وصل إكمال الإعداد؛ وسنتواصل معك' : stateText('needs_help', false))
        : cause instanceof Error ? cause.message : String(cause));
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  };

  const submitSecret = (event: FormEvent, kind: 'code' | 'pin') => {
    event.preventDefault();
    void sendSecret(kind);
  };

  return <section className="max-w-5xl min-w-0 space-y-5" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'إضافة خط واتساب' : 'Add a WhatsApp line'}>
    <div className="min-w-0">
      <h2 className="text-xl font-bold text-chocolate">{ar ? 'إضافة خط' : 'Add a line'}</h2>
      <p className="text-sm text-charcoal/70 mt-1">{ar ? 'اختر الخط الرسمي من ميتا أو خط وصل على هاتف سحابي.' : 'Choose Meta’s official line or a Wassel line on a cloud phone.'}</p>
    </div>
    {error && <p role="alert" className="rounded-xl p-3 bg-red-50 text-red-800 text-sm break-words">{error}</p>}
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
      <Panel title={ar ? 'الخط الرسمي' : 'Official line'} hint={ar ? 'واتساب الرسمي من ميتا. تدفع تكلفة الرسائل من بطاقتك مباشرة إلى ميتا، وتدفع لـ وصل رسوماً شهرية.' : 'Official WhatsApp from Meta. Your own card pays Meta directly for each message; Wassel charges a separate monthly fee.'}>
        <div className="space-y-4 min-w-0">
          <BadgeCheck className="text-green-700" size={28} />
          <p className="text-sm"><span className="font-semibold">{ar ? 'رسوم وصل الشهرية: ' : 'Wassel monthly fee: '}</span>{monthlyPrice(data.prices.official, ar)}</p>
          <div data-slot="official-signup" className="min-w-0">
            {whatsappLineServiceCapability.officialSignupEnabled ? officialSignup : <p className="rounded-xl bg-sand/20 p-3 text-sm">{ar ? 'يفتح التسجيل الرسمي بعد موافقة ميتا.' : "Official sign-up opens after Meta's approval."}</p>}
          </div>
        </div>
      </Panel>
      <Panel title={ar ? 'خط وصل' : 'Wassel line'} hint={ar ? 'واتساب العادي على هاتف سحابي تديره وصل، برسم شهري ثابت. السعر يشمل الاتصال بالهاتف السحابي.' : 'Normal WhatsApp on a cloud phone Wassel runs, for a flat monthly fee. Cloud-phone connectivity is included.'}>
        <div className="space-y-4 min-w-0">
          <Phone className="text-copper" size={28} />
          <p className="text-sm"><span className="font-semibold">{ar ? 'الرسم الشهري: ' : 'Flat monthly fee: '}</span>{monthlyPrice(data.prices.wassel, ar)}</p>
          {canOrder && <>
            <Field label={ar ? 'رقم الهاتف مع رمز الدولة' : 'Phone number with country code'}>
              <input aria-label={ar ? 'رقم الهاتف مع رمز الدولة' : 'Phone number with country code'} type="tel" dir="ltr" className={inputClass} placeholder="+9665…" value={phone} onChange={(event) => setPhone(event.target.value)} />
            </Field>
            <fieldset className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
              <legend className="px-1 text-sm font-bold flex items-center gap-1.5"><ShieldAlert size={16} />{ar ? 'قبل طلب خط وصل' : 'Before ordering a Wassel line'}</legend>
              <ul className="list-disc ps-5 text-sm space-y-1.5">
                <li>{ar ? 'هذا اتصال غير رسمي بواتساب.' : 'This is an unofficial WhatsApp connection.'}</li>
                <li>{ar ? 'يمكن أن يقيّد واتساب هذا الرقم أو يحظره نهائياً.' : 'WhatsApp can restrict or permanently ban this number.'}</li>
                <li>{ar ? 'لا يُسترد أي مبلغ إذا حُظر الرقم.' : 'If the number is banned, there is no refund.'}</li>
                <li>{ar ? 'لا تستطيع وصل الاعتراض على حظر واتساب.' : 'Wassel cannot appeal a WhatsApp ban.'}</li>
                <li>{ar ? 'لا تستخدم هذا الخط للرسائل الجماعية أو التسويق. استخدم الخط الرسمي للتسويق.' : 'Do not use this line for broadcasts or marketing. Use an official line for marketing.'}</li>
              </ul>
              <label className="flex items-start gap-2 text-sm font-semibold pt-1">
                <input type="checkbox" className="mt-1 shrink-0" checked={riskAccepted} onChange={(event) => setRiskAccepted(event.target.checked)} />
                <span>{ar ? 'أفهم هذه المخاطر وأوافق عليها.' : 'I understand and accept these risks.'}</span>
              </label>
            </fieldset>
            <Button disabled={Boolean(busy) || !phone.trim() || !riskAccepted} onClick={() => void create('wassel')} label={ar ? 'طلب خط وصل' : 'Order a Wassel line'}>
              <Plus size={16} />{busy === 'create:wassel' ? (ar ? 'جارٍ الطلب…' : 'Ordering…') : (ar ? 'طلب خط وصل' : 'Order a Wassel line')}
            </Button>
          </>}
        </div>
      </Panel>
    </div>

    {orders.length > 0 && <Panel title={ar ? 'طلبات الخطوط' : 'Your line orders'} hint={ar ? 'تتحدث الحالة كل خمس ثوانٍ أثناء فتح هذه الصفحة.' : 'The status refreshes every five seconds while this page is open.'}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2">
          {orders.map((order) => <button key={order.id} type="button" onClick={() => setSelectedId(order.id)} className={`max-w-full rounded-xl border px-3 py-2 text-start text-xs ${selected?.id === order.id ? 'border-copper bg-copper/5' : 'border-sand bg-white'}`}>
            <span dir="ltr" className="block break-all">{order.phone_e164}</span>
            <span className="block mt-0.5">{stateText(order.state, ar)}</span>
          </button>)}
        </div>
        {selected && <OrderProgress order={selected} ar={ar} />}
        {selected && <div className="flex flex-wrap gap-2 items-center">
          {canCancel && !TERMINAL.includes(selected.state) && <Button tone="danger" disabled={Boolean(busy)} onClick={() => void cancel(selected)} label={ar ? 'إلغاء الطلب' : 'Cancel order'}><X size={16} />{busy === `cancel:${selected.id}` ? (ar ? 'جارٍ الإلغاء…' : 'Cancelling…') : (ar ? 'إلغاء الطلب' : 'Cancel order')}</Button>}
        </div>}
        {selected?.state === 'waiting_for_code' && canOrder && <SecretForm kind="code" ar={ar} value={code} busy={busy === 'code'} disabled={Boolean(busy)} onChange={setCode} onSubmit={submitSecret} />}
        {selected?.state === 'pin_needed' && canOrder && <SecretForm kind="pin" ar={ar} value={pin} busy={busy === 'pin'} disabled={Boolean(busy)} onChange={setPin} onSubmit={submitSecret} />}
      </div>
    </Panel>}
  </section>;
}

function OrderProgress({ order, ar }: { order: WhatsAppLineOrder; ar: boolean }) {
  const current = progressIndex(order.state);
  const failure = failureText(order, ar);
  return <div className="min-w-0 space-y-4" data-order-state={order.state}>
    <div>
      <p className="font-bold text-sm">{stateText(order.state, ar)}</p>
      <p dir="ltr" className="text-xs text-charcoal/60 break-all mt-0.5">{order.phone_e164}</p>
    </div>
    <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
      {PROGRESS.map((state, index) => {
        const done = index < current || order.state === 'live';
        const active = state === order.state || (order.state === 'wrong_code' || order.state === 'code_expired') && state === 'waiting_for_code';
        return <li key={state} className={`min-w-0 flex items-start gap-2 rounded-xl border p-2.5 text-xs ${active ? 'border-copper bg-copper/5' : done ? 'border-green-200 bg-green-50' : 'border-sand/60'}`}>
          {done ? <Check size={15} className="shrink-0 text-green-700" /> : <Circle size={15} className={`shrink-0 ${active ? 'text-copper' : 'text-charcoal/30'}`} />}
          <span className="min-w-0 break-words">{stateText(state, ar)}</span>
        </li>;
      })}
    </ol>
    {failure && <p role="alert" className={`rounded-xl p-3 text-sm ${order.state === 'number_banned' || order.state === 'wrong_code' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>{failure}</p>}
    {order.state === 'live' && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{ar ? 'اكتمل الإعداد. أصبح الخط جاهزاً للاستخدام وفق صلاحيات الشركة.' : 'Setup is complete. The line is ready to use under the company’s permissions.'}</p>}
  </div>;
}

function SecretForm({ kind, ar, value, busy, disabled, onChange, onSubmit }: {
  kind: 'code' | 'pin';
  ar: boolean;
  value: string;
  busy: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent, kind: 'code' | 'pin') => void;
}) {
  const label = kind === 'code' ? (ar ? 'رمز واتساب' : 'WhatsApp code') : (ar ? 'رمز PIN لواتساب' : 'WhatsApp PIN');
  return <form onSubmit={(event) => onSubmit(event, kind)} className="max-w-sm space-y-3 rounded-xl border border-sand p-4">
    <Field label={label}>
      <input aria-label={label} type="password" inputMode="numeric" autoComplete={kind === 'code' ? 'one-time-code' : 'off'} pattern="[0-9]{6}" minLength={6} maxLength={6} required dir="ltr" className={`${inputClass} tracking-[0.35em]`} value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))} />
    </Field>
    <p className="text-xs text-charcoal/60">{ar ? 'يُرسل الرمز مرة واحدة ولا يُحفظ في المتصفح.' : kind === 'code' ? 'The code is sent once and is never saved in the browser.' : 'The PIN is sent once and is never saved in the browser.'}</p>
    <Button type="submit" disabled={disabled || value.length !== 6} label={kind === 'code' ? (ar ? 'إرسال الرمز' : 'Send code') : (ar ? 'إرسال PIN' : 'Send PIN')}>
      {busy ? (ar ? 'جارٍ الإرسال…' : 'Sending…') : kind === 'code' ? (ar ? 'إرسال الرمز' : 'Send code') : (ar ? 'إرسال PIN' : 'Send PIN')}
    </Button>
  </form>;
}
