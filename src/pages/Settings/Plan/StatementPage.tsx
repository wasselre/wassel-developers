import { useCallback } from 'react';
import { Link, useParams } from 'react-router-dom';
import { instantText, labelOf, money, monthText, statementMonth } from './planFormat';
import { planApi, type PlanApi, type StatementLine } from './planApi';
import PlanBackLink from './PlanBackLink';
import { Figure, Panel, PlanEmpty, primaryLinkClass, ReadBoundary, stickyColumnClass, tableClass, tableWrapClass, usePlanLanguage, useRetainedRead } from './planShared';

function entryKind(line: StatementLine, isAr: boolean): string {
  const en: Record<string, string> = { topup: 'Top-up', charge: 'Charge', hold: 'Set aside for running work', hold_settle: 'Running work completed', hold_release: 'Set-aside amount returned', included_grant: 'Included credit added', included_expire: 'Unused included credit ended', adjust: 'Adjustment', refund: 'Refund', owed: 'Amount due', owed_paid: 'Due amount paid' };
  const ar: Record<string, string> = { topup: 'شحن', charge: 'رسم', hold: 'محجوز لعملية جارية', hold_settle: 'اكتملت عملية جارية', hold_release: 'إعادة مبلغ محجوز', included_grant: 'إضافة رصيد مشمول', included_expire: 'انتهاء الرصيد المشمول غير المستخدم', adjust: 'تعديل', refund: 'استرداد', owed: 'مبلغ مستحق', owed_paid: 'سداد مبلغ مستحق' };
  return (isAr ? ar : en)[line.kind] ?? line.kind;
}

export default function StatementPage({ api = planApi }: { api?: PlanApi }) {
  const { month: routeMonth } = useParams();
  const { isAr, t } = usePlanLanguage();
  const month = statementMonth(routeMonth);
  const load = useCallback(() => month ? api.statement(month) : Promise.reject(new Error('Invalid statement month')), [api, month]);
  const read = useRetainedRead(month ?? 'invalid', load);
  const serviceName = (key: string) => {
    const line = read.data?.lines.find((entry) => entry.service_key === key);
    if (line) return labelOf(isAr, line, key);
    const names: Record<string, [string, string]> = { ai: ['AI use', 'استخدام الذكاء الاصطناعي'], storage: ['Storage', 'التخزين'], subscription: ['Subscription', 'الاشتراك'] };
    const name = names[key];
    return name ? t(name[0], name[1]) : key;
  };
  const backLink = <Link to="/settings/plan?tab=statements" className={primaryLinkClass}>{t('Back to statements', 'العودة إلى كشوف الحساب')}</Link>;

  return <div className="max-w-6xl p-4 pb-24 font-tajawal text-brand-shade sm:px-8 sm:py-6" dir={isAr ? 'rtl' : 'ltr'}>
    <PlanBackLink to="/settings/plan?tab=statements">{t('Back to statements', 'العودة إلى كشوف الحساب')}</PlanBackLink>
    <h1 className="mb-6 text-2xl font-bold leading-normal text-brand-earth sm:text-[28px]">{month ? `${t('Statement for', 'كشف حساب')} ${monthText(month, isAr)}` : t('Statement', 'كشف الحساب')}</h1>
    <ReadBoundary read={read} t={t} isAr={isAr} empty={t('Statement entries and service charges will appear here.', 'ستظهر حركات كشف الحساب ورسوم الخدمات هنا.')} emptyAction={backLink} isEmpty={(data) => !data.lines.length && !Object.keys(data.charges_by_service).length}>
      {(data) => <>
        <Panel title={t('Month summary', 'ملخص الشهر')} hint={t('Money at the start, received, spent and remaining at the end.', 'المال في البداية والوارد والمنصرف والمتبقي في النهاية.')}>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4"><Figure label={t('Opening', 'الرصيد الافتتاحي')} value={money(data.opening_sar, isAr)} /><Figure label={t('Money in', 'الوارد')} value={money(data.money_in_sar, isAr)} /><Figure label={t('Money out', 'المنصرف')} value={money(data.money_out_sar, isAr)} /><Figure label={t('Closing', 'الرصيد الختامي')} value={money(data.closing_sar, isAr)} /></div>
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4"><Figure label={t('Top-ups', 'عمليات الشحن')} value={money(data.topups_sar, isAr)} /><Figure label={t('Set aside for running work', 'محجوز لعمليات جارية')} value={money(data.holds_open_sar, isAr)} /><Figure label={t('Included credit added', 'الرصيد المشمول المضاف')} value={money(data.included_granted_sar, isAr)} /><Figure label={t('Included credit ended', 'الرصيد المشمول المنتهي')} value={money(data.included_expired_sar, isAr)} /></div>
          {Number(data.owed_sar) > 0 && <p className="mt-4 text-base font-bold text-plan-danger">{t('Amount due', 'المبلغ المستحق')}: <bdi>{money(data.owed_sar, isAr)}</bdi></p>}
          {data.closed_at && <p className="mt-3 text-sm leading-6 text-brand-earth">{t('Closed at', 'أُغلق في')}: <bdi>{instantText(data.closed_at, isAr)}</bdi></p>}
        </Panel>
        <Panel title={t('Charges by service', 'الرسوم حسب الخدمة')} hint={t('This month’s charges grouped by service.', 'رسوم هذا الشهر مجمعة حسب الخدمة.')}>
          {!Object.keys(data.charges_by_service).length ? <PlanEmpty>{t('Service charges for this month will appear here.', 'ستظهر رسوم الخدمات لهذا الشهر هنا.')}</PlanEmpty> : <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-brand-earth/10">{Object.entries(data.charges_by_service).map(([key, amount]) => <li key={key} className="flex justify-between gap-3 rounded-xl border border-brand-earth/20 p-4 text-base sm:rounded-none sm:border-0 sm:px-0 sm:py-3"><span>{serviceName(key)}</span><bdi>{money(amount, isAr)}</bdi></li>)}</ul>}
        </Panel>
        <Panel title={t('Entries', 'تفاصيل الحركات')} hint={t('Each wallet entry in Riyadh time.', 'كل حركة على المحفظة بتوقيت الرياض.')}>
          {!data.lines.length ? <PlanEmpty>{t('Statement entries will appear here.', 'ستظهر حركات كشف الحساب هنا.')}</PlanEmpty> : <>
            <ul className="space-y-3 sm:hidden">{data.lines.map((line) => <li key={line.id} className="rounded-xl border border-brand-earth/20 bg-white p-4 text-base">
              <div className="mb-2 flex flex-wrap items-start justify-between gap-2"><h3 className="font-bold text-brand-earth">{entryKind(line, isAr)}</h3><bdi className="text-lg font-bold">{money(line.amount_sar, isAr)}</bdi></div>
              <p className="text-sm leading-6 text-brand-earth"><bdi>{instantText(line.at, isAr)}</bdi></p>
              <p className="mt-2 text-sm leading-6 text-brand-earth">{labelOf(isAr, line, line.service_key ?? '—')} · {line.pocket === 'included' ? t('Included credit', 'الرصيد المشمول') : t('Main balance', 'الرصيد الأساسي')}</p>
              <p className="mt-2 text-sm leading-6 text-brand-earth">{t('Balance after', 'الرصيد بعدها')}: <bdi>{money(line.balance_after, isAr)}</bdi></p>
            </li>)}</ul>
            <div className={tableWrapClass}><table className={tableClass}>
              <thead><tr className="border-b border-brand-earth/20 text-sm text-brand-earth"><th className={`${stickyColumnClass} p-2 text-start`}>{t('Date', 'التاريخ')}</th><th className="p-2 text-start">{t('Entry', 'الحركة')}</th><th className="p-2 text-start">{t('Service', 'الخدمة')}</th><th className="p-2 text-start">{t('From', 'من')}</th><th className="p-2 text-start">{t('Amount', 'المبلغ')}</th><th className="p-2 text-start">{t('Balance after', 'الرصيد بعدها')}</th></tr></thead>
              <tbody className="divide-y divide-brand-earth/10">{data.lines.map((line) => <tr key={line.id}><td className={`${stickyColumnClass} p-2`}><bdi>{instantText(line.at, isAr)}</bdi></td><td className="p-2">{entryKind(line, isAr)}</td><td className="p-2">{labelOf(isAr, line, line.service_key ?? '—')}</td><td className="p-2">{line.pocket === 'included' ? t('Included credit', 'الرصيد المشمول') : t('Main balance', 'الرصيد الأساسي')}</td><td className="p-2 whitespace-nowrap"><bdi>{money(line.amount_sar, isAr)}</bdi></td><td className="p-2 whitespace-nowrap"><bdi>{money(line.balance_after, isAr)}</bdi></td></tr>)}</tbody>
            </table></div>
          </>}
        </Panel>
      </>}
    </ReadBoundary>
  </div>;
}
