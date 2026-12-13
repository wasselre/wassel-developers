import { SEED_MODELS } from '@/data/seedModels';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { AppRecord, Profile, User } from '@/types';
import { toDateValue } from '@/components/ui/standard/dates';

/**
 * Synthetic data for the client page (Client 360) preview and its rendered check. Labelled sample people and clients
 * only: no real contacts, no credentials. Modelled on src/dev/designStandardScreensFixture.ts.
 */
export type ClientPageStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';
/** edit: own clients; view: view only; team: views every client but edits only their own (BW-FS-2). */
export type ClientPageAccess = 'edit' | 'view' | 'team' | 'manager';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const CLIENT_PAGE_REP_ID = id(1);
/** A call that is two hours late, with preferences and two options sent. */
export const CLIENT_LATE_CALL = id(201);
/** A new client: no next step, no preferences, nothing sent. */
export const CLIENT_NO_NEXT = id(202);
/** A WhatsApp follow-up due tomorrow, and no mobile number saved. */
export const CLIENT_WHATSAPP = id(203);
/** A client the call result retired (supplier), with its original reason and time. */
export const CLIENT_RETIRED = id(204);
/** A colleague's client due for a visit: seen with view on all clients, editable only by its own rep (BW-FS-2). */
export const CLIENT_COLLEAGUE = id(205);
/** A lost client who still wants to buy: refused the price twice, the second time with other words. */
export const CLIENT_WANTS = id(206);
/** The same, stopped by a financing problem. */
export const CLIENT_FINANCING = id(207);
/** A client nobody has (the empty state: not found). */
export const CLIENT_MISSING = id(299);

function access(status: ClientPageStatus, level: ClientPageAccess): MyAccess {
  const permissions: Record<string, GrantScope> = status === 'no-access' ? {}
    : level === 'view' ? { 'clients.view': 'own' }
      : level === 'manager' ? { 'clients.view': 'all', 'clients.edit': 'all', 'clients.reassign': 'all' }
      : level === 'team' ? { 'clients.view': 'all', 'clients.edit': 'own' }
        : { 'clients.view': 'own', 'clients.edit': 'own' };
  return {
    user_id: CLIENT_PAGE_REP_ID,
    is_owner: false,
    kinds: [],
    // Visits follow the clients keys, as app_model_grants seeds them (BW-SI1-3: «تسجيل زيارة» from the client's tools).
    model_grants: ['clients', 'visits'].map((model) => ({ model, kind: 'sales' as const, view: 'clients.view', edit: 'clients.edit', delete: 'clients.delete', hidden: false, guarded: {} })),
    workspaces: [{ id: id(30), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions }],
  };
}

/** The server's answers for «تغيير المسؤول» (app_sales_owner_move_*), for the sample client with the late call. */
export function ownerMoveAnswers(many = false, now = Date.now()) {
  const day = (n: number) => new Date(now + n * 86_400_000).toISOString();
  const rep = CLIENT_PAGE_REP_ID, nora = id(902), yusuf = id(903), away = id(904);
  const people = [
    { user_id: rep, name_ar: 'مستشار تجريبي', name_en: 'Sample rep', open_tasks: 9, away_until: null },
    { user_id: nora, name_ar: 'نورة · موظفة تجريبية', name_en: 'Nora (sample)', open_tasks: 4, away_until: null },
    { user_id: yusuf, name_ar: 'يوسف · موظف تجريبي', name_en: 'Yusuf (sample)', open_tasks: 11, away_until: null },
    { user_id: away, name_ar: 'سلمى · موظفة تجريبية', name_en: 'Salma (sample)', open_tasks: 1, away_until: day(5) },
    ...(many ? Array.from({ length: 9 }, (_, i) => ({ user_id: id(910 + i), name_ar: `موظف تجريبي ${i + 1}`, name_en: `Sample employee ${i + 1}`, open_tasks: i * 3, away_until: null })) : []),
  ];
  const summary = (client: string, to: string | null) => ({
    at: day(0), load: {}, people: Object.fromEntries(people.map((x) => [x.user_id, { name_ar: x.name_ar, name_en: x.name_en }])),
    clients: [{
      client_id: client, client_name: 'سارة · عميلة تجريبية', from: rep, to, retired: false, stamp: 'sample',
      tasks: [{ id: id(301), due: day(-1), late: true, first_call: false }, { id: id(311), due: day(2), late: false, first_call: false }, { id: id(312), due: day(6), late: false, first_call: false }],
      appointments: [{ id: id(411), at: day(3) }], series: [id(511)], messages: [], replies: [{ id: id(611), due: day(0), moves: true }],
      deals: client !== CLIENT_LATE_CALL ? [] : [
        { id: id(711), kind: 'open', status: 'confirmed', unit_id: id(721), unit_number: 'A-105', project_name: 'مشروع تجريبي أ', employee: rep, sale_for: rep },
        { id: id(712), kind: 'open', status: 'draft', unit_id: id(722), unit_number: 'B-201', project_name: 'مشروع تجريبي ب', employee: rep, sale_for: yusuf },
        { id: id(713), kind: 'rest', status: 'cancelled', unit_id: id(723), unit_number: 'B-108', project_name: 'مشروع تجريبي ب', employee: rep, sale_for: rep },
      ],
      old_line: client === CLIENT_LATE_CALL ? { label_ar: 'خط تجريبي', label_en: 'Sample line' } : null,
    }],
  });
  return { people, summary };
}

export function buildClientPageFixture({ status = 'ready', access: level = 'edit', now = Date.now() }: {
  status?: ClientPageStatus;
  access?: ClientPageAccess;
  now?: number;
} = {}) {
  const models = structuredClone(SEED_MODELS);
  const model = (name: string) => models.find((m) => m.name === name)!;
  const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  // B6.8's «أمس 9:12 م»: the last call and message were yesterday at 9:12 pm on the Riyadh calendar (C4), whatever the
  // hour now or the machine's timezone. A fixed 26 hours back fell two Riyadh days back between midnight and 2 am.
  const yesterdayEvening = new Date(Date.parse(`${toDateValue(new Date(now))}T21:12:00+03:00`) - 86_400_000).toISOString();
  const row = (name: string, n: number, data: Record<string, unknown>) => {
    const record = { id: id(n), model_id: model(name).id, data, created_at: at(-24 * 40), updated_at: at(-1), version: 1 } as AppRecord;
    records[record.model_id]!.push(record);
    return record;
  };

  row('all_projects', 101, { project_name: 'مشروع تجريبي أ', project_status: 'متاح' });
  row('all_projects', 102, { project_name: 'مشروع تجريبي ب', project_status: 'متاح' });

  row('units', 721, { project_id: id(101), unit_number: 'A-105', building_number: 'A' });
  row('units', 722, { project_id: id(102), unit_number: 'B-201', building_number: 'B' });

  row('clients', 201, {
    client_name: 'سارة · عميلة تجريبية', client_id: 'TEST-201', creation_source: 'manual', heard_about_us: 'billboard', phone_number: '+9665' + '00000201', client_owner: CLIENT_PAGE_REP_ID,
    client_stage: 'الاتصال لحجز موعد', client_status: 'مهتم', preferred_unit_type: ['شقة'], budget: { min: 1_000_000, max: 1_500_000 },
    main_project_id: id(101), next_action_type: 'appointment_booking_call', next_action_due_at: at(-2), next_followup_id: id(301),
    lifecycle_health: 'overdue', last_activity_at: yesterdayEvening,
    notes: [{ id: id(801), text: 'تشتري لوالديها؛ تفضل دوراً منخفضاً.', author_id: CLIENT_PAGE_REP_ID, created_at: at(-30) }],
  });
  row('clients', 202, {
    client_name: 'عميل جديد · نموذج', client_id: 'TEST-202', phone_number: '+966500000202', client_owner: CLIENT_PAGE_REP_ID,
    client_stage: 'جديد', client_status: 'جديد',
  });
  row('clients', 203, {
    client_name: 'هند · عميلة تجريبية', client_id: 'TEST-203', creation_source: 'whatsapp_ad', client_owner: CLIENT_PAGE_REP_ID,
    client_stage: 'موعد زيارة', client_status: 'متابعة', preferred_unit_type: ['فيلا'], budget: { min: null, max: 3_000_000 },
    next_action_type: 'whatsapp_follow_up', next_action_due_at: at(26), next_followup_id: id(303), lifecycle_health: 'on_track',
    last_activity_at: at(-4),
  });

  row('clients', 204, {
    client_name: 'مورد · نموذج', client_id: 'TEST-204', phone_number: '+966500000204', client_owner: CLIENT_PAGE_REP_ID,
    client_stage: 'جديد', client_status: 'جديد', is_retired: true, retired_at: at(-72), retired_reason: 'caller_supplier',
    retired_by: CLIENT_PAGE_REP_ID, retired_from_task: id(304),
  });
  row('clients', 205, {
    client_name: 'زميل · عميل تجريبي', client_id: 'TEST-205', phone_number: '+966500000205', client_owner: id(2),
    client_stage: 'موعد زيارة', client_status: 'متابعة',
  });

  row('clients', 206, {
    client_name: 'ماجد · عميل تجريبي', client_id: 'TEST-206', client_owner: CLIENT_PAGE_REP_ID,
    client_stage: 'خاسر', client_status: 'غير مهتم', lost_reason: 'price', lost_at: at(-72), lifecycle_health: 'closed',
    preferred_unit_type: ['فيلا'], budget: { min: null, max: 1_200_000 }, last_activity_at: at(-72),
  });
  row('clients', 207, {
    client_name: 'ريم · عميلة تجريبية', client_id: 'TEST-207', client_owner: CLIENT_PAGE_REP_ID,
    client_stage: 'خاسر', client_status: 'غير مهتم', lost_reason: 'financing_issue', lost_at: at(-120), lifecycle_health: 'closed',
    preferred_unit_type: ['شقة'], budget: { min: 700_000, max: 900_000 }, last_activity_at: at(-120),
  });
  row('followups', 308, { client_id: id(207), followup_type: ['follow_up_call_after_visit'], followup_status: 'completed', call_result: 'not_interested', lost_reason: 'financing_issue', outcome_notes: 'البنك وافق على 600 ألف فقط، وتبحث عن دفعة أولى أكبر.', actual_datetime: at(-120), sales_rep: CLIENT_PAGE_REP_ID });
  row('followups', 306, { client_id: id(206), followup_type: ['whatsapp_follow_up'], followup_status: 'completed', call_result: 'not_interested', lost_reason: 'location', outcome_notes: 'كلام قديم', actual_datetime: at(-240), sales_rep: CLIENT_PAGE_REP_ID });
  row('followups', 307, { client_id: id(206), followup_type: ['appointment_booking_call'], followup_status: 'completed', call_result: 'not_interested', lost_reason: 'price', outcome_notes: 'أعجبته الفيلا لكن السعر أعلى من ميزانيته بمئة ألف. يرغب إن نزل السعر.', actual_datetime: at(-72), sales_rep: CLIENT_PAGE_REP_ID });

  row('followups', 301, { client_id: id(201), followup_type: ['appointment_booking_call'], followup_status: 'open', scheduled_datetime: at(-2), sales_rep: CLIENT_PAGE_REP_ID, notes: 'سألت أمس عن دفعة أولى أقل من 10%' });
  row('followups', 302, { client_id: id(201), followup_type: ['appointment_booking_call'], followup_status: 'completed', call_result: 'no_answer', actual_datetime: yesterdayEvening, sales_rep: CLIENT_PAGE_REP_ID });
  row('followups', 303, { client_id: id(203), followup_type: ['whatsapp_follow_up'], followup_status: 'open', scheduled_datetime: at(26), sales_rep: CLIENT_PAGE_REP_ID });
  row('appointments', 401, { client_id: id(203), appointment_date: at(50), appointment_status: 'confirmed', sales_rep: CLIENT_PAGE_REP_ID });
  row('client_property_options', 501, { client_id: id(201), source_type: 'project', source_id: id(101), source_name: 'مشروع تجريبي أ', status: 'interested', added_from: 'manual' });
  row('client_property_options', 502, { client_id: id(201), source_type: 'project', source_id: id(102), source_name: 'مشروع تجريبي ب', status: 'presented', added_from: 'manual' });
  row('chats', 601, { client_link: id(201), phone: '+966500000201', kind: 'direct', last_message_preview: 'هل الدفعة الأولى أقل من 10%؟', last_message_at: yesterdayEvening });

  // Loading: the login read has not landed yet, so no client is in the store.
  if (status === 'loading') records[model('clients').id] = [];
  const finalModels = status === 'failed' ? models.filter((m) => m.name !== 'clients') : models;
  const stamp = at(-24 * 120);
  const users = [
    { id: CLIENT_PAGE_REP_ID, name_ar: 'مستشار تجريبي', name_en: 'Sample rep' },
    { id: id(2), name_ar: 'زميل تجريبي', name_en: 'Sample colleague' },
  ].map((user) => ({ ...user, email: 'rep@example.invalid', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
  const permissions = status === 'no-access' ? [] : level === 'view' ? ['view'] : ['view', 'edit', 'create'];
  const profile = {
    id: id(10), label_ar: 'عضو فريق', label_en: 'Team member', is_admin: false, is_system: false,
    model_permissions: models.map((m) => ({ model_id: m.id, permissions })), created_at: stamp, updated_at: stamp,
  } as Profile;

  return {
    models: finalModels,
    records,
    users,
    profiles: [profile],
    currentUserId: CLIENT_PAGE_REP_ID,
    initialized: status !== 'loading',
    access: access(status, level),
  };
}
