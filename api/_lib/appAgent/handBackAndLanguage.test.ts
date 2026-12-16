/**
 * Scenario lab, 16 Dec 2026.
 * A8: an English question with the project's Arabic name in it («Hi, prices in صفا 78?») was answered in Arabic;
 * a project's name, in either language, no longer decides the language.
 * D4: a colleague wrote, the customer wrote, the colleague gave the chat back, and the customer's next message got
 * no reply: the model was never told the chat was handed back and answered <no_reply>.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { textLanguage } from '../../../src/lib/whatsappAgent/settings.js';
import { chatLanguage, handedBackNow, planAgentTurn, type Generate } from './brain.js';

describe('the customer\'s language (A8)', () => {
  it('is the language most of their words are in, whatever the project\'s name is written in', () => {
    expect(textLanguage('Hi, prices in صفا 78?')).toBe('en');
    expect(textLanguage('Hi, what are the prices of 3 bedroom apartments in صفا 78?')).toBe('en');
    expect(textLanguage('how do I pay the deposit')).toBe('en');
    expect(textLanguage('كم سعر Safa 78؟')).toBe('ar');
    expect(textLanguage('السلام عليكم، ابي شقة ٣ غرف')).toBe('ar');
  });
  it('picks one the same way every time for a mixed message: the first word\'s language on a tie, Arabic with no words', () => {
    expect(textLanguage('Hello صفا')).toBe('en');
    expect(textLanguage('مرحبا Safa')).toBe('ar');
    expect(textLanguage('78')).toBe('ar');
    expect(textLanguage('')).toBe('ar');
  });
  it('comes from this message on the first message of a chat and after a greeting', () => {
    const at = '2026-12-16T09:00:00Z';
    expect(chatLanguage([{ id: 'c1', role: 'customer', text: 'Hi, prices in صفا 78?', at }])).toBe('en');
    expect(chatLanguage([{ id: 'c1', role: 'customer', text: 'Hello', at }, { id: 'a1', role: 'agent', text: 'حياك الله، كيف أقدر أخدمك؟', at }, { id: 'c2', role: 'customer', text: 'prices in صفا 78?', at }])).toBe('en');
    expect(chatLanguage([{ id: 'c1', role: 'customer', text: 'Hello', at }, { id: 'c2', role: 'customer', text: 'ابي شقة في صفا 78', at }])).toBe('ar');
  });
  // Review of 80959c15: an English project name in an Arabic message must not make it English either.
  const CATALOGUE = ['Sky Garden Tower', 'Riviera Gardens', 'صفا 78', 'بن غاطي سكاي رايز (Binghatti Skyrise)', 'مايباخ ألتيميت لاكشري (Maybach Ultimate Luxury)'];
  const say = (...texts: string[]) => texts.map((text, i) => ({ id: 'm' + i, role: (i % 2 ? 'agent' : 'customer') as 'agent' | 'customer', text, at: '2026-12-16T09:00:00Z' }));
  it('leaves the words of the catalogue\'s project names out, in either language', () => {
    expect(chatLanguage(say('ابي Sky Garden Tower'), CATALOGUE)).toBe('ar');
    expect(chatLanguage(say('Hi, prices in صفا 78?'), CATALOGUE)).toBe('en');
    expect(chatLanguage(say('Riviera Gardens كم السعر'), CATALOGUE)).toBe('ar');
    expect(chatLanguage(say('ابي maybach ultimate luxury'), CATALOGUE)).toBe('ar');
    expect(chatLanguage(say('ابي بن غاطي سكاي رايز'), CATALOGUE)).toBe('ar');
    expect(chatLanguage(say('prices of Binghatti Skyrise please'), CATALOGUE)).toBe('en');
  });
  it('keeps the chat\'s earlier language when a message only names a project, then Arabic', () => {
    expect(chatLanguage(say('السلام عليكم ابي شقة', 'حياك الله', 'Riviera Gardens'), CATALOGUE)).toBe('ar');
    expect(chatLanguage(say('Hi, I want an apartment', 'Welcome', 'Riviera Gardens'), CATALOGUE)).toBe('en');
    expect(chatLanguage(say('Riviera Gardens'), CATALOGUE)).toBe('ar');
  });
});

const NOW = '2026-12-16T12:10:00+03:00';
const history: AgentContext['messages'] = [
  { id: 'c1', role: 'customer', text: 'السلام عليكم، ابي شقة ٣ غرف، كم الأسعار؟', at: '2026-12-16T12:00:00+03:00' },
  { id: 'a1', role: 'agent', text: 'وعليكم السلام، كم ميزانيتك تقريباً؟', at: '2026-12-16T12:00:10+03:00' },
  { id: 'h1', role: 'human', text: 'هلا والله، معك زميل من المبيعات', at: '2026-12-16T12:01:00+03:00' },
  { id: 'c2', role: 'customer', text: 'تمام، كم الدفعة الأولى؟', at: '2026-12-16T12:02:00+03:00' },
  { id: 'c3', role: 'customer', text: 'وكم مدة التقسيط؟', at: '2026-12-16T12:09:00+03:00' },
];
function ctx(resumed_at: string | null, messages = history): AgentContext {
  return {
    session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: 'ar', messages, resumed_at,
    calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [],
    colleague_answers: [], projects: [], units: [],
  } as AgentContext;
}
const REPLY = 'أبشر، الدفعة الأولى ومدة التقسيط تعتمد على البنك، تبي التمويل عن طريق البنك؟';
const sequence = (...texts: string[]): Generate => vi.fn(async () => ({ content: [{ type: 'text' as const, text: texts.shift() ?? '<no_reply>' }], usage: { input_tokens: 1, output_tokens: 1 } }));

describe('a chat a colleague gave back (D4)', () => {
  it('is known as handed back until the assistant writes again', () => {
    expect(handedBackNow(ctx('2026-12-16T12:05:00+03:00'))).toBe(true);
    expect(handedBackNow(ctx(null))).toBe(false);
    expect(handedBackNow(ctx('2026-12-16T12:05:00+03:00', [...history, { id: 'a2', role: 'agent', text: 'أبشر', at: '2026-12-16T12:09:30+03:00' }]))).toBe(false);
    // Given back before any colleague wrote: nothing of theirs to read past.
    expect(handedBackNow(ctx('2026-12-16T11:00:00+03:00', history.filter((m) => m.role !== 'human')))).toBe(false);
  });
  it('tells the model, and asks once more when it still says there is nothing to send', async () => {
    const generate = sequence('<no_reply>', REPLY);
    const plan = await planAgentTurn(ctx('2026-12-16T12:05:00+03:00'), generate);
    const calls = (generate as ReturnType<typeof vi.fn>).mock.calls;
    expect(JSON.stringify(calls[0][0])).toContain('\\"handed_back\\":true');
    expect(JSON.stringify(calls[0][0])).toContain('handed_back: a colleague gave this chat back and no longer answers');
    expect(calls).toHaveLength(2);
    expect(plan.reply).toBe(REPLY);
    expect(plan.fallback).toBe(false);
  });
  it('stays silent as before when nobody gave the chat back', async () => {
    const generate = sequence('<no_reply>', REPLY);
    const plan = await planAgentTurn(ctx(null), generate);
    expect((generate as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
    expect(JSON.stringify((generate as ReturnType<typeof vi.fn>).mock.calls[0][0])).not.toContain('\\"handed_back\\"');
    expect(plan.reply).toBeNull();
  });
});
