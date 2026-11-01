import type { AgentContext, AgentPlan, Language } from '../../../src/lib/whatsappAgent/types.js';
import { checkReply, groundedNumbers } from '../salesAgent/guard.js';
import { AGENT_TOOLS, TurnTools } from './tools.js';
import { appSystemPrompt } from './prompt.js';
import { EMPTY_COMPANY_PROFILE, companyDisplayName } from '../../../src/lib/companyProfile/format.js';
import config from '../../../config/whatsapp-agent.json';
export type ModelBlock = {
    type: 'text';
    text: string;
} | {
    type: 'tool_use';
    id: string;
    name: string;
    input: Record<string, unknown>;
};
export type ModelMessage = {
    role: 'user' | 'assistant';
    content: unknown;
};
export type Generate = (request: {
    system: string;
    messages: ModelMessage[];
    tools: typeof AGENT_TOOLS;
    signal: AbortSignal;
}) => Promise<{
    content: ModelBlock[];
    usage?: {
        input_tokens: number;
        output_tokens: number;
    };
}>;
export function languageOf(text: string): Language { return /[ء-ي]/.test(text) ? 'ar' : /[A-Za-z]{2,}/.test(text) ? 'en' : 'ar'; }
const fallbackText = (lang: Language) => lang === 'ar' ? 'أحتاج أتأكد من هالنقطة مع زميلي، وبيتابع معك.' : 'A colleague will check this and follow up with you.';
export function checkAgentReply(reply: string, tools: TurnTools, ctx: AgentContext): string[] {
    const facts = [...tools.facts, ...ctx.colleague_answers.map(a => a.answer)];
    const result = checkReply(reply, { lang: ctx.language, grounded: groundedNumbers(facts), distancesMeasured: false });
    const problems = [...result.problems];
    if ((reply.match(/[؟?]/g) ?? []).length > 1)
        problems.push('One question only');
    if (/وصل العقارية|wassel|بحث خاص|specialized search|50\+\s*projects/i.test(reply))
        problems.push('Company scope violation');
    if (/تم (?:حجز|تأكيد)|حجزنا|موعدك مؤكد|\b(?:booked|confirmed|reserved your|reservation confirmed)\b/i.test(reply))
        problems.push('No confirmed appointment or reservation tool exists');
    if (/تم الإرسال|أرسلت|ارسلنا|بيوصلك (?:ملف|رابط)|\b(?:sent|attached|on its way)\b/i.test(reply))
        problems.push('No provider delivery receipt exists for this turn');
    for (const q of ctx.asked)
        if (q.trim() && reply.includes(q))
            problems.push('Already asked this question');
    return problems;
}
/** No SQL or sends inside the model loop. A single durable commit later stages its validated plan. */
export async function planAgentTurn(ctx: AgentContext, generate: Generate, limits = { rounds: config.maxRounds, deadlineMs: config.deadlineMs }): Promise<AgentPlan> {
    const tools = new TurnTools(ctx);
    const company = ctx.company ?? EMPTY_COMPANY_PROFILE;
    const companyName = companyDisplayName(company, ctx.language);
    const trace: AgentPlan['trace'] = [];
    let usage = { input_tokens: 0, output_tokens: 0 };
    let problems: string[] = [];
    const make = (reply: string | null, fallback = false): AgentPlan => ({ language: ctx.language, relayed_question_ids: reply && !fallback ? tools.relayedAnswers : [], reply, actions: tools.actions, trace, guard_problems: problems, fallback, usage });
    const latest = [...ctx.messages].reverse().find(m => m.role === 'customer');
    const raw = latest?.text.trim() ?? '';
    if (/لا تتواصل|لا ترسل|وقف الرسائل|unsubscribe|stop messaging|^stop[!.]?$/i.test(raw)) {
        await tools.execute('end_conversation', { reason: 'customer_opt_out' });
        return make(null);
    }
    if (!raw || raw === '[MEDIA_UNTRANSCRIBED]') {
        await tools.execute('handoff_to_rep', { reason: 'unreviewed_media', note: 'Customer media needs a human or a verified transcript.' });
        return make(fallbackText(ctx.language), true);
    }
    if (/^(?:السلام عليكم(?: ورحمة الله(?: وبركاته)?)?|هلا|مرحبا|أهلا|hello|hi|hey)[! .،]*$/i.test(raw))
        return make(ctx.language === 'ar' ? `حياك الله${companyName ? ` في ${companyName}` : ''}، كيف أقدر أخدمك؟` : `Welcome${companyName ? ` to ${companyName}` : ''}. How can I help you?`);
    const messages: ModelMessage[] = [{ role: 'user', content: JSON.stringify({ now: ctx.now, language: ctx.language, history: ctx.messages.slice(-config.maxHistory), calls: ctx.calls, profiles: ctx.profiles, main_project: ctx.main_project, original_attribution: ctx.original_attribution, commitments: ctx.commitments, asked: ctx.asked, sent_projects: ctx.sent_projects, pending_questions: ctx.pending_questions, colleague_answers: ctx.colleague_answers }) }];
    const signal = AbortSignal.timeout(limits.deadlineMs);
    let rewritten = false;
    try {
        for (let round = 0; round < limits.rounds; round++) {
            if (signal.aborted)
                throw new Error('Turn deadline exceeded');
            const response = await generate({ system: appSystemPrompt(company), messages, tools: AGENT_TOOLS, signal });
            usage = { input_tokens: usage.input_tokens + (response.usage?.input_tokens ?? 0), output_tokens: usage.output_tokens + (response.usage?.output_tokens ?? 0) };
            messages.push({ role: 'assistant', content: response.content });
            const calls = response.content.filter((b): b is Extract<ModelBlock, {
                type: 'tool_use';
            }> => b.type === 'tool_use');
            if (calls.length) {
                if (rewritten)
                    throw new Error('Tools are not allowed during final rewrite');
                if (calls.length > 12)
                    throw new Error('Too many tool calls');
                const results = [];
                for (const call of calls) {
                    let result: unknown;
                    try {
                        result = await tools.execute(call.name, call.input);
                    }
                    catch {
                        result = { error: 'Tool rejected: invalid input, unavailable fact or outside approved scope. Use approved facts or ask the rep.' };
                    }
                    trace.push({ tool: call.name, input: call.input, result });
                    results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(result) });
                }
                messages.push({ role: 'user', content: results });
                continue;
            }
            const reply = response.content.filter((b): b is Extract<ModelBlock, {
                type: 'text';
            }> => b.type === 'text').map(b => b.text).join('').trim();
            if (reply === '<no_reply>')
                return make(null);
            problems = checkAgentReply(reply, tools, ctx);
            if (!problems.length)
                return make(reply);
            if (rewritten)
                break;
            rewritten = true;
            messages.push({ role: 'user', content: 'Rewrite only the final reply. Do not call further tools. Correct these issues: ' + problems.join('; ') });
        }
    }
    catch {
        problems.push('Model unavailable or turn deadline exceeded');
    }
    // Do not dispatch unguarded actions after generation/validation failure.
    tools.actions.splice(0);
    await tools.execute('handoff_to_rep', { reason: 'agent_failure', note: 'Model or fact/style validation failed. Review the original conversation.' }).catch(() => { tools.actions.push({ kind: 'handoff', reason: 'agent_failure', note: 'Review the original conversation.' }); });
    return make(fallbackText(ctx.language), true);
}
