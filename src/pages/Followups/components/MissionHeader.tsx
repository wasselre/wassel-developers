import { MapPin, CalendarPlus, User } from 'lucide-react';
import type { FollowUpTypeConfig } from '@/lib/salesProcess';
import { useAppStore } from '@/stores/appStore';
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
  /** «عرض العميل»: the client's file in a pop-up, one tap from every task (BW-4). */
  onViewClient?: () => void;
}

/**
 * Who the task is about: the client's name, or a number that is not a client yet (a missed or incoming call), or
 * «عميل». The shell's breadcrumb ends with it (DB-UI-2).
 */
export function missionClientName(client: Record<string, unknown> | null, draft: Record<string, unknown>, isAr: boolean): { name: string; isNumber: boolean } {
  const callerPhone = typeof draft.caller_phone === 'string' && draft.caller_phone ? formatPhone(draft.caller_phone) : '';
  const name = (client?.client_name as string) ?? (draft.client_name as string) ?? (callerPhone || (isAr ? 'عميل' : 'Client'));
  return { name, isNumber: Boolean(callerPhone) && name === callerPhone };
}

/** The task's job in words: its type («مكالمة متابعة»), or «متابعة». */
export function missionTaskName(typeConfig: FollowUpTypeConfig | undefined, typeKeyRaw: string | null, isAr: boolean): string {
  return typeConfig ? (isAr ? typeConfig.label_ar : typeConfig.label_en) : (typeKeyRaw ?? (isAr ? 'متابعة' : 'Follow-up'));
}

/**
 * The top of the task (SPEC L2.1): the h1 names the job and who it is about («مكالمة متابعة · العميل», DB-BW-3), the
 * goal under it, then where the client stands and when the task is due, with how late it is in words (P11.2).
 */
export default function MissionHeader({ typeConfig, typeKeyRaw, client, draft, attemptNumber, onRecordVisit, onBookAppointment, readOnly = false, showActions = true, onViewClient }: MissionHeaderProps) {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  const narrow = useNarrowScreen();

  const title = missionTaskName(typeConfig, typeKeyRaw, isAr);
  const objective = typeConfig ? (isAr ? typeConfig.objective_ar : typeConfig.objective_en) : '';
  // A number that is not a client yet is named by its number (a missed or incoming call).
  const { name: clientName, isNumber } = missionClientName(client, draft, isAr);
  const clientPhone = (client?.phone_number as string) ?? (draft.client_phone as string) ?? '';
  // UI-FU-3: a saved choice is shown by its option's label in the person's language.
  const models = useAppStore((s) => s.models);
  const optionLabel = (modelName: string, slug: string, value: unknown) => {
    if (typeof value !== 'string' || !value) return '';
    const field = models.find((m) => m.name === modelName)?.schema.sections.flatMap((section) => section.fields).find((f) => f.name === slug);
    const option = field?.options?.find((o) => o.value === value);
    return option ? (isAr ? option.label_ar : option.label_en) || value : value;
  };
  const stage = optionLabel('clients', 'client_stage', client?.client_stage);
  const status = optionLabel('clients', 'client_status', client?.client_status);
  const priority = optionLabel('followups', 'priority', draft.priority);
  const due = fuWhen(draft.scheduled_datetime, lang);
  const late = draft.followup_status !== 'completed' ? fuLate(draft.scheduled_datetime, lang) : '';
  const callPhone = typeof draft.call_phone === 'string' && draft.call_phone && draft.call_phone !== clientPhone ? draft.call_phone : '';

  const subtitle = objective ? <>{isAr ? 'الهدف: ' : 'Goal: '}{objective}</> : undefined;

  return (
    <div className="fu-stack" data-mission>
      {/* UI-FU-2: a number as the title keeps its groups in order inside the right-to-left heading. */}
      <PageTop title={<>{title} · {isNumber ? <Num>{clientName}</Num> : clientName}</>} subtitle={subtitle} phone={narrow} />
      {onViewClient && (
        <div><Button tone="quiet" icon={<User aria-hidden="true" />} aria-haspopup="dialog" onClick={onViewClient}>{isAr ? 'عرض العميل' : 'View Client'}</Button></div>
      )}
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
