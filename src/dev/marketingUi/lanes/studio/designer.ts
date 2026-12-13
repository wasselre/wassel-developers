/**
 * Studio → Designer: a design in every state and profiles with sample pictures. Sample data only: pressing a button
 * changes these rows in this page's memory, and drawing never reaches an AI.
 *   ?designer=first-day   nothing made yet: no designs, profiles, approved words or past designs
 *   ?designer=reading     past designs being read;  ?designer=few   two past designs, under the three it needs
 *   ?designer=off         the designer switched off for the company
 */
import { marketingStudioFixture } from '@/dev/marketingPreview';
import { cleanDesignSettings, type Issue } from '@/lib/studioDesigner/core';
import type { DesignExample, DesignProfileRow, DesignProfileVersion, DesignRow, DesignRun, DesignSample, DesignType, DesignerApi, DrawnPicture } from '@/lib/studioDesigner/client';
import type { WritingCard } from '@/lib/studioWriter/client';
import { day, P1, P2, P3, picture, uuid, type Ratio } from '../../base';

const state = new URLSearchParams(window.location.search).get('designer');
const firstDay = state === 'first-day';
type Size = DrawnPicture['format'];
const RATIO: Record<Size, Ratio> = { '4x5': '4:5', '9x16': '9:16', '16x19': '16:19' };
const SIZE: Record<Size, [number, number]> = { '4x5': [1080, 1350], '9x16': [1080, 1920], '16x19': [1280, 1520] };
const pictures = new Map<string, string>();
const warning: Issue = { code: 'sample_small', severity: 'warning', message_ar: 'السطر الصغير قريب من حافة الصورة.', message_en: 'The small line sits close to the picture’s edge.' };
const error: Issue = { code: 'sample_building', severity: 'error', message_ar: 'العنوان يقع على المبنى.', message_en: 'The headline lands on the building.' };
const drawn = (seed: number, format: Size, words: string, verdict: DrawnPicture['verdict'] = 'pass', repairs: string[] = []): DrawnPicture => {
  const path = `sample/design-${seed}-${format}`;
  pictures.set(path, picture(seed, RATIO[format], words));
  return { format, path, width: SIZE[format][0], height: SIZE[format][1], picture_file_id: uuid(2000 + seed), verdict, issues: verdict === 'pass' ? [] : [verdict === 'warn' ? warning : error], repairs };
};

/* ── designs: one in each state ─────────────────────────────────────────── */
interface Sample { n: number; project: string; step: DesignRow['step']; headline: string; formats: Size[]; purpose?: DesignRow['purpose']; renders?: DrawnPicture[]; words?: boolean; card?: number; profile?: number; patch?: Partial<DesignRow> }
const design = ({ n, project, step, headline, formats, purpose = 'organic', renders, words = true, card = 820, profile = 100, patch }: Sample): DesignRow => ({
  id: uuid(1100 + n), card_id: uuid(card), project_id: project, profile_id: uuid(profile), profile_version: 1, purpose, formats, step,
  words: words ? { headline, sub: 'مساحات تناسب العائلة', benefits: ['ثلاث غرف نوم', 'حديقة خاصة'], caption: `${headline}.\nثلاث غرف نوم وصالة تفتح على الحديقة. اطلب التفاصيل اليوم.` } : null,
  renders: renders ?? [], attention: null, content_id: null, approved_at: step === 'approved' ? day(-2) : null, created_at: day(-6), updated_at: day(-(n % 5)), ...patch,
});
let designs: DesignRow[] = firstDay ? [] : [
  design({ n: 1, project: P1, step: 'review', headline: 'بيتك يبدأ هنا', formats: ['4x5', '9x16'], purpose: 'paid', renders: [drawn(1, '4x5', 'بيتك يبدأ هنا', 'warn', ['headline: 84 → 76 px', 'logo moved to the top']), drawn(1, '9x16', 'بيتك يبدأ هنا')] }),
  design({ n: 2, project: P2, step: 'review', headline: 'خطوات إلى الحديقة', formats: ['4x5', '16x19'], purpose: 'paid', profile: 102, card: 822, renders: [drawn(2, '4x5', 'خطوات إلى الحديقة', 'fail'), drawn(2, '16x19', 'خطوات إلى الحديقة')] }),
  design({ n: 3, project: P3, step: 'approved', headline: 'إطلالة لا تتكرر', formats: ['4x5', '9x16'], card: 823, renders: [drawn(3, '4x5', 'إطلالة لا تتكرر'), drawn(3, '9x16', 'إطلالة لا تتكرر')] }),
  design({ n: 4, project: P1, step: 'drawing', headline: 'آخر الوحدات', formats: ['4x5', '9x16'], purpose: 'paid', words: false, card: 821 }),
  design({ n: 5, project: P2, step: 'brief', headline: '', formats: ['4x5', '9x16', '16x19'], words: false, card: 822 }),
  design({ n: 6, project: P2, step: 'approved', headline: 'موقع هادئ وقريب', formats: ['9x16'], renders: [drawn(6, '9x16', 'موقع هادئ وقريب')], patch: { approved_at: day(-3) } }),
  design({ n: 7, project: P1, step: 'brief', headline: '', formats: ['4x5'], purpose: 'paid', words: false, patch: { attention: 'لم يكتمل الرسم: لا توجد صورة مناسبة للمشروع. أضف صورة ثم أعد المحاولة.' } }),
];

/* ── profiles with sample pictures ─────────────────────────────────────── */
const profileRow = (n: number, ar: string, en: string, status: DesignProfileRow['status'], patch: Partial<DesignProfileRow> = {}): DesignProfileRow => ({
  id: uuid(99 + n), profile_no: n, type_id: null, name_ar: ar, name_en: en, status, error: null, current_version: 1, approved_version: status === 'approved' ? 1 : null, sample_project_id: P1, updated_at: day(-n), ...patch,
});
const sample = (seed: number, format: Size, headline: string, verdict: DrawnPicture['verdict'] = 'pass', repairs: string[] = []): DesignSample => ({ ...drawn(seed, format, headline, verdict, repairs), headline });
const version = (profile: string, n: number, summary: [string, string], samples: DesignSample[], patch: Partial<DesignProfileVersion> = {}): DesignProfileVersion => ({
  profile_id: profile, version: n, settings: cleanDesignSettings({}), summary_ar: summary[0], summary_en: summary[1], source: 'ai', built_from: {}, samples, samples_status: 'done', samples_error: null, created_at: day(-9 + n),
  directions: {
    mood: { ar: 'هادئ ودافئ، كأنه بيت لا إعلان.', en: 'Calm and warm, like a home rather than an ad.' }, color: { ar: 'كلمات فاتحة على سماء داكنة، ولون مميز واحد.', en: 'Light words on a darker sky, with one accent.' },
    imagery: { ar: 'المبنى من الخارج في ضوء النهار أو الساعة الذهبية.', en: 'The building from outside, in daylight or the golden hour.' }, typography: { ar: 'عنوان كبير من سطرين على الأكثر.', en: 'A big headline of two lines at most.' },
    composition: { ar: 'الكلام في السماء فوق المبنى، والشعار في الأعلى.', en: 'Words in the sky above the building, the logo at the top.' }, branding: { ar: 'شعار الشركة وألوانها من صفحة الهوية.', en: 'The company’s logo and colours from Brand.' },
  }, ...patch,
});
let profiles: DesignProfileRow[] = firstDay ? [] : [
  profileRow(1, 'صورة وعنوان', 'Picture and headline', 'approved'),
  profileRow(2, 'سعر كبير', 'Big price', 'draft'),
  profileRow(3, 'تفاصيل بأيقونات', 'Details with icons', 'approved', { current_version: 2 }),
  profileRow(4, 'خبر المشروع', 'Project news', 'building', { current_version: 0 }),
  profileRow(5, 'عرض محدود', 'Limited offer', 'failed', { current_version: 0, error: 'تعذّر بناء الملف. أعد المحاولة.' }),
  profileRow(6, 'واجهة ليلية', 'Night front', 'archived'),
];
let versions: DesignProfileVersion[] = [
  version(uuid(100), 1, ['صورة واسعة للمبنى، وعنوان واحد كبير في السماء.', 'A wide picture of the building with one big headline in the sky.'], [sample(11, '4x5', 'بيتك يبدأ هنا'), sample(12, '9x16', 'يوم الزيارات', 'warn', ['headline: 90 → 82 px']), sample(14, '4x5', 'خطوات إلى الحديقة')]),
  version(uuid(101), 1, ['السعر أكبر ما في التصميم، وتحته سطر واحد.', 'The price is the biggest thing on it, with one line under it.'], [sample(15, '4x5', 'تبدأ من 640,000 ريال'), sample(16, '4x5', 'آخر الوحدات', 'fail')]),
  version(uuid(102), 1, ['مساحة الوحدة وغرفها في صف أيقونات.', 'The home’s area and rooms in a row of icons.'], [sample(17, '4x5', 'ثلاث غرف نوم'), sample(18, '16x19', 'مساحات أوسع')]),
  version(uuid(102), 2, ['مساحة الوحدة وغرفها في صف أيقونات، والسعر في الأسفل.', 'The home’s area and rooms in a row of icons, with the price at the bottom.'], [], { source: 'human', samples_status: 'running' }),
  version(uuid(105), 1, ['المبنى مضاء ليلًا.', 'The building lit at night.'], [sample(19, '4x5', 'ليلة هادئة')]),
];

/* ── past designs to learn from ─────────────────────────────────────────── */
const count = firstDay ? 0 : state === 'few' ? 2 : 16;
let examples: DesignExample[] = Array.from({ length: count }, (_, i) => ({ id: uuid(3000 + i), file_id: uuid(3100 + i), source: i % 3 ? 'upload' : 'content', platform: null, published_on: null, note: '', created_at: day(-i) }));
examples.forEach((e, i) => pictures.set(`file:${e.file_id}`, picture(30 + i, i % 4 === 3 ? '9:16' : '4:5', ['بيتك يبدأ هنا', 'آخر الوحدات', 'يوم الزيارات', 'موقع هادئ'][i % 4])));
const type = (n: number, ar: string, en: string, def: [string, string], tag: DesignType['use_tag'], from: number, size: number, selected: boolean): DesignType => ({
  id: uuid(3200 + n), run_id: uuid(3300), key: `sample-${n}`, name_ar: ar, name_en: en, definition_ar: def[0], definition_en: def[1], how_to_tell: '', typical_layout: '', use_tag: tag,
  example_ids: examples.slice(from, from + size).map((e) => e.id), examples: size, selected, merged_into: null, sort: n,
});
let types: DesignType[] = [
  type(1, 'صورة وعنوان', 'Picture and headline', ['مبنى واحد وجملة قصيرة فوقه.', 'One building with a short line above it.'], 'drawable', 0, 8, true),
  type(2, 'سعر كبير', 'Big price', ['السعر أول ما تراه العين.', 'The price is the first thing the eye sees.'], 'needs_offer', 8, 5, false),
  type(3, 'أخبار الشركة', 'Company news', ['خبر أو مناسبة لا وحدة للبيع.', 'News or an event, not a home for sale.'], 'company_news', 13, 3, false),
];
let run: DesignRun | null = !count || state === 'few' ? null : state === 'reading'
  ? { id: uuid(3300), status: 'reading', stage: 'read', progress: { examples: count, read: 6 }, error: null, created_at: day(0), finished_at: null }
  : { id: uuid(3300), status: 'types_ready', stage: 'save', progress: { examples: count, read: count, types: 3 }, error: null, created_at: day(-1), finished_at: day(-1) };

/**
 * Approved words for these designs. The writer's sample rows are lanes/studio/writer.ts's; these join them only while a
 * designer page is open, so the writer's own screens keep theirs.
 */
const words = (n: number, project: string, purpose: WritingCard['purpose'], headline: string, sub: string, benefits: string[]): WritingCard => ({
  id: uuid(n), project_id: project, purpose, step: 'approved', brief: { goals: [], focus: null, cta: purpose === 'paid' ? 'اطلب التفاصيل' : null, writer_note: null, writing_profile_id: null },
  draft: { headline, sub, benefits, caption: `${headline}.\n${benefits.join('، ')}. تواصل معنا لزيارة الموقع.`, claims: [], example_ids: [], issues: [], gap: '', gap_ar: '', written_at: day(-3), edited: false, shown: [], pieces: {} } as unknown as WritingCard['draft'],
  attention: null, ai_cost_usd: null, content_id: null, approved_at: day(-3), created_at: day(-4), updated_at: day(-3),
});
const approvedWords: WritingCard[] = firstDay ? [] : [
  words(820, P1, 'paid', 'بيتك يبدأ هنا', 'مساحات تناسب العائلة', ['ثلاث غرف نوم', 'حديقة خاصة']),
  words(821, P1, 'paid', 'آخر الوحدات في المرحلة الأولى', '', ['تسليم قريب', 'موقف خاص']),
  words(822, P2, 'organic', 'خطوات إلى الحديقة', 'حي هادئ وقريب من الخدمات', ['ممشى', 'ملاعب أطفال']),
  words(823, P3, 'organic', 'إطلالة لا تتكرر', '', ['شرفة واسعة', 'واجهة شمالية']),
];
const writer = marketingStudioFixture.writer, writerCards = writer.cards, writerCard = writer.card;
const here = () => window.location.hash.includes('/m/studio/designer');
writer.cards = async () => [...(here() ? approvedWords : []), ...(await writerCards())];
writer.card = async (id) => (here() && approvedWords.find((c) => c.id === id)) || writerCard(id);

/* ── the buttons, in memory ─────────────────────────────────────────────── */
const listeners = new Set<() => void>();
const change = (id: unknown, patch: Partial<DesignRow>) => { designs = designs.map((d) => (d.id === id ? { ...d, ...patch, updated_at: new Date().toISOString() } : d)); };
const actions: Record<string, (p: Record<string, unknown>) => Record<string, unknown> | void> = {
  design_create: (p) => {
    const card = approvedWords.find((c) => c.id === p.card_id) ?? approvedWords[0]!, id = uuid(1200 + designs.length);
    designs = [{ ...design({ n: 0, project: card.project_id, step: 'brief', headline: '', formats: p.formats as Size[], purpose: card.purpose, words: false }), id, card_id: card.id, profile_id: String(p.profile_id) }, ...designs];
    return { id };
  },
  design_draw: (p) => change(p.design_id, { step: 'drawing', attention: null }),
  design_approve: (p) => change(p.design_id, { step: 'approved', approved_at: new Date().toISOString() }),
  design_reopen: (p) => change(p.design_id, { step: 'review', approved_at: null }),
  design_archive: (p) => { designs = designs.filter((d) => d.id !== p.design_id); },
  design_send: (p) => change(p.design_id, { content_id: String(p.content_id) }),
  design_example_delete: (p) => { examples = examples.filter((e) => e.id !== p.id); },
  design_examples_import: () => ({ added: 0 }),
  design_type_update: (p) => { types = types.map((t) => (t.id === p.id ? { ...t, selected: Boolean(p.selected) } : t)); },
  design_type_merge: (p) => { const ids = p.ids as string[]; types = types.filter((t) => t.id === ids[0] || !ids.includes(t.id)); },
  design_run_start: () => { run = { id: uuid(3300), status: 'reading', stage: 'gather', progress: {}, error: null, created_at: new Date().toISOString(), finished_at: null }; },
  design_run_cancel: () => { if (run) run = { ...run, status: 'cancelled' }; },
  design_profile_approve: (p) => { profiles = profiles.map((x) => (x.id === p.profile_id ? { ...x, status: 'approved', approved_version: Number(p.version) } : x)); },
  design_profile_lifecycle: (p) => { profiles = profiles.map((x) => (x.id !== p.profile_id ? x : { ...x, status: p.op === 'archive' ? 'archived' : p.op === 'retry' ? 'building' : x.approved_version ? 'approved' : 'draft' })); },
  design_profile_samples: (p) => { versions = versions.map((v) => (v.profile_id === p.profile_id && v.version === p.version ? { ...v, samples_status: 'queued' } : v)); },
  design_profile_save: (p) => {
    const row = profiles.find((x) => x.id === p.profile_id)!, last = versions.find((v) => v.profile_id === row.id && v.version === row.current_version)!;
    versions = [{ ...last, version: last.version + 1, settings: cleanDesignSettings(p.settings), source: 'human', samples: [], samples_status: 'queued', created_at: new Date().toISOString() }, ...versions];
    profiles = profiles.map((x) => (x.id === row.id ? { ...x, current_version: last.version + 1 } : x));
  },
};

/** The designer with pictures; its settings tab keeps marketingPreview.tsx's plan and switches. */
export const withPictures = (api: DesignerApi): DesignerApi => ({
  ...api,
  setup: async () => ({
    ...(await api.setup()), ...(firstDay ? { logo_set: false, approved_profiles: 0, approved_words: 0 } : { approved_profiles: 2, approved_words: approvedWords.length }),
    ...(state === 'off' ? { enabled: false } : {}), examples: examples.length,
  }),
  designs: async () => structuredClone(designs),
  design: async (id) => structuredClone(designs.find((d) => d.id === id) ?? null),
  profiles: async () => structuredClone(profiles),
  profile: async (id) => { const profile = profiles.find((p) => p.id === id); return profile ? structuredClone({ profile, versions: versions.filter((v) => v.profile_id === id).sort((a, b) => b.version - a.version) }) : null; },
  currentVersions: async (rows) => structuredClone(versions.filter((v) => rows.some((p) => p.id === v.profile_id && p.current_version === v.version))),
  examples: async () => structuredClone(examples),
  latestRun: async () => structuredClone(run),
  types: async () => structuredClone(types),
  urls: async (paths, fileIds = []) => Object.fromEntries([...paths, ...fileIds.map((id) => `file:${id}`)].flatMap((p) => (pictures.has(p) ? [[p, pictures.get(p)!]] : []))),
  act: (async (action: string, payload: Record<string, unknown> = {}) => {
    const mine = actions[action];
    if (!mine) return api.act(action, payload);
    const answer = mine(payload) ?? {};
    listeners.forEach((f) => f());
    return answer;
  }) as DesignerApi['act'],
  subscribe: (tables, f) => { const stop = api.subscribe(tables, f); listeners.add(f); return () => { listeners.delete(f); stop(); }; },
});
