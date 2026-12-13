/**
 * The brochures as the page lists them: which wait first, what each may have done to it, and which earlier brochure
 * shows a style. Pure, so the permission and state rules are checked in rows.test.ts.
 */
import type { BrochureOverview, BrochureRow, BrochureStatus, ProfileStatus, RunStatus, SourceStatus } from '@/lib/studioBrochures/client';

export type Words = readonly [ar: string, en: string];
export interface StatusWords { ar: string; en: string; tone: string }

export const BROCHURE_STATUS: Record<BrochureStatus, StatusWords> = {
  queued: { ar: 'في الانتظار', en: 'Queued', tone: 'neutral' },
  running: { ar: 'يُصنع الآن', en: 'Being made', tone: 'purple' },
  ready: { ar: 'جاهز للمراجعة', en: 'Ready for review', tone: 'attention' },
  failed: { ar: 'تعثّر', en: 'Failed', tone: 'danger' },
  cancelled: { ar: 'أُلغي', en: 'Cancelled', tone: 'neutral' },
};
export const SOURCE_STATUS: Record<SourceStatus, StatusWords> = {
  ingesting: { ar: 'تُجهَّز صفحاته', en: 'Preparing its pages', tone: 'purple' },
  ready: { ar: 'جاهز للقراءة', en: 'Ready to read', tone: 'success' },
  failed: { ar: 'تعثّر', en: 'Failed', tone: 'danger' },
  archived: { ar: 'مؤرشف', en: 'Archived', tone: 'neutral' },
};
export const RUN_STATUS: Record<RunStatus, StatusWords> = {
  queued: { ar: 'في الانتظار', en: 'Queued', tone: 'neutral' },
  reading: { ar: 'تُقرأ الآن', en: 'Being read', tone: 'purple' },
  types_ready: { ar: 'الأنواع جاهزة', en: 'The types are ready', tone: 'success' },
  failed: { ar: 'تعثّرت القراءة', en: 'The reading failed', tone: 'danger' },
  cancelled: { ar: 'أُلغيت', en: 'Cancelled', tone: 'neutral' },
};
export const PROFILE_STATUS: Record<ProfileStatus, StatusWords> = {
  building: { ar: 'يُبنى الآن', en: 'Being drafted', tone: 'purple' },
  draft: { ar: 'ينتظر الاعتماد', en: 'Waiting for approval', tone: 'attention' },
  approved: { ar: 'معتمد', en: 'Approved', tone: 'success' },
  archived: { ar: 'مؤرشف', en: 'Archived', tone: 'neutral' },
  failed: { ar: 'تعثّر', en: 'Failed', tone: 'danger' },
};
export const ISSUE: Record<string, Words> = {
  skipped: ['تُركت صفحة', 'A page was left out'],
  unverified_number: ['حُذف رقم غير موثّق', 'An unverified number was removed'],
  missing_page: ['صفحة لازمة لم تُكتب', 'A required page was not written'],
  overflow: ['نص لا يتسع لصفحته', 'Words do not fit their page'],
  no_contact: ['الغلاف الأخير بلا بيانات تواصل', 'The back cover has no contact details'],
};

/** What the brochure's chip says. A job being tried again is not a failure. */
export function brochureStatus(b: BrochureRow): StatusWords {
  if (b.released_at) return { ar: 'مُعتمد للإرسال', en: 'Released to send', tone: 'success' };
  if (b.status === 'queued' && b.stage === 'retrying') return { ar: 'يُعاد المحاولة', en: 'Trying again', tone: 'neutral' };
  return BROCHURE_STATUS[b.status];
}

export interface Listed {
  row: BrochureRow;
  /** It waits for someone who may release brochures; its pages and PDF are then read as a reviewer (brochure_review_get). */
  waiting: boolean;
  cover?: string;
}
type Waiting = { brochures: BrochureRow[]; covers: Record<string, string> };
const coverOf = (b: BrochureRow, covers: Record<string, string>) => covers[b.pages[0]?.path ?? ''];

/** Every brochure once: the ones waiting to be released first, then the rest as the overview orders them, newest first. */
export function listBrochures(overview: Pick<BrochureOverview, 'brochures' | 'covers'> | null, waiting: Waiting | null): Listed[] {
  const first = (waiting?.brochures ?? []).map((row) => ({ row, waiting: true, cover: coverOf(row, waiting!.covers) }));
  const ids = new Set(first.map((x) => x.row.id));
  return [...first, ...(overview?.brochures ?? []).filter((b) => !ids.has(b.id)).map((row) => ({ row, waiting: false, cover: coverOf(row, overview!.covers) }))];
}

/** The one open at the start: the newest ready brochure, or the first when none is ready. */
export function firstOpen(list: readonly Listed[]): Listed | undefined {
  const ready = list.filter((x) => x.row.status === 'ready');
  return ready.length ? ready.reduce((best, x) => (x.row.created_at > best.row.created_at ? x : best)) : list[0];
}

export type FilterKey = 'waiting' | 'making' | 'failed' | 'released';
/** «Waiting» is the server's own waiting list for someone who may release; for a maker it is what is ready and not released. */
export function matchesFilter(x: Listed, key: FilterKey, canRelease: boolean): boolean {
  const b = x.row;
  if (key === 'waiting') return canRelease ? x.waiting : b.status === 'ready' && !b.released_at;
  if (key === 'making') return b.status === 'queued' || b.status === 'running';
  if (key === 'failed') return b.status === 'failed';
  return Boolean(b.released_at);
}

export interface Rights { canMake: boolean; canRelease: boolean }
export type ActionKey = 'release' | 'unrelease' | 'again' | 'cancel' | 'pdf';
export interface BrochureAction {
  key: ActionKey;
  /** Why it cannot be used yet; it stays listed, greyed (P1.5). */
  why?: Words;
}

/**
 * What a person may do with a brochure. A permission they lack leaves its action out; a state that does not allow it
 * greys it with the reason. `next` is the one on the card (none when nothing can be done), the rest are its menu.
 */
export function brochureActions(b: BrochureRow, { canMake, canRelease }: Rights): { next: ActionKey | null; rest: BrochureAction[] } {
  const making = b.status === 'queued' || b.status === 'running';
  const unfinished: Words | undefined = b.status === 'ready' ? undefined : making ? ['حين يكتمل صنعه.', 'Once it is made.'] : ['لم يكتمل صنعه.', 'It was not finished.'];
  const all: BrochureAction[] = [];
  if (canRelease) {
    if (b.released_at) all.push({ key: 'unrelease' });
    else all.push({ key: 'release', why: unfinished ?? (b.blocked === 'no_contact' ? ['غلافه الأخير بلا بيانات تواصل.', 'Its back cover has no contact details.'] : b.blocked ? ['صُنع بنسخة قديمة من المصمم.', 'An older designer made it.'] : undefined) });
  }
  if (canMake) {
    all.push({ key: 'again', why: b.status === 'failed' || b.blocked ? undefined : ['لما تعثّر أو لا يُرسل فقط.', 'Only for one that failed or cannot be sent.'] });
    all.push({ key: 'cancel', why: making ? undefined : ['لا يُصنع الآن.', 'It is not being made now.'] });
  }
  all.push({ key: 'pdf', why: unfinished });
  const open = (key: ActionKey) => all.some((a) => a.key === key && !a.why);
  const next = (['release', 'again', 'cancel', 'pdf'] as const).find(open) ?? null;
  return { next, rest: all.filter((a) => a.key !== next) };
}
/** Asked again when the button is pressed, so a brochure that changed meanwhile is never acted on. */
export function mayDo(b: BrochureRow, key: ActionKey, rights: Rights): boolean {
  const { next, rest } = brochureActions(b, rights);
  return key === next || rest.some((a) => a.key === key && !a.why);
}

/** An earlier brochure made in a style, to show what the style looks like: in this page shape when one is asked for, a profile's own sample first. */
export function styleExample(list: readonly Listed[], profileId: string | null, orientation?: BrochureRow['orientation']): Listed | undefined {
  const made = list.filter((x) => x.cover && x.row.profile_id === profileId && (!orientation || x.row.orientation === orientation));
  return made.find((x) => x.row.is_sample) ?? made[0];
}
