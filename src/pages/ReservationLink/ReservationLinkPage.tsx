/**
 * /r/:token — the customer's reservation page (docs/reservation-signing.md).
 * No account: the secret link opens it (a one-time code sent to the
 * phone on the reservation is asked first only while APP_RESERVATION_CODE
 * is "required"); a session lasts 30 minutes. The customer reads the
 * frozen document, signs it on screen, uploads the payment receipt, and later
 * downloads the copy signed by the company. Arabic, right to left, phone first.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, CircleDashed, Clock3, Copy, Download, FileUp, Loader2, LockKeyhole, RefreshCw } from 'lucide-react';
import type { JSONContent } from '@tiptap/core';
import SignaturePad from '@/components/SignaturePad';
import { reservationDisplayValues, reservationDocumentHtml } from '@/lib/reservations/pdf';
import { customerCall, uploadReceipt, type CustomerView } from '@/lib/reservations/signing';
import { companyLogoUrl, useCompanyProfile } from '@/lib/companyProfile/client';
import { companyDisplayName, companyThemeVars, companyWebsiteLabel, documentFontFaces, type PublicCompanyProfile } from '@/lib/companyProfile/format';

type Opened = { state: 'active' | 'gone' | 'cancelled' | 'expired' | 'unit_taken'; phone_masked?: string; title?: string; code_channel?: 'whatsapp' | 'sms' | null; signed_in?: boolean };
/** Another reservation won the unit (docs/sales/lead-to-keys.md): the customer is told, kindly, what happens next. */
const UNIT_TAKEN = 'هذه الوحدة لم تعد متاحة: حُجزت لعميل آخر. سيتواصل معك موظف المبيعات ليعرض عليك وحدة أخرى، أو لترتيب استرداد ما دفعته.';
const FONTS = documentFontFaces();
const money = (v: unknown) => Number(v).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export default function ReservationLinkPage() {
  const { token = '' } = useParams();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [view, setView] = useState<CustomerView | null>(null);
  const [error, setError] = useState('');
  const company = useCompanyProfile();
  const companyName = companyDisplayName(company, 'ar');
  const logo = companyLogoUrl(company);
  useEffect(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; document.title = companyName ? `نموذج حجز وحدة — ${companyName}` : 'نموذج حجز وحدة'; }, [companyName]);

  const loadView = useCallback(async () => {
    const v = await customerCall<CustomerView>(token, 'view');
    if (v.error === 'session') { setView(null); return false; }
    if (v.error) { setError(v.error === 'cancelled' ? 'تم إلغاء هذا الحجز.' : v.error === 'expired' ? 'انتهت مدة هذا الحجز.' : v.error === 'unit_taken' ? UNIT_TAKEN : 'تعذر تحميل النموذج. حاول مرة أخرى.'); return false; }
    setView(v); return true;
  }, [token]);

  useEffect(() => {
    void (async () => {
      const o = await customerCall<Opened>(token, 'open');
      if (o.error) { setError('تعذر فتح الرابط. تحقق من اتصالك وحاول مرة أخرى.'); return; }
      setOpened(o);
      if (o.state === 'active' && o.signed_in) await loadView();
    })();
  }, [token, loadView]);

  return (
    <div className="min-h-screen bg-cream-light text-charcoal" dir="rtl" style={{ ...companyThemeVars(company), fontFamily: 'Tajawal, Arial, sans-serif' } as CSSProperties}>
      <style>{FONTS}</style>
      <header className="bg-white border-b border-sand/60">
        <div className="mx-auto max-w-3xl px-4 py-3 flex items-center justify-between">
          {logo ? <img src={logo} alt={companyName} className="h-8 w-auto" /> : <span className="text-sm font-bold text-chocolate">{companyName}</span>}
          <span className="inline-flex items-center gap-1 text-xs text-charcoal/60"><LockKeyhole size={13} />رابط آمن</span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6 space-y-5">
        {error ? <Notice tone="error" title={error} />
          : !opened ? <Spinner />
          : opened.state === 'gone' ? <Notice tone="error" title="هذا الرابط لم يعد صالحاً" body="ربما أُرسل لك رابط أحدث. تواصل مع موظف المبيعات للحصول على الرابط الصحيح." />
          : opened.state === 'cancelled' ? <Notice tone="error" title="تم إلغاء هذا الحجز" />
          : opened.state === 'expired' ? <Notice tone="error" title="انتهت مدة هذا الحجز" body="تواصل مع موظف المبيعات إذا كنت ما زلت ترغب بالحجز." />
          : opened.state === 'unit_taken' ? <Notice tone="error" title="الوحدة لم تعد متاحة" body={UNIT_TAKEN} />
          : !view ? <Verify token={token} opened={opened} onVerified={loadView} companyName={companyName} />
          : <Reservation token={token} view={view} reload={loadView} company={company} />}
      </main>
      <footer className="pb-8 text-center text-xs text-charcoal/45" dir="ltr">{companyWebsiteLabel(company)}</footer>
    </div>
  );
}

function Spinner() { return <div className="flex justify-center py-16 text-copper"><Loader2 className="animate-spin" /></div>; }
function Notice({ tone, title, body }: { tone: 'error' | 'ok'; title: string; body?: string }) {
  return <section className={`rounded-2xl border p-5 ${tone === 'error' ? 'border-red-200 bg-white' : 'border-emerald-200 bg-emerald-50'}`}>
    <h1 className={`text-lg font-bold ${tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{title}</h1>
    {body && <p className="mt-2 text-sm text-charcoal/70 leading-relaxed">{body}</p>}
  </section>;
}

function Verify({ token, opened, onVerified, companyName }: { token: string; opened: Opened; onVerified: () => Promise<boolean>; companyName: string }) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(id); }, [wait]);
  const send = async () => {
    setBusy(true); setMsg('');
    const r = await customerCall<{ ok?: boolean }>(token, 'send_code');
    setBusy(false);
    if (r.ok) { setSent(true); setWait(60); return; }
    if (r.error === 'wait') { setSent(true); setWait(r.retry_after ?? 60); return; }
    setMsg(r.error === 'limit' ? 'تم إرسال عدد كبير من الرموز اليوم. حاول غداً أو تواصل مع موظف المبيعات.'
      : r.code === 'SEND_DISABLED' ? 'إرسال الرمز غير متاح حالياً. تواصل مع موظف المبيعات.' : 'تعذر إرسال الرمز. حاول بعد دقيقة.');
  };
  const verify = async () => {
    setBusy(true); setMsg('');
    const r = await customerCall<{ ok?: boolean }>(token, 'verify', { code });
    if (r.ok) { if (!(await onVerified())) setMsg('تعذر فتح النموذج. حاول مرة أخرى.'); setBusy(false); return; }
    setBusy(false);
    setMsg(r.error === 'wrong' ? `الرمز غير صحيح.${r.remaining != null ? ` المحاولات المتبقية: ${r.remaining}` : ''}`
      : r.error === 'expired_code' ? 'انتهت صلاحية الرمز. اطلب رمزاً جديداً.' : r.error === 'locked' ? 'محاولات كثيرة غير صحيحة. حاول بعد ساعة.' : 'تعذر التحقق. حاول مرة أخرى.');
    if (r.error === 'expired_code') { setSent(false); setCode(''); }
  };
  return <section className="rounded-2xl bg-white border border-sand/60 p-5 space-y-4">
    <div>
      <h1 className="text-xl font-bold text-chocolate">{opened.title || 'نموذج حجز وحدة'}</h1>
      <p className="mt-2 text-sm text-charcoal/70 leading-relaxed">للحفاظ على خصوصيتك، سنرسل رمز تحقق {opened.code_channel === 'sms' ? 'برسالة نصية' : `عبر واتساب من الحساب الرسمي${companyName ? ` لـ${companyName}` : ''}`} إلى رقم جوالك المسجل لدينا <b dir="ltr" className="inline-block">{opened.phone_masked}</b>.</p>
    </div>
    {!opened.code_channel && <p className="text-sm text-amber-800 bg-amber-50 rounded-xl p-3">إرسال الرمز غير متاح حالياً. تواصل مع موظف المبيعات لإرسال النموذج بطريقة أخرى.</p>}
    {sent && opened.code_channel === 'whatsapp' && <p className="text-sm text-charcoal/70 bg-cream-light rounded-xl p-3">وصلك الرمز في واتساب. اضغط «نسخ الرمز» في الرسالة ثم الصقه هنا.</p>}
    {!sent ? <button type="button" disabled={busy || !opened.code_channel} onClick={() => void send()} className="w-full rounded-xl bg-copper py-3 font-bold text-white disabled:opacity-50">{busy ? 'جارٍ الإرسال…' : 'أرسل رمز التحقق'}</button>
      : <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="space-y-3">
          <label className="block text-sm font-semibold">رمز التحقق
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" dir="ltr" autoFocus
              className="mt-1.5 w-full rounded-xl border border-sand px-3 py-3 text-center text-2xl tracking-[.5em] font-bold" aria-label="رمز التحقق" />
          </label>
          <button type="submit" disabled={busy || code.length !== 6} className="w-full rounded-xl bg-copper py-3 font-bold text-white disabled:opacity-50">{busy ? 'جارٍ التحقق…' : 'تحقق وافتح النموذج'}</button>
          <button type="button" disabled={busy || wait > 0} onClick={() => void send()} className="w-full text-sm text-copper disabled:text-charcoal/40">{wait > 0 ? `إعادة الإرسال بعد ${wait} ثانية` : 'إعادة إرسال الرمز'}</button>
        </form>}
    {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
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
    <ol className="grid grid-cols-4 gap-1 text-[11px] text-center">
      {['مراجعة النموذج', 'التوقيع', 'إيصال الدفع', 'تأكيد الحجز'].map((label, i) => <li key={label} className={`rounded-lg px-1 py-2 ${i + 1 < step ? 'bg-emerald-50 text-emerald-800' : i + 1 === step ? 'bg-copper text-white font-bold' : 'bg-white text-charcoal/50'}`}>{label}</li>)}
    </ol>
    <section className="rounded-2xl bg-white border border-sand/60 overflow-hidden">
      <div className="flex justify-end border-b border-sand/50 px-3 py-2">
        <button type="button" onClick={() => setFull((v) => !v)} className="text-xs font-semibold text-copper">{full ? 'ملاءمة الشاشة' : 'عرض بالحجم الكامل'}</button>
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
    {draft && !signed && <Sign token={token} view={view} reload={reload} />}
    {draft && signed && <Receipt token={token} view={view} reload={reload} />}
  </>;
}

function Sign({ token, view, reload }: { token: string; view: CustomerView; reload: () => Promise<boolean> }) {
  const [agree, setAgree] = useState(false);
  const [name, setName] = useState(String(view.snapshot.client_name ?? ''));
  const [png, setPng] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const sign = async () => {
    setBusy(true); setMsg('');
    const r = await customerCall<{ ok?: boolean }>(token, 'sign', { name, image: png, document_hash: view.document_hash });
    if (r.ok) { await reload(); setBusy(false); return; }
    setBusy(false);
    setMsg(r.error === 'session' ? 'انتهت الجلسة. أعد فتح الرابط وأدخل رمزاً جديداً.' : r.error === 'name' ? 'اكتب اسمك الكامل.' : r.error === 'signature' ? 'ارسم توقيعك في المساحة المخصصة.'
      : r.error === 'document_changed' ? 'تغيّر النموذج. أعد تحميل الصفحة.' : r.error === 'already_signed' ? 'تم توقيع النموذج مسبقاً.' : r.error === 'unit_taken' ? UNIT_TAKEN : 'تعذر حفظ التوقيع. حاول مرة أخرى.');
    if (r.error === 'session' || r.error === 'already_signed') window.location.reload();
  };
  return <section className="rounded-2xl bg-white border border-sand/60 p-5 space-y-4">
    <h2 className="text-lg font-bold text-chocolate">توقيع النموذج</h2>
    <label className="flex items-start gap-2 text-sm leading-relaxed"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 h-4 w-4 accent-copper" />
      قرأت نموذج الحجز وجميع الشروط والأحكام أعلاه، وأوافق عليها.</label>
    <label className="block text-sm font-semibold">الاسم الكامل
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="mt-1.5 w-full rounded-xl border border-sand px-3 py-2.5" autoComplete="name" />
    </label>
    <div><p className="text-sm font-semibold mb-1.5">التوقيع</p><SignaturePad onChange={setPng} /></div>
    <button type="button" disabled={busy || !agree || !png || name.trim().length < 2} onClick={() => void sign()} className="w-full rounded-xl bg-copper py-3 font-bold text-white disabled:opacity-50">
      {busy ? 'جارٍ الحفظ…' : 'توقيع النموذج'}</button>
    <p className="text-xs text-charcoal/50 leading-relaxed">بالضغط على «توقيع النموذج» يُعد توقيعك الإلكتروني ملزماً، ويُسجل مع وقت التوقيع والتحقق من رقم جوالك.</p>
    {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
  </section>;
}

function Receipt({ token, view, reload }: { token: string; view: CustomerView; reload: () => Promise<boolean> }) {
  const s = view.snapshot;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setMsg('الحد الأقصى لحجم الملف 10 ميجابايت.'); return; }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'].includes(file.type)) { setMsg('ارفع صورة أو ملف PDF.'); return; }
    setBusy(true); setMsg('');
    const r = await uploadReceipt(token, file);
    if (r.ok) { await reload(); setBusy(false); return; }
    setBusy(false);
    setMsg(r.error === 'session' ? 'انتهت الجلسة. أعد فتح الرابط وأدخل رمزاً جديداً.' : r.error === 'type' ? 'ارفع صورة أو ملف PDF.' : r.error === 'size' ? 'الحد الأقصى لحجم الملف 10 ميجابايت.' : r.error === 'unit_taken' ? UNIT_TAKEN : 'تعذر رفع الإيصال. حاول مرة أخرى.');
  };
  return <section className="rounded-2xl bg-white border border-sand/60 p-5 space-y-4">
    <div className="flex items-center gap-2 text-emerald-700 text-sm font-semibold"><CheckCircle2 size={18} />تم توقيع النموذج</div>
    <h2 className="text-lg font-bold text-chocolate">إيصال دفع رسوم الحجز</h2>
    <p className="text-sm text-charcoal/70 leading-relaxed">حوّل رسوم الحجز <b>{money(s.reservation_amount)} ر.س</b> إلى حساب الشركة، ثم ارفع صورة الإيصال أو ملف PDF.</p>
    <dl className="rounded-xl bg-cream-light p-3 text-sm grid gap-1.5">
      <div className="flex justify-between gap-3"><dt className="text-charcoal/60">البنك</dt><dd className="font-semibold">{String(s.bank_name ?? '')}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-charcoal/60">اسم الحساب</dt><dd className="font-semibold text-start">{String(s.bank_account_name ?? '')}</dd></div>
      <div className="flex justify-between gap-3 items-center"><dt className="text-charcoal/60">الآيبان</dt>
        <dd className="flex items-center gap-2"><span dir="ltr" className="font-mono text-xs sm:text-sm">{String(s.bank_iban ?? '')}</span>
          <button type="button" aria-label="نسخ الآيبان" onClick={() => { void navigator.clipboard.writeText(String(s.bank_iban ?? '')); setCopied(true); }} className="text-copper"><Copy size={15} /></button></dd></div>
      {copied && <p className="text-xs text-copper">نُسخ الآيبان.</p>}
    </dl>
    <label className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-sand p-6 text-sm cursor-pointer ${busy ? 'opacity-60' : ''}`}>
      {busy ? <Loader2 className="animate-spin text-copper" /> : <FileUp className="text-copper" />}
      <span className="font-semibold">{busy ? 'جارٍ الرفع…' : 'اختر صورة الإيصال أو ملف PDF'}</span>
      <span className="text-xs text-charcoal/50">حتى 10 ميجابايت</span>
      <input type="file" accept="image/*,application/pdf" className="sr-only" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
    </label>
    {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
  </section>;
}

/** After the receipt: thanks, where the reservation stands, and the signed copy when the company has signed. */
function ThankYou({ token, view, reload }: { token: string; view: CustomerView; reload: () => Promise<boolean> }) {
  const s = view.snapshot;
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [msg, setMsg] = useState('');
  const confirmed = view.status !== 'draft';
  const first = String(s.client_name ?? '').trim().split(/\s+/)[0] ?? '';
  const day = (v: unknown) => (v ? new Date(String(v)).toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const download = async () => {
    setBusy(true); setMsg('');
    const r = await customerCall<{ url?: string }>(token, 'copy');
    setBusy(false);
    if (r.url) window.location.href = r.url;
    else setMsg(r.error === 'session' ? 'انتهت الجلسة. أعد فتح الرابط.' : 'النسخة الموقعة غير جاهزة بعد.');
  };
  const refresh = async () => { setRefreshing(true); await reload(); setRefreshing(false); };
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
        <div className="flex justify-between gap-3"><dt className="text-charcoal/60">رسوم الحجز</dt><dd className="font-semibold">{money(s.reservation_amount)} ر.س</dd></div>
      </dl>
    </section>
    <section className="rounded-2xl border border-sand/60 bg-white p-5 space-y-3" aria-label="حالة الحجز">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-chocolate">حالة الحجز</h2>
        <button type="button" onClick={() => void refresh()} disabled={refreshing} className="inline-flex items-center gap-1 text-xs font-semibold text-copper disabled:opacity-50">
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />تحديث</button>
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
      {view.signed_copy && <button type="button" disabled={busy} onClick={() => void download()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-copper px-4 py-3 font-bold text-white disabled:opacity-50">
        <Download size={16} />{busy ? 'جارٍ التجهيز…' : 'تحميل نموذج الحجز الموقع'}</button>}
      {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}
    </section>
    <p className="text-center text-xs leading-relaxed text-charcoal/55">لأي استفسار تواصل مع موظف المبيعات. يمكنك العودة لهذا الرابط في أي وقت لمعرفة حالة حجزك.</p>
  </>;
}
