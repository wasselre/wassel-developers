import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import { installSalesPreviewRpc, type SalesSettings } from '@/lib/alkhoyoolSales/client';
import { riyadhDay } from '@/lib/alkhoyoolSales/routing';
import { installResponsePreviewRpc, type ResponseBoard } from '@/lib/levelZero/responses';
import { installNextActionPreviewRpc, actionDelay } from '@/lib/levelZero/nextAction';
import { installCallTapPreviewRpc } from '@/lib/levelZero/callTap';
import { installDutyPreviewRpc } from '@/lib/levelZero/duties';
import { DEFAULT_SALES_PROCESS, getOutcomeConfig } from '@/lib/salesProcess';
import SalesWorkspace from '@/pages/Sales/SalesWorkspace';
import FollowUpWorkspacePage from '@/pages/Followups/FollowUpWorkspacePage';
import ClientDetailPage from '@/pages/Clients/ClientDetailPage';
import ManualClientPage from '@/pages/Sales/ManualClientPage';
import ChatsSplitPage from '@/pages/Chats/ChatsSplitPage';
import GlobalChatComposer from '@/pages/Chats/components/GlobalChatComposer';
import Header from '@/components/layout/Header';
import { installFieldRepPreview } from '@/lib/access/fieldRep';
import type { AppRecord, User, Profile } from '@/types';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = Date.now();
const stamp = (hours: number) => new Date(now + hours * 3600_000).toISOString();
const model = (name: string) => SEED_MODELS.find(m => m.name === name)!;
const records: Record<string, AppRecord[]> = Object.fromEntries(SEED_MODELS.map(m => [m.id, []]));
function row(name: string, n: number, data: Record<string, unknown>) {
  const r = { id: id(n), model_id: model(name).id, data, created_at: stamp(-2), updated_at: stamp(-1), version: 1 } as AppRecord;
  records[r.model_id]!.push(r); return r;
}
row('all_projects', 101, { project_name: 'Lavender Residences · نموذج', name_ar: 'مساكن لافندر' });
row('all_projects', 102, { project_name: 'Harvest District · نموذج', name_ar: 'حي حصاد' });
const names = ['عبدالله · نموذج', 'نورة · نموذج', 'خالد · نموذج', 'سارة · نموذج', 'عمر · نموذج', 'ريم · نموذج', 'منيرة · نموذج'];
names.forEach((name, i) => row('clients', 201 + i, { client_name: name, phone_number: `+96650000000${i}`, client_owner: id(1), main_project_id: id(101), project_interest_state: i === 5 ? 'ambiguous' : 'explicit', client_stage: i === 3 ? 'موعد زيارة' : i === 4 ? 'زيارة' : 'تواصل واتساب', client_status: 'مهتم', preferred_unit_type: ['شقة'], preferred_bedrooms: { min: 3, max: 4 }, budget: { min: 1000000, max: 1500000 }, original_campaign_id: 'synthetic-campaign', initial_action: 'call' }));
const specs = [
  { type: 'appointment_booking_call', at: 0, extras: { first_call: true } },
  { type: 'whatsapp_follow_up', at: -1, extras: { whatsapp_state: 'replied', client_messaged_at: stamp(-1) } },
  { type: 'appointment_booking_call', at: -1, extras: { missed_call_id: id(900), priority: 'high' } },
  { type: 'same_day_appointment_confirmation', at: 0, extras: { appointment_id: id(401) } },
  { type: 'follow_up_call_after_visit', at: -30, extras: {} },
  { type: 'whatsapp_follow_up', at: 20, extras: { whatsapp_state: 'message_sent_waiting_response', next_action_rule: 'catalog:appointment_booking_call.interested' } },
  // Level Zero phase 4: a sequence step (task mode) with its suggested message.
  { type: 'whatsapp_follow_up', at: -2, extras: { next_action_rule: 'sequence:unknown_interest:step2', sequence_run_id: id(950), sequence_key: 'unknown_interest', sequence_step: 2, sequence_steps: 5, sequence_day: 7, suggested_template: 'weekly_check_in',
    suggested_message_ar: 'السلام عليكم، معك {{salesperson}} من الخيول العربية. هل ما زلت تبحث عن عقار؟', suggested_message_en: 'Hello, this is {{salesperson}} from Alkhoyool. Are you still looking for a property?' } },
];
specs.forEach((s, i) => row('followups', 301 + i, { client_id: id(201 + i), client_name: names[i], client_phone: `+96650000000${i}`, sales_rep: id(1), followup_type: [s.type], followup_status: i === 5 ? 'in_progress' : 'open', scheduled_datetime: stamp(s.at), followup_number: 1, sales_event_key: i === 0 ? `initial:${id(201)}` : `synthetic:${i}`, ...s.extras }));
row('appointments', 401, { client_id: id(204), appointment_date: stamp(4), appointment_status: 'confirmed', sales_rep: id(1) });
// Register call result (docs/call-result.md): an answered call from a number that is
// not a client, a missed call from a number kept as a supplier, and a client who
// called about an open task.
row('followups', 321, { client_name: '966551112233', client_phone: '966551112233', caller_phone: '966551112233', call_log_id: id(931), sales_rep: id(1), followup_type: ['register_call_result'],
  followup_status: 'open', scheduled_datetime: stamp(-0.2), call_missed: false, call_at: stamp(-0.2), last_call_at: stamp(-0.2), call_count: 1, initial_contact_satisfied: true });
row('followups', 322, { client_name: 'مؤسسة التوريد · نموذج', client_phone: '966554445566', caller_phone: '966554445566', caller_kind: 'supplier', caller_known_name: 'مؤسسة التوريد · نموذج',
  sales_rep: id(1), followup_type: ['register_call_result'], followup_status: 'open', scheduled_datetime: stamp(-0.5), call_missed: true, missed_call_id: id(901), call_log_id: id(901), priority: 'high',
  call_at: stamp(-0.6), last_call_at: stamp(-0.5), call_count: 2 });
row('followups', 323, { client_id: id(207), client_name: names[6], client_phone: '+966500000006', sales_rep: id(1), followup_type: ['follow_up_call_after_visit'], followup_status: 'open',
  scheduled_datetime: stamp(30), client_called_at: stamp(-0.1), client_called_by: id(1) });
// A sales-line conversation for client 202, so its WhatsApp task opens the chat popup.
row('chats', 601, { client_link: id(202), wid: '966500000001@c.us', phone: '+966500000001', device_id: 'synthetic_line', last_message_at: stamp(-1), last_message_flow: 'in', last_message_preview: 'هل ما زالت الشقة متاحة؟', unread_count: 1 });
// A missed appointment and its recovery call (rebooking from the call, 2026-10-19).
row('appointments', 402, { client_id: id(205), appointment_date: stamp(-20), appointment_status: 'no_show', project_id: id(101), sales_rep: id(1) });
row('followups', 324, { client_id: id(205), client_name: names[4], client_phone: '+966500000004', sales_rep: id(1), followup_type: ['no_show_recovery_call'], followup_status: 'open',
  scheduled_datetime: stamp(-1), appointment_id: id(402), next_action_rule: 'milestone:appointment_no_show:1' });
row('units', 501, { project_id: id(101), unit_number: 'A-12 · نموذج' });
const users = [{ id: id(1), name_ar: 'سلمان · نموذج', name_en: 'Salman · sample' }, { id: id(2), name_ar: 'هند · نموذج', name_en: 'Hind · sample' }].map(u => ({ ...u, email: 'synthetic@example.invalid', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp(-2), updated_at: stamp(-2) })) as User[];
const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: stamp(-2), updated_at: stamp(-2) } as Profile;
useAppStore.setState({ initialized: true, currentUserId: id(1), language: 'ar', models: SEED_MODELS, users, profiles: [profile], records, loadChatsFromHaberchat: async () => {}, subscribeToAllChats: () => {}, unsubscribeFromAllChats: () => {}, saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'Synthetic preview: database writes are disabled.' }) });
const settings: SalesSettings = { workload_agents: users.map(u => ({ user_id: u.id, available: true, capacity_per_day: 8 })), is_manager: true, agents: users.map(u => ({ user_id: u.id, role: 'agent', available: true, daily_limit: 8, project_ids: [id(u.id === id(1) ? 101 : 102)] })), mappings: [{ signal: 'ad', value: 'synthetic-ad', project_id: id(101) }], allocations: specs.map((_, i) => ({ task_id: id(301 + i), agent_id: id(1), working_day: riyadhDay(), reason: i === 2 ? 'overflow' : 'project' })), policy: { hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 5, after_visit_attempt_cap: 3, no_show_hours: 6, unknown_project: 'any_available', cancelled_tasks_count: true } };
installSalesPreviewRpc((name, args) => {
  if (name === 'alk_sales_settings') return settings;
  if (name === 'alk_sales_policy_read') return settings.policy;
  // The task's calls (synthetic): an answered call with summary, transcript and a recording file.
  if (name === 'alk_task_calls') {
    const task = Object.values(records).flat().find(r => r.id === args.p_task);
    const missed = task?.data.call_missed === true;
    return [{ id: id(931), direction: 'inbound', status: missed ? 'no_answer' : 'completed', at: stamp(-0.2), duration_seconds: missed ? null : 147, agent_name: 'سلمان · نموذج',
      summary: missed ? null : 'العميل يسأل عن شقق مشروع لافندر بثلاث غرف وميزانية مليون ومئتي ألف، ويرغب بزيارة يوم الخميس. · نموذج',
      transcript: missed ? null : 'agent: السلام عليكم، معك سلمان من الخيول العربية.\ncustomer: وعليكم السلام، أبي أسأل عن مشروع لافندر.\nagent: أبشر، كم غرفة تحتاج؟ · نموذج',
      recording_status: missed ? null : 'ready', recording_file_id: missed ? null : id(932) }];
  }
  // Who called (synthetic, in memory only): mirrors alk_call_result_save's outcomes.
  if (name === 'alk_call_result_save') {
    const task = Object.values(records).flat().find(r => r.id === args.p_task)!;
    const p = (args.p_payload ?? {}) as Record<string, string>;
    const action = String(args.p_action);
    let data: Record<string, unknown> = { ...task.data };
    let clientId = (data.client_id as string | undefined) ?? null;
    let created = false;
    if ((action === 'interested' || action === 'maintenance') && !clientId) {
      const c = row('clients', 290, { client_name: p.caller_name || data.caller_phone, phone_number: data.caller_phone, client_stage: 'جديد', client_status: 'جديد', main_project_id: p.project_id ?? null });
      clientId = c.id; created = true;
      data = { ...data, client_id: clientId, client_name: c.data.client_name };
    }
    const completed = (result: string) => ({ ...data, followup_status: 'completed', call_result: result, actual_datetime: new Date().toISOString(), caller_name: p.caller_name });
    let out: Record<string, unknown>;
    if (action === 'unreached' && p.retry_at) { data = { ...data, scheduled_datetime: p.retry_at }; out = { status: 'rescheduled', scheduled_datetime: p.retry_at }; }
    else if (action === 'interested') { data = { ...data, call_kind: 'interested', caller_kind: 'client' }; out = { status: 'open', client_id: clientId, client_created: created }; }
    else { data = completed(action === 'unreached' ? 'caller_unreached' : action === 'maintenance' ? 'maintenance_owner' : `caller_${p.caller_kind}`); out = { status: 'completed', client_id: clientId, client_created: created }; }
    records[task.model_id] = records[task.model_id]!.map(r => (r.id === task.id ? { ...r, data, version: (r.version ?? 1) + 1 } : r));
    for (const k of Object.keys(records)) records[k] = [...records[k]!];
    useAppStore.setState({ records: { ...records } });
    return out;
  }
  throw new Error('Synthetic preview: writes and integrations are disabled.');
});
// Level Zero response board (synthetic): one late and one running obligation, a
// callback and a stale connection so the banner and countdowns are visible.
const board: ResponseBoard = {
  now: stamp(0), timezone: 'Asia/Riyadh', is_manager: true, capture_enabled: true, targets: { message_response_minutes: 5, missed_call_callback_minutes: 5 },
  obligations: [
    { id: id(601), channel: 'whatsapp', company_number: 'manychat:sample', customer_phone: '966500000001', client_id: id(202), client_name: names[1]!, client_stage: 'مهتم', owner_user_id: id(1),
      first_arrival_at: stamp(-0.15), last_arrival_at: stamp(-0.1), due_at: stamp(-0.07), status: 'late_open', coverage: 'customer_service', outside_hours: false,
      assigned_user_id: id(1), backup_user_id: id(2), messages: 3, preview: 'هل ما زالت الشقة متاحة؟ · نموذج', manychat_contact_id: '9001', exception: null, mine: true },
    { id: id(602), channel: 'whatsapp', company_number: 'manychat:sample', customer_phone: '966500000009', client_id: null, client_name: null, client_stage: null, owner_user_id: null,
      first_arrival_at: stamp(-0.01), last_arrival_at: stamp(-0.01), due_at: stamp(0.06), status: 'open', coverage: 'sales', outside_hours: false,
      assigned_user_id: id(1), backup_user_id: id(2), messages: 1, preview: 'Hello, I saw your ad · sample', manychat_contact_id: '9002', exception: 'assignment_exception: Multiple clients match this phone', mine: true },
  ],
  late_today: [{ id: id(601), client_id: id(202), customer_phone: '966500000001', client_name: names[1]!, due_at: stamp(-0.07), responded_at: null, status: 'late_open', assigned_user_id: id(1) }],
  missed_callbacks: [{ contact_id: id(701), task_id: id(303), client_id: id(203), customer_phone: '966500000002', client_name: names[2]!, arrived_at: stamp(-1.1), due_at: stamp(-1), sales_rep: id(1) }],
  health: [
    { channel_key: 'manychat_collector', label_en: 'WhatsApp (ManyChat) collector', label_ar: 'جامع رسائل واتساب (ManyChat)', enabled: true, last_ok_at: stamp(-0.5), error: null, status: 'stale', detail: {} },
    { channel_key: 'maqsam_sync', label_en: 'Calls (Maqsam) sync', label_ar: 'مزامنة المكالمات (مقسم)', enabled: false, last_ok_at: null, error: null, status: 'off', detail: {} },
  ],
};
installResponsePreviewRpc(name => { if (name === 'alk_response_board') return board; throw new Error('Synthetic preview: writes and integrations are disabled.'); });
// Level Zero next action (synthetic): the database computes this from the live
// catalog and coverage; the preview approximates it from the seed catalog.
installNextActionPreviewRpc((name, args) => {
  if (name === 'alk_sales_catalog') return { catalog: DEFAULT_SALES_PROCESS, config: { default_contact_time: '10:00' }, timezone: 'Asia/Riyadh', can_manage: false, current_version: 1,
    task_types: DEFAULT_SALES_PROCESS.followup_types.map(t => ({ key: t.type, name_en: t.label_en, name_ar: t.label_ar, active: true })), roles: [] };
  if (name !== 'alk_sales_next_action_preview') throw new Error('Synthetic preview: writes and integrations are disabled.');
  const task = Object.values(records).flat().find(r => r.id === args.p_task)!;
  const type = (task.data.followup_type as string[])[0]!;
  const o = getOutcomeConfig(type, String(args.p_outcome));
  const capped = !!o?.max_attempts && Number(task.data.followup_number ?? 1) >= o.max_attempts;
  const na = capped ? o?.on_max_attempts?.next_action ?? null : o?.next_action_preview ?? null;
  const next = na?.create_followup_type ?? null;
  const d = actionDelay(na);
  const due = new Date(now + (d.unit === 'hours' ? d.value * 3600_000 : d.unit === 'minutes' ? d.value * 60_000 : d.value * 86400_000));
  if (d.unit === 'days' && d.value > 0) due.setUTCHours(13, 0, 0, 0);
  const t = DEFAULT_SALES_PROCESS.followup_types.find(x => x.type === next);
  return { kind: next ? 'followup' : 'none', type: next, type_label_en: t?.label_en ?? null, type_label_ar: t?.label_ar ?? null, due_at: next ? due.toISOString() : null, explicit: false,
    assignee: 'owner', person_user_id: id(1), person_name_en: users[0]!.name_en, person_name_ar: users[0]!.name_ar, covering_for: null, capped, attempt: Number(task.data.followup_number ?? 1),
    max_attempts: o?.max_attempts ?? null, stage: null, status: null, terminal: !!o?.is_terminal, waiting: o?.waiting ?? null, rule: 'synthetic', note_en: null, note_ar: null, timezone: 'Asia/Riyadh' };
});
// The Call-button tap (synthetic): recorded on the task like alk_followup_call_tap
// (first tap kept, every tap listed); window.__callTaps shows what was logged.
const taps: Array<{ task: string; at: string }> = [];
(window as unknown as { __callTaps: typeof taps }).__callTaps = taps;
installCallTapPreviewRpc((name, args) => {
  if (name !== 'alk_followup_call_tap') throw new Error('Synthetic preview: writes and integrations are disabled.');
  const task = Object.values(records).flat().find(r => r.id === args.p_task);
  if (!task) throw new Error('Unknown task');
  const at = new Date().toISOString();
  taps.push({ task: String(args.p_task), at });
  task.data = { ...task.data, call_started_at: task.data.call_started_at ?? at, call_taps: [...((task.data.call_taps as unknown[]) ?? []), { at, by: id(1) }] };
  return { logged: true, call_started_at: task.data.call_started_at, taps: (task.data.call_taps as unknown[]).length };
});
// The duty roster (synthetic): ?duty=off shows the "not on duty" line.
const offDuty = new URLSearchParams(location.search).get('duty') === 'off';
installDutyPreviewRpc((name) => {
  if (name !== 'alk_my_duty') throw new Error('Synthetic preview: writes and integrations are disabled.');
  const evening = new Date(now); evening.setUTCHours(19, 0, 0, 0);
  return offDuty
    ? { now: stamp(0), timezone: 'Asia/Riyadh', duties: ['own_followups'], on_duty: false, until: null, covering_for: null, next_at: stamp(3), next_duties: ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups'] }
    : { now: stamp(0), timezone: 'Asia/Riyadh', duties: ['whatsapp_replies', 'inbound_calls', 'new_lead_calls', 'missed_call_callbacks', 'own_followups'], on_duty: true,
      until: evening.toISOString(), covering_for: null, next_at: null, next_duties: [] };
});
// ?rep=1 shows a field rep's view (two tabs); ?shell=1 adds the app header and page
// padding of AppLayout, to check heights on a phone (docs/sales/field-rep-view.md).
const previewParams = new URLSearchParams(location.search);
// ?rep=0: in Sales but not a field rep (customer service): simple on a phone only.
if (previewParams.has('rep')) installFieldRepPreview(previewParams.get('rep') === '1');
const shell = previewParams.get('shell') === '1';
function Preview() {
  const language = useAppStore(s => s.language);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, [language]);
  const routes = <Routes><Route path="/model/chats" element={<ChatsSplitPage/>}/><Route path="/sales-workspace/:section" element={<SalesWorkspace/>}/><Route path="/sales-workspace/whatsapp/:recordId" element={<SalesWorkspace/>}/><Route path="/model/followups/:recordId" element={<FollowUpWorkspacePage/>}/><Route path="/model/clients/new" element={<ManualClientPage/>}/><Route path="/model/clients/:recordId" element={<ClientDetailPage/>}/><Route path="*" element={<Navigate to="/sales-workspace/work-queue" replace/>}/></Routes>;
  if (shell) return <HashRouter><div className="min-h-screen bg-cream-light overflow-x-hidden"><div className="main-content"><Header onMenuClick={() => {}}/><main className="safe-bottom px-4 md:px-8 py-6">{routes}</main></div></div><GlobalChatComposer/></HashRouter>;
  return <><div style={{ padding: '8px 16px', background: '#4c3c70', color: 'white', fontSize: 12, display: 'flex', justifyContent: 'space-between' }}><span>LOCAL PREVIEW · SYNTHETIC DATA · NO LIVE ACTIONS</span><button onClick={() => useAppStore.setState(s => ({ language: s.language === 'ar' ? 'en' : 'ar' }))}>العربية / English</button></div><HashRouter>{routes}<GlobalChatComposer/></HashRouter></>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
