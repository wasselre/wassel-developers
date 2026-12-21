/**
 * Labelled sample data for the WhatsApp inbox (Chats) on the design standard: chats, their messages, clients with
 * preferences, follow-ups (one late, one waiting on the customer, and an
 * older call three days late behind Sara's WhatsApp task), projects and chat templates. Everything is marked
 * «(تجريبي)» / "(sample)". No network, no Supabase: the preview answers every store action from this data.
 */
import { SEED_MODELS } from '@/data/seedModels';
import type { AppRecord, ChatMessage, Profile, User } from '@/types';

export type ChatsStatus = 'ready' | 'loading' | 'empty' | 'failed';

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const CHAT_IDS = {
  client: id(301),
  waiting: id(302),
  resolved: id(303),
  other: id(309),
  long: id(310),
} as const;

export const TEMPLATE_IDS = { contact: id(501), project: id(502), media: id(503) } as const;

const modelId = (name: string) => {
  const model = SEED_MODELS.find((m) => m.name === name);
  if (!model) throw new Error(`The seed models have no ${name}.`);
  return model.id;
};

export function buildChatsFixture({ status = 'ready', now = new Date(), origin = '', many = false, official = false, manyProjects = false }: { status?: ChatsStatus; now?: Date; origin?: string; many?: boolean; official?: boolean; manyProjects?: boolean } = {}) {
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
  // Riyadh calendar days (C4), whatever the hour and the machine's time zone: «أمس» is Riyadh's yesterday and the
  // newest messages stay on Riyadh's today, even a minute after midnight.
  const RIYADH = 3 * 3_600_000;
  const todayStart = Math.floor((now.getTime() + RIYADH) / 86_400_000) * 86_400_000 - RIYADH;
  const sinceMidnight = now.getTime() - todayStart;
  const yesterdayAt = (minutesAfterMidnight: number) => new Date(todayStart - 86_400_000 + minutesAfterMidnight * 60_000).toISOString();
  // `minutes` before now, but never before today's midnight (then a share of today so far, keeping the order).
  const todayAgo = (minutes: number) => new Date(Math.max(now.getTime() - minutes * 60_000, todayStart + sinceMidnight * (1 - minutes / 60))).toISOString();
  const records: Record<string, AppRecord[]> = Object.fromEntries(SEED_MODELS.map((m) => [m.id, []]));
  const row = (model: string, n: number, data: Record<string, unknown>, extra: Partial<AppRecord> = {}) => {
    records[modelId(model)]!.push({ id: id(n), model_id: modelId(model), data, created_at: at(-60 * 24 * 3), updated_at: at(-30), version: 1, ...extra });
  };

  row('all_projects', 101, { project_name: 'واحة النرجس (تجريبي)', name_en: 'Narjis Oasis (sample)' });
  row('all_projects', 102, { project_name: 'سكن الملقا 2 (تجريبي)', name_en: 'Malqa Living 2 (sample)' });
  // ?projects=many: 46 projects in all, as on TEST, so the main project list is long enough to reach the composer.
  if (manyProjects) for (let n = 1; n <= 44; n += 1) row('all_projects', 4000 + n, { project_name: `مشروع تجريبي ${n}`, name_en: `Sample project ${n}` });
  row('our_projects', 111,{ project_name: 'واحة النرجس (تجريبي)', project: id(101) });
  row('our_projects', 112, { project_name: 'سكن الملقا 2 (تجريبي)', project: id(102) });
  for (const n of [1, 2]) row('units', 130 + n, { project_id: id(102), unit_number: `A-${n}`, unit_code: `U-013${n}`, unit_type: 'شقة', unit_status: n === 1 ? 'available' : 'sold', bedrooms: 2 + n, bathrooms: 2, unit_area: 120 + n * 10, total_price: 900_000 + n * 50_000 });

  const clients = [
    { n: 201, name: 'سارة القحطاني (تجريبي)', phone: '+966500000001', stage: 'تواصل واتساب', status: 'مهتم' },
    { n: 202, name: 'نورة العتيبي (تجريبي)', phone: '+966500000002', stage: 'تواصل واتساب', status: 'مهتم' },
    { n: 203, name: 'عبدالله السبيعي (تجريبي)', phone: '+966500000003', stage: 'تواصل واتساب', status: 'مهتم' },
  ];
  for (const c of clients) {
    row('clients', c.n, {
      client_name: c.name, phone_number: c.phone, client_owner: id(1), main_project_id: id(101),
      client_stage: c.stage, client_status: c.status, preferred_unit_type: ['شقة'], preferred_bedrooms: { min: 3, max: 4 },
      budget: { min: 1_200_000, max: 1_500_000 }, creation_source: 'whatsapp',
    });
  }

  if (status !== 'empty') {
    row('chats', 301, {
      wid: '966500000001@c.us', name: 'سارة', phone: '+966500000001', kind: 'user', status: 'active', client_link: id(201),
      device_id: 'app_sales', last_message_at: todayAgo(8), last_message_flow: 'in',
      last_message_preview: 'إيه لو سمحت. وهل في دفعة أولى أقل من 10%؟', unread_count: 2,
    });
    row('chats', 302, {
      wid: '966500000002@c.us', name: 'نورة', phone: '+966500000002', kind: 'user', status: 'active', client_link: id(202),
      device_id: 'app_sales', last_message_at: at(-90), last_message_flow: 'out', last_message_preview: 'بانتظار تأكيد الوقت المناسب', unread_count: 0,
    });
    row('chats', 303, {
      wid: '966500000003@c.us', name: 'عبدالله', phone: '+966500000003', kind: 'user', status: 'resolved', client_link: id(203),
      device_id: 'app_sales', last_message_at: at(-60 * 26), last_message_flow: 'in', last_message_preview: 'شكراً، تم الحجز', unread_count: 0,
    });
    row('chats', 309, {
      wid: '966500000009@c.us', name: 'رقم جديد (تجريبي)', phone: '+966500000009', kind: 'user', status: 'active',
      device_id: 'app_sales', last_message_at: at(-60 * 24 * 4), last_message_flow: 'in', last_message_preview: 'أرغب بالتواصل مع المبيعات', unread_count: 1,
    });
    row('chats', 310, {
      wid: '966500000010@c.us', name: 'A long sample name that keeps going to check the row on a narrow phone (sample)', phone: '+966500000010',
      kind: 'user', status: 'archived', device_id: 'app_sales', last_message_at: at(-60 * 24 * 40), last_message_flow: 'out',
      last_message_preview: 'A long sample preview that keeps going and going so the row must cut it with an ellipsis (sample)', unread_count: 120,
    });
  }

  // Sales V1 S0.2 (?lines=both): one chat on an official (Meta) line, so the list shows both kinds of line.
  if (official && status !== 'empty') {
    row('chats', 311, {
      wid: '966500000011@c.us', name: 'ريم (تجريبي)', phone: '+966500000011', kind: 'user', status: 'active',
      device_id: 'app_official', last_message_at: todayAgo(30), last_message_flow: 'in', last_message_preview: 'مرحباً، وصلني إعلانكم', unread_count: 1,
    });
  }

  // DC-UI-2: a long list (?rows=many): 14 older contacts, the oldest ones unread, so the list's last rows carry
  // the hidden unread labels as on TEST.
  if (many && status !== 'empty') {
    for (let k = 0; k < 14; k += 1) {
      const n = 320 + k;
      row('chats', n, {
        wid: `9665000001${String(k).padStart(2, '0')}@c.us`, name: `جهة اتصال ${k + 1} (تجريبي)`, phone: `+9665000001${String(k).padStart(2, '0')}`,
        kind: 'user', status: 'active', device_id: 'app_sales', last_message_at: at(-60 * 24 * (6 + k)), last_message_flow: 'in',
        last_message_preview: 'رسالة قديمة (تجريبي)', unread_count: k >= 10 ? k - 8 : 0,
      });
    }
  }

  // Sara's task is late by about two hours; Noura's waits on the customer.
  row('followups', 401, {
    client_id: id(201), client_name: 'سارة القحطاني (تجريبي)', client_phone: '+966500000001', sales_rep: id(1),
    followup_type: ['whatsapp_follow_up'], followup_status: 'in_progress', scheduled_datetime: at(-125), whatsapp_state: 'replied', followup_number: 1,
  });
  // BW-W3A-9: an older call for Sara, three days late, stays open behind the newer WhatsApp task the bar shows.
  row('followups', 403, {
    client_id: id(201), client_name: 'سارة القحطاني (تجريبي)', client_phone: '+966500000001', sales_rep: id(1),
    followup_type: ['no_show_recovery_call'], followup_status: 'open', scheduled_datetime: at(-60 * 24 * 3 - 30), followup_number: 1,
  }, { created_at: at(-60 * 24 * 4) });
  // DC-UI-3: Noura's bar task is on time, but an older call of hers is four days late.
  row('followups', 404, {
    client_id: id(202), client_name: 'نورة العتيبي (تجريبي)', client_phone: '+966500000002', sales_rep: id(1),
    followup_type: ['no_show_recovery_call'], followup_status: 'open', scheduled_datetime: at(-60 * 24 * 4 - 30), followup_number: 1,
  }, { created_at: at(-60 * 24 * 5) });
  row('followups', 402, {
    client_id: id(202), client_name: 'نورة العتيبي (تجريبي)', client_phone: '+966500000002', sales_rep: id(1),
    followup_type: ['whatsapp_follow_up'], followup_status: 'in_progress', scheduled_datetime: at(120), whatsapp_state: 'message_sent_waiting_response', followup_number: 1,
  });

  row('chat_templates', 501, {
    name: 'ترحيب بعميل جديد (تجريبي)', category: 'contact', language: 'ar', tags: ['ترحيب'],
    body_ar: 'أهلاً بك، معك عبدالله من فريق المبيعات. كيف أخدمك؟ (تجريبي)', body_en: '',
  });
  row('chat_templates', 502, {
    name: 'واحة النرجس (تجريبي)', category: 'project', language: 'both', tags: ['project'], project_id: id(101),
    body_ar: 'واحة النرجس: شقق 3 غرف من 1,340,000 ريال. (تجريبي)', body_en: 'Narjis Oasis: 3-room flats from SAR 1,340,000. (sample)',
    // Same-origin images: the preview loads nothing from another origin.
    project_image_file_ids: [`${origin}/brand/wassel-symbol-earth.svg`, `${origin}/brand/wassel-symbol-earth.svg?second`],
  });
  row('chat_templates', 503, {
    name: 'المخطط (تجريبي)', category: 'project', language: 'ar', tags: [], body_ar: 'مخطط المشروع مرفق. (تجريبي)',
    media_kind: 'document', media_file_id: 'sample-plan.pdf', media_mime: 'application/pdf', media_size: 1_200_000, media_filename: 'المخطط (تجريبي).pdf',
  });

  const message = (n: number, wid: string, flow: 'in' | 'out', date: string, body: string | null, extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id: `sample-${n}`, chat_wid: wid, device_id: 'app_sales', flow, kind: 'text', body, from_phone: flow === 'in' ? wid.split('@')[0]! : null,
    to_phone: null, ack: flow === 'out' ? 'read' : null, date, media_file_id: null, media_mime: null, media_size: null,
    media_caption: null, reference: null, quoted: null, ...extra,
  });
  const sara = '966500000001@c.us';
  const messages: Record<string, ChatMessage[]> = status === 'empty' ? {} : {
    [sara]: [
      message(1, sara, 'in', yesterdayAt(14 * 60 + 20), '3 غرف، والميزانية حول مليون ونص (تجريبي)'),
      message(2, sara, 'out', yesterdayAt(14 * 60 + 23), 'عندنا خيارات مناسبة لك. أرسل لك المخطط والأسعار؟ (تجريبي)'),
      message(3, sara, 'out', yesterdayAt(14 * 60 + 24), 'واحة النرجس: شقق 3 غرف من 1,340,000 ريال. (تجريبي)', { project_id: id(101) }),
      message(4, sara, 'in', yesterdayAt(14 * 60 + 30), null, { kind: 'call_log', subtype: 'voice' }),
      message(5, sara, 'in', yesterdayAt(14 * 60 + 40), null, {
        kind: 'document', media_file_id: 'wf_sample/doc-1.pdf', media_mime: 'application/pdf', media_size: 5_452_595, media_filename: 'هوية العميل (تجريبي).pdf',
      }),
      message(6, sara, 'out', todayAgo(30), 'هذه خطة الدفع المحدثة. (تجريبي)', {
        ack: 'failed', send_error: { code: 131026, title: null, details: null } as ChatMessage['send_error'],
      }),
      message(7, sara, 'in', todayAgo(8), 'إيه لو سمحت. وهل في دفعة أولى أقل من 10%؟ (تجريبي)', {
        quoted: { wid: 'sample-2', body: 'عندنا خيارات مناسبة لك. أرسل لك المخطط والأسعار؟ (تجريبي)', kind: 'text' } as ChatMessage['quoted'],
      }),
      message(8, sara, 'in', todayAgo(7), '\u{1F44D}', { kind: 'reaction', quoted: { wid: 'sample-2', body: null, kind: 'text' } as ChatMessage['quoted'] }),
    ],
  };

  const user = {
    id: id(1), name_ar: 'عبدالله (تجريبي)', name_en: 'Abdullah (sample)', email: 'sample@example.invalid', profile_id: id(10),
    role_assignments: [], is_active: true, created_at: at(-60 * 24 * 90), updated_at: at(-60 * 24 * 90),
  } as unknown as User;
  const profile = {
    id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [],
    created_at: at(-60 * 24 * 90), updated_at: at(-60 * 24 * 90),
  } as unknown as Profile;

  return { records, messages, user, profile, models: status === 'failed' ? SEED_MODELS.filter((m) => m.name !== 'chat_templates') : SEED_MODELS };
}
