import { SEED_MODELS } from '@/data/seedModels';
import type { AppRecord, Profile, User } from '@/types';

/** Synthetic import-scale data. Never contains real contacts or credentials. */
export function clientPaginationFixture(total = 11_257) {
  const models = structuredClone(SEED_MODELS);
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const model = (name: string) => models.find(m => m.name === name)!;
  const records: Record<string, AppRecord[]> = Object.fromEntries(models.map(m => [m.id, []]));
  const stamp = '2026-10-07T06:00:00Z';
  function row(name: string, n: number, data: Record<string, unknown>) {
    const record = { id: id(n), model_id: model(name).id, data, created_at: stamp, updated_at: stamp, version: 1 } as AppRecord;
    records[record.model_id]!.push(record); return record;
  }
  for (let p = 0; p < 7; p++) row('all_projects', 101 + p, { project_name: `مشروع تجريبي ${p + 1}` });
  for (let i = 0; i < total; i++) {
    const code = String(i + 1).padStart(5, '0');
    row('clients', 1000 + i, { client_name: `عميل تجريبي ${code}`, client_id: `TEST-${code}`, phone_number: `TEST-${code}`,
      client_owner: id(i < Math.ceil(total / 2) ? 1 : 2), client_stage: i === total - 1 ? 'موعد زيارة' : 'جديد', client_status: 'جديد',
      tags: ['بنك الأرقام'], initial_action: 'none', untouched_marker: `source-${code}` });
    row('client_property_options', 100_000 + i, { client_id: id(1000 + i), source_type: 'project', source_id: id(101 + i % 7), source_name: `مشروع تجريبي ${1 + i % 7}`, status: 'interested' });
    // Exercise the related-record index at the same scale as the client book.
    row('followups', 200_000 + i, { client_id: id(1000 + i), followup_type: ['appointment_booking_call'], followup_status: 'open', sales_rep: id(i < Math.ceil(total / 2) ? 1 : 2), scheduled_datetime: i % 100 === 0 ? '2026-01-01T06:00:00Z' : '2030-01-01T06:00:00Z' });
  }
  for (let i = 0; i < Math.min(858, total); i++) row('client_property_options', 300_000 + i, { client_id: id(1000 + i), source_type: 'project', source_id: id(101 + (i + 1) % 7), status: 'interested' });
  const users = [1, 2].map(n => ({ id: id(n), name_ar: `مستشار تجريبي ${n}`, name_en: `Sample rep ${n}`, email: `sample${n}@example.invalid`, profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp })) as User[];
  const profile = { id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp } as Profile;
  return { models, records, users, profiles: [profile], currentUserId: id(1), id, model };
}
