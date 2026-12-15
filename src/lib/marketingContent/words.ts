/**
 * The words the Content section shows for its records: each part's state, a warning's reason and change, and when.
 * Kept here, apart from the screens, so they are tested once and said the same way everywhere (W5: no codes on screen).
 */
import { formatDate, formatFull, toDateValue, addDays } from '@/components/ui/standard/dates';
import { money } from '@/components/ui/standard/format';
import { WriterError } from '@/lib/studioWriter/client';
import type { FlagChange, FlagState, MaterialFlag, MaterialKind, PackagePart, PackageRow } from './api';

type Lang = 'ar' | 'en';
type Tone = 'danger' | 'success' | 'sand' | 'quiet';
const say = (lang: Lang, ar: string, en: string) => (lang === 'ar' ? ar : en);

export const PART_NAMES: Record<PackagePart, [string, string]> = {
  text: ['الكلمات', 'Words'], design: ['التصميم', 'Design'], brochure: ['البروشور', 'Brochure'],
};
export const KIND_NAMES: Record<MaterialKind, [string, string]> = {
  post: ['منشور', 'Post'], words: ['كلمات', 'Words'], design: ['تصميم', 'Design'], brochure: ['بروشور', 'Brochure'], campaign: ['حملة', 'Campaign'],
};

/** Where a part stands: `review` and `attention` wait for a person, `done` needs nothing more. */
export type PartStage = 'idle' | 'working' | 'review' | 'attention' | 'done';
export interface PartState { label: string; tone: Tone; stage: PartStage; href: string | null }

type Step = [string, string, PartStage];
const TONE: Record<PartStage, Tone> = { idle: 'quiet', working: 'sand', review: 'sand', attention: 'danger', done: 'success' };
const CARD: Record<'brief' | 'writing' | 'words' | 'approved', Step> = {
  brief: ['بانتظار الكتابة', 'Waiting to be written', 'idle'],
  writing: ['تُكتب الآن', 'Being written', 'working'],
  words: ['جاهزة للمراجعة', 'Ready to review', 'review'],
  approved: ['معتمدة', 'Approved', 'done'],
};
const DESIGN: Record<'brief' | 'drawing' | 'review' | 'approved', Step> = {
  brief: ['بانتظار الرسم', 'Waiting to be drawn', 'idle'],
  drawing: ['يُرسم الآن', 'Being drawn', 'working'],
  review: ['جاهز للمراجعة', 'Ready to review', 'review'],
  approved: ['معتمد', 'Approved', 'done'],
};
const BROCHURE: Record<'queued' | 'running' | 'ready' | 'released' | 'failed' | 'cancelled', Step> = {
  queued: ['في الدور', 'Queued', 'working'],
  running: ['يُصمَّم الآن', 'Being made', 'working'],
  ready: ['جاهز، بانتظار اعتماده للإرسال', 'Ready, waiting to be released', 'review'],
  released: ['معتمد للإرسال', 'Released', 'done'],
  failed: ['تعذّر تصميمه', 'Could not be made', 'attention'],
  cancelled: ['أُلغي', 'Cancelled', 'idle'],
};
const state = (lang: Lang, [a, e, stage]: Step, href: string | null): PartState => ({ label: say(lang, a, e), tone: TONE[stage], stage, href });

/** Where one part of a package stands, and the page that opens it. */
export function partState(p: PackageRow, part: PackagePart, lang: Lang): PartState {
  const archived: Step = ['أُرشف', 'Archived', 'idle'];
  const needs: Step = ['يحتاج انتباهك', 'Needs you', 'attention'];
  if (part === 'text') {
    const c = p.card;
    if (!c) return state(lang, ['لم تبدأ', 'Not started', 'idle'], null);
    const href = `/m/studio/cards/${c.id}`;
    return state(lang, c.archived ? archived : c.attention ? needs : CARD[c.step] ?? CARD.brief, href);
  }
  if (part === 'design') {
    const d = p.design;
    if (!d) {
      const waiting = p.parts.includes('text') && p.card?.step !== 'approved';
      return state(lang, waiting ? ['ينتظر اعتماد الكلمات', 'Waits for the words', 'idle'] : ['لم يبدأ', 'Not started', 'idle'], null);
    }
    const href = `/m/studio/designer/designs/${d.id}`;
    return state(lang, d.archived ? archived : d.attention ? needs : DESIGN[d.step] ?? DESIGN.brief, href);
  }
  const b = p.brochure;
  if (!b) return state(lang, ['لم يبدأ', 'Not started', 'idle'], null);
  return state(lang, BROCHURE[b.status === 'ready' && b.released ? 'released' : b.status] ?? BROCHURE.queued, '/m/studio/brochures');
}

/** A package's overall state, for its row's one status chip: the part that most needs someone decides it. */
export function packageState(p: PackageRow, lang: Lang): { label: string; tone: Tone; stage: PartStage } {
  const stages = p.parts.map((part) => partState(p, part, lang).stage);
  const pick = (stage: PartStage, a: string, e: string) => ({ label: say(lang, a, e), tone: TONE[stage], stage });
  if ((p.attention?.length ?? 0) > 0 || stages.includes('attention')) return pick('attention', 'تحتاج انتباهك', 'Needs you');
  if (stages.length && stages.every((s) => s === 'done')) return pick('done', 'اكتملت', 'Complete');
  if (stages.includes('review')) return pick('review', 'بانتظار المراجعة', 'Waiting for review');
  return pick('working', 'قيد العمل', 'In progress');
}

const priceOf = (v: Record<string, unknown> | null | undefined, rent: boolean) => {
  const raw = v?.[rent ? 'asking_rent' : 'total_price'];
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/,/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** What changed, in a short line: «السعر: 1,500,000.00 ← 1,450,000.00 ر.س», «نفدت الفلل». */
export function flagReason(f: Pick<MaterialFlag, 'reason' | 'unit_type' | 'changes' | 'change_count'>, lang: Lang): string {
  if (f.reason === 'type_sold_out') {
    return f.unit_type ? say(lang, `نفدت وحدات «${f.unit_type}»`, `"${f.unit_type}" units sold out`) : say(lang, 'نفد نوع من الوحدات', 'A unit type sold out');
  }
  const rent = f.reason === 'rent_price_changed';
  const last: FlagChange | undefined = f.changes[0];
  const before = priceOf(last?.before, rent), after = priceOf(last?.after, rent);
  const what = rent ? say(lang, 'تغيّر الإيجار المطلوب', 'Asking rent changed') : say(lang, 'تغيّر سعر وحدة', 'A unit price changed');
  const n = f.change_count - 1;
  // No brackets: in right-to-left text a bracket beside a number lands on the wrong side.
  const others = n === 1 ? 'وتغيير آخر' : n === 2 ? 'وتغييران آخران' : n <= 10 ? `و${n} تغييرات أخرى` : `و${n} تغييرًا آخر`;
  const more = n > 0 ? say(lang, `، ${others}`, ` (+${n} more)`) : '';
  if (before === null || after === null) return `${what}${more}`;
  return `${what}: ${money(before, lang)} ${lang === 'ar' ? '←' : '→'} ${money(after, lang)}${more}`;
}

export const FLAG_STATES: Record<FlagState, [string, string, Tone]> = {
  open: ['بانتظار قرار', 'Waiting for a decision', 'danger'],
  preparing: ['التحديث يُجهَّز', 'Update being prepared', 'sand'],
  ready: ['التحديث جاهز للمراجعة', 'Update ready to review', 'sand'],
  updated: ['حُدِّثت', 'Updated', 'success'],
  still_true: ['ما زالت صحيحة', 'Still holds', 'success'],
  dismissed: ['لم تعد مستخدمة', 'No longer used', 'quiet'],
};

/** «اليوم 4:30 م», «أمس 9:12 م», then the full date (B6.8). */
export function when(iso: string, lang: Lang, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = toDateValue(d), today = toDateValue(now);
  const time = formatFull(d, now, lang).split(' · ')[1] ?? '';
  if (day === today) return `${say(lang, 'اليوم', 'Today')} ${time}`;
  if (day === addDays(today, -1)) return `${say(lang, 'أمس', 'Yesterday')} ${time}`;
  return formatDate(day, now, lang);
}

const REFUSALS: Record<string, [string, string]> = {
  mkt_client_denied: ['لست مكلّفًا بهذا العميل.', 'You are not assigned to this client.'],
  permission_required: ['دورك لا يسمح بهذا.', 'Your role does not allow this.'],
  style_not_approved: ['اعتمد النمط أولًا، ثم اجعله النمط المعتاد.', 'Approve the style first, then make it the default.'],
  mkt_client_mixed: ['هذا النمط لعميل آخر.', 'That style belongs to another client.'],
  bad_file: ['لم تُرفع الصورة المعدّلة. أعد المحاولة.', 'The edited picture was not uploaded. Try again.'],
  not_a_picture: ['يمكن تعديل الصور فقط.', 'Only pictures can be edited.'],
  not_found: ['لم نجده؛ ربما حُذف أو نُقل.', 'It was not found; it may have been removed or moved.'],
};

/**
 * A failure in plain words (W4, W5): a refusal the database names, or the endpoint's own sentence. The endpoint's
 * refusals already arrive in the person's language; anything else becomes the fallback, never its code.
 */
export function failureText(e: unknown, lang: Lang, fallback: [string, string]): string {
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const code = Object.keys(REFUSALS).find((k) => message.startsWith(k) || message.includes(`${k}:`));
  const refusal = code ? REFUSALS[code] : undefined;
  if (refusal) return say(lang, refusal[0], refusal[1]);
  if (e instanceof WriterError) return lang === 'ar' ? e.ar ?? say(lang, ...fallback) : message || say(lang, ...fallback);
  return say(lang, ...fallback);
}
