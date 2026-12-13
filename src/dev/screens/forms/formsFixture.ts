import { buildClientsScreenFixture } from '@/dev/designStandardScreensFixture';
import type { AppRecord, ModelField } from '@/types';

/**
 * Sample data for the forms screens: «عميل جديد» (ManualClientPage) and «تسجيل زيارة» (QuickVisitModal).
 * Builds on the clients-list fixture (labelled sample people and clients only, no real contacts) and adds what
 * these two screens read: the visit result choices, our projects with units, and optionally many projects.
 */
export type FormsFixtureStatus = 'ready' | 'loading' | 'failed' | 'no-access';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The visit result as companies have it (migration foundation_15): four choices. */
export const VISIT_RESULT_FIELD: Omit<ModelField, 'section_id'> = {
  id: '55555555-0000-4000-8000-000000000001',
  name: 'visit_result',
  type: 'dropdown',
  order: 93,
  width: 'half',
  label_ar: 'نتيجة الزيارة',
  label_en: 'Visit Result',
  required: false,
  show_in_table: true,
  options: [
    { id: '55555555-0000-4000-8000-000000000011', color: '#2F5634', value: 'interested', label_ar: 'مهتم', label_en: 'Interested' },
    { id: '55555555-0000-4000-8000-000000000012', color: '#6B4226', value: 'considering', label_ar: 'يفكّر', label_en: 'Considering' },
    { id: '55555555-0000-4000-8000-000000000013', color: '#8E2F22', value: 'not_interested', label_ar: 'غير مهتم', label_en: 'Not interested' },
    { id: '55555555-0000-4000-8000-000000000014', color: '#6B4226', value: 'reserved', label_ar: 'حجز', label_en: 'Reserved' },
  ],
} as Omit<ModelField, 'section_id'>;

export function buildFormsFixture({ status = 'ready', manyProjects = false, now = Date.now() }: {
  status?: FormsFixtureStatus;
  manyProjects?: boolean;
  now?: number;
} = {}) {
  const base = buildClientsScreenFixture({ role: 'agent', status: status === 'failed' ? 'ready' : status, now });
  const models = status === 'failed' ? base.models.filter((m) => m.name !== 'clients') : base.models;
  const records = base.records;
  const model = (name: string) => base.models.find((m) => m.name === name)!;
  const stamp = new Date(now - 30 * 86_400_000).toISOString();
  const row = (name: string, n: number, data: Record<string, unknown>) => {
    const record = { id: id(n), model_id: model(name).id, data, created_at: stamp, updated_at: stamp, version: 1 } as AppRecord;
    (records[record.model_id] ??= []).push(record);
    return record;
  };

  // The visit result, which companies carry on the visits record type.
  const visits = model('visits');
  const section = visits.schema.sections[0]!;
  if (!section.fields.some((f) => f.name === 'visit_result')) section.fields.push({ ...VISIT_RESULT_FIELD, section_id: section.id } as ModelField);

  // Our projects point at the sample projects (all_projects 101–103) the clients list already has.
  ['مشروع تجريبي أ', 'مشروع تجريبي ب', 'مشروع تجريبي ج'].forEach((name, index) => {
    row('our_projects', 201 + index, { project_name: name, project: id(101 + index) });
  });
  // The second project has units, so a visit can be recorded for one.
  for (const n of [1, 2]) row('units', 230 + n, { project_id: id(102), unit_number: `B-${n}`, unit_status: 'available', bedrooms: 2 + n, bathrooms: 2, unit_area: 120 + n * 10, total_price: 900_000 + n * 50_000 });
  if (manyProjects) {
    for (let index = 0; index < 9; index += 1) row('all_projects', 120 + index, { project_name: `مشروع تجريبي ${index + 4}` });
  }

  // The Projects & Units browser lists the projects the person may view.
  const access = structuredClone(base.access);
  if (status !== 'no-access') {
    access.model_grants.push({ model: 'all_projects', kind: 'sales', view: 'projects.view', edit: 'projects.edit', delete: 'projects.delete', hidden: false, guarded: {} });
    access.model_grants.push({ model: 'our_projects', kind: 'sales', view: 'projects.view', edit: 'projects.edit', delete: 'projects.delete', hidden: false, guarded: {} });
    access.model_grants.push({ model: 'units', kind: 'sales', view: 'projects.view', edit: 'projects.edit', delete: 'projects.delete', hidden: false, guarded: {} });
    access.workspaces[0]!.permissions['projects.view'] = 'all';
  }

  return { ...base, models, records, access };
}
