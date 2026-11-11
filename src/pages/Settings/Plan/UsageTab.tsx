import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { planApi, type PlanApi } from './planApi';
import { count, dayText, labelOf, lastTwelveMonths, money, monthText, unitText } from './planFormat';
import MonthPicker from './MonthPicker';
import { linkClass, Panel, PlanButton, PlanEmpty, ReadBoundary, usePlanLanguage, useRetainedRead } from './planShared';

export default function UsageTab({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const months = lastTwelveMonths();
  const [month, setMonth] = useState<string | null>(null);
  const selectedMonth = month ?? months[0] ?? '';
  const load = useCallback(() => api.usage(month), [api, month]);
  const read = useRetainedRead(month ?? 'current', load);

  return <>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <MonthPicker months={months} value={selectedMonth} onChange={(value) => setMonth(value === months[0] ? null : value)} />
      <PlanButton tone="secondary" disabled={read.loading} onClick={() => void read.reload()}><RefreshCw size={20} aria-hidden="true" />{t('Refresh', 'تحديث')}</PlanButton>
    </div>
    <ReadBoundary read={read} t={t} isAr={isAr} showRefresh={false} empty={t('Charged service use for this month will appear here once the wallet is switched on. AI use stays on the AI use page.', 'سيظهر استخدام الخدمات المدفوع لهذا الشهر هنا بعد تفعيل المحفظة. يبقى استخدام الذكاء الاصطناعي في صفحة استخدام الذكاء الاصطناعي.')} isEmpty={(data) => !data.by_service.length && !data.by_day.length}>
      {(data) => <>
        <p className="sr-only" role="status">{t('Showing', 'عرض')} {monthText(data.month, isAr)}</p>
        <Panel title={t('Usage by service', 'الاستخدام حسب الخدمة')}>
          {!data.by_service.length ? <PlanEmpty>{t('Service use will appear here when this month has activity.', 'سيظهر استخدام الخدمات هنا عند وجود نشاط هذا الشهر.')}</PlanEmpty> : <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-brand-earth/10">{data.by_service.map((service) => <li key={service.service_key} className="rounded-xl border border-brand-earth/20 p-4 sm:rounded-none sm:border-0 sm:px-0 sm:py-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0"><h3 className="text-base font-bold text-brand-earth">{labelOf(isAr, service, service.service_key)}</h3>
                <span className="ms-0 text-sm leading-6 text-brand-earth sm:ms-3"><bdi>{count(service.quantity, isAr)}</bdi> {unitText(service.unit, isAr)}</span>
                {service.service_key === 'ai' && <Link to="/settings/ai-usage" className={`${linkClass} ms-3`}>{t('Open AI use', 'فتح استخدام الذكاء الاصطناعي')}</Link>}
              </div>
              <bdi className="whitespace-nowrap text-base font-bold">{money(service.amount_sar, isAr)}</bdi>
            </div>
          </li>)}</ul>}
        </Panel>
        <Panel title={t('Usage by day', 'الاستخدام حسب اليوم')}>
          {!data.by_day.length ? <PlanEmpty>{t('Daily use will appear here when this month has activity.', 'سيظهر الاستخدام اليومي هنا عند وجود نشاط هذا الشهر.')}</PlanEmpty> : <ul aria-label={t('Daily usage bar chart', 'رسم الاستخدام اليومي')} className="space-y-2">{data.by_day.map((day) => {
            const maximum = Math.max(1, ...data.by_day.map((entry) => Number(entry.amount_sar)));
            const width = Math.max(0, Math.min(100, Number(day.amount_sar) / maximum * 100));
            return <li key={day.day} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm sm:grid-cols-[10rem_minmax(3rem,1fr)_7rem]">
              <span className="text-brand-earth">{dayText(day.day, isAr)}</span>
              <bdi className="whitespace-nowrap text-end text-base sm:col-start-3 sm:row-start-1">{money(day.amount_sar, isAr)}</bdi>
              <span role="img" aria-label={`${dayText(day.day, isAr)}: ${money(day.amount_sar, isAr)}`} className="col-span-2 h-3 overflow-hidden rounded-full bg-brand-sand/40 sm:col-span-1 sm:col-start-2 sm:row-start-1"><span className="block h-full rounded-full bg-brand-sand" style={{ width: `${width}%` }} /></span>
            </li>;
          })}</ul>}
        </Panel>
      </>}
    </ReadBoundary>
  </>;
}
