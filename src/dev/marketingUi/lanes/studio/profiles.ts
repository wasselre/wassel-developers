/**
 * Studio → Writing profiles and Learn: a profile in every state, with samples, and more past posts. The first three
 * profiles stay marketingPreview.tsx's. `?learn=empty|reading|failed|off` shows the learning page in that state.
 * Nothing is written or read for real: every answer is a sample row kept in memory.
 */
import type { LearnRun, ProfileRow, ProfileVersion, WriterApi, WritingPost } from '@/lib/studioWriter/client';
import { cleanProfileSpec, type ProfileSample } from '@/lib/studioWriter/core';
import { day, P1, uuid } from '../../base';

const learn = new URLSearchParams(window.location.search).get('learn');
const spec = (ar: string, en: string, descriptionAr: string, descriptionEn: string, goals: string[]) => cleanProfileSpec({
  name_ar: ar, name_en: en, description_ar: descriptionAr, description_en: descriptionEn,
  job: { goals_suited: goals, goal_notes: [], default_cta: 'احجز زيارتك' },
  design: { guide: 'VOICE: plain and warm.\nHEADLINES: one idea in six words.', guide_ar: 'الأسلوب: بسيط ودافئ.\nالعناوين: فكرة واحدة في ست كلمات.', pieces: [
    { key: 'headline', label_en: 'Headline', label_ar: 'العنوان', what: 'One idea that frames the list.', count_min: 1, count_max: 1, words_max: 6, required: true },
    { key: 'sub', label_en: 'Supporting line', label_ar: 'السطر المساند', what: 'One fact that grounds the headline.', count_min: 0, count_max: 1, words_max: 8, required: false },
    { key: 'features', label_en: 'Feature lines', label_ar: 'أسطر المزايا', what: 'Unit types, areas, rooms and payment, one fact per line, strongest first.', count_min: 3, count_max: 5, words_max: 5, required: true }] },
  caption: { guide: 'VOICE: warm.\nSTRUCTURE: the idea, two facts, then the call to action.', guide_ar: 'الأسلوب: دافئ.\nالبنية: الفكرة، ثم معلومتان، ثم الدعوة.', lines_min: 1, lines_max: 4, chars_max: 400 },
});
const sample = (goal: ProfileSample['goal'], headline: string, sub: string, features: string[], caption: string, purpose: ProfileSample['purpose'] = 'paid'): ProfileSample => ({
  goal, purpose, project_id: P1, project_name: 'مشروع تجريبي', words: { headline, sub, features, caption }, gap: '', fact_issues: [], fact_issues_ar: [], shape_issues: [], shape_issues_ar: [], model: 'sample', seconds: 8,
});
const good = [
  sample('introduce', 'بيتك في حي هادئ', 'على بعد خطوات من الحديقة', ['ثلاث غرف نوم', 'موقف خاص لكل وحدة', 'مصعد ومدخل ذكي'], 'وحدات على الخارطة في حي هادئ وقريب من الخدمات.\nاحجز زيارتك وشاهد المخططات.'),
  sample('space', 'مساحة تكفي العائلة', '', ['ثلاث غرف نوم', 'مجلس مستقل', 'مطبخ بمدخل خاص'], 'مساحات موزعة بعناية، وخصوصية لكل فرد في العائلة.', 'organic'),
  sample('design', 'تفاصيل تراها كل يوم', 'تشطيب هادئ وألوان طبيعية', ['واجهات حجرية', 'نوافذ واسعة'], 'تشطيبات اختيرت لتبقى جميلة مع السنين.'),
];
const flawed = [good[0]!,
  { ...good[1]!, fact_issues: ['caption: 999 is not a number in the verified facts'], fact_issues_ar: ['الكابشن: الرقم 999 غير موجود في المعلومات المؤكدة'], shape_issues: ['headline: 8 words, the profile allows 6'], shape_issues_ar: ['العنوان: 8 كلمات، والملف يسمح بـ6'], gap: 'No drive times are in the facts, so the location line is empty.', gap_ar: 'لا توجد أوقات قيادة في المعلومات، فبقي سطر الموقع فارغاً.' },
  good[2]!];

const row = (n: number, ar: string, en: string, patch: Partial<ProfileRow>): ProfileRow => ({
  id: uuid(1600 + n), profile_no: 10 + n, type_id: null, origin: 'learned', name_ar: ar, name_en: en, status: 'approved', error: null, current_version: 1, approved_version: 1, sample_project_id: P1, writer_model: 'sample', updated_at: day(-n), ...patch,
});
const rows: ProfileRow[] = [
  row(0, 'قائمة مزايا بعينات', 'Feature list, with samples', { origin: 'starter' }),
  row(1, 'افتتاح مشروع', 'Project launch', { current_version: 3, approved_version: 2 }),
  row(2, 'لحظة من اليوم', 'A moment of the day', { status: 'failed', current_version: 0, approved_version: null, error: 'The posts of this type have too few words to learn from.' }),
  row(3, 'سؤال وجواب', 'Question and answer', { status: 'building', current_version: 0, approved_version: null }),
  row(4, 'عرض قديم', 'An old offer', { status: 'archived' }),
  row(5, 'خطة الدفع', 'Payment plan', { status: 'draft', approved_version: null }),
  row(6, 'قرب المدارس', 'Near the schools', { status: 'draft', approved_version: null }),
];
const version = (p: ProfileRow, samples: ProfileSample[], patch: Partial<ProfileVersion> = {}): ProfileVersion => ({
  profile_id: p.id, version: p.current_version, source: 'ai', built_from: {}, samples, samples_status: samples.length ? 'done' : 'none', samples_error: null, created_at: day(-1),
  spec: spec(p.name_ar, p.name_en, 'عنوان قصير ثم قائمة واضحة. يناسب مشروعاً لديه ما يعرضه.', 'A short headline, then a clear list. Suits a project with plenty to show.', ['introduce', 'space', 'design', 'price']), ...patch,
});
const versions: ProfileVersion[] = [
  version(rows[0]!, good), version(rows[1]!, flawed), version(rows[4]!, good),
  version(rows[5]!, [], { samples_status: 'running' }), version(rows[6]!, [], { samples_status: 'failed', samples_error: 'The samples could not be written. Try again.' }),
];
const post = (n: number, caption: string): WritingPost => ({ id: uuid(1700 + n), source: 'pasted', post_type: 'text', platform: null, slides: [], caption, likes: 0, published_on: null, created_at: day(-n) });
const posts = ['بيتك في حي هادئ، وكل ما تحتاجه قريب منك. ثلاث غرف نوم ومجلس مستقل وموقف خاص.', 'نفتتح المرحلة الثانية من المشروع هذا الأسبوع.', 'مساحات من [رقم] م² بتشطيب كامل.\nاحجز زيارتك اليوم.', 'مدرسة الحي على بعد دقائق، والحديقة أمام الباب.', 'كيف تختار المساحة المناسبة لعائلتك؟ ثلاث نقاط تساعدك.'].map((text, i) => post(i, text));

export const withProfiles = (api: WriterApi): WriterApi => {
  const own = (id: unknown) => rows.find((p) => p.id === id);
  const run = async (): Promise<LearnRun | null> => {
    const real = await api.latestRun();
    if (learn === 'empty' || learn === 'off') return null;
    if (real && learn === 'reading') return { ...real, status: 'reading', stage: 'describe', progress: { posts: 12, described: 5 } };
    if (real && learn === 'failed') return { ...real, status: 'failed', error: 'The reading stopped before it finished.' };
    return real;
  };
  return {
    ...api,
    setup: async () => ({ ...await api.setup(), ...(learn === 'off' ? { enabled: false } : {}) }),
    profiles: async () => [...await api.profiles(), ...structuredClone(rows)],
    profile: async (id) => { const p = own(id); return p ? structuredClone({ profile: p, versions: versions.filter((v) => v.profile_id === id) }) : api.profile(id); },
    currentVersions: async (ids) => [...await api.currentVersions(ids), ...structuredClone(versions.filter((v) => ids.includes(v.profile_id) && own(v.profile_id)?.current_version === v.version))],
    posts: async () => (learn === 'empty' ? [] : [...await api.posts(), ...structuredClone(posts)]),
    latestRun: run,
    act: (async (action: string, input: Record<string, unknown> = {}) => {
      const p = own(input.profile_id), at = posts.findIndex((x) => x.id === input.post_id);
      if (action === 'post_delete' && at >= 0) { posts.splice(at, 1); return {}; }
      if (!p) return api.act(action as never, input as never);
      if (action === 'profile_approve') Object.assign(p, { status: 'approved', approved_version: p.current_version });
      else if (action === 'profile_lifecycle') Object.assign(p, { status: input.op === 'archive' ? 'archived' : input.op === 'retry' ? 'building' : p.approved_version ? 'approved' : 'draft', error: null });
      else if (action === 'profile_save') {
        const next = cleanProfileSpec(input.spec);
        Object.assign(p, { current_version: p.current_version + 1, name_ar: next.name_ar, name_en: next.name_en });
        versions.push(version(p, [], { spec: next, source: 'human' }));
      } else if (action === 'profile_samples') Object.assign(versions.find((v) => v.profile_id === p.id && v.version === p.current_version)!, { samples: good, samples_status: 'done', samples_error: null });
      return {};
    }) as WriterApi['act'],
  };
};
