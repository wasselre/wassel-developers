/** Lane: marketing material (Officer: AI Reader): the Files library inside the marketing workspace. */
import type { BusinessFileRow, FileDocumentTypeRow } from '@/types';
import { day, files, json, ME, sampleFile, stillPath, storagePath, uuid, type Lane, type Ratio } from '../base';

const TYPES = ([
  ['design', 'تصميم', 'Design'], ['raw_photo', 'تصوير خام', 'Raw photo'], ['raw_video', 'فيديو خام', 'Raw video'], ['ready_video', 'فيديو جاهز', 'Ready video'],
  ['brochure', 'بروشور', 'Brochure'], ['unit_plan', 'مخطط وحدة', 'Unit plan'], ['logo', 'شعار', 'Logo'], ['other', 'أخرى', 'Other'],
] as const).map(([value, label_ar, label_en], sort) => ({ value, label_ar, label_en, applies_to_kinds: [], default_confidentiality: 'internal', sort, active: true })) as unknown as FileDocumentTypeRow[];

const rows = ([
  ['واجهة الواحة نهاراً', 'raw_photo', '16:9', 'image'], ['واجهة الواحة ليلاً', 'raw_photo', '16:9', 'image'], ['منشور ثلاث غرف', 'design', '4:5', 'image'], ['ستوري يوم الزيارات', 'design', '9:16', 'image'],
  ['جولة الشقة النموذجية', 'raw_video', '9:16', 'video'], ['فيديو الافتتاح', 'ready_video', '16:9', 'video'], ['بروشور النخيل', 'brochure', '210:297', 'pdf'], ['مخطط وحدة A-12', 'unit_plan', '1:1', 'image'],
  ['مدخل برج الريم', 'raw_photo', '4:5', 'image'], ['منشور الدفعة الأولى', 'design', '4:5', 'image'], ['المسبح والحديقة', 'raw_photo', '16:9', 'image'], ['شعار الشركة', 'logo', '1:1', 'image'],
  ['غرفة المعيشة', 'raw_photo', '4:5', 'image'], ['مطبخ الشقة', 'raw_photo', '4:5', 'image'], ['إعلان الوحدات الأخيرة', 'design', '9:16', 'image'], ['إطلالة المساء', 'ready_video', '9:16', 'video'],
] as const).map(([title, document_type, ratio, kind], index): BusinessFileRow => {
  const id = sampleFile(1200 + index, index, ratio as Ratio, title, kind);
  return {
    id, title, document_type, kind, origin: 'upload', status: 'active', confidentiality: 'internal', tags: index % 3 ? [] : ['الواحة'], description: null,
    original_name: `${title}.${kind === 'video' ? 'mp4' : kind === 'pdf' ? 'pdf' : 'png'}`, mime_type: kind === 'video' ? 'video/mp4' : kind === 'pdf' ? 'application/pdf' : 'image/png', size_bytes: 640_000 + index * 310_000,
    owner_user_id: ME, uploaded_by_user_id: ME, created_at: day(-index), updated_at: day(-index), valid_from: null, valid_until: null, archived_at: null, folder_id: null,
    storage_bucket: 'files', storage_path: storagePath(id), link_count: index % 4, thumb_path: stillPath(id), duration_seconds: kind === 'video' ? 18 + index : null,
  } as unknown as BusinessFileRow;
});

export const library: Lane = {
  name: 'library',
  answer: ({ path, method, body }) => {
    if (path === '/rest/v1/rpc/business_files_search') {
      const q = String(body.p_q ?? '').trim(), filters = (body.p_filters ?? {}) as { document_type?: string[]; kind?: string[] };
      const found = rows.filter((r) => (!q || r.title.includes(q)) && (!filters.document_type?.length || filters.document_type.includes(r.document_type)) && (!filters.kind?.length || filters.kind.includes(r.kind)));
      const count = (key: 'document_type' | 'kind') => rows.reduce<Record<string, number>>((all, r) => ({ ...all, [r[key]]: (all[r[key]] ?? 0) + 1 }), {});
      return json(200, { rows: found, total: found.length, facets: { document_type: count('document_type'), kind: count('kind'), linked_model: {} } });
    }
    if (path === '/rest/v1/file_document_types') return json(200, TYPES);
    if (path === '/rest/v1/rpc/app_file_rights') return json(200, [...files.keys()].map((id) => ({ file_id: id, can_edit: true, can_delete: true })));
    if (path === '/rest/v1/folders' && method === 'GET') return json(200, [{ id: uuid(1500), name: 'تصوير الواحة', parent_folder_id: null, created_at: day(-30), updated_at: day(-3) }]);
    return null;
  },
};
