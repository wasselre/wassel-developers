import { createHash } from 'node:crypto';
import type { AgentContext, ApprovedProject } from '../../../src/lib/whatsappAgent/types.js';
import { fittingUnits } from './catalog.js';
import { monthYear } from './dates.js';

/**
 * v2 (9 Dec 2026): the assistant's CLIENT MEMORY and PREPARE step.
 *
 * Memory: a chat longer than MEMORY_WINDOW messages is read as a rolling summary plus the last
 * MEMORY_WINDOW messages word for word, instead of the last 40 messages. The summary is updated
 * after each saved turn by a small model and kept in the conversation's memory (not a new table).
 * Hard facts stay as exact fields (budget, prices quoted, visits, open questions, promises), because a
 * summary may blur a number. The stored messages stay the source of truth: the reply check and the
 * exact-quote checks still read every message.
 *
 * The safety net (12 Dec 2026): the summary says exactly which messages it holds (covered_ids, covered_from),
 * and a turn also reads every older message the summary does not hold. So a failed or late summary costs
 * tokens, never a message. memoryRun.ts writes the summary and catches up a backlog.
 *
 * Prepare: projects the chat already named get a short card in the turn input (unit types with
 * "from" prices and which features exist), so the model does not spend rounds fetching them.
 */
export const MEMORY_WINDOW = 8;
/**
 * After a saved turn the newest messages stay unfolded. The reply and the customer's next message come on top,
 * so the next turn's window of MEMORY_WINDOW starts right where the summary ends and its history is no longer.
 */
export const KEEP_UNFOLDED = MEMORY_WINDOW - 2;
/** app_private.wa_agent_context returns at most this many messages: a full context may hide older ones. */
export const CONTEXT_MESSAGES = 40;

type Message = AgentContext['messages'][number];

export interface ChatMemory {
    summary: string;
    facts: Record<string, unknown>;
    /** The `at` of the newest message folded into the summary. */
    covered_until: string | null;
    /** The last folded messages, each as [hash of its id, its time in ms]: proves coverage whatever the timestamps say. */
    covered_ids: Array<[string, number | null]>;
    /** Everything strictly older than this is covered too (the ids above are only the last MAX_COVERED_IDS). */
    covered_from: string | null;
}

const MAX_COVERED_IDS = 40;
/** A short fixed-size id: WhatsApp ids are long and carry the customer's number. */
const idHash = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12);
const timeOf = (at: unknown): number | null => { const t = typeof at === 'string' ? Date.parse(at) : NaN; return Number.isNaN(t) ? null : t; };

export function readMemory(v: unknown): ChatMemory | null {
    if (!v || typeof v !== 'object') return null;
    const m = v as Record<string, unknown>;
    if (typeof m.summary !== 'string' || !m.summary.trim()) return null;
    const until = typeof m.covered_until === 'string' ? m.covered_until : null;
    const ids = Array.isArray(m.covered_ids)
        ? m.covered_ids.filter((x): x is [string, number | null] => Array.isArray(x) && typeof x[0] === 'string').map((x): [string, number | null] => [x[0], typeof x[1] === 'number' ? x[1] : null]) : null;
    return { summary: cut(m.summary, 3000), facts: m.facts && typeof m.facts === 'object' ? m.facts as Record<string, unknown> : {}, covered_until: until,
        // A memory saved before 12 Dec has no ids: its time alone counts, and a message at that very second is read again.
        covered_ids: ids ?? [], covered_from: ids ? (typeof m.covered_from === 'string' ? m.covered_from : null) : until };
}

/**
 * Does the summary hold this message? Only a proven yes counts: a message with no timestamp, one sharing its
 * second with the marker, or one that arrived late is "no" until its own id was folded.
 */
export function coveredBy(memory: ChatMemory | null): (m: Pick<Message, 'id' | 'at'>) => boolean {
    if (!memory) return () => false;
    const ids = new Set(memory.covered_ids.map(([id]) => id));
    const from = timeOf(memory.covered_from);
    return m => { const t = timeOf(m.at); return (from !== null && t !== null && t < from) || ids.has(idHash(m.id)); };
}

/** The marker after these messages were folded on top of the previous memory. */
function coverAfter(previous: ChatMemory | null, folded: readonly Message[]): Pick<ChatMemory, 'covered_until' | 'covered_ids' | 'covered_from'> {
    const ids = new Map(previous?.covered_ids ?? []);
    for (const m of folded) ids.set(idHash(m.id), timeOf(m.at));
    const ordered = [...ids].sort((a, b) => (a[1] ?? -Infinity) - (b[1] ?? -Infinity));
    const kept = ordered.slice(-MAX_COVERED_IDS);
    let from = previous?.covered_from ?? null;
    const oldest = kept.find(([, t]) => t !== null)?.[1] ?? null;
    if (kept.length < ordered.length && oldest !== null && oldest > (timeOf(from) ?? -Infinity)) from = new Date(oldest).toISOString();
    let until = previous?.covered_until ?? null;
    for (const m of folded) if ((timeOf(m.at) ?? -Infinity) > (timeOf(until) ?? -Infinity)) until = m.at;
    return { covered_until: until, covered_ids: kept, covered_from: from };
}

/** Two saved memories that hold the same messages. */
export const sameCoverage = (a: ChatMemory | null, b: ChatMemory | null): boolean => {
    const key = (m: ChatMemory | null) => m && JSON.stringify([m.covered_until, m.covered_ids, m.covered_from]);
    return key(a) === key(b);
};

/**
 * What a turn reads word for word: the last MEMORY_WINDOW messages, plus every older one the summary does not
 * hold, up to `max` (the newest win). `cut` counts the uncovered messages left out here; `gap` says older ones
 * may be missing from the context itself. Without a summary: the last `max`, as always.
 */
export function historyFor(messages: readonly Message[], memory: ChatMemory | null, max = CONTEXT_MESSAGES): { history: Message[]; cut: number; gap: boolean } {
    if (!memory) return { history: messages.slice(-max), cut: Math.max(0, messages.length - max), gap: false };
    const covered = coveredBy(memory);
    const recent = messages.slice(-MEMORY_WINDOW);
    const open = messages.slice(0, -MEMORY_WINDOW).filter(m => !covered(m));
    const room = Math.max(0, max - recent.length);
    return { history: [...(room ? open.slice(-room) : []), ...recent], cut: Math.max(0, open.length - room), gap: hiddenBacklog(messages, memory) };
}

/** A full context whose oldest message is not in the summary: older uncovered messages may exist in the database. */
export function hiddenBacklog(messages: readonly Message[], memory: ChatMemory | null): boolean {
    return messages.length >= CONTEXT_MESSAGES && !coveredBy(memory)(messages[0]!);
}

/** Messages the summary should absorb: all but the newest KEEP_UNFOLDED, minus what it already holds. */
export function messagesToFold(messages: readonly Message[], memory: ChatMemory | null): Message[] {
    if (messages.length <= MEMORY_WINDOW) return [];
    const covered = coveredBy(memory);
    return messages.slice(0, -KEEP_UNFOLDED).filter(m => !covered(m));
}

/** One model call folds at most this much, oldest first, so a large backlog is caught up in pieces. */
export const FOLD_MESSAGES = 24;
export const FOLD_CHARS = 12_000;
export function nextPiece(queue: readonly Message[], size = FOLD_MESSAGES): Message[] {
    let n = 0, chars = 0;
    while (n < queue.length && n < size && (n === 0 || chars + queue[n]!.text.length <= FOLD_CHARS)) chars += queue[n++]!.text.length;
    return queue.slice(0, n);
}

/** List limits, for the prompt and enforced in code. Every item is at most ITEM_CHARS long. */
const LIMITS = { projects_discussed: 6, open_questions: 6, wishes: 10, promises: 8, do_not: 8, visit_requests: 5, prices_quoted: 12 } as const;
type FactList = keyof typeof LIMITS;
/** When the facts together are still too long, the oldest entries go from these lists in this order. Budget, prices, visits and "do not" go last, promises just before them. */
const TRIM_ORDER: FactList[] = ['projects_discussed', 'open_questions', 'wishes', 'promises', 'visit_requests', 'do_not', 'prices_quoted'];
const ITEM_CHARS = 160;
const SUMMARY_CHARS = 1500;
/** With the summary and the marker this stays far under wa_agent_memory_save's 12,000 characters (escapes included). */
const FACTS_CHARS = 5000;

export const MEMORY_SYSTEM = `You keep the memory of a WhatsApp sales chat between a real-estate developer's assistant and a customer.
You get the previous memory (may be empty) and older messages to fold in. Return ONLY a JSON object:
{"summary": "<= 100 words, in the chat's language: who the customer is, what they want, what was offered, where it stands>",
 "facts": {"budget": "<exact words or null>", "wishes": ["exact wishes: type, rooms, city, readiness, must-haves"],
  "projects_discussed": ["names"], "prices_quoted": ["unit code or project: exact number as written"],
  "visit_requests": ["project, exact date/time"], "open_questions": ["asked to the team, not yet answered"],
  "promises": ["what the company said it would do"], "do_not": ["things the customer refused or asked not to do"]}}
Copy every number exactly as written. Never invent. Keep facts still true from the previous memory; drop what the customer changed.
Always keep the budget, the quoted prices (discounts too, with their condition), the visits and every do_not. One line per unit, with its latest price.
Be brief: each entry under 15 words, no duplicates. At most ${LIMITS.prices_quoted} prices_quoted, ${LIMITS.wishes} wishes, ${LIMITS.do_not} do_not, ${LIMITS.promises} promises, ${LIMITS.projects_discussed} projects_discussed, ${LIMITS.open_questions} open_questions, ${LIMITS.visit_requests} visit_requests; drop answered questions and kept promises first.`;

export function memoryInput(previous: ChatMemory | null, fold: readonly Message[]): string {
    return JSON.stringify({ previous_memory: previous ? { summary: previous.summary, facts: previous.facts } : null,
        messages_to_fold: fold.map(m => ({ role: m.role, at: m.at, text: m.text })) });
}

/** Cuts by whole characters, so an emoji is never split into text the database refuses. */
function cut(text: string, max: number): string {
    return text.length <= max ? text : text.slice(0, /[\uD800-\uDBFF]/.test(text[max - 1]!) ? max - 1 : max);
}
// Control characters and half emoji cannot be stored as jsonb.
// eslint-disable-next-line no-control-regex
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '').trim();
const entry = (v: unknown): string => clean(typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v));

/**
 * The model's facts inside fixed limits, the oldest entries of a list going first. The budget, the prices, the visits
 * and the "do not" list never vanish because one answer left them empty: then the previous ones stay.
 */
function boundFacts(raw: unknown, previous: Record<string, unknown>): { facts: Record<string, unknown>; trimmed: number } {
    const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const facts: Record<string, unknown> = {};
    let trimmed = 0;
    const budget = [given.budget, previous.budget].map(entry).find(b => b && b.toLowerCase() !== 'null');
    if (budget) facts.budget = cut(budget, ITEM_CHARS);
    else if ('budget' in given) facts.budget = null;
    const listOf = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(entry).filter(Boolean))] : null);
    for (const key of Object.keys(LIMITS) as FactList[]) {
        let items = listOf(given[key]);
        if (!items?.length && (key === 'prices_quoted' || key === 'do_not' || (key === 'visit_requests' && items === null))) items = listOf(previous[key]) ?? items;
        if (!items) continue;
        trimmed += Math.max(0, items.length - LIMITS[key]);
        facts[key] = items.slice(-LIMITS[key]).map(i => cut(i, ITEM_CHARS));
    }
    for (const key of TRIM_ORDER) {
        const list = facts[key] as string[] | undefined;
        while (list?.length && JSON.stringify(facts).length > FACTS_CHARS) { list.shift(); trimmed += 1; }
    }
    return { facts, trimmed };
}

/** Why a summary was not written. The only thing about a failure that is logged: never a customer's words. */
export class MemoryFailure extends Error {
    constructor(readonly reason: string) { super(`Chat memory: ${reason}`); }
}

/** The model's answer as a memory that always fits the database's limits; `trimmed` counts the fact entries left out. */
export function parseMemory(raw: string, fold: readonly Message[], previous: ChatMemory | null = null): { memory: ChatMemory; trimmed: number } {
    let j: { summary?: unknown; facts?: unknown };
    try { j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); }
    catch { throw new MemoryFailure('bad_json'); }
    const summary = typeof j.summary === 'string' ? clean(j.summary) : '';
    if (!summary) throw new MemoryFailure('empty_summary');
    const { facts, trimmed } = boundFacts(j.facts, previous?.facts ?? {});
    return { memory: { summary: cut(summary, SUMMARY_CHARS), facts, ...coverAfter(previous, fold) }, trimmed };
}

/** One short card per project the chat already named: enough to answer without a lookup round. */
export function projectCard(ctx: AgentContext, p: ApprovedProject) {
    const units = fittingUnits(ctx, { project_id: p.id }).matched;
    const groups = new Map<string, { type: string | null; bedrooms: number | null; count: number; from_price: number | null; to_price: number | null }>();
    for (const u of units) {
        const k = `${u.type}|${u.bedrooms}`;
        const g = groups.get(k) ?? { type: u.type, bedrooms: u.bedrooms, count: 0, from_price: null, to_price: null };
        g.count += 1;
        if (u.price !== null) {
            g.from_price = g.from_price === null ? u.price : Math.min(g.from_price, u.price);
            g.to_price = g.to_price === null ? u.price : Math.max(g.to_price, u.price);
        }
        groups.set(k, g);
    }
    return {
        id: p.id, name: p.name, city: p.city, district: p.district, readiness: p.readiness, handover: monthYear(p.handover, ctx.language),
        available_units: units.length, by_type: [...groups.values()].slice(0, 12),
        has: { payment_plans: !!(p.payment_plans?.length || p.knowledge.payment_plan), buildings: !!p.buildings?.length, material: !!(p.approved_message && (p.approved_message.body_ar || p.approved_message.body_en || p.approved_message.file_count)) },
        note: 'Summary only: use search or get_project_facts for unit codes, areas, floors and features.',
    };
}
