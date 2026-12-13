/**
 * The sales PROCESSES (owner-agreed, 2026-10-10): the six journey processes a
 * client moves through and the four service processes that run alongside.
 * Settings → Workspaces → Sales → "Task types & workflows" draws one canvas
 * per process (graph.ts). Every catalog task type, milestone and sequence
 * belongs to exactly one process; processes.test.ts fails when a new one is
 * added to the catalog without being assigned here.
 */
import type { MilestoneKey, SalesProcessConfig } from './types';

export type ProcessKey =
  | 'lead_to_appointment' | 'appointment_visit' | 'after_visit' | 'reservation' | 'financing' | 'ownership_transfer'
  | 'incoming_message' | 'missed_call' | 'safety_net' | 'quality_review';

export type ProcessKind = 'journey' | 'service';

/** Where a result of this process leads into another process. */
export interface ProcessExit {
  to: ProcessKey;
  en: string;
  ar: string;
  /** catalog: an outcome or milestone task of this process creates work there;
   *  event: a record event outside the catalog (e.g. the visit being recorded);
   *  settings: a Sales timing (the backstop task types). */
  via: 'catalog' | 'event' | 'settings';
}

export interface ProcessDef {
  key: ProcessKey;
  kind: ProcessKind;
  /** 1–6 journey, 7–10 service. */
  order: number;
  name_en: string;
  name_ar: string;
  purpose_en: string;
  purpose_ar: string;
  trigger_en: string;
  trigger_ar: string;
  /** The milestone that starts the process (its trigger node), when there is one. */
  trigger_milestone?: MilestoneKey;
  task_types: string[];
  milestones: MilestoneKey[];
  sequences: string[];
  exits: ProcessExit[];
}

export const PROCESSES: readonly ProcessDef[] = [
  {
    key: 'lead_to_appointment', kind: 'journey', order: 1,
    name_en: 'Lead to appointment', name_ar: 'من العميل الجديد إلى الموعد',
    purpose_en: 'Reach every new lead, qualify them and book a visit.',
    purpose_ar: 'الوصول لكل عميل جديد وتأهيله وحجز زيارة.',
    trigger_en: 'A new lead arrives (WhatsApp, call or ad)', trigger_ar: 'وصول عميل جديد (واتساب أو مكالمة أو إعلان)',
    task_types: ['appointment_booking_call', 'evening_intro_call', 'whatsapp_follow_up'],
    milestones: ['customer_reply'],
    sequences: ['unknown_interest', 'interested_silent', 'assistant_follow_up'],
    exits: [{ to: 'appointment_visit', via: 'catalog', en: 'Appointment booked', ar: 'تم حجز موعد' }],
  },
  {
    key: 'appointment_visit', kind: 'journey', order: 2,
    name_en: 'Appointment & visit', name_ar: 'الموعد والزيارة',
    purpose_en: 'Make sure the client comes to the visit, or rebook.',
    purpose_ar: 'التأكد من حضور العميل للزيارة أو إعادة الحجز.',
    trigger_en: 'An appointment is booked (or moved)', trigger_ar: 'حجز موعد (أو تغييره)',
    trigger_milestone: 'appointment_booked',
    task_types: ['appointment_confirmation_call', 'appointment_reminder', 'same_day_appointment_confirmation', 'no_show_recovery_call'],
    milestones: ['appointment_booked', 'appointment_no_show', 'appointment_cancelled'],
    sequences: [],
    exits: [
      { to: 'after_visit', via: 'event', en: 'Visit recorded', ar: 'تسجيل الزيارة' },
      { to: 'lead_to_appointment', via: 'catalog', en: 'Cancelled — rebook', ar: 'إلغاء — إعادة حجز' },
    ],
  },
  {
    key: 'after_visit', kind: 'journey', order: 3,
    name_en: 'After the visit', name_ar: 'ما بعد الزيارة',
    purpose_en: 'Turn the visit into a decision: reservation, more follow-up or a clear no.',
    purpose_ar: 'تحويل الزيارة إلى قرار: حجز أو متابعة أو رفض واضح.',
    trigger_en: 'A visit is recorded (walk-ins too)', trigger_ar: 'تسجيل زيارة (ومنها الزيارات بدون موعد)',
    trigger_milestone: 'visit_recorded',
    task_types: ['follow_up_call_after_visit'],
    milestones: ['visit_recorded'],
    sequences: [],
    exits: [
      { to: 'reservation', via: 'catalog', en: 'Requested a reservation', ar: 'طلب حجز' },
      { to: 'lead_to_appointment', via: 'catalog', en: 'WhatsApp follow-up or another visit', ar: 'متابعة واتساب أو زيارة أخرى' },
      { to: 'appointment_visit', via: 'catalog', en: 'Another visit booked', ar: 'تم حجز زيارة أخرى' },
    ],
  },
  {
    key: 'reservation', kind: 'journey', order: 4,
    name_en: 'Reservation', name_ar: 'الحجز',
    purpose_en: 'Collect the signed form and payment evidence and confirm the reservation; follow up a cancelled or expired one.',
    purpose_ar: 'جمع النموذج الموقّع وإثبات الدفع وتأكيد الحجز، ومتابعة الحجز الملغي أو المنتهي.',
    trigger_en: 'A reservation is requested (draft)', trigger_ar: 'طلب حجز (مسودة)',
    trigger_milestone: 'reservation_created',
    // A cancelled or expired reservation stays here (owner decision,
    // 2026-10-10): status «حجز ملغي» / «حجز منتهي» and a follow-up call the
    // next day — never back to the after-visit call.
    task_types: ['reservation_document_follow_up', 'cancelled_reservation_follow_up', 'instalment_collection_follow_up'],
    milestones: ['reservation_created', 'reservation_sent', 'reservation_confirmed', 'reservation_closed'],
    sequences: [],
    exits: [
      { to: 'financing', via: 'catalog', en: 'Confirmed, with financing', ar: 'تأكيد مع تمويل' },
      { to: 'ownership_transfer', via: 'catalog', en: 'Confirmed, cash', ar: 'تأكيد نقدي' },
      { to: 'lead_to_appointment', via: 'catalog', en: 'Cancelled — interested later (WhatsApp follow-up)', ar: 'ملغي — مهتم لاحقاً (متابعة واتساب)' },
    ],
  },
  {
    key: 'financing', kind: 'journey', order: 5,
    name_en: 'Financing', name_ar: 'التمويل',
    purpose_en: 'A checkpoint after every bank status until the financing completes.',
    purpose_ar: 'نقطة متابعة بعد كل حالة بنكية حتى اكتمال التمويل.',
    trigger_en: 'Financing starts or its status changes', trigger_ar: 'بدء التمويل أو تغيّر حالته',
    trigger_milestone: 'financing_started',
    task_types: ['financing_follow_up'],
    milestones: ['financing_started', 'financing_completed'],
    sequences: [],
    exits: [
      { to: 'ownership_transfer', via: 'catalog', en: 'Completed, or switched to cash', ar: 'اكتمل التمويل أو تحوّل للنقد' },
      { to: 'reservation', via: 'catalog', en: 'Cancel the purchase (cancel and refund the reservation)', ar: 'إلغاء الشراء (إلغاء الحجز والاسترداد)' },
    ],
  },
  {
    key: 'ownership_transfer', kind: 'journey', order: 6,
    name_en: 'Ownership transfer & closing', name_ar: 'الإفراغ والإغلاق',
    purpose_en: 'Complete the title transfer and record the sale.',
    purpose_ar: 'إتمام نقل الملكية وتسجيل البيع.',
    trigger_en: 'Financing completed, transfer started or a cash reservation confirmed', trigger_ar: 'اكتمال التمويل أو بدء الإفراغ أو تأكيد حجز نقدي',
    trigger_milestone: 'transfer_started',
    task_types: ['ownership_transfer_follow_up'],
    milestones: ['transfer_started', 'transfer_completed'],
    sequences: [],
    exits: [],
  },
  {
    key: 'incoming_message', kind: 'service', order: 7,
    name_en: 'Incoming message response', name_ar: 'الرد على الرسائل الواردة',
    purpose_en: 'Every customer message gets a responsible person and a reply deadline.',
    purpose_ar: 'كل رسالة من عميل لها مسؤول ومهلة للرد.',
    trigger_en: 'A customer writes on any connected number', trigger_ar: 'رسالة من عميل على أي رقم مرتبط',
    task_types: ['promised_answer', 'sales_request', 'maintenance_request'],
    milestones: [],
    sequences: [],
    exits: [{ to: 'lead_to_appointment', via: 'catalog', en: 'Sales request unanswered → WhatsApp follow-up', ar: 'لم يرد على طلب المبيعات ← متابعة واتساب' }],
  },
  {
    key: 'missed_call', kind: 'service', order: 8,
    name_en: 'Incoming and missed calls', name_ar: 'المكالمات الواردة والفائتة',
    purpose_en: 'Every incoming call gets a recorded result; every missed call is called back within the deadline.',
    purpose_ar: 'لكل مكالمة واردة نتيجة مسجلة، ومعاودة الاتصال بكل مكالمة فائتة خلال المهلة.',
    trigger_en: 'An inbound call arrives or is missed', trigger_ar: 'ورود مكالمة أو فواتها',
    task_types: ['register_call_result', 'missed_call_callback'],
    milestones: [],
    sequences: [],
    exits: [
      { to: 'lead_to_appointment', via: 'catalog', en: 'Interested caller, or no answer → WhatsApp follow-up', ar: 'متصل مهتم، أو لا رد ← متابعة واتساب' },
      { to: 'appointment_visit', via: 'catalog', en: 'Interested caller booked a visit', ar: 'متصل مهتم حجز زيارة' },
    ],
  },
  {
    key: 'safety_net', kind: 'service', order: 9,
    name_en: 'Safety net', name_ar: 'شبكة الأمان',
    purpose_en: 'No active client is left without a next action; overdue work is escalated.',
    purpose_ar: 'لا يبقى عميل نشط بلا إجراء تالٍ، وتُصعَّد المهام المتأخرة.',
    trigger_en: 'Every minute (system timer)', trigger_ar: 'كل دقيقة (مؤقت النظام)',
    task_types: [],
    milestones: [],
    sequences: [],
    exits: [
      { to: 'lead_to_appointment', via: 'settings', en: 'Backstop task', ar: 'مهمة الاحتياط' },
      { to: 'appointment_visit', via: 'settings', en: 'Backstop after a no-show', ar: 'الاحتياط بعد عدم الحضور' },
    ],
  },
  {
    key: 'quality_review', kind: 'service', order: 10,
    name_en: 'Quality review', name_ar: 'مراجعة الجودة',
    purpose_en: 'A weekly sample of calls and conversations is reviewed and acknowledged.',
    purpose_ar: 'عينة أسبوعية من المكالمات والمحادثات تُراجَع ويطّلع عليها الموظف.',
    trigger_en: 'Every week on the review day', trigger_ar: 'أسبوعياً في يوم المراجعة',
    task_types: ['quality_review'],
    milestones: [],
    sequences: [],
    exits: [],
  },
];

export const JOURNEY_PROCESSES = PROCESSES.filter((p) => p.kind === 'journey');
export const SERVICE_PROCESSES = PROCESSES.filter((p) => p.kind === 'service');

export function getProcess(key: string | null | undefined): ProcessDef | undefined {
  return PROCESSES.find((p) => p.key === key);
}

export const processName = (p: ProcessDef | undefined, isAr: boolean) => (p ? (isAr ? p.name_ar : p.name_en) : '');

/** The process a task type belongs to (registry only). */
export function processOfTaskType(type: string | null | undefined): ProcessKey | null {
  return PROCESSES.find((p) => p.task_types.includes(String(type)))?.key ?? null;
}

export function processOfMilestone(key: string | null | undefined): ProcessKey | null {
  return PROCESSES.find((p) => (p.milestones as string[]).includes(String(key)))?.key ?? null;
}

/** A sequence's process: the registry, else the process of the first task
 *  whose outcome starts it (sequences added in the app follow their starter). */
export function processOfSequence(key: string | null | undefined, catalog?: SalesProcessConfig): ProcessKey | null {
  const listed = PROCESSES.find((p) => p.sequences.includes(String(key)))?.key;
  if (listed) return listed;
  if (!catalog || !key) return null;
  for (const t of catalog.followup_types) {
    for (const o of [...t.allowed_outcomes, ...(t.system_outcomes ?? [])]) {
      const actions = [o.next_action_preview, o.on_max_attempts?.next_action, ...(o.next_action_preview?.variants ?? []), ...(o.on_max_attempts?.next_action?.variants ?? [])];
      if (actions.some((a) => a?.kind === 'start_sequence' && a.sequence === key)) return processOfTaskType(t.type);
    }
  }
  return null;
}

/** Catalog items that belong to no process (shown as a problem: they are only
 *  editable in the list view until they are assigned in processes.ts). */
export function unassignedCatalogItems(catalog: SalesProcessConfig): { types: string[]; milestones: string[]; sequences: string[] } {
  return {
    types: catalog.followup_types.map((t) => t.type).filter((t) => !processOfTaskType(t)),
    milestones: Object.keys(catalog.milestones ?? {}).filter((m) => !processOfMilestone(m)),
    sequences: Object.keys(catalog.sequences ?? {}).filter((s) => !processOfSequence(s, catalog)),
  };
}
