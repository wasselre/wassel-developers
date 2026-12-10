// v2 (9 Dec): a project, photos or files a person already sent in this chat count as sent, like the
// assistant's own sends: the tools do not stage them again unless the customer asks.
import { describe, expect, it, vi } from 'vitest';
import { TurnTools } from './tools.js';
import { planAgentTurn, type Generate } from './brain.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

const unit = (id: string) => ({ id, project_id: 'p1', code: id.toUpperCase(), type: 'شقة', bedrooms: 3, area: 120, price: 900000, floor: '2', has_plan: true, components: [], component_counts: [], revision: 'r-' + id });
const staff = (photos: number, documents = 0) => ({
  projects: [{ project_id: 'p1', project: 'تلال', at: '2026-12-08T10:00:00Z', times: 1, photos, documents, videos: 0 }],
  media: { images: photos, documents, videos: 0, location_links: 0, last_at: '2026-12-08T10:01:00Z' },
});
const ctx = (extra: Partial<AgentContext> = {}, said: string[] = []) => ({
  now: '2026-12-09T12:00:00Z', messages: said.map((text, i) => ({ id: `m${i}`, role: 'customer', text, at: `2026-12-09T1${i}:00:00Z` })),
  profiles: [], calls: [], sent_projects: [], pending_questions: [], colleague_answers: [], commitments: [], asked: [],
  projects: [{ id: 'p1', name: 'تلال', city: 'الرياض', district: null, readiness: null, handover: null, knowledge: {}, revision: 'p-rev', media: { photo_count: 5, video_links: [], brochure_link: null } },
    { id: 'p2', name: 'بلا', city: null, district: null, readiness: null, handover: null, knowledge: {}, revision: 'p2', media: { photo_count: 3, video_links: [], brochure_link: null } }],
  units: [unit('u1')],
  ...extra,
} as unknown as AgentContext);

describe('a project a person already sent', () => {
  it('is not sent again by send_project, and says a colleague sent it', async () => {
    const tools = new TurnTools(ctx({ staff_sent: staff(0) }));
    await expect(tools.execute('send_project', { project_id: 'p1' })).resolves.toEqual({ status: 'already_shared', project_id: 'p1', by: 'staff', at: '2026-12-08T10:00:00Z' });
    expect(tools.actions).toEqual([]);
  });

  it('is sent again only when the customer asks for it again, in their words', async () => {
    const tools = new TurnTools(ctx({ staff_sent: staff(0) }, ['ارسل لي تفاصيل تلال مرة ثانية']));
    await expect(tools.execute('send_project', { project_id: 'p1', resend_requested: true, customer_evidence: 'made up' })).rejects.toThrow(/customer_evidence/);
    await expect(tools.execute('send_project', { project_id: 'p1', resend_requested: true, customer_evidence: 'ارسل لي تفاصيل تلال مرة ثانية' })).resolves.toMatchObject({ status: 'staged', project_id: 'p1' });
  });

  it('leaves other projects free to send', async () => {
    const tools = new TurnTools(ctx({ staff_sent: staff(2) }));
    await expect(tools.execute('send_project', { project_id: 'p2' })).resolves.toMatchObject({ status: 'staged', project_id: 'p2' });
  });
});

describe('photos and plans a person already sent', () => {
  it('send_project_photos does not re-send the photos staff sent with the project', async () => {
    const tools = new TurnTools(ctx({ staff_sent: staff(3) }));
    await expect(tools.execute('send_project_photos', { project_id: 'p1' })).resolves.toMatchObject({ status: 'already_shared', by: 'staff', photos: 3 });
    expect(tools.actions).toEqual([]);
  });

  it('sends the photos when the customer asks for them, quoting the customer', async () => {
    const tools = new TurnTools(ctx({ staff_sent: staff(3) }, ['ابي صور المشروع']));
    await expect(tools.execute('send_project_photos', { project_id: 'p1', resend_requested: true, customer_evidence: 'ابي صور' })).resolves.toMatchObject({ status: 'staged' });
    expect(tools.actions).toEqual([{ kind: 'project_photos', project_id: 'p1', revisions: { p1: 'p-rev' } }]);
  });

  it('a project card sent without photos does not hold back the photos', async () => {
    const tools = new TurnTools(ctx({ staff_sent: staff(0) }));
    await expect(tools.execute('send_project_photos', { project_id: 'p1' })).resolves.toMatchObject({ status: 'staged' });
  });

  it('send_unit_plan does not re-send when staff already sent the project files, unless the customer asks', async () => {
    const held = new TurnTools(ctx({ staff_sent: staff(0, 1) }));
    await held.execute('search', { project_id: 'p1' });
    await expect(held.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u1'] })).resolves.toMatchObject({ status: 'already_shared', by: 'staff', documents: 1 });
    expect(held.actions).toEqual([]);
    const asked = new TurnTools(ctx({ staff_sent: staff(0, 1) }, ['ابي مخطط الشقة']));
    await asked.execute('search', { project_id: 'p1' });
    await expect(asked.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u1'], resend_requested: true, customer_evidence: 'ابي مخطط الشقة' })).resolves.toMatchObject({ status: 'staged', plans_for: ['U1'] });
  });

  it('without staff sends, nothing changes', async () => {
    const tools = new TurnTools(ctx());
    await tools.execute('search', { project_id: 'p1' });
    await expect(tools.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u1'] })).resolves.toMatchObject({ status: 'staged' });
    await expect(tools.execute('send_project_photos', { project_id: 'p1' })).resolves.toMatchObject({ status: 'staged' });
  });
});

describe('the model input', () => {
  const firstInput = async (c: AgentContext) => {
    const generate = vi.fn(async () => ({ content: [{ type: 'text', text: 'حياك' }], usage: { input_tokens: 1, output_tokens: 1 } })) as unknown as Generate;
    await planAgentTurn({ ...c, session: 'app_sales', chat_wid: 'synthetic@c.us', client_id: 'client', language: 'ar', main_project: null, original_attribution: {} } as AgentContext, generate);
    expect(generate).toHaveBeenCalled();
    const req = (generate as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as { messages: Array<{ content: string }> };
    return JSON.parse(req.messages[0].content) as Record<string, unknown>;
  };

  it('carries staff_sent and client_interest, and a staff-sent project becomes a known project', async () => {
    const interest = [{ project_id: 'p2', project: 'بلا', source: 'ai_outcome', score: 70, at: '2026-12-01T00:00:00Z' }];
    const input = await firstInput(ctx({ staff_sent: staff(2), client_interest: interest }, ['كم سعر الشقة؟']));
    expect(input.staff_sent).toEqual(staff(2));
    expect(input.client_interest).toEqual(interest);
    expect(JSON.stringify(input.known_projects)).toContain('تلال');
  });

  it('leaves both out when there is nothing to tell', async () => {
    const input = await firstInput(ctx({ staff_sent: { projects: [], media: { images: 0, documents: 0, videos: 0, location_links: 0, last_at: null } }, client_interest: [] }, ['كم سعر الشقة؟']));
    expect(input).not.toHaveProperty('staff_sent');
    expect(input).not.toHaveProperty('client_interest');
  });
});
