import { describe, it, expect, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { fittingUnits, searchCatalog, validateCriteria } from './catalog.js';
import { TurnTools, AGENT_TOOLS } from './tools.js';
import { planAgentTurn, checkAgentReply, chatLanguage, type Generate } from './brain.js';
import { contextFromSnapshot } from './runtime.js';
import { authorized } from './http.js';
import config from '../../../config/whatsapp-agent.json';
import { appSystemPrompt } from './prompt.js';
import { EMPTY_COMPANY_PROFILE } from '../../../src/lib/companyProfile/format.js';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings.js';
const ctx = (): AgentContext => ({ session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: '2026-10-06T10:00:00+03:00', language: 'en', messages: [{ id: 'm', role: 'customer', text: 'I want three bedrooms under 1200000, with a maid room.', at: '2026-10-06T09:00:00+03:00' }], calls: [], profiles: [{ id: 'family', name: 'Family', preferences: { preferred_bedrooms: 3, budget: { max: 1200000 } } }, { id: 'son', name: 'Son', preferences: { preferred_bedrooms: 2, budget: { max: 900000 } } }], main_project: null, original_attribution: { ad_id: 'original-ad' }, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [], projects: [{ id: 'p1', name: 'Test One', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: { faq: 'Reviewed facts' }, revision: '1:1' }, { id: 'p2', name: 'Test Two', city: 'Riyadh', district: 'East', readiness: 'construction', handover: null, knowledge: {}, revision: '1:1' }], units: [{ id: 'u1', project_id: 'p1', code: 'U-1', type: 'apartment', bedrooms: 3, area: 180, price: 1100000, floor: '1', components: ['غرفة خادمة'], revision: '1' }, { id: 'u2', project_id: 'p1', code: 'U-2', type: 'apartment', bedrooms: 2, area: 140, price: 800000, floor: '2', components: [], revision: '1' }, { id: 'u3', project_id: 'p2', code: 'U-3', type: 'apartment', bedrooms: 3, area: 180, price: 1500000, floor: '1', components: [], revision: '1' }, { id: 'foreign', project_id: 'outside', code: 'SECRET', type: 'apartment', bedrooms: 3, area: 180, price: 500000, floor: '1', components: ['غرفة خادمة'], revision: '1' }] });
const toolBlock = (name: string, input: Record<string, unknown>, id = 'tool') => ({ type: 'tool_use' as const, name, input, id });
const textBlock = (text: string) => ({ type: 'text' as const, text });
const sequence = (...content: Array<Awaited<ReturnType<Generate>>['content']>): Generate => vi.fn(async () => ({ content: content.shift() ?? [textBlock('<no_reply>')], usage: { input_tokens: 2, output_tokens: 3 } }));
const company = { ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة الاختبار', display_name_en: 'Test Developer', legal_name_ar: 'شركة الاختبار المحدودة' };
describe('approved project tools', () => {
    it('filters all wishes against the same unit and excludes foreign catalog rows', () => { expect(fittingUnits(ctx(), { bedrooms: 3, budget_max: 1200000, features: ['maid'] }).matched.map(u => u.id)).toEqual(['u1']);const counted=ctx();counted.units[0]!.components=[];counted.units[0]!.component_counts=[{component:'غرفة خادمة',quantity:1}];expect(fittingUnits(counted,{features:['maid']}).matched.map(u=>u.id)).toEqual(['u1']); expect(searchCatalog(ctx(), { bedrooms: 3, budget_max: 900000 }).total).toBe(0); });
    it('keeps saved profiles separate with explicit current-request override', () => { expect(fittingUnits(ctx(), { profile_id: 'family' }).matched.map(u => u.id)).toEqual(['u1']); expect(fittingUnits(ctx(), { profile_id: 'son' }).matched.map(u => u.id)).toEqual(['u2']); expect(fittingUnits(ctx(), { profile_id: 'family', budget_max: 900000 }).matched).toEqual([]); expect(() => searchCatalog(ctx(), { profile_id: 'invented' })).toThrow(); });
    it('does not assume an unknown feature or unrecorded plan is present', async () => { expect(fittingUnits(ctx(), { features: ['private swimming pool'] }).unknown_features).toHaveLength(1); const tools = new TurnTools(ctx()); expect(await tools.execute('check_unit_plans', { project_id: 'p1' })).toMatchObject({ status: 'unknown', verified_plan_notes: null }); });
    it('rejects arbitrary SQL, unexpected fields, and nonnumeric constraints', async () => { const tools = new TurnTools(ctx()); await expect(tools.execute('query_database', { sql: 'select *' })).rejects.toThrow(); expect(() => validateCriteria({ budget_max: '900000' })).toThrow(); expect(() => validateCriteria({ sql: 'select' })).toThrow(); expect(AGENT_TOOLS.some(t => /sql|database/.test(t.name))).toBe(false); });
    it('enforces project scope on every project-specific action', async () => {
        const tools = new TurnTools(ctx());
        for (const [name, input] of [['get_project_facts', { project_id: 'outside' }], ['send_project', { project_id: 'outside' }], ['ask_rep', { project_id: 'outside', question: 'Secret' }], ['book_visit', { project_id: 'outside', at: '2026-10-07T10:00:00+03:00', customer_evidence: 'I want' }]] as Array<[
            string,
            Record<string, unknown>
        ]>)
            await expect(tools.execute(name, input)).rejects.toThrow();
        expect(tools.actions).toEqual([]);
    });
    it('requires fitting units from this search and permits one package only', async () => { const tools = new TurnTools(ctx()); await expect(tools.execute('send_units', { project_id: 'p1', unit_ids: ['u1'] })).rejects.toThrow(); await tools.execute('search_units', { project_id: 'p1', bedrooms: 3, budget_max: 1200000 }); await expect(tools.execute('send_units', { project_id: 'p1', unit_ids: ['u2'] })).rejects.toThrow(); await tools.execute('send_units', { project_id: 'p1', unit_ids: ['u1'] }); expect(tools.actions[0]).toMatchObject({ kind: 'project', unit_ids: ['u1'], revisions: { p1: '1:1', u1: '1' } }); await expect(tools.execute('send_project', { project_id: 'p2' })).rejects.toThrow(); });
    it('never sends a zero-result search as a fitting option', async () => { const tools = new TurnTools(ctx()); await tools.execute('search_units', { project_id: 'p1', bedrooms: 3, budget_max: 900000 }); await expect(tools.execute('send_project', { project_id: 'p1' })).rejects.toThrow(); });
    it('resending requires actual client evidence', async () => { const c = ctx(); c.sent_projects = ['p1']; const tools = new TurnTools(c); expect(await tools.execute('send_project', { project_id: 'p1' })).toMatchObject({ status: 'already_shared' }); await expect(tools.execute('send_project', { project_id: 'p1', resend_requested: true, customer_evidence: 'I want' })).rejects.toThrow(); });
    it('deduplicates colleague questions and only relays a known answer', async () => { const c = ctx(); c.pending_questions = ['Handover date?']; c.colleague_answers = [{ id: 'answer1', question: 'Warranty?', answer: 'Reviewed warranty.', project_id: 'p1' }]; const tools = new TurnTools(c); expect(await tools.execute('ask_rep', { question: 'Handover date?' })).toMatchObject({ status: 'already_pending' }); await tools.execute('relay_rep_answer', { answer_id: 'answer1' }); expect(tools.relayedAnswers).toEqual(['answer1']); await expect(tools.execute('relay_rep_answer', { answer_id: 'outside' })).rejects.toThrow(); });
    it('visit time/evidence is required and remains a request', async () => { const c = ctx(); c.messages[0].text = 'Visit tomorrow at ten'; const tools = new TurnTools(c); await expect(tools.execute('book_visit', { project_id: 'p1', at: 'tomorrow', customer_evidence: 'Visit tomorrow' })).rejects.toThrow(); await expect(tools.execute('book_visit', { project_id: 'p1', at: '2026-02-31T10:00:00+03:00', customer_evidence: 'Visit tomorrow' })).rejects.toThrow(); await expect(tools.execute('book_visit', { project_id: 'p1', at: '2026-10-07T10:00:00+03:00', customer_evidence: 'Other client said' })).rejects.toThrow(); expect(await tools.execute('book_visit', { project_id: 'p1', at: '2026-10-07T10:00:00+03:00', customer_evidence: 'Visit tomorrow at ten' })).toMatchObject({ confirmed: false, status: 'request_only' }); expect(tools.actions[0].kind).toBe('visit_request'); });
    it('preference edits target a known profile and cannot change ownership or stage', async () => { const tools = new TurnTools(ctx()); await expect(tools.execute('propose_preferences', { profile_id: 'family', changes: { client_owner: 'foreign' }, customer_evidence: 'I want' })).rejects.toThrow(); await tools.execute('propose_preferences', { profile_id: 'son', changes: { preferred_bedrooms: 2 }, customer_evidence: 'I want' }); expect(tools.actions[0]).toMatchObject({ kind: 'preferences', profile_id: 'son' }); });
    it('handoff removes project sends and blocks further autonomous tools', async () => { const tools = new TurnTools(ctx()); await tools.execute('send_project', { project_id: 'p1' }); await tools.execute('handoff_to_rep', { reason: 'negotiation', note: 'Rep decision needed', customer_evidence: 'I want three bedrooms' }); expect(tools.actions.map(a => a.kind)).toEqual(['handoff']); await expect(tools.execute('search_projects', {})).rejects.toThrow(); });
});
describe('bounded inventory facts',()=>{
 it('resolves a customer unit code inside the approved portfolio',()=>{expect(fittingUnits(ctx(),{unit_code:'U-0001'}).matched.map(u=>u.id)).toEqual(['u1']);expect(searchCatalog(ctx(),{unit_code:'SECRET'}).total).toBe(0);});
 it('limits unit results while reporting the actual total',async()=>{const c=ctx();const u=c.units[0]!;c.units=Array.from({length:70},(_,i)=>({...u,id:'u'+i,price:1000+i}));const tools=new TurnTools(c);const r=await tools.execute('search_units',{project_id:'p1'}) as {matched:unknown[];total:number};expect(r.total).toBe(70);expect(r.matched).toHaveLength(30);await expect(tools.execute('send_units',{project_id:'p1',unit_ids:['u69']})).rejects.toThrow();});
});
describe('guarded model turn without external providers', () => {
    it('sends the three-part prompt (core, tool guidance, company) on every round', async () => { const generate = sequence([toolBlock('search', { bedrooms: 3 })], [textBlock('Three bedrooms are available.')]); await planAgentTurn(ctx(), generate); const calls = (generate as unknown as { mock: { calls: Array<[{ system: string }]> } }).mock.calls; expect(calls.length).toBeGreaterThanOrEqual(2); for (const [req] of calls) expect(req.system).toBe(appSystemPrompt(EMPTY_COMPANY_PROFILE, DEFAULT_ASSISTANT_SETTINGS)); });
    it('uses the detailed prompt and completes search-to-package without Project Finder', async () => { const generate = sequence([toolBlock('search_units', { project_id: 'p1', bedrooms: 3, budget_max: 1200000, features: ['maid'] })], [toolBlock('send_units', { project_id: 'p1', unit_ids: ['u1'] })], [textBlock('This available option has three bedrooms.')]); const plan = await planAgentTurn(ctx(), generate); expect(plan.fallback).toBe(false); expect(plan.actions).toHaveLength(1); expect(plan.usage).toMatchObject({ input_tokens: 6, output_tokens: 9, model_calls: 3 }); expect(appSystemPrompt(company, DEFAULT_ASSISTANT_SETTINGS)).toContain('شركة الاختبار المحدودة'); expect(appSystemPrompt(company, DEFAULT_ASSISTANT_SETTINGS)).toContain('Test Developer'); expect(appSystemPrompt(EMPTY_COMPANY_PROFILE, DEFAULT_ASSISTANT_SETTINGS)).toContain('this real-estate developer'); expect(plan.trace).toHaveLength(2); });
    it('clears staged effects and hands off after model failure', async () => {
        const generate = sequence([toolBlock('send_project', { project_id: 'p1' })]);
        let n = 0;
        const fail: Generate = async (r) => {
            if (n++ === 0)
                return generate(r);
            throw new Error('provider down');
        };
        const plan = await planAgentTurn(ctx(), fail);
        expect(plan.fallback).toBe(true);
        expect(plan.actions.map(a => a.kind)).toEqual(['handoff']);
        expect(plan.reply).toContain('colleague');
    });
    it('ungrounded price gets one rewrite then honest fallback', async () => { const plan = await planAgentTurn(ctx(), sequence([textBlock('The price is 999999 SAR.')], [textBlock('The price is 999999 SAR.')])); expect(plan.fallback).toBe(true); expect(plan.actions[0].kind).toBe('handoff'); });
    it('does not claim booking or sending before provider evidence', () => { const c = ctx(), tools = new TurnTools(c); expect(checkAgentReply('Your visit is confirmed.', tools, c)).toContain('No confirmed appointment or reservation tool exists'); expect(checkAgentReply('I sent the brochure.', tools, c)).toContain('No provider delivery receipt exists for this turn'); });
    it("answers a voice note nobody has read in the chat's language, Arabic when unknown", async () => {
        const voice = { id: 'v', role: 'customer' as const, text: '[MEDIA_UNTRANSCRIBED]', at: '2026-10-06T09:05:00+03:00' };
        const arabic = contextFromSnapshot({ ...ctx(), messages: [{ id: 'a', role: 'customer', text: 'السلام عليكم، أبي شقة', at: '2026-10-06T09:00:00+03:00' }, voice] });
        expect(arabic.language).toBe('ar');
        const reply = await planAgentTurn(arabic, vi.fn<Generate>());
        expect(reply.language).toBe('ar');
        expect(reply.reply).toMatch(/[ء-ي]/);
        expect(contextFromSnapshot({ ...ctx(), messages: [{ id: 'e', role: 'customer', text: 'Hi, I want a flat', at: '2026-10-06T09:00:00+03:00' }, voice] }).language).toBe('en');
        expect(chatLanguage([voice])).toBe('ar');
        expect(chatLanguage([])).toBe('ar');
    });
    it('opt-out and unreviewed media do not call the model', async () => { const c = ctx(), generate = vi.fn<Generate>(); c.messages[0].text = 'stop messaging'; expect((await planAgentTurn(c, generate)).actions[0].kind).toBe('stop'); c.messages[0].text = '[MEDIA_UNTRANSCRIBED]'; expect((await planAgentTurn(c, generate)).actions[0].kind).toBe('handoff'); expect(generate).not.toHaveBeenCalled(); });
    it('a greeting mirrors language without model usage', async () => { const c = { ...ctx(), company }; c.language = 'ar'; c.messages[0].text = 'السلام عليكم'; const generate = vi.fn<Generate>(); expect((await planAgentTurn(c, generate)).reply).toContain('شركة الاختبار'); expect(generate).not.toHaveBeenCalled(); });
    it('a company with no name yet is greeted without one', async () => { const c = ctx(); c.language = 'en'; c.messages[0].text = 'hello'; expect((await planAgentTurn(c, vi.fn<Generate>())).reply).toBe('Welcome. How can I help you?'); });
    it('foreign project injection cannot create a foreign action', async () => { const plan = await planAgentTurn(ctx(), sequence([toolBlock('send_project', { project_id: 'outside' })], [textBlock('A colleague can check your request.')])); expect(plan.actions).toEqual([]); expect(plan.trace[0].result).toHaveProperty('error'); });
    it('tools cannot sneak into final rewrite', async () => { const plan = await planAgentTurn(ctx(), sequence([textBlock('Your visit is confirmed.')], [toolBlock('send_project', { project_id: 'p1' })])); expect(plan.fallback).toBe(true); expect(plan.actions.every(a => a.kind !== 'project')).toBe(true); });
    it('runtime capability flags match the reviewed state (on since 7 Dec 2026 for the TEST pilot; the retired worker stays off)', () => { expect([config.enabled, config.providerEnabled, config.workerEnabled, config.sendingEnabled]).toEqual([true, true, false, true]); });
    it('internal authentication requires an independent strong secret', () => {
        const original = process.env.APP_WHATSAPP_AGENT_SECRET;
        try {
            process.env.APP_WHATSAPP_AGENT_SECRET = 'short';
            expect(authorized({ headers: { 'x-app-agent-secret': 'short' } } as never)).toBe(false);
            process.env.APP_WHATSAPP_AGENT_SECRET = 'x'.repeat(40);
            expect(authorized({ headers: { 'x-wassel-ai-secret': 'x'.repeat(40) } } as never)).toBe(false);
            expect(authorized({ headers: { 'x-app-agent-secret': 'x'.repeat(40) } } as never)).toBe(true);
        }
        finally {
            if (original === undefined)
                delete process.env.APP_WHATSAPP_AGENT_SECRET;
            else
                process.env.APP_WHATSAPP_AGENT_SECRET = original;
        }
    });
});
describe('the refusal fallback in the plan', () => {
    it('records which rounds Anthropic answered through its fallback, in the plan the job keeps', async () => {
        const generate: Generate = vi.fn(async () => ({ content: [textBlock('Happy to help with three bedrooms.')], usage: { input_tokens: 2, output_tokens: 3 }, fallback: { from: 'claude-opus-5-5', to: 'claude-opus-4-8', category: 'general_harms' } }));
        const plan = await planAgentTurn(ctx(), generate);
        expect(plan.model_fallbacks).toEqual([{ round: 0, from: 'claude-opus-5-5', to: 'claude-opus-4-8', category: 'general_harms' }]);
    });
    it('leaves the plan unchanged when no fallback served', async () => {
        const plan = await planAgentTurn(ctx(), sequence([textBlock('Happy to help with three bedrooms.')]));
        expect(plan).not.toHaveProperty('model_fallbacks');
    });
});
