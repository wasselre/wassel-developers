/**
 * Lane: planning and posting (Officer: TikTok): the calendar, Publishing and its schedule pop-up. It also holds the
 * posts the Requests list and the home show, so the same post looks the same everywhere.
 */
import type { Content, Publication, WorkspaceData } from '@/lib/marketingOS/app';
import type { ChannelsView, PublishRouteView, TikTokCreatorOptions } from '@/lib/marketingOS/instagram';
import type { Placement } from '@/lib/marketingOS/planning';
import { day, json, ME, OTHER, P1, P2, P3, sampleFile, uuid, type Lane, type Ratio } from '../base';

/** The placements the database ships (20261011130000 and 20261019130000), so the preview offers the real sizes. */
export const placements = ([
  ['instagram_feed', 'instagram', 'Instagram feed', 'موجز إنستغرام', 1440, 1800, '4:5', ['image', 'carousel', 'video'], true, 10],
  ['instagram_story', 'instagram', 'Instagram story', 'ستوري إنستغرام', 1440, 2560, '9:16', ['image', 'video'], false, null],
  ['instagram_reels', 'instagram', 'Instagram reels', 'ريلز إنستغرام', 1440, 2560, '9:16', ['video'], true, null],
  ['facebook_feed', 'facebook', 'Facebook feed', 'موجز فيسبوك', 1440, 1800, '4:5', ['image', 'carousel', 'video'], true, 10],
  ['facebook_story', 'facebook', 'Facebook story', 'ستوري فيسبوك', 1440, 2560, '9:16', ['image', 'video'], false, null],
  ['facebook_reels', 'facebook', 'Facebook reels', 'ريلز فيسبوك', 1440, 2560, '9:16', ['video'], true, null],
  ['tiktok_feed', 'tiktok', 'TikTok', 'تيك توك', 1080, 1920, '9:16', ['image', 'carousel', 'video'], true, 35],
  ['snapchat_story', 'snapchat', 'Snapchat', 'سناب شات', 1080, 1920, '9:16', ['image', 'video'], false, null],
  ['youtube_shorts', 'youtube', 'YouTube Shorts', 'يوتيوب شورتس', 1080, 1920, '9:16', ['video'], true, null],
  ['linkedin_post', 'linkedin', 'LinkedIn post', 'منشور لينكدإن', 1080, 1350, '4:5', ['image', 'carousel', 'video'], true, 20],
  ['x_post', 'x', 'X post', 'منشور إكس', 1920, 1080, '16:9', ['image', 'carousel', 'video'], true, 4],
] as const).map(([key, platform, name_en, name_ar, width, height, aspect, formats, shows_caption, max_slides], index) => ({
  key, platform, name_en, name_ar, width, height, aspect, formats: [...formats], media: formats.filter((f) => f !== 'carousel'), shows_caption, max_slides,
  sort: index + 1, min_width: 720, tolerance: 0.01, source_url: null,
})) as unknown as Placement[];

type Post = { n: number; ar: string; project: string; where: string; ratio: Ratio; at: number | null; hour?: number; state: 'draft' | 'approved' | 'scheduled' | 'published' | 'attention'; video?: boolean; caption: string };
const posts: Post[] = [
  { n: 300, ar: 'ثلاث غرف تطل على الحديقة', project: P1, where: 'instagram_feed', ratio: '4:5', at: 1, hour: 19, state: 'scheduled', caption: 'ثلاث غرف نوم وصالة تفتح على الحديقة. اطلب المخطط اليوم.' },
  { n: 301, ar: 'جولة داخل الشقة النموذجية', project: P1, where: 'instagram_reels', ratio: '9:16', at: 2, hour: 20, state: 'scheduled', video: true, caption: 'جولة في الشقة النموذجية بمشروع الواحة.' },
  { n: 302, ar: 'كم دقيقة إلى المدرسة؟', project: P2, where: 'facebook_feed', ratio: '4:5', at: 3, hour: 17, state: 'approved', caption: 'خمس دقائق إلى المدرسة، وسبع إلى الحديقة العامة.' },
  { n: 303, ar: 'ستوري يوم الزيارات', project: P2, where: 'instagram_story', ratio: '9:16', at: -1, hour: 16, state: 'published', caption: '' },
  { n: 304, ar: 'الدفعة الأولى ببساطة', project: P3, where: 'instagram_feed', ratio: '4:5', at: -3, hour: 18, state: 'published', caption: 'كيف تبدأ بالدفعة الأولى؟ ثلاث خطوات واضحة.' },
  { n: 305, ar: 'إطلالة المساء', project: P3, where: 'tiktok_feed', ratio: '9:16', at: -4, hour: 21, state: 'published', video: true, caption: 'برج الريم وقت الغروب.' },
  { n: 306, ar: 'مخطط الدور الأول', project: P1, where: 'linkedin_post', ratio: '4:5', at: 6, hour: 11, state: 'approved', caption: 'مخطط الدور الأول لمشروع الواحة.' },
  { n: 307, ar: 'واجهة المشروع', project: P2, where: 'x_post', ratio: '16:9', at: 0, hour: 13, state: 'attention', caption: 'واجهة مشروع النخيل كما ستكون.' },
  { n: 308, ar: 'مزايا الحي', project: P1, where: 'instagram_feed', ratio: '4:5', at: null, state: 'draft', caption: 'حديقة ومسجد ومدرسة على بعد خطوات.' },
  { n: 309, ar: 'إعلان الوحدات الأخيرة', project: P3, where: 'instagram_story', ratio: '9:16', at: null, state: 'approved', caption: '' },
  { n: 311, ar: 'جولة في الممشى', project: P1, where: 'tiktok_feed', ratio: '9:16', at: 4, hour: 20, state: 'approved', video: true, caption: 'جولة قصيرة في ممشى مشروع الواحة.' },
  { n: 310, ar: 'أسئلة شائعة عن الحجز', project: P2, where: 'facebook_feed', ratio: '4:5', at: null, state: 'draft', caption: 'كل ما تسأل عنه قبل الحجز.' },
];
const placementOf = (key: string) => placements.find((p) => p.key === key)!;

/** The organic posts with their pictures, for a lane that wants to show one. */
export const samplePosts = posts;

const tiktokDirect = new URLSearchParams(window.location.search).get('tiktok') !== 'bundle';
const creator: TikTokCreatorOptions = {
  creatorUsername: 'waha.homes', creatorNickname: 'Waha Homes', privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
  commentDisabled: false, duetDisabled: false, stitchDisabled: true, maxVideoPostDurationSec: 600,
};
const routes: PublishRouteView[] = [
  { platform: 'instagram', route: 'in_house', reason: null, inHouseOn: true, bridgeOn: false, handle: 'waha.homes', accountId: uuid(60), connectionId: uuid(160), externalId: '1784' },
  { platform: 'facebook', route: 'in_house', reason: null, inHouseOn: true, bridgeOn: false, handle: 'Waha Homes', accountId: uuid(61), connectionId: uuid(161), externalId: '1021' },
  tiktokDirect
    ? { platform: 'tiktok', route: 'in_house', reason: null, inHouseOn: true, bridgeOn: false, handle: 'waha.homes', accountId: uuid(62), connectionId: uuid(162), externalId: 'sample-open-id' }
    : { platform: 'tiktok', route: 'bundle', reason: null, inHouseOn: false, bridgeOn: true, handle: 'waha.homes', accountId: uuid(62) },
  { platform: 'linkedin', route: 'in_house', reason: null, inHouseOn: true, bridgeOn: false, handle: 'Waha Homes', accountId: uuid(63), connectionId: uuid(163), externalId: '77' },
  { platform: 'snapchat', route: null, reason: 'connect_account', inHouseOn: true, bridgeOn: false, handle: null, accountId: null },
  { platform: 'x', route: null, reason: 'reconnect_meta', inHouseOn: true, bridgeOn: false, handle: 'waha_homes', accountId: null },
];
export const publishing = { ready: true, connected: true, activated: true, handle: 'waha.homes', routes };
export const channels = async (): Promise<ChannelsView> => ({
  activated: true, team: 'ok',
  channels: routes.map((r) => ({ platform: r.platform, state: r.route ? 'connected' as const : 'not_connected' as const, handle: r.handle })),
});

const enrich = (data: WorkspaceData) => {
  data.accounts = routes.filter((r) => r.accountId).map((r) => ({ id: r.accountId!, platform: r.platform, handle: r.handle ?? '', is_connected: true, can_publish: true }));
  for (const [index, post] of posts.entries()) {
    const id = uuid(post.n), place = placementOf(post.where), asset = uuid(post.n + 100), mime = post.video ? 'video/mp4' : 'image/png';
    const file = sampleFile(post.n + 200, index, post.ratio, post.ar, post.video ? 'video' : 'image', post.video ? '' : post.ar);
    const approved = post.state !== 'draft', at = post.at === null ? null : day(post.at, post.hour);
    const content: Content = {
      id, ref: `C-${post.n}`, title: post.ar, content_type_id: uuid(90), project_id: post.project, campaign_id: null, purpose: 'organic', workflow_version_id: uuid(91), row_id: null,
      due_at: null, target_publish_at: at, organic_platforms: [place.platform], placements: [post.where], format: post.video ? 'video' : 'image', slides: null,
      data: { caption: post.caption, ...(approved ? { app_approval: { content_id: id, round: 1, caption: post.caption, files: [{ file_id: file }], approved_by: OTHER, approved_at: day(-5) } } : {}) },
      updated_at: day(-1), created_at: day(-9 + index % 4),
    };
    data.content.push(content);
    data.assets.push({ id: asset, title: post.ar, kind: post.video ? 'video' : 'photo', file_id: file, mime_type: mime, size_bytes: 2_400_000, duration_seconds: post.video ? 21 : null, aspect_ratio: post.ratio });
    data.links.push({ asset_id: asset, content_id: id, role: 'final', superseded_at: null });
    if (!approved) {
      data.tasks.push({ id: uuid(post.n + 300), subject_table: 'mos_content', subject_id: id, step_key: index % 2 ? 'design' : 'writing', workflow_version_id: uuid(91), role_key: 'writer', assignee_user_id: ME, due_at: day(index % 3), blocked: false, blocked_reason: null, status: 'open', round: 1, note: null, opened_at: day(-2) });
      continue;
    }
    if (post.state === 'approved') continue;
    const publication: Publication = {
      id: uuid(post.n + 400), content_id: id, platform: place.platform, account_id: routes.find((r) => r.platform === place.platform)?.accountId ?? null,
      status: post.state === 'published' ? 'published' : 'scheduled', scheduled_at: at, published_at: post.state === 'published' ? at : null,
      external_url: post.state === 'published' ? `https://example.com/p/${post.n}` : null, hold_reason: post.state === 'attention' ? 'account_not_connected' : null, hold_detail: null, bundle_status: post.state === 'scheduled' ? 'WAITING' : null, bundle_error: null, placement: post.where, post_settings: null,
    };
    data.publications.push(publication);
    data.execution.push({
      id: uuid(post.n + 500), kind: 'organic', subject_id: id, campaign_id: null, content_id: id, publication_id: publication.id, revision: 1, destination: place.platform,
      status: post.state === 'published' ? 'succeeded' : post.state === 'attention' ? 'failed' : 'submitted', reason: post.state === 'attention' ? 'account_not_connected' : null,
      snapshot: { scheduled_at: at ?? undefined, caption: post.caption, files: [{ file_id: file }] }, external_id: null, external_url: publication.external_url, published_at: publication.published_at, attempts: 1,
    });
  }
};

export const planning: Lane = {
  name: 'planning', enrich,
  answer: ({ path, method, body }) => {
    if (path === '/rest/v1/app_placements' && method === 'GET') return json(200, placements);
    if (path === '/api/instagram') return body.action === 'tiktok_creator_info' ? json(200, creator) : json(403, { error: 'Preview only: nothing was sent to a platform.' });
    return null;
  },
};
