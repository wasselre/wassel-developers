// HQ products (docs/hq/products.md): every read and write is one operation of the database function hq_products, the
// same operations a person's Claude uses. The database makes every permission decision.
import { HqAccessError, HqRefusal, type HqSource } from './hq';
import { fileMime, storedName, MAX_FILE_BYTES } from './dev';

export const PRODUCTS_VIEW = 'hq.products.view', DISCUSS = 'hq.products.discuss', PLAN = 'hq.products.plan', BUILD = 'hq.products.build';
export const CHECK = 'hq.products.check', MANAGE = 'hq.products.manage', DASHBOARD = 'hq.products.dashboard';

export type Step = 'wanted' | 'planning' | 'building' | 'on_test' | 'live';
export const STEPS: Step[] = ['wanted', 'planning', 'building', 'on_test', 'live'];
export type Health = 'on_track' | 'at_risk' | 'stuck' | 'paused' | 'ready_to_check' | 'done' | 'dropped';
export type Need = 'business' | 'technical' | 'owner';
/** What we imagine and why, and how we build it: two plans, each with its own versions. */
export type PlanType = 'business' | 'technical';
/** `plan` is a plan as it was before the two-plan database update. */
export type DocType = PlanType | 'plan' | 'spec' | 'research' | 'notes' | 'guide' | 'design' | 'other';
export const DOC_TYPES: Exclude<DocType, PlanType | 'plan'>[] = ['spec', 'research', 'design', 'guide', 'notes', 'other'];
export type TalkKind = 'discussion' | 'idea' | 'problem';
export type Via = 'app' | 'connector' | 'email';

export type Person = { id: string; name: string };
export type Label = { id: string; nameAr: string; nameEn: string; parentId: string | null; parentAr: string | null; parentEn: string | null };
export type StoredFile = { id: string; name: string; mime: string; size: number; path: string };
export type Subject = { productId: string } | { goalId: string };

export type Wait = {
  id: string; goalId: string | null; productId: string | null; title: string | null; product: Label | null;
  onGoalId: string | null; onTitle: string | null; onStep: Step | null; onProduct: Label | null; outside: string; contact: Person | null;
  why: string; since: string; days: number; endedAt: string | null;
};
export type Goal = {
  id: string; title: string; want: string; step: Step; stepAt: string; health: Health; product: Label | null; versionOne: boolean; draft: boolean;
  owner: Person | null; helpers: Person[]; startOn: string; targetOn: string | null; daysLeft: number | null; late: boolean; liveAt: string | null; sort: number; version: number;
  checks: { total: number; works: number; fails: number; waiting: number }; tasks: { total: number; done: number }; waits: Wait[];
};
export type Now = {
  body: string; at: string | null; by: Person | null; via: Via | null; draft: string | null; draftAt: string | null; draftBy: Person | null; draftVia: Via | null; old: boolean;
} | null;
export type Version = {
  id: string; docId: string; no: number; state: 'proposed' | 'current' | 'old' | 'refused'; brief: string; change: string; baseId: string | null; by: Person | null; via: Via; at: string; agreedAt: string | null;
  comment: { id: string; discussionId: string; messageId: string } | null; file: StoredFile | null;
  answers: { by: Person; agree: boolean; final: boolean; note: string; at: string }[]; waitingOn: Person[] | null; body?: string;
  /** Of a technical version: the business version it was written for, and a later one it was confirmed to fit. */
  writtenFor?: { id: string; docId: string; no: number } | null;
  fits?: { id: string; docId: string; no: number; by: Person | null; at: string | null } | null;
};
export type Doc = {
  id: string; kind: 'plan' | 'document'; type: DocType; title: string; archivedAt: string | null; productId: string | null; goalId: string | null; goalTitle: string | null; product: Label | null;
  current: Version | null; proposed: Version | null; versions: number;
  /** A technical plan that was not yet looked at beside the current business plan. */
  again?: boolean;
};
export type Plans = Record<PlanType, Doc | null>;
/** Before the two-plan database update a goal or product has one plan, the technical one; `business` is then missing. */
export const plansOf = (item: { plans?: Plans; plan?: Doc | null }): Partial<Plans> & { technical: Doc | null } => item.plans ?? { technical: item.plan ?? null };
export type Mark = { commentId: string; discussionId: string; messageId: string; versionId: string; from: number; to: number; quote: string; text: string };
export type DocDetail = Doc & { canLead: boolean; myAnswer: boolean; all: Version[]; marks: Mark[]; canFit?: boolean; business?: { id: string; docId: string; no: number } | null };
export type Counts = { discussions: number; decisions: number; documents: number; relations: number };
/** What the Products page says about one product; its subproducts are counted in it, the two plans are its own. */
export type PlanState = 'waiting' | 'changing' | 'again' | 'agreed';
export type Glance = {
  status: Step | 'paused' | 'none'; live: number; late: number; stuck: number; plans: Record<PlanType, { id: string; state: PlanState } | null>;
  /** The goals under it by their plans, null when it has no goals. */
  planned: Record<PlanType, { agreed: number; waiting: number; of: number }> | null;
  talks: number; unread: number; mentions: number; mention: { discussionId: string | null; messageId: string | null; docId: string | null } | null;
  last: { at: string; what: 'details' | 'goal' | 'now' | 'plan' | 'document' | 'discussion' | 'decision' } | null;
};
export type ProductRow = {
  id: string; parentId: string | null; nameAr: string; nameEn: string; sort: number; archivedAt: string | null; manager: Person | null; lead: Person | null; ownManager: string | null; ownLead: string | null;
  now: string; steps: Partial<Record<Step, number>>; late: number; waiting: number; talks: number; glance?: Glance;
};
export type Product = Label & {
  workspace: string | null; want: string; clientCan: string; archivedAt: string | null; version: number; manager: Person | null; lead: Person | null; ownManager: string | null; ownLead: string | null;
  outside: string; contact: Person | null; canLead: boolean; answersNow: boolean; now: Now; plans: Plans; parts: (Label & { goals: number })[]; goals: Goal[]; waits: Wait[]; counts: Counts;
};
export type Line = {
  id: string; title: string; need: Need; named: string | null; checker: Person | null; sentAt: string | null; result: 'works' | 'fails' | null; note: string; by: Person | null; at: string | null; via: Via | null;
  independent: boolean; files: StoredFile[];
};
export type GoalDetail = Goal & {
  canLead: boolean; builds: boolean; mine: boolean; answersNow: boolean; manager: Person | null; lead: Person | null; testUrl: string; testHow: string; now: Now; plans: Plans; lines: Line[];
  taskList: { id: string; title: string; done: boolean }[]; holding: Wait[]; links: { id: string; kind: 'ticket' | 'process' | 'url'; title: string; url: string | null; ticketId: string | null; processId: string | null }[];
  supportTicket: { id: string; number: number; title: string } | null; counts: Counts;
};
export type Decision = {
  id: string; body: string; state: 'suggested' | 'decided' | 'withdrawn'; goalId: string | null; productId: string | null; discussionId: string | null; suggestedBy: Person | null; via: Via; at: string; by: Person | null; decidedAt: string | null;
  discussionTitle?: string | null; goalTitle?: string | null;
};
/** A plan by its kind and whose it is: a goal's, a subproduct's or a product's. */
export type PlanLabel = { id: string; type: PlanType; goalId: string | null; goalTitle: string | null; product: Label | null };
export type Talk = {
  id: string; kind: TalkKind; title: string; goalId: string | null; productId: string | null; goalTitle: string | null; product: Label | null; plan?: PlanLabel | null; noPlan?: boolean; by: Person | null; at: string; lastAt: string; closedAt: string | null; closedNote: string;
  messages: number; unread: number; waitingOn: Person[]; openComments: number; last: { by: Person | null; text: string } | null; decision: Decision | null;
};
export type Comment = {
  id: string; replyTo: string | null; quote: string; body: string; from: number | null; to: number | null; onMessageId: string | null; versionId: string | null; docId: string | null; docTitle: string | null; versionNo: number | null;
  changed: boolean; settledAt: string | null; settledBy: Person | null; appliedId: string | null; appliedNo: number | null; toBy: Person | null;
};
export type Message = {
  id: string; by: Person | null; via: Via; at: string; editedAt: string | null; broughtAt?: string | null; body: string; mine: boolean; files: StoredFile[]; asks: (Person & { answered: boolean })[]; myTurn: string | null; comments: Comment[];
};
export type TalkDetail = Talk & {
  canLead: boolean; mine: boolean; readAt: string | null; planId: string | null; docs: { id: string; title: string; kind: 'plan' | 'document'; type?: DocType; ofProduct?: boolean; plan?: PlanLabel | null }[]; decisions: Decision[]; list: Message[];
};
export type TurnItem = {
  type: 'mention' | 'named' | 'decide' | 'place' | 'placeGoal' | 'returned' | 'now' | 'goal' | 'lines' | 'plan' | 'live' | 'write' | 'again';
  id: string; title: string; titleAr?: string; at: string; by?: Person | null; needsReply?: boolean; kind?: TalkKind; goalId?: string | null; goalTitle?: string | null; productId?: string | null; discussionId?: string | null; docId?: string;
  product: Label | null; plan?: PlanLabel | null; text?: string; note?: string; comments?: number; place: string; goal?: Goal; lines?: { id: string; title: string }[]; disagreed?: boolean;
};
export type Turn = { reply: TurnItem[]; do: TurnItem[]; check: TurnItem[] };
export type Me = { id: string; name: string; today: string; keys: string[]; owner: boolean; turn: number };
export type TeamPerson = Person & { checks: boolean; builds: boolean };
export type Found = {
  people: Person[]; products: Label[]; goals: { id: string; title: string; step: Step; health: Health; product: Label | null }[];
  docs: { id: string; title: string; kind: 'plan' | 'document'; goalTitle: string | null; product: Label | null; parts: string[] }[]; discussions: { id: string; title: string; goalTitle: string | null; product: Label | null }[];
};
export type Relations = {
  waiting: Wait[]; holding: Wait[]; ended: Wait[];
  mentioned: { id: number; snippet: string; by: Person | null; at: string; messageId: string | null; discussionId: string | null; docId: string | null; title: string; part: string; toKind: string; product: Label | null; goalTitle: string | null }[];
};
export type Blocker = { goalId: string | null; title: string | null; owner: Person | null; step: Step | null; product: Label | null; outside: string; holds: number; days: number; goals: { id: string; title: string }[] };
export type Dashboard = {
  everything: boolean; total: number; live: number; late: number; waiting: number; stuck: number; paused: number; unplaced: number; products: (Label & { steps: Partial<Record<Step, number>> })[]; goals: Goal[];
  blockers: Blocker[]; liveWeek: string[]; next: string[];
};
export type NoticeKind = 'mention' | 'reply' | 'decide' | 'agree' | 'check' | 'returned' | 'ready' | 'unblocked' | 'postponed' | 'news';
export type NoticeRow = { id: string; kind: NoticeKind; place: string; data: { title?: string; text?: string; by?: string; what?: string; goal?: string; line?: string; lines?: number; again?: boolean }; at: string; seenAt: string | null };
export type Prefs = {
  language: 'ar' | 'en'; pushOn: boolean; emailOn: boolean; quietFrom: string; quietTo: string; morningOn: boolean; morningAt: string; publicKey: string | null; devices: { id: string; label: string; renewedAt: string }[];
};
export type LiveState = Record<string, null | { title?: string; step?: Step; health?: Health; nameAr?: string; nameEn?: string; no?: number; archived?: boolean; closed?: boolean }>;
export type History = {
  wants: { text: string; by: Person | null; at: string }[];
  log: { id: string; kind: 'update' | 'event'; by: Person | null; via: string; at: string; text: string; blocked: string; next: string; to: string | null }[];
};

/** Refusals that say what to do instead, though the database marks them as a matter of access. */
const SAYS_WHY = new Set(['lead_required', 'builder_required', 'not_your_message', 'not_your_check', 'not_your_answer', 'checker_built_it']);

export async function pr<T>(source: HqSource, op: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await source.rpc('hq_products', { p_op: op, p_args: args });
  if (error) {
    const code = error.message ?? '';
    if (error.code === '42501' && !SAYS_WHY.has(code)) throw new HqAccessError(/second_factor/.test(code) ? 'second_factor' : 'permission', error.details);
    throw new HqRefusal(/^[a-zA-Z_]+$/.test(code) ? code : 'failed');
  }
  return data as T;
}

type Store = {
  upload: (path: string, file: Blob, options?: { contentType?: string; upsert?: boolean }) => PromiseLike<{ error: unknown }>;
  remove: (paths: string[]) => PromiseLike<unknown>;
  createSignedUrls: (paths: string[], seconds: number) => PromiseLike<{ data: { path: string | null; signedUrl: string }[] | null; error: unknown }>;
};
const store = (source: HqSource) => source.storage?.from('hq-dev') as unknown as Store | undefined;

/** Stores a file and holds it for its writer until a document, a message or a check result uses its id. */
export async function addFile(source: HqSource, file: File, use: 'document' | 'message' | 'check'): Promise<StoredFile> {
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) throw new HqRefusal('file_too_large');
  const files = store(source);
  if (!files) throw new HqRefusal('failed');
  const mime = fileMime(file);
  const { path } = await pr<{ path: string }>(source, 'files.reserve', { name: storedName(file.name) });
  const stored = await files.upload(path, file, { contentType: mime, upsert: false });
  if (stored.error) throw new HqRefusal('upload_failed');
  try {
    return await pr<StoredFile>(source, 'files.register', { for: use, path, name: file.name.slice(0, 200), mime, size: file.size });
  } catch (error) {
    await files.remove([path]);
    throw error;
  }
}

/** A link that opens a stored file for ten minutes. */
export async function fileLink(source: HqSource, path: string): Promise<string> {
  const result = await store(source)?.createSignedUrls([path], 600);
  const url = result?.data?.[0]?.signedUrl;
  if (!url) throw new HqRefusal('failed');
  return url;
}

export const subjectArgs = (subject: { productId?: string | null; goalId?: string | null }): Record<string, string> =>
  (subject.goalId ? { goalId: subject.goalId } : subject.productId ? { productId: subject.productId } : {});
