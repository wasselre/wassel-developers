import type { AgentAction, AgentContext, SearchCriteria } from '../../../src/lib/whatsappAgent/types.js';
import { fittingUnits, fold, projectNameMatches, searchCatalog, validateCriteria, profileCriteria } from './catalog.js';
import { customerSaidIt, decideHandover } from './handover.js';
import { DEFAULT_ASSISTANT_SETTINGS, type HandoverTrigger } from '../../../src/lib/whatsappAgent/settings.js';
import { offsetText, visitTimezone } from '../../../src/lib/whatsappAgent/rules.js';
const searchProperties = {
    project_id: { type: 'string' }, city: { type: 'string' }, district: { type: 'string' }, readiness: { type: 'string' },
    unit_type: { type: 'string' }, bedrooms: { type: 'number' }, budget_max: { type: 'number' }, area_min: { type: 'number' }, area_max: { type: 'number' },
    floor: { type: 'string' }, floor_min: { type: 'number' }, floor_max: { type: 'number' }, features: { type: 'array', items: { type: 'string' } }, profile_id: { type: 'string' }, unit_code:{type:'string'},
};
const HANDOFF_REASONS = ['person_ask', 'complaint', 'negotiation', 'reservation', 'financing', 'on_site', 'multi_unit', 'broker', 'not_buying', 'other'] as const;
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({ name, description, input_schema: { type: 'object' as const, properties, required, additionalProperties: false } });
export const AGENT_TOOLS = [
    tool('search_projects', 'Search only approved company projects with exact unit-level filters and facets. When nothing fits, returns alternatives that each miss one condition.', searchProperties),
    tool('find_project', 'Resolve a customer name inside the approved catalog; ambiguity returns multiple names.', { name: { type: 'string' } }, ['name']),
    tool('get_project_facts', 'Current approved customer knowledge and available units, never internal records.', { project_id: { type: 'string' } }, ['project_id']),
    tool('search_units', 'Available units in an approved project; all conditions must hold on the same unit.', searchProperties, ['project_id']),
    tool('send_project', 'Stage one approved project and fitting units. Does not prove delivery.', { project_id: { type: 'string' }, resend_requested: { type: 'boolean' }, customer_evidence: { type: 'string' } }, ['project_id']),
    tool('send_units', 'Stage only units returned by this turn search_units for this project.', { project_id: { type: 'string' }, unit_ids: { type: 'array', items: { type: 'string' } } }, ['project_id', 'unit_ids']),
    tool('check_unit_plans', 'Only manager-reviewed verified plan notes. No image reading or inferred features.', { project_id: { type: 'string' } }, ['project_id']),
    tool('ask_rep', 'Ask this client\'s rep a focused question once. Do not guess unknown facts.', { question: { type: 'string' }, project_id: { type: ['string', 'null'] } }, ['question']),
    tool('relay_rep_answer', 'Mark a supplied colleague answer as used in the final reply. It is consumed only after actual delivery.', { answer_id: { type: 'string' } }, ['answer_id']),
    tool('book_visit', 'Request confirmation of an agreed exact date/time, NOT a confirmed booking.', { project_id: { type: 'string' }, at: { type: 'string' }, customer_evidence: { type: 'string' } }, ['project_id', 'at', 'customer_evidence']),
    tool('record_visit', 'Review item for a customer-reported visit; no stage changes.', { project_id: { type: 'string' }, at: { type: 'string' }, customer_evidence: { type: 'string' } }, ['project_id', 'at', 'customer_evidence']),
    tool('propose_preferences', 'Evidence-backed changes for ONE known profile, for rep review.', { profile_id: { type: 'string' }, unit_code:{type:'string'}, changes: { type: 'object' }, customer_evidence: { type: 'string' } }, ['profile_id', 'changes', 'customer_evidence']),
    tool('handoff_to_rep', 'A reason on the list below. Quote the customer in customer_evidence. The server decides from the company settings; when it hands over, autonomous replies stop.', { reason: { type: 'string', enum: [...HANDOFF_REASONS] }, note: { type: 'string' }, customer_evidence: { type: 'string' } }, ['reason', 'note', 'customer_evidence']),
    tool('end_conversation', 'Stop requested by customer; preserve CRM history and deals.', { reason: { type: 'string' } }, ['reason']),
];
function text(input: Record<string, unknown>, key: string, max = 1200): string {
    const v = input[key];
    if (typeof v !== 'string' || !v.trim() || v.length > max)
        throw new Error(`Invalid ${key}`);
    return v.trim();
}
/** A refusal the model can act on: its message says what to send instead. Never customer text. */
export class ToolHint extends Error {}
const VISIT_WORDS = /زيار|موعد|زور|معاين|visit|viewing|appointment/i;
/** How many of the latest messages may carry the visit the customer is agreeing to. */
const VISIT_CONTEXT = 6;
export class TurnTools {
    readonly actions: AgentAction[] = [];
    readonly facts: unknown[] = [];
    readonly relayedAnswers: string[] = [];
    private searches = new Map<string, SearchCriteria>();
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
    handover(reason: string, note: string, task = true): void {
        this.actions.splice(0, this.actions.length, ...this.actions.filter(a => a.kind === 'question' || a.kind === 'preferences' || a.kind === 'visit_request'));
        this.actions.push({ kind: 'handoff', reason, note, ...(task ? {} : { task: false }) });
        this.stopped = true;
    }
    private project(id: string) {
        const p = this.ctx.projects.find(p => p.id === id);
        if (!p)
            throw new Error('Project is outside the approved catalog');
        return p;
    }
    private evidence(input: Record<string, unknown>) {
        const e = text(input, 'customer_evidence');
        // One exact quote, or several from different messages joined by " / ".
        const quotes = e.split(/\s+\/\s+/).map(q => q.trim()).filter(Boolean);
        if (!quotes.length || !quotes.every(q => this.ctx.messages.some(m => m.role === 'customer' && m.text.includes(q))))
            throw new ToolHint('customer_evidence must copy the customer\'s own words exactly: one message, or several joined by " / "');
        return e;
    }
    async execute(name: string, input: Record<string, unknown>): Promise<unknown> {
        const schema = AGENT_TOOLS.find(t => t.name === name);
        if (!schema)
            throw new Error('Unsupported tool');
        if (Object.keys(input).some(k => !(k in schema.input_schema.properties)))
            throw new Error('Unsupported tool input');
        if (this.stopped)
            throw new Error('Conversation handed off or stopped');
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
            const found = this.ctx.projects.filter(p => projectNameMatches(q, p.name));
            const result = { matches: found.map(p => ({ id: p.id, name: p.name })), ambiguous: found.length > 1 };
            this.facts.push(result);
            return result;
        }
        if (name === 'get_project_facts' || name === 'check_unit_plans') {
            const p = this.project(text(input, 'project_id', 80));
            const result = name === 'check_unit_plans' ? { project_id: p.id, verified_plan_notes: p.knowledge.verified_plan_notes ?? null, status: p.knowledge.verified_plan_notes ? 'reviewed_notes_only' : 'unknown' } : { project: p, available_units:fittingUnits(this.ctx,{project_id:p.id}).matched.length,units: fittingUnits(this.ctx, { project_id: p.id }).matched.slice(0,30) };
            this.facts.push(result);
            return result;
        }
        if (name === 'send_project' || name === 'send_units') {
            const p = this.project(text(input, 'project_id', 80));
            if (this.actions.some(a => a.kind === 'project'))
                throw new Error('One project package per turn');
            if (name === 'send_project' && this.ctx.sent_projects.includes(p.id) && input.resend_requested !== true)
                return { status: 'already_shared', project_id: p.id };
            if (name === 'send_project' && this.ctx.sent_projects.includes(p.id) && input.resend_requested === true) {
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
                if (!Array.isArray(input.unit_ids) || !input.unit_ids.length || input.unit_ids.length > 30 || input.unit_ids.some(id => typeof id !== 'string' || !fit.matched.slice(0,30).some(u => u.id === id)))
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
        if (name === 'book_visit' || name === 'record_visit') {
            const p = this.project(text(input, 'project_id', 80));
            const evidence = this.evidence(input);
            const at = text(input, 'at', 40);
            // The company's visit time zone (rules), Riyadh unless it chose another.
            const zone = visitTimezone(this.ctx.rules);
            const local = offsetText(zone.offset_minutes);
            if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00[+-]\d{2}:\d{2}$/.test(at) || !at.endsWith(local) || !Number.isFinite(Date.parse(at)))
                throw new ToolHint(`Exact local date/time required: at must be the agreed local time written as YYYY-MM-DDTHH:MM:00${local}, never UTC or another offset`);
            if (new Date(Date.parse(at) + zone.offset_minutes * 60 * 1000).toISOString().slice(0, 19) !== at.slice(0, 19))
                throw new ToolHint('Invalid calendar date');
            // The visit may be what the conversation is about rather than in the quoted words: the customer
            // answers "tomorrow at 5" to the assistant's own "which day suits you for the visit?".
            const recent = this.ctx.messages.slice(-VISIT_CONTEXT);
            if (!VISIT_WORDS.test(evidence) && !recent.some(m => (m.role === 'customer' || m.role === 'agent') && VISIT_WORDS.test(m.text)))
                throw new ToolHint('Visit intent required: the customer has not asked for a visit in this conversation');
            if ((name === 'book_visit' && Date.parse(at) <= Date.parse(this.ctx.now)) || (name === 'record_visit' && Date.parse(at) > Date.parse(this.ctx.now)))
                throw new ToolHint(name === 'book_visit' ? 'Invalid visit date: a requested visit must be in the future' : 'Invalid visit date: a reported visit must be in the past');
            this.actions.push({ kind: name === 'book_visit' ? 'visit_request' : 'visit_report', project_id: p.id, at, customer_evidence: evidence });
            return { status: name === 'book_visit' ? 'request_only' : 'review_required', confirmed: false };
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
            if (!customerSaidIt(evidence, customerMessages))
                throw new Error('Customer evidence must quote this client history');
            if (reason === 'broker') {
                if (settings.broker_policy === 'answer')
                    return { status: 'stays_with_you', why: 'Brokers are answered like customers.' };
                this.handover('broker', note, settings.broker_policy === 'handover');
                return { status: 'staged', human_required: settings.broker_policy === 'handover' };
            }
            if (reason === 'not_buying') {
                this.handover('not_buying', note, false);
                return { status: 'staged', human_required: false };
            }
            if (reason !== 'other') {
                const decision = decideHandover({ reading: { trigger: reason as HandoverTrigger, quote: evidence }, settings, customerMessages, resumedAt: this.ctx.resumed_at, now: new Date(this.ctx.now) });
                if (!decision.handOver)
                    return { status: 'stays_with_you', why: 'The company keeps this with the assistant. Answer from approved facts or ask_rep.' };
            }
            this.handover(reason, note);
            return { status: 'staged', human_required: true };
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
