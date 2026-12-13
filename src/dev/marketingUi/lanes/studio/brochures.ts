/** Studio → Brochures. ?empty=brochures shows the page on a company's first day. */
import type { BrochureOverview, BrochureRow } from '@/lib/studioBrochures/client';
import { day, json, P1, P2, P3, picture, uuid, type Lane } from '../../base';

const brochure = (n: number, project: string, status: BrochureRow['status'], patch: Partial<BrochureRow> = {}): BrochureRow => ({
  id: uuid(1300 + n), brochure_no: n, project_id: project, profile_id: null, profile_version: null, orientation: n % 2 ? 'portrait' : 'landscape', language: n % 2 ? 'ar' : 'ar_en', is_sample: false, note: null,
  status, stage: status === 'running' ? 'pages' : null, progress: status === 'running' ? { page: 5, pages: 12 } : {}, pages: status === 'ready' ? Array.from({ length: 8 }, (_, i) => ({ page: i + 1, path: `sample/brochure-${n}-${i + 1}`, layout: 'photo' })) : [],
  issues: [], pdf_file_id: status === 'ready' ? uuid(1350 + n) : null, error_kind: null, released_at: null, created_at: day(-n), finished_at: status === 'ready' ? day(-n) : null, blocked: null, ...patch,
});
const brochures = [brochure(1, P1, 'ready'), brochure(2, P2, 'ready', { released_at: day(-1) }), brochure(3, P3, 'running'), brochure(4, P1, 'failed', { error_kind: 'no_pictures' })];
// The page reads a cover by its first page's path.
const covers = Object.fromEntries(brochures.filter((b) => b.status === 'ready').map((b, i) => [b.pages[0]!.path, picture(i + 5, b.orientation === 'portrait' ? '210:297' : '16:9', b.project_id === P1 ? 'مشروع الواحة' : 'مشروع النخيل')]));
/** ?empty=brochures shows the page as a company sees it on its first day. */
const empty = new URLSearchParams(window.location.search).get('empty') === 'brochures';
const overview: BrochureOverview = {
  enabled: true, in_plan: true, switched_on: true, has_contact: true, budget_max_sar: 200,
  sources: empty ? [] : [{ id: uuid(1400), file_id: uuid(1206), company_label: 'نخيل', project_name: 'بروشور النخيل', status: 'ready', error_kind: null, pages: 16, orientation: 'portrait', created_at: day(-12) } as never],
  runs: [], profiles: empty ? [] : [{ id: uuid(1401), profile_no: 1, run_id: null, writing_type_id: null, name_ar: 'هادئ بصور كبيرة', name_en: 'Calm, large pictures', summary_ar: 'صورة كاملة ثم كلام قليل.', summary_en: 'A full picture, then few words.', status: 'approved', error_kind: null, current_version: 1, approved_version: 1, sample_project_id: P1 }],
  brochures: empty ? [] : brochures, covers: empty ? {} : covers,
};
export const brochuresLane: Lane = {
  name: 'studio-brochures',
  answer: ({ path, body }) => {
    if (path !== '/api/marketing-studio') return null;
    switch (body.action) {
      case 'brochure_overview': return json(200, overview);
      case 'brochure_status': return json(200, { enabled: true, in_plan: true, switched_on: true });
      case 'brochure_waiting': return json(200, { brochures: empty ? [] : brochures.filter((b) => b.status === 'ready' && !b.released_at), covers });
      case 'brochure_get': case 'brochure_review_get': {
        const row = brochures.find((b) => b.id === body.brochure_id);
        return row ? json(200, { brochure: row, pdf_url: null, previews: Object.fromEntries(row.pages.map((p) => [p.path, picture(p.page + row.brochure_no, row.orientation === 'portrait' ? '210:297' : '16:9', p.page === 1 ? 'مشروع الواحة' : '')])) }) : null;
      }
      // Making, reading and approving spend AI money: the preview refuses them.
      default: return json(409, { error: 'Preview only: nothing was made and nothing was spent.', error_ar: 'معاينة فقط: لم يُصنع شيء ولم يُنفق شيء.' });
    }
  },
};
