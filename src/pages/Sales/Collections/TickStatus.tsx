/**
 * Whether collection reminders are running (docs/sales/lead-to-keys.md, Nuzul audit R02). Reminders
 * are made only by the minute tick (app-ops-tick), never by opening this page. This says, from the
 * database's own record (app_collection_reminder_status), whether the tick is scheduled, when the
 * reminder step last ran and what it made, how many reminders wait for it, and when the schedules and
 * payments last changed. It never says "all is well" without a recent run behind it.
 */
import { useContext, useEffect, useState } from 'react';
import { AlarmClock, AlertTriangle, CheckCircle2, PauseCircle } from 'lucide-react';
import { CollectionsApiContext, reminderHealth, type ReminderHealth, type ReminderStatus } from '@/lib/commerce/collections';
import { commerceError } from '@/lib/commerce/errors';

const TONE: Record<ReminderHealth, string> = {
  running: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  stale: 'border-amber-200 bg-amber-50 text-amber-900',
  tick_off: 'border-amber-200 bg-amber-50 text-amber-900',
  reminders_off: 'border-slate-200 bg-slate-50 text-slate-800',
  failing: 'border-red-200 bg-red-50 text-red-900',
};

/** "N due reminders" in Arabic, with the number's agreement. */
export function remindersAr(n: number): string {
  if (n === 1) return 'تذكير واحد مستحق';
  if (n === 2) return 'تذكيران مستحقان';
  if (n >= 3 && n <= 10) return `${n.toLocaleString('ar-SA')} تذكيرات مستحقة`;
  return `${n.toLocaleString('ar-SA')} تذكيراً مستحقاً`;
}

export default function TickStatus({ isAr, version }: { isAr: boolean; version: number }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(CollectionsApiContext);
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    api.reminderStatus().then((s) => { if (!cancelled) { setStatus(s); setError(''); } })
      .catch((e: unknown) => { if (!cancelled) setError(commerceError(e, isAr)); });
    return () => { cancelled = true; };
  }, [api, isAr, version]);
  if (error) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{t('تعذر قراءة حالة التذكيرات: ', 'Could not read the reminders\' status: ')}{error}</p>;
  if (!status) return null;
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }) : t('لم يحدث بعد', 'not yet'));
  const health = reminderHealth(status);
  const n = status.waiting;
  const waiting = n > 0 ? t(`${remindersAr(n)} بانتظار الدورة.`, `${n} due reminder${n === 1 ? '' : 's'} waiting for it.`) : t('لا تذكيرات بانتظارها.', 'No reminder is waiting for it.');
  const created = Number(status.step.last_result?.created ?? 0);
  const message: Record<ReminderHealth, string> = {
    running: t(`التذكيرات تعمل من الدورة الآلية كل دقيقة. آخر تشغيل ${when(status.step.last_run_at)} (أنشأ ${created.toLocaleString('ar-SA')}). ${waiting}`,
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
  return <div role="status" aria-label={t('حالة التذكيرات', 'Reminders status')} className={`rounded-xl border p-3 text-xs ${TONE[health]}`}>
    <p className="flex items-start gap-2 font-semibold"><Icon size={15} className="mt-0.5 shrink-0" />{message[health]}</p>
    <p className="mt-1 opacity-80">
      {t('آخر تعديل على الجداول: ', 'Schedules last changed: ')}{when(status.source.schedules_changed_at)}
      {' · '}{t('آخر دفعة مسجلة: ', 'Last payment recorded: ')}{when(status.source.payments_changed_at)}
      {' · '}{t('قُرئت هذه الحالة: ', 'This status read: ')}{when(status.now)}
    </p>
  </div>;
}
