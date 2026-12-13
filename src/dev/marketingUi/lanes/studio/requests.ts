/**
 * Studio → Requests and New content. The posts themselves come from lanes/planning.ts; this adds what only Requests
 * shows: late and blocked work, a paid request and its campaign's placements, posts with no picture yet, a standalone
 * assignment, the production steps and two batches. Undo archives a batch on this page only.
 *
 *   ?project=…0009 in the address (after #/m/content) is a project with nothing in it yet
 *   ?sizes=failed   the platforms' sizes cannot be read; ?sizes=none  there are none (the older form)
 */
import type { Content, WorkspaceData } from '@/lib/marketingOS/app';
import { day, json, ME, OTHER, P1, P2, P3, uuid, type Lane } from '../../base';

const sizes = new URLSearchParams(window.location.search).get('sizes');
const WORKFLOW = uuid(1500);
/** A person whose name carries a role, as companies write them: the owner's column has to hold it. */
const REVIEWER = uuid(1590);

interface Wanted { n: number; title: string; project: string; step: string; owner: string | null; due: number; where: string[]; format: Content['format']; purpose?: Content['purpose']; campaign?: string; blocked?: string; row?: string }
const wanted: Wanted[] = [
  { n: 1501, title: 'فيديو تسليم المرحلة الأولى', project: P1, step: 'design', owner: ME, due: -3, where: ['instagram_reels', 'tiktok_feed'], format: 'video' },
  { n: 1502, title: 'إعلان زيارة الوحدة النموذجية', project: P2, step: 'writing_review', owner: REVIEWER, due: -1, where: ['instagram_feed', 'instagram_story'], format: 'image', purpose: 'paid', campaign: uuid(31) },
  { n: 1503, title: 'كاروسيل خطوات التملك من الحجز حتى استلام المفتاح', project: P3, step: 'design', owner: ME, due: 4, where: ['instagram_feed'], format: 'carousel', blocked: 'بانتظار صور الواجهة من المصوّر', row: uuid(1590) },
  { n: 1504, title: 'منشور موقف السيارات', project: P1, step: 'brief', owner: null, due: 6, where: ['x_post'], format: 'image', purpose: 'both', campaign: uuid(30) },
];

const enrich = (data: WorkspaceData) => {
  data.people.push({ id: REVIEWER, name_ar: 'المراجعة · كاتب محتوى التسويق', name_en: 'Review · marketing Content Writer', email: 'review@example.test' });
  data.projects.push({ id: uuid(9), project_name: 'مشروع الندى' });
  data.types.push({ id: uuid(1510), key: 'carousel', label_ar: 'كاروسيل', label_en: 'Carousel', workflow_id: null }, { id: uuid(1511), key: 'video', label_ar: 'فيديو', label_en: 'Video', workflow_id: null });
  // A paid request may use only its campaign's placements.
  const palms = data.campaigns.find((c) => c.id === uuid(31));
  if (palms) palms.requirements = { execution_settings: { objective: 'leads', audience: '', daily_budget: 150, placements: ['instagram_feed', 'instagram_story', 'facebook_feed'], destination: 'instant_form' } };
  for (const item of wanted) {
    data.content.push({
      id: uuid(item.n), ref: `C-${item.n}`, title: item.title, content_type_id: uuid(90), project_id: item.project, campaign_id: item.campaign ?? null, purpose: item.purpose ?? 'organic',
      workflow_version_id: uuid(91), row_id: item.row ?? null, due_at: day(item.due), target_publish_at: day(item.due + 5), organic_platforms: ['instagram'], placements: item.where, format: item.format,
      slides: item.format === 'carousel' ? 5 : null, data: {}, updated_at: day(-1), created_at: day(-4),
    });
    data.tasks.push({
      id: uuid(item.n + 50), subject_table: 'mos_content', subject_id: uuid(item.n), step_key: item.step, workflow_version_id: uuid(91), role_key: 'writer', assignee_user_id: item.owner, due_at: day(item.due),
      blocked: Boolean(item.blocked), blocked_reason: item.blocked ?? null, status: 'open', round: 1, note: null, opened_at: day(-4),
    });
  }
  data.standalone.push({ id: uuid(1580), title: 'تحديث صور الموقع بعد التصوير الجديد', details: 'استبدال صور الواجهة في صفحة المشروع.', assignee_user_id: ME, due_at: day(2), status: 'open', project_id: P1 });
};

const batches = [
  { id: uuid(1560), name: 'محتوى ديسمبر', starts_on: '2026-12-01', ends_on: '2026-12-31', project_id: P1, campaign_id: null, created_by_user_id: ME, created_at: day(-14), undone_at: null as string | null },
  { id: uuid(1561), name: 'أسبوع الافتتاح', starts_on: '2026-11-15', ends_on: '2026-11-21', project_id: P2, campaign_id: null, created_by_user_id: OTHER, created_at: day(-30), undone_at: day(-28) },
];
const items = Array.from({ length: 19 }, (_, i) => ({ id: uuid(1600 + i), batch_id: batches[i < 12 ? 0 : 1]!.id, archived_at: i < 12 ? (i < 2 ? day(-6) : null) : day(-28) }));

const steps = [
  ['brief', 'Brief', 'الموجز', 'work', 'least_loaded', 'Marketing manager', 'مدير التسويق'],
  ['writing', 'Writing', 'الكتابة', 'work', 'least_loaded', 'Writer', 'الكاتب'],
  ['writing_review', 'Writing review', 'مراجعة الكتابة', 'approval', 'least_loaded', 'Marketing manager', 'مدير التسويق'],
  ['design', 'Production', 'الإنتاج', 'work', 'least_loaded', 'Designer', 'المصمم'],
  ['final_approval', 'Final approval', 'الاعتماد النهائي', 'approval', 'least_loaded', 'Marketing manager', 'مدير التسويق'],
].map(([key, name_en, name_ar, kind, assignment, role_en, role_ar], position) => ({ position, enabled: true, assignment, task_type: { key, name_en, name_ar, kind }, role: { name_en: role_en, name_ar: role_ar } }));

export const requestsLane: Lane = {
  name: 'studio-requests',
  enrich,
  answer: ({ path, method, query, body }) => {
    if (path === '/rest/v1/app_placements' && sizes) return sizes === 'none' ? json(200, []) : json(500, { message: 'sample refusal' });
    if (path === '/rest/v1/app_workspaces' && query.get('kind')) return json(200, { id: uuid(1570) });
    if (path === '/rest/v1/app_workflows') return json(200, { id: WORKFLOW });
    if (path === '/rest/v1/app_workflow_steps') return json(200, steps);
    if (path === '/rest/v1/app_content_batches') return json(200, batches);
    if (path === '/rest/v1/mos_content' && method === 'GET' && query.get('batch_id')) return json(200, items);
    if (path === '/rest/v1/rpc/app_marketing_batch_undo') {
      const batch = batches.find((b) => b.id === body.p_batch);
      if (!batch) return null;
      const live = items.filter((i) => i.batch_id === batch.id && !i.archived_at), kept = live.slice(0, 2);
      for (const item of live) if (!kept.includes(item)) item.archived_at = new Date().toISOString();
      batch.undone_at = new Date().toISOString();
      return json(200, { batch_id: batch.id, removed: live.length - kept.length, kept: kept.map((item, i) => ({ id: item.id, title: ['منشور بداية الشهر', 'جولة الحديقة'][i] })) });
    }
    if (path === '/rest/v1/rpc/app_marketing_batch' && body.p_action === 'preview') {
      return json(200, { total: 5, items: Array.from({ length: 5 }, (_, i) => ({ day: `2027-01-0${i + 3}`, n: 1, title: 'منشور', publish_at: day(20), placements: ['instagram_feed'], sizes: [], starts_at: day(5), late: false })), demand: [], step_labels: {} });
    }
    // Creating is refused, so the form shows its failure with everything typed still in it.
    if (path === '/rest/v1/rpc/app_marketing_content_create' || path === '/rest/v1/rpc/app_marketing_batch') return json(400, { message: 'Preview only: nothing was made.', code: 'P0001' });
    return null;
  },
};
