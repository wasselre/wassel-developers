import type { AgentContext, AgentPlan, Language } from '../../../src/lib/whatsappAgent/types.js';
import { checkReply, groundedNumbers } from '../salesAgent/guard.js';
import { AGENT_TOOLS, ToolHint, TurnTools } from './tools.js';
import { appSystemPrompt } from './prompt.js';
import { decideHandover } from './handover.js';
import { EMPTY_COMPANY_PROFILE } from '../../../src/lib/companyProfile/format.js';
import {
  DEFAULT_ASSISTANT_SETTINGS, openingLine, refusedClaimsIn, replyLanguage,
  type AssistantSettings,
} from '../../../src/lib/whatsappAgent/settings.js';
import { DEFAULT_ASSISTANT_RULES, firstPreRule, fixedLine, greetedToday, greetingReply, isOptOutBy, refusedTopicsBy } from '../../../src/lib/whatsappAgent/rules.js';
import { whatsappAgent as config } from '../../../config/runtimeBindings.js';
import { isAiBudgetRefusal } from '../aiUsage.js';

export type ModelBlock = {
    type: 'text';
    text: string;
} | {
    type: 'tool_use';
    id: string;
    name: string;
    input: Record<string, unknown>;
} | {
    /** Thinking and the like: never read here, and passed back unchanged on the next round. */
    type: 'other';
    block: unknown;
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
    /** Anthropic answered through its server-side refusal fallback (provider.ts). */
    fallback?: { from: string | null; to: string | null; category: string | null };
}>;

export function languageOf(text: string): Language { return /[ء-ي]/.test(text) ? 'ar' : /[A-Za-z]{2,}/.test(text) ? 'en' : 'ar'; }
const MEDIA_PLACEHOLDER = /\[MEDIA_UNTRANSCRIBED\]/g;
/**
 * The chat's language: the customer's latest message that has words in it. A voice note or file nobody
 * has read is a placeholder, not English, so it is skipped. Arabic when nothing says otherwise.
 */
export function chatLanguage(messages: ReadonlyArray<{ role: string; text: string }>): Language {
    for (const message of [...messages].reverse()) {
        if (message.role !== 'customer')
            continue;
        const words = message.text.replace(MEDIA_PLACEHOLDER, '');
        if (/[ء-ي]/.test(words) || /[A-Za-z]{2,}/.test(words))
            return languageOf(words);
    }
    return 'ar';
}

// ---------------------------------------------------------------- the customer's opt-out
// The built-in words always apply, and a company can only add to them (src/lib/whatsappAgent/rules.ts).
// It runs before anything else and needs no model.
export const isOptOut = (text: string, rules = DEFAULT_ASSISTANT_RULES): boolean => isOptOutBy(rules, text);

const fallbackText = (lang: Language) => (lang === 'ar' ? 'أحتاج أتأكد من هالنقطة مع زميلي، وبيتابع معك.' : 'A colleague will check this and follow up with you.');

/** The turn's reply checks. The number checks are locked: no setting relaxes them. */
export function checkAgentReply(reply: string, tools: TurnTools, ctx: AgentContext, settings: AssistantSettings = ctx.settings ?? DEFAULT_ASSISTANT_SETTINGS): string[] {
    const facts = [...tools.facts, ...ctx.colleague_answers.map(a => a.answer), ...ctx.messages.filter(m => m.role === 'customer').map(m => m.text)];
    const result = checkReply(reply, { lang: ctx.language, grounded: groundedNumbers(facts), distancesMeasured: false, allowFormal: settings.tone === 'formal' });
    const problems = [...result.problems];
    if ((reply.match(/[؟?]/g) ?? []).length > 1)
        problems.push('One question only');
    if (/بحث خاص|specialized search|outside our projects|من خارج مشاريعنا/i.test(reply))
        problems.push('The company sells only its own projects');
    if (/تم (?:حجز|تأكيد)|حجزنا|موعدك مؤكد|\b(?:booked|confirmed|reserved your|reservation confirmed)\b/i.test(reply))
        problems.push('No confirmed appointment or reservation tool exists');
    if (/تم الإرسال|أرسلت|ارسلنا|بيوصلك (?:ملف|رابط)|\b(?:sent|attached|on its way)\b/i.test(reply))
        problems.push('No provider delivery receipt exists for this turn');
    for (const topic of refusedClaimsIn(reply, settings.refused_topics))
        problems.push(`This topic is refused: ${topic}`);
    for (const q of ctx.asked)
        if (q.trim() && reply.includes(q))
            problems.push('Already asked this question');
    return problems;
}

/** No SQL or sends inside the model loop. A single durable commit later stages its validated plan. */
export async function planAgentTurn(ctx: AgentContext, generate: Generate, limits = { rounds: config.maxRounds, deadlineMs: config.deadlineMs }): Promise<AgentPlan> {
    const settings = ctx.settings ?? DEFAULT_ASSISTANT_SETTINGS;
    const company = ctx.company ?? EMPTY_COMPANY_PROFILE;
    const latest = [...ctx.messages].reverse().find(m => m.role === 'customer');
    const raw = latest?.text.trim() ?? '';
    const language = replyLanguage(settings.languages, ctx.language);
    const turn: AgentContext = { ...ctx, language, settings };
    const tools = new TurnTools(turn);
    const trace: AgentPlan['trace'] = [];
    const modelFallbacks: NonNullable<AgentPlan['model_fallbacks']> = [];
    let usage = { input_tokens: 0, output_tokens: 0 };
    let problems: string[] = [];
    let modelUsed = false;
    let aiPaused = false;
    const firstReply = !ctx.messages.some(m => m.role === 'agent');
    const opening = firstReply ? openingLine(settings, company, language, ctx.inside_team_hours ?? true) : null;
    const make = (reply: string | null, extra: { fallback?: boolean; opening?: string | null } = {}): AgentPlan => ({
        language, opening: extra.opening ?? null, relayed_question_ids: reply && !extra.fallback ? tools.relayedAnswers : [], reply, actions: tools.actions, trace,
        guard_problems: problems, fallback: extra.fallback ?? false, model_used: modelUsed, usage,
        ...(modelFallbacks.length ? { model_fallbacks: modelFallbacks } : {}),
    });
    // The rules before the AI, in one order the settings screen's try panel shares (firstPreRule).
    const rules = ctx.rules ?? DEFAULT_ASSISTANT_RULES;
    const customerMessages = ctx.messages.filter(m => m.role === 'customer').map(m => m.text);
    // A colleague answered a question the assistant asked the team, and no customer message came since:
    // this turn passes the answer on. The customer's last message was already dealt with by its own turn,
    // so the rules before the AI do not run on it again.
    const relayTurn = ctx.messages[ctx.messages.length - 1]?.role !== 'customer' && ctx.colleague_answers.length > 0;
    const rule = relayTurn ? { kind: 'model' as const } : firstPreRule({
        text: raw, settings, rules,
        // The reasons a person takes over: code decides, from the customer's own words.
        handsOver: trigger => decideHandover({ reading: { trigger, quote: raw }, settings, customerMessages, resumedAt: ctx.resumed_at, now: new Date(ctx.now) }).handOver,
        greetedToday: greetedToday(ctx.messages, ctx.now, rules),
    });
    // 1. Locked first: a stop request and media nobody has read are never a model's call.
    if (rule.kind === 'opt_out') {
        await tools.execute('end_conversation', { reason: 'customer_opt_out' });
        return make(null);
    }
    if (rule.kind === 'media') {
        tools.handover('unreviewed_media', 'Customer media needs a human or a verified transcript.');
        return make(fallbackText(language), { fallback: true });
    }
    // 2. The people this line does not sell to, by the manager's choice.
    if (rule.kind === 'broker') {
        tools.handover('broker', 'An outside broker wrote to the line.', rule.policy === 'handover');
        return make(fixedLine(rules, rule.policy === 'decline' ? 'broker' : 'handover', language, company, settings));
    }
    // 3. A reason the manager ticked, in the customer's own words.
    if (rule.kind === 'handover') {
        tools.handover(rule.trigger, 'The customer wrote: ' + raw.slice(0, 400));
        return make(fixedLine(rules, 'handover', language, company, settings));
    }
    // An image, file or video with words: nobody here can see it, so the client's rep is asked to look
    // at it (a review item), and the turn answers the words. Without words it was handed over above.
    if (latest?.media && !relayTurn) {
        const what = { image: ['an image', 'صورة'], document: ['a file', 'ملف'], video: ['a video', 'فيديو'] }[latest.media];
        await tools.execute('ask_rep', {
            question: language === 'ar'
                ? `أرسل العميل ${what[1]} مع هذا النص: "${raw.slice(0, 300)}". راجعها لو سمحت.`
                : `The customer sent ${what[0]} with these words: "${raw.slice(0, 300)}". Please review it.`,
            project_id: null,
        });
    }
    // 4. A bare greeting needs no model, once a day: later the same day the model carries the chat on.
    if (rule.kind === 'greeting')
        return make(greetingReply(rules, settings, company, language, ctx.inside_team_hours ?? true));
    // 5. Declined topics go out as a fixed line; the model answers only the rest.
    const refusedNow = relayTurn ? [] : refusedTopicsBy(rules, raw, settings.refused_topics);
    const lead = refusedNow.length ? fixedLine(rules, 'refusal', language, company, settings) : opening;
    const messages: ModelMessage[] = [{ role: 'user', content: JSON.stringify({ now: ctx.now, language, history: ctx.messages.slice(-config.maxHistory), calls: ctx.calls, profiles: ctx.profiles, main_project: ctx.main_project, original_attribution: ctx.original_attribution, commitments: ctx.commitments, asked: ctx.asked, sent_projects: ctx.sent_projects, pending_questions: ctx.pending_questions, colleague_answers: ctx.colleague_answers, refused_now: refusedNow, ...(relayTurn ? { trigger: 'colleague_answer' } : {}) }) }];
    const signal = AbortSignal.timeout(limits.deadlineMs);
    const system = appSystemPrompt(company, settings, rules);
    let rewritten = false;
    const finish = (reply: string): AgentPlan => {
        // A relay turn's reply is the relay: its answers are used even if the model did not say so,
        // so the next turn does not pass them on again.
        if (relayTurn)
            for (const a of ctx.colleague_answers)
                if (a.id && !tools.relayedAnswers.includes(a.id))
                    tools.relayedAnswers.push(a.id);
        // The budget line is the manager's: the reply goes out, then a person has the chat.
        // A saved budget counts once, on the assistant's first reply; after that only a budget stated
        // this turn that is not already saved, so a saved budget above the line does not hand over every reply.
        const saved = tools.savedBudgets();
        const stated = tools.turnBudgets().filter(b => firstReply || !saved.includes(b));
        const budget = Math.max(0, ...(firstReply ? saved : []), ...stated);
        if (!tools.isStopped() && decideHandover({ reading: { trigger: null, quote: null }, settings, customerMessages, budget, resumedAt: ctx.resumed_at, now: new Date(ctx.now) }).handOver)
            tools.handover('high_budget', 'The stated budget is at or above the company\'s line.');
        if (!tools.isStopped() && settings.handover.triggers.includes('visit') && tools.actions.some(a => a.kind === 'visit_request'))
            tools.handover('visit', 'The customer agreed a visit; confirm it through Sales.');
        return make(reply, { opening: lead });
    };
    try {
        for (let round = 0; round < limits.rounds; round++) {
            if (signal.aborted)
                throw new Error('Turn deadline exceeded');
            modelUsed = true;
            const response = await generate({ system, messages, tools: AGENT_TOOLS, signal });
            usage = { input_tokens: usage.input_tokens + (response.usage?.input_tokens ?? 0), output_tokens: usage.output_tokens + (response.usage?.output_tokens ?? 0) };
            if (response.fallback)
                modelFallbacks.push({ round, ...response.fallback });
            // Everything the model returned goes back unchanged, thinking included.
            messages.push({ role: 'assistant', content: response.content.map(b => (b.type === 'other' ? b.block : b)) });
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
                    catch (error) {
                        // Told to the model, which must carry on; the trace keeps the refusal.
                        console.warn('[appAgent] tool refused:', call.name, error instanceof Error ? error.message : String(error));
                        result = { error: 'Tool rejected: invalid input, unavailable fact or outside approved scope. Use approved facts or ask the rep.', ...(error instanceof ToolHint ? { fix: error.message } : {}) };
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
            if (reply === '<no_reply>' || !reply) {
                if (!relayTurn)
                    return make(null, { opening: lead });
                // A relay turn exists to pass the answer on: the colleague's own words (finish marks them relayed).
                const relayed = ctx.colleague_answers.map(a => a.answer.trim()).join('\n');
                problems = checkAgentReply(relayed, tools, turn, settings);
                if (!problems.length)
                    return finish(relayed);
                break;
            }
            problems = checkAgentReply(reply, tools, turn, settings);
            if (!problems.length)
                return finish(reply);
            if (rewritten)
                break;
            rewritten = true;
            messages.push({ role: 'user', content: 'Rewrite only the final reply. Do not call further tools. Correct these issues: ' + problems.join('; ') });
        }
    }
    catch (error) {
        console.error('[appAgent] model turn failed:', error instanceof Error ? error.message : String(error));
        problems.push('Model unavailable or turn deadline exceeded');
        aiPaused = isAiBudgetRefusal(error);
    }
    // Do not dispatch unguarded actions after generation/validation failure.
    tools.actions.splice(0);
    // At the AI ceiling or a paused assistant the chat goes to a person the same way, so no buyer waits.
    tools.handover('agent_failure', aiPaused
        ? 'AI is paused for this company: the month\'s AI ceiling is reached or the assistant is paused (Settings > AI use). A person needs to answer.'
        : 'Model or fact/style validation failed. Review the original conversation.');
    return make(fallbackText(language), { fallback: true, opening: refusedNow.length ? lead : null });
}
