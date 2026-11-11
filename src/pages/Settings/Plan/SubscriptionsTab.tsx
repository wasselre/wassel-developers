import { useCallback, useState } from 'react';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import AddPackDialog, { isStoragePack } from './AddPackDialog';
import { actionError, count, dayText, instantText, labelOf, money, westernDigits } from './planFormat';
import { planApi, type CatalogueItem, type PlanApi, type SubscriptionItem, type SubscriptionsData } from './planApi';
import { Notice, Panel, PlanButton, PlanEmpty, ReadBoundary, StatusChip, usePlanLanguage, useRetainedRead } from './planShared';

const OPEN_REQUESTS = new Set(['requested', 'in_progress', 'pending', 'open', 'approved']);

export default function SubscriptionsTab({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const list = useCallback(() => api.subscriptions(), [api]);
  const read = useRetainedRead('subscriptions', list);
  const canManage = useHas('technical', 'billing.subscriptions_manage') && serviceOn('/api/billing/subscriptions');
  const [cancel, setCancel] = useState<SubscriptionItem | null>(null);
  const [pack, setPack] = useState<CatalogueItem | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState<{ key: string; action: () => Promise<unknown> } | null>(null);

  const name = (data: SubscriptionsData, item: string) => labelOf(isAr, data.catalogue.find((entry) => entry.item === item) ?? {}, item);
  const run = async (key: string, action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(key);
    setFailed(null);
    try {
      await action();
      await read.reload();
      setCancel(null);
      return true;
    } catch {
      setFailed({ key, action });
      return false;
    } finally {
      setBusy('');
    }
  };
  const addPack = async (item: CatalogueItem) => {
    const added = await run(`request-${item.item}`, () => api.requestSubscription(item.item, 1));
    setPack(null);
    if (added) setNotice(t('Storage pack added.', 'أضفنا حزمة التخزين.'));
  };

  return <>
    {notice && <Notice tone="success">{notice}</Notice>}
    {failed && <Notice tone="danger" action={<PlanButton tone="secondary" onClick={() => void run(failed.key, failed.action)}>{t('Retry', 'إعادة المحاولة')}</PlanButton>}>{actionError(new Error('action'), isAr)}</Notice>}
    <ReadBoundary read={read} t={t} isAr={isAr} empty={t('Subscriptions, available add-ons and requests will appear here.', 'ستظهر الاشتراكات والإضافات المتاحة والطلبات هنا.')} isEmpty={(data) => !data.items.length && !data.catalogue.some((item) => item.self_serve) && !data.requests.some((request) => OPEN_REQUESTS.has(request.state))}>
      {(data) => {
        const selfServe = data.catalogue.filter((item) => item.self_serve);
        return <>
          <Panel title={t('Your subscriptions', 'اشتراكاتك')} hint={t('Your current items and their renewal dates.', 'عناصرك الحالية ومواعيد تجديدها.')}>
            {!data.items.length ? <PlanEmpty>{t('Your current subscriptions will appear here. Available add-ons are below.', 'ستظهر اشتراكاتك الحالية هنا. الإضافات المتاحة موجودة أدناه.')}</PlanEmpty> : <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-brand-earth/10">{data.items.map((item) => {
              const canCancel = data.catalogue.find((entry) => entry.item === item.item)?.self_serve === true;
              return <li key={item.id} className="rounded-xl border border-brand-earth/20 p-4 sm:rounded-none sm:border-0 sm:px-0 sm:py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="text-base font-bold text-brand-earth">{labelOf(isAr, item, item.item)}</h3>
                      {item.state === 'owed' && <StatusChip tone="danger">{t('Payment due', 'دفعة مستحقة')}</StatusChip>}
                      {item.cancel_at_period_end && <StatusChip>{t('Ends this period', 'ينتهي في نهاية الفترة')}</StatusChip>}</div>
                    <p className="mt-2 text-base leading-7 text-brand-shade"><bdi>{item.price_sar === null ? t('Price to be set', 'يحدد لاحقاً') : money(item.price_sar, isAr)}</bdi>{item.quantity > 1 ? <> × <bdi>{count(item.quantity, isAr)}</bdi></> : null}</p>
                    <p className="mt-1 text-sm leading-6 text-brand-earth">{item.renews_on ? <>{t('Next renewal:', 'التجديد التالي:')} <bdi>{dayText(item.renews_on, isAr)}</bdi></> : t('No renewal date', 'لا يوجد موعد تجديد')}</p>
                  </div>
                  {canManage && canCancel && item.state !== 'cancelled' && !item.cancel_at_period_end && <PlanButton tone="secondary" disabled={busy !== ''} onClick={() => { setFailed(null); setCancel(item); }}>{t('Cancel at period end', 'إلغاء في نهاية الفترة')}</PlanButton>}
                </div>
              </li>;
            })}</ul>}
          </Panel>
          <Panel id="plan-addons" title={t('Add to your plan', 'أضف إلى باقتك')} hint={t('Add a storage pack now, or request another add-on and the team will confirm it with you.', 'أضف حزمة التخزين الآن، أو اطلب إضافة أخرى وسيؤكدها معك الفريق.')}>
            {!selfServe.length ? <PlanEmpty>{t('Add-ons available for your company will appear here.', 'ستظهر الإضافات المتاحة لشركتك هنا.')}</PlanEmpty> : <ul className="grid gap-3 sm:grid-cols-2">{selfServe.map((item, index) => {
              const storagePack = isStoragePack(item.item);
              const requestBusy = busy === `request-${item.item}`;
              return <li key={item.item} className="rounded-xl border border-brand-earth/20 p-4">
                <h3 className="text-base font-bold text-brand-earth">{labelOf(isAr, item, item.item)}</h3>
                <p className="my-2 text-base leading-7 text-brand-shade"><bdi>{item.price_sar === null ? storagePack ? t('Price to be set; nothing is charged now.', 'السعر يحدد لاحقاً، لن يُخصم شيء الآن.') : t('Price to be set', 'يحدد لاحقاً') : money(item.price_sar, isAr)}</bdi></p>
                {!storagePack && <p className="mb-3 text-sm leading-6 text-brand-earth">{t('The team will confirm this add-on with you.', 'سيؤكد الفريق هذه الإضافة معك.')}</p>}
                {canManage && <PlanButton tone={index === 0 ? 'primary' : 'secondary'} busy={requestBusy} disabled={busy !== ''} onClick={() => {
                  setNotice('');
                  setFailed(null);
                  if (storagePack) setPack(item);
                  else void run(`request-${item.item}`, () => api.requestSubscription(item.item, 1));
                }}>{requestBusy ? storagePack ? t('Adding…', 'جارٍ الإضافة…') : t('Sending…', 'جارٍ الإرسال…') : storagePack ? t('Add pack', 'إضافة الحزمة') : t('Request', 'طلب')}</PlanButton>}
              </li>;
            })}</ul>}
          </Panel>
          <Panel title={t('Your requests', 'طلباتك')} hint={t('Open add-on requests and their review state.', 'طلبات الإضافات المفتوحة وحالة مراجعتها.')}>
            {!data.requests.some((request) => OPEN_REQUESTS.has(request.state)) ? <PlanEmpty>{t('New add-on requests will appear here.', 'ستظهر طلبات الإضافات الجديدة هنا.')}</PlanEmpty> : <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-brand-earth/10">{data.requests.filter((request) => OPEN_REQUESTS.has(request.state)).map((request) => <li key={request.id} className="rounded-xl border border-brand-earth/20 p-4 text-base sm:rounded-none sm:border-0 sm:px-0 sm:py-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-bold text-brand-earth">{name(data, request.item)}</h3><StatusChip tone={request.state === 'approved' ? 'success' : 'sand'}>{request.state === 'approved' ? t('Approved', 'تمت الموافقة') : t('Being reviewed', 'قيد المراجعة')}</StatusChip></div>
              <p className="mt-2 text-sm leading-6 text-brand-earth">{t('Quantity', 'الكمية')} <bdi>{count(request.quantity, isAr)}</bdi> · {t('requested', 'طُلب في')} <bdi>{instantText(request.created_at, isAr)}</bdi></p>
              {request.note && <p className="mt-2 text-sm leading-6 text-brand-shade">{westernDigits(request.note)}</p>}
            </li>)}</ul>}
          </Panel>
        </>;
      }}
    </ReadBoundary>
    <AddPackDialog pack={pack} busy={pack !== null && busy === `request-${pack.item}`} onClose={() => { if (!busy) setPack(null); }} onConfirm={() => { if (pack) void addPack(pack); }} />
    {cancel && <ConfirmModal open danger={false} title={t('Cancel this subscription?', 'إلغاء هذا الاشتراك؟')}
      message={<>{t('At the end of the current paid period, this add-on and its included allowance will end. You cannot undo the cancellation here.', 'في نهاية الفترة المدفوعة الحالية، ستنتهي هذه الإضافة وما تشمله. لا يمكنك التراجع عن الإلغاء هنا.')} {cancel.renews_on && <bdi>{dayText(cancel.renews_on, isAr)}</bdi>}</>}
      confirmLabel={t('Cancel subscription', 'إلغاء الاشتراك')} cancelLabel={t('Keep subscription', 'الإبقاء على الاشتراك')} busy={busy === `cancel-${cancel.id}`}
      onClose={() => { if (!busy) setCancel(null); }} onConfirm={() => void run(`cancel-${cancel.id}`, () => api.cancelSubscription(cancel.id))} />}
  </>;
}
