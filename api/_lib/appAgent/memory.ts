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
 * Prepare: projects the chat already named get a short card in the turn input (unit types with
 * "from" prices and which features exist), so the model does not spend rounds fetching them.
 */
export const MEMORY_WINDOW = 8;

export interface ChatMemory {
    summary: string;
    facts: Record<string, unknown>;
    /** Index-free marker: the `at` of the last message folded into the summary. */
    covered_until: string | null;
}

export function readMemory(v: unknown): ChatMemory | null {
    if (!v || typeof v !== 'object') return null;
    const m = v as Record<string, unknown>;
    if (typeof m.summary !== 'string' || !m.summary.trim()) return null;
    return { summary: m.summary.slice(0, 3000), facts: m.facts && typeof m.facts === 'object' ? m.facts as Record<string, unknown> : {}, covered_until: typeof m.covered_until === 'string' ? m.covered_until : null };
}

/** Messages the summary should absorb: older than the window and newer than what it already covers. */
export function messagesToFold(messages: AgentContext['messages'], memory: ChatMemory | null): AgentContext['messages'] {
    const older = messages.slice(0, Math.max(0, messages.length - MEMORY_WINDOW));
    const after = memory?.covered_until ? Date.parse(memory.covered_until) : -Infinity;
    return older.filter(m => !(Date.parse(m.at ?? '') <= after));
}

export const MEMORY_SYSTEM = `You keep the memory of a WhatsApp sales chat between a real-estate developer's assistant and a customer.
You get the previous memory (may be empty) and older messages to fold in. Return ONLY a JSON object:
{"summary": "<= 120 words, in the chat's language: who the customer is, what they want, what was offered, where it stands>",
 "facts": {"budget": "<exact words or null>", "wishes": ["exact wishes: type, rooms, city, readiness, must-haves"],
  "projects_discussed": ["names"], "prices_quoted": ["unit code or project: exact number as written"],
  "visit_requests": ["project, exact date/time"], "open_questions": ["asked to the team, not yet answered"],
  "promises": ["what the company said it would do"], "do_not": ["things the customer refused or asked not to do"]}}
Copy every number exactly as written. Never invent. Keep facts still true from the previous memory; drop what the customer changed.`;

export function memoryInput(previous: ChatMemory | null, fold: AgentContext['messages']): string {
    return JSON.stringify({ previous_memory: previous ? { summary: previous.summary, facts: previous.facts } : null,
        messages_to_fold: fold.map(m => ({ role: m.role, at: m.at, text: m.text.slice(0, 1500) })) });
}

export function parseMemory(raw: string, fold: AgentContext['messages']): ChatMemory | null {
    try {
        const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
        if (typeof j.summary !== 'string' || !j.summary.trim()) return null;
        return { summary: j.summary.slice(0, 3000), facts: j.facts && typeof j.facts === 'object' ? j.facts : {}, covered_until: fold[fold.length - 1]?.at ?? null };
    }
    catch {
        return null;
    }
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
