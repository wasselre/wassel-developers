/**
 * Go-live readiness (Level Zero phase 5, manager only): what switching on
 * would touch — historical clients the backstop would give tasks to, overdue
 * tasks that would notify, shifts without people, closures, capture, whether
 * alk_ops_tick is scheduled, held customer messages — and the three go-live
 * switches (escalation mode, backstop, overdue notices).
 */
import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { loadReadiness, saveSwitches, type Readiness, type Switches } from '@/lib/levelZero/report';
import '../levelZero.css';

export default function LevelZeroReadiness({ isAr, onChanged }: { isAr: boolean; onChanged?: () => void }) {
  const [r, setR] = useState<Readiness | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadReadiness().then(setR).catch((e) => setError(e instanceof Error ? e.message : String(e))); }, []);
  const flip = async (s: Switches, confirmText: string | null) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setError('');
    try { setR(await saveSwitches(s)); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  if (error && !r) return <p role="alert" className="lz-banner">{error}</p>;
  if (!r) return <p role="status">{isAr ? 'جارٍ التحميل…' : 'Loading…'}</p>;
  const Row = ({ ok, title, detail }: { ok: boolean; title: string; detail: string }) => (
    <div className="lz-check">{ok ? <CheckCircle2 size={18} className="text-emerald-700 shrink-0" /> : <AlertTriangle size={18} className="text-amber-700 shrink-0" />}<span><b>{title}</b>{detail}</span></div>
  );
  const n = (v: number) => v.toLocaleString(isAr ? 'ar-SA' : 'en-GB');
  return (
    <div className="lz-scope grid gap-1" dir={isAr ? 'rtl' : 'ltr'}>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <Row ok={r.capture.enabled} title={isAr ? 'تسجيل المكالمات والرسائل' : 'Contact capture'}
        detail={r.capture.enabled ? (isAr ? `مفعّل منذ ${r.capture.since ? new Date(r.capture.since).toLocaleString('ar-SA', { timeZone: r.timezone }) : '—'}.` : `On since ${r.capture.since ? new Date(r.capture.since).toLocaleString('en-GB', { timeZone: r.timezone }) : '—'}.`)
          : (isAr ? 'متوقف: لا يُقاس شيء ولا تُنشأ مهام رد.' : 'Off: nothing is measured and no reply obligations are created.')} />
      <Row ok={r.tick.scheduled} title={isAr ? 'المؤقت كل دقيقة (alk_ops_tick)' : 'Every-minute tick (alk_ops_tick)'}
        detail={r.tick.scheduled ? (isAr ? `مجدول (${r.tick.job?.schedule ?? ''}).` : `Scheduled (${r.tick.job?.schedule ?? ''}).`)
          : r.tick.pg_cron_installed ? (isAr ? 'pg_cron مثبت لكن المهمة alk-ops-tick غير مجدولة.' : 'pg_cron is installed but no alk-ops-tick job is scheduled.')
          : (isAr ? 'غير مجدول (pg_cron غير مثبت). التصعيد والنسخ الاحتياطي لا يعملان تلقائياً.' : 'Not scheduled (pg_cron not installed). Escalation, backstop and digests do not run on their own.')} />
      <Row ok={r.shifts_without_primary === 0 && r.shifts.length > 0} title={isAr ? 'جداول العمل' : 'Working schedules'}
        detail={isAr ? `${n(r.shifts.length)} دور له جدول عمل؛ ${n(r.shifts_without_primary)} بلا شخص أساسي يحمله.${r.on_duty_now !== undefined ? ` على رأس الدوام الآن: ${n(r.on_duty_now)}.` : ''}`
          : `${n(r.shifts.length)} roles with a working schedule; ${n(r.shifts_without_primary)} without a primary person holding them.${r.on_duty_now !== undefined ? ` On duty now: ${n(r.on_duty_now)}.` : ''}`} />
      {(r.service_rules ?? []).map((sr) => (
        <Row key={sr.key} ok={sr.enabled && sr.responsible_staffed && (!sr.signal || sr.signal.clock_start !== 'salesperson_requested' || (sr.signal.configured && !!sr.signal.seen_at))}
          title={isAr ? sr.label_ar : sr.label_en}
          detail={[
            sr.enabled ? (isAr ? 'مفعّلة.' : 'On.') : (isAr ? 'متوقفة (تُطبَّق الأهداف السابقة).' : 'Off (earlier targets apply).'),
            sr.responsible_staffed ? '' : (isAr ? ' لا أحد يحمل الدور المسؤول.' : ' Nobody holds the responsible role.'),
            sr.signal && sr.signal.clock_start === 'salesperson_requested' ? (!sr.signal.configured ? (isAr ? ' إشارة «طلب موظف» غير مضبوطة: المهلة من أول رسالة.' : ' The “asks for a salesperson” signal is not set: the clock starts at the first message.')
              : !sr.signal.seen_at ? (isAr ? ' الإشارة مضبوطة ولم تصل من ManyChat بعد.' : ' The signal is set but has not arrived from ManyChat yet.') : '') : '',
          ].join('')} />
      ))}
      <Row ok title={isAr ? 'الإجازات والإغلاقات القادمة' : 'Upcoming holidays and closures'}
        detail={r.closures.length ? r.closures.map((c) => `${c.label} (${c.starts_on}${c.ends_on !== c.starts_on ? ' → ' + c.ends_on : ''})`).join(isAr ? '، ' : ', ') : (isAr ? 'لا شيء مسجل.' : 'None configured.')} />
      <Row ok={r.backstop.clients === 0} title={isAr ? 'الحماية من العملاء بلا إجراء' : 'Next-action backstop'}
        detail={isAr ? `${n(r.backstop.clients)} عميل سابق سيحصل على مهمة (${n(r.backstop.per_tick)} كل دقيقة، نحو ${n(r.backstop.minutes_to_clear)} دقيقة).` : `${n(r.backstop.clients)} historical clients would get a task (${n(r.backstop.per_tick)} per minute, about ${n(r.backstop.minutes_to_clear)} minutes).`} />
      <Row ok={r.overdue.would_notify_assignee === 0} title={isAr ? 'تنبيهات المهام المتأخرة' : 'Overdue notices'}
        detail={isAr ? `${n(r.overdue.would_notify_assignee)} مهمة ستُنبّه أصحابها و${n(r.overdue.would_escalate)} سترفع للمشرف (${n(r.overdue.assignees)} شخص؛ ${n(r.overdue.per_tick)} كحد أقصى كل دقيقة).` : `${n(r.overdue.would_notify_assignee)} tasks would notify their assignee and ${n(r.overdue.would_escalate)} would escalate (${n(r.overdue.assignees)} people; at most ${n(r.overdue.per_tick)} per minute).`} />
      <Row ok title={isAr ? 'رسائل العملاء المحجوزة' : 'Held customer messages'}
        detail={isAr ? `${n(r.held_outbox_total)} رسالة كانت ستُرسل (لا يُرسل شيء حتى يُعتمد الإرسال).` : `${n(r.held_outbox_total)} messages would have been sent (nothing is sent until sending is approved).`} />
      <div className="grid sm:grid-cols-3 gap-3 mt-3">
        <label className="grid gap-1 text-sm">{isAr ? 'إشعارات التصعيد' : 'Escalation notifications'}
          <select disabled={busy} value={r.escalation_mode} onChange={(e) => void flip({ escalation_mode: e.target.value as Readiness['escalation_mode'] },
            e.target.value === 'live' ? (isAr ? 'تفعيل إشعارات التصعيد؟ سيبدأ تنبيه الاحتياطي والمشرف والمسؤولين.' : 'Switch escalations to live? Backups, supervisors and assignees will start receiving notifications.') : null)}>
            <option value="log_only">{isAr ? 'تسجيل فقط — أسبوع القياس' : 'Log only — baseline week'}</option>
            <option value="live">{isAr ? 'مفعّلة' : 'Live'}</option>
          </select>
          <small className="opacity-70">{isAr ? `${n(r.escalations_logged)} تصعيد مسجل دون إشعار.` : `${n(r.escalations_logged)} escalations recorded without notifying.`}</small>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy} checked={r.backstop.enabled} onChange={(e) => void flip({ backstop_enabled: e.target.checked }, null)} />{isAr ? 'إنشاء مهام للعملاء بلا إجراء تالٍ' : 'Create tasks for clients without a next action'}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy} checked={r.overdue.enabled} onChange={(e) => void flip({ overdue_notify_enabled: e.target.checked }, null)} />{isAr ? 'تنبيهات المهام المتأخرة' : 'Overdue task notices'}</label>
      </div>
    </div>
  );
}
