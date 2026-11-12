import { buildClientsScreenFixture } from '@/dev/designStandardScreensFixture';
import type { RecordFileEntry } from '@/lib/files/recordFiles';
import type { AppModel, AppRecord, FileDocumentTypeRow, ModelField, ModelView } from '@/types';
import { MAPS_CONFIG_DEFAULT } from '@/types';

/**
 * Sample data for the generic Records screens (RecordListPage, RecordFormPage and their parts) on a record type the
 * fixture makes up: «عقارات تجريبية». Labelled sample data only — no real people, numbers or places. Its fields cover
 * the field types a model can have, so the form shows each one on the standard pieces.
 */
export type RecordsFixtureStatus = 'ready' | 'loading' | 'empty' | 'failed';
export type RecordsFixtureAccess = 'edit' | 'view';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SAMPLE_MODEL_ID = '77777777-0000-4000-8000-000000000001';
export const SAMPLE_MODEL = 'sample_listings';
export const SAMPLE_TOTAL = 60;
export const sampleRecordId = (n: number) => `77777777-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`;
const SECTION_MAIN = '77777777-0000-4000-8000-000000000101';
const SECTION_MORE = '77777777-0000-4000-8000-000000000102';
const fid = (n: number) => `77777777-0000-4000-8000-${String(200 + n).padStart(12, '0')}`;
const oid = (n: number) => `77777777-0000-4000-8000-${String(600 + n).padStart(12, '0')}`;

export const CITIES = ['مدينة تجريبية 1', 'مدينة تجريبية 2', 'مدينة تجريبية 3', 'مدينة تجريبية 4', 'مدينة تجريبية 5',
  'مدينة تجريبية 6', 'مدينة تجريبية 7', 'مدينة تجريبية 8', 'مدينة تجريبية 9'];
const STATUSES = [
  { value: 'available', ar: 'متاح', en: 'Available' },
  { value: 'reserved', ar: 'محجوز', en: 'Reserved' },
  { value: 'sold', ar: 'مباع', en: 'Sold' },
];
const FEATURES = [
  { value: 'pool', ar: 'مسبح', en: 'Pool' },
  { value: 'garden', ar: 'حديقة', en: 'Garden' },
  { value: 'elevator', ar: 'مصعد', en: 'Elevator' },
];

type FieldSpec = Partial<ModelField> & Pick<ModelField, 'name' | 'type' | 'label_ar' | 'label_en'>;

function field(n: number, section: string, spec: FieldSpec): ModelField {
  return {
    id: fid(n),
    section_id: section,
    required: false,
    order: n,
    width: 'half',
    show_in_table: false,
    ...spec,
  } as ModelField;
}

/** The sample record type: one field of each kind the form draws, in two sections. */
export function sampleModel(allProjectsId: string, now: string): AppModel {
  const main: ModelField[] = [
    field(1, SECTION_MAIN, { name: 'title', type: 'text', label_ar: 'اسم العقار', label_en: 'Property name', required: true, show_in_table: true }),
    field(2, SECTION_MAIN, { name: 'code', type: 'auto_id', label_ar: 'الرقم', label_en: 'Number', show_in_table: true, auto_id_prefix: 'TEST-' }),
    field(3, SECTION_MAIN, {
      name: 'city', type: 'dropdown', label_ar: 'المدينة', label_en: 'City', show_in_table: true,
      options: CITIES.map((c, i) => ({ id: oid(i + 1), value: `city_${i + 1}`, label_ar: c, label_en: `Sample city ${i + 1}`, color: '#6B4226' })),
    }),
    field(4, SECTION_MAIN, {
      name: 'status', type: 'dropdown', label_ar: 'الحالة', label_en: 'Status', show_in_table: true,
      options: STATUSES.map((s, i) => ({ id: oid(20 + i), value: s.value, label_ar: s.ar, label_en: s.en, color: '#2F5634' })),
    }),
    field(5, SECTION_MAIN, { name: 'price', type: 'currency', label_ar: 'السعر', label_en: 'Price', show_in_table: true }),
    field(6, SECTION_MAIN, { name: 'area', type: 'number', label_ar: 'المساحة (م²)', label_en: 'Area (m²)', show_in_table: true }),
    field(7, SECTION_MAIN, { name: 'price_per_meter', type: 'formula', label_ar: 'سعر المتر', label_en: 'Price per m²', formula_expression: '{price} / {area}', formula_output_type: 'currency', formula_decimals: 0 }),
    field(8, SECTION_MAIN, { name: 'owner_phone', type: 'phone', label_ar: 'جوال المالك', label_en: 'Owner phone', default_country_code: '+966' }),
    field(9, SECTION_MAIN, { name: 'owner_email', type: 'email', label_ar: 'بريد المالك', label_en: 'Owner email' }),
    field(10, SECTION_MAIN, { name: 'listed_on', type: 'date', label_ar: 'تاريخ العرض', label_en: 'Listed on' }),
    field(11, SECTION_MAIN, { name: 'visit_at', type: 'datetime', label_ar: 'موعد المعاينة', label_en: 'Viewing time' }),
    field(12, SECTION_MAIN, { name: 'featured', type: 'checkbox', label_ar: 'عقار مميز', label_en: 'Featured' }),
    field(13, SECTION_MAIN, {
      name: 'features', type: 'multiselect', label_ar: 'المزايا', label_en: 'Features',
      options: FEATURES.map((f, i) => ({ id: oid(30 + i), value: f.value, label_ar: f.ar, label_en: f.en, color: '#B8734F' })),
    }),
    field(14, SECTION_MAIN, { name: 'project', type: 'lookup', label_ar: 'المشروع', label_en: 'Project', lookup_model_id: allProjectsId, lookup_display_field: 'project_name' }),
    field(15, SECTION_MAIN, { name: 'project_name_mirror', type: 'mirror', label_ar: 'اسم المشروع (مرآة)', label_en: 'Project name (mirror)', mirror_via_lookup_field_id: fid(14), mirror_target_field_name: 'project_name' }),
    field(16, SECTION_MAIN, { name: 'agent', type: 'assignee', label_ar: 'المسؤول', label_en: 'Assignee' }),
  ];
  const more: ModelField[] = [
    field(20, SECTION_MORE, { name: 'area_range', type: 'range', label_ar: 'المساحة المطلوبة', label_en: 'Wanted area', range_unit_ar: 'م²', range_unit_en: 'm²' }),
    field(21, SECTION_MORE, {
      name: 'budget_range', type: 'range', label_ar: 'الميزانية', label_en: 'Budget',
      options: [500_000, 1_000_000, 2_000_000].map((v, i) => ({ id: oid(40 + i), value: String(v), label_ar: v.toLocaleString('en-US'), label_en: v.toLocaleString('en-US'), color: '#6B4226' })),
    }),
    field(22, SECTION_MORE, { name: 'website', type: 'url', label_ar: 'رابط الإعلان', label_en: 'Listing link' }),
    field(23, SECTION_MORE, { name: 'links', type: 'multi_link', label_ar: 'روابط إضافية', label_en: 'More links', width: 'full' }),
    field(24, SECTION_MORE, { name: 'description', type: 'textarea', label_ar: 'الوصف', label_en: 'Description', width: 'full' }),
    field(25, SECTION_MORE, {
      name: 'rooms', type: 'table', label_ar: 'الغرف', label_en: 'Rooms', width: 'full',
      table_columns: [
        { id: fid(60), name: 'room', label_ar: 'الغرفة', label_en: 'Room', type: 'text', required: true },
        { id: fid(61), name: 'size', label_ar: 'المساحة', label_en: 'Size', type: 'number' },
        { id: fid(62), name: 'floor', label_ar: 'الدور', label_en: 'Floor', type: 'dropdown', options: [
          { id: oid(50), value: 'ground', label_ar: 'أرضي', label_en: 'Ground', color: '#6B4226' },
          { id: oid(51), value: 'first', label_ar: 'أول', label_en: 'First', color: '#6B4226' },
        ] },
        { id: fid(63), name: 'done_on', label_ar: 'تاريخ التشطيب', label_en: 'Finished on', type: 'date' },
        { id: fid(64), name: 'share', label_ar: 'النسبة', label_en: 'Share', type: 'formula', formula_expression: '{size} * 2', formula_output_type: 'number', formula_decimals: 0 },
      ],
    }),
  ];
  return {
    id: SAMPLE_MODEL_ID,
    name: SAMPLE_MODEL,
    label_ar: 'عقارات تجريبية',
    label_en: 'Sample properties',
    icon: 'building-2',
    color: '#6B4226',
    is_system: false,
    created_at: now,
    updated_at: now,
    card_config: { title_field_id: fid(1), subtitle_field_id: fid(3), badge_field_id: fid(4), shown_field_ids: [fid(5), fid(6)] },
    maps_config: MAPS_CONFIG_DEFAULT,
    schema: {
      sections: [
        { id: SECTION_MAIN, label_ar: 'البيانات الأساسية', label_en: 'Main details', order: 1, is_base: true, fields: main },
        { id: SECTION_MORE, label_ar: 'تفاصيل أخرى', label_en: 'More details', order: 2, is_base: true, fields: more },
      ],
    },
  } as AppModel;
}

export function buildRecordsFixture({ status = 'ready', access = 'edit', now = Date.now() }: {
  status?: RecordsFixtureStatus;
  access?: RecordsFixtureAccess;
  now?: number;
} = {}) {
  const base = buildClientsScreenFixture({ role: 'agent', status: 'ready', now });
  const stamp = new Date(now - 30 * 86_400_000).toISOString();
  const allProjects = base.models.find((m) => m.name === 'all_projects')!;
  const model = sampleModel(allProjects.id, stamp);
  const models = status === 'failed' ? base.models : [...base.models, model];
  const records: Record<string, AppRecord[]> = { ...base.records, [SAMPLE_MODEL_ID]: [] };
  const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);

  // While loading, boot has not brought this record type's rows yet.
  if (status !== 'empty' && status !== 'loading') {
    for (let index = 0; index < SAMPLE_TOTAL; index += 1) {
      const n = index + 1;
      records[SAMPLE_MODEL_ID]!.push({
        id: sampleRecordId(n),
        model_id: SAMPLE_MODEL_ID,
        version: 1,
        created_at: stamp,
        updated_at: stamp,
        data: {
          title: `عقار تجريبي ${n}`,
          code: `TEST-${String(n).padStart(3, '0')}`,
          city: `city_${(index % CITIES.length) + 1}`,
          status: STATUSES[index % STATUSES.length]!.value,
          price: 800_000 + index * 25_000,
          area: 200 + (index % 7) * 25,
          // The stored snapshot of the formula, as the store writes it on save.
          price_per_meter: Math.round((800_000 + index * 25_000) / (200 + (index % 7) * 25)),
          owner_phone: `+9665${String(9000000 + n).padStart(8, '0')}`,
          owner_email: `owner${n}@example.invalid`,
          listed_on: day(-(index % 20)),
          visit_at: index % 3 === 0 ? `${day(2 + (index % 5))}T10:30` : '',
          featured: index % 4 === 0,
          features: index % 2 === 0 ? ['pool'] : ['garden', 'elevator'],
          project: index % 3 === 0 ? id(101 + (index % 3)) : null,
          agent: id(1 + (index % 3)),
          area_range: index % 2 === 0 ? { min: 180, max: 260 } : undefined,
          budget_range: index % 2 === 0 ? { min: 500_000, max: 1_000_000 } : undefined,
          website: index % 2 === 0 ? 'https://example.invalid/listing' : '',
          links: index === 0 ? ['https://example.invalid/a'] : [],
          description: index === 0 ? 'وصف تجريبي للعقار.' : '',
          rooms: index === 0 ? [{ _row_id: id(70_001), room: 'صالة', size: 40, floor: 'ground', done_on: day(-60) }] : [],
        },
      } as AppRecord);
    }
  }

  // The sample record type opens through a workspace grant, like every record type (app_model_grants).
  const me = structuredClone(base.access);
  me.model_grants.push({ model: SAMPLE_MODEL, kind: 'sales', view: 'samples.view', edit: 'samples.edit', delete: 'samples.delete', hidden: false, guarded: {} });
  me.model_grants.push({ model: 'all_projects', kind: 'sales', view: 'projects.view', edit: 'projects.edit', delete: 'projects.delete', hidden: false, guarded: {} });
  me.model_grants.push({ model: 'units', kind: 'sales', view: 'projects.view', edit: 'projects.edit', delete: 'projects.delete', hidden: false, guarded: {} });
  const permissions = me.workspaces[0]!.permissions;
  permissions['samples.view'] = 'all';
  permissions['projects.view'] = 'all';
  if (access === 'edit') {
    permissions['samples.edit'] = 'all';
    permissions['samples.delete'] = 'all';
    permissions['records.import'] = 'all';
    permissions['records.export'] = 'all';
  }

  const views: ModelView[] = [{
    id: '77777777-0000-4000-8000-000000000901',
    model_id: SAMPLE_MODEL_ID,
    user_id: base.currentUserId,
    is_shared: false,
    is_default: false,
    label_ar: 'المتاح فقط',
    label_en: 'Available only',
    field_ids: [fid(1), fid(2), fid(3), fid(5)],
    sort_field_id: fid(5),
    sort_direction: 'desc',
    conditions: [{ id: '77777777-0000-4000-8000-000000000911', field_id: fid(4), operator: 'equals', value: 'available' }],
    created_at: stamp,
    updated_at: stamp,
  } as ModelView];

  return {
    ...base,
    models,
    records,
    views,
    access: me,
    initialized: status !== 'loading',
    model,
  };
}

/** Files on the first sample record: one manual link (can be unlinked) and one from a field (cannot). */
export function sampleFiles(): RecordFileEntry[] {
  const file = (n: number, title: string, type: string) => ({
    id: id(80_000 + n), title, document_type: type, kind: 'pdf', origin: 'upload', status: 'ready', confidentiality: 'internal',
    tags: [], description: null, original_name: `${title}.pdf`, mime_type: 'application/pdf', size_bytes: 240_000 * n,
    owner_user_id: id(1), uploaded_by_user_id: id(1), reach: 'staff', reach_waiting: n === 2,
  });
  return [
    { link_id: id(81_001), file: file(1, 'مخطط تجريبي', 'floor_plan') as never, role: 'floor_plan', origins: ['manual'], removable: true, survivesRemoval: false, sourceField: null },
    { link_id: id(81_002), file: file(2, 'كتيب تجريبي', 'brochure') as never, role: 'brochure', origins: ['field'], removable: false, survivesRemoval: false, sourceField: 'website' },
  ];
}

export const SAMPLE_DOCUMENT_TYPES: FileDocumentTypeRow[] = [
  { value: 'floor_plan', label_ar: 'مخطط', label_en: 'Floor plan', applies_to_kinds: [], default_confidentiality: 'internal', sort: 1, active: true } as FileDocumentTypeRow,
  { value: 'brochure', label_ar: 'كتيب', label_en: 'Brochure', applies_to_kinds: [], default_confidentiality: 'internal', sort: 2, active: true } as FileDocumentTypeRow,
];

/** What /api/marketing answers in the preview (in the page; nothing goes out). */
export function sampleMarketing(action: string): unknown {
  const stamp = new Date(Date.now() - 3 * 86_400_000).toISOString();
  switch (action) {
    case 'project_overview':
      return { developer: { posts: 12, videos: 4, images: 8, this_month: 3 }, competitors: { marketers: 2, posts: 9 }, our_library: { total: 5, ready: 4, drafts: 1 }, review_queue: 2 };
    case 'project_content':
      return { rows: [{
        id: id(90_001), review_status: 'candidate', confidence: 0.72, attribution_method: 'caption', evidence: { matched: 'مشروع تجريبي أ', snippet: 'منشور تجريبي' },
        mkt_content_posts: { id: id(90_101), platform: 'instagram', external_id: 'x1', post_url: 'https://example.invalid/post', post_type: 'image', caption: 'منشور تجريبي عن مشروع تجريبي أ', published_at: stamp, thumbnail_ref: null, engagement: { views: 1250 }, last_seen_at: stamp, providers: ['sample'], first_provider: 'sample', mkt_organizations: { name_ar: 'مسوّق تجريبي', name_en: 'Sample marketer', org_type: 'marketer' } },
      }], total: 1, page: 1, page_size: 24 };
    case 'project_marketers':
      return { marketers: [{ org: { id: id(90_201), name_ar: 'مسوّق تجريبي', name_en: 'Sample marketer', org_type: 'marketer', website: null }, posts: 9, videos: 2, images: 7, last: stamp }] };
    case 'project_ads':
      return { rows: [] };
    case 'ad_timeline':
      return { events: [] };
    case 'project_insights':
      return { insights: [] };
    case 'provider_health':
      return { providers: [{ provider_key: 'sample', display_name: 'مزوّد تجريبي', is_enabled: true, health_status: 'connected', health_detail: null, last_checked_at: stamp }] };
    case 'collection_status':
      return { links: [], runs: [], jobs: [] };
    default:
      return {};
  }
}
