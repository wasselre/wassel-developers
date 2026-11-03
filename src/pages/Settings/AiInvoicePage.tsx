/**
 * Settings → AI use → an AI invoice (docs/ai-billing.md): Wassel's invoice to the company for AI
 * use beyond its plan allowance, with VAT, and the month's statement by feature. Printable. Until
 * an invoicing tool that meets ZATCA's rules is connected, this is the invoice the database
 * issued; the tool's tax invoice, once connected, is linked here.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CreditCard, Printer, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { serviceOn } from '@/lib/services';
import { sar, dayText } from '@/lib/commerce/format';
import BackToSettings from './components/BackToSettings';
import { Button } from '@/pages/Settings/Workspaces/ui';
import { aiUsageApi, monthText, type AiInvoice, type AiUsageApi } from '@/lib/aiUsage/client';

const PARTY_FIELDS: [string, string, string][] = [
  ['name', 'Name', 'الاسم'], ['vat_number', 'VAT number', 'الرقم الضريبي'], ['cr_number', 'Commercial registration', 'السجل التجاري'],
  ['address', 'Address', 'العنوان'], ['bank_name', 'Bank', 'البنك'], ['iban', 'IBAN', 'الآيبان'], ['account_name', 'Account name', 'اسم الحساب'],
];

export default function AiInvoicePage({ api = aiUsageApi }: { api?: AiUsageApi }) {
  const { id } = useParams<{ id: string }>();
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [inv, setInv] = useState<AiInvoice | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!id) return;
    setError('');
    try { setInv(await api.invoice(id)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!inv) {
    return <div className="p-6" dir={isAr ? 'rtl' : 'ltr'}><BackToSettings />
      {error ? <><p role="alert" className="text-sm text-red-700 mb-3">{error}</p><Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></>
        : <p role="status" className="text-sm text-charcoal/50">{t('Loading…', 'جارٍ التحميل…')}</p>}
    </div>;
  }

  const party = (label: string, p: Record<string, string>) => <div>
    <h2 className="text-xs font-bold text-charcoal/50 mb-1">{label}</h2>
    <dl className="text-sm space-y-0.5">{PARTY_FIELDS.filter(([k]) => p[k] || p[`${k}_${isAr ? 'ar' : 'en'}`]).map(([k, en, ar]) =>
      <div key={k} className="flex gap-2"><dt className="text-charcoal/50 w-36 shrink-0">{t(en, ar)}</dt><dd>{p[`${k}_${isAr ? 'ar' : 'en'}`] || p[k]}</dd></div>)}</dl>
    {!Object.keys(p).length && <p className="text-xs text-charcoal/50">{t('Not set yet.', 'لم تُحدَّد بعد.')}</p>}
  </div>;

  const pay = async () => {
    setBusy(true);
    try { window.location.assign((await api.payInvoice(inv.id)).url); } catch (e) { addToast(e instanceof Error ? e.message : String(e), 'error'); setBusy(false); }
  };

  return (
    <div className="p-6 pb-24 max-w-3xl" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="print:hidden"><BackToSettings /></div>
      <div className="flex flex-wrap items-center justify-end gap-2 mb-4 print:hidden">
        {inv.can_pay && serviceOn('/api/ai-billing/pay') && <Button disabled={busy} onClick={() => void pay()}><CreditCard size={15} />{t('Pay by card', 'الدفع بالبطاقة')}</Button>}
        <Button tone="secondary" onClick={() => window.print()}><Printer size={15} />{t('Print', 'طباعة')}</Button>
      </div>
      <article className="bg-white border border-sand/60 rounded-2xl p-6">
        <header className="flex flex-wrap justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl font-bold text-chocolate">{t('Invoice', 'فاتورة')} {inv.number}</h1>
            <p className="text-sm text-charcoal/60">{t(`AI use, ${monthText(inv.month, false)}`, `استخدام الذكاء الاصطناعي، ${monthText(inv.month, true)}`)}</p>
          </div>
          <dl className="text-sm text-end">
            <div>{t('Issued', 'تاريخ الإصدار')}: {dayText(inv.issued_at, isAr)}</div>
            <div>{t('Due', 'تاريخ الاستحقاق')}: {dayText(inv.due_on, isAr)}</div>
            <div className={inv.status === 'paid' ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
              {inv.status === 'paid' ? t(`Paid ${inv.paid_method === 'card' ? 'by card' : 'by bank transfer'}`, `مدفوعة ${inv.paid_method === 'card' ? 'بالبطاقة' : 'بالتحويل البنكي'}`)
                : inv.status === 'void' ? t('Void', 'ملغاة') : t('Open', 'غير مدفوعة')}
            </div>
          </dl>
        </header>
        <div className="grid sm:grid-cols-2 gap-6 mb-6">
          {party(t('From', 'من'), inv.issuer)}
          {party(t('To', 'إلى'), inv.buyer)}
        </div>
        <table className="w-full text-sm mb-4">
          <thead><tr className="text-xs text-charcoal/50 border-b border-sand/40">
            <th className="text-start py-1">{t('Description', 'البيان')}</th><th className="text-end">{t('Amount', 'المبلغ')}</th>
          </tr></thead>
          <tbody>{inv.lines.map((l, i) => <tr key={i} className="border-b border-sand/20">
            <td className="py-2">{isAr ? l.description_ar : l.description_en}</td><td className="text-end">{sar(l.net_sar, isAr)}</td>
          </tr>)}</tbody>
          <tfoot>
            <tr><td className="pt-3 text-end text-charcoal/60">{t('Before VAT', 'قبل الضريبة')}</td><td className="pt-3 text-end">{sar(inv.net_sar, isAr)}</td></tr>
            <tr><td className="text-end text-charcoal/60">{t(`VAT ${inv.vat_pct}%`, `ضريبة القيمة المضافة ${inv.vat_pct}٪`)}</td><td className="text-end">{sar(inv.vat_sar, isAr)}</td></tr>
            <tr><td className="pt-1 text-end font-bold text-chocolate">{t('Total', 'الإجمالي')}</td><td className="pt-1 text-end font-bold text-chocolate">{sar(inv.total_sar, isAr)}</td></tr>
          </tfoot>
        </table>
        {inv.statement && <section className="mt-6">
          <h2 className="text-sm font-bold text-chocolate mb-2">{t('Statement for the month', 'كشف الشهر')}</h2>
          <ul className="text-sm space-y-1 mb-3">
            <li>{t('AI use', 'استخدام الذكاء الاصطناعي')}: {sar(inv.statement.used_sar, isAr)}</li>
            <li>{t('Included in the plan', 'المشمول في الباقة')}: {sar(inv.statement.allowance_sar, isAr)}</li>
            <li>{t('Paid from prepaid credit', 'من الرصيد المدفوع مسبقاً')}: {sar(inv.statement.prepaid_sar, isAr)}</li>
            <li>{t('Invoiced', 'المفوتر')}: {sar(inv.statement.extra_sar, isAr)}</li>
          </ul>
          <table className="w-full text-sm"><tbody>{inv.statement.by_feature.map((f) => <tr key={f.feature} className="border-t border-sand/20">
            <td className="py-1">{isAr ? f.label_ar ?? f.feature : f.label_en ?? f.feature}</td><td className="text-end text-charcoal/60">{f.calls}</td><td className="text-end">{sar(f.sar, isAr)}</td>
          </tr>)}</tbody></table>
        </section>}
        <p className="text-xs text-charcoal/50 mt-6">
          {inv.connector_status === 'sent' && inv.connector_url
            ? <a href={inv.connector_url} target="_blank" rel="noreferrer" className="text-copper underline">{t('The tax invoice from the invoicing tool', 'الفاتورة الضريبية من نظام الفوترة')}</a>
            : t('Payment by bank transfer to the account above, quoting the invoice number. The tax invoice from Wassel\'s invoicing tool follows.',
              'السداد بتحويل بنكي إلى الحساب أعلاه مع ذكر رقم الفاتورة. تتبعها الفاتورة الضريبية من نظام فوترة وصل.')}
        </p>
      </article>
    </div>
  );
}
