// GENERATED from src/lib/studioWriter/core/profiles.ts by scripts/sync-writer-core.mjs. Edit that file and re-run the script.
/**
 * Writing profiles: one way of writing a post, learned from one company's posts of
 * one type. The facts are always given in full and are not part of a profile. A
 * profile holds the job (the goals it suits, how it writes each one, its default
 * call to action), the style (design guide, the pieces on the design, the caption)
 * and its own rules, which can only be stricter than the rules every profile
 * writes under. Examples are ids of the posts it learned from.
 *
 * The `*_ar` fields are for people and never reach the writer, which reads the
 * plain fields. Saving on the English page clears the Arabic and the worker
 * translates it again, so what the team reads cannot drift from what the writer reads.
 *
 * Pure: shared by the screens, the endpoint and the worker (synced copy).
 */
import { fillCompany, type BrandRule, type WriterBrand } from './brand.js';
import { POST_GOAL_KEYS, type PostGoalKey } from './goals.js';

export interface ProfilePiece {
  /** snake_case; the writer's answer field */
  key: string;
  label_en: string;
  label_ar?: string;
  /** what this piece does on the design */
  what: string;
  what_ar?: string;
  count_min: number;
  /** 1 = one line; more = a list */
  count_max: number;
  /** words per line */
  words_max: number;
  required: boolean;
  /** short Arabic patterns, numbers as [رقم] */
  patterns: string[];
}

export interface ProfileExample {
  /** mos_writing_posts.id */
  post_id: string;
  goals: PostGoalKey[];
  why: string;
  why_ar?: string;
}

export interface ProfileSpec {
  name_en: string;
  name_ar: string;
  description_en: string;
  description_ar: string;
  job: {
    goals_suited: PostGoalKey[];
    goal_notes: { goal: PostGoalKey; note: string; note_ar?: string }[];
    default_cta: string;
  };
  design: { guide: string; guide_ar?: string; pieces: ProfilePiece[] };
  caption: { guide: string; guide_ar?: string; lines_min: number; lines_max: number; chars_max: number; emojis_max: number; patterns: string[] };
  extra_rules: string[];
  /** each rule's Arabic, by the rule as written */
  extra_rules_ar?: Record<string, string>;
  examples: ProfileExample[];
}

/** The words one profile wrote: one field per piece (a string, or a list), and the caption. */
export type ProfileWords = Record<string, string | string[]> & { caption: string };

/**
 * The rules every profile writes under, in one place: the writer's prompt is built
 * from `en` and the Studio shows `ar` / `en`, so what the team reads is exactly what
 * the writer is told. {{company}} is the company's own name. A profile can add
 * rules and so can the company's brand; neither can drop one of these.
 */
export const WRITER_RULES: { group: 'facts' | 'house'; ar: string; en: string }[] = [
  { group: 'facts', ar: 'معلومات المشروع ووحداته المتاحة هي المصدر الوحيد. ما يوجد في بعض الوحدات فقط يُقال «في بعض الوحدات»، ولا يُنقل رقم من نوع وحدة إلى نوع آخر.',
    en: 'FACTS and UNIT DETAILS are the only truth about the project. UNIT DETAILS (U…) cover only units AVAILABLE now, per type. A component "in every unit" of a type may be said of that type; one "in some units" must be said as «في بعض الوحدات» or left out. Never move a number between types.' },
  { group: 'facts', ar: 'كل رقم وكل وعد يأتي من معلومة موثّقة، وما لا معلومة له لا يُلمَّح إليه.',
    en: 'Every number and every promise must come from a claimable fact or unit detail; cite their ids in "claims". If a fact is missing, do not imply it.' },
  { group: 'facts', ar: 'إذا لم تكفِ المعلومات لقطعة من التصميم تُترك فارغة ويذكر الكاتب السبب، ولا تُملأ بما لا تقوله المعلومات.',
    en: 'If the facts cannot fill a piece (e.g. no drive times for a location line), leave that piece empty ("" or an empty list) and name the piece in "gap". Never fill it with something the facts do not say.' },
  { group: 'facts', ar: 'قواعد العدد صحيحة: «غرفتا نوم»، «3 غرف نوم»، «دورتا مياه»، «4 دقائق»، «18 دقيقة».',
    en: 'Correct Arabic number grammar: «غرفتا نوم», «3 غرف نوم», «دورتا مياه», «11 غرفة», «4 دقائق», «18 دقيقة».' },
  { group: 'facts', ar: 'لا يتكرر السطر نفسه مرتين؛ كل قطعة تقول شيئًا لا تقوله غيرها.',
    en: 'Never write the same line twice: each piece says something the others do not.' },
  { group: 'house', ar: 'لا ضمانات، ولا عوائد أو أرباح، ولا أرقام إيجار أو ارتفاع أسعار، ولا مبالغات مثل «الأفضل» و«الأرخص»، ولا دقائق دون معلومة وقت، ولا ندرة دون عدد الوحدات المتاحة، ولا «تصور معماري للمشروع»، ولا «بدون سعي».',
    en: 'Never write: guarantees (مضمون، ضمان، نضمن، يضمن), returns, profits, rent or price-rise figures or claims, superlatives (الأفضل، الأرخص، الأبرز، رقم 1), drive times or minutes unless a time fact exists, scarcity (آخر، متبقي، محدود) unless available_units is a fact, «تصور معماري للمشروع», «بدون سعي».' },
  { group: 'house', ar: 'لا يُذكر إلا {{company}}؛ لا منافس ولا مسوّق ولا وكالة.',
    en: 'Name only {{company}}: never a competitor, a marketer or an agency.' },
  { group: 'house', ar: 'يقول الكابشن مرة واحدة وبوضوح حالة المشروع: «على الخارطة» مع موعد التسليم المتوقع إن وُجد، أو «جاهز للسكن».',
    en: 'The caption says once, clearly, where the project stands, exactly as WHERE IT STANDS says: off-plan «على الخارطة» with the expected delivery date when the facts have it, or ready «جاهز للسكن» / «استلام فوري». An expected date stays «المتوقع».' },
  { group: 'house', ar: 'لا أرقام هواتف ولا روابط ولا وسوم.',
    en: 'No phone numbers, no links, no hashtags.' },
  { group: 'house', ar: 'الأمثلة منشورات سابقة: يتعلّم الكاتب منها طريقة الكتابة فقط، لا كلماتها ولا أرقامها ولا أسماءها ولا عروضها.',
    en: 'The EXAMPLES are earlier posts: learn the way they write, never their wording, numbers, names, slogans or offers. Never reuse a sentence from them.' },
  { group: 'house', ar: 'تركيز الفريق وملاحظته للكاتب يتقدمان على الملف.',
    en: 'The team\'s FOCUS and NOTE come before the profile.' },
];

/** The rules as the writer reads them, the company's name and its own rules included. */
export function writerRulesText(group: 'facts' | 'house', brand: Pick<WriterBrand, 'nameAr' | 'nameEn' | 'rules'>): string {
  const name = brand.nameEn || brand.nameAr;
  const fixed = WRITER_RULES.filter((r) => r.group === group).map((r) => `- ${fillCompany(r.en, name)}`);
  const own = group === 'house' ? brand.rules.map((r: BrandRule) => `- ${r.en || r.ar}`) : [];
  return [...fixed, ...own].join('\n');
}

export const PROFILE_TEXT_MAX = 12_000;
export const PROFILE_PIECES_MAX = 16;
export const WRITER_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'] as const;
export type WriterModel = (typeof WRITER_MODELS)[number];
/** Used only when a profile names none. */
export const FALLBACK_CTA = 'اطلب التفاصيل';

const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const text = (v: unknown, max = PROFILE_TEXT_MAX) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const texts = (v: unknown, n: number, max = 400) => (Array.isArray(v) ? v.map((x) => text(x, max)).filter(Boolean).slice(0, n) : []);
const goals = (v: unknown) => (Array.isArray(v) ? v.filter((g): g is PostGoalKey => (POST_GOAL_KEYS as unknown[]).includes(g)) : []);
const slug = (v: unknown) => text(v, 40).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** An optional text field: absent when empty, so a cleared Arabic is translated again. */
const opt = <K extends string>(key: K, value: string) => (value ? { [key]: value } as Record<K, string> : {});

/** A profile as a person or a model sent it: unknown keys dropped, numbers in range, keys unique. */
export function cleanProfileSpec(raw: unknown): ProfileSpec {
  const r = rec(raw);
  const job = rec(r.job);
  const design = rec(r.design);
  const caption = rec(r.caption);
  const seen = new Set<string>();
  const pieces: ProfilePiece[] = [];
  for (const item of list(design.pieces)) {
    const p = rec(item);
    const key = slug(p.key);
    if (!key || key === 'caption' || seen.has(key)) continue;
    seen.add(key);
    const max = clampInt(p.count_max, 1, 12, 1);
    pieces.push({
      key, label_en: text(p.label_en, 80) || key, ...opt('label_ar', text(p.label_ar, 80)), what: text(p.what, 400), ...opt('what_ar', text(p.what_ar, 400)),
      count_min: clampInt(p.count_min, 0, max, 0), count_max: max, words_max: clampInt(p.words_max, 1, 80, 8),
      required: Boolean(p.required), patterns: texts(p.patterns, 6, 120),
    });
    if (pieces.length >= PROFILE_PIECES_MAX) break;
  }
  const lmax = clampInt(caption.lines_max, 1, 40, 6);
  const notes: ProfileSpec['job']['goal_notes'] = [];
  for (const item of list(job.goal_notes)) {
    const n = rec(item);
    const goal = goals([n.goal])[0];
    const note = text(n.note, 600);
    if (goal && note) notes.push({ goal, note, ...opt('note_ar', text(n.note_ar, 600)) });
  }
  const rules = texts(r.extra_rules, 20, 400);
  const rulesAr = rec(r.extra_rules_ar);
  // A removed rule's Arabic goes with it.
  const keptAr = Object.fromEntries(rules.flatMap((x) => { const ar = text(rulesAr[x], 400); return ar ? [[x, ar]] : []; })) as Record<string, string>;
  return {
    name_en: text(r.name_en, 120), name_ar: text(r.name_ar, 120),
    description_en: text(r.description_en, 600), description_ar: text(r.description_ar, 600),
    job: { goals_suited: [...new Set(goals(job.goals_suited))], goal_notes: notes, default_cta: text(job.default_cta, 30) || FALLBACK_CTA },
    design: { guide: text(design.guide), ...opt('guide_ar', text(design.guide_ar)), pieces },
    caption: {
      guide: text(caption.guide), ...opt('guide_ar', text(caption.guide_ar)), lines_min: clampInt(caption.lines_min, 0, lmax, 1), lines_max: lmax,
      chars_max: clampInt(caption.chars_max, 40, 3000, 600), emojis_max: clampInt(caption.emojis_max, 0, 30, 2),
      patterns: texts(caption.patterns, 6, 200),
    },
    extra_rules: rules,
    ...(Object.keys(keptAr).length ? { extra_rules_ar: keptAr } : {}),
    examples: list(r.examples).map((item) => { const e = rec(item); return { post_id: text(e.post_id, 40), goals: goals(e.goals), why: text(e.why, 300), ...opt('why_ar', text(e.why_ar, 300)) }; })
      .filter((e) => /^[0-9a-f-]{36}$/i.test(e.post_id)).slice(0, 16),
  };
}

/** Text a person already wrote in Arabic needs no translation; English that quotes Arabic patterns still does. */
export function mostlyArabic(t: string): boolean {
  return (t.match(/[؀-ۿ]/g) ?? []).length > (t.match(/[A-Za-z]/g) ?? []).length;
}

/** What still needs Arabic: each text with an id `applyProfileArabic` can place it back by. */
export function profileArabicGaps(s: ProfileSpec): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  const need = (id: string, t: string, ar: string | undefined) => { if (t && !ar && !mostlyArabic(t)) out.push({ id, text: t }); };
  s.design.pieces.forEach((p, i) => { need(`piece_label:${i}`, p.label_en, p.label_ar); need(`piece_what:${i}`, p.what, p.what_ar); });
  s.job.goal_notes.forEach((n, i) => need(`goal_note:${i}`, n.note, n.note_ar));
  s.extra_rules.forEach((r, i) => need(`rule:${i}`, r, s.extra_rules_ar?.[r]));
  s.examples.forEach((e, i) => need(`example:${i}`, e.why, e.why_ar));
  need('design_guide', s.design.guide, s.design.guide_ar);
  need('caption_guide', s.caption.guide, s.caption.guide_ar);
  return out;
}

/** The translations put back on a copy of the profile; an id it does not know is ignored. */
export function applyProfileArabic(s: ProfileSpec, answers: { id: string; ar: string }[]): ProfileSpec {
  const next = structuredClone(s);
  for (const a of answers) {
    const ar = a.ar.trim();
    if (!ar) continue;
    const [kind, at] = a.id.split(':');
    const i = Number(at);
    const piece = next.design.pieces[i];
    const note = next.job.goal_notes[i];
    const rule = next.extra_rules[i];
    const example = next.examples[i];
    if (kind === 'piece_label' && piece) piece.label_ar = ar.slice(0, 80);
    else if (kind === 'piece_what' && piece) piece.what_ar = ar.slice(0, 400);
    else if (kind === 'goal_note' && note) note.note_ar = ar.slice(0, 600);
    else if (kind === 'rule' && rule) next.extra_rules_ar = { ...next.extra_rules_ar, [rule]: ar.slice(0, 400) };
    else if (kind === 'example' && example) example.why_ar = ar.slice(0, 300);
    else if (kind === 'design_guide') next.design.guide_ar = ar.slice(0, PROFILE_TEXT_MAX);
    else if (kind === 'caption_guide') next.caption.guide_ar = ar.slice(0, PROFILE_TEXT_MAX);
  }
  return next;
}

/**
 * What must be filled before a profile can write. A profile with no design pieces
 * is allowed: some post types carry no words on the picture, only a caption.
 */
export function profileProblems(s: ProfileSpec): string[] {
  const out: string[] = [];
  if (!s.name_en || !s.name_ar) out.push('name in both languages');
  if (s.design.pieces.length && !s.design.guide) out.push('design guide');
  if (!s.caption.guide) out.push('caption guide');
  return out;
}

/** The writer's answer form, made from the profile's pieces. */
export function profileWriteSchema(s: ProfileSpec): Record<string, unknown> {
  const str = { type: 'string' };
  const props: Record<string, unknown> = {};
  for (const p of s.design.pieces) props[p.key] = p.count_max > 1 ? { type: 'array', items: str } : str;
  Object.assign(props, {
    caption: str,
    claims: { type: 'array', items: { type: 'object', properties: { wording: str, fact_ids: { type: 'array', items: str }, where: str }, required: ['wording', 'fact_ids', 'where'], additionalProperties: false } },
    example_ids: { type: 'array', items: str },
    gap: str,
    gap_ar: str,
  });
  return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false };
}

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
/** Letters and digits only, so the same line with other punctuation still matches. */
const norm = (t: string) => t.replace(/[ً-ٰٟـ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** A piece's lines as written (a string or a list), trimmed, empty ones gone. */
export function pieceLines(w: ProfileWords, key: string): string[] {
  const v = w[key];
  return (Array.isArray(v) ? v : [v ?? '']).map((t) => String(t).trim()).filter(Boolean);
}

/** The words against the profile's shape, in both languages. */
export function profileShapeIssues(s: ProfileSpec, w: ProfileWords, gap = ''): { en: string; ar: string }[] {
  const out: { en: string; ar: string }[] = [];
  const firstAt = new Map<string, { key: string; name: string }>();
  for (const p of s.design.pieces) {
    const name = p.label_ar || p.label_en;
    const lines = pieceLines(w, p.key);
    // A piece the facts cannot fill stays empty on purpose when the writer says so in its gap.
    if (p.required && !lines.length && !gap.includes(p.key)) out.push({ en: `${p.key} is empty`, ar: `«${name}» فارغة` });
    if (p.count_max > 1 && lines.length && (lines.length < p.count_min || lines.length > p.count_max)) {
      out.push({ en: `${p.key}: ${lines.length} items, the profile says ${p.count_min}–${p.count_max}`, ar: `«${name}»: ${lines.length} عناصر، والملف يقول ${p.count_min}–${p.count_max}` });
    }
    for (const t of lines) {
      if (words(t) > p.words_max) out.push({ en: `${p.key}: «${t}» is ${words(t)} words, the profile says at most ${p.words_max}`, ar: `«${name}»: «${t}» فيها ${words(t)} كلمات، والملف يقول ${p.words_max} على الأكثر` });
      const k = norm(t);
      if (k.length < 4) continue;
      const before = firstAt.get(k);
      if (before) out.push({ en: `«${t}» is written twice (${before.key} and ${p.key})`, ar: `«${t}» مكتوبة مرتين («${before.name}» و«${name}»)` });
      else firstAt.set(k, { key: p.key, name });
    }
  }
  const cap = String(w.caption ?? '');
  const lines = cap.split('\n').filter((l) => l.trim()).length;
  if (lines < s.caption.lines_min || lines > s.caption.lines_max) {
    out.push({ en: `caption: ${lines} lines, the profile says ${s.caption.lines_min}–${s.caption.lines_max}`, ar: `الكابشن: ${lines} أسطر، والملف يقول ${s.caption.lines_min}–${s.caption.lines_max}` });
  }
  if (cap.length > s.caption.chars_max) out.push({ en: `caption: ${cap.length} characters, the profile says at most ${s.caption.chars_max}`, ar: `الكابشن: ${cap.length} حرفًا، والملف يقول ${s.caption.chars_max} على الأكثر` });
  return out;
}

/**
 * The words in the shape the fact check reads: the first one-line piece is the
 * headline, the other one-line pieces the sub line, every list line a benefit.
 */
export function profilePiecesToLines(pieces: { key: string; count_max: number }[], w: Record<string, string | string[] | undefined>): { headline: string; sub: string; benefits: string[] } {
  const lines = (key: string) => (Array.isArray(w[key]) ? (w[key] as string[]) : [w[key] ?? '']).map((t) => String(t).trim()).filter(Boolean);
  const single = pieces.filter((p) => p.count_max <= 1).flatMap((p) => lines(p.key));
  const lists = pieces.filter((p) => p.count_max > 1).flatMap((p) => lines(p.key));
  return { headline: single[0] ?? lists[0] ?? '', sub: single.slice(1).join(' · '), benefits: single.length ? lists : lists.slice(1) };
}

/** A person's edit of a card's pieces: only the profile's pieces, each a line or a list, trimmed and capped. */
export function cleanPieceWords(pieces: { key: string; count_max: number }[], raw: unknown): Record<string, string | string[]> {
  const r = rec(raw);
  const out: Record<string, string | string[]> = {};
  for (const p of pieces) {
    const v = r[p.key];
    if (p.count_max > 1) out[p.key] = list(v).filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 120)).filter(Boolean).slice(0, p.count_max);
    else out[p.key] = typeof v === 'string' ? v.trim().slice(0, 160) : '';
  }
  return out;
}

/** Types ticked for a profile by default: written from project facts, with enough posts to learn from. */
export const PRESELECT_MIN_POSTS = 4;
export function preselectType(t: { use_tag: string; posts_with_words: number }): boolean {
  return t.use_tag === 'usable' && t.posts_with_words >= PRESELECT_MIN_POSTS;
}

/** Three goals the profile suits, in the order a project post usually needs them. */
const SAMPLE_GOAL_ORDER: PostGoalKey[] = ['price', 'space', 'location', 'introduce', 'design', 'payment', 'status', 'lifestyle', 'investment'];
export function sampleGoals(spec: ProfileSpec): PostGoalKey[] {
  const suited = SAMPLE_GOAL_ORDER.filter((g) => spec.job.goals_suited.includes(g));
  return [...suited, ...SAMPLE_GOAL_ORDER.filter((g) => !suited.includes(g))].slice(0, 3);
}

export interface ProfileSample {
  goal: PostGoalKey;
  purpose: 'paid' | 'organic';
  project_id: string;
  project_name: string;
  words: ProfileWords;
  gap: string;
  gap_ar?: string;
  fact_issues: string[];
  fact_issues_ar?: string[];
  shape_issues: string[];
  shape_issues_ar?: string[];
  model: string;
  seconds: number;
}

/** A sample's notes still in English. Written after the samples, since the fact check's findings come last. */
export function sampleArabicGaps(samples: ProfileSample[]): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  samples.forEach((s, i) => {
    if (s.gap && !s.gap_ar && !mostlyArabic(s.gap)) out.push({ id: `sample_gap:${i}`, text: s.gap });
    if (s.fact_issues_ar?.length !== s.fact_issues.length) {
      s.fact_issues.forEach((t, k) => { if (!mostlyArabic(t)) out.push({ id: `sample_fact:${i}:${k}`, text: t }); });
    }
  });
  return out;
}

/** The translations put back on the samples; a list stays English until all of it came back, so it is asked again. */
export function applySampleArabic(samples: ProfileSample[], answers: { id: string; ar: string }[]): ProfileSample[] {
  const ar = new Map(answers.map((a) => [a.id, a.ar.trim()]));
  return samples.map((s, i) => {
    const gap = ar.get(`sample_gap:${i}`);
    const facts = s.fact_issues.map((t, k) => ar.get(`sample_fact:${i}:${k}`) || (mostlyArabic(t) ? t : ''));
    return { ...s, ...(gap ? { gap_ar: gap } : {}), ...(facts.length && facts.every(Boolean) ? { fact_issues_ar: facts } : {}) };
  });
}

/**
 * The model's grouping made whole: every post in exactly one type (the first that
 * names it), unknown ids dropped, unplaced posts gathered in one Other type, keys unique.
 */
export interface FoundType {
  key: string; name_en: string; name_ar: string; definition_en: string; definition_ar: string;
  how_to_tell: string; typical_structure: string; use_tag: 'usable' | 'needs_offer' | 'company_news' | 'other'; posts: string[];
}

export function placeEveryPost(found: FoundType[], other: string[], refs: string[]): FoundType[] {
  const known = new Set(refs);
  const placed = new Set<string>();
  const keys = new Set<string>();
  const out: FoundType[] = [];
  for (const t of found) {
    const posts = t.posts.filter((r) => known.has(r) && !placed.has(r));
    posts.forEach((r) => placed.add(r));
    if (!posts.length) continue;
    let key = t.key.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'type';
    while (keys.has(key) || key === 'other') key = `${key}_2`;
    keys.add(key);
    out.push({ ...t, key, posts });
  }
  const rest = [...new Set([...other, ...refs])].filter((r) => known.has(r) && !placed.has(r));
  if (rest.length) {
    out.push({
      key: 'other', name_en: 'Other', name_ar: 'أخرى', definition_en: 'Posts that fit no other type.', definition_ar: 'منشورات لا تنتمي لأي نوع آخر.',
      how_to_tell: '', typical_structure: '', use_tag: 'other', posts: rest,
    });
  }
  return out;
}
