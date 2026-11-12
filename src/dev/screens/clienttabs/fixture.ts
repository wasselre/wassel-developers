import type { AppRecord } from '@/types';
import type { ClientPortalRegistration, RegistrationPortal } from '@/lib/portalRegistration/client';
import { buildClientPageFixture, CLIENT_LATE_CALL, CLIENT_NO_NEXT, type ClientPageAccess, type ClientPageStatus } from '../clientpage/fixture';

/**
 * Sample data for the client page's other tabs (profile, activity, linked) and the client's options, built on the
 * wave 1 client page fixture. Labelled sample rows only: no real contacts, no credentials, nothing from a company.
 */
export { CLIENT_LATE_CALL, CLIENT_NO_NEXT };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const OPTION_MAIN = id(501);
export const OPTION_PRESENTED = id(502);
export const OPTION_UNIT = id(503);
export const OPTION_ELIMINATED = id(504);
export const REGISTRATION_ID = id(901);
export const PORTAL_A = id(951);
export const PORTAL_B = id(952);

export function buildClientTabsFixture({ status = 'ready', access = 'edit', now = Date.now() }: {
  status?: ClientPageStatus;
  access?: ClientPageAccess;
  now?: number;
} = {}) {
  const fixture = buildClientPageFixture({ status, access, now });
  const model = (name: string) => fixture.models.find((m) => m.name === name)!;
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  const optionsModel = model('client_property_options');
  const options = fixture.records[optionsModel.id] ?? [];
  const patch = (optionId: string, data: Record<string, unknown>) => {
    const record = options.find((r) => r.id === optionId);
    if (record) record.data = { ...record.data, ...data };
  };
  // The first sample option is the main one with full facts and an appointment; the second has a note.
  patch(OPTION_MAIN, {
    is_main: true, status: 'main_focus', match_score: 86,
    facts: { city: 'الرياض', district: 'حي تجريبي', price_range: { min: 1_100_000, max: 1_450_000 }, area_range: { min: 140, max: 190 }, bedroom_range: { min: 3, max: 4 }, bathroom_range: 3, available_units: 6, unit_types: ['apartment'] },
  });
  patch(OPTION_PRESENTED, { match_score: 71, sales_notes: 'أرسلنا الكتيب؛ تنتظر رأي والدها.', facts: { city: 'الرياض', district: 'حي نموذجي', price_range: 1_900_000, unit_types: ['villa'] } });
  const add = (n: number, data: Record<string, unknown>) => {
    options.push({ id: id(n), model_id: optionsModel.id, data, created_at: at(-24 * (10 - n % 10)), updated_at: at(-3), version: 1 } as AppRecord);
  };
  add(503, { client_id: CLIENT_LATE_CALL, source_type: 'unit', source_id: id(701), source_name: 'وحدة تجريبية 12', status: 'suitable', added_from: 'project_finder', facts: { city: 'الرياض', district: 'حي تجريبي', price_range: 1_250_000, area_range: 160 } });
  add(504, { client_id: CLIENT_LATE_CALL, source_type: 'project', source_id: id(103), source_name: 'مشروع تجريبي ج', status: 'eliminated', elimination_notes: 'خارج الميزانية', added_from: 'manual', facts: { city: 'جدة' } });
  fixture.records[optionsModel.id] = options;

  // An appointment on the main option's project and a past visit, so the card and the timeline have events.
  const appointments = model('appointments');
  fixture.records[appointments.id]!.push({ id: id(402), model_id: appointments.id, data: { client_id: CLIENT_LATE_CALL, project_id: id(101), appointment_date: at(30), appointment_status: 'confirmed' }, created_at: at(-5), updated_at: at(-5), version: 1 } as AppRecord);
  return fixture;
}

export function portalSample(now = Date.now()): { registrations: ClientPortalRegistration[]; portals: RegistrationPortal[] } {
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  return {
    portals: [
      { id: PORTAL_A, name: 'بوابة تجريبية أ', is_active: true, can_check_status: true, last_check: { status: 'done', finished_at: at(-20), created_at: at(-21), error_message: null } },
      { id: PORTAL_B, name: 'بوابة تجريبية ب', is_active: true, can_check_status: false, last_check: null },
    ],
    registrations: [{
      id: REGISTRATION_ID, client_record_id: CLIENT_LATE_CALL, portal_record_id: PORTAL_A, our_status: 'registered',
      portal_status: 'مفتوح', portal_status_code: 'open', portal_status_changed_at: at(-72), portal_ref: '14157',
      project_names: ['مشروع تجريبي أ'], registered_as: ['مشروع تجريبي أ'], registered_at: at(-24 * 9), registered_via: 'auto',
      last_checked_at: at(-20.5), notes: 'سُجّلت من إعلان تجريبي.', updated_at: at(-20),
      events: [
        { id: id(961), registration_id: REGISTRATION_ID, kind: 'created', our_status: 'registered', portal_status: null, summary_ar: 'سُجّل تلقائياً من الإعلان', summary_en: 'Registered automatically from the ad', job_id: null, created_at: at(-24 * 9) },
        { id: id(962), registration_id: REGISTRATION_ID, kind: 'status_check', our_status: null, portal_status: 'مفتوح', summary_ar: 'فحص الحالة: مفتوح', summary_en: 'Status check: Open', job_id: null, created_at: at(-20) },
      ],
    }],
  };
}

export function aiActivitySample(now = Date.now()) {
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  return {
    scope: 'client', chat_wids: ['sample'], runs: [],
    stats: { customer: 1, ai: 1, rep: 0, last_ai_at: at(-25), last_customer_at: at(-26), sampled: 2 },
    messages: [
      { chat_wid: 'sample', date: at(-26), by: 'customer', text: 'هل الدفعة الأولى أقل من 10%؟' },
      { chat_wid: 'sample', date: at(-25), by: 'ai', text: 'نعم، لدينا خطة بدفعة أولى 5%. هل تودين زيارة المشروع؟' },
    ],
    changes: [], outcomes: [], portal: { jobs: [], registrations: [] }, actions: [], questions: [], handoffs: [], bookings: [], interest: [], names: {},
  };
}
