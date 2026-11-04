/**
 * Settings → AI use → an AI invoice (docs/ai-billing.md): Wassel's invoice to the company for AI
 * use beyond its plan allowance, with VAT, and the month's statement by feature. Printable. Until
 * an invoicing tool that meets ZATCA's rules is connected, this is the invoice the database
 * issued, and the page says it is not the tax invoice; the tool's tax invoice is linked here.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CreditCard, Printer, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { serviceOn } from '@/lib/services';
import { dayText } from '@/lib/commerce/format';
import { Button } from '@/pages/Settings/Workspaces/ui';
import { aiReadError, aiSar, aiUsageApi, countText, instantDay, monthText, reportAiReadError, type AiInvoice, type AiUsageApi } from '@/lib/aiUsage/client';
import { AiReadController } from '@/lib/aiUsage/reads';

const PARTY_FIELDS: [string, string, string][] = [
  ['name', 'Name', 'الاسم'], ['vat_number', 'VAT number', 'الرقم الضريبي'], ['cr_number', 'Commercial registration', 'السجل التجاري'],
  ['address', 'Address', 'العنوان'], ['phone', 'Phone', 'الهاتف'], ['email', 'Email', 'البريد الإلكتروني'],
  ['bank_name', 'Bank', 'البنك'], ['iban', 'IBAN', 'الآيبان'], ['account_name', 'Account name', 'اسم الحساب'],
];

// Printing shows the invoice alone: no sidebar, header, menu backdrop or buttons.
const PRINT_CSS = `@media print {
  .sidebar, .sidebar-backdrop, .main-content > header, .ai-noprint { display: none !important; }
  .main-content { margin: 0 !important; }
  .main-content > main { padding: 0 !important; }
  body, .main-content { background: #fff !important; }
  .ai-invoice { border: 0 !important; border-radius: 0 !important; padding: 0 !important; }
}`;

function BackToAiUse({ isAr }: { isAr: boolean }) {
  return <Link to="/settings/ai-usage" className="ai-noprint inline-flex items-center gap-1.5 text-xs text-charcoal/70 hover:text-copper transition mb-4">
    <ArrowLeft size={14} className="rtl:rotate-180" />
    <span>{isAr ? 'استخدام الذكاء الاصطناعي' : 'AI use'}</span>
  </Link>;
}

export default function AiInvoicePage({ api = aiUsageApi }: { api?: AiUsageApi }) {
  const { id } = useParams<{ id: string }>();
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const money = (v: unknown) => aiSar(v, isAr);
  const [cachedInv, setInv] = useState<AiInvoice | null>(null);
  const [failure, setFailure] = useState<{ id: string; error: unknown } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const invRef = useRef<AiInvoice | null>(null);
  invRef.current = cachedInv;
  const readsRef = useRef<AiReadController | null>(null);
  if (!readsRef.current) readsRef.current = new AiReadController();
  const reads = readsRef.current;
  useEffect(() => {
    reads.activate();
    return () => reads.dispose();
  }, [reads]);

  const load = useCallback(async () => {
    if (!id) return;
    const ticket = reads.begin(id);
    setFailure(null);
    setLoading(true);
    if (invRef.current?.id !== id) setInv(null);
    try {
      const next = await api.invoice(id);
      if (!reads.owns(ticket)) return;
      if (next.id !== id) throw new Error('The invoice response did not match the requested invoice.');
      invRef.current = next;
      setInv(next);
    } catch (e) {
      if (!reads.owns(ticket)) return;
      reportAiReadError(`invoice ${id}`, e);
      setFailure({ id, error: e });
    } finally {
      if (reads.owns(ticket)) setLoading(false);
    }
  }, [api, id, reads]);
  useEffect(() => { void load(); }, [load]);

  // Route changes do not remount this component. Never print or pay an invoice retained for another URL.
  const currentInv = cachedInv?.id === id ? cachedInv : null;
  const currentFailure = failure !== null && failure.id === id ? failure.error : null;

  if (!currentInv) {
    return <div className="p-6" dir={isAr ? 'rtl' : 'ltr'}><BackToAiUse isAr={isAr} />
      {currentFailure !== null ? <><p role="alert" className="text-sm text-red-700 mb-3">{aiReadError(currentFailure, isAr, 'invoice')}</p><Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></>
        : <p role="status" className="text-sm text-charcoal/70">{t('Loading…', 'جارٍ التحميل…')}</p>}
    </div>;
  }
  const inv = currentInv;

  // A field in this language, else the plain one, else the other language's: details given in one
  // language still print in the other.
  const field = (p: Record<string, string>, k: string) => p[`${k}_${isAr ? 'ar' : 'en'}`] || p[k] || p[`${k}_${isAr ? 'en' : 'ar'}`] || '';
  const party = (label: string, p: Record<string, string>) => <div>
    <h2 className="text-xs font-bold text-charcoal/70 mb-1">{label}</h2>
    <dl className="text-sm space-y-0.5">{PARTY_FIELDS.filter(([k]) => field(p, k)).map(([k, en, ar]) =>
      <div key={k} className="flex flex-wrap gap-x-2"><dt className="text-charcoal/70 w-36 shrink-0">{t(en, ar)}</dt><dd className="min-w-0 break-words"><bdi>{field(p, k)}</bdi></dd></div>)}</dl>
    {!Object.keys(p).length && <p className="text-xs text-charcoal/70">{t('Not set yet.', 'لم تُحدَّد بعد.')}</p>}
  </div>;

  const pay = async () => {
    setBusy(true);
    try { window.location.assign((await api.payInvoice(inv.id)).url); }
    catch (e) { addToast(t('The payment could not start: ', 'تعذّر بدء الدفع: ') + (e instanceof Error ? e.message : String(e)), 'error'); setBusy(false); }
  };
  const taxInvoice = inv.connector_status === 'sent' && inv.connector_url;
  const hasBank = Boolean(field(inv.issuer, 'iban'));
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const overdue = inv.status === 'issued' && String(inv.due_on) < today;
  const absorbed = Number(inv.statement?.absorbed_sar ?? 0);
  const creditNoteTime = inv.credit_note_at
    ? new Date(inv.credit_note_at).toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' })
    : '';

  return (
    <div className="p-6 pb-24 max-w-3xl" dir={isAr ? 'rtl' : 'ltr'}>
      <style>{PRINT_CSS}</style>
      <BackToAiUse isAr={isAr} />
      {currentFailure !== null && <p role="alert" className="ai-noprint text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{aiReadError(currentFailure, isAr, 'invoice')} {t('This is the last successfully read copy. Retry to refresh it.', 'هذه آخر نسخة قُرئت بنجاح. أعد المحاولة لتحديثها.')} <Button tone="secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></p>}
      <div className="ai-noprint flex flex-wrap items-center justify-end gap-2 mb-4">
        {inv.can_pay && serviceOn('/api/ai-billing/pay') && <Button disabled={busy} onClick={() => void pay()}><CreditCard size={15} />{t('Pay by card', 'الدفع بالبطاقة')}</Button>}
        <Button tone="secondary" onClick={() => window.print()}><Printer size={15} />{t('Print', 'طباعة')}</Button>
      </div>
      <article className="ai-invoice bg-white border border-sand/60 rounded-2xl p-6">
        {taxInvoice
          ? inv.status === 'void'
            ? <p className={`text-sm rounded-xl border px-4 py-3 mb-5 ${inv.credit_note_ref ? 'border-sand/60 bg-cream text-charcoal/80' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
              {inv.credit_note_ref
                ? t('The linked tax invoice is cancelled, with the credit-note evidence below.', 'الفاتورة الضريبية المرتبطة ملغاة، ودليل إشعار الائتمان موضح أدناه.')
                : t('This AI invoice was voided. A tax invoice is linked, but no credit note is recorded, so its tax correction evidence is missing.', 'أُلغيت فاتورة الذكاء الاصطناعي هذه. توجد فاتورة ضريبية مرتبطة، لكن لم يُسجل إشعار ائتمان، ولذلك يفتقر تصحيحها الضريبي إلى الدليل.')}
            </p>
            : <p className="text-sm mb-5"><a href={inv.connector_url ?? undefined} target="_blank" rel="noreferrer" className="text-copper font-bold underline">{t('Open the tax invoice from the invoicing system', 'فتح الفاتورة الضريبية من نظام الفوترة')}</a></p>
          : <p className="text-sm rounded-xl border border-amber-200 bg-amber-50 text-amber-900 px-4 py-3 mb-5">
            {t('This is Wassel\'s invoice for your AI use. It is not a ZATCA tax invoice: the tax invoice follows from Wassel\'s invoicing system.',
              'هذه فاتورة وصل لاستخدامكم الذكاء الاصطناعي، وليست فاتورة ضريبية معتمدة من هيئة الزكاة والضريبة والجمارك؛ تتبعها الفاتورة الضريبية من نظام فوترة وصل.')}
          </p>}
        {inv.credit_note_ref && <p className="text-sm rounded-xl border border-sand/60 bg-cream px-4 py-3 mb-5">
          {t('Credit note', 'إشعار ائتمان')}: <bdi>{inv.credit_note_ref}</bdi>{inv.credit_note_url && <> · <a href={inv.credit_note_url} target="_blank" rel="noreferrer" className="text-copper font-bold underline">{t('Open the credit note', 'فتح إشعار ائتمان')}</a></>}
          {creditNoteTime && <> · {t(`Recorded ${creditNoteTime}`, `سُجل في ${creditNoteTime}`)}</>}
        </p>}
        {inv.status === 'void' && <p role="status" className="text-sm rounded-xl border border-red-200 bg-red-50 text-red-800 px-4 py-3 mb-5">
          {t('This invoice was voided and is not due. When Wassel issues a replacement, it is listed under Statements and invoices.', 'أُلغيت هذه الفاتورة وليست مستحقة. حين تصدر وصل فاتورة بديلة تجدها في قائمة الكشوف والفواتير.')}
        </p>}
        <header className="flex flex-wrap justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-chocolate">{t('Invoice', 'فاتورة')} <bdi>{inv.number}</bdi></h1>
            <p className="text-sm text-charcoal/70">{t(`AI use, ${monthText(inv.month, false)}`, `استخدام الذكاء الاصطناعي، ${monthText(inv.month, true)}`)}</p>
          </div>
          <dl className="text-sm sm:text-end">
            <div className="whitespace-nowrap">{t('Issued', 'تاريخ الإصدار')}: {instantDay(inv.issued_at, isAr)}</div>
            <div className="whitespace-nowrap">{t('Due', 'تاريخ الاستحقاق')}: {dayText(inv.due_on, isAr)}</div>
            <div className={inv.status === 'paid' ? 'text-emerald-700 font-bold' : inv.status === 'void' || overdue ? 'text-red-700 font-bold' : 'text-amber-700 font-bold'}>
              {inv.status === 'paid' ? t(`Paid ${inv.paid_method === 'card' ? 'by card' : 'by bank transfer'}`, `مدفوعة ${inv.paid_method === 'card' ? 'بالبطاقة' : 'بالتحويل البنكي'}`)
                : inv.status === 'void' ? t('Void', 'ملغاة') : overdue ? t('Unpaid, overdue', 'غير مدفوعة، متأخرة') : t('Unpaid', 'غير مدفوعة')}
            </div>
          </dl>
        </header>
        <div className="grid sm:grid-cols-2 gap-6 mb-6">
          {party(t('From', 'من'), inv.issuer)}
          {party(t('To', 'إلى'), inv.buyer)}
        </div>
        <table className="w-full text-sm mb-4">
          <thead><tr className="text-xs text-charcoal/70 border-b border-sand/40">
            <th className="text-start py-1">{t('Description', 'البيان')}</th><th className="text-end">{t('Amount', 'المبلغ')}</th>
          </tr></thead>
          <tbody>{inv.lines.map((l, i) => <tr key={i} className="border-b border-sand/20">
            <td className="py-2">{isAr ? l.description_ar : l.description_en}</td><td className="ps-4 text-end whitespace-nowrap">{money(l.net_sar)}</td>
          </tr>)}</tbody>
          <tfoot>
            <tr><td className="pt-3 text-end text-charcoal/70">{t('Before VAT', 'قبل الضريبة')}</td><td className="ps-4 pt-3 text-end whitespace-nowrap">{money(inv.net_sar)}</td></tr>
            <tr><td className="text-end text-charcoal/70">{t(`VAT ${inv.vat_pct}%`, `ضريبة القيمة المضافة ${inv.vat_pct}٪`)}</td><td className="ps-4 text-end whitespace-nowrap">{money(inv.vat_sar)}</td></tr>
            <tr><td className="pt-1 text-end font-bold text-chocolate">{t('Total', 'الإجمالي')}</td><td className="ps-4 pt-1 text-end font-bold text-chocolate whitespace-nowrap">{money(inv.total_sar)}</td></tr>
          </tfoot>
        </table>
        {inv.statement && <section className="mt-6">
          <h2 className="text-sm font-bold text-chocolate mb-2">{t('Statement for the month', 'كشف الشهر')}</h2>
          <dl className="text-sm space-y-1 mb-3">
            <div className="flex flex-wrap gap-x-2"><dt>{t('AI use', 'استخدام الذكاء الاصطناعي')}:</dt><dd className="whitespace-nowrap">{money(inv.statement.used_sar)}</dd></div>
            <div className="flex flex-wrap gap-x-2"><dt>{t('Included in the plan', 'المشمول في الباقة')}:</dt><dd className="whitespace-nowrap">{money(inv.statement.allowance_sar)}</dd></div>
            {Number(inv.statement.prepaid_sar) > 0 && <div className="flex flex-wrap gap-x-2"><dt>{t('Paid from prepaid credit', 'دُفع من الرصيد المدفوع مسبقاً')}:</dt><dd className="whitespace-nowrap">{money(inv.statement.prepaid_sar)}</dd></div>}
            <div className="flex flex-wrap gap-x-2"><dt>{t('Invoiced', 'المفوتر')}:</dt><dd className="whitespace-nowrap">{money(inv.statement.extra_sar)}</dd></div>
            {absorbed > 0 && <div className="flex flex-wrap gap-x-2"><dt>{t('Above the approved ceiling, not charged', 'فوق السقف المعتمد، غير محتسب')}:</dt><dd className="whitespace-nowrap">{money(absorbed)}</dd></div>}
          </dl>
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-charcoal/70">
              <th className="text-start py-1">{t('Feature', 'الميزة')}</th><th className="text-end">{t('Actions', 'العمليات')}</th><th className="text-end">{t('Amount', 'المبلغ')}</th>
            </tr></thead>
            <tbody>{inv.statement.by_feature.map((f) => <tr key={f.feature} className="border-t border-sand/20">
              <td className="py-1">{isAr ? f.label_ar ?? f.feature : f.label_en ?? f.feature}</td>
              <td className="text-end text-charcoal/70">{countText(f.calls, isAr)}</td>
              <td className="ps-4 text-end whitespace-nowrap">{money(f.sar)}</td>
            </tr>)}</tbody>
          </table>
        </section>}
        {inv.status === 'issued' && <p className="text-xs text-charcoal/70 mt-6">
          {hasBank
            ? t('Pay by bank transfer to Wassel\'s account above, quoting the invoice number.', 'السداد بتحويل بنكي إلى حساب وصل أعلاه مع ذكر رقم الفاتورة.')
            : t('Wassel sends the bank details for payment.', 'ترسل وصل بيانات الحساب البنكي للسداد.')}
        </p>}
      </article>
    </div>
  );
}
