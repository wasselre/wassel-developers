/** Small follow-ups from the 11 Dec live test on the Wassel line. */
import { describe, expect, it } from 'vitest';
import { askedQuestions, planAgentTurn, sendingNotSent } from './brain';
import { contextFromSnapshot } from './runtime';
import { planFileChoices } from '../../../src/pages/ProjectsInventory/reader/TypePlansPanel';

describe('askedQuestions: the turn carries question sentences, not whole replies', () => {
    it('keeps each question once, newest ten, without ones already listed', () => {
        const replies = ['نعم، عندنا 4 شقق بثلاث غرف تبدأ من 1340000 ريال. هل عندك ميزانية معينة؟', 'أقل سعر 1340000 ريال. هل عندك ميزانية معينة؟', 'Which area are you looking in?', 'تمام، أرسلت لك التفاصيل.'];
        expect(askedQuestions(replies)).toEqual(['هل عندك ميزانية معينة؟', 'Which area are you looking in?']);
        expect(askedQuestions(replies, ['Which area are you looking in?'])).toEqual(['هل عندك ميزانية معينة؟']);
        const many = Array.from({ length: 30 }, (_, i) => `سؤال رقم ${i}؟`);
        expect(askedQuestions(many)).toEqual(many.slice(-10));
    });
});

describe('a turn', () => {
    const snapshot = {
        now: '2026-12-11T02:07:00+03:00', session: 's', chat_wid: 'c', client_id: null, projects: [], units: [], unavailable_units: [], profiles: [],
        messages: [{ role: 'customer', text: 'ممكن ترسل لي مخطط الوحدة يو صفر 2 1 4 في تلال السعادة 2؟', voice: true, at: '2026-12-11T02:07:00+03:00' },
                   { role: 'customer', text: 'الوحدة يو صفر 2 1 4 مكتوبة', at: '2026-12-11T02:07:30+03:00' }],
        calls: [], commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [], main_project: null, original_attribution: null,
    } as never;

    it('reads a unit code from a voice note as written, and only from a voice note', () => {
        const ctx = contextFromSnapshot(snapshot);
        expect(ctx.messages.map(m => m.text)).toEqual(['ممكن ترسل لي مخطط الوحدة U-0214 في تلال السعادة 2؟', 'الوحدة يو صفر 2 1 4 مكتوبة']);
    });

    it('counts cache reads and writes in the plan usage', async () => {
        const ctx = contextFromSnapshot(snapshot);
        const plan = await planAgentTurn(ctx, async () => ({ content: [{ type: 'text', text: 'تقصد الوحدة U-0214، صح؟' }], usage: { input_tokens: 4, output_tokens: 100, cache_read_input_tokens: 10971, cache_creation_input_tokens: 6900 } }));
        expect(plan.usage).toMatchObject({ input_tokens: 4, output_tokens: 100, cache_read_tokens: 10971, cache_write_tokens: 6900, model_calls: 1 });
    });
});

describe('planFileChoices', () => {
    it('lists each picture or PDF once', () => {
        const entry = (id: string, link: string, mime: string) => ({ link_id: link, file: { id, mime_type: mime, title: id }, role: 'x', origins: [], removable: false }) as never;
        const out = planFileChoices([entry('a', 'l1', 'image/png'), entry('a', 'l2', 'image/png'), entry('b', 'l3', 'application/pdf'), entry('c', 'l4', 'video/mp4')]);
        expect(out.map((f: { file: { id: string } }) => f.file.id)).toEqual(['a', 'b']);
    });
});

describe('sendingNotSent: a staged file is on its way, not delivered (live test, 12 Dec 9:08)', () => {
    it('turns the past-tense send claim into "sending now" and changes nothing else', () => {
        expect(sendingNotSent('أرسلت لك مخطط الشقة U-0214، وهو نفس التوزيع؟')).toBe('أرسل لك مخطط الشقة U-0214، وهو نفس التوزيع؟');
        expect(sendingNotSent('أرسلتها لك الحين')).toBe('أرسلها لك الحين');
        expect(sendingNotSent('تم الإرسال.')).toBe('جاري الإرسال.');
        expect(sendingNotSent("I've sent you the plan.")).toBe("I'm sending you the plan.");
        expect(sendingNotSent('The brochure has been sent.')).toBe('The brochure is coming now.');
        expect(sendingNotSent('جهّزت لك المخطط.')).toBe('جهّزت لك المخطط.');
    });
});

describe('sendingNotSent: every form the delivery check refuses is reworded (live test, 12 Dec 10:44)', () => {
    const SEND = /تم الإرسال|أرسلت|ارسلنا|بيوصلك (?:ملف|رابط)|\b(?:sent|attached|on its way)\b/i;
    it.each([
        'أرسلته لك، وهو نفس توزيع U-0214.',
        'تمام، وأرسلت لك مخطط U-0214.',
        'أرسلتلك المخطط.',
        'ارسلنا لك المخطط.',
        'بيوصلك ملف المخطط الحين.',
        'The plan is attached.',
        'The plan is on its way.',
        'Sent you the plan.',
    ])('%s', reply => {
        expect(SEND.test(sendingNotSent(reply))).toBe(false);
    });
});
