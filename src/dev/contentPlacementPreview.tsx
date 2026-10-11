import React from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '../pages/Marketing/studio.css';
import { PlacementPicker } from '../pages/Marketing/PlacementPicker';
import { PostBrief } from '../pages/Marketing/BatchPlanner';
import { ContentFilesView } from '../pages/Marketing/ContentFilesPanel';
import type { Placement, PlannedPost } from '../lib/marketingOS/planning';
// DEV-only component exercise: the live placement rows as fixtures; no requests.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');
const row = (key: string, platform: string, name_en: string, name_ar: string, width: number, height: number, aspect: string, media: string[], sort: number, min_width = 1080, tolerance = 0.01): Placement =>
  ({ key, platform, name_en, name_ar, width, height, aspect, media, sort, min_width, tolerance, source_url: 'https://example.invalid/spec' });
const catalog: Placement[] = [
  row('instagram_feed', 'instagram', 'Instagram feed', 'موجز إنستغرام', 1440, 1800, '4:5', ['image', 'video'], 1),
  row('instagram_story', 'instagram', 'Instagram story', 'ستوري إنستغرام', 1440, 2560, '9:16', ['image', 'video'], 2),
  row('instagram_reels', 'instagram', 'Instagram reels', 'ريلز إنستغرام', 1440, 2560, '9:16', ['video'], 3),
  row('facebook_feed', 'facebook', 'Facebook feed', 'موجز فيسبوك', 1440, 1800, '4:5', ['image', 'video'], 4, 1080, 0.03),
  row('facebook_story', 'facebook', 'Facebook story', 'ستوري فيسبوك', 1440, 2560, '9:16', ['image', 'video'], 5),
  row('facebook_reels', 'facebook', 'Facebook reels', 'ريلز فيسبوك', 1440, 2560, '9:16', ['video'], 6, 1080, 0.03),
  row('tiktok_feed', 'tiktok', 'TikTok', 'تيك توك', 1080, 1920, '9:16', ['image', 'video'], 7, 720),
  row('snapchat_story', 'snapchat', 'Snapchat', 'سناب شات', 1080, 1920, '9:16', ['image', 'video'], 8, 720),
  row('youtube_shorts', 'youtube', 'YouTube Shorts', 'يوتيوب شورتس', 1080, 1920, '9:16', ['video'], 9, 720),
  row('linkedin_post', 'linkedin', 'LinkedIn post', 'منشور لينكدإن', 1080, 1350, '4:5', ['image', 'video'], 10, 720),
  row('x_post', 'x', 'X post', 'منشور إكس', 1920, 1080, '16:9', ['image', 'video'], 11, 1200),
];
const DAYS = [['Sun', 'الأحد'], ['Mon', 'الإثنين'], ['Tue', 'الثلاثاء'], ['Wed', 'الأربعاء']];
function Preview() {
  const [ar, setAr] = React.useState(true);
  const [week, setWeek] = React.useState<PlannedPost[][]>([[{ placements: ['instagram_feed', 'facebook_feed'] }], [], [{ placements: ['instagram_reels', 'tiktok_feed'], brief: 'جولة فيديو في الشقة النموذجية' }], []]);
  const [form, setForm] = React.useState<string[]>(['instagram_feed', 'instagram_story', 'x_post']);
  const set = (d: number, posts: PlannedPost[]) => setWeek(week.map((p, i) => (i === d ? posts : p)));
  return (
    <main className="alk-marketing" dir={ar ? 'rtl' : 'ltr'} style={{ maxWidth: 1100, margin: '24px auto', padding: 16, background: '#f5f2ee' }}>
      <button className="alk-btn" onClick={() => setAr(!ar)}>العربية / English</button>
      <h3 className="alk-panel-title">{ar ? 'نمط الأسبوع' : 'Weekly pattern'}</h3>
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
        {DAYS.map(([en, a], d) => (
          <div key={en} className="border border-sand rounded-xl p-2 bg-white">
            <div className="flex items-center justify-between mb-1.5"><strong className="text-sm">{ar ? a : en}</strong>
              <button className="alk-btn icon" onClick={() => set(d, [...week[d]!, { placements: ['instagram_feed'] }])}>+</button></div>
            {!week[d]!.length && <p className="alk-muted" style={{ margin: 0 }}>{ar ? 'لا نشر' : 'No posts'}</p>}
            {week[d]!.map((post, i) => (
              <div key={i} className="border-t border-sand/50 pt-1.5 mt-1.5">
                <span className="text-[11px] text-charcoal/50">#{i + 1}</span>
                <PlacementPicker compact ar={ar} catalog={catalog} value={post.placements} onChange={(next) => set(d, week[d]!.map((p, j) => (j === i ? { ...p, placements: next } : p)))} />
                <PostBrief value={post.brief} fallback="محتوى نوفمبر العضوي" ar={ar} onChange={(brief) => set(d, week[d]!.map((p, j) => (j === i ? { ...p, brief } : p)))} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="alk-divider" />
      <h3 className="alk-panel-title">{ar ? 'نموذج المحتوى' : 'Content form'}</h3>
      <div style={{ maxWidth: 560 }}><PlacementPicker ar={ar} catalog={catalog} value={form} onChange={setForm} /></div>
      <div className="alk-divider" />
      <div style={{ maxWidth: 560 }}><ContentFilesView ar={ar} catalog={catalog} placements={form} uploaded={[{ width: 1080, height: 1350 }, { width: 1080, height: 1080 }]} /></div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
