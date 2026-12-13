import { SEED_MODELS } from '@/data/seedModels';
import type { GrantScope, MyAccess } from '@/lib/access/types';
import type { AppRecord, Profile, User } from '@/types';

/**
 * Synthetic data for the design-standard screens (the Sales clients list first). Labelled sample people and
 * clients only: no real contacts, no credentials. Shared by the dev preview and the page's tests.
 */
export type ScreenRole = 'agent' | 'manager';
export type ScreenFixtureStatus = 'ready' | 'loading' | 'empty' | 'failed' | 'no-access';

export const SCREEN_CLIENT_TOTAL = 90;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SCREEN_AGENT_ID = id(1);
export const SCREEN_MANAGER_ID = id(9);

const STAGES = ['جديد', 'مهتم', 'الاتصال لحجز موعد', 'موعد زيارة', 'زيارة', 'متابعة بعد الزيارة', 'طلب حجز', 'حجز', 'تمويل', 'مغلق ناجح', 'خاسر', 'طلب غير مجاب'];
/** Why each lost sample client was lost; the last is a reason a company added itself. */
const LOST_REASONS = ['price', 'bought_elsewhere', 'unit_not_suitable', 'timing_issue', 'معرض منافس'];
const STATUSES = ['مهتم', 'جديد', 'متابعة'];
const BUDGETS = [null, { min: 700_000, max: 900_000 }, { min: 1_000_000, max: 1_600_000 }, { min: 2_000_000, max: 2_800_000 }, { min: null, max: 4_000_000 }];
const TAGS = [['عميل مميز'], [], ['يفضل الاتصال مساءً'], []];
const SOURCES = [['ترويج'], ['واتساب وارد'], ['اتصال وارد'], ['زيارة مشروع']];

/** Days from now of each client's open follow-up; null means none. Negative ones are late. */
function followupDay(index: number): number | null {
  if (index % 7 === 0) return -1 - (index % 4);
  if (index % 7 === 3) return 0;
  if (index % 7 === 5) return 1;
  if (index % 7 === 6) return 12;
  return null;
}

/** The agent owns most of the book; two other sample reps and the manager share the rest. */
function ownerOf(index: number): number {
  if (index % 15 === 14) return 9;
  return index % 3 === 2 ? 2 + (index % 2) : 1;
}

function access(role: ScreenRole, status: ScreenFixtureStatus): MyAccess {
  const permissions: Record<string, GrantScope> = status === 'no-access'
    ? {}
    : role === 'manager'
      ? { 'clients.view': 'all', 'clients.edit': 'all', 'workspace.reports.view': 'all' }
      : { 'clients.view': 'own', 'clients.edit': 'own' };
  return {
    user_id: role === 'manager' ? SCREEN_MANAGER_ID : SCREEN_AGENT_ID,
    is_owner: false,
    kinds: [],
    model_grants: [{ model: 'clients', kind: 'sales', view: 'clients.view', edit: 'clients.edit', delete: 'clients.delete', hidden: false, guarded: {} }],
    workspaces: [{ id: id(30), kind: 'sales', name_en: 'Sales', name_ar: 'المبيعات', member: true, can_configure: false, permissions }],
  };
}

export function buildClientsScreenFixture({ role = 'agent', status = 'ready', now = Date.now() }: {
  role?: ScreenRole;
  status?: ScreenFixtureStatus;
  now?: number;
} = {}) {
  const models = structuredClone(SEED_MODELS);
  const model = (name: string) => models.find((m) => m.name === name)!;
  // The follow-up's loss reasons, as companies have them (the seed models leave the field out).
  const lostReason = { id: 'lost_reason', name: 'lost_reason', label_ar: 'سبب الخسارة', label_en: 'Lost reason', type: 'dropdown', options: [
    ['price', 'السعر', 'Price'], ['unit_not_suitable', 'الوحدة غير مناسبة', 'Unit Not Suitable'], ['bought_elsewhere', 'اشترى من جهة أخرى', 'Bought Elsewhere'], ['timing_issue', 'التوقيت', 'Timing'],
  ].map(([value, label_ar, label_en]) => ({ id: value, value, label_ar, label_en })) };
  model('followups').schema.sections[0]!.fields.push(lostReason as unknown as (typeof models)[number]['schema']['sections'][number]['fields'][number]);
  const records: Record<string, AppRecord[]> = Object.fromEntries(models.map((m) => [m.id, []]));
  const at = (days: number, hour = 9) => {
    const date = new Date(now + days * 86_400_000);
    date.setHours(hour, 30, 0, 0);
    return date.toISOString();
  };
  const stamp = at(-120);
  const row = (name: string, n: number, data: Record<string, unknown>, createdDaysAgo = 40) => {
    const record = { id: id(n), model_id: model(name).id, data, created_at: at(-createdDaysAgo), updated_at: at(-1), version: 1 } as AppRecord;
    records[record.model_id]!.push(record);
    return record;
  };

  const projects = ['مشروع تجريبي أ', 'مشروع تجريبي ب', 'مشروع تجريبي ج'];
  projects.forEach((project, index) => row('all_projects', 101 + index, { project_name: project }));

  if (status !== 'empty') {
    for (let index = 0; index < SCREEN_CLIENT_TOTAL; index += 1) {
      const n = 1000 + index;
      const owner = ownerOf(index);
      const day = followupDay(index);
      row('clients', n, {
        client_name: `عميل تجريبي ${index + 1}`,
        client_id: `TEST-${String(index + 1).padStart(3, '0')}`,
        phone_number: `+9665${String(index + 1).padStart(8, '0')}`,
        client_owner: id(owner),
        client_stage: STAGES[index % STAGES.length],
        client_status: STATUSES[index % STATUSES.length],
        lost_reason: STAGES[index % STAGES.length] === 'خاسر' ? LOST_REASONS[Math.floor(index / STAGES.length) % LOST_REASONS.length] : null,
        client_sources: SOURCES[index % SOURCES.length],
        budget: BUDGETS[index % BUDGETS.length],
        tags: TAGS[index % TAGS.length],
        main_project_id: index % 4 === 3 ? null : id(101 + (index % 3)),
        last_activity_at: at(-(index % 9)),
        // The open follow-up below, as the workflow stamps it on the client (the row's «تسجيل النتيجة»).
        next_followup_id: day === null ? null : id(20_000 + index),
      }, index % 6 === 0 ? 2 : 40);
      if (index % 5 === 0) {
        row('client_property_options', 50_000 + index, { client_id: id(n), source_type: 'project', source_id: id(101 + ((index + 1) % 3)), source_name: projects[(index + 1) % 3], status: 'interested' });
      }
      if (day !== null) {
        row('followups', 20_000 + index, {
          client_id: id(n),
          followup_type: [index % 2 ? 'appointment_booking_call' : 'whatsapp_follow_up'],
          followup_status: 'open',
          sales_rep: id(owner),
          scheduled_datetime: at(day, 10 + (index % 6)),
        });
      }
      if (index % 4 === 1) {
        row('followups', 40_000 + index, {
          client_id: id(n),
          followup_type: ['appointment_booking_call'],
          followup_status: 'completed',
          call_result: index % 8 === 1 ? 'no_answer' : 'interested',
          sales_rep: id(owner),
          // Each outcome at its own past time, so «آخر التعاملات» has an order to show.
          actual_datetime: new Date(now - (index * 97 + 4) * 60_000).toISOString(),
        });
      }
    }
  }

  const finalModels = status === 'failed' ? models.filter((m) => m.name !== 'clients') : models;
  const users = [
    ...[1, 2, 3].map((n) => ({ id: id(n), name_ar: `مستشار تجريبي ${n}`, name_en: `Sample rep ${n}` })),
    { id: SCREEN_MANAGER_ID, name_ar: 'مدير تجريبي', name_en: 'Sample manager' },
  ].map((user) => ({ ...user, email: `${user.id.slice(-2)}@example.invalid`, profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
  const profile = { id: id(10), label_ar: 'عضو فريق', label_en: 'Team member', is_admin: false, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp } as Profile;

  return {
    models: finalModels,
    records,
    users,
    profiles: [profile],
    currentUserId: role === 'manager' ? SCREEN_MANAGER_ID : SCREEN_AGENT_ID,
    initialized: status !== 'loading',
    access: access(role, status),
  };
}
