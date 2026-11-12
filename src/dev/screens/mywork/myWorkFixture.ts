import { SEED_MODELS } from '@/data/seedModels';
import type { GrantScope, MyAccess, MyDuty } from '@/lib/access/types';
import type { MyReview } from '@/lib/levelZero/report';
import type { Obligation, ResponseBoard } from '@/lib/levelZero/responses';
import type { AppRecord, Profile, User } from '@/types';

/**
 * Synthetic data for My Work («عملي») on the design standard: labelled sample people, clients, follow-ups,
 * appointments, waiting messages, a duty and a quality review. No real contacts, no credentials. Shared by the dev
 * preview (design-standard-mywork-preview.html) and the screen's tests.
 */
export type WorkRole = 'agent' | 'manager';
export type WorkFixtureStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const WORK_AGENT_ID = id(1);
export const WORK_REP_ID = id(2);
export const WORK_MANAGER_ID = id(9);
/** The first late call task of the agent's calls lane, and the hot new lead. */
export const WORK_LATE_TASK_ID = id(30_001);
export const WORK_HOT_TASK_ID = id(30_100);
export const WORK_REGISTER_TASK_ID = id(31_000);
/** How many call tasks the agent's calls lane holds (late + today), beyond the first 50. */
export const WORK_CALL_TASKS = 58;

function access(role: WorkRole, status: WorkFixtureStatus): MyAccess {
  const permissions: Record<string, GrantScope> = status === 'no-access'
    ? {}
    : role === 'manager'
      ? { 'followups.view': 'all', 'clients.view': 'all', 'workspace.reports.view': 'all' }
      : { 'followups.view': 'own', 'clients.view': 'own' };
  return {
    user_id: role === 'manager' ? WORK_MANAGER_ID : WORK_AGENT_ID,
    is_owner: false,
    kinds: [],
    model_grants: [
      { model: 'clients', kind: 'sales', view: 'clients.view', edit: 'clients.edit', delete: 'clients.delete', hidden: false, guarded: {} },
      { model: 'followups', kind: 'sales', view: 'followups.view', edit: 'followups.edit', delete: 'followups.delete', hidden: false, guarded: {} },
    ],
    workspaces: [{ id: id(30), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions }],
  };
}

export function buildWorkFixture({ role = 'agent', status = 'ready', now = Date.now() }: {
  role?: WorkRole;
  status?: WorkFixtureStatus;
  now?: number;
} = {}) {
  const models = structuredClone(SEED_MODELS);
  const model = (name: string) => models.find((m) => m.name === name)!;
  const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
  const iso = (ms: number) => new Date(ms).toISOString();
  /** Days from now at a Riyadh hour (UTC+3). */
  const at = (days: number, hour = 10, minute = 30) => {
    const day = new Date(now + 3 * 3_600_000 + days * 86_400_000);
    return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour - 3, minute)).toISOString();
  };
  const stamp = at(-120);
  const row = (name: string, n: number, data: Record<string, unknown>, created = at(-40)) => {
    const record = { id: id(n), model_id: model(name).id, data, created_at: created, updated_at: at(-1), version: 1 } as AppRecord;
    records[record.model_id]!.push(record);
    return record;
  };
  const client = (n: number, name: string, owner = WORK_AGENT_ID, extra: Record<string, unknown> = {}, created = at(-40)) => row('clients', n, {
    client_name: name,
    phone_number: `+9665${String(n).padStart(8, '0')}`,
    client_owner: owner,
    client_stage: 'مهتم',
    ...extra,
  }, created);
  const followup = (n: number, data: Record<string, unknown>, created = at(-5)) => row('followups', n, {
    followup_status: 'open',
    sales_rep: WORK_AGENT_ID,
    ...data,
  }, created);

  const obligations: Obligation[] = [];
  if (status !== 'empty') {
    // The calls section: an answered call to record, a client who called about a task, a missed call to return.
    followup(31_000, { followup_type: ['register_call_result'], caller_phone: '+966500000777', client_name: '+966500000777', scheduled_datetime: iso(now - 20 * 60_000) }, iso(now - 20 * 60_000));
    const calledBack = client(1_001, 'عميل تجريبي اتصل');
    followup(31_001, { client_id: calledBack.id, followup_type: ['appointment_booking_call'], client_called_at: iso(now - 15 * 60_000), scheduled_datetime: at(0, 9) });
    const missed = client(1_002, 'عميل تجريبي فائت');
    followup(31_002, { client_id: missed.id, followup_type: ['missed_call_callback'], missed_call_id: id(90_001), scheduled_datetime: at(-1, 16) });

    // Tier 1: a brand-new lead in the hot window, a new client's first call, and an old campaign lead who replied.
    const hot = client(1_100, 'عميل تجريبي جديد', WORK_AGENT_ID, { client_stage: 'جديد' }, iso(now - 10 * 60_000));
    followup(30_100, { client_id: hot.id, followup_type: ['appointment_booking_call'], scheduled_datetime: iso(now - 2 * 60_000), call_list_badge: 'مهتمين مشروع تجريبي' }, iso(now - 2 * 60_000));
    const fresh = client(1_101, 'عميل تجريبي من أمس', WORK_AGENT_ID, { client_stage: 'جديد' }, at(-1, 9));
    followup(30_101, { client_id: fresh.id, followup_type: ['appointment_booking_call'], scheduled_datetime: at(0, 9) }, at(-1, 9));
    const campaign = client(1_102, 'عميل تجريبي قديم رد');
    followup(30_102, { client_id: campaign.id, followup_type: ['appointment_booking_call'], campaign_day: at(0).slice(0, 10), campaign_replied_at: iso(now - 30 * 60_000), scheduled_datetime: at(0, 8), followup_number: 3 });

    // The calls lane: late call tasks first, then today's — more than 50 so the lane loads more.
    const types = ['appointment_booking_call', 'appointment_confirmation_call', 'follow_up_call_after_visit', 'no_show_recovery_call'];
    for (let index = 0; index < WORK_CALL_TASKS; index += 1) {
      const c = client(2_000 + index, `عميل تجريبي ${index + 1}`);
      const late = index < 14;
      followup(30_001 + index, {
        client_id: c.id,
        followup_type: [types[index % types.length]],
        scheduled_datetime: late ? at(-1 - (index % 3), 11 + (index % 5)) : at(0, 12 + (index % 9)),
        followup_number: 2,
        previous_followup_id: id(39_000 + index),
        ...(index === 1 ? { priority: 'urgent' } : {}),
        ...(index === 2 ? { initial_contact_satisfied: true } : {}),
        ...(index === 16 ? { next_action_rule: 'catalog:appointment_booking_call.recontact_later' } : {}),
        ...(index === 17 ? { priority: 'high' } : {}),
      });
    }

    // The WhatsApp lane: a reply waiting for us, a client who wrote first, a message to send, one waiting for the client.
    const replied = client(3_001, 'عميل تجريبي رد');
    followup(32_001, { client_id: replied.id, followup_type: ['whatsapp_follow_up'], whatsapp_state: 'replied', scheduled_datetime: at(1), next_action_rule: 'catalog:appointment_booking_call.interested' });
    const wrote = client(3_002, 'عميل تجريبي كتب');
    followup(32_002, { client_id: wrote.id, followup_type: ['whatsapp_follow_up'], client_messaged_at: iso(now - 40 * 60_000), scheduled_datetime: at(2) });
    const toSend = client(3_003, 'عميل تجريبي رسالة');
    followup(32_003, { client_id: toSend.id, followup_type: ['whatsapp_follow_up'], scheduled_datetime: at(-1, 13), next_action_rule: 'catalog:appointment_booking_call.no_response' });
    const parked = client(3_004, 'عميل تجريبي بانتظاره');
    followup(32_004, { client_id: parked.id, followup_type: ['whatsapp_follow_up'], whatsapp_state: 'message_sent_waiting_response', scheduled_datetime: at(1, 15) });
    followup(32_005, { client_name: 'رقم تجريبي بلا عميل', client_phone: '+966500000888', followup_type: ['whatsapp_follow_up'], scheduled_datetime: at(0, 14) });

    // Another rep's work, for the manager's team view.
    const other = client(4_001, 'عميل تجريبي لدى زميل', WORK_REP_ID);
    followup(33_001, { client_id: other.id, followup_type: ['appointment_booking_call'], sales_rep: WORK_REP_ID, scheduled_datetime: at(-2, 10) });

    // History and coming work, for «كل المتابعات».
    for (let index = 0; index < 12; index += 1) {
      const c = client(5_000 + index, `عميل تجريبي سابق ${index + 1}`);
      followup(34_000 + index, {
        client_id: c.id,
        followup_type: [types[index % types.length]],
        followup_status: index % 5 === 4 ? 'cancelled' : 'completed',
        call_result: index % 3 === 0 ? 'no_answer' : index % 3 === 1 ? 'interested' : 'appointment_booked',
        actual_datetime: at(-3 - index, 11),
        scheduled_datetime: at(-3 - index, 10),
        outcome_notes: index === 0 ? 'سأل عن الدفعة الأولى وطلب الاتصال مساءً.' : undefined,
      });
      if (index < 4) followup(35_000 + index, { client_id: c.id, followup_type: ['appointment_confirmation_call'], scheduled_datetime: at(3 + index, 11) });
    }

    // Appointments.
    for (let index = 0; index < 3; index += 1) {
      const c = client(6_000 + index, `عميل تجريبي زيارة ${index + 1}`);
      row('appointments', 36_000 + index, { client_id: c.id, client_name: c.data.client_name, sales_rep: WORK_AGENT_ID, appointment_date: at(index + 1, 16, 30), appointment_status: 'scheduled' });
    }

    const obligation = (n: number, data: Partial<Obligation>): Obligation => ({
      id: id(n), channel: 'whatsapp', company_number: '+966500000100', customer_phone: '+966500000200', client_id: null, client_name: null,
      client_stage: null, owner_user_id: WORK_AGENT_ID, first_arrival_at: iso(now - 20 * 60_000), last_arrival_at: iso(now - 10 * 60_000),
      due_at: iso(now + 30 * 60_000), status: 'open', coverage: 'sales', outside_hours: false, assigned_user_id: WORK_AGENT_ID,
      backup_user_id: null, messages: 1, preview: null, chat_record_id: null, exception: null, mine: true, ...data,
    });
    obligations.push(
      obligation(37_001, { client_id: replied.id, client_name: 'عميل تجريبي رد', customer_phone: String(replied.data.phone_number), due_at: iso(now - 12 * 60_000), status: 'late_open', messages: 3, preview: 'هل الوحدة ما زالت متاحة؟' }),
      obligation(37_002, { client_id: wrote.id, client_name: 'عميل تجريبي كتب', customer_phone: String(wrote.data.phone_number), due_at: iso(now + 90_000), preview: 'أريد موعد زيارة يوم السبت', outside_hours: true }),
      obligation(37_003, { customer_phone: '+966500000300', due_at: iso(now + 25 * 60_000), exception: 'no_client', preview: 'السلام عليكم', coverage: 'customer_service' }),
    );
  }

  const finalModels = status === 'failed' ? models.filter((m) => m.name !== 'followups') : models;
  const users = [
    { id: WORK_AGENT_ID, name_ar: 'مستشار تجريبي 1', name_en: 'Sample rep 1' },
    { id: WORK_REP_ID, name_ar: 'مستشار تجريبي 2', name_en: 'Sample rep 2' },
    { id: WORK_MANAGER_ID, name_ar: 'مدير تجريبي', name_en: 'Sample manager' },
  ].map((user) => ({ ...user, email: `${user.id.slice(-2)}@example.invalid`, profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
  const profile = { id: id(10), label_ar: 'عضو فريق', label_en: 'Team member', is_admin: false, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp } as Profile;

  const board: ResponseBoard = {
    now: iso(now), timezone: 'Asia/Riyadh', is_manager: role === 'manager', capture_enabled: status !== 'empty',
    targets: { message_response_minutes: 15, missed_call_callback_minutes: 30 },
    obligations, late_today: [], missed_callbacks: [], health: [],
  };
  const duty: MyDuty = {
    now: iso(now), timezone: 'Asia/Riyadh', duties: ['whatsapp_replies', 'inbound_calls', 'own_followups'], on_duty: true,
    until: at(0, 22, 0), covering_for: null, next_at: null, next_duties: [],
  };
  const reviews: MyReview[] = status === 'empty' ? [] : [{
    id: id(38_001), reviewed_at: at(-1), subject_kind: 'call', client_id: null, client_name: 'عميل تجريبي 3',
    scores: { identified_self_company: 'pass', answered_question: 'fail', accurate_information: 'pass', clear_next_step: 'fail', accurate_record: 'pass' },
    corrections: 'اذكر الخطوة التالية بوضوح قبل إنهاء المكالمة.', status: 'open', acknowledged_at: null,
    reviewer: { id: WORK_MANAGER_ID, en: 'Sample manager', ar: 'مدير تجريبي' },
  }];

  return {
    models: finalModels,
    records,
    users,
    profiles: [profile],
    currentUserId: role === 'manager' ? WORK_MANAGER_ID : WORK_AGENT_ID,
    initialized: status !== 'loading',
    access: access(role, status),
    board,
    duty,
    reviews,
    policy: { hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 3, after_visit_attempt_cap: 3, no_show_hours: 2, unknown_project: 'any_available' as const, cancelled_tasks_count: false },
  };
}
