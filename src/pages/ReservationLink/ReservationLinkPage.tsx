import { money as exactMoney, Num } from '@/components/ui/standard/format';
import { StandardLanguageProvider } from '@/components/ui/standard/language';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { CustomerButton as Button, CustomerSaveBar, customerStandardStyle, useCustomerTheme, useCustomerFence, useCustomerTask } from '../public/CustomerStandard';
import { ReservationLinkApiContext, reservationLinkApi, useReservationLinkApi, type ReservationLinkApi } from './apiContext';
/**
 * /r/:token — the customer's reservation page (docs/reservation-signing.md).
 * No account: the secret link opens it (a one-time code sent to the
 * phone on the reservation is asked first only while APP_RESERVATION_CODE
 * is "required"); a session lasts 30 minutes. The customer reads the
 * frozen document, signs it on screen, uploads the payment receipt, and later
 * downloads the copy signed by the company. Arabic, right to left, phone first.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, CircleDashed, Clock3, Copy, Download, FileUp, LockKeyhole, RefreshCw } from 'lucide-react';
import type { JSONContent } from '@tiptap/core';
import SignaturePad from '@/components/SignaturePad';
import { reservationDisplayValues, reservationDocumentHtml } from '@/lib/reservations/pdf';
import { type CustomerView } from '@/lib/reservations/signing';
import { companyLogoUrl, useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName, companyWebsiteLabel, documentFontFaces, type PublicCompanyProfile } from '@/lib/companyProfile/format';

type Opened = { state: 'active' | 'gone' | 'cancelled' | 'expired' | 'unit_taken'; phone_masked?: string; title?: string; code_channel?: 'whatsapp' | 'sms' | null; signed_in?: boolean };
/** Another reservation won the unit (docs/sales/lead-to-keys.md): the customer is told, kindly, what happens next. */
const UNIT_TAKEN = 'هذه الوحدة لم تعد متاحة: حُجزت لعميل آخر. سيتواصل معك موظف المبيعات ليعرض عليك وحدة أخرى، أو لترتيب استرداد ما دفعته.';
const FONTS = documentFontFaces();
const money = (v: unknown) => <Num>{Number.isFinite(Number(v)) ? exactMoney(Number(v), 'ar') : '—'}</Num>;

export default function ReservationLinkPage({ api = reservationLinkApi }: { api?: ReservationLinkApi }) {
  const { token = '' } = useParams();
  return <StandardLanguageProvider language="ar"><ReservationLinkApiContext.Provider value={api}><ReservationForToken key={token} token={token} /></ReservationLinkApiContext.Provider></StandardLanguageProvider>;
}
function ReservationForToken({ token }: { token: string }) {
  const api = useReservationLinkApi(), current = useCustomerFence(token);
  const [opened, setOpened] = useState<Opened | null>(null), [view, setView] = useState<CustomerView | null>(null);
  const [error, setError] = useState(''), [retryAction, setRetryAction] = useState<'open' | 'view' | null>(null), [attempt, setAttempt] = useState(0);
  const openTicket = useRef(0), viewTicket = useRef(0);
  const [viewLoading, setViewLoading] = useState(false);
  const company = useCompanyProfile(); useCustomerTheme(company);
  const companyName = companyDisplayName(company, 'ar'), logo = companyLogoUrl(company);
  useEffect(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; document.title = companyName ? `نموذج حجز وحدة — ${companyName}` : 'نموذج حجز وحدة'; }, [companyName]);
  const loadView = useCallback(async () => {
    const ticket = ++viewTicket.current; setViewLoading(true);
    try {
      const v = await api.call<CustomerView>(token, 'view');
      if (!current() || viewTicket.current !== ticket) return false;
      if (v.error === 'session') { setView(null); setOpened((old) => old ? { ...old, signed_in: false } : old); setError(''); setRetryAction(null); return false; }
      if (v.error) {
        const terminal = ['cancelled', 'expired', 'unit_taken'].includes(v.error);
        if (terminal) setView(null);
        setError(v.error === 'cancelled' ? 'تم إلغاء هذا الحجز.' : v.error === 'expired' ? 'انتهت مدة هذا الحجز.' : v.error === 'unit_taken' ? UNIT_TAKEN : 'تعذر تحميل النموذج. حاول مرة أخرى.');
        setRetryAction(terminal ? null : 'view'); setAttempt((value) => value + 1); return false;
      }
      setView(v); setError(''); setRetryAction(null); return true;
    } catch {
      if (current() && viewTicket.current === ticket) { setError('تعذر تحميل النموذج. حاول مرة أخرى.'); setRetryAction('view'); setAttempt((value) => value + 1); } return false;
    } finally { if (current() && viewTicket.current === ticket) setViewLoading(false); }
  }, [token, api, current]);
  const loadOpen = useCallback(async () => {
    const ticket = ++openTicket.current;
    try {
      const o = await api.call<Opened>(token, 'open');
      if (!current() || openTicket.current !== ticket) return false;
      if (o.error) throw new Error('open_refused');
      setOpened(o); setError(''); setRetryAction(null);
      if (o.state === 'active' && o.signed_in) return loadView();
      return true;
    } catch {
      if (current() && openTicket.current === ticket) { setError('تعذر فتح الرابط. تحقق من اتصالك وحاول مرة أخرى.'); setRetryAction('open'); setAttempt((value) => value + 1); } return false;
    }
  }, [token, api, current, loadView]);
  useEffect(() => { void loadOpen(); return () => { openTicket.current++; viewTicket.current++; }; }, [loadOpen]);
  const retry = async () => { if (!await (retryAction === 'open' ? loadOpen() : loadView())) throw new Error('تعذرت إعادة المحاولة.'); };
  return <div className="customer-standard min-h-screen bg-cream-light text-charcoal" dir="rtl" style={customerStandardStyle(company)}>
    <style>{FONTS}</style>
    <header className="bg-white border-b border-sand/60"><div className="mx-auto max-w-3xl px-4 py-3 flex items-center justify-between">
      {logo ? <img src={logo} alt={companyName} className="h-8 w-auto" /> : <span className="text-sm font-bold text-chocolate">{companyName}</span>}
      <span className="inline-flex items-center gap-1 text-xs text-charcoal/60"><LockKeyhole size={13} />رابط آمن</span>
    </div></header>
    <main className="mx-auto max-w-3xl px-4 py-6 space-y-5">
      {((!opened && !error) || (error && retryAction && !view) || (opened?.signed_in && viewLoading && !view && !error)) && <h1 className="standard-visually-hidden">نموذج حجز وحدة</h1>}
      {error && retryAction && (view ? <FailureBanner message={error} attempt={attempt} onRetry={retry} onClose={() => { setError(''); setRetryAction(null); }} /> : <FailureBanner message={error} attempt={attempt} onRetry={retry} placement="in-place" />)}
      {error && !retryAction ? <Notice tone="error" title={error} />
        : !opened ? (!error && <Spinner />)
        : opened.state === 'gone' ? <Notice tone="error" title="هذا الرابط لم يعد صالحاً" body="ربما أُرسل لك رابط أحدث. تواصل مع موظف المبيعات للحصول على الرابط الصحيح." />
        : opened.state === 'cancelled' ? <Notice tone="error" title="تم إلغاء هذا الحجز" />
        : opened.state === 'expired' ? <Notice tone="error" title="انتهت مدة هذا الحجز" body="تواصل مع موظف المبيعات إذا كنت ما زلت ترغب بالحجز." />
        : opened.state === 'unit_taken' ? <Notice tone="error" title="الوحدة لم تعد متاحة" body={UNIT_TAKEN} />
        : view ? <Reservation token={token} view={view} reload={loadView} company={company} />
        : opened.signed_in && viewLoading ? <Spinner />
        : !(error && retryAction === 'view') && <Verify token={token} opened={opened} onVerified={loadView} companyName={companyName} />}
    </main><footer className="pb-8 text-center text-xs text-charcoal/45" dir="ltr">{companyWebsiteLabel(company)}</footer>
  </div>;
}

function Spinner() { return <LoadingShapes variant="cards" />; }
function Notice({ tone, title, body }: { tone: 'error' | 'ok'; title: string; body?: string }) {
  return <section className={`rounded-2xl border p-5 ${tone === 'error' ? 'border-red-200 bg-white' : 'border-emerald-200 bg-emerald-50'}`}>
    <h1 className={`text-lg font-bold ${tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{title}</h1>
    {body && <p className="mt-2 text-sm text-charcoal/70 leading-relaxed">{body}</p>}
  </section>;
}

function Verify({ token, opened, onVerified, companyName }: { token: string; opened: Opened; onVerified: () => Promise<boolean>; companyName: string }) {
  const api = useReservationLinkApi(), task = useCustomerTask(token);
  const [sent, setSent] = useState(false), [code, setCode] = useState(''), [wait, setWait] = useState(0);
  const [msg, setMsg] = useState(''), [attempt, setAttempt] = useState(0), [retryKind, setRetryKind] = useState<'send' | 'verify'>('send');
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait((value) => value - 1), 1000); return () => clearTimeout(id); }, [wait]);
  const send = async () => {
    if (!opened.code_channel || wait > 0 || !task.begin()) return false;
    try {
      const r = await api.call<{ ok?: boolean }>(token, 'send_code'); if (!task.current()) return false;
      if (r.ok || r.error === 'wait') { setSent(true); setWait(r.retry_after ?? 60); setMsg(''); return true; }
      setMsg(r.error === 'limit' ? 'تم إرسال عدد كبير من الرموز اليوم. حاول غداً أو تواصل مع موظف المبيعات.' : r.code === 'SEND_DISABLED' ? 'إرسال الرمز غير متاح حالياً. تواصل مع موظف المبيعات.' : 'تعذر إرسال الرمز. حاول بعد دقيقة.');
    } catch { if (!task.current()) return false; setMsg('تعذر إرسال الرمز. حاول بعد دقيقة.'); }
    finally { task.finish(); }
    setRetryKind('send'); setAttempt((value) => value + 1); return false;
  };
  const verify = async () => {
    if (code.length !== 6 || !task.begin()) return false;
    try {
      const r = await api.call<{ ok?: boolean }>(token, 'verify', { code }); if (!task.current()) return false;
      if (r.ok) return await onVerified();
      setMsg(r.error === 'wrong' ? `الرمز غير صحيح.${r.remaining != null ? ` المحاولات المتبقية: ${r.remaining}` : ''}` : r.error === 'expired_code' ? 'انتهت صلاحية الرمز. اطلب رمزاً جديداً.' : r.error === 'locked' ? 'محاولات كثيرة غير صحيحة. حاول بعد ساعة.' : 'تعذر التحقق. حاول مرة أخرى.');
      if (r.error === 'expired_code') { setSent(false); setCode(''); }
    } catch { if (!task.current()) return false; setMsg('تعذر التحقق. حاول مرة أخرى.'); }
    finally { task.finish(); }
    setRetryKind('verify'); setAttempt((value) => value + 1); return false;
  };
  return <section className="customer-panel space-y-4">
    <h1>{opened.title || 'نموذج حجز وحدة'}</h1>
    <p>للحفاظ على خصوصيتك، سنرسل رمز تحقق {opened.code_channel === 'sms' ? 'برسالة نصية' : `عبر واتساب من الحساب الرسمي${companyName ? ` لـ${companyName}` : ''}`} إلى رقم جوالك المسجل لدينا <b dir="ltr" className="inline-block">{opened.phone_masked}</b>.</p>
    {!opened.code_channel && <p role="status">إرسال الرمز غير متاح حالياً. تواصل مع موظف المبيعات لإرسال النموذج بطريقة أخرى.</p>}
    {sent && opened.code_channel === 'whatsapp' && <p>وصلك الرمز في واتساب. اضغط «نسخ الرمز» في الرسالة ثم الصقه هنا.</p>}
    {sent && <form id="reservation-code" onSubmit={(event) => { event.preventDefault(); void verify(); }}>
      <TextField label="رمز التحقق" autoFocus value={code} onChange={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} disabled={task.busy} />
    </form>}
    {msg && <FailureBanner message={msg} attempt={attempt} onRetry={async () => { if (!await (retryKind === 'send' ? send() : verify())) throw new Error(msg); }} onClose={() => setMsg('')} />}
    <CustomerSaveBar primary={sent ? <Button tone="main" type="submit" form="reservation-code" busy={task.busy} disabled={task.busy || code.length !== 6}>تحقق وافتح النموذج</Button> : <Button tone="main" busy={task.busy} disabled={task.busy || !opened.code_channel} onClick={() => void send()}>أرسل رمز التحقق</Button>}>
      {sent && <Button disabled={task.busy || wait > 0} onClick={() => void send()}>{wait > 0 ? `إعادة الإرسال بعد ${wait} ثانية` : 'إعادة إرسال الرمز'}</Button>}
    </CustomerSaveBar>
  </section>;
}

function Reservation({ token, view, reload, company }: { token: string; view: CustomerView; reload: () => Promise<boolean>; company: PublicCompanyProfile }) {
  // Once the receipt is in (or the reservation is confirmed) the customer only sees the thank-you page (owner, 2026-10-25).
  if (view.receipt_at || view.status !== 'draft') return <ThankYou token={token} view={view} reload={reload} />;
  return <ReservationForm token={token} view={view} reload={reload} company={company} />;
}

function ReservationForm({ token, view, reload, company }: { token: string; view: CustomerView; reload: () => Promise<boolean>; company: PublicCompanyProfile }) {
  const s = reservationDisplayValues(view.snapshot, company);
  const signed = !!view.client_signature || view.paper_signed;
  const draft = view.status === 'draft';
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [size, setSize] = useState({ scale: 1, height: 1123 });
  // The terms as readable text on a phone (the A4 page is scaled to the screen).
  const terms = ((s.form as { terms?: string[] } | undefined)?.terms ?? []).map((term) => term.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(s[k] ?? '')));
  // The A4 page is laid out at its own width (794px) and the whole frame is scaled to the screen, so phone
  // browsers do not enlarge its small text on their own (which made the lines run into each other).
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=794"><style>${FONTS}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}body{margin:0;background:white;width:794px}</style></head><body>${reservationDocumentHtml(view.template_json as JSONContent, view.snapshot, company, false,
    { client: view.client_signature, company: view.company_signature, paperSigned: view.paper_signed })}</body></html>`;
  const fit = () => {
    const body = frame.current?.contentDocument?.body, width = box.current?.clientWidth;
    if (!body || !width) return;
    setSize({ scale: full ? 1 : Math.min(1, width / 794), height: Math.ceil(body.scrollHeight || 1123) });
  };
  useEffect(() => { const b = box.current; if (!b) return; fit(); const o = new ResizeObserver(fit); o.observe(b); return () => o.disconnect(); }, [full]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = signed ? 3 : 1;
  return <>
    <h1>نموذج حجز وحدة</h1>
    <ol className="customer-reservation-steps" aria-label="خطوات الحجز">
      {['مراجعة النموذج', 'التوقيع', 'إيصال الدفع', 'تأكيد الحجز'].map((label, i) => <li key={label} aria-current={i + 1 === step ? 'step' : undefined} className={`rounded-lg px-1 py-2 ${i + 1 < step ? 'bg-emerald-50 text-emerald-800' : i + 1 === step ? 'bg-copper text-white font-bold' : 'bg-white text-charcoal/50'}`}>{label}</li>)}
    </ol>
    <section className="rounded-2xl bg-white border border-sand/60 overflow-hidden">
      <div className="flex justify-end border-b border-sand/50 px-3 py-2">
        <Button type="button" onClick={() => setFull((v) => !v)} className="text-xs font-semibold text-copper">{full ? 'ملاءمة الشاشة' : 'عرض بالحجم الكامل'}</Button>
      </div>
      <div ref={box} className={full ? 'overflow-x-auto' : 'overflow-hidden'}>
        <div className="relative" style={{ width: full ? 794 : '100%', height: size.height * size.scale }}>
          <iframe ref={frame} title="نموذج الحجز" sandbox="allow-same-origin" srcDoc={html} onLoad={fit} className="absolute top-0 right-0 block border-0"
            style={{ width: 794, height: size.height, transform: `scale(${size.scale})`, transformOrigin: 'top right' }} />
        </div>
      </div>
    </section>
    {terms.length > 0 && <details className="rounded-2xl bg-white border border-sand/60 p-4">
      <summary className="cursor-pointer text-sm font-bold text-chocolate">اقرأ الشروط والأحكام بخط واضح</summary>
      <ol className="mt-3 space-y-2.5 text-[15px] leading-8 text-charcoal/85 list-decimal ps-5">{terms.map((term, i) => <li key={i}>{term}</li>)}</ol>
    </details>}
    {draft && !signed && <Sign key={`${token}:${view.document_hash}`} token={token} view={view} reload={reload} />}
    {draft && signed && <Receipt token={token} view={view} reload={reload} />}
  </>;
}

function Sign({ token, view, reload }: { token: string; view: CustomerView; reload: () => Promise<boolean> }) {
  const api = useReservationLinkApi(), task = useCustomerTask(`${token}:${view.document_hash}`);
  const [agree, setAgree] = useState(false), [name, setName] = useState(String(view.snapshot.client_name ?? '')), [png, setPng] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false), [msg, setMsg] = useState(''), [attempt, setAttempt] = useState(0);
  const sign = async () => {
    if (acknowledged || !agree || !png || name.trim().length < 2 || !task.begin()) return false;
    try {
      const r = await api.call<{ ok?: boolean }>(token, 'sign', { name, image: png, document_hash: view.document_hash });
      if (!task.current()) return false;
      if (r.ok) { setAcknowledged(true); setMsg(''); return await reload(); }
      setMsg(r.error === 'session' ? 'انتهت الجلسة. أعد فتح الرابط وأدخل رمزاً جديداً.' : r.error === 'name' ? 'اكتب اسمك الكامل.' : r.error === 'signature' ? 'ارسم توقيعك في المساحة المخصصة.' : r.error === 'document_changed' ? 'تغيّر النموذج. أعد تحميل الصفحة.' : r.error === 'already_signed' ? 'تم توقيع النموذج مسبقاً.' : r.error === 'unit_taken' ? UNIT_TAKEN : 'تعذر حفظ التوقيع. حاول مرة أخرى.');
      if (r.error === 'session' || r.error === 'already_signed') window.location.reload();
    } catch { if (!task.current()) return false; setMsg('تعذر حفظ التوقيع. حاول مرة أخرى.'); }
    finally { task.finish(); }
    setAttempt((value) => value + 1); return false;
  };
  return <section className="customer-panel space-y-4">
    <h2>توقيع النموذج</h2>
    <fieldset className="customer-modal-content space-y-4" disabled={task.busy || acknowledged}>
      <Tick checked={agree} onChange={setAgree} label="قرأت نموذج الحجز وجميع الشروط والأحكام أعلاه، وأوافق عليها." />
      <TextField label="الاسم الكامل" value={name} onChange={setName} maxLength={120} autoComplete="name" />
      <div style={{ pointerEvents: task.busy || acknowledged ? 'none' : undefined }}><p>التوقيع</p><SignaturePad onChange={setPng} /></div>
    </fieldset>
    {acknowledged && <p role="status">تم توقيع النموذج. حدّث الصفحة لقراءة الخطوة التالية.</p>}
    {msg && <FailureBanner message={msg} attempt={attempt} onRetry={async () => { if (!await (acknowledged ? reload() : sign())) throw new Error(msg); }} onClose={() => setMsg('')} />}
    <CustomerSaveBar primary={acknowledged ? <Button tone="main" onClick={async () => { await reload(); }}>تحديث النموذج</Button> : <Button tone="main" busy={task.busy} disabled={task.busy || !agree || !png || name.trim().length < 2} onClick={() => void sign()}>توقيع النموذج</Button>} />
    <p>بالضغط على «توقيع النموذج» يُعد توقيعك الإلكتروني ملزماً، ويُسجل مع وقت التوقيع والتحقق من رقم جوالك.</p>
  </section>;
}

function Receipt({ token, view, reload }: { token: string; view: CustomerView; reload: () => Promise<boolean> }) {
  const api = useReservationLinkApi(), task = useCustomerTask(token), s = view.snapshot;
  const [msg, setMsg] = useState(''), [attempt, setAttempt] = useState(0), [retryKind, setRetryKind] = useState<'upload' | 'copy' | null>(null);
  const [acknowledged, setAcknowledged] = useState(false), [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const retainedFile = useRef<File | null>(null), copyLock = useRef(false), copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);
  const fail = (message: string, retry: 'upload' | 'copy' | null) => { setMsg(message); setRetryKind(retry); setAttempt((value) => value + 1); };
  const upload = async (file: File | undefined) => {
    if (!file || acknowledged || !task.current()) return false;
    retainedFile.current = file;
    if (file.size > 10 * 1024 * 1024) { fail('الحد الأقصى لحجم الملف 10 ميجابايت.', null); return false; }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'].includes(file.type)) { fail('ارفع صورة أو ملف PDF.', null); return false; }
    if (!task.begin()) return false;
    try {
      const r = await api.upload(token, file); if (!task.current()) return false;
      if (r.ok) { setAcknowledged(true); setMsg(''); return await reload(); }
      fail(r.error === 'session' ? 'انتهت الجلسة. أعد فتح الرابط وأدخل رمزاً جديداً.' : r.error === 'type' ? 'ارفع صورة أو ملف PDF.' : r.error === 'size' ? 'الحد الأقصى لحجم الملف 10 ميجابايت.' : r.error === 'unit_taken' ? UNIT_TAKEN : 'تعذر رفع الإيصال. حاول مرة أخرى.', 'upload');
    } catch { if (!task.current()) return false; fail('تعذر رفع الإيصال. حاول مرة أخرى.', 'upload'); }
    finally { task.finish(); }
    return false;
  };
  const copy = async () => {
    if (!task.current() || copyLock.current) return false; copyLock.current = true;
    try { await navigator.clipboard.writeText(String(s.bank_iban ?? '')); if (!task.current()) return false; if (retryKind === 'copy') setMsg(''); setCopied(true); if (copiedTimer.current) clearTimeout(copiedTimer.current); copiedTimer.current = setTimeout(() => { if (task.current()) setCopied(false); }, 2000); return true; }
    catch { if (task.current()) fail('تعذر نسخ الآيبان. حاول مرة أخرى.', 'copy'); return false; }
    finally { copyLock.current = false; }
  };
  return <section className="customer-panel space-y-4">
    <div role="status" className="flex items-center gap-2"><CheckCircle2 size={18} aria-hidden />تم توقيع النموذج</div>
    <h2>إيصال دفع رسوم الحجز</h2>
    <p>حوّل رسوم الحجز <b>{money(s.reservation_amount)}</b> إلى حساب الشركة، ثم ارفع صورة الإيصال أو ملف PDF.</p>
    <dl className="rounded-xl bg-cream-light p-3 grid gap-3">
      <div className="flex justify-between gap-3"><dt>البنك</dt><dd>{String(s.bank_name ?? '')}</dd></div>
      <div className="flex justify-between gap-3"><dt>اسم الحساب</dt><dd>{String(s.bank_account_name ?? '')}</dd></div>
      <div className="flex flex-wrap justify-between gap-3 items-center"><dt>الآيبان</dt><dd className="flex flex-wrap items-center gap-2"><bdi dir="ltr">{String(s.bank_iban ?? '')}</bdi><Button aria-label="نسخ الآيبان" onClick={() => void copy()}><Copy size={20} />نسخ الآيبان</Button></dd></div>
      {copied && <p role="status">نُسخ الآيبان.</p>}
    </dl>
    {acknowledged && <p role="status">تم استلام الإيصال. حدّث الصفحة لقراءة حالة الحجز.</p>}
    <label className={`flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-sand p-6 cursor-pointer ${task.busy ? 'opacity-60' : ''}`}>
      <FileUp aria-hidden size={24} /><span>{task.busy ? 'جارٍ الرفع…' : 'اختر صورة الإيصال أو ملف PDF'}</span><span>حتى 10 ميجابايت</span>
      <input ref={fileInput} type="file" accept="image/*,application/pdf" className="sr-only" disabled={task.busy || acknowledged} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file); }} />
    </label>
    {retainedFile.current && <p>{retainedFile.current.name}</p>}
    <CustomerSaveBar primary={acknowledged ? <Button tone="main" onClick={async () => { await reload(); }}>تحديث حالة الحجز</Button> : <Button tone="main" busy={task.busy} disabled={task.busy} onClick={() => fileInput.current?.click()}>اختر صورة الإيصال أو ملف PDF</Button>} />
    {msg && <FailureBanner message={msg} attempt={attempt} onRetry={retryKind ? async () => { if (!await (retryKind === 'copy' ? copy() : acknowledged ? reload() : upload(retainedFile.current ?? undefined))) throw new Error(msg); } : undefined} onClose={() => setMsg('')} />}
  </section>;
}

/** After the receipt: thanks, where the reservation stands, and the signed copy when the company has signed. */
function ThankYou({ token, view, reload }: { token: string; view: CustomerView; reload: () => Promise<boolean> }) {
  const api = useReservationLinkApi(), task = useCustomerTask(token);
  const s = view.snapshot;
  const [refreshing, setRefreshing] = useState(false);
  const [msg, setMsg] = useState('');
  const confirmed = view.status !== 'draft';
  const first = String(s.client_name ?? '').trim().split(/\s+/)[0] ?? '';
  const day = (v: unknown) => (v ? new Date(String(v)).toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const download = async () => {
    if (!task.begin()) return false;
    try {
      const r = await api.call<{ url?: string }>(token, 'copy'); if (!task.current()) return false;
      if (r.url) { setMsg(''); window.location.href = r.url; return true; }
      setMsg(r.error === 'session' ? 'انتهت الجلسة. أعد فتح الرابط.' : 'النسخة الموقعة غير جاهزة بعد.');
    } catch { if (task.current()) setMsg('تعذر تحميل النسخة الموقعة. حاول مرة أخرى.'); }
    finally { task.finish(); }
    return false;
  };
  const refreshLock = useRef(false);
  const refresh = async () => { if (refreshLock.current || !task.current()) return; refreshLock.current = true; setRefreshing(true); try { await reload(); } finally { refreshLock.current = false; if (task.current()) setRefreshing(false); } };
  const steps: Array<{ title: string; done: boolean; at?: unknown; note?: string }> = [
    { title: 'توقيع نموذج الحجز', done: !!view.client_signature || view.paper_signed, at: view.client_signature?.signed_at },
    { title: 'رفع إيصال دفع رسوم الحجز', done: !!view.receipt_at || confirmed, at: view.receipt_at },
    { title: 'تأكيد الحجز من الشركة', done: confirmed, at: view.confirmed_at,
      note: confirmed ? undefined : 'قيد المراجعة: نتحقق من وصول المبلغ ثم نؤكد حجزك. لن تنتهي مدة حجزك أثناء ذلك.' },
    { title: 'نموذج الحجز موقعاً من الشركة', done: view.signed_copy, note: view.signed_copy ? undefined : confirmed ? 'نجهز النسخة الموقعة، وستتمكن من تحميلها من هذا الرابط قريباً.' : undefined },
  ];
  const current = steps.findIndex((x) => !x.done);
  return <>
    <section className="rounded-2xl border border-emerald-200 bg-white p-6 text-center space-y-3">
      <CheckCircle2 size={44} className="mx-auto text-emerald-600" />
      <h1 className="text-2xl font-bold text-chocolate">{first ? `شكراً لك يا ${first}` : 'شكراً لك'}</h1>
      <p className="text-sm leading-relaxed text-charcoal/70">{confirmed ? 'تم تأكيد حجزك. نسعد بخدمتك.' : 'استلمنا إيصال الدفع وتوقيعك. سنؤكد حجزك بعد التحقق من وصول المبلغ.'}</p>
      <dl className="mx-auto grid max-w-sm gap-1.5 rounded-xl bg-cream-light p-3 text-sm text-start">
        {s.project_name ? <div className="flex justify-between gap-3"><dt className="text-charcoal/60">المشروع</dt><dd className="font-semibold">{String(s.project_name)}</dd></div> : null}
        {s.unit_number ? <div className="flex justify-between gap-3"><dt className="text-charcoal/60">الوحدة</dt><dd className="font-semibold">{String(s.unit_number)}</dd></div> : null}
        {s.reservation_number ? <div className="flex justify-between gap-3"><dt className="text-charcoal/60">رقم الحجز</dt><dd className="font-semibold" dir="ltr">{String(s.reservation_number)}</dd></div> : null}
        <div className="flex justify-between gap-3"><dt className="text-charcoal/60">رسوم الحجز</dt><dd className="font-semibold">{money(s.reservation_amount)}</dd></div>
      </dl>
    </section>
    <section className="rounded-2xl border border-sand/60 bg-white p-5 space-y-3" aria-label="حالة الحجز">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-chocolate">حالة الحجز</h2>
        <Button type="button" onClick={() => void refresh()} disabled={refreshing} className="inline-flex items-center gap-1 text-xs font-semibold text-copper disabled:opacity-50">
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />تحديث</Button>
      </div>
      <ol className="space-y-3">
        {steps.map((x, i) => <li key={x.title} className="flex items-start gap-3">
          {x.done ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600" /> : i === current ? <Clock3 size={20} className="mt-0.5 shrink-0 text-copper" /> : <CircleDashed size={20} className="mt-0.5 shrink-0 text-charcoal/30" />}
          <div className="min-w-0">
            <p className={`text-sm font-semibold ${x.done ? 'text-charcoal' : i === current ? 'text-copper' : 'text-charcoal/45'}`}>{x.title}</p>
            {x.done && x.at ? <p className="text-xs text-charcoal/50">{day(x.at)}</p> : null}
            {x.note && i === current ? <p className="mt-1 text-xs leading-relaxed text-charcoal/65">{x.note}</p> : null}
          </div>
        </li>)}
      </ol>
      {view.signed_copy && <Button type="button" disabled={task.busy} busy={task.busy} onClick={() => void download()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-copper px-4 py-3 font-bold text-white disabled:opacity-50">
        <Download size={16} />{task.busy ? 'جارٍ التجهيز…' : 'تحميل نموذج الحجز الموقع'}</Button>}
      {msg && <FailureBanner message={msg} attempt={1} onRetry={async () => { if (!await download()) throw new Error(msg); }} onClose={() => setMsg('')} />}
    </section>
    <p className="text-center text-xs leading-relaxed text-charcoal/55">لأي استفسار تواصل مع موظف المبيعات. يمكنك العودة لهذا الرابط في أي وقت لمعرفة حالة حجزك.</p>
  </>;
}
