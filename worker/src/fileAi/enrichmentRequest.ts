/**
 * The one structured call that fills a file's fields, shared by both reading pipelines, and what is
 * done with its answer. The company's settings (Settings → File AI, file_enrichment_settings) decide
 * which fields are asked for, the output language, the tags list and which record types' names are
 * looked for. No "new subjects" are asked for any more: the answer was always thrown away (S5 fault 2).
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { SupabaseClient } from '@supabase/supabase-js';

export type FillField = 'description' | 'title' | 'primary_category' | 'subjects' | 'asset_nature' | 'acquisition_source' | 'usage_rights' | 'production_state' | 'tags';
export const ALL_FIELDS: readonly FillField[] = ['description', 'title', 'primary_category', 'subjects', 'asset_nature', 'acquisition_source', 'usage_rights', 'production_state', 'tags'];
export const ALL_KINDS = ['image', 'pdf', 'document', 'video', 'audio'] as const;

export interface CompanySettings {
  readKinds: string[];
  fillFields: FillField[];
  autoLink: boolean;
  linkTargets: Array<{ model: string; min_confidence: number }>;
  language: 'ar' | 'en';
  tagList: string[];
  tagsFromListOnly: boolean;
}

export const DEFAULT_SETTINGS: CompanySettings = {
  readKinds: [...ALL_KINDS], fillFields: [...ALL_FIELDS], autoLink: false,
  linkTargets: [{ model: 'all_projects', min_confidence: 0.9 }], language: 'ar', tagList: [], tagsFromListOnly: false,
};

/** The company's settings row; a database before 20261116500000 has only the old columns, so defaults fill the rest. */
export function settingsFromRow(row: Record<string, unknown> | null): CompanySettings {
  if (!row) return { ...DEFAULT_SETTINGS };
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);
  const fields = arr(row.fill_fields)?.filter((f): f is FillField => (ALL_FIELDS as readonly string[]).includes(f));
  const targets = Array.isArray(row.link_targets)
    ? (row.link_targets as unknown[]).flatMap((t) => (t && typeof t === 'object' && typeof (t as any).model === 'string'
      ? [{ model: (t as any).model as string, min_confidence: Number((t as any).min_confidence ?? 0.9) }] : []))
    : DEFAULT_SETTINGS.linkTargets;
  return {
    readKinds: arr(row.read_kinds) ?? [...ALL_KINDS],
    fillFields: fields ?? [...ALL_FIELDS],
    autoLink: row.auto_link_enabled === true,
    linkTargets: targets,
    language: row.output_language === 'en' ? 'en' : 'ar',
    tagList: arr(row.tag_list) ?? [],
    tagsFromListOnly: row.tags_from_list_only === true,
  };
}

export async function readCompanySettings(sb: SupabaseClient): Promise<CompanySettings> {
  const { data, error } = await sb.from('file_enrichment_settings').select('*').eq('id', true).maybeSingle();
  if (error) throw new Error(`File AI settings could not be read: ${error.message}`);
  return settingsFromRow(data as Record<string, unknown> | null);
}

type Row = { value: string; label_ar: string; label_en?: string };
export interface Vocabulary {
  subjects: Row[];
  primary: Row[];
  nature: Row[];
  acquisition: Row[];
  rights: Row[];
  state: Row[];
  /** Labels of the record types whose names are looked for. */
  targets: Array<{ model: string; label_ar: string; label_en: string }>;
}

/** The lists the model may choose from, for this file's kind (only active rows). */
export async function loadVocabulary(sb: SupabaseClient, kind: string, settings: CompanySettings): Promise<Vocabulary> {
  const dims = ['asset_nature', 'acquisition_source', 'usage_rights', 'production_state', 'primary_category'];
  const [subj, vocab, models] = await Promise.all([
    sb.from('file_document_types').select('value,label_ar,label_en,applies_to_kinds').eq('active', true),
    sb.from('file_vocabularies').select('dimension,value,label_ar,label_en,applies_to_kinds').in('dimension', dims).eq('active', true),
    settings.autoLink && settings.linkTargets.length
      ? sb.from('models').select('name,label_ar,label_en').in('name', settings.linkTargets.map((t) => t.model))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (subj.error || vocab.error) throw new Error(`File AI lists could not be read: ${(subj.error ?? vocab.error)!.message}`);
  const fits = (r: { applies_to_kinds?: string[] | null }) => !r.applies_to_kinds?.length || r.applies_to_kinds.includes(kind);
  const rows = (vocab.data ?? []) as Array<Row & { dimension: string; applies_to_kinds?: string[] }>;
  const dim = (d: string, byKind = false) => rows.filter((r) => r.dimension === d && (!byKind || fits(r))).map(({ value, label_ar, label_en }) => ({ value, label_ar, label_en }));
  return {
    subjects: ((subj.data ?? []) as Array<Row & { applies_to_kinds?: string[] }>).filter(fits).map(({ value, label_ar, label_en }) => ({ value, label_ar, label_en })),
    primary: dim('primary_category', true),
    nature: dim('asset_nature'), acquisition: dim('acquisition_source'), rights: dim('usage_rights'), state: dim('production_state'),
    targets: ((models.data ?? []) as Array<{ name: string; label_ar: string; label_en: string }>).map((m) => ({ model: m.name, label_ar: m.label_ar, label_en: m.label_en })),
  };
}

export interface FillRequest {
  tool: Anthropic.Tool; prompt: string; required: string[];
  props: Record<string, unknown>;
  messages: Array<{ role: 'user'; content: Anthropic.ContentBlockParam[] }>;
}

type FillArgs = { kind: string; vocab: Vocabulary; settings: CompanySettings; transcript: string; digest: string; blocks?: Anthropic.ContentBlockParam[] };
/** The shape callers used before S5 (scripts/ai-evals): the lists one by one; read as the default settings. */
type LegacyArgs = {
  kind: string; applicable: Row[]; natureRows: Row[]; acqRows: Row[]; rightsRows: Row[]; stateRows: Row[]; pcatRows: Row[];
  transcript: string; blocks: Anthropic.ContentBlockParam[];
};

export function buildEnrichmentRequest(args: FillArgs | LegacyArgs): FillRequest {
  if ('vocab' in args) return buildFill(args);
  return buildFill({
    kind: args.kind, transcript: args.transcript, digest: '', blocks: args.blocks, settings: { ...DEFAULT_SETTINGS, autoLink: true },
    vocab: { subjects: args.applicable, primary: args.pcatRows, nature: args.natureRows, acquisition: args.acqRows, rights: args.rightsRows,
      state: args.stateRows, targets: [{ model: 'all_projects', label_ar: 'المشاريع العقارية أو المطوّرين', label_en: 'Projects or developers' }] },
  });
}

function buildFill({ kind, vocab, settings, transcript, digest, blocks = [] }: FillArgs): FillRequest {
  const want = new Set(settings.fillFields);
  const en = settings.language === 'en';
  const lang = en ? 'بالإنجليزية' : 'بالعربية';
  const menu = (rows: Row[]) => rows.map((r) => `${r.value} (${r.label_ar})`).join('، ');
  const values = (rows: Row[]) => rows.map((r) => r.value);
  const props: Record<string, unknown> = {};
  const required: string[] = [];
  const add = (key: FillField, schema: Record<string, unknown>, mustHave: boolean) => {
    if (!want.has(key)) return;
    props[key] = schema;
    if (mustHave) required.push(key);
  };
  add('description', { type: 'string', description: `جملة أو جملتان ${lang} تصف محتوى الملف بدقة.` }, true);
  add('title', { type: 'string', description: `عنوان قصير ووصفي ${lang} للملف (٣–٨ كلمات) بدل اسم الملف التقني.` }, false);
  if (vocab.primary.length) add('primary_category', { type: 'string', enum: values(vocab.primary), description: 'النوع الرئيسي الوحيد للملف — من القائمة فقط.' }, true);
  if (vocab.subjects.length) add('subjects', { type: 'array', items: { type: 'string', enum: values(vocab.subjects) }, description: 'التصنيفات الفرعية المنطبقة — من القائمة فقط.' }, false);
  if (vocab.nature.length) add('asset_nature', { type: 'string', enum: values(vocab.nature), description: 'طبيعة الأصل — من القائمة فقط.' }, true);
  if (vocab.acquisition.length) add('acquisition_source', { type: 'string', enum: values(vocab.acquisition), description: 'مصدر الحصول — من القائمة فقط.' }, true);
  if (vocab.rights.length) add('usage_rights', { type: 'string', enum: values(vocab.rights), description: 'حقوق الاستخدام — من القائمة فقط.' }, true);
  if (vocab.state.length) add('production_state', { type: 'string', enum: values(vocab.state), description: 'حالة الإنتاج — من القائمة فقط.' }, true);
  const listOnly = settings.tagsFromListOnly && settings.tagList.length > 0;
  add('tags', { type: 'array', items: listOnly ? { type: 'string', enum: settings.tagList } : { type: 'string' },
    description: listOnly ? 'وسوم من القائمة فقط.' : `وسوم قصيرة ${lang} للسمات الظاهرة.` }, false);
  const targets = vocab.targets;
  if (targets.length) {
    props.detected_names = { type: 'array', items: { type: 'string' },
      description: `أسماء ${targets.map((t) => t.label_ar).join(' أو ')} الظاهرة نصياً في الملف، كما هي بالضبط. اتركها فارغة إن لم يظهر اسم واضح — لا تخمّن.` };
  }
  const tool: Anthropic.Tool = { name: 'propose_metadata', description: 'Fill the metadata of a real-estate file.', input_schema: { type: 'object', properties: props, required } };

  let prompt = `أنت تقرأ ملفاً لشركة تطوير عقاري وتملأ بياناته. استدعِ الأداة propose_metadata واملأ حقولها.\n`;
  if (props.primary_category) {
    prompt += `- النوع الرئيسي primary_category (قيمة واحدة من القائمة): ${menu(vocab.primary)}.\n` +
      `  الفيصل وجود نص أو شعار مركّب، لا مدى الإتقان: صورة أو رندر بلا نص مركّب → صورة خام؛ صورة عليها عنوان أو شعار أو سعر → تصميم؛ ` +
      `رسم فيه أبعاد أو أسماء غرف أو رقم وحدة → مخطط وحدة؛ مستند متعدد الصفحات عن مشروع → كتيّب. لا تختر «كتيّب» لمجرد أن الملف مستند.\n`;
  }
  if (props.subjects) prompt += `- التصنيفات الفرعية (القيمة الإنجليزية فقط): ${menu(vocab.subjects)}.\n`;
  if (props.asset_nature) prompt += `- طبيعة الأصل: ${menu(vocab.nature)}. لقطة كاميرا → real؛ مخطط أو إنفوجرافيك → graphic_design؛ تصور ثلاثي الأبعاد → cgi_render؛ لقطة شاشة → screenshot.\n`;
  if (props.acquisition_source) prompt += `- مصدر الحصول (الأقرب دائماً): ${menu(vocab.acquisition)}.\n`;
  if (props.production_state) prompt += `- حالة الإنتاج (الأقرب دائماً): ${menu(vocab.state)}.\n`;
  if (props.usage_rights) prompt += `- حقوق الاستخدام: ${menu(vocab.rights)}. عند أي شكّ في الملكية → needs_review.\n`;
  if (props.tags && settings.tagList.length && !listOnly) prompt += `- فضّل هذه الوسوم إن انطبقت: ${settings.tagList.join('، ')}.\n`;
  if (props.detected_names) prompt += `- detected_names: أسماء ${targets.map((t) => t.label_ar).join('، ')} الظاهرة في الملف كما هي، دون تخمين.\n`;
  prompt += `لا تخترع قيمة خارج القوائم. اكتب الوصف والعنوان والوسوم ${lang}.`;
  if (digest) prompt += `\n\nمحتوى الملف كما قُرئ صفحةً صفحة (نصه، والتعرف الضوئي، وملاحظات على الصور):\n${digest}`;
  if (transcript) prompt += `\n\nنص الكلام في الملف (منسوخ آلياً):\n${transcript}`;
  if (kind === 'audio') prompt += `\n\n(هذا ملف صوتي — اعتمد على النص أعلاه.)`;
  return { tool, prompt, required, props, messages: [{ role: 'user', content: [...blocks, { type: 'text', text: prompt }] }] };
}

/** Deterministic closest primary category when the answer has none from the list: marked as guessed. */
export function fallbackPrimary(kind: string, nature: string | undefined, pstate: string | undefined, allowed: string[]): string | null {
  if (!allowed.length) return null;
  const pick = (arr: string[]) => arr.find((v) => allowed.includes(v)) ?? allowed[0]!;
  if (kind === 'audio') return pick(['voiceover', 'music']);
  if (kind === 'video') {
    if (nature === 'ai_generated' || nature === 'ai_edited') return pick(['ai_content', 'ready_video', 'raw_video']);
    return pick(pstate === 'raw' ? ['raw_video', 'ready_video'] : ['ready_video', 'raw_video']);
  }
  if (nature === 'ai_generated' || nature === 'ai_edited') return pick(['ai_content', 'design']);
  if (nature === 'graphic_design' || nature === 'cgi_render' || nature === 'screenshot') return pick(['design', 'raw_photo', 'unit_plan']);
  if (nature === 'real') return pick(kind === 'image' ? ['raw_photo'] : ['unit_plan', 'design']);
  return pick(kind === 'image' ? ['raw_photo', 'design'] : ['design', 'unit_plan']);
}

/** The answer, kept only where it is in the lists and the settings; what code chose is listed in `guessed`. */
export function normalizeAnswer(out: Record<string, unknown>, kind: string, vocab: Vocabulary, settings: CompanySettings, model: string): Record<string, unknown> {
  const want = new Set(settings.fillFields);
  const inList = (rows: Row[], v: unknown) => typeof v === 'string' && rows.some((r) => r.value === v) ? v : undefined;
  const result: Record<string, unknown> = { model };
  const guessed: string[] = [];
  if (want.has('description') && typeof out.description === 'string' && out.description.trim()) result.description = out.description.trim();
  if (want.has('title') && typeof out.title === 'string' && out.title.trim()) result.title = out.title.trim().slice(0, 200);
  const pairs: Array<[FillField, Row[]]> = [['primary_category', vocab.primary], ['asset_nature', vocab.nature],
    ['acquisition_source', vocab.acquisition], ['usage_rights', vocab.rights], ['production_state', vocab.state]];
  for (const [field, rows] of pairs) {
    const v = want.has(field) ? inList(rows, out[field]) : undefined;
    if (v) result[field] = v;
  }
  if (want.has('primary_category') && !result.primary_category) {
    const g = fallbackPrimary(kind, result.asset_nature as string | undefined, result.production_state as string | undefined, vocab.primary.map((r) => r.value));
    if (g) { result.primary_category = g; guessed.push('primary_category'); }
  }
  if (want.has('subjects') && Array.isArray(out.subjects)) {
    const subs = [...new Set(out.subjects.filter((s): s is string => typeof s === 'string' && vocab.subjects.some((r) => r.value === s)))];
    if (subs.length) result.subjects = subs;
  }
  if (want.has('tags') && Array.isArray(out.tags)) {
    let tags = [...new Set(out.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim()))];
    if (settings.tagsFromListOnly && settings.tagList.length) tags = tags.filter((t) => settings.tagList.includes(t));
    if (tags.length) result.tags = tags.slice(0, 12);
  }
  if (guessed.length) result.guessed = guessed;
  return result;
}

export function detectedNames(out: Record<string, unknown>): string[] {
  return Array.isArray(out.detected_names)
    ? [...new Set(out.detected_names.filter((n): n is string => typeof n === 'string' && n.trim().length >= 2).map((n) => n.trim()))].slice(0, 30)
    : [];
}
