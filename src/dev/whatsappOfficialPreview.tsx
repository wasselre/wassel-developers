// Official WhatsApp lines with sample data and no database: a conversation with the inbox bar,
// flows and the flow builder, broadcasts, templates, tags and lines. The screens read an
// in-memory stand-in (setPreviewBackend) and every /api route is answered here.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import type { MyAccess } from '@/lib/access/types';
import { isSupabaseConfigured } from '@/lib/supabase';
import { SEED_MODELS } from '@/data/seedModels';
import { whatsappCloudCapability } from '@/lib/isolation/whatsappCloud';
import { setPreviewBackend } from '@/lib/whatsappCloud/client';
import type { Audience, CloudFlow } from '@/lib/whatsappCloud/data';
import type { FlowGraph } from '@/lib/whatsappFlows/types';
import ChatsSplitPage from '@/pages/Chats/ChatsSplitPage';
import FlowsPage, { FlowBuilder } from '@/pages/WhatsAppCloud/flows/FlowsPage';
import BroadcastsPage from '@/pages/WhatsAppCloud/BroadcastsPage';
import WhatsAppSettingsPage from '@/pages/Settings/WhatsAppSettingsPage';
import { WhatsAppSetupServicesContext, type SetupServices } from '@/pages/Settings/components/WhatsAppSetupPanel';
import { LineAlertsApiContext } from '@/pages/Settings/components/WhatsAppLineAlertsPanel';
import type { LineAlertsApi, LineAlertSettings } from '@/lib/whatsappLine/client';
import type { WhatsAppDraft } from '@/lib/whatsappSetup/config';
import type { AppRecord, ChatMessage, Profile, User } from '@/types';
import '@/index.css';
import i18n from '@/lib/i18n';

if (!import.meta.env.DEV || isSupabaseConfigured()) throw new Error('Synthetic preview requires development mode and no database.');

type Row = Record<string, unknown>;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const now = () => new Date().toISOString();
const LINE = 'official_sales';
const WABA = '200000000000001';

// ---------------------------------------------------------------- sample rows

const tags: Row[] = [
  { id: id(501), key: 'very_interested', label_ar: 'مهتم جداً', label_en: 'Very interested', color: '#15803d', version: 1 },
  { id: id(502), key: 'wants_visit', label_ar: 'يريد زيارة', label_en: 'Wants a visit', color: '#1d4ed8', version: 1 },
  { id: id(503), key: 'financing', label_ar: 'تمويل', label_en: 'Financing', color: '#b45309', version: 1 },
  { id: id(504), key: 'investor', label_ar: 'مستثمر', label_en: 'Investor', color: '#6d28d9', version: 1 },
  { id: id(505), key: 'not_answering', label_ar: 'لا يرد', label_en: 'Not answering', color: '#4b5563', version: 1 },
];

const template = (n: number, name: string, language: string, category: string, status: string, body: string, extra: Row = {}): Row => ({
  template_id: String(900000000000000 + n), waba_id: WABA, name, language, category, status,
  components: [{ type: 'BODY', text: body }], quality_score: status === 'APPROVED' ? 'GREEN' : null, rejected_reason: null, synced_at: at(-30), ...extra,
});
const templates: Row[] = [
  template(1, 'visit_reminder', 'ar', 'UTILITY', 'APPROVED', 'مرحباً {{1}}، نذكرك بموعد زيارتك يوم {{2}}. نسعد باستقبالك.', {
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'تذكير بموعد الزيارة' },
      { type: 'BODY', text: 'مرحباً {{1}}، نذكرك بموعد زيارتك يوم {{2}}. نسعد باستقبالك.' },
      { type: 'FOOTER', text: 'لإيقاف الرسائل أرسل: إيقاف' },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'تأكيد' }, { type: 'QUICK_REPLY', text: 'تغيير الموعد' }] },
    ],
  }),
  template(2, 'open_house_invite', 'ar', 'MARKETING', 'APPROVED', 'يسعدنا دعوتك يا {{1}} لزيارة المعرض هذا الأسبوع والتعرف على الوحدات المتاحة.'),
  template(3, 'new_phase_launch', 'ar', 'MARKETING', 'APPROVED', 'أطلقنا المرحلة الثانية من المشروع بوحدات جديدة. هل تحب نرسل لك التفاصيل؟'),
  template(4, 'price_update', 'en', 'MARKETING', 'PENDING', 'Hello {{1}}, our new price list is ready. Reply YES to receive it.'),
  template(5, 'weekend_offer', 'ar', 'MARKETING', 'REJECTED', 'عرض خاص لنهاية الأسبوع!!! احجز الآن', { rejected_reason: 'INVALID_FORMAT' }),
];

const welcome: FlowGraph = {
  version: 1,
  start: 'hello',
  nodes: [
    { id: 'hello', type: 'text', text: 'أهلاً {{first_name|بك}}، يسعدنا تواصلك.', next: 'menu' },
    {
      id: 'menu', type: 'buttons', text: 'كيف نخدمك اليوم؟',
      buttons: [{ id: 'menu_prices', title: 'الأسعار', next: 'prices' }, { id: 'menu_visit', title: 'حجز زيارة', next: 'beds' }, { id: 'menu_person', title: 'التحدث مع موظف', next: 'person' }],
      otherwise: 'person', timeout: { minutes: 60, next: 'later' },
    },
    { id: 'prices', type: 'text', text: 'تبدأ أسعار الشقق من ٩٠٠ ألف ريال، والفلل من مليوني ريال.', next: 'ask_visit' },
    { id: 'ask_visit', type: 'buttons', text: 'هل تحب نحجز لك زيارة؟', buttons: [{ id: 'visit_yes', title: 'نعم', next: 'beds' }, { id: 'visit_later', title: 'لاحقاً', next: 'later' }], otherwise: null },
    { id: 'beds', type: 'question', text: 'كم غرفة نوم تحتاج؟', saveAs: 'bedrooms', expect: 'number', retry: 'اكتب الرقم فقط، مثل ٣', next: 'tag_visit' },
    { id: 'tag_visit', type: 'tag', add: ['wants_visit'], remove: [], next: 'person' },
    { id: 'person', type: 'handoff', note: 'يريد زيارة أو التحدث مع موظف' },
    { id: 'later', type: 'text', text: 'نحن هنا متى احتجتنا.', next: null },
  ],
};
const fromAds: FlowGraph = {
  version: 1,
  start: 'intro',
  nodes: [
    { id: 'intro', type: 'text', text: 'شكراً لاهتمامك بإعلاننا.', next: 'office_hours' },
    { id: 'office_hours', type: 'condition', rules: [{ when: { subject: 'hours', from: '09:00', to: '21:00' }, next: 'unit' }], otherwise: 'after_hours' },
    {
      id: 'unit', type: 'list', text: 'أي نوع وحدة تبحث عنه؟', button: 'الخيارات', saveAs: 'unit_type', otherwise: null,
      rows: [{ id: 'unit_flat', title: 'شقة', description: 'من غرفتين إلى أربع غرف', next: 'budget' }, { id: 'unit_villa', title: 'فيلا', description: 'دوبلكس أو مستقلة', next: 'budget' }, { id: 'unit_land', title: 'أرض', next: 'budget' }],
    },
    { id: 'budget', type: 'question', text: 'ما الميزانية التقريبية بالريال؟', saveAs: 'budget', expect: 'number', next: 'tag_hot', timeout: { minutes: 240, next: 'person' } },
    { id: 'tag_hot', type: 'tag', add: ['very_interested'], remove: ['not_answering'], next: 'person' },
    { id: 'person', type: 'handoff', note: 'عميل من إعلان: نوع الوحدة والميزانية محفوظان' },
    { id: 'after_hours', type: 'text', text: 'وصلتنا رسالتك، وسيتواصل معك أحد زملائنا صباحاً.', next: 'wait_morning' },
    { id: 'wait_morning', type: 'wait', minutes: 600, next: 'unit' },
  ],
};
// A draft with a mistake left in it, so the builder's checks have something to show.
const priceList: FlowGraph = {
  version: 1,
  start: 'ask',
  nodes: [
    { id: 'ask', type: 'buttons', text: 'هل تريد قائمة الأسعار؟', buttons: [{ id: 'yes', title: 'نعم', next: 'send_list' }, { id: 'no', title: '', next: null }], otherwise: null },
    { id: 'send_list', type: 'template', name: 'price_update', language: 'en', params: ['{{first_name}}'], next: null },
  ],
};
const flow = (n: number, nameAr: string, nameEn: string, status: string, triggers: unknown[], graph: FlowGraph, position: number): Row => ({
  id: id(n), name_ar: nameAr, name_en: nameEn, status, sessions: [], triggers, graph,
  published_version: status === 'draft' ? null : 3, published_at: status === 'draft' ? null : at(-60 * 24 * 5),
  position, version: 3, created_at: at(-60 * 24 * 12 + position), updated_at: at(-60 * 24 * 5),
});
const flows: Row[] = [
  flow(601, 'ترحيب العملاء الجدد', 'Welcome new customers', 'active', [{ type: 'first_message' }, { type: 'keyword', keywords: ['السعر', 'الأسعار', 'price'], match: 'contains' }], welcome, 0),
  flow(602, 'حجز زيارة من الإعلانات', 'Visit booking from ads', 'active', [{ type: 'ad', adIds: [] }, { type: 'manual' }], fromAds, 1),
  flow(603, 'طلب قائمة الأسعار', 'Price list request', 'draft', [{ type: 'button', payloads: ['price_list'] }], priceList, 2),
];
const stats: Row = {
  [id(601)]: { started: 128, live: 6, done: 97, handed_off: 21, failed: 4, last_error: null },
  [id(602)]: { started: 54, live: 3, done: 30, handed_off: 19, failed: 2, last_error: 'window_closed' },
};

const people = [
  { name: 'عبدالله · نموذج', phone: '+966500000100', minutesAgo: 179, preview: 'هذا المخطط اللي أبحث عنه', unread: 1 },
  { name: 'نورة · نموذج', phone: '+966500000101', minutesAgo: 60 * 26, preview: 'شكراً، بانتظار التفاصيل', unread: 0 },
  { name: 'سارة · نموذج', phone: '+966500000102', minutesAgo: 60 * 3 + 20, preview: 'هل يوجد تمويل؟', unread: 2 },
].map((p) => ({ ...p, wid: `${p.phone.slice(1)}@c.us` }));

const runs: Row[] = [
  { id: id(701), flow_id: id(602), session_name: LINE, status: 'waiting_reply', trigger: 'ad', started_at: at(-182), last_error: null, chat_record_id: id(301) },
];
const chatTags: Row[] = [
  { chat_record_id: id(301), tag_id: id(502) },
  { chat_record_id: id(303), tag_id: id(503) },
  { chat_record_id: id(303), tag_id: id(501) },
];

const broadcast = (n: number, name: string, templateName: string, status: string, total: number, extra: Row = {}): Row => ({
  id: id(n), name, session_name: LINE, template_name: templateName, template_language: 'ar', params: [],
  audience: { include_tags: [id(501)], exclude_tags: [], wrote_within_days: null }, status, scheduled_at: null, total, version: 2,
  created_at: at(-60 * 24 * 3), finished_at: null, last_error: null, ...extra,
});
const broadcasts: Row[] = [
  broadcast(801, 'دعوة المعرض نهاية الأسبوع', 'open_house_invite', 'done', 240, {
    params: ['عميلنا'], audience: { include_tags: [id(501), id(502)], exclude_tags: [id(505)], wrote_within_days: 60 },
    scheduled_at: at(-60 * 50), finished_at: at(-60 * 49), created_at: at(-60 * 52),
  }),
  broadcast(802, 'إطلاق المرحلة الثانية', 'new_phase_launch', 'scheduled', 186, {
    audience: { include_tags: [id(504), id(501)], exclude_tags: [], wrote_within_days: null }, scheduled_at: at(60 * 20), created_at: at(-60 * 5),
  }),
  broadcast(803, 'تذكير بالمعرض', 'open_house_invite', 'draft', 0, { params: [''], created_at: at(-30) }),
];
const recipients: Row[] = [];
const addRecipients = (broadcastId: string, counts: Array<[string, number]>) => {
  for (const [status, count] of counts) {
    for (let i = 0; i < count; i += 1) recipients.push({ broadcast_id: broadcastId, chat_wid: `9665${String(10_000_000 + recipients.length)}@c.us`, status });
  }
};
addRecipients(id(801), [['read', 152], ['delivered', 58], ['sent', 6], ['failed', 14], ['skipped', 10]]);
addRecipients(id(802), [['pending', 186]]);

const drafts: Row[] = [
  { session_name: 'sales_gateway', expected_phone: '+966500000001', purpose: 'sales', label_ar: 'المبيعات', label_en: 'Sales', pairing_enabled: true, inbound_enabled: true, version: 4, provider: 'waha' },
  { session_name: 'app_operations', expected_phone: '+966500000002', purpose: 'operations', label_ar: 'العمليات', label_en: 'Operations', pairing_enabled: false, inbound_enabled: false, version: 2, provider: 'waha' },
  { session_name: LINE, expected_phone: '+966500000010', purpose: 'sales', label_ar: 'الخط الرسمي للمبيعات', label_en: 'Official sales line', pairing_enabled: true, inbound_enabled: true, version: 3, provider: 'meta_cloud' },
  { session_name: 'official_care', expected_phone: '+966500000011', purpose: 'sales', label_ar: 'خدمة العملاء', label_en: 'Customer care', pairing_enabled: false, inbound_enabled: false, version: 1, provider: 'meta_cloud' },
];
const lineFacts: Row[] = [
  { session_name: LINE, phone_number_id: '100000000000001', waba_id: WABA, verified_name: 'Sample Homes', name_status: 'APPROVED', quality_rating: 'GREEN', messaging_limit: 'TIER_1K', checked_at: at(-90) },
  { session_name: 'official_care', phone_number_id: '100000000000002', waba_id: WABA, verified_name: null, name_status: null, quality_rating: null, messaging_limit: null, checked_at: null },
];

const message = (n: number, flow: 'in' | 'out', body: string, minutesAgo: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `wamid.sample${n}`, chat_wid: people[0]!.wid, device_id: LINE, flow, kind: 'text', body, from_phone: null, to_phone: null,
  ack: flow === 'out' ? 'read' : null, date: at(-minutesAgo), media_file_id: null, media_mime: null, media_size: null, media_caption: null,
  reference: null, quoted: null, ...extra,
});
const thread: ChatMessage[] = [
  message(1, 'out', 'مساء الخير، هل ما زلت مهتماً بزيارة المشروع؟', 60 * 52, {
    ack: 'failed', send_error: { code: 131047, title: 'Re-engagement message', details: 'More than 24 hours have passed since the recipient last replied to the sender number.' },
  }),
  message(2, 'in', 'السلام عليكم، شفت إعلانكم عن الشقق الجديدة', 182),
  message(3, 'out', 'شكراً لاهتمامك بإعلاننا.', 182, { reference: 'flow:sample:1' }),
  message(4, 'out', 'أي نوع وحدة تبحث عنه؟\n\n• شقة\n• فيلا\n• أرض', 182, { reference: 'flow:sample:2' }),
  message(5, 'in', 'شقة', 181),
  message(6, 'in', '', 179, { kind: 'image', media_file_id: 'wc_880011', media_mime: 'image/jpeg', media_size: 48_213, media_caption: 'هذا المخطط اللي أبحث عنه' }),
  message(7, 'out', 'ما الميزانية التقريبية بالريال؟', 179, { reference: 'flow:sample:3' }),
];

const ads: Row[] = [
  { meta_id: '120210000000000001', name: 'شقق شمال المدينة · أكتوبر', level: 'ad' },
  { meta_id: '120210000000000002', name: 'فلل الواجهة · فيديو', level: 'ad' },
  { meta_id: '120210000000000003', name: 'Waterfront villas · carousel', level: 'ad' },
];

const tables: Record<string, Row[]> = {
  app_whatsapp_tags: tags,
  app_whatsapp_templates: templates,
  app_whatsapp_flows: flows,
  app_whatsapp_flow_runs: runs,
  app_whatsapp_chat_tags: chatTags,
  app_whatsapp_broadcasts: broadcasts,
  app_whatsapp_broadcast_recipients: recipients,
  app_whatsapp_cloud_lines: lineFacts,
  app_meta_objects: ads,
  chat_messages: thread as unknown as Row[],
};

// ---------------------------------------------------------------- the stand-in database

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return String(a).localeCompare(String(b), 'en', { numeric: true });
}

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const orders: Array<{ column: string; ascending: boolean }> = [];
  let first = 0;
  let last = Number.POSITIVE_INFINITY;
  const run = () => {
    let rows = (tables[table] ?? []).filter((row) => filters.every((keep) => keep(row)));
    for (const { column, ascending } of [...orders].reverse()) rows = [...rows].sort((a, b) => compare(a[column], b[column]) * (ascending ? 1 : -1));
    return { data: structuredClone(rows.slice(first, last + 1)), error: null };
  };
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder; },
    in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return builder; },
    order: (column: string, options?: { ascending?: boolean }) => { orders.push({ column, ascending: options?.ascending ?? true }); return builder; },
    limit: (count: number) => { last = Math.min(last, first + count - 1); return builder; },
    range: (from: number, to: number) => { first = from; last = to; return builder; },
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

function save(table: string, value: Row, fresh: Row): Row {
  const rows = tables[table]!;
  const index = value.id ? rows.findIndex((row) => row.id === value.id) : -1;
  if (index >= 0) {
    const current = rows[index]!;
    if (value.version !== undefined && value.version !== current.version) throw new Error('Someone else changed this first. Reload and try again.');
    rows[index] = { ...current, ...value, version: Number(current.version) + 1, updated_at: now() };
    return rows[index]!;
  }
  const created = { ...fresh, ...value, id: crypto.randomUUID(), version: 1, created_at: now(), updated_at: now() };
  rows.push(created);
  return created;
}

const byId = (table: string, rowId: unknown) => {
  const row = tables[table]!.find((r) => r.id === rowId);
  if (!row) throw new Error('Not found.');
  return row;
};
const drop = (table: string, keep: (row: Row) => boolean) => { tables[table]!.splice(0, tables[table]!.length, ...tables[table]!.filter(keep)); };

const TAG_SIZES: Record<string, number> = { [id(501)]: 96, [id(502)]: 64, [id(503)]: 41, [id(504)]: 38, [id(505)]: 57 };
function audienceOf(audience: Audience): { count: number; opted_out: number } {
  const included = audience.include_tags.reduce((sum, key) => sum + (TAG_SIZES[key] ?? 0), 0);
  const excluded = audience.exclude_tags.reduce((sum, key) => sum + Math.round((TAG_SIZES[key] ?? 0) / 4), 0);
  const recent = audience.wrote_within_days ? Math.min(1, audience.wrote_within_days / 90) : 1;
  return { count: Math.max(0, Math.round((included - excluded) * recent)), opted_out: audience.include_tags.length > 0 ? 3 : 0 };
}

const RPC: Record<string, (args: Row) => unknown> = {
  app_whatsapp_setup: () => drafts,
  app_whatsapp_cloud_line_save: ({ p_draft }) => {
    const draft = p_draft as Row;
    const facts = lineFacts.find((f) => f.session_name === draft.session_name) ?? { session_name: draft.session_name, verified_name: null, name_status: null, quality_rating: null, messaging_limit: null, checked_at: null };
    Object.assign(facts, { phone_number_id: draft.phone_number_id, waba_id: draft.waba_id });
    if (!lineFacts.includes(facts)) lineFacts.push(facts);
    const existing = drafts.find((d) => d.session_name === draft.session_name);
    const saved = { ...(existing ?? {}), ...draft, provider: 'meta_cloud', pairing_enabled: existing?.pairing_enabled ?? false, version: Number(existing?.version ?? 0) + 1 };
    if (existing) Object.assign(existing, saved); else drafts.push(saved);
    return { ...saved, cloud: facts };
  },
  app_whatsapp_tag_save: ({ p_tag }) => save('app_whatsapp_tags', p_tag as Row, { key: `tag_${tags.length + 1}` }),
  app_whatsapp_tag_delete: ({ p_id }) => { drop('app_whatsapp_tags', (t) => t.id !== p_id); drop('app_whatsapp_chat_tags', (t) => t.tag_id !== p_id); return null; },
  app_whatsapp_chat_tag_set: ({ p_chat, p_tag, p_on }) => {
    drop('app_whatsapp_chat_tags', (t) => !(t.chat_record_id === p_chat && t.tag_id === p_tag));
    if (p_on) chatTags.push({ chat_record_id: p_chat, tag_id: p_tag });
    return chatTags.filter((t) => t.chat_record_id === p_chat).map((t) => t.tag_id);
  },
  app_whatsapp_flow_stats: () => stats,
  app_whatsapp_flow_save: ({ p_flow }) => save('app_whatsapp_flows', p_flow as Row, { status: 'draft', published_version: null, published_at: null }),
  app_whatsapp_flow_set_status: ({ p_id, p_status }) => {
    const row = byId('app_whatsapp_flows', p_id);
    row.status = p_status;
    if (p_status === 'paused') for (const run of runs) if (run.flow_id === p_id) run.status = 'stopped';
    return row;
  },
  app_whatsapp_flow_delete: ({ p_id }) => { drop('app_whatsapp_flows', (f) => f.id !== p_id); return null; },
  app_whatsapp_flow_run_stop: ({ p_run }) => { byId('app_whatsapp_flow_runs', p_run).status = 'stopped'; return null; },
  app_whatsapp_broadcast_audience: ({ p_audience }) => audienceOf(p_audience as Audience),
  app_whatsapp_broadcast_save: ({ p_broadcast }) => save('app_whatsapp_broadcasts', p_broadcast as Row, { status: 'draft', total: 0, scheduled_at: null, finished_at: null, last_error: null }),
  app_whatsapp_broadcast_schedule: ({ p_id, p_at }) => {
    const row = byId('app_whatsapp_broadcasts', p_id);
    const { count } = audienceOf(row.audience as Audience);
    Object.assign(row, { status: p_at ? 'scheduled' : 'sending', scheduled_at: p_at ?? now(), total: count, version: Number(row.version) + 1 });
    addRecipients(String(p_id), [['pending', count]]);
    return row;
  },
  app_whatsapp_broadcast_cancel: ({ p_id }) => Object.assign(byId('app_whatsapp_broadcasts', p_id), { status: 'cancelled' }),
};

const database = {
  from: (table: string) => query(table),
  rpc: (name: string, args: Row = {}) => {
    const handler = RPC[name];
    if (!handler) return Promise.resolve({ data: null, error: { message: `The preview does not simulate ${name}.` } });
    try {
      return Promise.resolve({ data: structuredClone(handler(args)), error: null });
    } catch (err) {
      return Promise.resolve({ data: null, error: { message: err instanceof Error ? err.message : String(err) } });
    }
  },
  auth: { getSession: async () => ({ data: { session: { access_token: 'preview' } }, error: null }) },
} as unknown as SupabaseClient;

// The Wassel lines (gateway) and the line-drop alerts are read through the database client the preview does not
// have; their panels take these sample calls instead.
const setupServices: SetupServices = {
  load: async () => structuredClone(drafts) as unknown as WhatsAppDraft[],
  loadLines: async () => structuredClone(drafts) as unknown as WhatsAppDraft[],
  save: async (draft) => {
    const existing = drafts.find((d) => d.session_name === draft.session_name);
    const saved = { ...draft, version: draft.version + 1 };
    if (existing) Object.assign(existing, saved); else drafts.push(saved as unknown as Row);
    return saved;
  },
  setPairing: async (draft, enabled) => {
    const existing = drafts.find((d) => d.session_name === draft.session_name);
    const saved = { ...draft, pairing_enabled: enabled, inbound_enabled: enabled ? draft.inbound_enabled : false, version: draft.version + 1 };
    if (existing) Object.assign(existing, saved);
    return saved;
  },
  activate: async (session) => {
    const existing = drafts.find((d) => d.session_name === session)!;
    Object.assign(existing, { inbound_enabled: true, version: Number(existing.version) + 1 });
    return structuredClone(existing) as unknown as WhatsAppDraft;
  },
};
const alertPeople = [
  ['مدير المبيعات · نموذج', 'Sales manager · sample'], ['مشرف المبيعات · نموذج', 'Sales supervisor · sample'], ['المسؤول التقني · نموذج', 'Technical admin · sample'],
  ['موظف مبيعات 1 · نموذج', 'Salesperson 1 · sample'], ['موظف مبيعات 2 · نموذج', 'Salesperson 2 · sample'], ['خدمة العملاء · نموذج', 'Customer care · sample'],
  ['مدير المشاريع · نموذج', 'Projects manager · sample'], ['المالية · نموذج', 'Finance · sample'],
].map(([ar, en], i) => ({ id: id(40 + i), name_ar: ar!, name_en: en! }));
let alertSettings: LineAlertSettings = { recipient_user_ids: [id(40), id(42)], grace_minutes: 10, version: 1, people: alertPeople };
const alertsApi: LineAlertsApi = {
  load: async () => structuredClone(alertSettings),
  save: async (recipients: string[], graceMinutes: number) => {
    alertSettings = { ...alertSettings, recipient_user_ids: recipients, grace_minutes: graceMinutes, version: alertSettings.version + 1 };
    return structuredClone(alertSettings);
  },
} as LineAlertsApi;

// ---------------------------------------------------------------- the routes

const PLAN = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360"><rect width="480" height="360" fill="#fbf7f0"/><g fill="none" stroke="#3b2f2a" stroke-width="6"><rect x="20" y="20" width="440" height="320"/><path d="M220 20v150M20 170h300M320 170v170M220 250h100"/></g><g font-family="sans-serif" font-size="18" fill="#3b2f2a"><text x="70" y="100">Bedroom 1</text><text x="300" y="100">Living</text><text x="60" y="260">Bedroom 2</text><text x="240" y="215">Bath</text><text x="360" y="260">Kitchen</text></g></svg>`;

function answer(path: string, body: Row): [number, unknown] {
  switch (path) {
    case '/api/whatsapp/cloud-templates':
      if (body.action === 'sync') return [200, { count: templates.length }];
      if (body.action === 'create') {
        const created = { template_id: String(Date.now()), waba_id: body.waba_id, ...(body.draft as Row), status: 'PENDING', quality_score: null, rejected_reason: null, synced_at: now() };
        templates.push(created);
        return [200, created];
      }
      if (body.action === 'delete') { drop('app_whatsapp_templates', (t) => t.template_id !== body.template_id); return [200, { deleted: true }]; }
      break;
    case '/api/whatsapp/cloud-flow':
      if (body.action === 'publish') {
        const row = byId('app_whatsapp_flows', body.id);
        Object.assign(row, { status: 'active', published_version: row.version, published_at: now() });
        return [200, row];
      }
      if (body.action === 'start') {
        const person = people.find((p) => p.phone === body.phone);
        const run = { id: crypto.randomUUID(), flow_id: body.flow_id, session_name: body.session, status: 'running', trigger: 'manual', started_at: now(), last_error: null, chat_record_id: person ? id(301 + people.indexOf(person)) : null };
        runs.push(run);
        return [200, { run_id: run.id }];
      }
      break;
    case '/api/whatsapp/cloud-send':
      return [200, { wid: `${String(body.phone).replace(/^\+/, '')}@c.us` }];
    case '/api/whatsapp/cloud-read':
      return [200, { read: true }];
    case '/api/whatsapp/cloud-line': {
      const draft = drafts.find((d) => d.session_name === body.session);
      const facts = lineFacts.find((f) => f.session_name === body.session);
      if (!draft || !facts) return [404, { error: 'No such line.' }];
      Object.assign(facts, { verified_name: facts.verified_name ?? 'Sample Homes Care', name_status: 'APPROVED', quality_rating: 'GREEN', messaging_limit: 'TIER_250', checked_at: now() });
      Object.assign(draft, { inbound_enabled: true });
      return [200, { ...draft, cloud: facts }];
    }
  }
  return [404, { error: 'The preview does not simulate this route.' }];
}

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.pathname === '/api/whatsapp/cloud-media') return new Response(new Blob([PLAN], { type: 'image/svg+xml' }));
  if (url.pathname.startsWith('/api/whatsapp/cloud-')) {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Row : {};
    const [status, value] = answer(url.pathname, body);
    return json(status, value);
  }
  if (url.pathname.startsWith('/api/')) return json(200, { changes: [], registrations: [], events: [], messages: [] });
  if (url.origin !== location.origin) throw new Error('Synthetic preview blocks remote requests.');
  return originalFetch(input, init);
};

// ---------------------------------------------------------------- the app around the screens

const switchesOn = { ...whatsappCloudCapability, inboundEnabled: true, sendingEnabled: true, templateSendingEnabled: true, mediaEnabled: true, templateManagementEnabled: true, flowsEnabled: true, broadcastsEnabled: true };
const switchesOff = { ...whatsappCloudCapability, inboundEnabled: false, sendingEnabled: false, templateSendingEnabled: false, mediaEnabled: false, templateManagementEnabled: false, flowsEnabled: false, broadcastsEnabled: false };
const params = new URLSearchParams(location.search);
let switches = params.get('switches') !== 'off';
setPreviewBackend({ database, capability: switches ? switchesOn : switchesOff });

const manager: MyAccess = { user_id: id(1), is_owner: true, kinds: [], model_grants: [], workspaces: [] };
const viewer: MyAccess = {
  user_id: id(1), is_owner: false, kinds: [], model_grants: [],
  workspaces: [{ id: id(20), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions: { 'conversations.view': 'all', 'automations.view': 'all', 'broadcasts.view': 'all' } }],
};
useAccessStore.setState({ me: params.get('role') === 'viewer' ? viewer : manager, status: 'ready', error: '' });

const models = structuredClone(SEED_MODELS);
const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
function row(model: string, n: number, data: Record<string, unknown>) {
  const modelId = models.find((m) => m.name === model)!.id;
  records[modelId]!.push({ id: id(n), model_id: modelId, data, created_at: at(-60 * 24 * 20), updated_at: at(-2), version: 1 });
}
row('all_projects', 101, { project_name: 'مساكن الواحة · نموذج', name_en: 'Oasis Residences · sample' });
people.forEach((p, i) => {
  row('clients', 201 + i, { client_name: p.name, phone_number: p.phone, main_project_id: id(101), client_stage: 'تواصل واتساب', client_status: 'مهتم', creation_source: 'whatsapp' });
  row('chats', 301 + i, { wid: p.wid, name: p.name, phone: p.phone, kind: 'user', status: 'active', client_link: id(201 + i), device_id: LINE, last_message_at: at(-p.minutesAgo), last_message_flow: 'in', last_message_preview: p.preview, unread_count: p.unread });
});
const user = { id: id(1), name_ar: 'مدير المبيعات · نموذج', name_en: 'Sales manager · sample', email: 'sample@example.invalid', profile_id: id(10), role_assignments: [], is_active: true, created_at: at(-90), updated_at: at(-90) } as User;
const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: at(-90), updated_at: at(-90) } as Profile;
const language = params.get('lang') === 'en' ? 'en' : 'ar';
void i18n.changeLanguage(language);
useAppStore.setState({
  initialized: true, currentUserId: user.id, language, users: [user], profiles: [profile], models, records,
  waDevices: [{ device_id: LINE, phone: '+966500000010', friendly_name_ar: 'الخط الرسمي للمبيعات', friendly_name_en: 'Official sales line', is_default: true, is_operations: false, is_active: true, provider: 'meta_cloud', session_name: LINE, created_at: at(-90), updated_at: at(-90) }],
  waDevicesLive: [], waDevicesLoaded: true, chatMessages: { [people[0]!.wid]: thread },
  subscribeToAllChats: () => {}, unsubscribeFromAllChats: () => {}, markChatAsRead: () => {},
  loadChatsFromHaberchat: async () => {}, loadMessagesForChat: async () => ({ hasMore: false }),
  loadMessageProjects: async () => {}, loadLinkEngagement: async () => {},
  saveRecord: async () => ({ status: 'conflict', kind: 'hard_stop', message: 'Preview: writes disabled.' }),
});

const SCREENS: Array<{ path: string; en: string; ar: string }> = [
  { path: `/model/chats/${id(301)}`, en: 'Conversation', ar: 'المحادثة' },
  { path: '/settings/whatsapp?tab=flows', en: 'Flows', ar: 'المسارات' },
  { path: '/builder', en: 'Flow builder', ar: 'منشئ المسار' },
  { path: '/settings/whatsapp?tab=broadcasts', en: 'Broadcasts', ar: 'الرسائل الجماعية' },
  { path: '/settings/whatsapp?tab=templates', en: 'Templates', ar: 'القوالب' },
  { path: '/settings/whatsapp?tab=tags', en: 'Tags', ar: 'الوسوم' },
  { path: '/settings/whatsapp?tab=official', en: 'Official lines', ar: 'الخطوط الرسمية' },
];

function Builder() {
  const ar = useAppStore((s) => s.language === 'ar');
  const canManage = useAccessStore((s) => s.me?.is_owner ?? false);
  const navigate = useNavigate();
  // ?flow=603 opens the draft with a mistake in it.
  const wanted = new URLSearchParams(useLocation().search).get('flow');
  const flow = flows.find((f) => f.id === id(Number(wanted))) ?? flows[0];
  return <FlowBuilder key={`${String(ar)}:${String(flow?.id)}`} initial={structuredClone(flow) as unknown as CloudFlow} ar={ar} canManage={canManage} onClose={() => navigate('/flows')} />;
}

function Shell() {
  const ar = useAppStore((s) => s.language === 'ar');
  const role = useAccessStore((s) => (s.me?.is_owner ? 'manager' : 'viewer'));
  const navigate = useNavigate();
  const location = useLocation();
  const [mount, setMount] = useState(0);
  useEffect(() => { document.documentElement.dir = ar ? 'rtl' : 'ltr'; document.documentElement.lang = ar ? 'ar' : 'en'; }, [ar]);
  const here = `${location.pathname}${location.search}`;
  const chip = 'shrink-0 rounded-full border border-white/40 px-3 py-1';
  return (
    <div style={{ '--app-height': 'calc(100dvh - 92px)' } as React.CSSProperties}>
      <header className="flex h-[92px] flex-col justify-center gap-2 bg-chocolate px-4 text-xs text-white">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">LOCAL PREVIEW · SAMPLE DATA · NO LIVE ACTIONS</span>
          <span className="ms-auto flex gap-2">
            <button type="button" className={chip} onClick={() => { const next = ar ? 'en' : 'ar'; useAppStore.setState({ language: next }); void i18n.changeLanguage(next); setMount((n) => n + 1); }}>العربية / English</button>
            <button type="button" className={chip} onClick={() => { switches = !switches; setPreviewBackend({ database, capability: switches ? switchesOn : switchesOff }); setMount((n) => n + 1); }}>{switches ? 'Switches: on' : 'Switches: off'}</button>
            <button type="button" className={chip} onClick={() => { useAccessStore.setState({ me: role === 'manager' ? viewer : manager }); setMount((n) => n + 1); }}>{role === 'manager' ? 'Role: manager' : 'Role: view only'}</button>
          </span>
        </div>
        <nav className="tab-row flex gap-2">
          {SCREENS.map((s) => (
            <button key={s.path} type="button" className={`${chip} ${here === s.path ? 'bg-white text-chocolate' : ''}`} onClick={() => navigate(s.path)}>{ar ? s.ar : s.en}</button>
          ))}
        </nav>
      </header>
      <main key={mount} className="px-4 pt-6 md:p-6">
        <Routes>
          <Route path="/model/chats" element={<ChatsSplitPage />} />
          <Route path="/model/chats/:recordId" element={<ChatsSplitPage />} />
          <Route path="/flows" element={<FlowsPage />} />
          <Route path="/builder" element={<Builder />} />
          <Route path="/broadcasts" element={<BroadcastsPage />} />
          <Route path="/settings/whatsapp" element={<WhatsAppSetupServicesContext.Provider value={setupServices}>
            <LineAlertsApiContext.Provider value={alertsApi}><WhatsAppSettingsPage /></LineAlertsApiContext.Provider>
          </WhatsAppSetupServicesContext.Provider>} />
          <Route path="*" element={<Navigate to={SCREENS[0]!.path} replace />} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><HashRouter><Shell /></HashRouter></React.StrictMode>);
