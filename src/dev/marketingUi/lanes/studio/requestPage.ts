/**
 * Studio → one request's page: the states no other lane has (a brief, a review, a final approval, a blocked stage, a
 * carousel, a story, a video, a group, comments), and the actions that page takes, answered in memory.
 */
import type { Content, Task, WorkspaceData } from '@/lib/marketingOS/app';
import type { StudioShellApi } from '@/pages/Marketing/StudioWorkspace';
import { day, json, ME, OTHER, P1, P2, sampleFile, uuid, type Lane, type Ratio } from '../../base';

const STEPS = ['brief', 'writing', 'writing_review', 'design', 'final_approval'];
const caption = 'ثلاث غرف نوم وصالة تفتح على الحديقة، وخمس دقائق إلى المدرسة.\nاطلب المخطط اليوم ويصلك على جوالك.';
const words = {
  brief: 'منشور يعرّف بالوحدات المطلة على الحديقة قبل فتح الحجز.\nالجمهور: العائلات التي تبحث عن أول بيت لها.', message: 'الحديقة جزء من البيت.',
  headlines: 'غرفة تفتح على الحديقة\nثلاث غرف وصالة\nاحجز زيارتك', design_brief: 'صورة الواجهة وقت العصر، والعنوان في الأعلى، والشعار صغير في الزاوية.', visual_references: 'صور التصوير الأخير للحديقة.',
  caption, caption_confirmed_text: caption,
};
const film = { brief: words.brief, idea: 'جولة قصيرة من الباب إلى الحديقة.', hook: 'كم خطوة بين صالتك والحديقة؟', core_message: 'الحديقة جزء من البيت.', script: 'تفتح الباب.\nعشر خطوات إلى الصالة.\nوخطوة واحدة إلى الحديقة.', production_instructions: 'كاميرا محمولة، من غير موسيقى عالية.', caption, caption_confirmed_text: caption };

interface Row { n: number; title: string; step: string; data?: Record<string, unknown>; places?: string[]; format?: Content['format']; slides?: number; files?: Ratio[]; more?: Partial<Content>; task?: Partial<Task> }
const rows: Row[] = [
  { n: 2001, title: 'افتتاح باب الحجز', step: 'brief', data: { brief: words.brief } },
  { n: 2002, title: 'غرفة تفتح على الحديقة', step: 'writing', data: { ...words, caption_confirmed_text: '' } },
  { n: 2003, title: 'الحديقة جزء من البيت', step: 'writing_review', data: words },
  { n: 2004, title: 'ثلاث غرف وصالة', step: 'final_approval', data: words, files: ['4:5'], more: { purpose: 'both' } },
  { n: 2005, title: 'أسعار المرحلة الثانية', step: 'writing', data: { brief: words.brief }, task: { blocked: true, blocked_reason: 'ننتظر قائمة الأسعار من المبيعات.' } },
  { n: 2006, title: 'أربع مزايا للحي', step: 'design', data: words, format: 'carousel', slides: 4, files: ['4:5', '4:5'] },
  { n: 2007, title: 'ستوري يوم الزيارات المفتوح', step: 'final_approval', data: { ...words, caption: '', caption_confirmed_text: '' }, places: ['instagram_story', 'snapchat_story'], files: ['9:16'] },
  { n: 2008, title: 'عشر خطوات إلى الحديقة', step: 'writing', data: film, format: 'video', places: ['instagram_reels', 'tiktok_feed'] },
  { n: 2009, title: 'إعلان المجموعة الأول', step: 'design', data: words, files: ['4:5'], more: { row_id: uuid(2900) } },
  { n: 2010, title: 'إعلان المجموعة الثاني', step: 'design', data: words, more: { row_id: uuid(2900) } },
  { n: 2011, title: 'جولة مصورة في الحديقة', step: 'design', data: film, format: 'video', places: ['instagram_reels'], files: ['9:16'] },
];

export const requestPageLane: Lane = {
  name: 'studio-request-page',
  enrich: (data: WorkspaceData) => {
    const film_type = data.types.find((t) => t.key === 'video')?.id ?? uuid(2990);
    if (!data.types.some((t) => t.id === film_type)) data.types.push({ ...data.types[0]!, id: film_type, key: 'video', label_ar: 'فيديو', label_en: 'Video' });
    for (const r of rows) {
      const id = uuid(r.n), places = r.places ?? ['instagram_feed', 'facebook_feed'];
      data.content.push({
        id, ref: `C-${r.n}`, title: r.title, content_type_id: r.format === 'video' ? film_type : uuid(90), project_id: r.n % 2 ? P1 : P2, campaign_id: null, purpose: 'organic', workflow_version_id: uuid(91), row_id: null,
        due_at: null, target_publish_at: day(9, 19), organic_platforms: [places[0]!.split('_')[0]!], placements: places, format: r.format ?? 'image', slides: r.slides ?? null, data: r.data ?? {}, updated_at: day(-1), created_at: day(-9), ...r.more,
      });
      (r.files ?? []).forEach((ratio, i) => {
        const film_ = r.format === 'video', asset = uuid(r.n * 10 + i), file = sampleFile(r.n * 100 + i, r.n + i, ratio, `${r.title} ${i + 1}`, film_ ? 'video' : 'image', film_ ? '' : r.title);
        data.assets.push({ id: asset, title: `${r.title} ${i + 1}`, kind: film_ ? 'video' : 'photo', file_id: file, mime_type: film_ ? 'video/mp4' : 'image/png', size_bytes: 2_400_000, duration_seconds: film_ ? 6 : null, aspect_ratio: ratio });
        data.links.push({ asset_id: asset, content_id: id, role: 'final', superseded_at: null });
      });
      const group = Boolean(r.more?.row_id);
      if (group && r.n !== 2009) continue;
      STEPS.slice(0, STEPS.indexOf(r.step) + 1).forEach((step, i) => data.tasks.push({
        id: uuid(r.n * 1000 + i), subject_table: group ? 'mos_content_rows' : 'mos_content', subject_id: group ? uuid(2900) : id, step_key: step, workflow_version_id: uuid(91), role_key: 'writer', assignee_user_id: i % 2 ? ME : OTHER,
        due_at: day(2), blocked: false, blocked_reason: null, status: step === r.step ? 'open' : 'done', round: 1, note: null, opened_at: day(i - 7), ...(step === r.step ? r.task : {}),
      }));
    }
    data.comments.push(
      { id: uuid(2951), content_id: uuid(2004), campaign_id: null, author_user_id: OTHER, body: 'العنوان واضح. قرّبوا الشعار قليلًا من الزاوية.', created_at: day(-2) },
      { id: uuid(2952), content_id: uuid(2004), campaign_id: null, author_user_id: ME, body: 'تم.', created_at: day(-1) },
    );
  },
  answer: ({ path, body }) => (path === '/rest/v1/rpc/app_marketing_compliance_context'
    ? json(200, { kind: 'post', ref: body.p_ref, platform: body.p_platform, captionText: caption, settings: { banned_phrases: [] } }) : null),
};

/** Final approval needs a confirmed caption (the database refuses it otherwise), so an approved sample has one too. */
const approvedCaption = (c: Content): Content => (c.data.app_approval && c.data.caption && !c.data.caption_confirmed_text
  ? { ...c, data: { ...c.data, caption_confirmed_text: c.data.caption } } : c);

/** The page's own actions, so it can be used like the real one. `?role=analyst` is refused as the database would. */
export function withRequests(shell: StudioShellApi): StudioShellApi {
  const changed = new Map<string, Partial<Content>>();
  const marketing = async () => {
    const data = await shell.marketing();
    return { ...data, tasks: [...data.tasks], comments: [...data.comments], content: data.content.map((c) => approvedCaption({ ...c, ...changed.get(c.id) })) };
  };
  const action = async (name: string, p: Record<string, unknown>) => {
    if (!['content_save', 'task_complete', 'task_assign', 'comment_add'].includes(name)) return shell.action(name, p);
    if (new URLSearchParams(window.location.search).get('role') === 'analyst') throw new Error('Permission required: content.plan');
    await new Promise((resolve) => setTimeout(resolve, 250));
    const live = await shell.marketing(), now = new Date().toISOString();
    if (name === 'comment_add') { live.comments.push({ id: crypto.randomUUID(), content_id: String(p.content_id), campaign_id: null, author_user_id: ME, body: String(p.body), created_at: now }); return {}; }
    if (name === 'content_save') {
      const data = { ...(p.data as Record<string, string>) };
      data.caption_confirmed_text = p.confirm_caption ? data.caption ?? '' : '';
      changed.set(String(p.id), { data, updated_at: now });
      return {};
    }
    const task = live.tasks.find((t) => t.id === (p.task_id ?? p.id))!;
    if (name === 'task_assign') { Object.assign(task, { assignee_user_id: p.user_id || null, blocked: p.blocked, blocked_reason: p.blocked_reason }); return {}; }
    const back = p.result === 'changes_requested', next = STEPS[STEPS.indexOf(task.step_key) + (back ? -1 : 1)];
    Object.assign(task, { status: 'done', note: p.note ?? null });
    if (next) live.tasks.push({ ...task, id: crypto.randomUUID(), step_key: next, status: 'open', note: null, round: task.round + (back ? 1 : 0), opened_at: now });
    else changed.set(task.subject_id, { updated_at: now, data: { ...(await marketing()).content.find((c) => c.id === task.subject_id)!.data, app_approval: { content_id: task.subject_id, round: 1, caption, files: [], approved_by: ME, approved_at: now } } });
    return {};
  };
  return { ...shell, marketing, action: action as StudioShellApi['action'] };
}
