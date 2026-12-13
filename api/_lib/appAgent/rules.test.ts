/**
 * The rules before the AI (src/lib/whatsappAgent/rules.ts) reaching the turn: today's behaviour with
 * no saved rules, each editable rule when a company changes it, and the three faults fixed (a saved
 * budget handing over every reply, a bare greeting answered again the same day, the two config keys).
 */
import { describe, it, expect, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { planAgentTurn, isOptOut, type Generate, type ModelBlock } from './brain.js';
import { appSystemPrompt } from './prompt.js';
import { TurnTools } from './tools.js';
import { EMPTY_COMPANY_PROFILE } from '../../../src/lib/companyProfile/format.js';
import { DEFAULT_ASSISTANT_SETTINGS as DEFAULTS, brokerDeclineLine, handoverLine, refusalLine, type AssistantSettings } from '../../../src/lib/whatsappAgent/settings.js';
import {
  BUILT_IN_COUNTS, BUILT_IN_OPT_OUT_EXACT, DEFAULT_ASSISTANT_RULES, DEFAULT_OPT_OUT_EXACT, DEFAULT_OPT_OUT_PHRASES, DEFAULT_VISIT_TIMEZONE, DEFAULT_WAIT_SECONDS, firstPreRule, wholeMessageStop, fixedLine, timedCallAsk, greetedToday, isBareGreetingBy, isOptOutBy, handoverSignalsBy,
  readAssistantRules, rulesPayload, rulesProblem, type AssistantRules,
} from '../../../src/lib/whatsappAgent/rules.js';
import { EXTRA_OPT_OUT_PHRASES, STOP_CONFIRMATION_TEXT } from '../../../src/lib/whatsappAgent/builtInWords.js';
import { whatsappAgent as config } from '../../../config/runtimeBindings.js';

const company = { ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة الاختبار', display_name_en: 'Sample Developer' };
const settings = (patch: Partial<AssistantSettings> = {}): AssistantSettings => ({ ...DEFAULTS, ...patch });
const rules = (edit: (r: AssistantRules) => void = () => {}): AssistantRules => { const r = readAssistantRules({}); edit(r); return r; };
const NOW = '2026-10-06T16:00:00+03:00';
const ctx = (text: string, patch: Partial<AgentContext> = {}): AgentContext => ({
  session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: /[ء-ي]/.test(text) ? 'ar' : 'en', company, settings: settings(), inside_team_hours: true,
  messages: [{ id: 'm', role: 'customer', text, at: '2026-10-06T15:59:00+03:00' }],
  calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [],
  projects: [{ id: 'p1', name: 'Test One', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' }],
  units: [{ id: 'u1', project_id: 'p1', code: 'U-1', type: 'villa', bedrooms: 4, area: 300, price: 2100000, floor: '1', components: [], revision: '1' }],
  ...patch,
});
const text = (t: string): ModelBlock => ({ type: 'text', text: t });
const script = (...turns: ModelBlock[][]): Generate => vi.fn(async () => ({ content: turns.shift() ?? [text('<no_reply>')], usage: { input_tokens: 1, output_tokens: 1 } }));
const never = () => vi.fn<Generate>(async () => { throw new Error('The model must not be called'); });
const OLD_OPT_OUT = /لا تتواصل|لا ترسل|لا تراسل|وقف الرسائل|ايقاف الرسائل|إيقاف الرسائل|الغاء الاشتراك|إلغاء الاشتراك|unsubscribe|stop messaging|^stop[!.]?$|^إيقاف[!.]?$|^ايقاف[!.]?$/i;
const OLD_GREETING = /^(?:السلام عليكم(?: ورحمة الله(?: وبركاته)?)?|هلا|مرحبا|أهلا|hello|hi|hey)[! .،]*$/i;

describe('no saved rules: today\'s behaviour', () => {
  const samples = ['stop', 'Stop.', 'STOP!', 'إيقاف', 'ايقاف', 'لا ترسلون لي', 'وقف الرسائل لو سمحت', 'please unsubscribe me', 'stop messaging me', 'stop by tomorrow', 'bus stop near the project',
    'لا تتواصلوا معي', 'كيف الحال', 'ابي شقة', 'إلغاء الاشتراك', 'السلام عليكم', 'هلا!', 'مرحبا .', 'hello', 'Hi', 'hey there', 'السلام عليكم ورحمة الله وبركاته', 'هلا ابي شقة'];
  it('stops on the same messages as the old opt-out pattern', () => {
    for (const s of samples) expect(isOptOutBy(DEFAULT_ASSISTANT_RULES, s), s).toBe(OLD_OPT_OUT.test(s.trim()));
    expect(isOptOut('stop')).toBe(true);
  });
  it('still counts every old bare greeting, and now the real-chat ones (v2, 9 Dec)', () => {
    for (const s of samples) if (OLD_GREETING.test(s)) expect(isBareGreetingBy(DEFAULT_ASSISTANT_RULES, s), s).toBe(true);
    for (const s of ['مساء النور', 'وعليكم السلام ورحمة الله', 'يعطيك العافية', 'صباح الخير', 'السلام عليكم مساء الخير يالغالي', 'هلا والله اخوي', 'حياك الله', 'Good morning!'])
      expect(isBareGreetingBy(DEFAULT_ASSISTANT_RULES, s), s).toBe(true);
    for (const s of ['السلام عليكم ابي شقة', 'كيف الحال', 'مهتم بمشروع مينا', 'مساء الخير كم السعر؟', 'hello, any villas?', 'تمام'])
      expect(isBareGreetingBy(DEFAULT_ASSISTANT_RULES, s), s).toBe(false);
  });
  it('stops on the wider stop phrases, but a polite no is not an opt-out', () => {
    for (const s of ['احذفوا رقمي لو سمحت', 'لا عاد ترسل', 'please remove my number', 'لا تزعجوني']) expect(isOptOutBy(DEFAULT_ASSISTANT_RULES, s), s).toBe(true);
    for (const s of ['لا شكرا', 'مو مهتم', 'ارسلي الموقع']) expect(isOptOutBy(DEFAULT_ASSISTANT_RULES, s), s).toBe(false);
  });
  it('hears the real ways customers asked for a person', () => {
    for (const s of ['ابي احد يكلمني', 'تواصل معي لو سمحت', 'ممكن رقم مدير التسويق', 'ارسلي رقمكم']) expect(handoverSignalsBy(DEFAULT_ASSISTANT_RULES, s), s).toContain('person_ask');
    expect(handoverSignalsBy(DEFAULT_ASSISTANT_RULES, 'كم رقم الوحدة؟')).not.toContain('person_ask');
  });
  it('keeps today\'s fixed lines, waiting time and time zone, from the product config', () => {
    for (const lang of ['ar', 'en'] as const) {
      expect(fixedLine(undefined, 'handover', lang)).toBe(handoverLine(lang));
      expect(fixedLine(DEFAULT_ASSISTANT_RULES, 'refusal', lang)).toBe(refusalLine(lang));
      expect(fixedLine(DEFAULT_ASSISTANT_RULES, 'broker', lang)).toBe(brokerDeclineLine(lang));
    }
    expect(DEFAULT_WAIT_SECONDS).toBe(config.debounceSeconds);
    expect(DEFAULT_VISIT_TIMEZONE).toBe(config.timezone);
    expect(appSystemPrompt(company, settings())).toContain('exact time in local time (UTC+3)');
    expect(appSystemPrompt(company, settings(), DEFAULT_ASSISTANT_RULES)).toBe(appSystemPrompt(company, settings()));
  });
  it('never loses a built-in opt-out word, whatever was saved', () => {
    const read = readAssistantRules({ opt_out_phrases: [], opt_out_exact: ['قف'] });
    expect(isOptOutBy(read, 'unsubscribe')).toBe(true);
    expect(isOptOutBy(read, 'قف')).toBe(true);
    expect(rulesProblem(rules((r) => { r.opt_out_phrases = r.opt_out_phrases.filter((w) => w !== 'unsubscribe'); }))).toEqual({ kind: 'opt_out_removed' });
  });
});

describe('«وقف» alone (Saad, 13 Dec)', () => {
  const STOPS = ['وقف', 'وقف.', 'وقف؟', 'وقف?', 'وقف!', 'وقف…', 'وقف،', '  وقف  ', 'وقف\n', '«وقف»', 'وَقِف', 'وقّف', 'وَقْفٌ', 'وقـــف', '\u200Fوقف\u200F', 'و\u200Fقف'];
  const OTHERS = ['وقف الأرض', 'الأرض وقف', 'عندي وقف', 'وين أوقف السيارة', 'موقف', 'الوقف', 'أوقف', 'اوقف', 'وقف الموعد', 'وقفت عند المشروع', 'و قف', 'وقف 1'];
  it.each(STOPS)('«%s» stops the assistant with no model call and no reply', async (said) => {
    const plan = await planAgentTurn(ctx(said), never());
    expect(plan.actions).toEqual([{ kind: 'stop', reason: 'customer_opt_out' }]);
    expect(plan.reply).toBeNull();
    // The settings screen's try panel runs the same order, and says it was a built-in word.
    expect(firstPreRule({ text: said, settings: settings(), rules: rules(), handsOver: () => false, greetedToday: false })).toEqual({ kind: 'opt_out', word: null });
  });
  it.each(OTHERS)('«%s» is not a stop', (said) => { expect(isOptOutBy(DEFAULT_ASSISTANT_RULES, said)).toBe(false); });
  it('is built in: counted and listed as locked, with nothing for a company to save', () => {
    expect(BUILT_IN_OPT_OUT_EXACT).toEqual([...DEFAULT_OPT_OUT_EXACT, 'وقف']);
    expect(BUILT_IN_COUNTS.opt_out).toBe(DEFAULT_OPT_OUT_PHRASES.length + EXTRA_OPT_OUT_PHRASES.length + BUILT_IN_OPT_OUT_EXACT.length);
    expect(rulesPayload(rules()).opt_out_exact).toEqual([...DEFAULT_OPT_OUT_EXACT]);
    expect(rulesProblem(rules())).toBeNull();
  });
  it('a company that already added it keeps working, in either list', () => {
    const whole = readAssistantRules({ opt_out_exact: ['stop', 'إيقاف', 'ايقاف', 'وقف'] });
    expect(isOptOutBy(whole, 'وقف')).toBe(true);
    expect(isOptOutBy(whole, 'عندي وقف')).toBe(false);
    expect(rulesProblem(whole)).toBeNull();
    const anywhere = rules((x) => { x.opt_out_phrases.push('وقف'); });
    expect(isOptOutBy(anywhere, 'وقف')).toBe(true);
    expect(isOptOutBy(anywhere, 'وقف لو سمحت')).toBe(true);
  });
});

describe('the whole message as a stop, and the way back', () => {
  it.each(['stop', 'STOP!', 'إيقاف', 'إيقاف؟', 'وقف', '«وقّف»', 'لا ترسل', 'الغاء الاشتراك.', 'unsubscribe', 'remove my number', 'opt-out'])('«%s» is a built-in stop', (said) => expect(wholeMessageStop(rules(), said)).toEqual({ word: null }));
  it.each(['', '؟', 'وقف الرسائل لو سمحت', 'لا ترسل لي شقق', 'عندي وقف', 'stop by tomorrow', 'ابي شقة', 'خلاص'])('«%s» is not', (said) => expect(wholeMessageStop(rules(), said)).toBeNull());
  it('names the company\'s own word, from either list, only as the whole message', () => {
    const r = rules((x) => { x.opt_out_exact.push('خلاص'); x.opt_out_phrases.push('لا تزعجنا', 'وقف'); });
    expect([wholeMessageStop(r, 'خلاص.'), wholeMessageStop(r, 'لا تزعجنا!'), wholeMessageStop(r, 'وقف'), wholeMessageStop(r, 'خلاص ابي الفيلا')]).toEqual([{ word: 'خلاص' }, { word: 'لا تزعجنا' }, { word: null }, null]);
  });
  const first = (text: string, r = rules(), s = settings()) => firstPreRule({ text, settings: s, rules: r, handsOver: () => true, greetedToday: true });
  it.each(['START', 'start.', 'اشتراك', ' اشتراك! '])('«%s» is the way back, however often it greeted today', (said) => expect(first(said)).toEqual({ kind: 'opt_back', greeting: true }));
  it.each(['كم الاشتراك', 'start with the villa', 'ابي اشتراك'])('«%s» is not', (said) => expect(first(said).kind).not.toBe('opt_back'));
  it('stands after the stop and before brokers, hand-over and greetings, even when a company uses the word there', () => {
    const own = rules((x) => { x.broker.words.push('start'); x.signals.person_ask.push('start'); x.greeting.words.push('start'); });
    expect(first('start', own, settings({ broker_policy: 'decline' }))).toEqual({ kind: 'opt_back', greeting: true });
    expect(first('start', rules((x) => { x.opt_out_exact.push('start'); }))).toEqual({ kind: 'opt_out', word: 'start' });
    expect(first('start', rules((x) => { x.greeting.enabled = false; }))).toEqual({ kind: 'opt_back', greeting: false });
  });
  it('the confirmation is no greeting of today, in either line\'s wording', () => {
    const said = (text: string) => greetedToday([{ role: 'agent', at: NOW, text }], NOW, rules());
    expect([said(STOP_CONFIRMATION_TEXT), said('تم إيقاف رسائلنا الجماعية لك. للعودة اكتب: اشتراك'), said('حياك الله')]).toEqual([false, false, true]);
  });
});

describe('a company\'s own rules', () => {
  it('adds opt-out words, anywhere or as the whole message', async () => {
    const r = rules((x) => { x.opt_out_phrases.push('لا تزعجوني'); x.opt_out_exact.push('خلاص'); });
    const plan = await planAgentTurn(ctx('تكفون لا تزعجوني', { rules: r }), never());
    expect(plan.actions).toContainEqual(expect.objectContaining({ kind: 'stop' }));
    expect(isOptOutBy(r, 'خلاص.')).toBe(true);
    expect(isOptOutBy(r, 'خلاص ابي الفيلا')).toBe(false);
  });
  it('answers a bare greeting with its own reply, or not at all when switched off', async () => {
    const own = rules((x) => { x.greeting.reply_ar = 'هلا وغلا في {{company}}'; x.greeting.words.push('يا هلا'); });
    expect((await planAgentTurn(ctx('يا هلا', { rules: own }), never())).reply).toBe('هلا وغلا في شركة الاختبار');
    const off = rules((x) => { x.greeting.enabled = false; });
    const generate = script([text('حياك، وش تدور عليه؟')]);
    expect((await planAgentTurn(ctx('السلام عليكم', { rules: off }), generate)).model_used).toBe(true);
  });
  it('detects brokers by its own words, and not at all when switched off', async () => {
    const r = rules((x) => { x.broker.words.push('مكتب تسويق'); });
    const plan = await planAgentTurn(ctx('معك مكتب تسويق عقاري', { rules: r, settings: settings({ broker_policy: 'decline' }) }), never());
    expect(plan.reply).toBe(brokerDeclineLine('ar'));
    const own = rules((x) => { x.broker.words.push('مكتب تسويق'); x.lines.broker_ar = 'نعتذر، الرقم للمشترين فقط.'; });
    expect((await planAgentTurn(ctx('معك مكتب تسويق عقاري', { rules: own, settings: settings({ broker_policy: 'decline' }) }), never())).reply).toBe('نعتذر، الرقم للمشترين فقط.');
    const off = rules((x) => { x.broker.enabled = false; });
    expect(firstPreRule({ text: 'انا وسيط عقاري', settings: settings(), rules: off, handsOver: () => false, greetedToday: false })).toEqual({ kind: 'model' });
  });
  it('hands over on a signal\'s added words, with its own line', async () => {
    const r = rules((x) => { x.signals.person_ask.push('ابي المشرف'); x.lines.handover_ar = 'بيكلمك واحد من الفريق.'; });
    const plan = await planAgentTurn(ctx('لو سمحت ابي المشرف', { rules: r }), never());
    expect(plan.actions).toContainEqual(expect.objectContaining({ kind: 'handoff', reason: 'person_ask' }));
    expect(plan.reply).toBe('بيكلمك واحد من الفريق.');
    // An unticked signal's words do nothing.
    const untick = rules((x) => { x.signals.multi_unit.push('شقتين'); });
    expect(firstPreRule({ text: 'ابي شقتين', settings: settings(), rules: untick, handsOver: (t) => DEFAULTS.handover.triggers.includes(t), greetedToday: false }).kind).toBe('model');
  });
  it('refuses a topic by its added words, with its own refusal line', async () => {
    const r = rules((x) => { x.topics.legal.push('الصك'); x.lines.refusal_ar = 'هذا خارج ما أقدر أساعد فيه.'; });
    const plan = await planAgentTurn(ctx('وش وضع الصك؟', { rules: r }), script([text('<no_reply>')]));
    expect(plan.opening).toBe('هذا خارج ما أقدر أساعد فيه.');
    expect(firstPreRule({ text: 'وش وضع الصك؟', settings: settings({ refused_topics: [] }), rules: r, handsOver: () => false, greetedToday: false }).kind).toBe('model');
  });
  it('matches a company\'s own words as whole words only, and refuses short ones', () => {
    const r = rules((x) => { x.opt_out_phrases.push('وقف'); x.signals.person_ask.push('المشرف'); });
    expect(isOptOutBy(r, 'عندكم موقف سيارات؟')).toBe(false);
    expect(isOptOutBy(r, 'وقف لو سمحت')).toBe(true);
    expect(firstPreRule({ text: 'وين المشرفين؟', settings: settings(), rules: r, handsOver: () => true, greetedToday: false }).kind).toBe('model');
    expect(firstPreRule({ text: 'ابي المشرف', settings: settings(), rules: r, handsOver: () => true, greetedToday: false })).toEqual({ kind: 'handover', trigger: 'person_ask', word: 'المشرف' });
    expect(rulesProblem(rules((x) => { x.broker.words.push('سم'); }))).toEqual({ kind: 'short_word', word: 'سم' });
    expect(rulesProblem(rules((x) => { x.broker.words.push('سم ع'); }))).toBeNull();
  });
  it('uses the visit time zone for visit times and the prompt', () => {
    const dubai = rules((x) => { x.visit_timezone = 'Asia/Dubai'; });
    expect(appSystemPrompt(company, settings(), dubai)).toContain('exact time in local time (UTC+4)');
    const tools = new TurnTools(ctx('زيارة بكرة', { rules: dubai }));
    const visit = (at: string) => tools.execute('book_visit', { project_id: 'p1', at, customer_evidence: 'زيارة بكرة' });
    return Promise.all([
      expect(visit('2026-10-07T17:00:00+03:00')).rejects.toThrow(/local date/),
      expect(visit('2026-10-07T17:00:00+04:00')).resolves.toMatchObject({ status: 'request_only' }),
    ]);
  });
  it('refuses lines that cannot reach a customer', () => {
    expect(rulesProblem(rules((x) => { x.lines.handover_en = 'Call 0500000000'; }))).toMatchObject({ kind: 'line', key: 'handover_en', problem: 'number' });
    expect(rulesProblem(rules((x) => { x.greeting.reply_ar = 'زورونا www.example.com'; }))).toMatchObject({ kind: 'line', key: 'greeting_reply_ar', problem: 'link' });
    expect(rulesProblem(rules((x) => { x.wait_seconds = 2; }))).toEqual({ kind: 'wait' });
    expect(rulesProblem(rules())).toBeNull();
  });
});

describe('the faults fixed', () => {
  const highBudget = settings({ handover: { ...DEFAULTS.handover, triggers: ['person_ask', 'complaint', 'high_budget'], budget_line: 2000000 } });
  const profiles = [{ id: 'p', name: 'Me', preferences: { budget: { max: 3000000 } } }];
  const earlier = [{ id: 'a0', role: 'agent' as const, text: 'حياك', at: '2026-10-06T10:00:00+03:00' }, { id: 'c0', role: 'customer' as const, text: 'ابي فيلا', at: '2026-10-06T10:01:00+03:00' }];
  it('a saved budget above the line hands over once, on the first reply, not after every reply', async () => {
    const first = await planAgentTurn(ctx('وش عندكم؟', { settings: highBudget, profiles }), script([text('عندنا فلل في الشمال.')]));
    expect(first.actions).toContainEqual(expect.objectContaining({ kind: 'handoff', reason: 'high_budget' }));
    const later = await planAgentTurn(ctx('وش عندكم؟', { settings: highBudget, profiles, messages: [...earlier, { id: 'm', role: 'customer', text: 'وش عندكم؟', at: '2026-10-06T15:59:00+03:00' }] }),
      script([{ type: 'tool_use', id: 't', name: 'search_projects', input: { budget_max: 3000000 } }], [text('عندنا فلل في الشمال.')]));
    expect(later.actions.some((a) => a.kind === 'handoff')).toBe(false);
  });
  it('a new budget above the line stated later still hands over', async () => {
    const plan = await planAgentTurn(ctx('ميزانيتي 2500000', { settings: highBudget, profiles: [], messages: [...earlier, { id: 'm', role: 'customer', text: 'ميزانيتي 2500000', at: '2026-10-06T15:59:00+03:00' }] }),
      script([{ type: 'tool_use', id: 't', name: 'search_projects', input: { budget_max: 2500000 } }], [text('عندنا فيلا في الشمال.')]));
    expect(plan.actions).toContainEqual(expect.objectContaining({ kind: 'handoff', reason: 'high_budget' }));
  });
  it('a bare greeting gets the fixed greeting once a day; later the same day the model carries on', async () => {
    const fresh = await planAgentTurn(ctx('السلام عليكم'), never());
    expect(fresh.model_used).toBe(false);
    expect(fresh.reply).toContain('حياك الله');
    const sameDay = [...earlier, { id: 'm', role: 'customer' as const, text: 'السلام عليكم', at: '2026-10-06T15:59:00+03:00' }];
    expect(greetedToday(sameDay, NOW, DEFAULT_ASSISTANT_RULES)).toBe(true);
    const again = await planAgentTurn(ctx('السلام عليكم', { messages: sameDay }), script([text('هلا، كمّلنا عن الفيلا؟')]));
    expect(again.model_used).toBe(true);
    expect(again.reply).toBe('هلا، كمّلنا عن الفيلا؟');
    // Yesterday's reply does not count: a new day gets the greeting again.
    const yesterday = [{ ...earlier[0], at: '2026-10-05T22:00:00+03:00' }, { id: 'm', role: 'customer' as const, text: 'السلام عليكم', at: '2026-10-06T15:59:00+03:00' }];
    expect((await planAgentTurn(ctx('السلام عليكم', { messages: yesterday }), never())).model_used).toBe(false);
  });
});

describe('built-in rules on real old-CRM messages (9 Dec, 4,994 customer messages)', () => {
  const R = DEFAULT_ASSISTANT_RULES;
  it('never stops messages for a wish list, a long voice note or a bot reply', () => {
    expect(isOptOutBy(R, 'دور مع حوش أو تاون هاوس لا ترسل لي شقق البدجت إلى 2 مليون')).toBe(false);
    expect(isOptOutBy(R, 'هذا الرقم مخصص للرسائل الآلية من تطبيق عقار. نأسف لعدم قدرتنا على الرد على رسالتك. بإمكانك التواصل مع خدمة العملاء لإيقاف الرسائل من خلال الوسائل التالية موقع وتطبيق')).toBe(false);
    expect(isOptOutBy(R, 'لا ترسل لي رسائل')).toBe(true);
    expect(isOptOutBy(R, 'الغاء الاشتراك')).toBe(true);
  });
  it('hands over real ways of asking for a person, not long broadcasts', () => {
    for (const m of ['ابي احد يكلمني', 'ممكن رقم مدير التسويق', 'تواصل معي لو سمحت', 'اتمنى يتواصل معي واتس اب'])
      expect(handoverSignalsBy(R, m).includes('person_ask'), m).toBe(true);
    const broadcast = 'العميل لن يشعر بأي اختلاف سواء اتصل على 05 أو 01 لكن في المكالمات الصادرة من طرفكم ستظهر برقم 01 وليس 05 ويمكنكم التواصل معنا والتجديد بسهولة من التطبيق أو الموقع الرسمي في أي وقت تواصل معي';
    expect(handoverSignalsBy(R, broadcast).includes('person_ask')).toBe(false);
  });
  it('catches real bare greetings', () => {
    for (const m of ['السلام وعليكم', 'هلا فيك', 'اسعد الله مساك', 'صبحك الله بالخير', 'مساء النور والسرور', 'وعليكم السلام يامرحبا']) expect(isBareGreetingBy(R, m), m).toBe(true);
    expect(isBareGreetingBy(R, 'السلام عليكم ماعندكم بالياسمين')).toBe(false);
  });
});

describe('the welcome line (Stage 5 replay, 9 Dec)', () => {
  const ask = 'كم سعر الفيلا؟';
  it('opens a new conversation with the welcome', async () => {
    const plan = await planAgentTurn(ctx(ask), script([text('السعر من الشركة يتأكد لك.')]));
    expect(plan.opening).toBeTruthy();
  });
  it('does not greet mid-conversation when a rep already replied', async () => {
    const messages: AgentContext['messages'] = [
      { id: 'a', role: 'customer', text: 'السلام عليكم', at: '2026-10-06T15:00:00+03:00' },
      { id: 'b', role: 'human', text: 'وعليكم السلام، تفضل', at: '2026-10-06T15:05:00+03:00' },
      { id: 'c', role: 'customer', text: ask, at: '2026-10-06T15:59:00+03:00' },
    ];
    const plan = await planAgentTurn(ctx(ask, { messages }), script([text('السعر من الشركة يتأكد لك.')]));
    expect(plan.opening).toBeNull();
  });
});

describe('a call asked for at a time is booked, not handed over (scenario lab, 10 Dec)', () => {
  const pre = (text: string) => firstPreRule({ text, settings: settings(), rules: DEFAULT_ASSISTANT_RULES, handsOver: () => true, greetedToday: false });
  it('goes to the AI when the customer names a time for the call', () => {
    for (const t of ['ممكن أحد يتصل علي الساعة ٨ الليلة؟', 'اتصلوا علي بكرة العصر', 'كلموني الساعه 5', 'call me tomorrow at 5', 'Can you call me at 8 pm?']) {
      expect(timedCallAsk(t), t).toBe(true);
      expect(pre(t).kind, t).toBe('model');
    }
  });
  it('still hands over a call with no time, or a customer who wants a person', () => {
    for (const t of ['اتصلوا علي', 'ابي اكلم موظف الحين', 'ابي موظف يتصل علي الساعة ٨ مو بوت', 'call me', 'I want a real person to call me at 8'])
      expect(pre(t), t).toMatchObject({ kind: 'handover', trigger: 'person_ask' });
  });
});
