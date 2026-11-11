import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { instantText, money, monthText, westernDigits } from './planFormat';
import { planApi, type PlanApi, type WalletTopup } from './planApi';
import { Panel, ReadBoundary, secondaryLinkClass, StatusChip, stickyColumnClass, tableClass, tableWrapClass, usePlanLanguage, useRetainedRead } from './planShared';

function Method({ topup, t }: { topup: WalletTopup; isAr: boolean; t: (en: string, ar: string) => string }) {
  return <>{topup.method === 'card' ? t('Card', 'بطاقة') : topup.method === 'transfer' || topup.method === 'bank_transfer' ? t('Bank transfer', 'تحويل بنكي') : westernDigits(topup.method)}</>;
}

export default function StatementsTab({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const load = useCallback(() => api.statements(), [api]);
  const read = useRetainedRead('statements', load);
  const taxStatus = (topup: WalletTopup) => topup.tax_export_status === 'pending'
    ? <StatusChip>{t('Tax invoice: being issued', 'الفاتورة الضريبية: قيد الإصدار')}</StatusChip>
    : topup.tax_export_status === 'failed'
      ? <StatusChip tone="danger">{t('Tax invoice: issue needs attention', 'الفاتورة الضريبية: الإصدار يحتاج إلى مراجعة')}</StatusChip>
      : <StatusChip tone="success">{t('Tax invoice: issued', 'الفاتورة الضريبية: صادرة')}</StatusChip>;

  return <ReadBoundary read={read} t={t} isAr={isAr} empty={t('Monthly statements and wallet top-ups will appear here.', 'ستظهر كشوف الحساب الشهرية وعمليات شحن المحفظة هنا.')} isEmpty={(data) => !data.months.length && !data.topups.length}>
    {(data) => <>
      <Panel title={t('Monthly statements', 'كشوف الحساب الشهرية')} hint={t('Opening balance, money in and out, and closing balance for each month.', 'الرصيد الافتتاحي والوارد والمنصرف والرصيد الختامي لكل شهر.')}>
        {!data.months.length ? null : <>
          <ul className="space-y-3 sm:hidden">{data.months.map((month) => <li key={month.month} className="rounded-xl border border-brand-earth/20 bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-bold text-brand-earth">{monthText(month.month, isAr)}</h3>{month.frozen && <StatusChip>{t('Locked', 'مغلق')}</StatusChip>}</div>
            <div className="mb-3"><span className="block text-sm text-brand-earth">{t('Closing', 'الرصيد الختامي')}</span><strong className="text-lg text-brand-shade"><bdi>{money(month.closing_sar, isAr)}</bdi></strong></div>
            <dl className="mb-3 grid grid-cols-3 gap-2 text-sm"><div><dt className="text-brand-earth">{t('Opening', 'الرصيد الافتتاحي')}</dt><dd><bdi>{money(month.opening_sar, isAr)}</bdi></dd></div><div><dt className="text-brand-earth">{t('In', 'الوارد')}</dt><dd><bdi>{money(month.money_in_sar, isAr)}</bdi></dd></div><div><dt className="text-brand-earth">{t('Out', 'المنصرف')}</dt><dd><bdi>{money(month.money_out_sar, isAr)}</bdi></dd></div></dl>
            <Link aria-label={t(`Open statement for ${monthText(month.month, false)}`, `فتح كشف ${monthText(month.month, true)}`)} to={`/settings/plan/statement/${month.month.slice(0, 7)}`} className={`${secondaryLinkClass} w-full`}><FileText size={20} aria-hidden="true" />{t('Statement', 'الكشف')}</Link>
          </li>)}</ul>
          <div className={tableWrapClass}><table className={tableClass}>
            <thead><tr className="border-b border-brand-earth/20 text-sm text-brand-earth"><th className={`${stickyColumnClass} p-2 text-start`}>{t('Month', 'الشهر')}</th><th className="p-2 text-start">{t('Opening', 'الرصيد الافتتاحي')}</th><th className="p-2 text-start">{t('In', 'الوارد')}</th><th className="p-2 text-start">{t('Out', 'المنصرف')}</th><th className="p-2 text-start">{t('Closing', 'الرصيد الختامي')}</th><th className="p-2"><span className="sr-only">{t('Open', 'فتح')}</span></th></tr></thead>
            <tbody className="divide-y divide-brand-earth/10">{data.months.map((month) => <tr key={month.month}><td className={`${stickyColumnClass} p-2 font-bold text-brand-earth`}>{monthText(month.month, isAr)}{month.frozen ? <span className="ms-2"><StatusChip>{t('Locked', 'مغلق')}</StatusChip></span> : null}</td><td className="p-2"><bdi>{money(month.opening_sar, isAr)}</bdi></td><td className="p-2"><bdi>{money(month.money_in_sar, isAr)}</bdi></td><td className="p-2"><bdi>{money(month.money_out_sar, isAr)}</bdi></td><td className="p-2"><bdi>{money(month.closing_sar, isAr)}</bdi></td><td className="p-2"><Link aria-label={t(`Open statement for ${monthText(month.month, false)}`, `فتح كشف ${monthText(month.month, true)}`)} to={`/settings/plan/statement/${month.month.slice(0, 7)}`} className={secondaryLinkClass}><FileText size={20} aria-hidden="true" />{t('Statement', 'الكشف')}</Link></td></tr>)}</tbody>
          </table></div>
        </>}
        {!data.months.length && <div className="text-base leading-7 text-brand-earth">{t('Closed monthly statements will appear here.', 'ستظهر كشوف الحساب للأشهر المغلقة هنا.')}</div>}
      </Panel>
      <Panel title={t('Top-ups', 'عمليات الشحن')} hint={t('Received top-ups, VAT and tax invoice state.', 'عمليات الشحن المستلمة والضريبة وحالة الفاتورة الضريبية.')}>
        {!data.topups.length ? <div className="text-base leading-7 text-brand-earth">{t('Received wallet top-ups will appear here.', 'ستظهر عمليات شحن المحفظة المستلمة هنا.')}</div> : <>
          <ul className="space-y-3 sm:hidden">{data.topups.map((topup) => <li key={topup.payment_id} className="rounded-xl border border-brand-earth/20 bg-white p-4 text-base">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><strong className="text-lg text-brand-earth"><bdi>{money(topup.gross_sar, isAr)}</bdi></strong>{taxStatus(topup)}</div>
            <p className="text-sm leading-6 text-brand-earth"><bdi>{money(topup.net_sar, isAr)}</bdi> + <bdi>{money(topup.vat_sar, isAr)}</bdi> {t('VAT', 'ضريبة القيمة المضافة')} · <Method topup={topup} isAr={isAr} t={t} /></p>
            <p className="mt-2 text-sm leading-6 text-brand-earth"><bdi>{instantText(topup.paid_at, isAr)}</bdi></p>
            {topup.bank_ref && <p className="mt-2 text-sm leading-6 text-brand-earth">{t('Bank reference', 'المرجع البنكي')}: <bdi>{westernDigits(topup.bank_ref)}</bdi></p>}
          </li>)}</ul>
          <div className={tableWrapClass}><table className={tableClass}>
            <thead><tr className="border-b border-brand-earth/20 text-sm text-brand-earth"><th className={`${stickyColumnClass} p-2 text-start`}>{t('Total', 'الإجمالي')}</th><th className="p-2 text-start">{t('Amount', 'المبلغ')}</th><th className="p-2 text-start">{t('VAT', 'الضريبة')}</th><th className="p-2 text-start">{t('Method', 'الطريقة')}</th><th className="p-2 text-start">{t('Paid at', 'تاريخ الدفع')}</th><th className="p-2 text-start">{t('Tax invoice', 'الفاتورة الضريبية')}</th></tr></thead>
            <tbody className="divide-y divide-brand-earth/10">{data.topups.map((topup) => <tr key={topup.payment_id}><td className={`${stickyColumnClass} p-2 font-bold text-brand-earth`}><bdi>{money(topup.gross_sar, isAr)}</bdi>{topup.bank_ref && <span className="block text-sm font-medium"><bdi>{westernDigits(topup.bank_ref)}</bdi></span>}</td><td className="p-2"><bdi>{money(topup.net_sar, isAr)}</bdi></td><td className="p-2"><bdi>{money(topup.vat_sar, isAr)}</bdi></td><td className="p-2"><Method topup={topup} isAr={isAr} t={t} /></td><td className="p-2"><bdi>{instantText(topup.paid_at, isAr)}</bdi></td><td className="p-2">{taxStatus(topup)}</td></tr>)}</tbody>
          </table></div>
        </>}
      </Panel>
    </>}
  </ReadBoundary>;
}
