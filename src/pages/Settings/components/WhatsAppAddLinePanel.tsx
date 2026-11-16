import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BadgeCheck, Check, Circle, Eye, EyeOff, Phone, Plus, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { serviceOn } from '@/lib/services';
import { lineOrderApi, type LineOrderApi } from '@/lib/whatsappLineOrders/client';
import { lineOrderErrorText } from '@/lib/whatsappLineOrders/messages';
import { phoneText, riyalText } from '@/lib/whatsappLineOrders/format';
import type { WhatsAppLineCaps, WhatsAppLineOrder, WhatsAppLineOrderList, WhatsAppLineOrderState } from '@/lib/whatsappLineOrders/types';
import { useIsAr } from '../Workspaces/ui';
import { LineButton, LineField, LineNotice, LinePanel, lineColors, lineInputClass, lineInputStyle } from './WhatsAppLineControls';
import WhatsAppUsageCard from './WhatsAppUsageCard';

const SERVICE_PATH = '/api/whatsapp/line-order';
const TERMINAL: WhatsAppLineOrderState[] = ['cancelled', 'number_banned'];
/** States with no step in progress: the grid would look frozen, so a status chip replaces it. */
const NO_GRID: WhatsAppLineOrderState[] = ['needs_help', 'cancelled', 'number_banned'];
const PROGRESS: WhatsAppLineOrderState[] = ['ordered', 'phone_ready', 'number_sent', 'waiting_for_code', 'code_checking', 'pin_needed', 'registered', 'linking', 'checking_number', 'live'];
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
function progressIndex(state: WhatsAppLineOrderState): number {
  if (state === 'wrong_code' || state === 'code_expired') return PROGRESS.indexOf('waiting_for_code');
  return Math.max(0, PROGRESS.indexOf(state));
}
/** The one sentence under the state: what happens next, or what went wrong and what to do. */
function nextText(order: WhatsAppLineOrder, ar: boolean, assisted: boolean): string | null {
  switch (order.state) {
    case 'ordered': return ar ? 'يجهّز وصل الهاتف السحابي بعد ذلك. لا تحتاج إلى فعل شيء الآن.' : 'Wassel prepares the cloud phone next. You do not need to do anything now.';
    case 'needs_help': {
      const step = helpStep(order, ar);
      if (step) return ar ? `توقّف الإعداد التلقائي أثناء ${step}. يكمله أحد أعضاء وصل وسيتواصل معك؛ لا تحتاج إلى فعل شيء الآن، وأبقِ الجوال الذي يحمل هذا الرقم قريباً منك.` : `The automatic setup stopped while ${step}. A Wassel person is finishing it and will contact you; you do not need to do anything now. Keep the phone with this number nearby.`;
      return ar ? 'سنتواصل معك لإكمال الإعداد. لا تحتاج إلى فعل شيء الآن؛ أبقِ الجوال الذي يحمل هذا الرقم قريباً منك.' : 'We will contact you to finish the setup. You do not need to do anything now; keep the phone with this number nearby.';
    }
    case 'waiting_for_code': return assisted
      ? (ar ? 'سيتصل بك أحد أعضاء وصل لأخذ الرمز. لا تشاركه مع أي شخص آخر.' : 'A Wassel person will call you for the code. Never share it with anyone else.')
      : (ar ? 'أرسل واتساب رمزاً من 6 أرقام برسالة نصية إلى هذا الرقم. اكتبه في الأسفل، وسيُدخله الهاتف السحابي في واتساب نيابةً عنك.' : 'WhatsApp sent a 6-digit code by SMS to this number. Type it below and the cloud phone enters it in WhatsApp for you.');
    case 'code_checking': return assisted ? null : (ar ? 'يُدخل الهاتف السحابي الرمز في واتساب الآن. يستغرق ذلك دقيقة تقريباً.' : 'The cloud phone is entering the code in WhatsApp now. This takes about a minute.');
    case 'pin_needed': return assisted
      ? (ar ? 'سيتصل بك أحد أعضاء وصل لأخذ رمز PIN. لا تشاركه مع أي شخص آخر.' : 'A Wassel person will call you for the PIN. Never share it with anyone else.')
      : (ar ? 'لهذا الرقم تحقق بخطوتين في واتساب. اكتب رمز PIN المكوّن من 6 أرقام في الأسفل.' : 'This number has two-step verification in WhatsApp. Type its 6-digit PIN below.');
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

export interface WhatsAppAddLinePanelProps { api?: LineOrderApi; initialData?: WhatsAppLineOrderList; officialSignup?: ReactNode; usage?: ReactNode }
export default function WhatsAppAddLinePanel({ api = lineOrderApi, initialData, officialSignup, usage }: WhatsAppAddLinePanelProps) {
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
  const actionLock = useRef(false);

  useEffect(() => {
    if (!orderingOn) { setLoading(false); return; }
    let alive = true;
    const load = async () => {
      try { const next = await api.list(); if (alive) { setData(next); setLoadFailed(false); } }
      catch { if (alive) setLoadFailed(true); }
      finally { if (alive) setLoading(false); }
    };
    void load();
    const timer = globalThis.setInterval(() => void load(), 5000);
    return () => { alive = false; globalThis.clearInterval(timer); };
  }, [api, orderingOn, attempt]);
  const retry = useCallback(() => { setLoading(true); setAttempt((n) => n + 1); }, []);

  if (!canOfficial && !orderingOn) return null;
  const shell = (body: ReactNode) => <section className="max-w-5xl min-w-0 space-y-5" dir={ar ? 'rtl' : 'ltr'} aria-label={ar ? 'إضافة خط واتساب' : 'Add a WhatsApp line'}>
    <div className="min-w-0"><h2 className="text-2xl font-bold" style={{ color: lineColors.shade }}>{ar ? 'إضافة خط' : 'Add a line'}</h2>
      <p className="mt-2 text-base leading-7" style={{ color: lineColors.earth }}>{ar ? 'اختر الخط الرسمي من ميتا أو خط وصل على هاتف سحابي.' : 'Choose Meta’s official line or a Wassel line on a cloud phone.'}</p></div>
    {body}
  </section>;
  const loadError = loadFailed && !data && <div className="space-y-3"><LineNotice tone="error" role="alert">{ar ? 'تعذّر تحميل طلبات الخطوط. لم يتغيّر شيء.' : 'Line orders could not be loaded. Nothing changed.'}</LineNotice>
    <LineButton onClick={retry}><RotateCcw size={20} aria-hidden="true" />{ar ? 'إعادة المحاولة' : 'Try again'}</LineButton></div>;

  if (orderingOn && loading && !data) return shell(<div className="space-y-3" role="status" aria-label={ar ? 'جارٍ تحميل طلبات الخطوط' : 'Loading line orders'}>{[0, 1].map((n) => <div key={n} className="h-32 rounded-2xl animate-pulse" style={{ background: lineColors.sand }} />)}</div>);
  if (!canOfficial && !data) return shell(loadError);

  const orders = data?.orders ?? [];
  const orderingEnabled = data?.settings.ordering_enabled === true;
  const wasselOffered = orderingEnabled && data?.wassel_module_on !== false;
  const includedGb = data?.settings.included_proxy_gb ?? 0;
  const selected = orders.find((order) => order.id === selectedId) ?? orders.find((order) => !TERMINAL.includes(order.state)) ?? orders[0] ?? null;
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
    try { saveOrder(kind === 'code' ? (await api.sendCode(selected.id, value)).order : (await api.sendPin(selected.id, value)).order); }
    catch (cause) { setError(lineOrderErrorText(cause, ar)); }
    finally { actionLock.current = false; setBusy(null); }
  };
  const submitSecret = (event: FormEvent, kind: 'code' | 'pin') => { event.preventDefault(); void sendSecret(kind); };
  const live = selected?.state === 'live';
  // The code box shows only when this order's line service takes the code in the app.
  const assisted = selected?.code_entry !== 'app' || data?.line_service_automation !== true;
  // One main button at a time: while a code or PIN is asked for here, its Send is the main one.
  const awaitingSecret = !assisted && canOrder && ['waiting_for_code', 'pin_needed'].includes(selected?.state ?? '');

  return shell(<>
    {loadError}
    {error && <LineNotice tone="error" role="alert">{error}</LineNotice>}
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
      <LinePanel title={ar ? 'الخط الرسمي' : 'Official line'} hint={ar ? 'واتساب الرسمي من ميتا. تدفع تكلفة الرسائل من بطاقتك مباشرة إلى ميتا، وتدفع لـ وصل رسوماً شهرية.' : 'Official WhatsApp from Meta. Your own card pays Meta directly for each message; Wassel charges a separate monthly fee.'}>
        <div className="space-y-4 min-w-0"><BadgeCheck style={{ color: lineColors.success }} size={28} aria-hidden="true" />
          <p className="text-base"><span className="font-bold">{ar ? 'رسوم وصل الشهرية: ' : 'Wassel monthly fee: '}</span>{monthlyPrice(data?.prices.official ?? null, ar)}</p>
          <div data-slot="official-signup" className="min-w-0">{cloudCapability().signupEnabled && canOfficial ? officialSignup : <LineNotice>{ar ? 'يفتح التسجيل الرسمي بعد موافقة ميتا.' : "Official sign-up opens after Meta's approval."}</LineNotice>}</div>
        </div>
      </LinePanel>
      {wasselOffered && <LinePanel title={ar ? 'خط وصل' : 'Wassel line'} hint={ar ? `واتساب العادي على هاتف سحابي تديره وصل، برسم شهري ثابت يشمل الهاتف السحابي و${includedGb} جيجابايت من البيانات شهرياً.` : `Normal WhatsApp on a cloud phone Wassel runs, for a flat monthly fee that includes the cloud phone and ${includedGb} GB of data a month.`}>
        <div className="space-y-4 min-w-0"><Phone style={{ color: lineColors.copper }} size={28} aria-hidden="true" />
          <p className="text-base"><span className="font-bold">{ar ? 'الرسم الشهري: ' : 'Flat monthly fee: '}</span>{monthlyPrice(data!.prices.wassel, ar)}</p>
          {canOrder && <><LineField label={ar ? 'رقم الهاتف مع رمز الدولة' : 'Phone number with country code'}><input aria-label={ar ? 'رقم الهاتف مع رمز الدولة' : 'Phone number with country code'} type="tel" dir="ltr" autoComplete="tel" className={lineInputClass} style={lineInputStyle} value={phone} onChange={(event) => setPhone(event.target.value)} /></LineField>
            <fieldset className="rounded-xl border p-3 space-y-2" style={{ borderColor: lineColors.border, background: lineColors.sand }}><legend className="px-1 text-base font-bold flex items-center gap-2"><ShieldAlert size={20} aria-hidden="true" />{ar ? 'قبل طلب خط وصل' : 'Before ordering a Wassel line'}</legend>
              <ul className="list-disc ps-5 text-base leading-7 space-y-1"><li>{ar ? 'هذا اتصال غير رسمي بواتساب.' : 'This is an unofficial WhatsApp connection.'}</li><li>{ar ? 'يمكن أن يقيّد واتساب هذا الرقم أو يحظره نهائياً.' : 'WhatsApp can restrict or permanently ban this number.'}</li><li>{ar ? 'لا يُسترد أي مبلغ إذا حُظر الرقم.' : 'If the number is banned, there is no refund.'}</li><li>{ar ? 'لا تستطيع وصل الاعتراض على حظر واتساب.' : 'Wassel cannot appeal a WhatsApp ban.'}</li><li>{ar ? 'لا تستخدم هذا الخط للرسائل الجماعية أو التسويق. استخدم الخط الرسمي للتسويق.' : 'Do not use this line for broadcasts or marketing. Use an official line for marketing.'}</li></ul>
              <label className="flex min-h-11 items-start gap-3 text-base font-bold pt-1"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={riskAccepted} onChange={(event) => setRiskAccepted(event.target.checked)} /><span>{ar ? 'أفهم هذه المخاطر وأوافق عليها.' : 'I understand and accept these risks.'}</span></label></fieldset>
            <LineButton tone={awaitingSecret ? 'secondary' : 'primary'} disabled={Boolean(busy) || !phone.trim() || !riskAccepted} onClick={() => void create()}><Plus size={20} aria-hidden="true" />{busy === 'create:wassel' ? (ar ? 'جارٍ الطلب…' : 'Ordering…') : (ar ? 'طلب خط وصل' : 'Order a Wassel line')}</LineButton>
            {(!phone.trim() || !riskAccepted) && <p className="text-base" style={{ color: lineColors.earth }}>{ar ? 'أدخل الرقم واقرأ المخاطر ووافق عليها أولاً.' : 'Enter the number and accept the risk notice first.'}</p>}</>}
        </div>
      </LinePanel>}
      {data && !orderingEnabled && orderingOn && <LinePanel title={ar ? 'خط وصل' : 'Wassel line'}>
        <LineNotice>{ar ? 'طلب خطوط وصل غير مفعّل لشركتك بعد. يفعّله وصل بطلب من المسؤول التقني في شركتك.' : 'Ordering Wassel lines is not switched on for your company yet. Wassel switches it on when your technical admin asks.'}</LineNotice>
      </LinePanel>}
      {data && orderingEnabled && data.wassel_module_on === false && <LinePanel title={ar ? 'خط وصل' : 'Wassel line'}>
        <LineNotice>{ar ? 'خطوط وصل ليست ضمن باقة شركتك بعد. اطلب من وصل إضافتها.' : 'Wassel lines are not part of your company’s plan yet. Ask Wassel to add them.'}</LineNotice>
      </LinePanel>}
    </div>
    {orders.length > 0 && <LinePanel title={ar ? 'طلبات الخطوط' : 'Your line orders'} hint={ar ? 'تتحدث الحالة كل خمس ثوانٍ أثناء فتح هذه الصفحة.' : 'The status refreshes every five seconds while this page is open.'}>
      <div className="space-y-5"><div className="flex flex-wrap gap-2">{orders.map((order) => <button key={order.id} type="button" aria-pressed={selected?.id === order.id} onClick={() => { setSelectedId(order.id); setConfirmCancel(false); }} className="max-w-full min-h-11 rounded-xl border px-3 py-2 text-start text-sm" style={{ borderColor: selected?.id === order.id ? lineColors.copper : lineColors.border, background: selected?.id === order.id ? lineColors.sand : lineColors.white }}><bdi dir="ltr" className="block break-all">{phoneText(order.phone_e164)}</bdi><span className="block mt-1">{stateText(order.state, ar)}</span></button>)}</div>
        {selected && <OrderProgress order={selected} ar={ar} assisted={assisted} />}
        {/* The code or PIN box comes right after the step that asks for it: it is the one thing to do. */}
        {!assisted && selected?.state === 'waiting_for_code' && canOrder && <SecretForm kind="code" ar={ar} value={code} busy={busy === 'code'} disabled={Boolean(busy)} onChange={setCode} onSubmit={submitSecret} />}
        {!assisted && selected?.state === 'pin_needed' && canOrder && <SecretForm kind="pin" ar={ar} value={pin} busy={busy === 'pin'} disabled={Boolean(busy)} onChange={setPin} onSubmit={submitSecret} />}
        {selected && canCancel && !TERMINAL.includes(selected.state) && !confirmCancel && <LineButton onClick={() => setConfirmCancel(true)} disabled={Boolean(busy)}><X size={20} aria-hidden="true" />{live ? (ar ? 'إيقاف هذا الخط' : 'Stop this line') : (ar ? 'إلغاء الطلب' : 'Cancel order')}</LineButton>}
        {selected && confirmCancel && <div className="space-y-3"><LineNotice tone="error" role="alert">{live
          ? (ar ? 'يتوقف الخط عن الإرسال والاستقبال، وتنتهي رسومه الشهرية في نهاية الفترة الحالية. يبقى سجل الطلب محفوظاً.' : 'Messages stop on this line, and its monthly fee ends at the end of the current period. The order record stays available.')
          : (ar ? 'يُلغى طلب هذا الخط ولن يكتمل إعداده. يبقى سجل الطلب محفوظاً.' : 'This line order stops and setup will not finish. The order record stays available.')}</LineNotice>
          <div className="flex flex-wrap gap-2"><LineButton tone="danger" disabled={Boolean(busy)} onClick={() => void cancel(selected)}>{busy ? (live ? (ar ? 'جارٍ الإيقاف…' : 'Stopping…') : (ar ? 'جارٍ الإلغاء…' : 'Cancelling…')) : live ? (ar ? 'إيقاف الخط نهائياً' : 'Stop this line') : (ar ? 'إلغاء الطلب نهائياً' : 'Cancel this order')}</LineButton><LineButton onClick={() => setConfirmCancel(false)}>{live ? (ar ? 'إبقاء الخط' : 'Keep the line') : (ar ? 'الاحتفاظ بالطلب' : 'Keep the order')}</LineButton></div></div>}
        {selected && !TERMINAL.includes(selected.state) && data && <LineLimits caps={data.line_caps?.[selected.phone_e164] ?? data.settings} ar={ar} />}
      </div></LinePanel>}
    {canUsage && (usage === undefined ? <WhatsAppUsageCard ar={ar} includedGb={includedGb} /> : usage)}
  </>);
}

function OrderProgress({ order, ar, assisted }: { order: WhatsAppLineOrder; ar: boolean; assisted: boolean }) {
  const current = progressIndex(order.state); const next = nextText(order, ar, assisted);
  const problem = order.state === 'number_banned' || order.state === 'wrong_code' || order.state === 'code_expired';
  const chip = NO_GRID.includes(order.state);
  return <div className="min-w-0 space-y-4" data-order-state={order.state}>
    <div className="flex flex-wrap items-center gap-3"><bdi dir="ltr" className="text-base font-bold break-all">{phoneText(order.phone_e164)}</bdi>
      {chip
        ? <span className="inline-flex min-h-8 items-center rounded-full px-3 text-sm font-bold" style={order.state === 'number_banned' ? { background: lineColors.dangerBg, color: lineColors.danger } : { background: lineColors.sand, color: lineColors.shade }}>{stateText(order.state, ar)}</span>
        : <span className="text-base font-bold">{stateText(order.state, ar)}</span>}</div>
    {!chip && <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">{PROGRESS.map((state, index) => { const done = index < current || order.state === 'live'; const active = state === order.state || (order.state === 'wrong_code' || order.state === 'code_expired') && state === 'waiting_for_code'; return <li key={state} aria-current={active ? 'step' : undefined} className="min-w-0 flex items-start gap-2 rounded-xl border p-3 text-sm" style={{ borderColor: active ? lineColors.copper : done ? lineColors.success : lineColors.border, background: active ? lineColors.sand : done ? lineColors.successBg : lineColors.white }}>{done ? <Check size={20} className="shrink-0" style={{ color: lineColors.success }} aria-hidden="true" /> : <Circle size={20} className="shrink-0" style={{ color: active ? lineColors.copper : lineColors.earth }} aria-hidden="true" />}<span className="min-w-0 break-words">{stateText(state, ar)}</span></li>; })}</ol>}
    {next && <LineNotice tone={problem ? 'error' : 'neutral'} role={problem ? 'alert' : 'status'}>{next}</LineNotice>}
    {order.state === 'live' && <LineNotice tone="success">{ar ? 'اكتمل الإعداد. أصبح الخط جاهزاً للاستخدام وفق صلاحيات الشركة.' : 'Setup is complete. The line is ready to use under the company’s permissions.'}</LineNotice>}</div>;
}

/** The limits Wassel set for this line in Wassel HQ: the number's own, else the company's. */
function LineLimits({ caps, ar }: { caps: Partial<WhatsAppLineCaps>; ar: boolean }) {
  const rows: [string, string][] = [];
  if (Number.isFinite(caps.new_contact_daily_cap)) rows.push([ar ? 'محادثات جديدة في اليوم' : 'New chats a day', String(caps.new_contact_daily_cap)]);
  if (Number.isFinite(caps.gentle_new_contact_daily_cap) && Number.isFinite(caps.gentle_period_days) && (caps.gentle_period_days ?? 0) > 0) {
    rows.push([ar ? `أول ${caps.gentle_period_days} يوماً بعد التشغيل` : `First ${caps.gentle_period_days} days after going live`,
      ar ? `${caps.gentle_new_contact_daily_cap} محادثات جديدة في اليوم` : `${caps.gentle_new_contact_daily_cap} new chats a day`]);
  }
  if (Number.isFinite(caps.project_sends_per_hour)) rows.push([ar ? 'مشاريع تُرسل في الساعة' : 'Projects sent an hour', String(caps.project_sends_per_hour)]);
  if (rows.length === 0) return null;
  return <section className="min-w-0 rounded-xl border p-4 space-y-3" style={{ borderColor: lineColors.border }} aria-label={ar ? 'حدود هذا الخط' : 'Limits for this line'}>
    <h3 className="text-base font-bold">{ar ? 'حدود هذا الخط' : 'Limits for this line'}</h3>
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-base">{rows.map(([label, value]) => <div key={label} className="min-w-0 flex flex-wrap justify-between gap-2 sm:block"><dt style={{ color: lineColors.earth }}>{label}</dt><dd className="font-bold" dir="ltr">{value}</dd></div>)}</dl>
    <p className="text-sm leading-6" style={{ color: lineColors.earth }}>{ar ? 'يضبط وصل هذه الحدود لحماية الرقم من الحظر. ردود العملاء الذين راسلوك لا تُحتسب.' : 'Wassel sets these limits to protect the number from a ban. Replies to customers who wrote to you do not count.'}</p>
  </section>;
}

function SecretForm({ kind, ar, value, busy, disabled, onChange, onSubmit }: { kind: 'code' | 'pin'; ar: boolean; value: string; busy: boolean; disabled: boolean; onChange: (value: string) => void; onSubmit: (event: FormEvent, kind: 'code' | 'pin') => void }) {
  const [shown, setShown] = useState(kind === 'code');
  const label = kind === 'code' ? (ar ? 'رمز واتساب' : 'WhatsApp code') : (ar ? 'رمز PIN لواتساب' : 'WhatsApp PIN');
  return <form onSubmit={(event) => onSubmit(event, kind)} className="max-w-sm space-y-3 rounded-xl border p-4" style={{ borderColor: lineColors.border }}>
    <LineField label={label}><input aria-label={label} type={shown ? 'text' : 'password'} inputMode="numeric" autoComplete={kind === 'code' ? 'one-time-code' : 'off'} pattern="[0-9]{6}" minLength={6} maxLength={6} required dir="ltr" className={`${lineInputClass} tracking-[0.35em]`} style={lineInputStyle} value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))} /></LineField>
    {kind === 'pin' && <LineButton tone="quiet" onClick={() => setShown((v) => !v)}>{shown ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}{shown ? (ar ? 'إخفاء الرمز' : 'Hide PIN') : (ar ? 'إظهار الرمز' : 'Show PIN')}</LineButton>}
    <p className="text-sm leading-6">{ar ? 'يُرسل الرمز مرة واحدة ولا يُحفظ.' : kind === 'code' ? 'The code is sent once and is never saved.' : 'The PIN is sent once and is never saved.'}</p>
    <LineButton tone="primary" type="submit" disabled={disabled || value.length !== 6}>{busy ? (ar ? 'جارٍ الإرسال…' : 'Sending…') : kind === 'code' ? (ar ? 'إرسال الرمز' : 'Send code') : (ar ? 'إرسال PIN' : 'Send PIN')}</LineButton>
    {!busy && value.length !== 6 && <p className="text-base" style={{ color: lineColors.earth }}>{ar ? 'اكتب الأرقام الستة أولاً.' : 'Type all 6 digits first.'}</p>}</form>;
}
