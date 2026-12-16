import type { AgentAction, AgentContext, SearchCriteria } from '../../../src/lib/whatsappAgent/types.js';
import { fittingUnits, fold, latinWords, matchProjects, sameUnitCode, searchCatalog, validateCriteria, profileCriteria } from './catalog.js';
import { customerSaidIt, decideHandover } from './handover.js';
import { DEFAULT_ASSISTANT_SETTINGS, type HandoverTrigger } from '../../../src/lib/whatsappAgent/settings.js';
import { offsetText, visitTimezone } from '../../../src/lib/whatsappAgent/rules.js';
import { REGISTRY_GUIDANCE, REGISTRY_TOOLS, RegistryHint, registryTool } from './registry.js';
import { monthYear } from './dates.js';
import { customerChoseVisit } from './visitChoice.js';
import { RENT_WORDS } from '../units/inquiryRoute.js';
const searchProperties = {
    project_id: { type: 'string' }, city: { type: 'string' }, district: { type: 'string' }, readiness: { type: 'string' },
    unit_type: { type: 'string' }, bedrooms: { type: 'number' }, budget_max: { type: 'number' }, area_min: { type: 'number' }, area_max: { type: 'number' },
    floor: { type: 'string' }, floor_min: { type: 'number' }, floor_max: { type: 'number' }, features: { type: 'array', items: { type: 'string' } }, profile_id: { type: 'string' }, unit_code:{type:'string'}, view: { type: 'string' }, facing: { type: 'string' },
    zone: { type: 'string', enum: ['north', 'south', 'east', 'west', 'center'] },
};
/** Words of someone buying a home, for themselves or to invest (folded Arabic, or English). */
export const BUYER_WORDS = /(اشتري|اشترى|نشتري|بشتري|ودي اشتري|شراء|للشراء|استثمار|استثماري|استثمر|نستثمر|مستثمر|عائد|تملك|اتملك|تمليك|invest|investor|investment|buy|buying|purchase)/;
/** Buying words that are not negated: "I want to rent, not buy" (replay C085 #6) is not buyer talk. */
export function buyerTalk(text: string): boolean {
    const t = fold(text).replace(/\b(?:not|don'?t|no|never)\s+(?:to\s+)?(?:\w+\s+)?(?:buy\w*|purchas\w*|invest\w*)/g, ' ')
        .replace(/(?:^|\s)(?:مو|مب|مش|ما|لا|بدون|غير|ماابي|مابي|ماابغى|مابغى)\s+(?:ابي\s+|ابغى\s+|ب)?(?:اشتري|نشتري|شراء|للشراء|استثمار|استثمر)/g, ' ');
    return BUYER_WORDS.test(t);
}
/** Renting words (the shared list and the spoken forms it misses), when the customer is not buying (review F1). */
const MORE_RENT_WORDS = /(تاجير|استئجار|استيجار|ااجر|نستاجر|(?:^|\s)اجر(?:\s|$))/;
/** A landlord letting their own place, or a current tenant: not someone looking to rent (review F1). */
const NOT_A_RENTER = /(عندي\s+\S+(?:\s+\S+)?\s+لل?ايجار|ابي\s+ا?اجر\s+\S*ي\b|ابغى\s+ا?اجر\s+\S*ي\b|اجر\s+(?:شقتي|بيتي|فيلتي|عمارتي|محلي)|مستاجر\s+عندكم|انا\s+مستاجر|عليها\s+مستاجر|خدمات\s+.{0,30}الايجار|اجدد\s+(?:عقد\s+)?الايجار|تجديد\s+(?:عقد\s+)?الايجار|سداد\s+الايجار|دفع\s+الايجار|\brent\s+out\b|\blet\s+(?:out\s+)?my\b|\bmy\s+tenant|\bi\s+am\s+(?:a|your)\s+tenant|\bi'?m\s+(?:a|your)\s+tenant)/;
export function renterTalk(text: string): boolean {
    const t = fold(text);
    if (buyerTalk(text) || NOT_A_RENTER.test(t))
        return false;
    return RENT_WORDS.test(text) || RENT_WORDS.test(t) || MORE_RENT_WORDS.test(t);
}
/** A one-word name that is only a later word of a longer project name («الرمز» for «ربوة الرمز»). */
export function partialName(query: string, name: string): boolean {
    const q = fold(query).replace(/^(مشروع|project)\s+/, '').trim();
    const words = fold(name).split(/\s*\(|\s+[-–|]\s+/)[0]!.split(/\s+/).filter(Boolean);
    if (/\s/.test(q) || words.length < 2) return false;
    const key = (w: string) => w.replace(/^ال(?=.{2,})/, '');
    // The English name in the brackets counts the same way: "Hills" alone is only part of "Binghatti Hills".
    const latin = latinWords(fold(name).match(/\(([^)]*)\)/)?.[1] ?? '');
    if (latin.length >= 2 && /^[a-z0-9]+$/.test(q) && q !== latin[0] && latin.slice(1).includes(q)) return true;
    return key(q) !== key(words[0]!) && words.slice(1).some(w => key(w) === key(q));
}
const HANDOFF_REASONS = ['person_ask', 'complaint', 'negotiation', 'reservation', 'financing', 'on_site', 'multi_unit', 'broker', 'not_buying', 'other'] as const;
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({ name, description, input_schema: { type: 'object' as const, properties, required, additionalProperties: false } });
export const AGENT_TOOLS = [
    // v2: one search for projects and units (replaces search_projects, search_units and find_project).
    tool('search', 'Search the approved catalog; project_name (as written) or project_id keeps it to one project. Every unit condition holds on the SAME unit. Returns fitting projects with starting prices per type and bedrooms, the best units, and, when nothing fits, alternatives that each miss one condition. A sold or reserved unit_code returns unit_status with similar available units.',{ ...searchProperties, project_name: { type: 'string' } }),
    tool('get_project_facts', 'Approved customer knowledge and available units of one project.', { project_id: { type: 'string' } }, ['project_id']),
    tool('send_project', 'Stage one approved project and its fitting units.', { project_id: { type: 'string' }, resend_requested: { type: 'boolean' }, customer_evidence: { type: 'string' } }, ['project_id']),
    tool('send_units', 'Stage units this turn\'s search returned for this project.', { project_id: { type: 'string' }, unit_ids: { type: 'array', items: { type: 'string' } } }, ['project_id', 'unit_ids']),
    tool('check_unit_plans', 'Reviewed plan notes and which units have a floor plan image; reads no drawings.', { project_id: { type: 'string' } }, ['project_id']),
    tool('send_project_photos', 'Stage up to 4 of the project\'s own photos (project_media photo_count above 0).', { project_id: { type: 'string' }, resend_requested: { type: 'boolean' }, customer_evidence: { type: 'string' } }, ['project_id']),
    tool('send_unit_plan', 'Stage the floor plan image of up to 3 units this turn found (has_plan true).', { project_id: { type: 'string' }, unit_ids: { type: 'array', items: { type: 'string' } }, resend_requested: { type: 'boolean' }, customer_evidence: { type: 'string' } }, ['project_id', 'unit_ids']),
    tool('ask_rep', 'Ask this client\'s rep one focused question about a fact you lack.', { question: { type: 'string' }, project_id: { type: ['string', 'null'] } }, ['question']),
    tool('relay_rep_answer', 'Mark a colleague answer as passed on in this reply.', { answer_id: { type: 'string' } }, ['answer_id']),
    tool('change_visit', 'Ask the team to move or cancel one of the customer\'s booked appointments (my_appointments): a request, never say it is done.', { appointment_id: { type: 'string' }, change: { type: 'string', enum: ['reschedule', 'cancel'] }, at: { type: 'string' }, customer_evidence: { type: 'string' } }, ['appointment_id', 'change', 'customer_evidence']),
    tool('book_visit', 'Ask the team to confirm an agreed exact local date and time: a request, not a booking.', { project_id: { type: 'string' }, at: { type: 'string' }, customer_evidence: { type: 'string' } }, ['project_id', 'at', 'customer_evidence']),
    tool('record_visit', 'Record a visit the customer says happened, for review.', { project_id: { type: 'string' }, at: { type: 'string' }, customer_evidence: { type: 'string' } }, ['project_id', 'at', 'customer_evidence']),
    tool('propose_preferences', 'Propose changes to ONE known profile, for rep review.', { profile_id: { type: 'string' }, unit_code:{type:'string'}, changes: { type: 'object' }, customer_evidence: { type: 'string' } }, ['profile_id', 'changes', 'customer_evidence']),
    tool('handoff_to_rep', 'Hand the chat to a person for one of these reasons, quoting the customer. The server decides from the company settings.', { reason: { type: 'string', enum: [...HANDOFF_REASONS] }, note: { type: 'string' }, customer_evidence: { type: 'string' }, intent: { type: 'string', enum: ['rent'], description: 'not_buying only, when the company rents: the customer looks for a home to rent' } }, ['reason', 'note', 'customer_evidence']),
    // v2 tools (10 Dec): each ends in something real for the team, or a sent file.
    tool('similar_units', 'Closest AVAILABLE units to one that is sold, reserved or does not fit (unit_id or unit_code): same project first, then the same district or city. send_units may send them.', { project_id: { type: 'string' }, unit_id: { type: 'string' }, unit_code: { type: 'string' }, budget_max: { type: 'number' } }, ['project_id']),
    tool('send_brochure', 'Stage the project brochure PDF; without a file it returns the brochure link to write instead.', { project_id: { type: 'string' }, resend_requested: { type: 'boolean' }, customer_evidence: { type: 'string' } }, ['project_id']),
    tool('reserve_request', 'A reservation REQUEST to the sales team for an available unit this turn found.', { project_id: { type: 'string' }, unit_id: { type: 'string' }, customer_evidence: { type: 'string' } }, ['project_id', 'unit_id', 'customer_evidence']),
    tool('callback_request', 'A call task for the customer\'s rep at the local time they asked to be called.', { at: { type: 'string' }, note: { type: 'string' }, project_id: { type: ['string', 'null'] }, customer_evidence: { type: 'string' } }, ['at', 'note', 'customer_evidence']),
    tool('lead_status', 'Record how warm this lead is, for the rep: not_now pauses follow-ups until recontact_at (default 30 days), lost stops them.', { status: { type: 'string', enum: ['hot', 'warm', 'not_now', 'lost'] }, reason: { type: 'string' }, recontact_at: { type: 'string' }, customer_evidence: { type: 'string' } }, ['status', 'reason', 'customer_evidence']),
    tool('end_conversation', 'The customer asked to stop.', { reason: { type: 'string' } }, ['reason']),
    // v2: tools from the registry (registry.ts); a new workspace feature adds its entry there.
    ...REGISTRY_TOOLS,
];
/**
 * Prompt guidance per tool, joined into the prompt's tool-guidance part (prompt.ts toolGuidance) for
 * the tools a turn offers. Only tools whose use needs a rule beyond their description have a line;
 * the core rules keep the sentences that tie several tools together. Registry tools carry theirs
 * on the registry entry (guidance).
 */
const CORE_TOOL_GUIDANCE: Record<string, string> = {
    send_unit_plan: "A unit's plan (مخطط): search for the unit, then send_unit_plan for units with has_plan true; never describe the drawing.",
    similar_units: 'A sold, reserved or unfitting unit: similar_units, offer two or three; never say who has the taken unit.',
    send_brochure: 'A brochure (بروشور، كتيب): send_brochure; if it returns a link, write that link on its own line.',
    reserve_request: 'Wants to reserve a unit you found: reserve_request with their words; say the team has the request and will contact them to complete it. Never say it is reserved, held or confirmed; never take a payment.',
    callback_request: 'Asks to be called at a time (اتصل علي الساعة 8): callback_request with the exact local time; say the team will call then, time in 12-hour form («بيتصل عليك أحد من الفريق الساعة ٨ مساءً», "at 8 pm"), never who or to the minute, and carry on. Wants a person now, or not a bot: handoff_to_rep.',
    lead_status: 'Clearly shows how serious they are: lead_status once with their words: hot (visit or buy soon), warm, not_now or lost (bought elsewhere, not interested); never tell them the label. «مو الحين» or «بعد ٣ شهور» is not_now that same turn, recontact_at the local date they named, counted from today.',
    propose_preferences: 'A stated change of rooms, budget, area or type («غيرت رأيي، ابي ٤ غرف مو ٣»): propose_preferences that same turn (their words, the changed keys, active profile_id) and search with the new wish.',
};
export const TOOL_GUIDANCE: Readonly<Record<string, string>> = { ...CORE_TOOL_GUIDANCE, ...REGISTRY_GUIDANCE };
// Old search tools: still run (older plans and tests), but the model is offered only `search` (v2).
const LEGACY_TOOLS = [
    tool("search_projects", "", searchProperties),
    tool("find_project", "", { name: { type: "string" } }, ["name"]),
    tool("search_units", "", searchProperties, ["project_id"]),
];
function text(input: Record<string, unknown>, key: string, max = 1200): string {
    const v = input[key];
    if (typeof v !== 'string' || !v.trim() || v.length > max)
        throw new Error(`Invalid ${key}`);
    return v.trim();
}
/** A refusal the model can act on: its message says what to send instead. Never customer text. */
export class ToolHint extends Error {}
/**
 * The project's facts with the ranges of ALL its offered units, and the 30 cheapest (Stage 3 real-data test, 9 Dec):
 * the first 30 in stored order hid the top of the price range in big projects (shown 959,000–1,229,000; real top 2,069,000).
 */
export function projectFacts(ctx: AgentContext, p: AgentContext['projects'][number]) {
    const all = fittingUnits(ctx, { project_id: p.id }).matched;
    const range = (k: 'price' | 'area' | 'bedrooms') => { const v = all.map(u => u[k]).filter((n): n is number => typeof n === 'number'); return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null; };
    const cheapest = [...all].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)).slice(0, 30);
    const lang = ctx.language === 'en' ? 'en' : 'ar';
    const project = { ...p, handover: monthYear(p.handover, lang), ...(p.buildings ? { buildings: p.buildings.map(b => ({ ...b, handover_date: monthYear(b.handover_date, lang) })) } : {}) };
    return { project, available_units: all.length, ranges: { price: range('price'), area: range('area'), bedrooms: range('bedrooms') }, unit_types: [...new Set(all.map(u => u.type).filter(Boolean))], units: cheapest, ...(all.length > 30 ? { note: 'units lists the 30 cheapest; ranges cover all offered units; search to narrow' } : {}) };
}
// Models often wrap a quote in quotation marks; the customer never typed those (lab 9 Dec: 9 handovers lost).
const QUOTE_MARKS = /^[\s"'“”«»‘’„]+|[\s"'“”«»‘’„.…]+$/g;
export function quoteParts(e: string): string[] {
    return e.split(/\s+\/\s+/).map(q => q.replace(QUOTE_MARKS, '').trim()).filter(Boolean);
}
const VISIT_WORDS = /زيار|موعد|زور|معاين|visit|viewing|appointment/i;
const RESERVE_WORDS = /حجز|احجز|أحجز|نحجز|ابي اخذ|ابغى اخذ|أبغى آخذ|ابغاها|ابيها|اخذها|آخذها|عربون|reserve|reservation|book (?:it|this|the unit)|take it|i'?ll take/i;
const CALL_WORDS = /اتصل|اتصال|كلمني|كلموني|مكالم|تتصل|يتصل|رن علي|call|phone|ring/i;
/** A customer asking about financing itself, not only the monthly figure (matched on folded text). */
const FINANCING_WORDS = /سكني|مستفيد|تمويل|قرض|اهليه|اهلي|بنك|مصرف|دعم|mortgage|loan|financ|eligib|qualify|bank|sakani/;
const LEAD_STATUSES = ['hot', 'warm', 'not_now', 'lost'] as const;
/** How many of the latest messages may carry the visit the customer is agreeing to. */
const VISIT_CONTEXT = 6;
export class TurnTools {
    readonly actions: AgentAction[] = [];
    readonly facts: unknown[] = [];
    readonly relayedAnswers: string[] = [];
    private searches = new Map<string, SearchCriteria>();
    /** Similar available units offered in place of a sold or reserved one, per project: send_units may send them. */
    private similar = new Map<string, Set<string>>();
    private stopped = false;
    private readonly budgets: number[] = [];
    constructor(readonly ctx: AgentContext) { }
    isStopped() { return this.stopped; }
    /** Budgets already saved on the client's preference profiles. */
    savedBudgets(): number[] {
        return this.ctx.profiles.map(p => (p.preferences.budget as { max?: unknown } | null | undefined)?.max).filter((n): n is number => typeof n === 'number');
    }
    /** Budgets searched this turn. */
    turnBudgets(): number[] {
        return [...this.budgets];
    }
    /** Every budget stated in saved profiles or searched this turn. */
    statedBudgets(): number[] {
        return [...this.savedBudgets(), ...this.budgets];
    }
    /**
     * A person takes over. Questions and preference proposals survive, because a person
     * needs them; staged sends do not. task false closes the chat with nobody to act.
     */
    handover(reason: string, note: string, task = true, intent?: 'rent', words?: string): void {
        this.actions.splice(0, this.actions.length, ...this.actions.filter(a => a.kind === 'question' || a.kind === 'preferences' || a.kind === 'visit_request' || a.kind === 'reserve_request' || a.kind === 'callback_request' || a.kind === 'lead_status' || a.kind === 'financing'));
        this.actions.push({ kind: 'handoff', reason, note, ...(task ? {} : { task: false }), ...(intent ? { intent, ...(words ? { customer_words: words } : {}) } : {}) });
        this.stopped = true;
    }
    /** The estimate was given to a customer asking about financing itself: the rep follows up (once per turn). */
    private financingInterest(): void {
        if (this.actions.some(a => a.kind === 'financing'))
            return;
        const said = this.ctx.messages.slice(-VISIT_CONTEXT).filter(m => m.role === 'customer').reverse().find(m => FINANCING_WORDS.test(fold(m.text)));
        if (said)
            this.actions.push({ kind: 'financing', customer_evidence: said.text.slice(0, 500) });
    }
    private project(id: string) {
        const p = this.ctx.projects.find(p => p.id === id);
        if (!p)
            throw new Error('Project is outside the approved catalog');
        return p;
    }
    /** v2: the project card a person (not the assistant) already sent in this chat, if any. */
    private staffSent(projectId: string) {
        return this.ctx.staff_sent?.projects.find(x => x.project_id === projectId);
    }
    /** v2: true when staff files stand and the customer has not asked for them (no resend_requested with their words). */
    private staffBlocks(input: Record<string, unknown>) {
        if (input.resend_requested !== true)
            return true;
        this.evidence(input);
        return false;
    }
    /**
     * A unit code that is not offered (board step 4-6): say why, never who has it. Real customers asked for a
     * unit by its code that was reserved or sold; the search used to return nothing and the assistant could not
     * tell "not ours" from "taken". Gives up to 5 similar available units in the same project (same type and
     * bedrooms where known, closest area first).
     */
    private unitStatus(c: SearchCriteria) {
        const inProject = (projectId: string) => !c.project_id || c.project_id === projectId;
        const mine = (this.ctx.offers ?? []).find(o => sameUnitCode(o.unit_code, c.unit_code) && inProject(o.project_id));
        if (mine)
            return { code: mine.unit_code, project_id: mine.project_id, status: 'held_for_you' as const, next: 'This unit is held under this customer\'s own approved price offer: read project_offers and quote it exactly.' };
        const u = (this.ctx.unavailable_units ?? []).find(x => sameUnitCode(x.code, c.unit_code) && inProject(x.project_id) && this.ctx.projects.some(p => p.id === x.project_id));
        if (!u)
            return null;
        const shape: SearchCriteria = { project_id: u.project_id, ...(u.type ? { unit_type: u.type } : {}), ...(typeof u.bedrooms === 'number' ? { bedrooms: u.bedrooms } : {}) };
        let criteria = shape;
        let fit = fittingUnits(this.ctx, criteria).matched;
        if (!fit.length && u.type) {
            criteria = { project_id: u.project_id, unit_type: u.type };
            fit = fittingUnits(this.ctx, criteria).matched;
        }
        const gap = (x: { area: number | null }) => typeof u.area === 'number' && typeof x.area === 'number' ? Math.abs(x.area - u.area) : Infinity;
        const similar = [...fit].sort((a, b) => gap(a) - gap(b) || (a.price ?? Infinity) - (b.price ?? Infinity)).slice(0, 5);
        if (similar.length) {
            this.searches.set(u.project_id, criteria);
            this.similar.set(u.project_id, new Set(similar.map(s => s.id)));
        }
        return {
            code: u.code, project_id: u.project_id, status: u.status, available: false,
            similar_available: similar.map(s => ({ id: s.id, code: s.code, type: s.type, bedrooms: s.bedrooms, area: s.area, price: s.price, floor: s.floor })),
            next: similar.length
                ? `Unit ${u.code} is ${u.status === 'on_hold' ? 'not available now' : u.status}: say so plainly, never who has it or for how much, and offer these similar available units (send_units may send them).`
                : `Unit ${u.code} is ${u.status === 'on_hold' ? 'not available now' : u.status} and no similar unit is offered in this project: say so, and offer to search other projects.`,
        };
    }
    /**
     * The closest available units to a reference unit (v2 tools, 10 Dec): the catalogue's own shape match, as
     * unitStatus does (same type, same bedrooms, nearest area, then price), same project first, then other approved
     * projects in the same district, then the same city. Never the reference unit itself; sent with send_units.
     */
    private similarUnits(projectId: string, input: Record<string, unknown>) {
        const id = typeof input.unit_id === 'string' ? input.unit_id.trim() : '';
        const code = typeof input.unit_code === 'string' ? input.unit_code.trim() : '';
        if (!id && !code)
            throw new ToolHint('Give unit_id or unit_code of the unit to compare with');
        const avail = this.ctx.units.find(u => u.project_id === projectId && (id ? u.id === id : sameUnitCode(u.code, code)));
        const taken = avail ? null : (this.ctx.unavailable_units ?? []).find(u => u.project_id === projectId && !!code && sameUnitCode(u.code, code));
        const ref = avail ?? taken;
        if (!ref)
            throw new ToolHint('That unit is not in this project: search for it first');
        const budget = typeof input.budget_max === 'number' && input.budget_max > 0 ? input.budget_max : null;
        const home = this.project(projectId);
        const place = (pid: string) => {
            if (pid === projectId) return 0;
            const q = this.ctx.projects.find(p => p.id === pid);
            if (!q) return 9;
            if (home.district && q.district && fold(q.district) === fold(home.district)) return 1;
            if (home.city && q.city && fold(q.city) === fold(home.city)) return 2;
            return 9;
        };
        const refPrice = avail?.price ?? null;
        const pool = this.ctx.units.filter(u => u.id !== avail?.id && (!ref.code || !sameUnitCode(u.code, ref.code) || u.project_id !== projectId)
            && place(u.project_id) < 9 && (!ref.type || !u.type || fold(u.type) === fold(ref.type)) && (budget === null || (u.price ?? Infinity) <= budget));
        // Same bedrooms before anything; then this project, the same district, the same city; then nearest area and price.
        const tier = (u: { project_id: string; bedrooms: number | null }) => (typeof ref.bedrooms === 'number' && u.bedrooms !== ref.bedrooms ? 10 : 0) + place(u.project_id);
        const gap = (u: { area: number | null; price: number | null }) =>
            (typeof ref.area === 'number' && typeof u.area === 'number' ? Math.abs(u.area - ref.area) : 500)
            + (refPrice && u.price ? Math.abs(u.price - refPrice) / 10_000 : 0);
        const best = [...pool].sort((a, b) => tier(a) - tier(b) || gap(a) - gap(b)).slice(0, 5);
        for (const u of best) {
            const set = this.similar.get(u.project_id) ?? new Set<string>();
            set.add(u.id);
            this.similar.set(u.project_id, set);
            if (!this.searches.has(u.project_id))
                this.searches.set(u.project_id, { project_id: u.project_id, ...(ref.type ? { unit_type: ref.type } : {}) });
        }
        return {
            reference: { code: ref.code, project_id: projectId, status: avail ? 'available' : taken!.status, type: ref.type, bedrooms: ref.bedrooms, area: ref.area },
            similar_available: best.map(u => ({ id: u.id, project_id: u.project_id, project: this.ctx.projects.find(p => p.id === u.project_id)?.name ?? null, same_project: u.project_id === projectId, code: u.code, type: u.type, bedrooms: u.bedrooms, area: u.area, price: u.price, floor: u.floor })),
            next: best.length ? 'Offer two or three of these; send_units may send them (one project per turn).' : 'No similar available unit: say so, and offer a wider search.',
        };
    }
    private evidence(input: Record<string, unknown>) {
        const e = text(input, 'customer_evidence');
        // One exact quote, or several from different messages joined by " / ".
        const quotes = quoteParts(e);
        if (!quotes.length || !quotes.every(q => this.ctx.messages.some(m => m.role === 'customer' && m.text.includes(q))))
            throw new ToolHint('customer_evidence must copy the customer\'s own words exactly, without quotation marks: one message, or several joined by " / "');
        return quotes.join(' / ');
    }
    /** An exact local visit time in the company's visit time zone (rules), Riyadh unless it chose another. */
    private visitTime(at: string): string {
        const zone = visitTimezone(this.ctx.rules);
        const local = offsetText(zone.offset_minutes);
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00[+-]\d{2}:\d{2}$/.test(at) || !at.endsWith(local) || !Number.isFinite(Date.parse(at)))
            throw new ToolHint(`Exact local date/time required: at must be the agreed local time written as YYYY-MM-DDTHH:MM:00${local}, never UTC or another offset`);
        if (new Date(Date.parse(at) + zone.offset_minutes * 60 * 1000).toISOString().slice(0, 19) !== at.slice(0, 19))
            throw new ToolHint('Invalid calendar date');
        return at;
    }

    async execute(name: string, input: Record<string, unknown>): Promise<unknown> {
        const schema = AGENT_TOOLS.find(t => t.name === name) ?? LEGACY_TOOLS.find(t => t.name === name);
        if (!schema)
            throw new Error('Unsupported tool');
        if (Object.keys(input).some(k => !(k in schema.input_schema.properties)))
            throw new Error('Unsupported tool input');
        if (this.stopped)
            throw new Error('Conversation handed off or stopped');
        const reader = registryTool(name);
        if (reader) {
            try {
                const result = reader.run(this.ctx, input);
                this.facts.push(result);
                if (name === 'financing_estimate')
                    this.financingInterest();
                return result;
            }
            catch (error) {
                if (error instanceof RegistryHint)
                    throw new ToolHint(error.message);
                throw error;
            }
        }
        if (name === 'search') {
            const input2 = { ...input };
            let confirmName: string | null = null;
            if (typeof input2.project_name === 'string') {
                const q = text(input2, 'project_name', 160);
                delete input2.project_name;
                const found = matchProjects(q, this.ctx.projects);
                if (!found.length)
                    throw new ToolHint(`No approved project is named "${q}". Search without project_name, or say this is not one of the company's projects.`);
                if (found.length > 1 && !input2.project_id) {
                    const result = { ambiguous: true, matches: found.map(p => ({ id: p.id, name: p.name })) };
                    this.facts.push(result);
                    return result;
                }
                // Replay C048 #9: «مشروع الرمز» meant the developer Al-Ramz (project Raya Al-Nakheel), and one word
                // of «ربوة الرمز» matched. A one-word name that is only a later word of a longer project name may be a
                // developer or another project: the model asks which one before pitching.
                if (found.length === 1 && !input2.project_id && partialName(q, found[0]!.name))
                    confirmName = found[0]!.name;
                input2.project_id ??= found[0]!.id;
            }
            const c = profileCriteria(this.ctx, validateCriteria(input2));
            if (c.project_id)
                this.project(c.project_id);
            if (typeof c.budget_max === 'number')
                this.budgets.push(c.budget_max);
            const result = searchCatalog(this.ctx, c);
            for (const p of result.projects)
                this.searches.set(p.id, { ...c, project_id: p.id });
            const units = fittingUnits(this.ctx, c).matched.filter(u => result.projects.some(p => p.id === u.project_id));
            const unitStatus = c.unit_code && !units.length ? this.unitStatus(c) : null;
            const visible = {
                ...(confirmName ? { confirm_name: { project: confirmName, why: 'The customer wrote only part of this name; it may be the developer or another project. Ask whether they mean this project before describing it.' } } : {}),
                ...(unitStatus ? { unit_status: unitStatus } : {}),
                ...(result.zone ? { zone: result.zone } : {}),
                total_projects: result.total,
                projects: result.projects.slice(0, 6).map(p => ({ id: p.id, name: p.name, city: p.city, district: p.district, readiness: p.readiness, handover: monthYear(p.handover, this.ctx.language), fit: p.fit })),
                total_units: units.length,
                units: units.slice(0, 8).map(u => ({ id: u.id, project_id: u.project_id, code: u.code, type: u.type, bedrooms: u.bedrooms, area: u.area, price: u.price, floor: u.floor, ...(u.has_plan ? { has_plan: true } : {}), ...(u.view ? { view: u.view } : {}), ...(u.facing ? { facing: u.facing } : {}) })),
                unknown_features: result.unknown_features, alternatives: result.alternatives, facets: result.facets,
            };
            this.facts.push(visible);
            return visible;
        }
        // Old names, kept so saved plans and older tests still run; the model is offered only `search`.
        if (name === 'search_projects' || name === 'search_units') {
            const c = profileCriteria(this.ctx, validateCriteria(input));
            if (c.project_id)
                this.project(c.project_id);
            if (name === 'search_units' && !c.project_id)
                throw new Error('Project required');
            if (typeof c.budget_max === 'number')
                this.budgets.push(c.budget_max);
            const result = name === 'search_projects' ? searchCatalog(this.ctx, c) : fittingUnits(this.ctx, c);
            const ids = name === 'search_projects' ? searchCatalog(this.ctx, c).projects.map(p => p.id) : [c.project_id!];
            for (const id of ids)
                this.searches.set(id, { ...c, project_id: id });
            const visible=name==='search_projects'?{...result,projects:(result as ReturnType<typeof searchCatalog>).projects.slice(0,6).map(p=>({id:p.id,name:p.name,city:p.city,district:p.district,readiness:p.readiness,handover:p.handover,revision:p.revision,fit:p.fit}))}:{...result,total:(result as ReturnType<typeof fittingUnits>).matched.length,matched:(result as ReturnType<typeof fittingUnits>).matched.slice(0,30)};
            this.facts.push(visible);
            return visible;
        }
        if (name === 'find_project') {
            const q = text(input, 'name', 160);
            const found = matchProjects(q, this.ctx.projects);
            const result = { matches: found.map(p => ({ id: p.id, name: p.name })), ambiguous: found.length > 1 };
            this.facts.push(result);
            return result;
        }
        if (name === 'get_project_facts' || name === 'check_unit_plans') {
            const p = this.project(text(input, 'project_id', 80));
            const result = name === 'check_unit_plans' ? { project_id: p.id, verified_plan_notes: p.knowledge.verified_plan_notes ?? null, status: p.knowledge.verified_plan_notes ? 'reviewed_notes_only' : 'unknown', units_with_plan_image: this.ctx.units.filter(u => u.project_id === p.id && u.has_plan).length } : projectFacts(this.ctx, p);
            this.facts.push(result);
            return result;
        }
        if (name === 'send_project_photos') {
            const p = this.project(text(input, 'project_id', 80));
            if (!(Number(p.media?.photo_count) > 0))
                throw new ToolHint('This project has no saved photos: say so, and offer project_material or ask_rep.');
            const staffPhotos = this.staffSent(p.id);
            if (staffPhotos && staffPhotos.photos > 0 && this.staffBlocks(input))
                return { status: 'already_shared', by: 'staff', project_id: p.id, photos: staffPhotos.photos, at: staffPhotos.at };
            if (!this.actions.some(a => a.kind === 'project_photos' && a.project_id === p.id))
                this.actions.push({ kind: 'project_photos', project_id: p.id, revisions: { [p.id]: p.revision } });
            return { status: 'staged', photos: Math.min(4, Number(p.media!.photo_count)), delivery_confirmed: false };
        }
        if (name === 'send_unit_plan') {
            const p = this.project(text(input, 'project_id', 80));
            const ids = Array.isArray(input.unit_ids) ? [...new Set(input.unit_ids)] : [];
            if (!ids.length || ids.length > 3 || ids.some(id => typeof id !== 'string'))
                throw new ToolHint('unit_ids: 1 to 3 unit ids found by this turn search or project facts');
            const staffFiles = this.staffSent(p.id);
            if (staffFiles && staffFiles.photos + staffFiles.documents > 0 && this.staffBlocks(input))
                return { status: 'already_shared', by: 'staff', project_id: p.id, photos: staffFiles.photos, documents: staffFiles.documents, at: staffFiles.at };
            const seen = JSON.stringify(this.facts);
            const staged: string[] = [];
            for (const id of ids as string[]) {
                const u = this.ctx.units.find(x => x.id === id && x.project_id === p.id);
                if (!u || !seen.includes(id))
                    throw new ToolHint(`Unit ${id} was not found by this turn's search in this project: search first.`);
                if (!u.has_plan)
                    throw new ToolHint(`Unit ${u.code ?? id} has no floor plan file: say so, and offer what check_unit_plans has or ask_rep.`);
                if (this.actions.some(a => a.kind === 'unit_plan' && a.unit_id === id))
                    continue;
                this.actions.push({ kind: 'unit_plan', project_id: p.id, unit_id: id, revisions: { [p.id]: p.revision, [id]: u.revision } });
                staged.push(u.code ?? id);
            }
            return { status: 'staged', plans_for: staged, delivery_confirmed: false };
        }
        if (name === 'send_project' || name === 'send_units') {
            const p = this.project(text(input, 'project_id', 80));
            if (this.actions.some(a => a.kind === 'project'))
                throw new Error('One project package per turn');
            // v2: a project a person already sent in this chat counts as sent, like the assistant's own.
            const byStaff = this.ctx.sent_projects.includes(p.id) ? undefined : this.staffSent(p.id);
            const shared = this.ctx.sent_projects.includes(p.id) || !!byStaff;
            if (name === 'send_project' && shared && input.resend_requested !== true)
                return { status: 'already_shared', project_id: p.id, ...(byStaff ? { by: 'staff', at: byStaff.at } : {}) };
            if (name === 'send_project' && shared && input.resend_requested === true) {
                const evidence = this.evidence(input);
                if (!/أعد|اعد|مرة ثانية|مره ثانيه|resend|again/i.test(evidence))
                    throw new Error('Explicit resend request required');
            }
            const criteria = this.searches.get(p.id);
            if (!criteria && name === 'send_units')
                throw new Error('Search the units first');
            const fit = fittingUnits(this.ctx, criteria ?? { project_id: p.id });
            if (fit.unknown_features.length || (criteria && !fit.matched.length))
                throw new Error('No unit satisfies this search; clarify or ask the rep');
            let ids: string[] = [];
            if (name === 'send_units') {
                if (!Array.isArray(input.unit_ids) || !input.unit_ids.length || input.unit_ids.length > 30 || input.unit_ids.some(id => typeof id !== 'string' || !(fit.matched.slice(0,30).some(u => u.id === id) || (this.similar.get(p.id)?.has(id) && this.ctx.units.some(u => u.id === id && u.project_id === p.id)))))
                    throw new Error('Units must match the approved project and current search');
                ids = [...new Set(input.unit_ids as string[])];
            }
            else if (criteria)
                ids = fit.matched.slice(0, 3).map(u => u.id);
            this.actions.push({ kind: 'project', project_id: p.id, unit_ids: ids, revisions: Object.fromEntries([[p.id, p.revision], ...this.ctx.units.filter(u => ids.includes(u.id)).map(u => [u.id, u.revision])]) });
            return { status: 'staged', project_id: p.id, unit_ids: ids, delivery_confirmed: false };
        }
        if (name === 'ask_rep') {
            const question = text(input, 'question');
            const project = input.project_id == null ? null : this.project(text(input, 'project_id', 80)).id;
            if (this.ctx.pending_questions.some(q => fold(q) === fold(question)) || this.actions.some(a => a.kind === 'question' && fold(a.question) === fold(question)))
                return { status: 'already_pending' };
            this.actions.push({ kind: 'question', question, project_id: project });
            return { status: 'staged' };
        }
        if (name === 'relay_rep_answer') {
            const id = text(input, 'answer_id', 80);
            const a = this.ctx.colleague_answers.find(a => a.id === id);
            if (!a)
                throw new Error('Unknown colleague answer');
            if (!this.relayedAnswers.includes(id))
                this.relayedAnswers.push(id);
            this.facts.push(a);
            return { answer: a.answer, question: a.question, consumed: false };
        }
        if (name === 'change_visit') {
            const evidence = this.evidence(input);
            const appt = (this.ctx.appointments ?? []).find(a => a.id === text(input, 'appointment_id', 80));
            if (!appt)
                throw new ToolHint('appointment_id must be one of my_appointments');
            const change = input.change === 'cancel' ? 'cancel' : input.change === 'reschedule' ? 'reschedule' : null;
            if (!change)
                throw new ToolHint('change: reschedule or cancel');
            const at = change === 'cancel' ? appt.at : this.visitTime(text(input, 'at', 40));
            if (change === 'reschedule' && Date.parse(at) <= Date.parse(this.ctx.now))
                throw new ToolHint('Invalid visit date: a new time must be in the future');
            if (this.actions.some(a => a.kind === 'visit_request' && a.appointment_id === appt.id))
                return { status: 'request_only', confirmed: false };
            const project = appt.project_id && this.ctx.projects.some(x => x.id === appt.project_id) ? appt.project_id : null;
            this.actions.push({ kind: 'visit_request', project_id: project, at, customer_evidence: evidence, appointment_id: appt.id, change });
            return { status: 'request_only', confirmed: false, change, next: 'Tell the customer the team will confirm the change; the appointment stays as it is until they do.' };
        }
        if (name === 'book_visit' || name === 'record_visit') {
            const p = this.project(text(input, 'project_id', 80));
            const evidence = this.evidence(input);
            const at = this.visitTime(text(input, 'at', 40));
            // The visit may be what the conversation is about rather than in the quoted words: the customer
            // answers "tomorrow at 5" to the assistant's own "which day suits you for the visit?". A visit the customer
            // reports as done needs no earlier visit talk (scenario lab, 10 Dec: «زرت مشروع X أمس الساعة ٦» was refused):
            // it is their own quoted words, it must be in the past, and it only becomes a review item and a task.
            const recent = this.ctx.messages.slice(-VISIT_CONTEXT);
            if (name === 'book_visit' && !VISIT_WORDS.test(evidence) && !recent.some(m => (m.role === 'customer' || m.role === 'agent') && VISIT_WORDS.test(m.text)))
                throw new ToolHint('Visit intent required: the customer has not asked for a visit in this conversation');
            if ((name === 'book_visit' && Date.parse(at) <= Date.parse(this.ctx.now)) || (name === 'record_visit' && Date.parse(at) > Date.parse(this.ctx.now)))
                throw new ToolHint(name === 'book_visit' ? 'Invalid visit date: a requested visit must be in the future' : 'Invalid visit date: a reported visit must be in the past');
            if (name === 'record_visit') {
                this.actions.push({ kind: 'visit_report', project_id: p.id, at, customer_evidence: evidence });
                return { status: 'review_required', confirmed: false };
            }
            // The customer picks the time (live test 11 Dec: a bare «نعم» after three offered times booked one of them).
            const lastAgent = [...this.ctx.messages].reverse().find(m => m.role === 'agent')?.text ?? null;
            const choice = customerChoseVisit({ at, offsetMinutes: visitTimezone(this.ctx.rules).offset_minutes, now: this.ctx.now, customerWords: evidence, lastAgentText: lastAgent });
            if (!choice.ok)
                throw new ToolHint(choice.reason === 'other_hour'
                    ? 'The customer named another hour: book_visit only with the time they asked for, or offer visit_times for that day.'
                    : 'The customer has not chosen this time: offer two or three visit_times in one short line and wait; book_visit only with the day and time the customer picks (a plain yes counts only when your last message proposed exactly that one time).');
            // One open visit request per project: a new time updates the customer's own open request (live test 11 Dec).
            const open = (this.ctx.visit_requests ?? []).find(r => r.project_id === p.id);
            if (open && Date.parse(open.at) === Date.parse(at))
                return { status: 'already_requested', confirmed: false, at, next: 'This exact time is already with the team: say they will confirm it; do not request it again.' };
            if (this.actions.some(a => a.kind === 'visit_request' && !a.appointment_id && a.project_id === p.id))
                throw new ToolHint('One visit request per project per reply: this turn already requested a time for this project.');
            this.actions.push({ kind: 'visit_request', project_id: p.id, at, customer_evidence: evidence, ...(open ? { replaces: open.id } : {}) });
            return open
                ? { status: 'request_updated', confirmed: false, previous_at: open.at, at, next: 'Tell the customer you asked the team to move their visit request to the new time; it is still a request the team confirms.' }
                : { status: 'request_only', confirmed: false };
        }
        if (name === 'propose_preferences') {
            const id = text(input, 'profile_id', 80);
            if (!this.ctx.profiles.some(p => p.id === id))
                throw new Error('Unknown profile');
            const evidence = this.evidence(input);
            const changes = input.changes;
            if (!changes || typeof changes !== 'object' || Array.isArray(changes) || JSON.stringify(changes).length > 3000 || Object.keys(changes).some(k => !['preferred_unit_type', 'budget', 'preferred_area', 'preferred_bedrooms', 'purchase_objective', 'preferred_readiness', 'preferred_amenities', 'main_project_id'].includes(k)))
                throw new Error('Unsupported preference change');
            const d = changes as Record<string, unknown>;
            if (d.main_project_id)
                this.project(String(d.main_project_id));
            this.actions.push({ kind: 'preferences', profile_id: id, changes: d, customer_evidence: evidence });
            return { status: 'review_required', client_changed: false };
        }
        if (name === 'handoff_to_rep') {
            const settings = this.ctx.settings ?? DEFAULT_ASSISTANT_SETTINGS;
            const reason = text(input, 'reason', 160);
            const note = text(input, 'note');
            const evidence = text(input, 'customer_evidence');
            const customerMessages = this.ctx.messages.filter(m => m.role === 'customer').map(m => m.text);
            const parts = quoteParts(evidence);
            if (!parts.length || !parts.every(q => customerSaidIt(q, customerMessages)))
                throw new ToolHint('customer_evidence must copy the customer\'s own words exactly, without quotation marks: one message, or several joined by " / ". Call handoff_to_rep again with the exact words.');
            if (reason === 'broker') {
                if (settings.broker_policy === 'answer')
                    return { status: 'stays_with_you', why: 'Brokers are answered like customers.' };
                this.handover('broker', note, settings.broker_policy === 'handover');
                return { status: 'staged', human_required: settings.broker_policy === 'handover' };
            }
            if (reason === 'not_buying') {
                // Replay C053 #6: an investor asking about renting out after buying was refused. Someone who buys to
                // invest, rent out or resell is a buyer.
                const recent = customerMessages.slice(-4).join(' \n ');
                if (buyerTalk(recent))
                    throw new ToolHint('This customer talks about buying or investing in a home: they are a buyer, not not_buying. Answer them as a customer.');
                // Replay of 100 real chats (9 Dec): job seekers, vendors and partners got the same refusal 71 times in
                // 10 chats while nobody on the team was told. The chat now goes to a person as a task (the team
                // decides who answers it), and the brain sends one fixed line, once.
                // Shared unit (owner, 15 Dec 2026, docs/shared-unit.md Inquiries): in a company that rents, someone looking
                // for a home to rent goes to Property Management «التأجير والعقود» (runtime.ts). The model says so (it
                // tells a renter from a tenant or a landlord); the customer's own words must say it too.
                const renting = this.ctx.renting === true && input.intent === 'rent' && renterTalk(recent);
                this.handover('not_buying', note, true, renting ? 'rent' : undefined, renting ? evidence : undefined);
                return { status: 'staged', human_required: true, reply: 'The server sends one fixed short line; your reply is not used.' };
            }
            if (reason !== 'other') {
                const decision = decideHandover({ reading: { trigger: reason as HandoverTrigger, quote: parts[0] ?? null }, settings, customerMessages, resumedAt: this.ctx.resumed_at, now: new Date(this.ctx.now) });
                if (!decision.handOver)
                    return { status: 'stays_with_you', why: 'The company keeps this with the assistant. Answer from approved facts or ask_rep.' };
            }
            this.handover(reason, note);
            return { status: 'staged', human_required: true };
        }
        if (name === 'similar_units') {
            const p = this.project(text(input, 'project_id', 80));
            const result = this.similarUnits(p.id, input);
            this.facts.push(result);
            return result;
        }
        if (name === 'send_brochure') {
            const p = this.project(text(input, 'project_id', 80));
            const link = typeof p.media?.brochure_link === 'string' && /^https?:\/\//i.test(p.media.brochure_link) ? p.media.brochure_link : null;
            if (!p.media?.brochure_file) {
                if (!link)
                    throw new ToolHint('This project has no brochure file or link: say so, and offer project_material or ask_rep.');
                const result = { status: 'link_only', project_id: p.id, brochure_link: link, next: 'No brochure file to send: write this link on its own line, exactly as given.' };
                this.facts.push(result);
                return result;
            }
            const staffFiles = this.staffSent(p.id);
            if (staffFiles && staffFiles.documents > 0 && this.staffBlocks(input))
                return { status: 'already_shared', by: 'staff', project_id: p.id, documents: staffFiles.documents, at: staffFiles.at };
            if (!this.actions.some(a => a.kind === 'brochure' && a.project_id === p.id))
                this.actions.push({ kind: 'brochure', project_id: p.id, revisions: { [p.id]: p.revision } });
            return { status: 'staged', project_id: p.id, file: 'brochure_pdf', delivery_confirmed: false };
        }
        if (name === 'reserve_request') {
            const p = this.project(text(input, 'project_id', 80));
            const evidence = this.evidence(input);
            const id = text(input, 'unit_id', 80);
            const u = this.ctx.units.find(x => x.id === id && x.project_id === p.id);
            const offer = (this.ctx.offers ?? []).find(o => o.unit_id === id && o.project_id === p.id);
            if (!(u && JSON.stringify(this.facts).includes(id)) && !offer)
                throw new ToolHint(`Unit ${id} was not found by this turn's search in this project: search first (only an available unit, or one held under this customer's own offer).`);
            const recent = this.ctx.messages.slice(-VISIT_CONTEXT).filter(m => m.role === 'customer').map(m => m.text);
            if (!RESERVE_WORDS.test(evidence) && !recent.some(t => RESERVE_WORDS.test(t)))
                throw new ToolHint('Reservation intent required: the customer has not asked to reserve or take a unit');
            if (this.actions.some(a => a.kind === 'reserve_request' && a.unit_id === id))
                return { status: 'request_only', reserved: false };
            this.actions.push({ kind: 'reserve_request', project_id: p.id, unit_id: id, revisions: { [p.id]: p.revision, ...(u ? { [id]: u.revision } : {}) }, customer_evidence: evidence });
            // The company's hand-over rules decide whether a person takes the chat from here (reason reservation).
            const settings = this.ctx.settings ?? DEFAULT_ASSISTANT_SETTINGS;
            const customerMessages = this.ctx.messages.filter(m => m.role === 'customer').map(m => m.text);
            const decision = decideHandover({ reading: { trigger: 'reservation', quote: quoteParts(evidence)[0] ?? null }, settings, customerMessages, resumedAt: this.ctx.resumed_at, now: new Date(this.ctx.now) });
            if (decision.handOver)
                this.handover('reservation', `Reservation request for unit ${u?.code ?? offer?.unit_code ?? id}`);
            return { status: 'request_only', reserved: false, unit: u?.code ?? offer?.unit_code ?? id, human_required: decision.handOver, next: 'Say you passed the reservation request to the team, who will contact them to complete it. Never say the unit is reserved, held or confirmed.' };
        }
        if (name === 'callback_request') {
            const evidence = this.evidence(input);
            const at = this.visitTime(text(input, 'at', 40));
            const ms = Date.parse(at) - Date.parse(this.ctx.now);
            if (ms <= 0 || ms > 31 * 86_400_000)
                throw new ToolHint('Invalid call time: it must be in the next 31 days');
            const recent = this.ctx.messages.slice(-VISIT_CONTEXT).filter(m => m.role === 'customer').map(m => m.text);
            if (!CALL_WORDS.test(evidence) && !recent.some(t => CALL_WORDS.test(t)))
                throw new ToolHint('Call request required: the customer has not asked to be called');
            const project = input.project_id == null ? null : this.project(text(input, 'project_id', 80)).id;
            if (this.actions.some(a => a.kind === 'callback_request'))
                return { status: 'request_only', confirmed: false };
            this.actions.push({ kind: 'callback_request', project_id: project, at, note: text(input, 'note', 500), customer_evidence: evidence });
            return { status: 'request_only', confirmed: false, at, next: 'Say the team will call them around that time. Never name who will call or promise the exact minute.' };
        }
        if (name === 'lead_status') {
            const evidence = this.evidence(input);
            const status = LEAD_STATUSES.find(x => x === input.status);
            if (!status)
                throw new ToolHint('status: hot, warm, not_now or lost');
            let recontact: string | undefined;
            if (input.recontact_at !== undefined) {
                recontact = text(input, 'recontact_at', 10);
                const local = new Date(Date.parse(this.ctx.now) + visitTimezone(this.ctx.rules).offset_minutes * 60_000).toISOString().slice(0, 10);
                const days = (Date.parse(`${recontact}T00:00:00Z`) - Date.parse(`${local}T00:00:00Z`)) / 86_400_000;
                if (status !== 'not_now' || !/^\d{4}-\d{2}-\d{2}$/.test(recontact) || !(days >= 1 && days <= 365))
                    throw new ToolHint('recontact_at: only with not_now, a local date YYYY-MM-DD from tomorrow to a year ahead');
            }
            this.actions.splice(0, this.actions.length, ...this.actions.filter(a => a.kind !== 'lead_status'));
            this.actions.push({ kind: 'lead_status', status, reason: text(input, 'reason', 500), customer_evidence: evidence, ...(recontact ? { recontact_at: recontact } : {}) });
            return { status: 'review_required', client_changed: false, followups: status === 'lost' ? 'stopped' : status === 'not_now' ? `paused; the team comes back ${recontact ?? 'in about 30 days'}` : 'unchanged', next: 'Never tell the customer this label.' };
        }
        if (name === 'end_conversation') {
            this.actions.splice(0);
            this.actions.push({ kind: 'stop', reason: text(input, 'reason', 160) });
            this.stopped = true;
            return { status: 'stopped', crm_history_preserved: true };
        }
        throw new Error('Unsupported tool');
    }
}
