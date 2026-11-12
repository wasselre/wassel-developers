import type { AiReviewApi } from '@/pages/Files/FilesAiReviewPage';
import type { AiReviewRow, FileLinkedRecord } from '@/types';

/** Stand-ins for the Files AI review page's reads and writes: sample files only, answered in memory, no network. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const REVIEW_LINKED = id(1101);
export const REVIEW_SUGGESTED = id(1102);
export const REVIEW_BARE = id(1103);

export function buildAiReviewApi({ fail = 'none', projectModelId, projectId }: { fail?: 'none' | 'refused' | 'offline'; projectModelId: string; projectId: string }) {
  const at = new Date(Date.now() - 3_600_000).toISOString();
  let rows: AiReviewRow[] = [
    { id: REVIEW_LINKED, original_name: 'مخطط-الدور-الأرضي.pdf', kind: 'pdf', mime_type: 'application/pdf', document_type: 'floor_plan', asset_nature: 'drawing', ai_description: 'مخطط الدور الأرضي لوحدة تجريبية بثلاث غرف.', tags: ['مخطط', 'دور أرضي'], ai_suggestions: null, ai_fields: ['ai_description'], ai_subjects: ['floor_plan'], created_at: at },
    { id: REVIEW_SUGGESTED, original_name: 'brochure-sample.pdf', kind: 'pdf', mime_type: 'application/pdf', document_type: 'brochure', asset_nature: null, ai_description: 'كتيب تسويقي لمشروع تجريبي أ.', tags: ['كتيب'], ai_suggestions: { links: [{ model_id: projectModelId, model_name: 'all_projects', record_id: projectId, label: 'مشروع تجريبي أ', matched_name: 'مشروع تجريبي أ', confidence: 0.92 }] }, ai_fields: ['ai_description'], ai_subjects: ['brochure'], created_at: at },
    { id: REVIEW_BARE, original_name: 'photo-0042.jpg', kind: 'document', mime_type: 'application/octet-stream', document_type: 'other', asset_nature: null, ai_description: null, tags: [], ai_suggestions: null, ai_fields: [], ai_subjects: [], created_at: at },
  ];
  const links = new Map<string, FileLinkedRecord[]>([[REVIEW_LINKED, [{ file_id: REVIEW_LINKED, model_id: projectModelId, model_name: 'all_projects', model_label_ar: 'المشاريع', model_label_en: 'Projects', record_id: projectId, label: 'مشروع تجريبي أ' }]]]);
  const asked = { approved: [] as string[], dismissed: [] as string[], attached: [] as string[] };
  const refuse = () => (fail === 'offline' ? Promise.reject(new TypeError('Failed to fetch')) : Promise.reject(new Error('not_allowed: sample refusal')));
  const api: AiReviewApi = {
    fetchAiReviewQueue: async () => (fail === 'none' ? rows.slice() : refuse()),
    fetchAiReviewCount: async () => rows.length,
    listDocumentTypes: async () => [
      { value: 'floor_plan', label_ar: 'مخطط', label_en: 'Floor plan' },
      { value: 'brochure', label_ar: 'كتيب', label_en: 'Brochure' },
    ] as never,
    listFileVocabularies: async () => [{ dimension: 'asset_nature', value: 'drawing', label_ar: 'رسم', label_en: 'Drawing' }] as never,
    signViewUrls: async () => ({}),
    fetchFileLinkedRecords: async (ids: string[]) => new Map(ids.map((fileId) => [fileId, links.get(fileId) ?? []])),
    approveAiSuggestions: async (fileId: string) => { asked.approved.push(fileId); rows = rows.filter((r) => r.id !== fileId); },
    dismissAiSuggestions: async (fileId: string) => { asked.dismissed.push(fileId); rows = rows.filter((r) => r.id !== fileId); },
    attachFileToRecord: async (fileId: string) => { asked.attached.push(fileId); },
    getFile: async () => null,
    getBusinessFile: async () => null,
  } as unknown as AiReviewApi;
  return { api, asked };
}
