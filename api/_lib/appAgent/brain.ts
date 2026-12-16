import type { AgentContext, AgentPlan, Language } from '../../../src/lib/whatsappAgent/types.js';
import { checkReply, groundedNumbers, numbersInText, questionMarks } from '../salesAgent/guard.js';
import { AGENT_TOOLS, ToolHint, TurnTools } from './tools.js';
import { companyPart, coreRules, joinPromptParts, toolGuidance } from './prompt.js';
import { decideHandover } from './handover.js';
import { fold, sameUnitCode } from './catalog.js';
import { historyFor, projectCard, readMemory } from './memory.js';
import { prepareSearch } from './prepare.js';
import { ISO_DATE } from './dates.js';
import { EMPTY_COMPANY_PROFILE } from '../../../src/lib/companyProfile/format.js';
import {
  DEFAULT_ASSISTANT_SETTINGS, openingLine, refusedClaimsIn, replyLanguage, textLanguage, nameWords, ownWordsLanguage,
  type AssistantSettings,
} from '../../../src/lib/whatsappAgent/settings.js';
import { isStopConfirmation } from '../../../src/lib/whatsappAgent/builtInWords.js';
import { asksToReserve, DEFAULT_ASSISTANT_RULES, firstPreRule, fixedLine, greetedToday, greetingReply, isOptOutBy, refusedTopicsBy } from '../../../src/lib/whatsappAgent/rules.js';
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
        cache_read_input_tokens?: number | null;
        cache_creation_input_tokens?: number | null;
    };
    /** Anthropic answered through its server-side refusal fallback (provider.ts). */
    fallback?: { from: string | null; to: string | null; category: string | null };
}>;

/** The customer's language in one message: most of their words (textLanguage). */
export const languageOf = (text: string): Language => textLanguage(text);
const MEDIA_PLACEHOLDER = /\[MEDIA_UNTRANSCRIBED\]/g;
/** A person wrote in this chat, then gave it back, and the assistant has not written since. */
export function handedBackNow(ctx: Pick<AgentContext, 'resumed_at' | 'messages'>): boolean {
    const at = ctx.resumed_at ? Date.parse(ctx.resumed_at) : NaN;
    if (!Number.isFinite(at))
        return false;
    return ctx.messages.some(m => m.role === 'human' && Date.parse(m.at) <= at) && !ctx.messages.some(m => m.role === 'agent' && Date.parse(m.at) > at);
}
const HANDED_BACK_AGAIN = 'handed_back: the colleague gave this chat back to you and is no longer answering. The customer\'s messages since the colleague\'s last message are unanswered: answer them now in one short reply. Do not answer <no_reply>.';

/**
 * The chat's language: the customer's latest message with words of their own in it (ownWordsLanguage). The words of
 * the catalogue's project names do not count, so a message that only names a project keeps the chat's language from
 * the messages before it. A voice note or file nobody has read is a placeholder, not English, so it is skipped.
 * Arabic when nothing says otherwise.
 */
export function chatLanguage(messages: ReadonlyArray<{ role: string; text: string }>, projectNames: Iterable<string | null | undefined> = []): Language {
    const names = nameWords(projectNames);
    for (const message of [...messages].reverse()) {
        if (message.role !== 'customer')
            continue;
        const own = ownWordsLanguage(message.text.replace(MEDIA_PLACEHOLDER, ''), names);
        if (own)
            return own;
    }
    return 'ar';
}

// ---------------------------------------------------------------- the customer's opt-out
// The built-in words always apply, and a company can only add to them (src/lib/whatsappAgent/rules.ts).
// It runs before anything else and needs no model.
export const isOptOut = (text: string, rules = DEFAULT_ASSISTANT_RULES): boolean => isOptOutBy(rules, text);

/**
 * The one line a job seeker, vendor or partner gets (replay of 100 real chats, 9 Dec 2026: the model wrote its
 * own refusal 71 times in 10 chats). Fixed words, sent once per chat; after it the assistant stays silent there
 * and the chat is a person's task (tools.ts handoff_to_rep not_buying).
 */
export const NOT_BUYING_LINE: Record<Language, string> = {
    ar: 'شكراً لتواصلك. هذا الرقم مخصص لخدمة الراغبين في شراء المنازل، ووصّلنا رسالتك للفريق.',
    en: 'Thanks for reaching out. This line is for home buyers; we have passed your message to the team.',
};
/** The same, for someone looking for a home to rent from a company that rents (Property Management, runtime.ts). */
export const RENTING_LINE: Record<Language, string> = {
    ar: 'شكراً لتواصلك. وصّلنا طلبك لفريق التأجير، وسيتواصل معك.',
    en: 'Thanks for reaching out. We have passed your request to our leasing team, who will contact you.',
};
const notBuyingSent = (ctx: AgentContext) => ctx.messages.some(m => m.role === 'agent' && [...Object.values(NOT_BUYING_LINE), ...Object.values(RENTING_LINE)].some(line => m.text.trim() === line));

/**
 * Numbers a reply may only repeat back as a question: those that come from a voice-note transcript and nowhere else
 * (Stage 6, 9 Dec: long spoken Arabic prices were transcribed right 86% of the time, 1,094,000 came out 1,049,000).
 */
export function voiceOnlyNumbers(reply: string, tools: TurnTools, ctx: AgentContext): number[] {
    if (!ctx.messages.some(m => m.role === 'customer' && m.voice)) return [];
    const written = groundedNumbers([...tools.facts, ...ctx.colleague_answers.map(a => a.answer), ...ctx.messages.filter(m => m.role !== 'customer' || !m.voice).map(m => m.text)]);
    const spoken = groundedNumbers(ctx.messages.filter(m => m.role === 'customer' && m.voice).map(m => m.text));
    return numbersInText(reply).filter(n => n >= 1000 && spoken.has(n) && !written.has(n));
}

/**
 * What the assistant already asked, for the model: only the question sentences of its last replies, each once, and
 * none already in company_already_asked (12 Dec trim: the full last 30 replies were about a third of the turn's
 * own text). The repeated-question check still reads the full list (ctx.asked).
 */
export function askedQuestions(asked: readonly string[], alreadyListed: readonly string[] = []): string[] {
    const out: string[] = [];
    for (const reply of [...asked].reverse()) {
        for (const q of reply.match(/[^.!؟?\n]*[؟?]/g) ?? []) {
            const question = q.trim().slice(0, 200);
            if (question.length > 3 && !out.includes(question) && !alreadyListed.some(l => l.includes(question))) out.push(question);
        }
        if (out.length >= 10) break;
    }
    return out.slice(0, 10).reverse();
}

const SEND_CLAIM = 'No provider delivery receipt exists for this turn';
const STAGED_SENDS = new Set(['project', 'unit_plan', 'project_photos', 'brochure']);
/**
 * A file this turn staged is on its way, not delivered (live test, 12 Dec: «أرسلت لك المخطط» twice, so the turn
 * fell back to the hand-over line and the plan was never sent). Past tense becomes "sending now"; nothing else changes.
 */
export function sendingNotSent(reply: string): string {
    // Every past-tense form the delivery check refuses (live test 12 Dec 10:44: forms like «أرسلته لك» and
    // «وأرسلت» slipped past a word-boundary rule): «أرسلت…» → «أرسل…», «ارسلنا» → «نرسل».
    return reply
        .replace(/تم الإرسال/g, 'جاري الإرسال')
        .replace(/أرسلت/g, 'أرسل')
        .replace(/ارسلنا/g, 'نرسل')
        .replace(/بيوصلك (ملف|رابط)/g, 'أرسل لك $1')
        .replace(/\bI(?:'ve| have)? sent\b/gi, "I'm sending")
        .replace(/\b(?:has|have) been sent\b/gi, 'is coming now')
        .replace(/\b(?:is |are )?attached\b/gi, 'is coming now')
        .replace(/\b(?:is )?on its way\b/gi, 'is coming now')
        .replace(/\bsent\b/gi, 'sending');
}

/** The problems code can fix without changing a fact: the question count and the line count. */
const STYLE_ONLY = /^(One question only|too many questions: |too many lines: )/;
/**
 * The replay reruns (9 Dec): about 20 good replies became the hand-over line only because the rewrite still asked two
 * questions or ran to five lines. After the one rewrite, code trims instead: it keeps the LAST question, drops the
 * other question sentences (asks, not facts), and joins lines past the fourth. The result is checked again in full.
 */
export function trimStyle(reply: string): string {
    const sentences = reply.match(/[^.!؟?\n]+(?:[.!؟?]+|\n|$)|\n/g) ?? [reply];
    const isQuestion = (s: string) => questionMarks(s) > 0;
    const last = sentences.map(isQuestion).lastIndexOf(true);
    const kept = sentences.filter((s, i) => !isQuestion(s) || i === last).join('');
    const lines = kept.split('\n').map(l => l.trim()).filter(Boolean);
    return (lines.length > 4 ? [...lines.slice(0, 3), lines.slice(3).join(' ')] : lines).join('\n');
}

const fallbackText = (lang: Language) => (lang === 'ar' ? 'أحتاج أتأكد من هالنقطة مع زميلي، وبيتابع معك.' : 'A colleague will check this and follow up with you.');

/** The turn's reply checks. The number checks are locked: no setting relaxes them. */
export function checkAgentReply(reply: string, tools: TurnTools, ctx: AgentContext, settings: AssistantSettings = ctx.settings ?? DEFAULT_ASSISTANT_SETTINGS): string[] {
    const facts = [...tools.facts, ...ctx.colleague_answers.map(a => a.answer), ...ctx.messages.filter(m => m.role === 'customer').map(m => m.text)];
    // The only links a reply may carry are ones this turn's tools returned (project_location's map link).
    const allowedLinks = [...JSON.stringify(tools.facts).matchAll(/https?:\/\/[^\s"\\]+/g)].map(m => m[0]);
    const result = checkReply(reply, { lang: ctx.language, grounded: groundedNumbers(facts), distancesMeasured: false, allowFormal: settings.tone === 'formal', allowedLinks });
    const problems = [...result.problems];
    if (questionMarks(reply) > 1)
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
    if (ISO_DATE.test(reply))
        problems.push(ctx.language === 'en' ? 'Write dates as month and year in words (November 2026), never 2026-11-01' : 'Write dates as month and year in words (نوفمبر 2026), never 2026-11-01');
    const voice = voiceOnlyNumbers(reply, tools, ctx);
    if (voice.length && !/[؟?]/.test(reply))
        problems.push(`The number ${voice.join(', ')} came from a voice note and may be misheard: repeat it back and ask the customer to confirm it before using it`);
    return problems;
}

/** Token diet (12 Dec 2026): the turn input leaves out empty lists, empty objects and nulls; absent means none. */
export const dropEmpty = (o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) ? v.length === 0 : typeof v === 'object' && Object.keys(v as object).length === 0)));

/**
 * The tool list as the model receives it (token diet, 12 Dec 2026): the same tools without additionalProperties
 * and empty required lists, about 300 input tokens less per call. tools.ts still refuses any input key the full
 * schema does not list, so nothing the model may send changes.
 */
export const WIRE_TOOLS = AGENT_TOOLS.map(t => {
    const { additionalProperties: _closed, required, ...schema } = t.input_schema as typeof t.input_schema & { required?: string[] };
    return { ...t, input_schema: { ...schema, ...(required?.length ? { required } : {}) } };
}) as unknown as typeof AGENT_TOOLS;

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
    let usage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, model_calls: 0 };
    let problems: string[] = [];
    let modelUsed = false;
    let aiPaused = false;
    // The line that confirms a stop is the assistant's side of the chat, but not an answer it gave.
    const replied = (m: AgentContext['messages'][number]) => m.role === 'agent' && !isStopConfirmation(m.text);
    const firstReply = !ctx.messages.some(replied);
    // The welcome opens a conversation only when nobody from the company has written yet: joining a chat a
    // rep already handled must not greet mid-conversation (Stage 5 replay on real chats, 9 Dec).
    const companySpoke = ctx.messages.some(m => replied(m) || m.role === 'human') || !!ctx.memory;
    const opening = !companySpoke ? openingLine(settings, company, language, ctx.inside_team_hours ?? true) : null;
    /** The reservation words reached the model (above): whatever it planned, the customer must reach a request or a person. */
    let reservationToModel = false;
    const reservationNet = () => {
        if (reservationToModel && !tools.isStopped() && !tools.actions.some(a => a.kind === 'reserve_request' || a.kind === 'handoff'))
            tools.handover('reservation', 'The customer asked to reserve: ' + raw.slice(0, 400));
    };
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
    // The customer came back after a stop: the greeting reply, with no model. With greetings off the model answers,
    // without the tool that stops: the history above this message says «stop», and it would stop them again.
    const cameBack = rule.kind === 'opt_back';
    if (cameBack && rule.greeting)
        return make(greetingReply(rules, settings, company, language, ctx.inside_team_hours ?? true));
    // 2. The people this line does not sell to, by the manager's choice.
    if (rule.kind === 'broker') {
        tools.handover('broker', 'An outside broker wrote to the line.', rule.policy === 'handover');
        return make(fixedLine(rules, rule.policy === 'decline' ? 'broker' : 'handover', language, company, settings));
    }
    // 3. A reason the manager ticked, in the customer's own words.
    if (rule.kind === 'handover') {
        // A reservation naming a unit («ابي أحجز الشقة U-49283») becomes the reservation request itself, as
        // reserve_request makes it, before the hand-over (scenario lab, 10 Dec: the request list stayed empty).
        const named = rule.trigger === 'reservation' && await reserveNamedUnit(tools, ctx, raw);
        // Asking to reserve on a project, named now or already sent («أحجز شقة من اللي أرسلتها»), goes to the model, which
        // finds the unit and asks for it with reserve_request, in either language (scenario lab, 16 Dec: E1). A bare «ابي أحجز»
        // with nothing to reserve, and every payment or deposit question («عربون», «رقم الحساب»), still goes to a person.
        reservationToModel = rule.trigger === 'reservation' && !named && asksToReserve(raw) && reservationHasSubject(ctx, raw);
        if (!reservationToModel) {
            if (!tools.isStopped())
                tools.handover(rule.trigger, 'The customer wrote: ' + raw.slice(0, 400));
            return make(fixedLine(rules, 'handover', language, company, settings));
        }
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
    // The fixed refusal goes out once per chat. When the customer comes back to the topic, the model says
    // it plainly in its own words and offers the team, instead of the same line again (lab, 9 Dec).
    const refusalLine = refusedNow.length ? fixedLine(rules, 'refusal', language, company, settings) : null;
    const refusalSaid = !!refusalLine?.trim() && ctx.messages.some(m => m.role === 'agent' && m.text.includes(refusalLine.trim()));
    const lead = refusalLine && !refusalSaid ? refusalLine : opening;
    // Projects this chat already named or received: code resolves them, so the model does not spend a
    // round on find_project every message (lab 9 Dec: find_project ran on almost every turn).
    const chatText = fold(ctx.messages.map(m => m.text).join(' \n '));
    // v2 prepare step: each named project comes as a short card (types, "from" prices, which features
    // exist), and the cards count as facts for the number check like a tool result.
    const knownProjects = ctx.projects.filter(p => ctx.sent_projects.includes(p.id) || !!ctx.staff_sent?.projects.some(x => x.project_id === p.id) || (!!p.name && chatText.includes(fold(p.name)))).slice(0, 4).map(p => projectCard(ctx, p));
    for (const card of knownProjects) tools.facts.push(card);
    // v2 prepare step: wishes the new messages state are searched by code before the model starts.
    // It runs as a real search, so send_units may use its units; a misread costs only this hint.
    let preparedSearch: Record<string, unknown> | null = null;
    const prepared = relayTurn ? null : prepareSearch(ctx);
    if (prepared) {
        try { preparedSearch = { read_from: prepared.read_from, criteria: prepared.criteria, result: await tools.execute('search', prepared.criteria as Record<string, unknown>) }; }
        catch { preparedSearch = null; }
    }
    // v2 memory: a long chat is read as its rolling summary, the last MEMORY_WINDOW messages and every older
    // one the summary does not hold yet. Normally none: the summary is brought up to the window after each turn.
    const memory = readMemory(ctx.memory);
    const { history, cut, gap } = historyFor(ctx.messages, memory, config.maxHistory);
    // Replay C088 #8, C089 #4: the reply answered an older message or re-asked what a colleague had just asked.
    // The company's last message (a colleague's or the assistant's) and the questions the company already put
    // in this chat are handed over explicitly.
    const lastCompany = [...ctx.messages].reverse().find(m => m.role !== 'customer');
    const companyQuestions = ctx.messages.filter(m => m.role !== 'customer' && /[؟?]/.test(m.text)).slice(-6).map(m => m.text.slice(0, 300));
    // A person wrote, then gave the chat back, and the assistant has not spoken since (lab D4, 16 Dec): without being
    // told, the model read the colleague's message as theirs to answer and stayed silent on the customer's questions.
    const handedBack = handedBackNow(ctx);
    const messages: ModelMessage[] = [{ role: 'user', content: JSON.stringify(dropEmpty({ now: ctx.now, language, ...(memory ? { memory: { summary: memory.summary, facts: memory.facts } } : {}), ...(memory && (cut || gap) ? { history_gap: 'Some messages between memory and history are not shown.' } : {}), history, ...(lastCompany ? { last_company_message: { from: lastCompany.role === 'agent' ? 'assistant' : 'colleague', text: lastCompany.text.slice(0, 600) } } : {}), ...(companyQuestions.length ? { company_already_asked: companyQuestions } : {}), known_projects: knownProjects, ...(preparedSearch ? { prepared_search: preparedSearch } : {}), calls: ctx.calls.map(c => (c.summary ? { ...c, transcript: undefined } : { ...c, transcript: c.transcript?.slice(0, 800) })), profiles: ctx.profiles, main_project: ctx.main_project, original_attribution: ctx.original_attribution, commitments: ctx.commitments, asked: askedQuestions(ctx.asked, companyQuestions), sent_projects: ctx.sent_projects, ...(ctx.staff_sent?.projects.length || ctx.staff_sent?.media.images || ctx.staff_sent?.media.documents || ctx.staff_sent?.media.videos || ctx.staff_sent?.media.location_links ? { staff_sent: ctx.staff_sent } : {}), ...(ctx.client_interest?.length ? { client_interest: ctx.client_interest } : {}), pending_questions: ctx.pending_questions, colleague_answers: ctx.colleague_answers, refused_now: refusedNow, ...(refusalSaid ? { refusal_already_sent: true } : {}), ...(relayTurn ? { trigger: 'colleague_answer' } : {}), ...(handedBack ? { handed_back: true } : {}) })) }];
    const signal = AbortSignal.timeout(limits.deadlineMs);
    // Prompt in three parts, stable first so the prompt cache reuses the longest start: core rules (same
    // for every company), tool guidance (same while the tool list is), then this company's settings.
    const system = joinPromptParts([coreRules(), toolGuidance(cameBack ? AGENT_TOOLS.filter(t => t.name !== 'end_conversation') : AGENT_TOOLS), companyPart(settings, company, rules, ctx.renting === true)]);
    const wireTools = (cameBack ? WIRE_TOOLS.filter(t => t.name !== 'end_conversation') : WIRE_TOOLS) as typeof WIRE_TOOLS;
    let rewritten = false, askedAgain = false;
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
        reservationNet();
        return make(reply, { opening: lead });
    };
    try {
        for (let round = 0; round < limits.rounds; round++) {
            if (signal.aborted)
                throw new Error('Turn deadline exceeded');
            modelUsed = true;
            const response = await generate({ system, messages, tools: wireTools, signal });
            // All input counted: uncached, read from the cache and written to it (12 Dec: only uncached was kept).
            usage = { input_tokens: usage.input_tokens + (response.usage?.input_tokens ?? 0), output_tokens: usage.output_tokens + (response.usage?.output_tokens ?? 0),
                cache_read_tokens: usage.cache_read_tokens + (response.usage?.cache_read_input_tokens ?? 0), cache_write_tokens: usage.cache_write_tokens + (response.usage?.cache_creation_input_tokens ?? 0), model_calls: usage.model_calls + 1 };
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
                        if (!wireTools.some(t => t.name === call.name) && call.name === 'end_conversation')
                            throw new Error('Not offered in this turn');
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
            // A non-buyer gets the fixed line once; any later turn in the chat is silent (the team has the task).
            const notBuying = tools.actions.find(a => a.kind === 'handoff' && a.reason === 'not_buying');
            if (notBuying)
                return make(notBuyingSent(ctx) ? null : (notBuying.kind === 'handoff' && notBuying.intent === 'rent' ? RENTING_LINE : NOT_BUYING_LINE)[language]);
            if (reply === '<no_reply>' || !reply) {
                // Handed back: the customer's messages since the colleague are the assistant's to answer. Asked once more.
                if (handedBack && !relayTurn && !rewritten && !askedAgain) {
                    askedAgain = true;
                    messages.push({ role: 'user', content: HANDED_BACK_AGAIN });
                    continue;
                }
                if (!relayTurn) {
                    reservationNet();
                    return make(null, { opening: lead });
                }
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
            if (rewritten) {
                // Only style left after the rewrite: trim in code and check again, rather than lose the reply.
                // A "sent" claim about a file this turn staged is wording too: it becomes "sending now".
                const staged = tools.actions.some(a => STAGED_SENDS.has(a.kind));
                if (problems.every(p => STYLE_ONLY.test(p) || (staged && p === SEND_CLAIM))) {
                    const trimmed = trimStyle(staged ? sendingNotSent(reply) : reply);
                    const left = trimmed ? checkAgentReply(trimmed, tools, turn, settings) : ['empty message'];
                    if (!left.length)
                        return finish(trimmed);
                    problems = left;
                }
                break;
            }
            rewritten = true;
            // The replay of 100 real clients (9 Dec): 22 good replies were lost because the rewrite still
            // asked two questions. Say exactly what one question means.
            const how = (problems.includes('One question only')
                ? ' The whole reply may contain exactly one question mark (؟ or ?): keep the single most useful question at the end and turn any other question into a plain statement.'
                : '') + (problems.includes(SEND_CLAIM) ? ' A file you staged is being sent now, not delivered: say «أرسل لك الحين» or «جهّزت لك», never «أرسلت».' : '');
            messages.push({ role: 'user', content: 'Rewrite only the final reply. Do not call further tools. Correct these issues: ' + problems.join('; ') + '.' + how });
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

/** A reservation with something to reserve: a project named in these words, or one this chat already sent. */
export function reservationHasSubject(ctx: AgentContext, raw: string): boolean {
    const said = fold(raw);
    return ctx.sent_projects.length > 0 || !!ctx.staff_sent?.projects.length || ctx.projects.some(p => !!p.name && said.includes(fold(p.name)));
}
/** Words that could be a unit code: letters, digits and dashes with at least two digits («U-49283», "G-101"). */
const CODE_LIKE = /[\p{L}\d]+(?:-[\p{L}\d]+)*/gu;
/**
 * The unit the customer named in this message or one of their last few, staged as a reservation request (search,
 * then reserve_request: the same checks and the same rep task as when the model calls it). Nothing when no
 * offered unit was named, or the unit is no longer available: the hand-over then goes on as before.
 */
export async function reserveNamedUnit(tools: TurnTools, ctx: AgentContext, raw: string): Promise<boolean> {
    const said = [raw, ...ctx.messages.filter(m => m.role === 'customer').slice(-6).reverse().map(m => m.text)];
    for (const text of said) {
        for (const token of text.match(CODE_LIKE) ?? []) {
            if (!/\d.*\d/.test(token) || token.length < 3) continue;
            const unit = ctx.units.find(u => sameUnitCode(u.code, token)) ?? (ctx.offers ?? []).find(o => sameUnitCode(o.unit_code, token));
            if (!unit) continue;
            const projectId = unit.project_id, unitId = 'unit_id' in unit ? unit.unit_id : unit.id, code = 'unit_code' in unit ? unit.unit_code : unit.code;
            try {
                await tools.execute('search', { project_id: projectId, unit_code: code });
                await tools.execute('reserve_request', { project_id: projectId, unit_id: unitId, customer_evidence: raw });
                return true;
            } catch { return false; }
        }
    }
    return false;
}
