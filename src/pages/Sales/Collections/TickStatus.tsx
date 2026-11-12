/**
 * Whether collection reminders are running (docs/sales/lead-to-keys.md, Nuzul audit R02). Reminders
 * are made only by the minute tick (app-ops-tick), never by opening this page. This says, from the
 * database's own record (app_collection_reminder_status), whether the tick is scheduled, when the
 * reminder step last ran and what it made, how many reminders wait for it, and when the schedules and
 * payments last changed. It never says "all is well" without a recent run behind it.
 * On the design standard: a note line (green running, red failing, sand otherwise; B1.6), dates in Riyadh (B6.3).
 */
import { useContext, useEffect, useState } from 'react';
import { AlarmClock, AlertTriangle, CheckCircle2, PauseCircle } from 'lucide-react';
import { CollectionsApiContext, reminderHealth, type ReminderHealth, type ReminderStatus } from '@/lib/commerce/collections';
import { Num } from '@/components/ui/standard/Num';
import { collectionError, NoteLine, useLang, whenLine } from './collectionsStandard';

const TONE: Record<ReminderHealth, 'success' | 'danger' | undefined> = {
  running: 'success',
  stale: undefined,
  tick_off: undefined,
  reminders_off: undefined,
  failing: 'danger',
};

/** "N due reminders" in Arabic, with the number's agreement (Latin digits, B6.1). */
export function remindersAr(n: number): string {
  if (n === 1) return 'تذكير واحد مستحق';
  if (n === 2) return 'تذكيران مستحقان';
  if (n >= 3 && n <= 10) return `${n} تذكيرات مستحقة`;
  return `${n} تذكيراً مستحقاً`;
}

export default function TickStatus({ isAr: _isAr, version }: { isAr: boolean; version: number }) {
  const { lang, isAr, t } = useLang();
  const api = useContext(CollectionsApiContext);
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    api.reminderStatus().then((s) => { if (!cancelled) { setStatus(s); setError(''); } })
      .catch((e: unknown) => { if (!cancelled) setError(collectionError(e, isAr, 'read')); });
    return () => { cancelled = true; };
  }, [api, isAr, version]);
  if (error) return <NoteLine tone="danger" role="alert"><p>{t('تعذر قراءة حالة التذكيرات: ', 'Could not read the reminders\' status: ')}{error}</p></NoteLine>;
  if (!status) return null;
  const when = (iso: string | null) => whenLine(iso, lang) ?? t('لم يحدث بعد', 'not yet');
  const health = reminderHealth(status);
  const n = status.waiting;
  const waiting = n > 0 ? t(`${remindersAr(n)} بانتظار الدورة.`, `${n} due reminder${n === 1 ? '' : 's'} waiting for it.`) : t('لا تذكيرات بانتظارها.', 'No reminder is waiting for it.');
  const created = Number(status.step.last_result?.created ?? 0);
  const message: Record<ReminderHealth, string> = {
    running: t(`التذكيرات تعمل من الدورة الآلية كل دقيقة. آخر تشغيل ${when(status.step.last_run_at)} (أنشأ ${created}). ${waiting}`,
      `Reminders run from the minute tick. Last run ${when(status.step.last_run_at)} (made ${created}). ${waiting}`),
    stale: t(`آخر تشغيل للتذكيرات ${when(status.step.last_run_at)}، فهي متأخرة. ${waiting}`,
      `The reminders last ran ${when(status.step.last_run_at)}, so they are late. ${waiting}`),
    tick_off: t(`الدورة الآلية غير مفعّلة في هذه الشركة، فلا تُنشأ تذكيرات. ${waiting} تفعيلها قرار المالك.`,
      `The minute tick is not switched on for this company, so no reminders are being made. ${waiting} Switching it on is the owner's decision.`),
    reminders_off: status.reminders_enabled
      ? t('نوع مهمة التذكير غير موجود في دليل المبيعات، فلا تُنشأ تذكيرات.', 'The reminder task type is missing from the sales catalogue, so no reminders are made.')
      : t('التذكيرات متوقفة في قواعد التحصيل.', 'Reminders are switched off in the collection rules.'),
    failing: t(`فشل آخر تشغيل للتذكيرات ${when(status.step.last_error_at)}، وأُرسل تنبيه للنظام. ${waiting}`,
      `The last reminder run failed ${when(status.step.last_error_at)}, and a system alert was raised. ${waiting}`),
  };
  const Icon = health === 'running' ? CheckCircle2 : health === 'failing' ? AlertTriangle : health === 'reminders_off' ? PauseCircle : AlarmClock;
  return <section aria-label={t('حالة التذكيرات', 'Reminders status')} className="coll-std__tick" data-health={health}>
    <NoteLine tone={TONE[health]} role="status">
      <p className="coll-std__note-head"><Icon aria-hidden="true" /><span>{message[health]}</span></p>
      <p>
        {t('آخر تعديل على الجداول: ', 'Schedules last changed: ')}<Num>{when(status.source.schedules_changed_at)}</Num>
        {' · '}{t('آخر دفعة مسجلة: ', 'Last payment recorded: ')}<Num>{when(status.source.payments_changed_at)}</Num>
        {' · '}{t('قُرئت هذه الحالة: ', 'This status read: ')}<Num>{when(status.now)}</Num>
      </p>
    </NoteLine>
  </section>;
}
