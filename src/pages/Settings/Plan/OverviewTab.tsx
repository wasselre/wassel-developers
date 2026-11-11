import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import { planApi, type PlanApi } from './planApi';
import { daysText, instantText, money, monthText } from './planFormat';
import { Figure, linkClass, Notice, Panel, PlanButton, ReadBoundary, usePlanLanguage, useRetainedRead } from './planShared';
import TopUpDialog from './TopUpDialog';

export default function OverviewTab({ api = planApi, refreshKey = 0 }: { api?: PlanApi; refreshKey?: number }) {
  const { isAr, t } = usePlanLanguage();
  const [topupOpen, setTopupOpen] = useState(false);
  const readSummary = useCallback(() => api.summary(), [api, refreshKey]);
  const read = useRetainedRead('summary', readSummary);
  const canPay = useHas('technical', 'billing.pay') && serviceOn('/api/billing/pay');

  return <>
    <ReadBoundary read={read} t={t} isAr={isAr} empty={t('Wallet information will appear here after the first reading.', 'ستظهر معلومات المحفظة هنا بعد أول قراءة.')}>
      {(data) => data.shadow ? <Notice>
        {t('The wallet is not switched on for this company yet. Use is billed as it is today.', 'المحفظة غير مفعّلة بعد لهذه الشركة. الاستخدام يُحتسب كما هو اليوم.')} {' '}
        {t('For information only; nothing is charged.', 'للعلم فقط، لا يُخصم شيء.')} {' '}
        <Link to="/settings/ai-usage" className={linkClass}>{t('Open AI use', 'فتح استخدام الذكاء الاصطناعي')}</Link>
      </Notice> : <>
        {(data.low || data.state !== 'active' || Number(data.owed_sar) > 0) && <Notice tone={data.state === 'read_only' || Number(data.owed_sar) > 0 ? 'danger' : 'info'}>
          {data.state === 'read_only'
            ? t('New paid services are paused until the amount due is paid.', 'تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق.')
            : data.state === 'grace'
              ? data.read_only_on
                ? <>{t('Paid services pause on', 'تتوقف الخدمات المدفوعة يوم')} <bdi>{instantText(data.read_only_on, isAr)}</bdi>.</>
                : t('There is an amount due. Existing work continues for a limited time.', 'يوجد مبلغ مستحق. يستمر العمل الحالي لفترة محدودة.')
              : Number(data.owed_sar) > 0
                ? t('There is an amount due on this wallet.', 'يوجد مبلغ مستحق على هذه المحفظة.')
                : t('The available balance is low. Top up to keep paid work running.', 'الرصيد المتاح منخفض. اشحن المحفظة ليستمر العمل المدفوع.')}
          {!canPay && (data.low || data.state === 'read_only') && <> {t('Ask an admin who can pay to top up the wallet.', 'اطلب من مسؤول يملك صلاحية الدفع شحن المحفظة.')}</>}
        </Notice>}
        <Panel title={t('Wallet balance', 'رصيد المحفظة')} actions={canPay ? <PlanButton onClick={() => setTopupOpen(true)}><Plus size={20} aria-hidden="true" />{t('Top up', 'شحن المحفظة')}</PlanButton> : undefined}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3">
            <Figure label={t('Available', 'المتاح')} value={money(data.available_sar, isAr)} strong wide />
            <Figure label={t('Included credit left', 'المتبقي من الرصيد المشمول')} value={money(data.included_sar, isAr)} note={data.included_month ? monthText(data.included_month, isAr) : undefined} />
            <Figure label={t('Main balance', 'الرصيد الأساسي')} value={money(data.balance_sar, isAr)} />
            <Figure label={t('Set aside for running work', 'محجوز لعمليات جارية')} value={money(data.held_sar, isAr)} />
            <Figure label={t('Protected floor', 'الحد الأدنى المحمي')} value={money(data.floor_sar, isAr)} />
            {Number(data.owed_sar) > 0 && <Figure label={t('Amount due', 'المبلغ المستحق')} value={money(data.owed_sar, isAr)} />}
          </div>
          {data.runway_days !== null && <p className="mt-6 text-base leading-7 text-brand-shade">{t('Enough for about', 'يكفي تقريباً')} <bdi>{daysText(data.runway_days, isAr)}</bdi></p>}
        </Panel>
        <Panel title={t("Today's spending", 'إنفاق اليوم')}>
          <div className="grid grid-cols-2 gap-4">
            <Figure label={t('Spent today', 'أُنفق اليوم')} value={money(data.today_spend_sar, isAr)} />
            <Figure label={t('Daily alarm', 'تنبيه الإنفاق اليومي')} value={money(data.alarm_sar, isAr)} />
          </div>
          {Number(data.today_spend_sar) >= Number(data.alarm_sar) && <p role="status" className="mt-4 text-base leading-7 text-brand-earth">{t("Today's spending has reached the alarm amount.", 'بلغ إنفاق اليوم مبلغ التنبيه.')}</p>}
          <p className="mt-3 text-sm leading-6 text-brand-earth">{t('A low-balance notice is set at', 'يُرسل تنبيه انخفاض الرصيد عند')} <bdi>{money(data.low_balance_sar, isAr)}</bdi></p>
        </Panel>
      </>}
    </ReadBoundary>
    {canPay && !read.data?.shadow && <TopUpDialog key={`${read.data?.topup_min_sar ?? 50}:${read.data?.topup_max_sar ?? 20_000}`} api={api} open={topupOpen} onClose={() => setTopupOpen(false)}
      minSar={read.data?.topup_min_sar ?? 50} maxSar={read.data?.topup_max_sar ?? 20_000} />}
  </>;
}
