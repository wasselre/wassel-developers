/**
 * The seven tools of 10 Dec 2026 (visit_times, similar_units, financing_estimate, reserve_request, callback_request,
 * lead_status, send_brochure): what each refuses, on a synthetic context. The database side is toolsDatabase.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';
import { DEFAULT_ASSISTANT_SETTINGS } from '../../../src/lib/whatsappAgent/settings.js';
import { AGENT_TOOLS, TOOL_GUIDANCE, TurnTools } from './tools.js';
import { freeVisitTimes, registryTool } from './registry.js';

const NOW = '2026-12-10T09:00:00+03:00'; // a Thursday
function ctx(text: string, over: Partial<AgentContext> = {}): AgentContext {
  return {
    session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', now: NOW, language: 'en',
    messages: [{ id: 'm1', role: 'customer', text, at: NOW }],
    calls: [], profiles: [], main_project: null, original_attribution: {}, commitments: [], asked: [], sent_projects: [], pending_questions: [], colleague_answers: [],
    projects: [{ id: 'p1', name: 'Synthetic Gardens', city: 'Riyadh', district: 'North', readiness: 'ready', handover: null, knowledge: {}, revision: '1:1', media: { photo_count: 0, video_links: [], brochure_link: null, brochure_file: true } }],
    units: [{ id: 'u1', project_id: 'p1', code: 'A-1', type: 'apartment', bedrooms: 3, area: 150, price: 900000, floor: '2', components: [], revision: '1' }],
    settings: { ...DEFAULT_ASSISTANT_SETTINGS, financing_estimates: true },
    ...over,
  } as AgentContext;
}

describe('the new tools are offered with their guidance', () => {
  it('lists every tool once, each with a prompt line', () => {
    for (const name of ['visit_times', 'similar_units', 'financing_estimate', 'reserve_request', 'callback_request', 'lead_status', 'send_brochure']) {
      expect(AGENT_TOOLS.filter((t) => t.name === name)).toHaveLength(1);
      expect(TOOL_GUIDANCE[name]).toBeTruthy();
    }
  });
});

describe('visit_times', () => {
  it('keeps to the working days and hours, nearest to 7 pm, and never inside the next three hours', () => {
    const c = ctx('when can I visit?', { team_hours: { work_days: [1, 2, 3, 4, 7], start_hour: 16, end_hour: 21 }, booked_visits: [] });
    const out = freeVisitTimes(c, 'p1', null);
    // Thursday (4) today at 19:00, then Sunday (7) and Monday (1); Friday and Saturday are off.
    expect(out.slots.map((s) => s.at)).toEqual(['2026-12-10T19:00:00+03:00', '2026-12-13T19:00:00+03:00', '2026-12-14T19:00:00+03:00']);
    expect(out.slots.map((s) => s.day)).toEqual(['Thursday', 'Sunday', 'Monday']);
    const late = freeVisitTimes({ ...c, now: '2026-12-10T16:30:00+03:00' }, 'p1', '2026-12-10');
    expect(late.slots.map((s) => s.time)).toEqual(['20:00']);
  });
  it('refuses a day written another way', () => {
    expect(() => registryTool('visit_times')!.run(ctx('x'), { project_id: 'p1', day: '12/11/2026' })).toThrow(/YYYY-MM-DD/);
  });
});

describe('financing_estimate', () => {
  it('uses a price the customer wrote, and refuses a price nobody gave', () => {
    const c = ctx('If the price is 1,200,000 what is the monthly?');
    expect(registryTool('financing_estimate')!.run(c, { price: 1200000, down_payment: 240000, years: 20 })).toMatchObject({ estimate: true, loan: 960000, down_payment_percent: 20 });
    expect(() => registryTool('financing_estimate')!.run(c, { price: 1300000 })).toThrow(/price must be/);
    expect(() => registryTool('financing_estimate')!.run(c, { price: 1200000, years: 30 })).toThrow(/years/);
  });
  it('never judges a salary', () => {
    const out = registryTool('financing_estimate')!.run(ctx('my salary is 15000'), { unit_id: 'u1', salary: 15000 }) as Record<string, unknown>;
    expect(out.salary_note).toMatch(/not used/);
    expect(JSON.stringify(out)).not.toMatch(/eligib|qualif|approved/i);
  });
});

describe('reserve_request', () => {
  it('stays with the assistant where the company keeps reservations, and is still a request', async () => {
    const settings = { ...DEFAULT_ASSISTANT_SETTINGS, financing_estimates: true, handover: { ...DEFAULT_ASSISTANT_SETTINGS.handover, triggers: ['person_ask' as const, 'complaint' as const] } };
    const tools = new TurnTools(ctx('I want to reserve A-1', { settings }));
    await tools.execute('search', { project_id: 'p1', unit_code: 'A-1' });
    await expect(tools.execute('reserve_request', { project_id: 'p1', unit_id: 'u1', customer_evidence: 'I want to reserve A-1' })).resolves.toMatchObject({ reserved: false, human_required: false });
    expect(tools.actions.map((a) => a.kind)).toEqual(['reserve_request']);
    expect(tools.isStopped()).toBe(false);
  });
});

describe('callback_request', () => {
  it('refuses a past time, a time in another offset, and a customer who did not ask for a call', async () => {
    const tools = new TurnTools(ctx('Call me at 8 tonight'));
    await expect(tools.execute('callback_request', { at: '2026-12-09T20:00:00+03:00', note: 'n', customer_evidence: 'Call me at 8 tonight' })).rejects.toThrow(/next 31 days/);
    await expect(tools.execute('callback_request', { at: '2026-12-10T17:00:00Z', note: 'n', customer_evidence: 'Call me at 8 tonight' })).rejects.toThrow(/\+03:00/);
    const quiet = new TurnTools(ctx('What is the price?'));
    await expect(quiet.execute('callback_request', { at: '2026-12-10T20:00:00+03:00', note: 'n', customer_evidence: 'What is the price?' })).rejects.toThrow(/Call request/);
    await expect(tools.execute('callback_request', { at: '2026-12-10T20:00:00+03:00', note: 'n', customer_evidence: 'Call me at 8 tonight' })).resolves.toMatchObject({ confirmed: false });
  });
});

describe('lead_status', () => {
  it('takes a recontact date only with not_now, and keeps one status per turn', async () => {
    const tools = new TurnTools(ctx('Maybe next year'));
    await expect(tools.execute('lead_status', { status: 'warm', reason: 'r', recontact_at: '2027-01-10', customer_evidence: 'Maybe next year' })).rejects.toThrow(/only with not_now/);
    await expect(tools.execute('lead_status', { status: 'cold', reason: 'r', customer_evidence: 'Maybe next year' })).rejects.toThrow(/hot, warm/);
    await tools.execute('lead_status', { status: 'warm', reason: 'r', customer_evidence: 'Maybe next year' });
    await tools.execute('lead_status', { status: 'not_now', reason: 'r', recontact_at: '2027-01-10', customer_evidence: 'Maybe next year' });
    expect(tools.actions).toEqual([{ kind: 'lead_status', status: 'not_now', reason: 'r', recontact_at: '2027-01-10', customer_evidence: 'Maybe next year' }]);
  });
  it('survives a hand-over in the same turn', async () => {
    const tools = new TurnTools(ctx('Not interested, talk to a person'));
    await tools.execute('lead_status', { status: 'lost', reason: 'r', customer_evidence: 'Not interested' });
    tools.handover('person_ask', 'n');
    expect(tools.actions.map((a) => a.kind)).toEqual(['lead_status', 'handoff']);
  });
});

describe('send_brochure', () => {
  it('stages the file once, and defers to what staff already sent', async () => {
    const tools = new TurnTools(ctx('send the brochure'));
    await tools.execute('send_brochure', { project_id: 'p1' });
    await tools.execute('send_brochure', { project_id: 'p1' });
    expect(tools.actions).toEqual([{ kind: 'brochure', project_id: 'p1', revisions: { p1: '1:1' } }]);
    const staff = new TurnTools(ctx('send the brochure', { staff_sent: { projects: [{ project_id: 'p1', project: 'Synthetic Gardens', at: NOW, times: 1, photos: 0, documents: 1, videos: 0 }], media: { images: 0, documents: 1, videos: 0, location_links: 0, last_at: NOW } } }));
    await expect(staff.execute('send_brochure', { project_id: 'p1' })).resolves.toMatchObject({ status: 'already_shared', by: 'staff' });
  });
});
