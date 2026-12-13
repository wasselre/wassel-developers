import { SEED_MODELS } from '@/data/seedModels';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { FinderMatch, FinderResponse } from '@/lib/matching/projectFinder';
import type { SendContext } from '@/lib/projectSend/client';
import type { AppModel, AppRecord, Profile, User } from '@/types';

/**
 * Synthetic data for the follow-up workspace and the follow-up project finder preview and its rendered check.
 * Labelled sample people, clients and projects only: no real contacts, no credentials. Modelled on
 * src/dev/screens/clientpage/fixture.ts and the older src/dev/bookingCallPreview.tsx.
 */
export type FollowupsStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';
export type FollowupsAccess = 'edit' | 'view';

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const FOLLOWUPS_REP_ID = id(1);
/** A booking call two hours late, with preferences and saved options. */
export const TASK_BOOKING = id(301);
/** A WhatsApp follow-up in a sequence, with the catalogue's suggested message, before any message was sent. */
export const TASK_WHATSAPP = id(302);
/** A missed call from a number that is not a client yet: who called comes first. */
export const TASK_INCOMING = id(303);
/** A no-show recovery call on a booked appointment. */
export const TASK_RECOVERY = id(304);
/** A completed booking call (read-only). */
export const TASK_DONE = id(305);
/** The call for a client who returned on the day agreed when they were retired. */
export const TASK_RETURNED = id(306);
/** A follow-up nobody has (the empty state: not found). */
export const TASK_MISSING = id(399);
export const CLIENT_SARA = id(201);
export const CALL_MISSED = id(701);

/** The models the follow-up screens read or write, each with its own view / edit / create keys. */
const GRANTED_MODELS = ['followups', 'clients', 'appointments', 'visits', 'client_property_options', 'all_projects', 'our_projects', 'units'];

function access(status: FollowupsStatus, level: FollowupsAccess): MyAccess {
  const permissions: Record<string, GrantScope> = {};
  if (status !== 'no-access') {
    permissions['client_summary.view'] = 'own';
    for (const name of GRANTED_MODELS) {
      permissions[`${name}.view`] = 'own';
      if (level === 'edit' || name !== 'followups') { permissions[`${name}.edit`] = 'own'; permissions[`${name}.create`] = 'own'; }
    }
  }
  return {
    user_id: FOLLOWUPS_REP_ID,
    is_owner: false,
    kinds: [],
    model_grants: GRANTED_MODELS.map((model) => ({ model, kind: 'sales', view: `${model}.view`, edit: `${model}.edit`, delete: `${model}.delete`, hidden: false, guarded: {} })),
    workspaces: [{ id: id(30), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions }],
  };
}

/** A drawn building, served by the development server only. */
const PHOTO = typeof window === 'undefined' ? null : new URL('/src/dev/sample-building.svg', window.location.origin).href;
const PLAN = typeof window === 'undefined' ? null : new URL('/src/dev/sample-plan.svg', window.location.origin).href;
/** Made-up places for ?projects=many: names that overlap on the map, as a real district's do, and one by each edge. */
const MANY: Array<[string, number, number]> = [['واحة الربيع', 24.8120, 46.6460], ['واحة الربيع 2', 24.8126, 46.6500], ['بيوت الندى', 24.8112, 46.6535], ['دار الياسمين - المرحلة الثانية', 24.7230, 46.7020],
  ['مساكن الشرق', 24.8240, 46.8420], ['حي الغرب', 24.6420, 46.5560], ['تلال الجنوب', 24.5760, 46.7080], ['قمة الشمال', 24.8930, 46.6050]];
/** ?projects=wide: the same and others far away, from the Red Sea to the Gulf, as a real company's projects lie. */
const FAR: Array<[string, number, number]> = [['شاطئ جدة', 21.6120, 39.1480], ['أبراج جدة', 21.5430, 39.1980], ['نسيم مكة', 21.4010, 39.8520], ['واحة المدينة', 24.4810, 39.6010], ['ربى القصيم', 26.3310, 43.9700], ['خليج الدمام', 26.4120, 50.0970], ['ضاحية الخبر', 26.2110, 50.1820]];
/** Riyadh's larger districts, about where they are, so the local map carries names as the app's does (no database here). */
const DISTRICTS: Array<[string, string, number, number]> = [['الملقا', 'Al Malqa', 24.806, 46.598], ['النرجس', 'An Narjis', 24.851, 46.672], ['الياسمين', 'Al Yasmin', 24.826, 46.642], ['القيروان', 'Al Qirawan', 24.866, 46.572], ['العارض', 'Al Arid', 24.903, 46.640],
  ['حطين', 'Hittin', 24.765, 46.600], ['العليا', 'Al Olaya', 24.694, 46.685], ['الروضة', 'Ar Rawdah', 24.737, 46.771], ['قرطبة', 'Qurtubah', 24.812, 46.737], ['الرمال', 'Ar Rimal', 24.868, 46.850], ['النسيم', 'An Nasim', 24.732, 46.832], ['الملز', 'Al Malaz', 24.664, 46.736],
  ['السويدي', 'As Suwaidi', 24.592, 46.664], ['الشفا', 'Ash Shifa', 24.552, 46.690], ['العزيزية', 'Al Aziziyah', 24.585, 46.768], ['طويق', 'Tuwaiq', 24.583, 46.545], ['لبن', 'Laban', 24.633, 46.565], ['عرقة', 'Irqah', 24.690, 46.588], ['السلي', 'As Sulay', 24.662, 46.838], ['منفوحة', 'Manfuhah', 24.612, 46.726]];
export const sampleDistricts = () => DISTRICTS.map(([name, name_en, lat, lng], i) => ({ district_id: id(740 + i), name, name_en, geojson: { type: 'Polygon', coordinates: [[[lng - 0.022, lat - 0.018], [lng + 0.022, lat - 0.018], [lng + 0.022, lat + 0.018], [lng - 0.022, lat + 0.018]]] } }));

export function buildFollowupsFixture({ status = 'ready', access: level = 'edit', now = Date.now(), many = false, wide = false }: {
  status?: FollowupsStatus;
  access?: FollowupsAccess;
  now?: number;
  /** More projects, with places, for the map and the cards. */
  many?: boolean;
  wide?: boolean;
} = {}) {
  const models: AppModel[] = structuredClone(SEED_MODELS);
  for (const [name, n] of [['cities', 720], ['districts', 721]] as const) {
    if (!models.some((m) => m.name === name)) models.push({ ...SEED_MODELS[0]!, id: id(n), name, schema: { sections: [], section_selector_field_id: null } });
  }
  const model = (name: string) => models.find((m) => m.name === name)!;
  // The loss reasons, as companies have them (the seed models leave the field out).
  const reasons = [['price', 'السعر', 'Price'], ['location', 'الموقع', 'Location'], ['not_serious', 'غير جاد', 'Not Serious'], ['other', 'أخرى', 'Other']];
  model('followups').schema.sections[0]!.fields.push({ id: 'lost_reason', name: 'lost_reason', label_ar: 'سبب الخسارة', label_en: 'Lost reason', type: 'dropdown',
    options: reasons.map(([value, label_ar, label_en]) => ({ id: value, value, label_ar, label_en })) } as unknown as AppModel['schema']['sections'][number]['fields'][number]);
  const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  const row = (name: string, n: number, data: Record<string, unknown>) => {
    const record = { id: id(n), model_id: model(name).id, data, created_at: at(-24 * 40), updated_at: at(-1), version: 1 } as AppRecord;
    records[record.model_id]!.push(record);
    return record;
  };

  row('cities', 601, { name_ar: 'الرياض', name_en: 'Riyadh', display_name: 'الرياض' });
  row('districts', 602, { name_ar: 'حي الشمال · نموذج', name_en: 'North district · Sample', city_lookup: id(601), centroid_lat: 24.8, centroid_lng: 46.6 });
  row('all_projects', 101, { project_name: 'مشروع الشمال · نموذج', location: { city: id(601), district: id(602) }, unit_types: ['شقة'], construction_status: 'ready',
    payment_plan_schedule: [{ plan: 'خطة تجريبية', down: 20, before_handover: 0, on_handover: 80, after_handover: 0 }] });
  row('all_projects', 102, { project_name: 'مشروع الشرق · نموذج', location: { city: id(601) }, unit_types: ['شقة'] });
  if (many) {
    for (const [i, [project_name, latitude, longitude]] of [...MANY, ...(wide ? FAR : [])].entries()) {
      row('all_projects', 120 + i, { project_name: `${project_name} · نموذج`, latitude, longitude, main_image: i === 1 ? null : PHOTO, location: { city: id(601), district: id(602) }, unit_types: ['apartment'], construction_status: i % 2 ? 'structure' : 'ready',
        handover_date: i === 3 ? '2027-09-30' : null, inventory_counts: { total: 40 + i, open: 12 + i, sold: 20, reserved: 8, price_range: i === 6 ? null : i === 7 ? { min: 12_450_000, max: 118_900_000 } : { min: 870_000 + i * 10_000, max: 1_890_000 }, area_range: { min: 114, max: 186 } } });
      for (const n of [0, 1]) row('units', 800 + i * 2 + n, { project_id: id(120 + i), unit_number: String(101 + n), unit_code: `U-0${800 + i * 2 + n}`, unit_type: 'شقة', unit_status: 'available', bedrooms: 3 + n, bathrooms: 3, unit_area: 150 + n * 20, total_price: i === 6 ? null : i === 2 ? 1_900_000 : 1_150_000 + n * 90_000,
        unit_plan: n === 0 ? PLAN : null, notes: n === 0 ? 'ملاحظة تجريبية على الوحدة.' : null, payment_plans: n === 0 ? [{ plan: 'خطة تجريبية', down: 20, before_handover: 30, on_handover: 50, after_handover: 0 }, { plan: 'كاش', down: 100, before_handover: 0, on_handover: 0, after_handover: 0 }] : [] });
    }
  }
  row('our_projects', 111, { project: id(101) });
  row('our_projects', 112, { project: id(102) });
  row('units', 501, { project_id: id(101), unit_code: 'N-101', unit_type: 'شقة', unit_status: 'available', bedrooms: 3, bathrooms: 3, unit_area: 160, total_price: 1_200_000,
    payment_plans: [{ plan: 'خطة تجريبية', down: 20, before_handover: 0, on_handover: 80, after_handover: 0 }] });
  // Cheaper than what suits the client, but too small, and one that is sold: both belong after the units that suit.
  row('units', 504, { project_id: id(101), unit_code: 'N-090', unit_type: 'شقة', unit_status: 'available', bedrooms: 2, bathrooms: 2, unit_area: 110, total_price: 900_000 });
  row('units', 505, { project_id: id(101), unit_code: 'N-103', unit_type: 'شقة', unit_status: 'sold', bedrooms: 3, bathrooms: 3, unit_area: 150, total_price: 1_000_000 });
  row('units', 502, { project_id: id(101), unit_code: 'N-102', unit_type: 'شقة', unit_status: 'available', bedrooms: 4, bathrooms: 4, unit_area: 190, total_price: 1_400_000 });
  row('units', 503, { project_id: id(102), unit_code: 'E-201', unit_type: 'شقة', unit_status: 'available', bedrooms: 3, bathrooms: 2, unit_area: 150, total_price: 1_100_000 });

  row('clients', 201, {
    client_name: 'سارة · عميلة تجريبية', client_id: 'TEST-201', phone_number: '+966500000201', client_owner: FOLLOWUPS_REP_ID,
    client_stage: 'الاتصال لحجز موعد', client_status: 'مهتم', preferred_unit_type: ['شقة'], preferred_bedrooms: { min: 3 }, budget: { max: 1_500_000 },
    location: { zone: 'north' }, purchase_objective: 'سكن',
  });
  row('clients', 202, {
    client_name: 'هند · عميلة تجريبية', client_id: 'TEST-202', phone_number: '+966500000202', client_owner: FOLLOWUPS_REP_ID,
    client_stage: 'موعد زيارة', client_status: 'متابعة',
  });

  row('followups', 301, {
    client_id: id(201), client_phone: '+966500000201', sales_rep: FOLLOWUPS_REP_ID, followup_type: ['appointment_booking_call'],
    followup_status: 'open', scheduled_datetime: at(-2), followup_number: 2, priority: 'عالية',
  });
  row('followups', 302, {
    client_id: id(201), client_phone: '+966500000201', sales_rep: FOLLOWUPS_REP_ID, followup_type: ['whatsapp_follow_up'],
    followup_status: 'open', scheduled_datetime: at(3), followup_number: 1, sequence_step: 2, sequence_steps: 4, sequence_day: 3,
    suggested_message_ar: 'مرحباً {{client}}، هذا {{salesperson}} من {{company}}. هل اطلعت على تفاصيل المشروع؟',
    suggested_message_en: 'Hello {{client}}, this is {{salesperson}} from {{company}}. Did you see the project details?',
  });
  row('followups', 303, {
    caller_phone: '+966500000303', sales_rep: FOLLOWUPS_REP_ID, followup_type: ['register_call_result'], followup_status: 'open',
    scheduled_datetime: at(-1), call_missed: true, call_count: 2, last_call_at: at(-1), missed_call_id: id(701),
  });
  row('followups', 304, {
    client_id: id(202), client_phone: '+966500000202', sales_rep: FOLLOWUPS_REP_ID, followup_type: ['no_show_recovery_call'],
    followup_status: 'open', scheduled_datetime: at(1), followup_number: 1, appointment_id: id(401),
  });
  row('followups', 305, {
    client_id: id(201), client_phone: '+966500000201', sales_rep: FOLLOWUPS_REP_ID, followup_type: ['appointment_booking_call'],
    followup_status: 'completed', call_result: 'no_answer', actual_datetime: at(-26), scheduled_datetime: at(-27), followup_number: 1,
  });
  row('followups', 306, {
    client_id: id(201), sales_rep: FOLLOWUPS_REP_ID, followup_type: ['follow_up_call_after_visit'],
    followup_status: 'open', scheduled_datetime: at(1), followup_number: 1, next_action_rule: 'client_return',
    client_return_note: 'يشتري بعد انتهاء العام الدراسي', client_return_by: FOLLOWUPS_REP_ID,
  });
  row('appointments', 401, { client_id: id(202), appointment_date: at(-20), appointment_status: 'no_show', project_id: id(111), sales_rep: FOLLOWUPS_REP_ID });
  row('client_property_options', 551, { client_id: id(201), source_type: 'project', source_id: id(101), source_name: 'مشروع الشمال · نموذج', status: 'suitable', added_from: 'manual' });

  // Loading: the login read has not landed yet, so no follow-up is in the store.
  if (status === 'loading') records[model('followups').id] = [];
  const finalModels = status === 'failed' ? models.filter((m) => m.name !== 'followups') : models;
  const stamp = at(-24 * 120);
  const users = [{ id: FOLLOWUPS_REP_ID, name_ar: 'مستشار تجريبي', name_en: 'Sample rep' }]
    .map((user) => ({ ...user, email: 'rep@example.invalid', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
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
    currentUserId: FOLLOWUPS_REP_ID,
    initialized: status !== 'loading',
    access: access(status, level),
  };
}

/** The saved client summary the context card shows (synthetic). */
export const SAMPLE_SUMMARY = {
  ar: '**نموذج توضيحي**\n- تبحث عن شقة من 3 غرف شمال الرياض بميزانية حتى 1.5 مليون.\n- سألت عن دفعة أولى أقل من 10%.',
  en: '**Synthetic briefing**\n- Wants a 3-bedroom apartment in north Riyadh, budget up to SAR 1.5m.\n- Asked about a down payment under 10%.',
};

/** The send-a-project context: the rep's line is linked, two projects have messages, one has a price list. */
export function sendContext(clientId: string | null, now = Date.now(), many = false): SendContext {
  return {
    line: { session: 'preview', phone: '+966500000999', label_ar: 'خط المبيعات التجريبي', label_en: 'Sample sales line', ready: true },
    client: { id: clientId, name: 'سارة · عميلة تجريبية', phone: '+966500000201', main_project_id: id(101), interest_project_id: null },
    projects: [
      { project_id: id(101), name: 'مشروع الشمال · نموذج', body_ar: 'تفاصيل مشروع الشمال (نموذج).', body_en: 'North project details (sample).', file_ids: [id(901)], source: 'manual', updated_at: null,
        files: [{ id: id(901), name: 'قائمة الأسعار.pdf', mime: 'application/pdf', category: 'price_list', size_bytes: 1000 }] },
      { project_id: id(102), name: 'مشروع الشرق · نموذج', body_ar: 'تفاصيل مشروع الشرق (نموذج).', body_en: '', file_ids: [], source: 'manual', updated_at: null, files: [] },
      // ?projects=many: every second one has a saved message, so both states of the send button show.
      ...(many ? MANY.flatMap(([name], i) => (i % 2 ? [] : [{ project_id: id(120 + i), name: `${name} · نموذج`, body_ar: `تفاصيل ${name} (نموذج).`, body_en: '', file_ids: [], source: 'manual' as const, updated_at: null, files: [] }])) : []),
    ],
    sends: [
      { id: id(951), project_id: id(102), project_name: 'مشروع الشرق · نموذج', lang: 'ar', status: 'sent', files: 0, created_at: new Date(now - 26 * 3_600_000).toISOString(), sent_by: FOLLOWUPS_REP_ID, error: null },
    ],
  };
}

function match(n: number, name: string, score: number, extra: Partial<FinderMatch> = {}): FinderMatch {
  return {
    project_id: id(n), project_name: name, source: 'our_projects', score, match_band: score >= 90 ? 'strong' : 'good', match_type: 'exact',
    group: 'exact_district_matches', distance_km: null, geo_confidence: 'high', geo_status: 'verified_match', data_gaps: [], mismatch_warnings: [],
    facts: { city: 'الرياض', district: 'حي الشمال · نموذج', unit_types: ['apartment'], price_range: { min: 1_100_000, max: 1_400_000 }, area_range: { min: 150, max: 190 },
      bedroom_range: { min: 3, max: 4 }, bathroom_range: { min: 2, max: 4 }, available_units: 2, construction_status: 'ready', latitude: 24.8, longitude: 46.6 },
    score_breakdown: { location: 1, budget: 0.9 }, explanation: '', our_fit: { location: 'in_area', budget: 'within', distance_km: null },
    ...extra,
  };
}

/** The finder's answer for the sample client: two of our projects (one inside the area, one outside). */
export function finderResponse(kind: 'ready' | 'empty' | 'needs' = 'ready'): FinderResponse {
  const ours = kind === 'ready' ? [
    match(111, 'مشروع الشمال · نموذج', 96),
    match(112, 'مشروع الشرق · نموذج', 78, {
      match_type: 'nearby', group: 'nearby_district_matches', distance_km: 6,
      facts: { city: 'الرياض', unit_types: ['apartment'], price_range: { min: 1_100_000, max: 1_100_000 }, available_units: 1, construction_status: 'off_plan', handover_date: '2027-06-01' },
      our_fit: { location: 'nearby', budget: 'within', distance_km: 6 },
    }),
  ] : [];
  return {
    requirements: {} as FinderResponse['requirements'],
    groups: {
      exact_district_matches: ours.filter((m) => m.group === 'exact_district_matches'),
      nearby_district_matches: ours.filter((m) => m.group === 'nearby_district_matches'),
      same_city_matches: [],
      broader_fallback: [],
    } as FinderResponse['groups'],
    metadata: {
      total_candidates: ours.length,
      missing_required_preferences: kind === 'ready' ? ['budget'] : [],
      needs_preferences: kind === 'needs',
      generated_at: new Date().toISOString(),
    },
  };
}
