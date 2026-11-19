import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { serviceOn } from '@/lib/services';
import AddPackDialog, { chargedSar, isStoragePack, isTopUpFirst } from './AddPackDialog';
import { actionError, bucketText, dayText, instantText, labelOf, money, storageText } from './planFormat';
import { planApi, type CatalogueItem, type PlanApi } from './planApi';
import { Notice, Panel, PlanButton, PlanEmpty, ReadBoundary, StatusChip, usePlanLanguage, useRetainedRead } from './planShared';
import TopUpDialog from './TopUpDialog';

const OPEN_REQUESTS = new Set(['requested', 'in_progress', 'pending', 'open', 'approved']);
const NO_SUBSCRIPTIONS = { items: [], catalogue: [], requests: [] };

export default function StorageTab({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const [revision, setRevision] = useState(0);
  const [cooldown, setCooldown] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ text: string; success: boolean } | null>(null);
  const [selectedPack, setSelectedPack] = useState<CatalogueItem | null>(null);
  const [packIssue, setPackIssue] = useState<'topup_first' | null>(null);
  const [topupOpen, setTopupOpen] = useState(false);
  const [failedPack, setFailedPack] = useState<CatalogueItem | null>(null);
  const [packOutcomes, setPackOutcomes] = useState<Record<string, 'added' | 'existing'>>({});
  const [showAllHistory, setShowAllHistory] = useState(false);
  const canManage = useHas('technical', 'billing.subscriptions_manage') && serviceOn('/api/billing/subscriptions');
  const canViewSubscriptions = useHas('technical', 'billing.view');
  const canPay = useHas('technical', 'billing.pay') && serviceOn('/api/billing/pay');
  const load = useCallback(async () => {
    const [usage, history, subscriptions, summary] = await Promise.all([
      api.storage(revision > 0), api.storageHistory(30),
      canViewSubscriptions ? api.subscriptions() : Promise.resolve(NO_SUBSCRIPTIONS),
      canViewSubscriptions ? api.summary() : Promise.resolve(null),
    ]);
    return { usage, history, subscriptions, summary };
  }, [api, revision, canViewSubscriptions]);
  const read = useRetainedRead('storage', load);
  const canTopUp = canPay && read.data?.summary?.shadow === false;

  useEffect(() => {
    if (cooldown <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);
  const seconds = Math.max(0, Math.ceil((cooldown - now) / 1000));
  const refresh = () => {
    setCooldown(Date.now() + 60_000);
    setNow(Date.now());
    setRevision((value) => value + 1);
  };
  const requestPack = async (pack: CatalogueItem) => {
    setBusy(pack.item);
    setNotice(null);
    setFailedPack(null);
    setPackIssue(null);
    try {
      const result = await api.requestSubscription(pack.item, 1);
      if (isTopUpFirst(result)) {
        setPackIssue('topup_first');
        return;
      }
      if (typeof result === 'object' && result !== null && 'ok' in result && result.ok === false) throw new Error('request');
      const already = typeof result === 'object' && result !== null && 'already' in result && result.already === true;
      const charged = chargedSar(result);
      setPackOutcomes((current) => ({ ...current, [pack.item]: already ? 'existing' : 'added' }));
      setNotice({
        success: !already,
        text: already
          ? t('An open request already exists for this pack. The existing request is shown below.', 'يوجد طلب مفتوح لهذه الحزمة. الطلب الحالي ظاهر أدناه.')
          : charged !== null
            ? t(`Storage pack added. Charged ${money(charged, false)} today. The storage quota has been refreshed.`, `أضفنا حزمة التخزين. خُصم ${money(charged, true)} اليوم. تم تحديث المساحة المتاحة.`)
            : t('Storage pack added. The storage quota has been refreshed.', 'أضفنا حزمة التخزين. تم تحديث المساحة المتاحة.'),
      });
      setSelectedPack(null);
      setRevision((value) => value + 1);
    } catch (error) {
      if (isTopUpFirst(error)) setPackIssue('topup_first');
      else {
        setFailedPack(pack);
        setSelectedPack(null);
      }
    } finally {
      setBusy('');
    }
  };

  return <>
    {notice && <Notice tone={notice.success ? 'success' : 'info'}>{notice.text}</Notice>}
    {failedPack && <FailureBanner message={actionError(new Error('request'), isAr)} attempt={1} onClose={() => setFailedPack(null)} retryLabel={t('Review storage pack', 'مراجعة حزمة التخزين')} onRetry={() => { setSelectedPack(failedPack); setFailedPack(null); }} />}
    <ReadBoundary read={read} t={t} isAr={isAr} showRefresh={false} empty={t('Storage use, history and available packs will appear here.', 'سيظهر استخدام التخزين وسجله والحزم المتاحة هنا.')} isEmpty={(data) => data.usage.total_bytes === 0 && data.usage.quota_bytes === 0 && !data.history.length && !data.subscriptions.catalogue.length}>
      {(data) => {
        const { usage } = data;
        const used = Math.max(0, Math.min(100, Number(usage.used_pct)));
        const packs = data.subscriptions.catalogue.filter((item) => item.self_serve && isStoragePack(item.item));
        const openRequests = data.subscriptions.requests.filter((request) => OPEN_REQUESTS.has(request.state) && isStoragePack(request.item));
        const history = [...data.history].reverse();
        const visibleHistory = showAllHistory ? history : history.slice(0, 7);
        return <>
          <Panel title={t('Storage used', 'التخزين المستخدم')} hint={t('Database and file use against your current quota.', 'استخدام قاعدة البيانات والملفات مقارنة بالمساحة الحالية.')} actions={<PlanButton tone="secondary" disabled={read.loading || seconds > 0} onClick={refresh}><RefreshCw size={20} aria-hidden="true" />{seconds > 0 ? t(`Refresh in ${seconds}s`, `تحديث بعد ${seconds} ث`) : t('Refresh', 'تحديث')}</PlanButton>}>
            <div className="mb-2 flex flex-wrap items-end justify-between gap-2"><strong className="text-2xl text-brand-earth"><bdi>{storageText(usage.total_bytes, isAr)}</bdi></strong><span className="text-base text-brand-earth">{t('of', 'من')} <bdi>{storageText(usage.quota_bytes, isAr)}</bdi></span></div>
            <div role="progressbar" aria-label={t('Storage quota used', 'المستخدم من مساحة التخزين')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(used)} className="h-3 overflow-hidden rounded-full bg-brand-sand/40"><div className={`h-full rounded-full ${usage.level === 'full' ? 'bg-plan-danger' : 'bg-brand-sand'}`} style={{ width: `${used}%` }} /></div>
            <p className="mt-2 text-sm leading-6 text-brand-earth"><bdi>{Math.floor(used)}%</bdi> {t('used', 'مستخدم')} · {usage.cached ? t('saved reading', 'قراءة محفوظة') : t('read now', 'قراءة الآن')}: <bdi>{instantText(usage.read_at, isAr)}</bdi></p>
            {usage.level === 'full' ? <Notice tone="danger">{t('The storage quota is full. New uploads may be refused until space is freed or a pack is added.', 'امتلأت مساحة التخزين. قد تُرفض الملفات الجديدة حتى تُفرّغ مساحة أو تضيف حزمة.')}</Notice>
              : usage.level === 'warn80' ? <Notice>{t('Storage has reached 80% of its quota. Free up space or add a pack.', 'وصل التخزين إلى 80% من المساحة المتاحة. فرّغ مساحة أو أضف حزمة.')}</Notice> : null}
            {seconds > 0 && <p className="mb-3 text-sm leading-6 text-brand-earth">{t('The last reading stays visible while the refresh waits.', 'تبقى آخر قراءة ظاهرة أثناء انتظار التحديث.')}</p>}
            <div className="mt-4 grid grid-cols-2 gap-4 text-base"><div><span className="text-sm leading-6 text-brand-earth">{t('Database', 'قاعدة البيانات')}</span><p className="font-bold"><bdi>{storageText(usage.db_bytes, isAr)}</bdi></p></div><div><span className="text-sm leading-6 text-brand-earth">{t('Files', 'الملفات')}</span><p className="font-bold"><bdi>{storageText(usage.files_bytes, isAr)}</bdi></p></div></div>
          </Panel>
          <Panel title={t('Files by type', 'الملفات حسب النوع')} hint={t('File storage grouped by file type.', 'تخزين الملفات مجمعاً حسب نوعها.')}>
            {!usage.by_bucket.length ? <PlanEmpty>{t('File types and their sizes will appear here.', 'ستظهر أنواع الملفات وأحجامها هنا.')}</PlanEmpty> : <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-brand-earth/10">{usage.by_bucket.map((bucket) => <li key={bucket.bucket} className="flex items-center justify-between gap-3 rounded-xl border border-brand-earth/20 p-4 text-base sm:rounded-none sm:border-0 sm:px-0 sm:py-3"><span className="min-w-0 wrap-break-word">{bucketText(bucket.bucket, isAr)}</span><bdi className="whitespace-nowrap">{storageText(bucket.bytes, isAr)}</bdi></li>)}</ul>}
          </Panel>
          <Panel title={t('Daily storage, last 30 days', 'التخزين اليومي، آخر 30 يوماً')} hint={t('Daily total storage against the current quota.', 'إجمالي التخزين اليومي مقارنة بالمساحة الحالية.')}>
            {!data.history.length ? <PlanEmpty>{t('Daily storage readings will appear here after the first snapshot.', 'ستظهر قراءات التخزين اليومية هنا بعد أول لقطة.')}</PlanEmpty> : <>
              <ul className="space-y-2">{visibleHistory.map((row) => {
                const maximum = Math.max(Number(usage.quota_bytes), 1);
                return <li key={row.day} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm sm:grid-cols-[10rem_minmax(3rem,1fr)_7rem]">
                  <span className="text-brand-earth">{dayText(row.day, isAr)}</span><bdi className="text-end text-base sm:col-start-3 sm:row-start-1">{storageText(row.total_bytes, isAr)}</bdi><span role="img" aria-label={`${dayText(row.day, isAr)}: ${storageText(row.total_bytes, isAr)}`} className="col-span-2 h-3 overflow-hidden rounded-full bg-brand-sand/40 sm:col-span-1 sm:col-start-2 sm:row-start-1"><span className="block h-full rounded-full bg-brand-sand" style={{ width: `${Math.min(100, Number(row.total_bytes) / maximum * 100)}%` }} /></span>
                </li>;
              })}</ul>
              {history.length > 7 && <PlanButton tone="secondary" className="mt-3 w-full" onClick={() => setShowAllHistory((value) => !value)}>{showAllHistory ? t('Show fewer days', 'عرض أيام أقل') : t('Show 30 days', 'عرض 30 يوماً')}</PlanButton>}
            </>}
          </Panel>
          <Panel title={t('Storage packs', 'حزم التخزين')} hint={t('Add a pack now. See the charge today and monthly price before you confirm.', 'أضف الحزمة الآن. اطّلع على المبلغ المخصوم اليوم والسعر الشهري قبل التأكيد.')}>
            {!packs.length ? <PlanEmpty>{t('Storage packs available for your company will appear here.', 'ستظهر حزم التخزين المتاحة لشركتك هنا.')}</PlanEmpty> : <>
              <ul className="grid gap-3 sm:grid-cols-2">{packs.map((pack, index) => {
                const hasOpenRequest = openRequests.some((request) => request.item === pack.item);
                const outcome = packOutcomes[pack.item];
                const readOnly = data.summary?.state === 'read_only';
                // BW-D3: packs are charged only once the wallet is switched on; never offer a charge that would not happen.
                const walletOn = data.summary?.shadow === false;
                return <li key={pack.item} className="rounded-xl border border-brand-earth/20 p-4">
                  <div className="flex flex-wrap items-center gap-2"><h3 className="text-base font-bold text-brand-earth">{labelOf(isAr, pack, pack.item)}</h3>{outcome === 'added' && <StatusChip tone="success">{t('Added', 'أُضيفت')}</StatusChip>}</div>
                  <p className="my-2 text-base"><bdi>{pack.price_sar === null ? t('Price to be set; nothing is charged now.', 'السعر يحدد لاحقاً، لن يُخصم شيء الآن.') : money(pack.price_sar, isAr)}</bdi></p>
                  {hasOpenRequest && <p role="status" className="mb-2 text-sm leading-6 text-brand-earth">{t('A request for this pack is already open.', 'يوجد طلب مفتوح لهذه الحزمة بالفعل.')}</p>}
                  {canManage && walletOn && <PlanButton tone={index === 0 ? 'primary' : 'secondary'} busy={busy === pack.item} disabled={busy !== '' || hasOpenRequest || readOnly} onClick={() => { setNotice(null); setFailedPack(null); setPackIssue(null); setSelectedPack(pack); }}>{busy === pack.item ? t('Adding…', 'جارٍ الإضافة…') : t('Add pack', 'إضافة الحزمة')}</PlanButton>}
                  {canManage && walletOn && readOnly && <p className="mt-2 text-sm leading-6 text-brand-earth">{t('New paid services are paused until the amount due is paid.', 'تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق.')}</p>}
                </li>;
              })}</ul>
              {openRequests.length > 0 && <div className="mt-5 border-t border-brand-earth/10 pt-4"><h3 className="mb-3 text-base font-bold text-brand-earth">{t('Open storage requests', 'طلبات التخزين المفتوحة')}</h3><ul className="space-y-3">{openRequests.map((request) => {
                const pack = packs.find((item) => item.item === request.item);
                return <li key={request.id} className="rounded-xl border border-brand-earth/20 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-base font-bold text-brand-earth">{labelOf(isAr, pack ?? {}, t('Storage pack', 'حزمة تخزين'))}</h4><StatusChip tone={request.state === 'approved' ? 'success' : 'sand'}>{request.state === 'approved' ? t('Approved', 'تمت الموافقة') : t('Being reviewed', 'قيد المراجعة')}</StatusChip></div><p className="mt-2 text-sm leading-6 text-brand-earth"><bdi>{instantText(request.created_at, isAr)}</bdi></p></li>;
              })}</ul></div>}
            </>}
          </Panel>
        </>;
      }}
    </ReadBoundary>
    <AddPackDialog pack={selectedPack} busy={selectedPack !== null && busy === selectedPack.item} issue={packIssue} canTopUp={canTopUp}
      onTopUp={() => { setSelectedPack(null); setPackIssue(null); setTopupOpen(true); }}
      onClose={() => { if (!busy) { setSelectedPack(null); setPackIssue(null); } }} onConfirm={() => { if (selectedPack) void requestPack(selectedPack); }} />
    {canTopUp && <TopUpDialog key={`${read.data?.summary?.topup_min_sar ?? 50}:${read.data?.summary?.topup_max_sar ?? 20_000}`} api={api} open={topupOpen} onClose={() => setTopupOpen(false)}
      minSar={read.data?.summary?.topup_min_sar ?? 50} maxSar={read.data?.summary?.topup_max_sar ?? 20_000} />}
  </>;
}
