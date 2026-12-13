/**
 * Studio → Writer: a card at every stage, two approved profiles (one with approved samples, one without) and a writer that
 * answers with sample words. No AI is called and nothing is spent. Profiles and learning stay marketingPreview.tsx's.
 *
 *   ?cards=none            no cards yet
 *   ?profiles=none         no approved profile
 *   ?setup=missing         the company has not finished the setup steps
 *   ?writer-fail=card_brief   that action is refused once (any action's name; :always for every time)
 *   ?writer-slow           an answer takes 2 seconds, and writing 20
 */
import type { ProfileRow, ProfileVersion, WriterApi, WritingCard } from '@/lib/studioWriter/client';
import type { CardDraft, PostGoalKey, ProfileSample } from '@/lib/studioWriter/core';
import { day, P1, P2, P3, uuid } from '../../base';

const params = new URLSearchParams(window.location.search);
const [failing, always] = (params.get('writer-fail') ?? '').split(':');
let refusals = failing ? (always ? Infinity : 1) : 0;
const slow = params.has('writer-slow');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const PIECES = [{ key: 'headline', label_en: 'Headline', label_ar: 'العنوان', count_max: 1 }, { key: 'features', label_en: 'Features', label_ar: 'المزايا', count_max: 3 }];
const FEATURES = uuid(60), LOCATION = uuid(61);
const words = (headline: string, features: string[], caption: string, patch: Partial<CardDraft> = {}): CardDraft => ({
  headline, sub: '', benefits: features, caption, pieces: { headline, features }, claims: [], example_ids: [], issues: [], gap: '', gap_ar: '', written_at: day(-1), edited: false, shown: [],
  profile: { id: FEATURES, version: 1, name_ar: 'قائمة مزايا', name_en: 'Feature list', pieces: PIECES }, ...patch,
});
const card = (n: number, project: string, step: WritingCard['step'], goals: PostGoalKey[], draft: CardDraft | null, patch: Partial<WritingCard> = {}): WritingCard => ({
  id: uuid(1600 + n), project_id: project, purpose: n % 2 ? 'paid' : 'organic', step, brief: { goals, focus: null, cta: 'اطلب التفاصيل', writer_note: null, writing_profile_id: FEATURES }, draft,
  attention: null, ai_cost_usd: null, content_id: null, approved_at: step === 'approved' ? day(-1) : null, created_at: day(-9), updated_at: day(-n), ...patch,
});
const WARNING: CardDraft['issues'][number] = { code: 'profile_shape', severity: 'warning', message_ar: 'شكل الملف: «العنوان» أطول مما يقول الملف', message_en: 'Profile shape: the headline is longer than the profile says' };
const ERROR: CardDraft['issues'][number] = { code: 'fact', severity: 'error', message_ar: 'الكابشن: 3 دقائق ليست في معلومات المشروع الموثقة', message_en: 'Caption: 3 minutes is not in the project\'s verified facts' };

const rows: WritingCard[] = params.get('cards') === 'none' ? [] : [
  card(1, P1, 'words', ['space', 'price'], words('ثلاث غرف وحديقة لك وحدك', ['3 غرف نوم', 'حديقة خاصة', 'موقف مظلل'], 'بيت على الخارطة في مشروع الواحة.\nمساحة تكفي العائلة، وحديقة خاصة لكل وحدة.\nاطلب التفاصيل اليوم.', {
    issues: [WARNING], gap: 'The facts have no delivery date, so the caption leaves it out.', gap_ar: 'لا يوجد موعد تسليم في المعلومات، فلم يُذكر في الكابشن.',
    shown: [{ id: 'E1', post_id: uuid(90), text: 'شقق تبدأ من [رقم] في موقع هادئ' }, { id: 'E2', post_id: uuid(91), text: 'حديقة خاصة لكل بيت.\nاحجز زيارتك.' }],
  })),
  card(2, P2, 'words', ['location'], words('قريب من كل ما تحتاجه', ['المدرسة', 'المسجد', 'الحديقة'], 'مشروع النخيل، 3 دقائق عن الطريق الرئيسي.\nاحجز زيارتك.', { issues: [ERROR, WARNING] })),
  card(3, P3, 'writing', ['lifestyle'], null),
  card(4, P1, 'brief', ['price'], null, { attention: 'Writing this card took too long and stopped. Your brief is kept; shorten it and write again.' }),
  card(5, P2, 'brief', [], null, { brief: { goals: [], focus: null, cta: null, writer_note: null, writing_profile_id: LOCATION } }),
  card(6, P3, 'approved', ['design'], words('تفاصيل تلمسها كل يوم', ['رخام طبيعي', 'نوافذ عالية'], 'تشطيبات هادئة تدوم.\nاكتشف المشروع.')),
  card(7, P1, 'approved', ['introduce'], words('بيتك يبدأ هنا', ['3 غرف نوم', 'مدخل خاص'], 'تعرّف على مشروع الواحة.\nراسلنا على واتساب.'), { content_id: uuid(10) }),
  card(8, P2, 'words', ['space'], words('مساحة لكل فرد في العائلة', ['4 غرف نوم', 'غرفة معيشة واسعة'], 'بيت يكبر مع عائلتك.\nاطلب التفاصيل.', { edited: true })),
];
let made = 0;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const sample = (goal: PostGoalKey, purpose: 'paid' | 'organic', headline: string, features: string[], caption: string): ProfileSample => ({
  goal, purpose, project_id: P2, project_name: 'مشروع النخيل', words: { headline, features, caption }, gap: '', fact_issues: [], shape_issues: [], model: 'sample', seconds: 0,
});
const samples = [
  sample('space', 'paid', 'بيت يتسع للجميع', ['4 غرف نوم', 'مجلس مستقل', 'سطح خاص'], 'مساحات واضحة لكل فرد في العائلة.\nاطلب التفاصيل اليوم.'),
  sample('price', 'paid', 'سعر يبدأ معك', ['أقساط مريحة', 'حجز سهل'], 'ابدأ خطوتك الأولى نحو بيتك.\nراسلنا على واتساب.'),
  sample('design', 'organic', 'هدوء في كل زاوية', ['ألوان طبيعية', 'إضاءة ناعمة'], 'تصميم بسيط يريح العين.\nاكتشف المشروع.'),
];
const noProfiles = params.get('profiles') === 'none';
const seeSamples = (v: ProfileVersion): ProfileVersion => (v.profile_id === FEATURES ? { ...v, samples, samples_status: 'done' } : v);

export const withWriterRows = (api: WriterApi): WriterApi => ({
  ...api,
  setup: async () => ({ ...await api.setup(), projects_with_facts: params.get('setup') === 'missing' ? 0 : 3, ...(noProfiles ? { approved_profiles: 0, default_profile_id: null } : {}) }),
  cards: async () => structuredClone([...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))),
  card: async (id) => { const row = rows.find((c) => c.id === id); return row ? structuredClone(row) : api.card(id); },
  profiles: async () => (await api.profiles()).map((p): ProfileRow => (noProfiles && p.status === 'approved' ? { ...p, status: 'draft', approved_version: null } : p)),
  currentVersions: async (ids) => (await api.currentVersions(ids)).map(seeSamples),
  subscribe: (tables, f) => { const stop = api.subscribe(tables, f); listeners.add(f); return () => { stop(); listeners.delete(f); }; },
  act: (async (action: string, p: Record<string, unknown> = {}) => {
    if (slow) await wait(2000);
    if (action === failing && refusals > 0) { refusals -= 1; throw new Error('Sample refusal: nothing was saved.'); }
    if (action === 'card_create') {
      const row = card(50 + made, String(p.project_id), 'brief', [], null, { purpose: p.purpose as 'paid', brief: { goals: [], focus: null, cta: null, writer_note: null, writing_profile_id: noProfiles ? null : FEATURES }, updated_at: new Date().toISOString() });
      made += 1; rows.push(row); changed();
      return { card_id: row.id };
    }
    const row = rows.find((c) => c.id === p.card_id);
    if (!row) return api.act(action, p);
    const move = (patch: Partial<WritingCard>) => { Object.assign(row, patch, { updated_at: new Date().toISOString() }); changed(); };
    if (action === 'card_brief') move({ brief: { ...row.brief, ...p.brief as WritingCard['brief'] }, purpose: p.purpose as 'paid' });
    else if (action === 'card_write') {
      move({ step: 'writing', attention: null });
      setTimeout(() => move({ step: 'words', draft: words('كلمات نموذجية للمعاينة', ['ميزة أولى', 'ميزة ثانية'], 'نص نموذجي، ولم يُستخدم ذكاء اصطناعي.\nاطلب التفاصيل.') }), slow ? 20_000 : 1500);
    } else if (action === 'card_words') move({ draft: { ...row.draft!, pieces: p.pieces as CardDraft['pieces'], caption: String(p.caption), headline: String((p.pieces as CardDraft['pieces']).headline ?? ''), edited: true } });
    else if (action === 'card_approve') move({ step: 'approved', approved_at: new Date().toISOString() });
    else if (action === 'card_reopen') move({ step: 'words', approved_at: null });
    else if (action === 'card_send') move({ content_id: String(p.content_id) });
    return {};
  }) as WriterApi['act'],
});
