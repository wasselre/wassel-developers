/**
 * Fixes for what the replay of 100 real old-CRM chats found (9 Dec 2026, rep-compare.md). Synthetic data only:
 * project and district names are real Riyadh place names, the projects and prices are made up.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { searchCatalog, validateCriteria } from './catalog.js';
import { projectZones, readRegion, regionOf } from './regions.js';
import { BUYER_WORDS, buyerTalk, partialName, TurnTools } from './tools.js';
import { NOT_BUYING_LINE, checkAgentReply, planAgentTurn, voiceOnlyNumbers, type Generate } from './brain.js';
import { monthYear } from './dates.js';
import { prepareSearch, readWishes } from './prepare.js';
import { coreRules } from './prompt.js';
import { fold } from './catalog.js';

const project = (id: string, name: string, district: string | null, city: string | null = 'الرياض', handover: string | null = null) =>
  ({ id, name, city, district, readiness: 'جاهز', handover, knowledge: {}, revision: '1:1' });
const unit = (id: string, project_id: string, type: string, price: number, area = 200) =>
  ({ id, project_id, code: id.toUpperCase(), type, bedrooms: 4, area, price, floor: '1', components: [], revision: '1' });
const ctx = (text = 'السلام عليكم', over: Partial<AgentContext> = {}): AgentContext => ({
  session: 's', chat_wid: 'c@c.us', client_id: 'client', now: '2026-10-06T10:00:00+03:00', language: 'ar',
  messages: [{ id: 'm1', role: 'customer', text, at: '2026-10-06T09:00:00+03:00' }],
  calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [],
  pending_questions: [], colleague_answers: [],
  projects: [
    project('narjis', 'صفا 84', 'النرجس', 'الرياض', '2026-11-01'), project('taawun', 'صفا بواني', 'التعاون'), project('nakheel', 'ندى النخيل', 'النخيل'),
    project('rimal', 'صفا الرمال', 'الرمال'), project('farouq', 'جوهرة الفاروق', 'الفاروق'), project('umm', 'صفا ميرا', 'ام الحمام الغربي'),
    project('ramz', 'ربوة الرمز', null, null, '2028-08-01'), project('jeddah', 'جادة صفا', 'الروضة', 'جدة'),
  ],
  units: [unit('u1', 'narjis', 'فيلا', 2950000), unit('u2', 'taawun', 'شقة', 900000, 120), unit('u3', 'nakheel', 'فيلا', 3100000),
    unit('u4', 'rimal', 'فيلا', 1900000), unit('u5', 'farouq', 'شقة', 700000), unit('u6', 'umm', 'شقة', 850000), unit('u7', 'ramz', 'فيلا', 1829000),
    unit('u8', 'jeddah', 'شقة', 600000)],
  ...over,
});
const text = (t: string) => ({ type: 'text' as const, text: t });
const call = (name: string, input: Record<string, unknown>, id = 't1') => ({ type: 'tool_use' as const, name, input, id });
const sequence = (...content: Array<Awaited<ReturnType<Generate>>['content']>): Generate =>
  vi.fn(async () => ({ content: content.shift() ?? [text('<no_reply>')], usage: { input_tokens: 1, output_tokens: 1 } }));

describe('a. regions of Riyadh are lists of districts (C085 #1)', () => {
  it('reads region wording, and not a facing or a district', () => {
    for (const v of ['شمال الرياض', 'الشمال', 'شمال', 'north Riyadh', 'North', 'حي شمال الرياض']) expect(regionOf(v)).toBe('north');
    expect(regionOf('شرق الرياض')).toBe('east');
    expect(regionOf('جنوب')).toBe('south');
    expect(regionOf('غرب الرياض')).toBe('west');
    expect(regionOf('وسط الرياض')).toBe('center');
    expect(regionOf('النرجس')).toBeNull();
    expect(regionOf('شمالي شرقي')).toBeNull();
    expect(readRegion('ابي فيلا في شمال الرياض')).toBe('north');
    expect(readRegion('عندكم مشاريع بالشمال؟')).toBe('north');
    expect(readRegion('looking for a villa in north Riyadh')).toBe('north');
    expect(readRegion('ابي واجهة شمالية')).toBeNull();
  });
  it('a district «شمال الرياض» from the model searches the north districts, not a district of that name', () => {
    const c = ctx();
    expect(validateCriteria({ district: 'شمال الرياض' })).toEqual({ zone: 'north' });
    expect(validateCriteria({ district: 'شمال' })).toEqual({ zone: 'north' });
    const north = searchCatalog(c, validateCriteria({ district: 'شمال الرياض', unit_type: 'فيلا' }));
    expect(north.projects.map(p => p.id).sort()).toEqual(['nakheel', 'narjis']);
    expect(north.zone?.districts_counted).toEqual(expect.arrayContaining(['النرجس', 'التعاون', 'النخيل']));
    // East is not offered for a north request (C056 #1), and a Jeddah district is in no Riyadh zone.
    const east = searchCatalog(c, validateCriteria({ zone: 'east' })).projects.map(p => p.id).sort();
    expect(east).toEqual(['farouq', 'rimal']);
    expect(searchCatalog(c, validateCriteria({ zone: 'west' })).projects.map(p => p.id)).toEqual(['umm']);
    // A project with no district on record is in no zone, rather than guessed.
    expect(projectZones({ city: null, district: null })).toEqual([]);
    expect(projectZones({ city: 'جدة', district: 'الروضة' })).toEqual([]);
    expect(projectZones({ city: 'الرياض', district: 'النرجس', zones: ['west'] })).toEqual(['west']);
    expect(() => validateCriteria({ zone: 'somewhere' })).toThrow();
  });
  it('the prepare step reads the region from the customer and the search finds the north projects', async () => {
    const c = ctx('ابي شقة في شمال الرياض');
    expect(readWishes('ابي شقة في شمال الرياض', c.projects)).toMatchObject({ unit_type: 'شقة', zone: 'north' });
    const prepared = prepareSearch(c)!;
    const tools = new TurnTools(c);
    const result = await tools.execute('search', prepared.criteria as Record<string, unknown>) as { projects: Array<{ id: string }> };
    expect(result.projects.map(p => p.id)).toEqual(['taawun']);
  });
});

describe('b. every price names its own project (C057 #3)', () => {
  it('the prompt says so', () => {
    expect(coreRules()).toContain('Every price names its own project in the same sentence');
    expect(coreRules()).toContain('never put a price after a list of several projects or districts');
  });
});

describe('c. a partial name that may be the developer is confirmed first (C048 #9)', () => {
  it('flags «الرمز» for «ربوة الرمز», not a full or first-word name', async () => {
    expect(partialName('الرمز', 'ربوة الرمز')).toBe(true);
    expect(partialName('مشروع الرمز', 'ربوة الرمز')).toBe(true);
    expect(partialName('ربوة الرمز', 'ربوة الرمز')).toBe(false);
    expect(partialName('ربوة', 'ربوة الرمز')).toBe(false);
    expect(partialName('سديم', 'سديم 52 - النرجس')).toBe(false);
    const tools = new TurnTools(ctx('شايف الفيديو لمشروع الرمز'));
    const r = await tools.execute('search', { project_name: 'الرمز' }) as { confirm_name?: { project: string } };
    expect(r.confirm_name?.project).toBe('ربوة الرمز');
    const full = await new TurnTools(ctx()).execute('search', { project_name: 'ربوة الرمز' }) as { confirm_name?: unknown };
    expect(full.confirm_name).toBeUndefined();
    expect(coreRules()).toContain('confirm_name means the customer wrote only part of that name');
  });
});

describe('d. non-buyers get one fixed line, then silence, and staff are told (71 refusals in 10 chats)', () => {
  const job = 'السلام عليكم، ابغى اقدم على وظيفة مندوب مبيعات';
  it('first time: the fixed line and a hand-over task for a person', async () => {
    const plan = await planAgentTurn(ctx(job), sequence([call('handoff_to_rep', { reason: 'not_buying', note: 'Job seeker', customer_evidence: 'ابغى اقدم على وظيفة مندوب مبيعات' })], [text('هذا الخط مخصص لمساعدة مشتري البيوت، ولا أستطيع المساعدة في التوظيف.')]));
    expect(plan.reply).toBe(NOT_BUYING_LINE.ar);
    expect(plan.fallback).toBe(false);
    expect(plan.actions).toEqual([expect.objectContaining({ kind: 'handoff', reason: 'not_buying' })]);
    expect(plan.actions[0]).not.toHaveProperty('task', false);
  });
  it('after the line was sent: silent, still a task for a person', async () => {
    const c = ctx(job);
    c.messages = [c.messages[0]!, { id: 'a1', role: 'agent', text: NOT_BUYING_LINE.ar, at: '2026-10-06T09:01:00+03:00' }, { id: 'm2', role: 'customer', text: 'طيب متى المقابلة؟', at: '2026-10-06T09:05:00+03:00' }];
    const plan = await planAgentTurn(c, sequence([call('handoff_to_rep', { reason: 'not_buying', note: 'Job seeker', customer_evidence: 'متى المقابلة' })], [text('هذا الخط مخصص للمشترين.')]));
    expect(plan.reply).toBeNull();
    expect(plan.actions.map(a => a.kind)).toEqual(['handoff']);
  });
  it('an investor who buys to rent out is a buyer (C053 #6)', async () => {
    const tools = new TurnTools(ctx('ابي اشتري شقة للاستثمار، هل تأجرونها بعد الشراء؟'));
    await expect(tools.execute('handoff_to_rep', { reason: 'not_buying', note: 'x', customer_evidence: 'هل تأجرونها بعد الشراء؟' })).rejects.toThrow(/buyer/);
    expect(tools.actions).toEqual([]);
    expect(BUYER_WORDS.test(fold('ابغى اقدم على وظيفة'))).toBe(false);
    expect(BUYER_WORDS.test(fold('مستثمر ابغى شقق'))).toBe(true);
    // C085 #6: a renter who says "not buy" is not buyer talk.
    expect(buyerTalk('I want to rent Not buy')).toBe(false);
    expect(buyerTalk('ابي اجار مو شراء')).toBe(false);
    expect(buyerTalk('ابي اشتري للاستثمار')).toBe(true);
    expect(coreRules()).toContain('Someone who buys to live in, to invest, to rent out or to resell is a buyer, never not_buying.');
  });
});

describe('e. the newest message is read against the company\'s last message (C088 #8, C089 #4, C070 #14)', () => {
  it('the model input carries the last company message and the questions already asked', async () => {
    const c = ctx();
    c.messages = [
      { id: 'm1', role: 'customer', text: 'ابي فيلا في قرطبة', at: '2026-10-06T09:00:00+03:00' },
      { id: 'h1', role: 'human', text: 'قرطبة ما فيها حالياً، تبي نشوف لك في التعاون أو الوادي؟', at: '2026-10-06T09:02:00+03:00' },
      { id: 'h2', role: 'human', text: 'وش الميزانية تقريباً؟', at: '2026-10-06T09:03:00+03:00' },
      { id: 'm2', role: 'customer', text: 'تمام التعاون', at: '2026-10-06T09:05:00+03:00' },
    ];
    const generate = sequence([text('<no_reply>')]);
    await planAgentTurn(c, generate);
    const input = JSON.parse((generate as unknown as { mock: { calls: Array<[{ messages: Array<{ content: string }> }]> } }).mock.calls[0]![0].messages[0]!.content);
    expect(input.last_company_message).toEqual({ from: 'colleague', text: 'وش الميزانية تقريباً؟' });
    expect(input.company_already_asked).toEqual(['قرطبة ما فيها حالياً، تبي نشوف لك في التعاون أو الوادي؟', 'وش الميزانية تقريباً؟']);
    expect(coreRules()).toContain('A yes-or-no question gets yes or no as its first word');
    expect(coreRules()).toContain('never ask one again in any wording');
  });
});

describe('f. dates are month and year (C015 #6)', () => {
  it('tools show month and year, and a reply with an ISO date is rewritten', async () => {
    expect(monthYear('2026-11-01')).toBe('نوفمبر 2026');
    expect(monthYear('2028-08-01', 'en')).toBe('August 2028');
    expect(monthYear(null)).toBeNull();
    expect(monthYear('Q3 2027')).toBe('Q3 2027');
    const c = ctx('متى تسليم ربوة الرمز؟');
    const tools = new TurnTools(c);
    const r = await tools.execute('search', { project_name: 'ربوة الرمز' }) as { projects: Array<{ handover: string }> };
    expect(r.projects[0]!.handover).toBe('أغسطس 2028');
    expect(checkAgentReply('ربوة الرمز تسليمه في 2028-08-01', tools, c)).toContain('Write dates as month and year in words (نوفمبر 2026), never 2026-11-01');
    expect(checkAgentReply('ربوة الرمز تسليمه في أغسطس 2028', tools, c)).toEqual([]);
  });
});

describe('g. a number heard only in a voice note is confirmed first (Stage 6)', () => {
  const voice = (t: string): AgentContext => {
    const c = ctx();
    c.messages = [{ id: 'v1', role: 'customer', text: t, at: '2026-10-06T09:00:00+03:00', voice: true }];
    return c;
  };
  it('the reply must ask back, not use it', () => {
    const c = voice('ميزانيتي 1,094,000 وابي شقة');
    const tools = new TurnTools(c);
    expect(voiceOnlyNumbers('ميزانيتك 1,094,000، عندنا صفا بواني بـ 900,000', tools, c)).toEqual([1094000]);
    expect(checkAgentReply('بما إن ميزانيتك 1,094,000 عندي لك خيارات.', tools, c).some(p => p.includes('voice note'))).toBe(true);
    expect(checkAgentReply('سمعت ميزانيتك 1,094,000 ريال، صح؟', tools, c).some(p => p.includes('voice note'))).toBe(false);
    // The same number typed is not a voice number.
    const typed = ctx('ميزانيتي 1,094,000');
    expect(voiceOnlyNumbers('ميزانيتك 1,094,000', new TurnTools(typed), typed)).toEqual([]);
  });
  it('code never searches with a budget heard in a voice note', () => {
    const c = voice('ابي شقة ميزانيتي مليون');
    expect(prepareSearch(c)?.criteria).toEqual({ unit_type: 'شقة' });
    expect(coreRules()).toContain('A history message marked voice is a machine transcript');
  });
});

describe('h. a style-only problem after the rewrite is trimmed, not thrown away (fix-sonnet rerun: ~20 replies lost)', () => {
  it('counts question marks outside links and quotes only', async () => {
    const { questionMarks } = await import('../salesAgent/guard.js');
    expect(questionMarks('تبي شقة؟ ولا فيلا؟')).toBe(2);
    expect(questionMarks('سألت «هل فيه مصعد؟» وبرد عليك. تبي أحجز لك زيارة؟')).toBe(1);
    expect(questionMarks('الموقع https://maps.google.com/?q=24.8,46.6 يناسبك؟')).toBe(1);
  });
  it('keeps the last question, drops the earlier ones, and joins lines past the fourth', async () => {
    const { trimStyle } = await import('./brain.js');
    expect(trimStyle('صفا بواني في التعاون تبدأ من 900,000. تبي شقة؟ ولا تفضل فيلا؟')).toBe('صفا بواني في التعاون تبدأ من 900,000. ولا تفضل فيلا؟');
    expect(trimStyle('أ\nب\nج\nد\nهـ')).toBe('أ\nب\nج\nد هـ');
  });
  it('a reply that still asks two questions after the rewrite goes out trimmed, not as the hand-over line', async () => {
    const two = 'صفا بواني في التعاون فيها شقق تبدأ من 900,000. تبي غرفتين؟ تحب أرسل لك التفاصيل؟';
    const plan = await planAgentTurn(ctx('ابي شقة في التعاون'), sequence([call('search', { district: 'التعاون' })], [text(two)], [text(two)]));
    expect(plan.fallback).toBe(false);
    expect(plan.reply).toBe('صفا بواني في التعاون فيها شقق تبدأ من 900,000. تحب أرسل لك التفاصيل؟');
  });
  it('a fact problem still falls back', async () => {
    const bad = 'صفا بواني تبدأ من 777,000. تبي غرفتين؟ تحب أرسل لك التفاصيل؟';
    const plan = await planAgentTurn(ctx('ابي شقة في التعاون'), sequence([call('search', { district: 'التعاون' })], [text(bad)], [text(bad)]));
    expect(plan.fallback).toBe(true);
  });
});
