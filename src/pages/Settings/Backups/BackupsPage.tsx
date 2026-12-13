// Settings → Backups explains the provider's seven daily copies and the optional PITR add-on.
// The capability hides this page while off; the wallet owns add-on requests and Wassel alone
// carries out a whole-database restore after the client's written confirmation.

import { withRiyal } from '@/components/ui/standard/format';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, DatabaseBackup, LoaderCircle } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useCan } from '@/lib/access/useAccess';
import { backupsAddonCapability } from '@/lib/isolation/backupsAddon';
import { useAppStore } from '@/stores/appStore';
import { backupsApi, type BackupsApi, type BackupsStatus, type BackupRestoreRequest } from './client';
import RestoreTimePicker, { formatRestoreDate } from './RestoreTimePicker';

const RESTORE_WARNING_AR = 'تستبدل الاستعادة قاعدة البيانات كاملة بحالتها في تلك الدقيقة. تفقدون كل ما جاء بعدها. لا تنفّذ واصل الاستعادة إلا بعد تأكيدكم كتابياً. تتولى واصل تسوية سجل المحفظة بعد تلك الدقيقة.';
const RESTORE_WARNING_EN = 'A restore replaces the whole database with its state at that minute. Everything after it is lost. Wassel carries it out only after you confirm in writing. Wallet history after that minute is reconciled by Wassel.';
const STATE_LABELS = {
  requested: ['Requested', 'قيد الطلب'], done: ['Done', 'تمت'], refused: ['Refused', 'مرفوض'], cancelled: ['Cancelled', 'ملغي'],
} as const;
const ADDON_LABELS = {
  unknown: ['Unknown', 'غير معروف'], off: ['Off', 'غير مفعّلة'], requested: ['Change requested', 'طلب التغيير مفتوح'], on: ['On', 'مفعّلة'],
} as const;

function priceNumber(value: BackupsStatus['monthlyPriceSar']): number | null {
  if (value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function actByIso(request: BackupRestoreRequest): string {
  return new Date(new Date(request.restore_to).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
}

function StatusChip({ request, isAr }: { request: BackupRestoreRequest; isAr: boolean }) {
  const colors = request.state === 'done'
    ? 'bg-[#E2ECDF] text-[#2F5634]'
    : request.state === 'refused' ? 'bg-[#F6DED8] text-[#8E2F22]' : 'bg-[#E8D9C0] text-[#302820]';
  const labels = request.state === 'requested' && request.progress === 'in_progress'
    ? ['In progress', 'قيد التنفيذ'] : STATE_LABELS[request.state];
  return <span className={`inline-flex min-h-[28px] items-center rounded-full px-3 text-sm font-bold ${colors}`}>{labels[isAr ? 1 : 0]}</span>;
}

export default function BackupsPage({ api = backupsApi, initialStatus, now = new Date() }: {
  api?: BackupsApi;
  initialStatus?: BackupsStatus;
  now?: Date;
}) {
  if (!backupsAddonCapability.enabled) return null;
  return <AvailableBackupsPage api={api} initialStatus={initialStatus} now={now} />;
}

function AvailableBackupsPage({ api, initialStatus, now }: { api: BackupsApi; initialStatus?: BackupsStatus; now: Date }) {
  const isAr = useAppStore((state) => state.language !== 'en');
  const t = useCallback((en: string, ar: string) => (isAr ? ar : en), [isAr]);
  const canManage = useCan('technical', 'backups.manage') !== 'none';
  const canManageSubscription = useCan('technical', 'billing.subscriptions_manage') !== 'none';
  const [status, setStatus] = useState<BackupsStatus | null>(initialStatus ?? null);
  const [loading, setLoading] = useState(!initialStatus);
  const [showLoading, setShowLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<'addon' | 'restore' | null>(null);
  const [saved, setSaved] = useState<'addon' | 'restore' | null>(null);
  const [actionFailed, setActionFailed] = useState<'addon' | 'restore' | null>(null);
  const [restoreTo, setRestoreTo] = useState(() => new Date(Math.floor((now.getTime() - 60 * 60 * 1000) / 60_000) * 60_000).toISOString());
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try { setStatus(await api.status()); }
    catch { setLoadFailed(true); }
    finally { setLoading(false); }
  }, [api]);
  useEffect(() => { if (!initialStatus) void load(); }, [initialStatus, load]);
  useEffect(() => {
    if (!loading || status) {
      setShowLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowLoading(true), 300);
    return () => clearTimeout(timer);
  }, [loading, status]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 2000);
    return () => clearTimeout(timer);
  }, [saved]);

  const requestAddon = async () => {
    if (!status || busy) return;
    setBusy('addon'); setActionFailed(null); setSaved(null);
    try {
      if (status.addon === 'on') {
        if (!status.subscriptionId) throw new Error('The active subscription is missing');
        await api.cancelAddon(status.subscriptionId);
      } else {
        await api.requestAddon();
      }
      await load();
      setSaved('addon');
    } catch { setActionFailed('addon'); }
    finally { setBusy(null); }
  };
  const requestRestore = async () => {
    if (!status || busy) return;
    setBusy('restore'); setActionFailed(null); setSaved(null);
    try {
      await api.requestRestore(restoreTo, note);
      await load();
      setNote('');
      setSaved('restore');
    } catch { setActionFailed('restore'); }
    finally { setBusy(null); }
  };

  const back = <Link to="/settings" className="mb-4 inline-flex min-h-[44px] items-center gap-2 text-sm font-bold text-[#6B4226] focus:outline-none focus:ring-2 focus:ring-[#B8734F]">
    <ArrowRight size={20} className="text-[#B8734F]" aria-hidden="true" />{t('Settings', 'الإعدادات')}
  </Link>;
  const heading = <header className="mb-6">
    <h1 className="text-2xl font-extrabold text-[#302820] sm:text-[28px]">{t('Backups', 'النسخ الاحتياطية')}</h1>
    <p className="mt-2 text-base leading-7 text-[#6B4226]">{t('Daily copies and point-in-time recovery for this company.', 'النسخ اليومية والاستعادة لنقطة زمنية لهذه الشركة.')}</p>
  </header>;

  if (!status && loading) return <main className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-8 sm:py-6">{back}{heading}{showLoading && <div role="status" className="grid gap-4 rounded-2xl border border-[#6B4226]/20 bg-white p-6 text-base text-[#6B4226]"><span className="h-6 w-2/3 rounded-xl bg-[#E8D9C0]" /><span className="h-24 rounded-xl bg-[#E8D9C0]" />{t('Reading backup settings…', 'جارٍ قراءة إعدادات النسخ الاحتياطية…')}</div>}</main>;
  if (!status) return <main className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-8 sm:py-6">{back}{heading}<section className="rounded-2xl border border-[#6B4226]/20 bg-[#F6DED8] p-5 text-[#8E2F22]"><h2 className="text-xl font-bold">{t('Backup settings could not be read', 'تعذّرت قراءة إعدادات النسخ الاحتياطية')}</h2><p className="mt-2 text-base leading-7">{t('Nothing was changed. Check the connection and try again.', 'لم يتغير شيء. تحققوا من الاتصال وأعيدوا المحاولة.')}</p><Button variant="secondary" onClick={() => void load()} disabled={loading} className="mt-4 min-h-[44px] !border-[#6B4226]/30 !text-[#6B4226] !shadow-none hover:!bg-white focus:!ring-[#B8734F]">{t('Retry', 'إعادة المحاولة')}</Button></section></main>;

  const price = priceNumber(status.monthlyPriceSar);
  const openRestore = status.requests.some((request) => request.state === 'requested');
  const addonReason = !canManageSubscription
    ? t('A Technical administrator with subscription management access must make this request.', 'يجب أن يطلبها مسؤول تقني يملك صلاحية إدارة الاشتراكات.')
    : status.addon === 'requested' ? t('A change request is already open.', 'يوجد طلب تغيير مفتوح بالفعل.')
      : status.addon === 'unknown' ? t('The subscription service is not available yet.', 'خدمة الاشتراكات غير متاحة بعد.')
        : status.addon === 'on'
          ? status.subscriptionId ? '' : t('The active subscription could not be read. Refresh and try again.', 'تعذّرت قراءة الاشتراك النشط. حدّثوا الصفحة وأعيدوا المحاولة.')
          : !status.addonRequestAvailable ? t('Not available yet', 'غير متاح بعد')
            : price === null ? t('Price not set yet', 'لم يُحدد السعر بعد') : '';
  const restoreReason = !canManage
    ? t('A Technical administrator must give you backups management access.', 'يجب أن يمنحك مسؤول تقني صلاحية إدارة النسخ الاحتياطية.')
    : status.addon !== 'on' ? t('Point-in-time recovery must be switched on first.', 'يجب تفعيل الاستعادة لنقطة زمنية أولاً.')
      : openRestore ? t('A restore request is already open.', 'يوجد طلب استعادة مفتوح بالفعل.') : '';
  const addonDisabled = Boolean(addonReason) || busy !== null;
  const restoreDisabled = Boolean(restoreReason) || busy !== null;
  const money = price === null ? null : new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(price);

  return <main className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-8 sm:py-6">
    {back}{heading}
    {loadFailed && <div role="alert" className="mb-4 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]">{t('The latest refresh failed; the last known settings are still shown. Try again.', 'فشل التحديث الأخير؛ ما زالت آخر إعدادات معروفة ظاهرة. أعيدوا المحاولة.')} <button type="button" onClick={() => void load()} className="min-h-[44px] px-2 font-bold standard-link focus:outline-none focus:ring-2 focus:ring-[#B8734F]">{t('Retry', 'إعادة المحاولة')}</button></div>}

    <section className="mb-4 rounded-2xl border border-[#6B4226]/20 bg-white p-4 sm:p-6">
      <div className="flex items-start gap-3"><DatabaseBackup size={24} className="mt-1 shrink-0 text-[#B8734F]" aria-hidden="true" /><div><h2 className="text-xl font-bold text-[#302820]">{t('Daily backups', 'النسخ الاحتياطية اليومية')}</h2><p className="mt-2 text-lg leading-8 text-[#302820]">{isAr ? <>يحتفظ مزوّد الاستضافة بـ<bdi>7</bdi> نسخ احتياطية يومية. تغطي الاستعادة الاعتيادية خلال آخر <bdi>7</bdi> أيام.</> : 'The hosting provider keeps 7 daily backups. They cover ordinary recovery during the last 7 days.'}</p></div></div>
    </section>

    <section className="mb-4 rounded-2xl border border-[#6B4226]/20 bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-bold text-[#302820]">{t('Point-in-time recovery', 'الاستعادة لنقطة زمنية')}</h2><p className="mt-2 text-base leading-7 text-[#6B4226]">{t('A paid add-on, charged monthly from the wallet. A Wassel operator carries out each approved change with the hosting provider.', 'خدمة مدفوعة تُخصم قيمتها شهرياً من المحفظة. ينفّذ مشغّل من واصل كل تغيير معتمد لدى مزوّد الاستضافة.')}</p></div><span className="inline-flex min-h-[28px] items-center rounded-full bg-[#E8D9C0] px-3 text-sm font-bold text-[#302820]">{ADDON_LABELS[status.addon][isAr ? 1 : 0]}</span></div>
      <p className="mt-4 text-lg font-bold text-[#302820]">{money ? <><bdi>{withRiyal(money, isAr ? 'ar' : 'en')}</bdi>{t(' a month, plus VAT', ' شهرياً + ضريبة القيمة المضافة')}</> : t('Price not set yet', 'لم يُحدد السعر بعد')}</p>
      <div className="mt-4">
        <Button variant="secondary" onClick={() => void requestAddon()} disabled={addonDisabled} className="min-h-[48px] w-full !border-[#6B4226]/30 !text-[#6B4226] !shadow-none hover:!bg-white focus:!ring-[#B8734F] sm:w-auto">
          {busy === 'addon' ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : saved === 'addon' ? <Check size={20} aria-hidden="true" /> : null}
          <span className="text-base">{saved === 'addon' ? (status.addon === 'on' ? t('Cancellation saved', 'حفظنا الإيقاف') : t('Request sent', 'أرسلنا الطلب')) : actionFailed === 'addon' ? t('Retry the request', 'إعادة محاولة الطلب') : status.addon === 'on' ? t('Cancel add-on at period end', 'إيقاف الخدمة عند نهاية المدة') : t('Request add-on activation', 'طلب تفعيل الخدمة')}</span>
        </Button>
        {addonReason && <p className="mt-2 text-base text-[#6B4226]">{addonReason}</p>}
        {actionFailed === 'addon' && <p role="alert" className="mt-2 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]">{t('The request was not sent and nothing changed. Check the connection, then retry.', 'لم يُرسل الطلب ولم يتغير شيء. تحققوا من الاتصال ثم أعيدوا المحاولة.')}</p>}
      </div>
    </section>

    <section className="mb-4 rounded-2xl border border-[#6B4226]/20 bg-white p-4 sm:p-6">
      <h2 className="text-xl font-bold text-[#302820]">{t('Request a restore', 'طلب استعادة')}</h2>
      <div className="mt-4 rounded-xl bg-[#F6DED8] p-4 text-[#8E2F22]"><p dir="rtl" className="text-lg font-bold leading-8">{RESTORE_WARNING_AR}</p><p dir="ltr" className="mt-3 text-left text-base leading-7">{RESTORE_WARNING_EN}</p></div>
      {status.addon !== 'on' && <p className="mt-4 text-base font-bold text-[#6B4226]">{t('Point-in-time recovery must be switched on first.', 'يجب تفعيل الاستعادة لنقطة زمنية أولاً.')}</p>}
      <div className="mt-5"><RestoreTimePicker value={restoreTo} onChange={setRestoreTo} now={now} isAr={isAr} disabled={!canManage || busy !== null} /></div>
      <div className="mt-4"><label htmlFor="backups-restore-note" className="mb-2 block text-base font-bold text-[#302820]">{t('Note for the operator (optional)', 'ملاحظة للمشغّل (اختيارية)')}</label><textarea id="backups-restore-note" value={note} onChange={(event) => setNote(event.target.value)} disabled={!canManage || busy !== null} maxLength={2000} className="min-h-[112px] w-full rounded-xl border border-[#6B4226]/30 bg-white p-3 text-base text-[#302820] focus:outline-none focus:ring-2 focus:ring-[#B8734F] disabled:opacity-40" /></div>
      {actionFailed === 'restore' && <p role="alert" className="mt-3 rounded-xl bg-[#F6DED8] p-3 text-base text-[#8E2F22]">{t('The restore request was not saved and no restore started. Your choices are still here; retry.', 'لم يُحفظ طلب الاستعادة ولم تبدأ أي استعادة. اختياراتكم ما زالت هنا؛ أعيدوا المحاولة.')}</p>}
      <Button variant="secondary" onClick={() => void requestRestore()} disabled={restoreDisabled} className="mt-4 min-h-[48px] w-full !border-[#6B4226] !bg-[#6B4226] !text-[#F8F5E9] !shadow-none hover:!bg-[#6B4226] sm:w-auto">
        {busy === 'restore' ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : saved === 'restore' ? <Check size={20} aria-hidden="true" /> : null}
        <span className="text-base">{saved === 'restore' ? t('Restore request sent', 'أرسلنا طلب الاستعادة') : actionFailed === 'restore' ? t('Retry the restore request', 'إعادة إرسال طلب الاستعادة') : t('Send restore request', 'إرسال طلب الاستعادة')}</span>
      </Button>
      {restoreReason && <p className="mt-2 text-base text-[#6B4226]">{restoreReason}</p>}
    </section>

    <section className="rounded-2xl border border-[#6B4226]/20 bg-white p-4 sm:p-6">
      <h2 className="text-xl font-bold text-[#302820]">{t('Restore requests', 'طلبات الاستعادة')}</h2>
      {status.requests.length === 0 ? <div className="mt-4 rounded-xl bg-[#E8D9C0] p-4"><DatabaseBackup size={24} className="text-[#B8734F]" aria-hidden="true" /><p className="mt-2 text-base text-[#302820]">{t('Your restore requests and their states will appear here.', 'ستظهر هنا طلبات الاستعادة وحالاتها.')}</p></div> : <ul className="mt-4 grid gap-3">{status.requests.map((request) => {
        const decisionReason = request.decided_note === 'PITR subscription ended'
          ? t('Point-in-time recovery ended before this restore was carried out.', 'انتهت خدمة الاستعادة لنقطة زمنية قبل تنفيذ هذه الاستعادة.')
          : request.decided_note ?? t('No reason was recorded.', 'لم يُسجّل سبب.');
        return <li key={request.id} className="rounded-xl border border-[#6B4226]/10 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-base font-bold text-[#302820]"><bdi>{formatRestoreDate(request.restore_to, now, isAr)}</bdi></h3><p className="mt-1 text-sm text-[#6B4226]">{t('Requested by', 'طلبها')} {request.requested_by_name ?? t('a former user', 'مستخدم سابق')} · <bdi>{formatRestoreDate(request.requested_at, now, isAr)}</bdi></p></div><StatusChip request={request} isAr={isAr} /></div>
          {request.state === 'requested' && <p className="mt-2 text-base font-bold text-[#6B4226]">{t('Act by', 'الموعد الأخير للتنفيذ')} <bdi>{formatRestoreDate(actByIso(request), now, isAr)}</bdi></p>}
          {['refused', 'cancelled'].includes(request.state) && <p className="mt-2 text-base leading-7 text-[#6B4226]"><span className="font-bold">{t('Reason:', 'السبب:')}</span> {decisionReason}</p>}
        </li>;
      })}</ul>}
    </section>
  </main>;
}
