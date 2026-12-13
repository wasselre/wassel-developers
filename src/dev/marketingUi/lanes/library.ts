/** Lane: marketing material (Officer: AI Reader): the Files library inside the marketing workspace. */
import type { BusinessFileRow, FileDocumentTypeRow } from '@/types';
import type { FileReach } from '@/types/files';
import { day, files, json, ME, P1, P2, P3, sampleFile, stillPath, storagePath, uuid, type Lane, type Ratio } from '../base';

const TYPES = ([
  ['design', 'تصميم', 'Design'], ['raw_photo', 'تصوير خام', 'Raw photo'], ['raw_video', 'فيديو خام', 'Raw video'], ['ready_video', 'فيديو جاهز', 'Ready video'],
  ['brochure', 'بروشور', 'Brochure'], ['unit_plan', 'مخطط وحدة', 'Unit plan'], ['logo', 'شعار', 'Logo'], ['other', 'أخرى', 'Other'],
] as const).map(([value, label_ar, label_en], sort) => ({ value, label_ar, label_en, applies_to_kinds: [], default_confidentiality: 'internal', sort, active: true })) as unknown as FileDocumentTypeRow[];

/** The company's own lists, which the search does not count. */
const VOCAB = ([
  ['primary_category', 'design', 'تصميم / محتوى مصمّم', 'Design / edited'], ['primary_category', 'raw_photo', 'صورة خام', 'Raw photo'], ['primary_category', 'raw_video', 'فيديو خام', 'Raw video'], ['primary_category', 'ready_video', 'فيديو جاهز', 'Ready video'],
  ['primary_category', 'brochure', 'كتيّب', 'Brochure'], ['primary_category', 'unit_plan', 'مخطط وحدة', 'Unit plan'], ['primary_category', 'hero_image', 'صورة رئيسية للتسويق', 'Hero image'], ['primary_category', 'general_file', 'ملف عام', 'General file'],
  ['asset_nature', 'real', 'حقيقي', 'Real'], ['asset_nature', 'rendered', 'تصوّر ثلاثي الأبعاد', '3D picture'], ['acquisition_source', 'own_shoot', 'تصويرنا', 'Our own shoot'], ['acquisition_source', 'developer', 'من المطوّر', 'From the developer'],
  ['production_state', 'raw', 'خام', 'Raw'], ['production_state', 'final', 'نهائي', 'Final'],
] as const).map(([dimension, value, label_ar, label_en], sort) => ({ dimension, value, label_ar, label_en, applies_to_kinds: [], sort, active: true }));

interface Sample {
  title: string; type: string; ratio: Ratio; kind: 'image' | 'video' | 'pdf'; project?: string; reach: FileReach;
  waiting?: boolean; expired?: boolean; noPicture?: boolean; said?: string; category?: string; notMarketing?: boolean;
}
const SAMPLES: Sample[] = [
  { title: 'واجهة الواحة نهاراً', type: 'raw_photo', ratio: '16:9', kind: 'image', project: P1, reach: 'staff' },
  { title: 'واجهة الواحة ليلاً', type: 'raw_photo', ratio: '16:9', kind: 'image', project: P1, reach: 'staff' },
  { title: 'منشور ثلاث غرف', type: 'design', ratio: '4:5', kind: 'image', project: P1, reach: 'clients' },
  { title: 'ستوري يوم الزيارات', type: 'design', ratio: '9:16', kind: 'image', project: P1, reach: 'staff', waiting: true },
  { title: 'جولة الشقة النموذجية', type: 'raw_video', ratio: '9:16', kind: 'video', project: P1, reach: 'staff', said: 'جولة داخل شقة من ثلاث غرف: المدخل ثم المعيشة والمطبخ.' },
  { title: 'فيديو الافتتاح', type: 'ready_video', ratio: '16:9', kind: 'video', project: P2, reach: 'public', said: 'لقطات من يوم افتتاح مكتب المبيعات.' },
  { title: 'بروشور النخيل', type: 'brochure', ratio: '210:297', kind: 'pdf', project: P2, reach: 'clients' },
  { title: 'قائمة تشطيبات النخيل', type: 'brochure', ratio: '210:297', kind: 'pdf', project: P2, reach: 'clients', noPicture: true },
  { title: 'مخطط وحدة A-12', type: 'unit_plan', ratio: '1:1', kind: 'image', project: P2, reach: 'clients' },
  { title: 'مدخل برج الريم من جهة الشارع الرئيسي بعد اكتمال الواجهة', type: 'raw_photo', ratio: '4:5', kind: 'image', project: P3, reach: 'staff' },
  { title: 'منشور الدفعة الأولى', type: 'design', ratio: '4:5', kind: 'image', project: P3, reach: 'clients', expired: true },
  { title: 'المسبح والحديقة', type: 'raw_photo', ratio: '16:9', kind: 'image', project: P3, reach: 'staff', category: 'hero_image' },
  { title: 'شعار الشركة', type: 'logo', ratio: '1:1', kind: 'image', reach: 'public' },
  { title: 'غرفة المعيشة', type: 'raw_photo', ratio: '4:5', kind: 'image', project: P1, reach: 'staff' },
  { title: 'مطبخ الشقة', type: 'raw_photo', ratio: '4:5', kind: 'image', reach: 'staff' },
  { title: 'Last units ad', type: 'design', ratio: '9:16', kind: 'image', project: P2, reach: 'public' },
  { title: 'إطلالة المساء', type: 'ready_video', ratio: '9:16', kind: 'video', project: P1, reach: 'clients' },
  // Not marketing files: on screen here only if the page forgets to ask for marketing ones.
  { title: 'عقد صيانة المصاعد', type: 'other', ratio: '210:297', kind: 'pdf', project: P1, reach: 'staff', notMarketing: true },
  { title: 'صورة بطاقة موظف', type: 'other', ratio: '1:1', kind: 'image', reach: 'named', notMarketing: true },
];

type Row = BusinessFileRow & { project?: string; marketing: boolean };
// ?library=many: enough files for a second page. ?empty=library: none at all.
const address = new URLSearchParams(window.location.search);
const samples = address.get('library') === 'many' ? Array.from({ length: 5 }, () => SAMPLES).flat() : SAMPLES;
const rows = samples.map((s, index): Row => {
  const id = sampleFile(1200 + index, index, s.ratio, s.title, s.kind);
  if (s.noPicture) files.get(id)!.still = '';
  return {
    id, title: s.title, document_type: s.type, kind: s.kind, origin: 'user_upload', status: 'active', confidentiality: 'internal', tags: index % 3 ? [] : ['الواحة'], description: null,
    original_name: `${s.title}.${s.kind === 'video' ? 'mp4' : s.kind === 'pdf' ? 'pdf' : 'png'}`, mime_type: s.kind === 'video' ? 'video/mp4' : s.kind === 'pdf' ? 'application/pdf' : 'image/png', size_bytes: 640_000 + (index % 19) * 310_000,
    owner_user_id: ME, uploaded_by_user_id: ME, created_at: day(-index), updated_at: day(-index), valid_from: null, valid_until: s.expired ? day(-3) : null, archived_at: null, folder_id: null,
    storage_bucket: 'files', storage_path: storagePath(id), link_count: s.project ? 1 + (index % 3) : 0, thumb_path: s.noPicture ? null : stillPath(id), duration_seconds: s.kind === 'video' ? 18 + index : null,
    width_px: files.get(id)!.width, height_px: files.get(id)!.height, aspect_ratio: s.ratio, primary_category: s.category ? s.category : s.type === 'logo' || s.type === 'other' ? null : s.type,
    asset_nature: index % 5 === 3 ? 'rendered' : 'real', acquisition_source: index % 4 ? 'own_shoot' : 'developer', production_state: s.type.startsWith('raw') ? 'raw' : 'final',
    reach: s.reach, reach_waiting: s.waiting ?? false, ai_description: s.said ?? null, project: s.project, marketing: !s.notMarketing,
  } as unknown as Row;
});

/** The filters this sample knows, read as the database reads them. */
interface Filters { marketing?: boolean; record_id?: string; unlinked?: boolean; expired?: boolean; linked_model?: string; document_type?: string[]; kind?: string[]; reach?: string[]; owner_user_id?: string[]; tags?: string[]; status?: string[]; origin?: string[]; role?: string[]; subject?: string[]; primary_category?: string[]; aspect_family?: string[]; asset_nature?: string[]; acquisition_source?: string[]; production_state?: string[]; duplicate?: boolean }
const isExpired = (r: Row) => Boolean(r.valid_until && Date.parse(r.valid_until) < Date.now());
const one = (list: string[] | undefined, value: string | null | undefined) => !list || list.includes(value ?? '');
const shape = (r: Row) => { const w = r.width_px ?? 1, h = r.height_px ?? 1; return w > h * 1.05 ? 'landscape' : h > w * 1.05 ? 'portrait' : 'square'; };
const roleOf = (r: Row) => (r.project ? 'marketing_asset' : null);
const found = (q: string, f: Filters) => rows.filter((r) => (!q || `${r.title} ${r.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase()))
  && (!f.marketing || r.marketing) && (!f.record_id || r.project === f.record_id) && (!f.linked_model || (f.linked_model === 'all_projects' && Boolean(r.project)))
  && !f.duplicate && one(f.status, r.status) && one(f.origin, r.origin) && one(f.role, roleOf(r)) && one(f.subject, r.document_type) && one(f.primary_category, r.primary_category) && one(f.aspect_family, shape(r))
  && one(f.asset_nature, r.asset_nature) && one(f.acquisition_source, r.acquisition_source) && one(f.production_state, r.production_state)
  && (!f.unlinked || r.link_count === 0) && (!f.expired || isExpired(r))
  && one(f.document_type, r.document_type) && one(f.kind, r.kind) && one(f.reach, r.reach ?? '') && one(f.owner_user_id, r.owner_user_id)
  && (f.tags ?? []).every((tag) => r.tags.includes(tag)));
const ORDER: Record<string, (a: Row, b: Row) => number> = {
  created_desc: (a, b) => b.created_at.localeCompare(a.created_at), created_asc: (a, b) => a.created_at.localeCompare(b.created_at), updated_desc: (a, b) => b.updated_at.localeCompare(a.updated_at),
  title_asc: (a, b) => a.title.localeCompare(b.title), title_desc: (a, b) => b.title.localeCompare(a.title), size_desc: (a, b) => b.size_bytes - a.size_bytes, size_asc: (a, b) => a.size_bytes - b.size_bytes,
};
/** One page of the answer, with the counts of everything found, as the database counts them. */
function search(body: Record<string, unknown>) {
  const list = address.get('empty') === 'library' ? [] : found(String(body.p_q ?? '').trim(), (body.p_filters ?? {}) as Filters).sort(ORDER[String(body.p_sort)]);
  const count = (of: (r: Row) => string[]) => list.flatMap(of).reduce<Record<string, number>>((all, key) => ({ ...all, [key]: (all[key] ?? 0) + 1 }), {});
  const size = Number(body.p_page_size ?? 60), from = (Number(body.p_page ?? 1) - 1) * size;
  return {
    rows: list.slice(from, from + size), total: list.length,
    facets: {
      document_type: count((r) => [r.document_type]), kind: count((r) => [r.kind]), reach: count((r) => (r.reach ? [r.reach] : [])), owner_user_id: count((r) => [r.owner_user_id]), tag: count((r) => r.tags), status: count((r) => [r.status]), origin: count((r) => [r.origin]), role: count((r) => (r.project ? ['marketing_asset'] : [])),
      linked_model: count((r) => (r.project ? ['all_projects'] : [])), health: { unlinked: list.filter((r) => r.link_count === 0).length, expired: list.filter(isExpired).length, duplicate: 0 },
    },
  };
}

/** An upload as the app saves it: kept, and on the page only once the page adds it (app_marketing_material_add). */
function saveUpload(body: Record<string, unknown>): Row {
  const id = String(body.id), kind = ['video', 'pdf'].includes(String(body.kind)) ? body.kind as 'video' | 'pdf' : 'image', seed = rows.length, name = String(body.original_name);
  const made = files.get(sampleFile(1900 + seed, seed, '16:9', name, kind))!;
  files.set(id, { ...made, id });
  const row = { ...rows[0]!, id, title: name.replace(/\.\w+$/, ''), document_type: 'other', primary_category: null, kind, original_name: name, mime_type: String(body.mime_type), size_bytes: Number(body.size_bytes), tags: [], created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(), storage_path: storagePath(id), thumb_path: stillPath(id), link_count: 0, project: undefined, marketing: false, reach: 'staff' } as unknown as Row;
  rows.unshift(row);
  return row;
}
// ?add=fails: an upload is saved, and the first try to put it on the page fails. ?add=refused: it is not this person's to add.
let failsLeft = address.get('add') === 'fails' ? 1 : 0;
function addToPage(body: Record<string, unknown>) {
  if (failsLeft > 0) { failsLeft--; return json(500, { message: 'sample failure' }); }
  const ids = body.p_files as string[];
  if (address.get('add') === 'refused') return json(200, { added: [], already: [], elsewhere: [], refused: ids });
  for (const row of rows) if (ids.includes(row.id)) Object.assign(row, { marketing: true, project: body.p_project ?? undefined, link_count: body.p_project ? 1 : 0 });
  return json(200, { added: ids, already: [], elsewhere: [], refused: [] });
}

export const library: Lane = {
  name: 'library',
  answer: ({ path, method, body }) => {
    if (path === '/rest/v1/rpc/business_files_search') return json(200, search(body));
    if (path === '/rest/v1/files' && method === 'POST') return json(201, saveUpload(body));
    if (path === '/rest/v1/rpc/app_marketing_material_add') return addToPage(body);
    if (path === '/rest/v1/file_document_types') return json(200, TYPES);
    if (path === '/rest/v1/file_vocabularies') return json(200, VOCAB);
    if (path === '/rest/v1/rpc/app_file_rights') return json(200, Object.fromEntries(((body.p_files ?? []) as string[]).map((id) => [id, { edit: true, approve: true, upkeep: true, delete: true }])));
    if (path === '/rest/v1/file_links' && method === 'GET') return json(200, rows.flatMap((r) => (r.project ? [{ file_id: r.id, model_id: 'projects', record_id: r.project }] : [])));
    if (path === '/rest/v1/folders' && method === 'GET') return json(200, [{ id: uuid(1500), name: 'تصوير الواحة', parent_folder_id: null, created_at: day(-30), updated_at: day(-3) }]);
    return null;
  },
};
