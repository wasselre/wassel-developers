import { cloneElement, isValidElement, useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { BadgeCheck, Check, ChevronDown, ChevronUp, Eye, EyeOff, HelpCircle, Phone, Plus, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { serviceOn } from '@/lib/services';
import { lineOrderApi, type LineOrderApi } from '@/lib/whatsappLineOrders/client';
import { lineOrderErrorText } from '@/lib/whatsappLineOrders/messages';
import { phoneText, riyalText } from '@/lib/whatsappLineOrders/format';
import { LIMIT_TEXT, WORKING_HOURS } from '@/lib/whatsappLineOrders/limits';
import type { WhatsAppLineCaps, WhatsAppLineOrder, WhatsAppLineOrderList, WhatsAppLineOrderState } from '@/lib/whatsappLineOrders/types';
import { useIsAr } from '../Workspaces/ui';
import { LineButton, LineField, LineNotice, lineColors, lineInputClass, lineInputStyle } from './WhatsAppLineControls';
import WhatsAppUsageCard from './WhatsAppUsageCard';
import OfficialConnectChecklist from '@/pages/WhatsAppCloud/OfficialConnectChecklist';
import { Button } from '@/components/ui/standard/Button';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { StatusChip } from '@/components/ui/standard/Chips';
import { TextField } from '@/components/ui/standard/Field';
import './whatsappLines.css';

const SERVICE_PATH = '/api/whatsapp/line-order';
const TERMINAL: WhatsAppLineOrderState[] = ['cancelled', 'number_banned'];
/** States with no step in progress: the grid would look frozen, so a status chip replaces it. */
const NO_GRID: WhatsAppLineOrderState[] = ['needs_help', 'cancelled', 'number_banned'];
const STATE_TEXT: Record<WhatsAppLineOrderState, { en: string; ar: string }> = {
  ordered: { en: 'Order received', ar: 'تم استلام الطلب' }, phone_ready: { en: 'The phone is ready', ar: 'الهاتف جاهز' },
  number_sent: { en: 'Your number was sent to WhatsApp', ar: 'أُرسل رقمك إلى واتساب' },
  waiting_for_code: { en: 'Waiting for the 6-digit WhatsApp code', ar: 'بانتظار رمز واتساب المكوّن من 6 أرقام' },
  code_checking: { en: 'WhatsApp is checking the code', ar: 'يتحقق واتساب من الرمز' },
  pin_needed: { en: 'WhatsApp asks for the 6-digit PIN', ar: 'يطلب واتساب رمز PIN المكوّن من 6 أرقام' },
  registered: { en: 'The number is registered', ar: 'تم تسجيل الرقم' }, linking: { en: 'The line is being linked', ar: 'جارٍ ربط الخط' },
  checking_number: { en: 'The number is being checked', ar: 'جارٍ التحقق من الرقم' }, live: { en: 'Your line is live', ar: 'خطك يعمل الآن' },
  wrong_code: { en: 'The code was not correct', ar: 'الرمز غير صحيح' }, code_expired: { en: 'The code expired', ar: 'انتهت صلاحية الرمز' },
  number_banned: { en: 'WhatsApp banned this number', ar: 'حظر واتساب هذا الرقم' },
  needs_help: { en: 'A Wassel person is finishing your setup', ar: 'يكمل أحد أعضاء وصل الإعداد' },
  cancelled: { en: 'The order was cancelled', ar: 'أُلغي الطلب' },
};
const stateText = (state: WhatsAppLineOrderState, ar: boolean) => STATE_TEXT[state][ar ? 'ar' : 'en'];
/** Where the automatic setup stopped, from the line service's reason `automation:<step>:<why>`. */
const HELP_STEP: Record<string, { en: string; ar: string }> = {
  reserve_phone: { en: 'preparing the cloud phone', ar: 'تجهيز الهاتف السحابي' },
  power_on: { en: 'preparing the cloud phone', ar: 'تجهيز الهاتف السحابي' },
  set_proxy: { en: "setting the phone's Saudi internet", ar: 'ضبط الإنترنت السعودي للهاتف' },
  enter_number: { en: 'entering your number in WhatsApp', ar: 'إدخال رقمك في واتساب' },
  type_code: { en: 'entering the WhatsApp code', ar: 'إدخال رمز واتساب' },
  type_pin: { en: 'entering the PIN', ar: 'إدخال رمز PIN' },
  resend_code: { en: 'asking WhatsApp for a new code', ar: 'طلب رمز جديد من واتساب' },
  set_profile: { en: 'setting up the business profile', ar: 'إعداد الملف التجاري' },
  link_device: { en: 'linking the line to Wassel', ar: 'ربط الخط بوصل' },
};
function helpStep(order: WhatsAppLineOrder, ar: boolean): string | null {
  const step = /^automation:([a-z_]+):/.exec(order.failure_reason ?? '')?.[1];
  const text = step ? HELP_STEP[step] : undefined;
  return text ? text[ar ? 'ar' : 'en'] : null;
}
function monthlyPrice(value: number | null, ar: boolean): string {
  if (value === null) return ar ? 'يحدد وصل السعر قبل أول خصم' : 'Price set by Wassel before the first charge';
  return ar ? `${riyalText(value, true)} شهرياً` : `${riyalText(value, false)} a month`;
}
/** The one sentence under the state: what happens next, or what went wrong and what to do. */
function nextText(order: WhatsAppLineOrder, ar: boolean, assisted: boolean): string | null {
  switch (order.state) {
    case 'ordered': return ar ? 'يجهّز وصل الهاتف السحابي بعد ذلك. لا تحتاج إلى فعل شيء الآن.' : 'Wassel prepares the cloud phone next. You do not need to do anything now.';
    case 'needs_help': {
      // WhatsApp asked to wait before it sends a new code (the line service's reason ends in sms_limited_wait_<h>h_<m>m).
      const wait = /sms_limited_wait_(\d{1,3})h_(\d{1,2})m/.exec(order.failure_reason ?? '');
      if (wait) {
        const [h, m] = [Number(wait[1]), Number(wait[2])];
        return ar
          ? `يطلب واتساب الانتظار ${h} ساعة و${m} دقيقة قبل إرسال رمز جديد لهذا الرقم. سيتواصل معك أحد أعضاء وصل بعدها، أو استخدم رقماً آخر الآن.`
          : `WhatsApp says wait ${h} h ${m} min before it sends a new code to this number. A Wassel person will contact you after that, or use another number now.`;
      }
      const step = helpStep(order, ar);
      const when = WORKING_HOURS[ar ? 'ar' : 'en'];
      if (step) return ar ? `توقّف الإعداد التلقائي أثناء ${step}. يكمله أحد أعضاء وصل، وسيتصل بك هاتفياً ${when}. إن احتاج رمزاً من رسالة نصية فسيطلبه منك في المكالمة. لا تحتاج إلى فعل شيء الآن؛ أبقِ الجوال الذي يحمل هذا الرقم قريباً منك.` : `The automatic setup stopped while ${step}. A Wassel person is finishing it and will phone you ${when}. If a code from an SMS is needed, they ask for it on that call. You do not need to do anything now; keep the phone with this number nearby.`;
      return ar ? `سيتصل بك أحد أعضاء وصل هاتفياً ${when} لإكمال الإعداد. لا تحتاج إلى فعل شيء الآن؛ أبقِ الجوال الذي يحمل هذا الرقم قريباً منك.` : `A Wassel person will phone you ${when} to finish the setup. You do not need to do anything now; keep the phone with this number nearby.`;
    }
    case 'waiting_for_code': if (assisted) return ar ? `سيتصل بك أحد أعضاء وصل هاتفياً ${WORKING_HOURS.ar} ليطلب الرمز الذي يصلك برسالة نصية. لا تشاركه مع أي شخص آخر.` : `A Wassel person will phone you ${WORKING_HOURS.en} and ask for the code that arrives by SMS. Never share it with anyone else.`;
      if (order.attempts > 0 || order.failure_reason === 'wrong_code') return ar ? `لم يقبل واتساب الرمز الأخير (المحاولة ${Math.max(1, order.attempts)} من 3). تحقق من الرسالة واكتبه مرة أخرى. بعد المحاولة الثالثة يتولى موظف من وصل.` : `WhatsApp did not accept the last code (attempt ${Math.max(1, order.attempts)} of 3). Check the SMS and type it again. After the third attempt a Wassel person takes over.`;
      return ar ? 'أرسل واتساب رمزاً من 6 أرقام برسالة نصية إلى هذا الرقم، ويصل عادةً خلال دقائق. اكتبه هنا، وسيُدخله الهاتف السحابي في واتساب نيابةً عنك.' : 'WhatsApp sent a 6-digit code by SMS to this number; it usually arrives within minutes. Type it here and the cloud phone enters it in WhatsApp for you.';
    case 'code_checking': return assisted ? null : (ar ? 'يُدخل الهاتف السحابي الرمز في واتساب الآن. يستغرق ذلك دقيقة تقريباً.' : 'The cloud phone is entering the code in WhatsApp now. This takes about a minute.');
    case 'pin_needed': return assisted
      ? (ar ? 'سيتصل بك أحد أعضاء وصل لأخذ رمز PIN. لا تشاركه مع أي شخص آخر.' : 'A Wassel person will call you for the PIN. Never share it with anyone else.')
      : (order.wrong_pins ?? 0) > 0
        ? (ar ? `لم يقبل واتساب الرمز السري (المحاولة ${order.wrong_pins} من 2). اكتبه مرة أخرى بعناية؛ بعد المحاولة الثانية يتولى موظف من وصل.` : `WhatsApp did not accept the PIN (attempt ${order.wrong_pins} of 2). Type it again carefully; after the second attempt a Wassel person takes over.`)
        : (ar ? 'لهذا الرقم تحقق بخطوتين في واتساب. اكتب الرمز السري (PIN) المكوّن من 6 أرقام هنا.' : 'This number has two-step verification in WhatsApp. Type its 6-digit PIN here.');
    case 'wrong_code': return assisted
      ? (ar ? `لم يقبل واتساب الرمز. المحاولة ${order.attempts} من 3. انتظر رمزاً جديداً.` : `WhatsApp did not accept the code. Attempt ${order.attempts} of 3. Wait for a new code.`)
      : (ar ? `لم يقبل واتساب الرمز. المحاولة ${order.attempts} من 3. راجع الرسالة النصية واكتب الرمز مرة أخرى عندما يظهر مربع الرمز.` : `WhatsApp did not accept the code. Attempt ${order.attempts} of 3. Check the SMS and type the code again when the code box appears.`);
    case 'code_expired': return assisted
      ? (ar ? 'انتهت صلاحية الرمز. انتظر رمزاً جديداً.' : 'The code expired. Wait for a new code.')
      : (ar ? 'انتهت صلاحية الرمز. يطلب الهاتف السحابي رمزاً جديداً؛ اكتبه عندما تصلك الرسالة النصية.' : 'The code expired. The cloud phone is asking WhatsApp for a new one; type it when the SMS arrives.');
    case 'number_banned': return ar ? 'لا يمكن إكمال إعداد هذا الرقم. لا يُسترد مبلغ الحظر، ولا تستطيع وصل الاعتراض عليه.' : 'This number cannot be set up. A ban is not refunded, and Wassel cannot appeal it.';
    case 'cancelled': return ar ? 'يبقى سجل الطلب محفوظاً.' : 'The order record stays available.';
    default: return null;
  }
}

export interface WhatsAppAddLinePanelProps {
  api?: LineOrderApi; initialData?: WhatsAppLineOrderList; officialSignup?: ReactNode; usage?: ReactNode;
  /**
   * Which half to draw (Lines split into two pages, 12 Dec 2026): `wassel` orders a Wassel line (its orders, limits and
   * data use), `official` is the card that connects an official line. `both` draws the two side by side, as before.
   */
  kind?: 'wassel' | 'official' | 'both';
}
export default function WhatsAppAddLinePanel({ api = lineOrderApi, initialData, officialSignup, usage, kind = 'both' }: WhatsAppAddLinePanelProps) {
  const ar = useIsAr();
  const canOrder = useHas('technical', 'whatsapp.lines.order');
  const canCancel = useHas('technical', 'whatsapp.lines.cancel');
  const canUsage = useHas('technical', 'whatsapp.usage.view');
  const canOfficial = useHas('technical', 'whatsapp.official.connect');
  const canRead = canOrder || canCancel || canUsage;
  const orderingOn = serviceOn(SERVICE_PATH) && canRead;
  const [data, setData] = useState<WhatsAppLineOrderList | null>(initialData ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(!initialData && orderingOn);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [newOpen, setNewOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [lastSent, setLastSent] = useState<'code' | 'pin' | null>(null);
  // The add-a-line checklist (15 Dec 2026): Meta's step waits until the person says each item it needs is ready.
  const [checklistBlock, setChecklistBlock] = useState<string | null>(null);
  const actionLock = useRef(false);
  const nextRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!orderingOn) { setLoading(false); return; }
    let alive = true;
    const load = async () => {
      try { const next = await api.list(); if (alive) { setData(next); setLoadFailed(false); } }
      catch { if (alive) setLoadFailed(true); }
      finally { if (alive) setLoading(false); }
    };
    void load();
    // The official card reads the price once; the Wassel half follows its orders every five seconds.
    const timer = kind === 'official' ? undefined : globalThis.setInterval(() => void load(), 5000);
    return () => { alive = false; if (timer !== undefined) globalThis.clearInterval(timer); };
  }, [api, orderingOn, attempt, kind]);
  const retry = useCallback(() => { setLoading(true); setAttempt((n) => n + 1); }, []);

  // Together (`both`) the official card always shows, saying when sign-up opens; alone it needs the connect key.
  const showOfficial = kind === 'both' || (kind === 'official' && canOfficial);
  const showWassel = kind !== 'official' && orderingOn;
  const officialKey = kind !== 'wassel' && canOfficial;
  if (kind === 'both' ? !canOfficial && !orderingOn : !showOfficial && !showWassel) return null;
  // Each half is its own card with its own title; the shared heading stays only where both kinds are offered together.
  const shell = (body: ReactNode) => <section className={kind === 'both' ? 'max-w-5xl min-w-0 space-y-5' : 'min-w-0 space-y-4'} dir={ar ? 'rtl' : 'ltr'} aria-label={kind === 'official' ? (ar ? 'ربط خط رسمي' : 'Connect an official line') : kind === 'wassel' ? (ar ? 'طلب خط وصل' : 'Order a Wassel line') : (ar ? 'إضافة خط واتساب' : 'Add a WhatsApp line')}>
    {kind === 'both' && <div className="min-w-0"><h2 className="text-2xl font-bold" style={{ color: lineColors.shade }}>{ar ? 'إضافة خط' : 'Add a line'}</h2>
      <p className="mt-2 text-base leading-7" style={{ color: lineColors.earth }}>{ar ? 'اختر الخط الرسمي من ميتا أو خط وصل على هاتف سحابي.' : 'Choose Meta’s official line or a Wassel line on a cloud phone.'}</p></div>}
    {body}
  </section>;
  const loadError = loadFailed && !data && <div className="space-y-3"><LineNotice tone="error" role="alert">{ar ? 'تعذّر تحميل طلبات الخطوط. لم يتغيّر شيء.' : 'Line orders could not be loaded. Nothing changed.'}</LineNotice>
    <LineButton onClick={retry}><RotateCcw size={20} aria-hidden="true" />{ar ? 'إعادة المحاولة' : 'Try again'}</LineButton></div>;

  if (orderingOn && loading && !data) return shell(<div className="space-y-3" role="status" aria-label={ar ? 'جارٍ تحميل طلبات الخطوط' : 'Loading line orders'}>{[0, 1].map((n) => <div key={n} className="h-32 rounded-2xl animate-pulse" style={{ background: lineColors.sand }} />)}</div>);
  if (!officialKey && !data) return shell(loadError);

  const orders = data?.orders ?? [];
  const orderingEnabled = data?.settings.ordering_enabled === true;
  const wasselOffered = orderingEnabled && data?.wassel_module_on !== false;
  const includedGb = data?.settings.included_proxy_gb ?? 0;
  // The card shows the current order; a cancelled one is history, folded behind «طلبات سابقة» (Saad, 12 Dec 2026).
  const current = orders.filter((order) => order.state !== 'cancelled');
  const history = orders.filter((order) => order.state === 'cancelled');
  const selected = current.find((order) => order.id === selectedId) ?? current.find((order) => !TERMINAL.includes(order.state)) ?? current[0] ?? null;
  const saveOrder = (order: WhatsAppLineOrder) => {
    setSelectedId(order.id);
    setData((current) => current ? { ...current, orders: [order, ...current.orders.filter((row) => row.id !== order.id)] } : current);
  };
  const create = async () => {
    if (actionLock.current || !canOrder || !phone.trim() || !riskAccepted) return;
    actionLock.current = true; setBusy('create:wassel'); setError(null);
    try {
      saveOrder((await api.create('wassel', phone.trim(), riskAccepted)).order);
      setPhone(''); setRiskAccepted(false);
    } catch (cause) { setError(lineOrderErrorText(cause, ar)); }
    finally { actionLock.current = false; setBusy(null); }
  };
  const cancel = async (order: WhatsAppLineOrder) => {
    if (actionLock.current || !canCancel) return;
    actionLock.current = true; setBusy(`cancel:${order.id}`); setError(null);
    try { saveOrder((await api.cancel(order.id)).order); setConfirmCancel(false); }
    catch (cause) { setError(lineOrderErrorText(cause, ar)); }
    finally { actionLock.current = false; setBusy(null); }
  };
  const sendSecret = async (kind: 'code' | 'pin') => {
    const value = kind === 'code' ? code : pin;
    if (!selected || actionLock.current || !canOrder || !/^\d{6}$/.test(value)) return;
    actionLock.current = true; setBusy(kind); setError(null);
    if (kind === 'code') setCode(''); else setPin('');
    try {
      const sent = kind === 'code' ? (await api.sendCode(selected.id, value)).order : (await api.sendPin(selected.id, value)).order;
      setLastSent(kind);
      saveOrder({ ...sent, state: sent.state === 'waiting_for_code' || sent.state === 'pin_needed' ? 'code_checking' : sent.state });
      // The next sentence says what happens now; move focus to it so a screen reader announces it.
      globalThis.setTimeout?.(() => nextRef.current?.focus(), 0);
    }
    catch (cause) { setError(lineOrderErrorText(cause, ar)); }
    finally { actionLock.current = false; setBusy(null); }
  };
  const forgotPin = async () => {
    if (!selected || actionLock.current || !canOrder || !api.pinForgotten) return;
    actionLock.current = true; setBusy('pin_forgotten'); setError(null); setPin('');
    try {
      await api.pinForgotten(selected.id);
      saveOrder({ ...selected, state: 'needs_help', code_entry: 'person', failure_reason: 'automation:type_pin:pin_forgotten' });
      globalThis.setTimeout?.(() => nextRef.current?.focus(), 0);
    }
    catch (cause) { setError(lineOrderErrorText(cause, ar)); }
    finally { actionLock.current = false; setBusy(null); }
  };
  const submitSecret = (event: FormEvent, kind: 'code' | 'pin') => { event.preventDefault(); void sendSecret(kind); };
  const live = selected?.state === 'live';
  // The code box shows only when this order's line service takes the code in the app.
  const assisted = selected?.code_entry !== 'app' || data?.line_service_automation !== true;
  // One main button at a time: while a code or PIN is asked for here, its Send is the main one.
  const awaitingSecret = !assisted && canOrder && ['waiting_for_code', 'pin_needed'].includes(selected?.state ?? '');
  // While a line is being set up, the order sits first and the new-line form folds away until asked for.
  const inProgress = orders.some((order) => !TERMINAL.includes(order.state) && order.state !== 'live');
  const showNewForm = !inProgress || newOpen;

  const historyToggle = history.length > 0 && <Button tone="quiet" icon={historyOpen ? <ChevronUp /> : <ChevronDown />} aria-expanded={historyOpen} aria-controls="line-order-history"
    onClick={() => setHistoryOpen((v) => !v)}>{ar ? `طلبات سابقة (${history.length})` : `Earlier orders (${history.length})`}</Button>;
  const historyList = historyOpen && history.length > 0 && <ul className="wa-history" id="line-order-history" aria-label={ar ? 'طلبات سابقة' : 'Earlier orders'}>
    {history.map((order) => <li key={order.id} className="wa-history__row" data-order-state={order.state}>
      <bdi dir="ltr" className="wa-history__phone">{phoneText(order.phone_e164)}</bdi>
      <StatusChip tone="quiet">{stateText(order.state, ar)}</StatusChip>
      <span className="wa-history__note">{nextText(order, ar, true)}</span>
    </li>)}
  </ul>;
  const orderTitle = ar ? 'طلب الخط الحالي' : 'Your line order';
  const ordersPanel = <>
    {selected && <article className="wa-card" aria-label={orderTitle}>
      <div className="wa-card__head">
        <div className="wa-card__title"><Phone aria-hidden="true" /><h3>{orderTitle}</h3>
          <HelpButton topic={orderTitle}><p>{ar ? 'تتحدث الحالة كل خمس ثوانٍ أثناء فتح هذه الصفحة.' : 'The status refreshes every five seconds while this page is open.'}</p></HelpButton></div>
        {historyToggle && <div className="wa-card__tools">{historyToggle}</div>}
      </div>
      {current.length > 1 && <div className="wa-orders__pick">{current.map((order) => <button key={order.id} type="button" aria-pressed={selected.id === order.id} onClick={() => { setSelectedId(order.id); setConfirmCancel(false); }} className="wa-orders__choice"><bdi dir="ltr">{phoneText(order.phone_e164)}</bdi><span>{stateText(order.state, ar)}</span></button>)}</div>}
      <OrderHeader order={selected} ar={ar} />
      {!NO_GRID.includes(selected.state) && <OrderChain order={selected} ar={ar} />}
      <div ref={nextRef} tabIndex={-1} className="outline-none"><OrderNext order={selected} ar={ar} assisted={assisted} sentPin={lastSent === 'pin'} /></div>
      {awaitingSecret && selected.state === 'waiting_for_code' && <SecretForm kind="code" ar={ar} value={code} busy={busy === 'code'} disabled={Boolean(busy)} onChange={setCode} onSubmit={submitSecret} />}
      {awaitingSecret && selected.state === 'pin_needed' && <SecretForm kind="pin" ar={ar} value={pin} busy={busy === 'pin'} disabled={Boolean(busy)} onChange={setPin} onSubmit={submitSecret}
        extra={api.pinForgotten && <div className="space-y-1"><LineButton tone="quiet" disabled={Boolean(busy)} onClick={() => void forgotPin()}><HelpCircle size={20} aria-hidden="true" />{busy === 'pin_forgotten' ? (ar ? 'جارٍ الإرسال…' : 'Sending…') : (ar ? 'لا أتذكر الرمز السري' : 'I do not remember the PIN')}</LineButton>
          <p className="text-sm leading-6" style={{ color: lineColors.earth }}>{ar ? 'يتولى أحد أعضاء وصل الإعداد ويتصل بك هاتفياً.' : 'A Wassel person takes over the setup and phones you.'}</p></div>} />}
      {canCancel && !TERMINAL.includes(selected.state) && !confirmCancel && <div><Button tone="secondary" icon={<X />} disabled={Boolean(busy)} onClick={() => setConfirmCancel(true)}>{live ? (ar ? 'إيقاف هذا الخط' : 'Stop this line') : (ar ? 'إلغاء الطلب' : 'Cancel order')}</Button></div>}
      {confirmCancel && <div className="space-y-3"><LineNotice tone="error" role="alert">{live
        ? (ar ? 'يتوقف الخط عن الإرسال والاستقبال، وتنتهي رسومه الشهرية في نهاية الفترة الحالية. يبقى سجل الطلب محفوظاً.' : 'Messages stop on this line, and its monthly fee ends at the end of the current period. The order record stays available.')
        : (ar ? 'يُلغى طلب هذا الخط ولن يكتمل إعداده. يبقى سجل الطلب محفوظاً.' : 'This line order stops and setup will not finish. The order record stays available.')}</LineNotice>
        <div className="flex flex-wrap gap-2"><LineButton tone="danger" disabled={Boolean(busy)} onClick={() => void cancel(selected)}>{busy ? (live ? (ar ? 'جارٍ الإيقاف…' : 'Stopping…') : (ar ? 'جارٍ الإلغاء…' : 'Cancelling…')) : live ? (ar ? 'إيقاف الخط نهائياً' : 'Stop this line') : (ar ? 'إلغاء الطلب نهائياً' : 'Cancel this order')}</LineButton><LineButton onClick={() => setConfirmCancel(false)}>{live ? (ar ? 'إبقاء الخط' : 'Keep the line') : (ar ? 'الاحتفاظ بالطلب' : 'Keep the order')}</LineButton></div></div>}
      {!TERMINAL.includes(selected.state) && data && <LineLimits caps={data.line_caps?.[selected.phone_e164] ?? data.settings} ar={ar} />}
      {historyList}
    </article>}
    {/* No current order: the earlier ones are one quiet line (P13.S4.5). */}
    {!selected && history.length > 0 && <div className="wa-card wa-card--line">{historyToggle}{historyList}</div>}
  </>;
  return shell(<>
    {loadError}
    {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
    {showWassel && inProgress && ordersPanel}
    {/* The two kinds of line, side by side when there is room (P13.K5): each a compact card with its price on top. */}
    <div className="wa-lines"><div className={kind === 'both' ? 'wa-choose' : 'wa-lines__col'}>
      {showOfficial && <article className="wa-card" aria-label={ar ? 'الخط الرسمي' : 'Official line'}>
        <div className="wa-card__head"><div className="wa-card__title"><BadgeCheck aria-hidden="true" /><h3>{kind === 'official' ? (ar ? 'ربط خط رسمي' : 'Connect an official line') : ar ? 'الخط الرسمي' : 'Official line'}</h3></div></div>
        <p className="wa-card__line">{ar ? 'واتساب الرسمي من ميتا. تدفع تكلفة الرسائل من بطاقتك مباشرة إلى ميتا، وتدفع لـ وصل رسوماً شهرية.' : 'Official WhatsApp from Meta. Your own card pays Meta directly for each message; Wassel charges a separate monthly fee.'}</p>
        <p className="wa-price"><span>{ar ? 'رسوم وصل الشهرية: ' : 'Wassel monthly fee: '}</span><strong>{monthlyPrice(data?.prices.official ?? null, ar)}</strong></p>
        {canOfficial && <OfficialConnectChecklist ar={ar} onBlockChange={setChecklistBlock} />}
        <div data-slot="official-signup" className="min-w-0">{cloudCapability().signupEnabled && canOfficial
          ? isValidElement(officialSignup) ? cloneElement(officialSignup as ReactElement<{ blockedReason?: string | null }>, { blockedReason: checklistBlock }) : officialSignup
          : <p className="wa-banner">{ar ? 'يفتح التسجيل الرسمي بعد موافقة ميتا.' : "Official sign-up opens after Meta's approval."}</p>}</div>
      </article>}
      {showWassel && wasselOffered && <article className="wa-card" aria-label={ar ? 'خط وصل' : 'Wassel line'}>
        <div className="wa-card__head"><div className="wa-card__title"><Phone aria-hidden="true" /><h3>{kind === 'wassel' ? (ar ? 'طلب خط وصل' : 'Order a Wassel line') : ar ? 'خط وصل' : 'Wassel line'}</h3></div></div>
        <p className="wa-card__line">{ar ? `واتساب العادي على هاتف سحابي تديره وصل، برسم شهري ثابت يشمل الهاتف السحابي و${includedGb} جيجابايت من البيانات شهرياً.` : `Normal WhatsApp on a cloud phone Wassel runs, for a flat monthly fee that includes the cloud phone and ${includedGb} GB of data a month.`}</p>
        <p className="wa-price"><span>{ar ? 'الرسم الشهري: ' : 'Flat monthly fee: '}</span><strong>{monthlyPrice(data!.prices.wassel, ar)}</strong></p>
        {canOrder && !showNewForm && <><p className="wa-card__line">{ar ? 'لديك خط قيد الإعداد في الأعلى. يمكنك طلب خط آخر الآن أو بعد اكتماله.' : 'A line is being set up above. You can order another one now or after it finishes.'}</p>
          <div><Button tone="secondary" icon={<Plus />} onClick={() => setNewOpen(true)}>{ar ? 'طلب خط آخر' : 'Order another line'}</Button></div></>}
        {canOrder && showNewForm && <>
          <TextField label={ar ? 'رقم الهاتف مع رمز الدولة' : 'Phone number with country code'} type="tel" dir="ltr" autoComplete="tel" value={phone} onChange={setPhone} />
          <div className="wa-order__cols">
            <fieldset className="wa-risk"><legend><ShieldAlert aria-hidden="true" />{ar ? 'قبل طلب خط وصل' : 'Before ordering a Wassel line'}</legend>
              <ul><li>{ar ? 'هذا اتصال غير رسمي بواتساب.' : 'This is an unofficial WhatsApp connection.'}</li><li>{ar ? 'يمكن أن يقيّد واتساب هذا الرقم أو يحظره نهائياً.' : 'WhatsApp can restrict or permanently ban this number.'}</li><li>{ar ? 'لا يُسترد أي مبلغ إذا حُظر الرقم.' : 'If the number is banned, there is no refund.'}</li><li>{ar ? 'لا تستطيع وصل الاعتراض على حظر واتساب.' : 'Wassel cannot appeal a WhatsApp ban.'}</li><li>{ar ? 'لا تستخدم هذا الخط للرسائل الجماعية أو التسويق. استخدم الخط الرسمي للتسويق.' : 'Do not use this line for broadcasts or marketing. Use an official line for marketing.'}</li></ul>
              <label className="wa-risk__accept"><input type="checkbox" checked={riskAccepted} onChange={(event) => setRiskAccepted(event.target.checked)} /><span>{ar ? 'أفهم هذه المخاطر وأوافق عليها.' : 'I understand and accept these risks.'}</span></label></fieldset>
            <section className="wa-order__what" aria-label={ar ? 'ماذا سيحدث' : 'What happens next'}>
              <h4>{ar ? 'ماذا سيحدث' : 'What happens next'}</h4>
              <ol>
                <li>{ar ? 'يُسجَّل خروج واتساب من الجوال الذي يعمل عليه هذا الرقم الآن، وينتقل الرقم إلى هاتف وصل السحابي.' : 'WhatsApp on the phone that uses this number now is signed out, and the number moves to Wassel’s cloud phone.'}</li>
                <li>{ar ? 'يصل رمز من واتساب برسالة نصية خلال دقائق. أبقِ الجوال الذي فيه شريحة هذا الرقم قريباً، واكتب الرمز هنا.' : 'A code from WhatsApp arrives by SMS within minutes. Keep the phone with this number’s SIM nearby and type the code here.'}</li>
                <li>{ar ? 'إن كان للرقم رمز سري للتحقق بخطوتين فستُطلب كتابته هنا أيضاً.' : 'If the number has a two-step PIN, you are asked to type it here too.'}</li>
                <li>{ar ? 'يظهر اسم شركتك التجاري في ملف واتساب لهذا الرقم.' : 'Your company’s business name goes on this number’s WhatsApp profile.'}</li>
              </ol>
            </section>
          </div>
          <div className="wa-order"><Button tone={awaitingSecret ? 'secondary' : 'main'} icon={<Plus />} busy={busy === 'create:wassel'}
            disabledReason={!phone.trim() || !riskAccepted ? (ar ? 'أدخل الرقم واقرأ المخاطر ووافق عليها أولاً.' : 'Enter the number and accept the risk notice first.') : busy ? (ar ? 'انتظر انتهاء الخطوة الحالية.' : 'Wait for the current step.') : undefined}
            onClick={() => void create()}>{ar ? 'طلب خط وصل' : 'Order a Wassel line'}</Button></div></>}
      </article>}
      {showWassel && data && !orderingEnabled && <article className="wa-card" aria-label={ar ? 'خط وصل' : 'Wassel line'}>
        <div className="wa-card__head"><div className="wa-card__title"><Phone aria-hidden="true" /><h3>{kind === 'wassel' ? (ar ? 'طلب خط وصل' : 'Order a Wassel line') : ar ? 'خط وصل' : 'Wassel line'}</h3></div></div>
        <p className="wa-banner">{ar ? 'طلب خطوط وصل غير مفعّل لشركتك بعد. يفعّله وصل بطلب من المسؤول التقني في شركتك.' : 'Ordering Wassel lines is not switched on for your company yet. Wassel switches it on when your technical admin asks.'}</p>
      </article>}
      {showWassel && data && orderingEnabled && data.wassel_module_on === false && <article className="wa-card" aria-label={ar ? 'خط وصل' : 'Wassel line'}>
        <div className="wa-card__head"><div className="wa-card__title"><Phone aria-hidden="true" /><h3>{kind === 'wassel' ? (ar ? 'طلب خط وصل' : 'Order a Wassel line') : ar ? 'خط وصل' : 'Wassel line'}</h3></div></div>
        <p className="wa-banner">{ar ? 'خطوط وصل ليست ضمن باقة شركتك بعد. اطلب من وصل إضافتها.' : 'Wassel lines are not part of your company’s plan yet. Ask Wassel to add them.'}</p>
      </article>}
    </div></div>
    {showWassel && !inProgress && ordersPanel}
    {showWassel && canUsage && (usage === undefined ? <WhatsAppUsageCard ar={ar} includedGb={includedGb} includedFor={(phone) => (phone ? data?.line_caps?.[phone]?.included_proxy_gb : undefined)} /> : usage)}
  </>);
}

function OrderHeader({ order, ar }: { order: WhatsAppLineOrder; ar: boolean }) {
  const chip = NO_GRID.includes(order.state);
  return <div className="flex flex-wrap items-center gap-3" data-order-state={order.state}><bdi dir="ltr" className="text-base font-bold break-all">{phoneText(order.phone_e164)}</bdi>
    {chip
      ? <span className="inline-flex min-h-8 items-center rounded-full px-3 text-sm font-bold" style={order.state === 'number_banned' ? { background: lineColors.dangerBg, color: lineColors.danger } : { background: lineColors.sand, color: lineColors.shade }}>{stateText(order.state, ar)}</span>
      : <span className="text-base font-bold">{ar ? `الخطوة الحالية: ${stateText(order.state, ar)}` : `Now: ${stateText(order.state, ar)}`}</span>}</div>;
}

function OrderNext({ order, ar, assisted, sentPin = false }: { order: WhatsAppLineOrder; ar: boolean; assisted: boolean; sentPin?: boolean }) {
  const next = order.state === 'code_checking' && sentPin && !assisted
    ? (ar ? 'يُدخل الهاتف السحابي الرمز السري في واتساب الآن. يستغرق ذلك دقيقة تقريباً.' : 'The cloud phone is entering the PIN in WhatsApp now. This takes about a minute.')
    : nextText(order, ar, assisted);
  const wrongCode = order.state === 'waiting_for_code' && !assisted && (order.attempts > 0 || order.failure_reason === 'wrong_code');
  const wrongPin = order.state === 'pin_needed' && !assisted && (order.wrong_pins ?? 0) > 0;
  const problem = order.state === 'number_banned' || order.state === 'wrong_code' || order.state === 'code_expired' || wrongCode || wrongPin;
  return <div className="space-y-3">
    {next && <LineNotice tone={problem ? 'error' : 'neutral'} role={problem ? 'alert' : 'status'}>{next}</LineNotice>}
    {order.state === 'live' && <LineNotice tone="success">{ar ? 'اكتمل الإعداد. أصبح الخط جاهزاً للاستخدام وفق صلاحيات الشركة.' : 'Setup is complete. The line is ready to use under the company’s permissions.'}</LineNotice>}
  </div>;
}

/** The setup as one connected chain (Saad, 12 Dec 2026): done steps ticked, the current one marked, the rest to come. */
const CHAIN: { states: WhatsAppLineOrderState[]; en: string; ar: string }[] = [
  { states: ['ordered'], en: 'Order received', ar: 'استلام الطلب' },
  { states: ['phone_ready', 'number_sent'], en: 'Phone ready', ar: 'تجهيز الهاتف' },
  { states: ['waiting_for_code', 'code_checking', 'pin_needed', 'wrong_code', 'code_expired'], en: 'WhatsApp code', ar: 'رمز واتساب' },
  { states: ['registered'], en: 'Number registered', ar: 'تسجيل الرقم' },
  { states: ['linking', 'checking_number'], en: 'Linking', ar: 'ربط الخط' },
  { states: ['live'], en: 'Line live', ar: 'الخط يعمل' },
];
export function chainIndex(state: WhatsAppLineOrderState): number {
  return Math.max(0, CHAIN.findIndex((step) => step.states.includes(state)));
}
function OrderChain({ order, ar }: { order: WhatsAppLineOrder; ar: boolean }) {
  const now = chainIndex(order.state);
  const live = order.state === 'live';
  return <div className="wa-chain-frame"><ol className="wa-chain" aria-label={ar ? 'خطوات إعداد الخط' : 'Line setup steps'} style={{ '--wa-chain-steps': CHAIN.length } as CSSProperties}>
    {CHAIN.map((step, index) => {
      const done = index < now || live;
      const currentStep = index === now && !live;
      return <li key={step.en} className={`wa-chain__step${done ? ' wa-chain__step--done' : currentStep ? ' wa-chain__step--current' : ''}`} aria-current={currentStep ? 'step' : undefined}>
        <span className="wa-chain__marker" aria-hidden="true">{done ? <Check /> : index + 1}</span>
        <span className="wa-chain__label">{ar ? step.ar : step.en}</span>
      </li>;
    })}
  </ol></div>;
}

/** The limits Wassel set for this line in Wassel HQ: the number's own, else the company's. */
function LineLimits({ caps, ar }: { caps: Partial<WhatsAppLineCaps>; ar: boolean }) {
  const t = (key: keyof typeof LIMIT_TEXT) => LIMIT_TEXT[key][ar ? 'ar' : 'en'];
  const rows: [string, number][] = [];
  if (Number.isFinite(caps.new_contact_daily_cap)) rows.push([t('new_contact_daily_cap'), caps.new_contact_daily_cap!]);
  if (Number.isFinite(caps.gentle_new_contact_daily_cap) && (caps.gentle_period_days ?? 0) > 0) {
    rows.push([ar ? `${t('gentle_new_contact_daily_cap')} (أول ${caps.gentle_period_days} يوماً)` : `${t('gentle_new_contact_daily_cap')} (first ${caps.gentle_period_days} days)`, Math.min(caps.gentle_new_contact_daily_cap!, caps.new_contact_daily_cap ?? caps.gentle_new_contact_daily_cap!)]);
  }
  if (Number.isFinite(caps.project_sends_per_hour)) rows.push([t('project_sends_per_hour'), caps.project_sends_per_hour!]);
  if (Number.isFinite(caps.included_proxy_gb)) rows.push([t('included_proxy_gb'), caps.included_proxy_gb!]);
  if (Number.isFinite(caps.grace_days)) rows.push([t('grace_days'), caps.grace_days!]);
  if (rows.length === 0) return null;
  const title = ar ? 'حدود هذا الخط' : 'Limits for this line';
  return <section className="wa-limits" aria-label={title}>
    <div className="wa-card__title"><h4>{title}</h4>
      <HelpButton topic={title}><p>{ar ? 'عند بلوغ حد المحادثات الجديدة تنتظر الرسائل الآلية الأولى حتى الغد، ولا تتوقف الردود ولا رسائلكم أنتم. يضبط وصل هذه الحدود لحماية الرقم من الحظر.' : 'When the new-chat limit is reached, the assistant’s first messages wait until tomorrow; replies and your own messages never stop. Wassel sets these limits to protect the number from a ban.'}</p></HelpButton></div>
    <dl className="wa-line-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
  </section>;
}

function SecretForm({ kind, ar, value, busy, disabled, onChange, onSubmit, extra }: { kind: 'code' | 'pin'; ar: boolean; value: string; busy: boolean; disabled: boolean; onChange: (value: string) => void; onSubmit: (event: FormEvent, kind: 'code' | 'pin') => void; extra?: ReactNode }) {
  const [shown, setShown] = useState(kind === 'code');
  const label = kind === 'code' ? (ar ? 'رمز واتساب' : 'WhatsApp code') : (ar ? 'رمز PIN لواتساب' : 'WhatsApp PIN');
  return <form onSubmit={(event) => onSubmit(event, kind)} className="max-w-sm space-y-3 rounded-xl border p-4" style={{ borderColor: lineColors.border }}>
    <LineField label={label}><input aria-label={label} type={shown ? 'text' : 'password'} inputMode="numeric" autoComplete={kind === 'code' ? 'one-time-code' : 'off'} pattern="[0-9]{6}" minLength={6} maxLength={6} required dir="ltr" className={`${lineInputClass} tracking-[0.35em]`} style={lineInputStyle} value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))} /></LineField>
    {kind === 'pin' && <LineButton tone="quiet" onClick={() => setShown((v) => !v)}>{shown ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}{shown ? (ar ? 'إخفاء الرمز' : 'Hide PIN') : (ar ? 'إظهار الرمز' : 'Show PIN')}</LineButton>}
    <p className="text-sm leading-6">{ar ? 'يُرسل الرمز مرة واحدة ولا يُحفظ.' : kind === 'code' ? 'The code is sent once and is never saved.' : 'The PIN is sent once and is never saved.'}</p>
    <LineButton tone="primary" type="submit" disabled={disabled || value.length !== 6}>{busy ? (ar ? 'جارٍ الإرسال…' : 'Sending…') : kind === 'code' ? (ar ? 'إرسال الرمز' : 'Send code') : (ar ? 'إرسال PIN' : 'Send PIN')}</LineButton>
    {!busy && value.length !== 6 && <p className="text-base" style={{ color: lineColors.earth }}>{ar ? 'اكتب الأرقام الستة أولاً.' : 'Type all 6 digits first.'}</p>}
    {extra}</form>;
}
