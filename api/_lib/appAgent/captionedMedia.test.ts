/**
 * A customer's image with words (wd-test, 7 Dec 2026: a photo with "how much is this apartment?").
 * Nobody here can see it, so the rep is asked to review it and the turn answers the words.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { planAgentTurn, type Generate } from './brain.js';

const NOW = '2026-12-07T11:23:00+03:00';
function ctx(latest: AgentContext['messages'][number]): AgentContext {
  return {
    session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: 'ar',
    messages: [{ id: 'a', role: 'agent', text: 'حياك، وش تدور عليه؟', at: NOW }, latest],
    calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [],
    projects: [{ id: 'p1', name: 'أطياف الدانة', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1' }], units: [],
  } as AgentContext;
}
const answer = (text: string): Generate => vi.fn(async () => ({ content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }));

describe('an image, file or video with words', () => {
  it('asks the rep to review it, keeps the chat with the assistant, and answers the words', async () => {
    const generate = answer('وش رقم الوحدة أو مساحتها عشان أعطيك سعرها؟');
    const plan = await planAgentTurn(ctx({ id: 'm', role: 'customer', text: 'كم سعر هذه الشقة؟', at: NOW, media: 'image' }), generate);
    expect(plan.actions).toEqual([{ kind: 'question', question: 'أرسل العميل صورة مع هذا النص: "كم سعر هذه الشقة؟". راجعها لو سمحت.', project_id: null }]);
    expect(plan.actions.some((a) => a.kind === 'handoff')).toBe(false);
    expect(generate).toHaveBeenCalled();
    // The model is told the message came with an image.
    expect(JSON.stringify((generate as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('\\"media\\":\\"image\\"');
    expect(plan.reply).toBe('وش رقم الوحدة أو مساحتها عشان أعطيك سعرها؟');
  });
  it('asks in English in an English chat, naming a file as a file', async () => {
    const c = ctx({ id: 'm', role: 'customer', text: 'Is this the floor plan?', at: NOW, media: 'document' });
    const plan = await planAgentTurn({ ...c, language: 'en' }, answer('Which unit code is it?'));
    expect(plan.actions).toEqual([{ kind: 'question', question: 'The customer sent a file with these words: "Is this the floor plan?". Please review it.', project_id: null }]);
  });
  it('asks nothing for a plain text message', async () => {
    const plan = await planAgentTurn(ctx({ id: 'm', role: 'customer', text: 'كم سعر الشقة؟', at: NOW }), answer('أي مشروع تقصد؟'));
    expect(plan.actions).toEqual([]);
  });
  it('still hands over media with no words, with no second item', async () => {
    const plan = await planAgentTurn(ctx({ id: 'm', role: 'customer', text: '[MEDIA_UNTRANSCRIBED]', at: NOW, media: 'image' }), answer('unused'));
    expect(plan.actions.map((a) => a.kind)).toEqual(['handoff']);
  });
});
