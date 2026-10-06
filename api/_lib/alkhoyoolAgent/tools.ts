import type { AgentAction, AgentContext, SearchCriteria } from '../../../src/lib/whatsappAgent/types.js';
import { fittingUnits, fold, searchCatalog, validateCriteria, profileCriteria } from './catalog.js';
const searchProperties = {
    project_id: { type: 'string' }, city: { type: 'string' }, district: { type: 'string' }, readiness: { type: 'string' },
    unit_type: { type: 'string' }, bedrooms: { type: 'number' }, budget_max: { type: 'number' }, area_min: { type: 'number' },
    floor: { type: 'string' }, floor_min: { type: 'number' }, floor_max: { type: 'number' }, features: { type: 'array', items: { type: 'string' } }, profile_id: { type: 'string' }, unit_code:{type:'string'},
};
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({ name, description, input_schema: { type: 'object' as const, properties, required, additionalProperties: false } });
export const AGENT_TOOLS = [
    tool('search_projects', 'Search only approved Alkhoyool projects with exact unit-level filters and facets.', searchProperties),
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
    tool('handoff_to_rep', 'Human request, complaint, negotiation or commercial action. Stops autonomous replies.', { reason: { type: 'string' }, note: { type: 'string' } }, ['reason', 'note']),
    tool('end_conversation', 'Stop requested by customer; preserve CRM history and deals.', { reason: { type: 'string' } }, ['reason']),
];
function text(input: Record<string, unknown>, key: string, max = 1200): string {
    const v = input[key];
    if (typeof v !== 'string' || !v.trim() || v.length > max)
        throw new Error(`Invalid ${key}`);
    return v.trim();
}
export class TurnTools {
    readonly actions: AgentAction[] = [];
    readonly facts: unknown[] = [];
    readonly relayedAnswers: string[] = [];
    private searches = new Map<string, SearchCriteria>();
    private stopped = false;
    constructor(readonly ctx: AgentContext) { }
    private project(id: string) {
        const p = this.ctx.projects.find(p => p.id === id);
        if (!p)
            throw new Error('Project is outside the approved Alkhoyool catalog');
        return p;
    }
    private evidence(input: Record<string, unknown>) {
        const e = text(input, 'customer_evidence');
        if (!this.ctx.messages.some(m => m.role === 'customer' && m.text.includes(e)))
            throw new Error('Customer evidence must quote this client history');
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
            const result = name === 'search_projects' ? searchCatalog(this.ctx, c) : fittingUnits(this.ctx, c);
            const ids = name === 'search_projects' ? searchCatalog(this.ctx, c).projects.map(p => p.id) : [c.project_id!];
            for (const id of ids)
                this.searches.set(id, { ...c, project_id: id });
            const visible=name==='search_projects'?{...result,projects:(result as ReturnType<typeof searchCatalog>).projects.slice(0,6).map(p=>({id:p.id,name:p.name,city:p.city,district:p.district,readiness:p.readiness,handover:p.handover,revision:p.revision,fit:p.fit}))}:{...result,total:(result as ReturnType<typeof fittingUnits>).matched.length,matched:(result as ReturnType<typeof fittingUnits>).matched.slice(0,30)};
            this.facts.push(visible);
            return visible;
        }
        if (name === 'find_project') {
            const q = fold(text(input, 'name', 160));
            const found = this.ctx.projects.filter(p => fold(p.name).includes(q));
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
            if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+03:00$/.test(at) || !Number.isFinite(Date.parse(at)))
                throw new Error('Exact Riyadh date/time required');
            if (new Date(Date.parse(at) + 3 * 60 * 60 * 1000).toISOString().slice(0, 19) !== at.slice(0, 19))
                throw new Error('Invalid calendar date');
            if (!/زيار|موعد|زور|visit|viewing|appointment/i.test(evidence))
                throw new Error('Visit intent required in customer evidence');
            if ((name === 'book_visit' && Date.parse(at) <= Date.parse(this.ctx.now)) || (name === 'record_visit' && Date.parse(at) > Date.parse(this.ctx.now)))
                throw new Error('Invalid visit date');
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
            this.actions.splice(0, this.actions.length, ...this.actions.filter(a => a.kind === 'question' || a.kind === 'preferences'));
            this.actions.push({ kind: 'handoff', reason: text(input, 'reason', 160), note: text(input, 'note') });
            this.stopped = true;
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
