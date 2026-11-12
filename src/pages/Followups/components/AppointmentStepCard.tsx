/**
 * The appointment a call is about, and what the rep can do with it right
 * there (owner, 2026-10-19): on a missed-appointment or confirmation call,
 * give it a new time (the «تمت إعادة الجدولة» result moves this appointment
 * and recreates its reminders) or, after a no-show, record that the client did
 * visit; on an after-visit call, book another visit. Booking a second
 * appointment instead of moving this one is what left clients with stray
 * no-shows and extra booking calls.
 */
import { CalendarClock, CalendarPlus, MapPin } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import { FuCard, fuWhen } from '../standard';

export type AppointmentStepMode = 'recovery' | 'confirmation' | 'after_visit';

const STATUS: Record<string, [string, string]> = {
  scheduled: ['مجدول', 'Scheduled'], confirmed: ['مؤكد', 'Confirmed'], rescheduled: ['معاد جدولته', 'Rescheduled'],
  no_show: ['لم يحضر', 'No-show'], completed: ['منتهي', 'Completed'], cancelled: ['ملغي', 'Cancelled'],
};
const idOf = (v: unknown): string => String(Array.isArray(v) ? v[0] ?? '' : v ?? '');

export function appointmentStepMode(typeKey: string | null | undefined): AppointmentStepMode | null {
  if (typeKey === 'no_show_recovery_call') return 'recovery';
  if (typeKey === 'appointment_confirmation_call' || typeKey === 'same_day_appointment_confirmation') return 'confirmation';
  if (typeKey === 'follow_up_call_after_visit') return 'after_visit';
  return null;
}

export default function AppointmentStepCard({ mode, appointmentId, isAr, onReschedule, onRecordVisit, onBookAnother }: {
  mode: AppointmentStepMode; appointmentId: string | null; isAr: boolean;
  onReschedule: () => void; onRecordVisit: () => void; onBookAnother: () => void;
}) {
  const appt = useAppStore((s) => {
    if (!appointmentId) return null;
    const m = s.models.find((x) => x.name === 'appointments');
    return m ? (s.records[m.id] ?? []).find((r) => r.id === appointmentId) ?? null : null;
  });
  const projectName = useAppStore((s) => {
    const pid = appt ? idOf(appt.data.project_id) : '';
    if (!pid) return null;
    for (const name of ['all_projects', 'our_projects']) {
      const m = s.models.find((x) => x.name === name);
      const r = m ? (s.records[m.id] ?? []).find((x) => x.id === pid) : undefined;
      if (r) return String(r.data.name_ar ?? r.data.project_name ?? r.data.name ?? '') || null;
    }
    return null;
  });
  const d = appt?.data as Record<string, unknown> | undefined;
  const whenLabel = fuWhen(d?.appointment_date, isAr ? 'ar' : 'en');
  const status = STATUS[String(d?.appointment_status ?? '')];
  const canMove = mode !== 'after_visit' && !!appointmentId;

  return (
    <FuCard
      label={isAr ? 'الموعد' : 'Appointment'}
      icon={<CalendarClock />}
      title={mode === 'after_visit' ? (isAr ? 'زيارة أخرى؟' : 'Another visit?') : (isAr ? 'الموعد' : 'The appointment')}
    >
      {mode !== 'after_visit' && (whenLabel ? (
        <div className="fu-chips">
          <span className="fu-text fu-strong"><Num>{whenLabel}</Num></span>
          {status && <StatusChip tone="sand">{isAr ? status[0] : status[1]}</StatusChip>}
          {projectName && <span className="fu-project__place"><MapPin aria-hidden="true" />{projectName}</span>}
        </div>
      ) : <p className="fu-text">{isAr ? 'لا يوجد موعد مرتبط بهذه المهمة.' : 'No appointment is linked to this task.'}</p>)}
      <p className="fu-hint">
        {mode === 'recovery' && (isAr ? 'إن حدّد العميل يوماً جديداً، اختر «موعد جديد» واكتب الوقت: ينتقل هذا الموعد إليه مع تذكيراته. وإن كان قد زار المشروع فعلاً، سجّل الزيارة.' : 'If the client gave a new day, choose «New time» and enter it: this appointment moves there with its reminders. If they did visit, record the visit.')}
        {mode === 'confirmation' && (isAr ? 'إن طلب العميل وقتاً آخر، اختر «تغيير الموعد» واكتب الوقت الجديد بدلاً من حجز موعد ثانٍ.' : 'If the client wants another time, choose «Change the time» and enter it, instead of booking a second appointment.')}
        {mode === 'after_visit' && (isAr ? 'إن طلب العميل زيارة أخرى، احجزها من هنا: تُسجَّل نتيجة هذه المكالمة «تم حجز موعد».' : 'If the client wants another visit, book it here: this call is recorded as «Appointment booked».')}
      </p>
      <div className="fu-row">
        {canMove && (
          <Button tone="secondary" icon={<CalendarClock aria-hidden="true" />} onClick={onReschedule}>
            {mode === 'recovery' ? (isAr ? 'موعد جديد' : 'New time') : (isAr ? 'تغيير الموعد' : 'Change the time')}
          </Button>
        )}
        {(mode === 'after_visit' || !appointmentId) && (
          <Button tone="secondary" icon={<CalendarPlus aria-hidden="true" />} onClick={onBookAnother}>
            {mode === 'after_visit' ? (isAr ? 'حجز زيارة أخرى' : 'Book another visit') : (isAr ? 'حجز موعد' : 'Book an appointment')}
          </Button>
        )}
        {mode === 'recovery' && (
          <Button tone="secondary" icon={<MapPin aria-hidden="true" />} onClick={onRecordVisit}>
            {isAr ? 'زار المشروع — سجّل الزيارة' : 'They visited — record the visit'}
          </Button>
        )}
      </div>
    </FuCard>
  );
}
