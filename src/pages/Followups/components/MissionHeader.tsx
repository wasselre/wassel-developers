import { MapPin, CalendarPlus } from 'lucide-react';
import type { FollowUpTypeConfig } from '@/lib/salesProcess';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { fuLate, fuWhen } from '../standard';

interface MissionHeaderProps {
  typeConfig: FollowUpTypeConfig | undefined;
  typeKeyRaw: string | null;
  client: Record<string, unknown> | null;
  draft: Record<string, unknown>;
  attemptNumber: number | null;
  /** Record a client-reported visit (opens the minimal visit form). */
  onRecordVisit: () => void;
  /** Book a visit appointment (opens the appointment form). */
  onBookAppointment: () => void;
  readOnly?: boolean;
  showActions?: boolean;
}

/**
 * The top of the task (SPEC L2.1): who it is about (the h1), the task and its goal on one line, then where the
 * client stands and when the task is due, with how late it is in words (P11.2).
 */
export default function MissionHeader({ typeConfig, typeKeyRaw, client, draft, attemptNumber, onRecordVisit, onBookAppointment, readOnly = false, showActions = true }: MissionHeaderProps) {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const narrow = useNarrowScreen();

  const title = typeConfig ? (isAr ? typeConfig.label_ar : typeConfig.label_en) : (typeKeyRaw ?? (isAr ? 'متابعة' : 'Follow-up'));
  const objective = typeConfig ? (isAr ? typeConfig.objective_ar : typeConfig.objective_en) : '';
  // A number that is not a client yet is named by its number (a missed or incoming call).
  const callerPhone = typeof draft.caller_phone === 'string' && draft.caller_phone ? formatPhone(draft.caller_phone) : '';
  const clientName = (client?.client_name as string) ?? (draft.client_name as string) ?? (callerPhone || (isAr ? 'عميل' : 'Client'));
  const clientPhone = (client?.phone_number as string) ?? (draft.client_phone as string) ?? '';
  const stage = (client?.client_stage as string) ?? '';
  const status = (client?.client_status as string) ?? '';
  const priority = (draft.priority as string) ?? '';
  const due = fuWhen(draft.scheduled_datetime, lang);
  const late = draft.followup_status !== 'completed' ? fuLate(draft.scheduled_datetime, lang) : '';
  const callPhone = typeof draft.call_phone === 'string' && draft.call_phone && draft.call_phone !== clientPhone ? draft.call_phone : '';

  const subtitle = <>{title}{objective && <> · {isAr ? 'الهدف: ' : 'Goal: '}{objective}</>}</>;

  return (
    <div className="fu-stack" data-mission>
      <PageTop title={clientName} subtitle={subtitle} phone={narrow} />
      {(clientPhone || callPhone || (typeof draft.call_list_badge === 'string' && draft.call_list_badge)) && (
        <div className="fu-stack">
          {clientPhone && <p className="fu-text"><Num>{formatPhone(clientPhone)}</Num></p>}
          {callPhone && (
            <p className="fu-text fu-strong">
              {isAr ? 'اتصل على الرقم المسجّل: ' : 'Call the registered number: '}<Num>{formatPhone(callPhone.replace(/^966/, '0'))}</Num>
            </p>
          )}
        </div>
      )}
      <div className="fu-chips">
        {typeof draft.call_list_badge === 'string' && draft.call_list_badge && <StatusChip tone="sand">{draft.call_list_badge}</StatusChip>}
        {stage && <StatusChip tone="sand">{isAr ? 'المرحلة: ' : 'Stage: '}{stage}</StatusChip>}
        {status && <StatusChip tone="quiet">{isAr ? 'الحالة: ' : 'Status: '}{status}</StatusChip>}
        {priority && <StatusChip tone="quiet">{isAr ? 'الأولوية: ' : 'Priority: '}{priority}</StatusChip>}
        {attemptNumber != null && <StatusChip tone="quiet">{isAr ? 'المحاولة ' : 'Attempt '}<Num>{attemptNumber}</Num></StatusChip>}
      </div>
      {due && (
        <p className="fu-text" data-due>
          <span className="fu-meta">{isAr ? 'تاريخ الاستحقاق: ' : 'Due: '}</span>
          <Num>{due}</Num>
          {late && <> <StatusChip tone="danger">{late}</StatusChip></>}
        </p>
      )}
      {/* Rep actions on every step (record a client-reported visit, or book a visit appointment). */}
      {showActions && (
        <div className="fu-row">
          <Button tone="secondary" icon={<MapPin aria-hidden="true" />} disabledReason={readOnly ? (isAr ? 'هذه المتابعة للعرض فقط.' : 'This follow-up is read-only.') : undefined} onClick={onRecordVisit}>
            {isAr ? 'تسجيل زيارة' : 'Record a visit'}
          </Button>
          <Button tone="secondary" icon={<CalendarPlus aria-hidden="true" />} disabledReason={readOnly ? (isAr ? 'هذه المتابعة للعرض فقط.' : 'This follow-up is read-only.') : undefined} onClick={onBookAppointment}>
            {isAr ? 'حجز موعد' : 'Book an appointment'}
          </Button>
        </div>
      )}
    </div>
  );
}
