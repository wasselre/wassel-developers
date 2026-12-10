import { describe, expect, it } from 'vitest';
import { TurnTools } from './tools.js';
import { registryTool } from './registry.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

const unit = (id: string, has_plan: boolean) => ({ id, project_id: 'p1', code: id.toUpperCase(), type: 'شقة', bedrooms: 3, area: 120, price: 900000, floor: '2', has_plan, components: [], component_counts: [], revision: 'r-' + id });
const ctx = () => ({
  now: '2026-12-09T12:00:00Z', messages: [], profiles: [], calls: [], sent_projects: [], pending_questions: [], colleague_answers: [], commitments: [], asked: [],
  projects: [{ id: 'p1', name: 'تلال', city: 'الرياض', district: null, readiness: null, handover: null, knowledge: {}, revision: 'p-rev', media: { photo_count: 5, video_links: ['https://www.youtube.com/watch?v=abc'], brochure_link: null } }, { id: 'p2', name: 'بلا', city: null, district: null, readiness: null, handover: null, knowledge: {}, revision: 'p2' }],
  units: [unit('u1', true), unit('u2', false), unit('u3', true)],
} as unknown as AgentContext);

describe('send_unit_plan', () => {
  it('stages the plan of units this turn found, with their revisions', async () => {
    const tools = new TurnTools(ctx());
    await tools.execute('search', { project_id: 'p1' });
    await expect(tools.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u1', 'u3'] })).resolves.toMatchObject({ status: 'staged', plans_for: ['U1', 'U3'] });
    expect(tools.actions).toContainEqual({ kind: 'unit_plan', project_id: 'p1', unit_id: 'u1', revisions: { p1: 'p-rev', u1: 'r-u1' } });
  });

  it('refuses a unit without a plan, one not found this turn, and more than three', async () => {
    const tools = new TurnTools(ctx());
    await expect(tools.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u1'] })).rejects.toThrow(/search first/);
    await tools.execute('search', { project_id: 'p1' });
    await expect(tools.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u2'] })).rejects.toThrow(/no floor plan file/);
    await expect(tools.execute('send_unit_plan', { project_id: 'p1', unit_ids: ['u1', 'u2', 'u3', 'u4'] })).rejects.toThrow(/1 to 3/);
  });
});

describe('photos, video and brochure', () => {
  it('stages the project photos once, and refuses a project without photos', async () => {
    const tools = new TurnTools(ctx());
    await expect(tools.execute('send_project_photos', { project_id: 'p1' })).resolves.toMatchObject({ status: 'staged', photos: 4 });
    await tools.execute('send_project_photos', { project_id: 'p1' });
    expect(tools.actions.filter((a) => a.kind === 'project_photos')).toEqual([{ kind: 'project_photos', project_id: 'p1', revisions: { p1: 'p-rev' } }]);
    await expect(tools.execute('send_project_photos', { project_id: 'p2' })).rejects.toThrow(/no saved photos/);
  });

  it('lists only http links, and says so when there is nothing', () => {
    const tool = registryTool('project_media')!;
    expect(tool.run(ctx(), { project_id: 'p1' })).toEqual({ project_id: 'p1', name: 'تلال', photo_count: 5, video_links: ['https://www.youtube.com/watch?v=abc'], brochure_link: null });
    expect(tool.run(ctx(), { project_id: 'p2' })).toMatchObject({ photo_count: 0, next: expect.stringMatching(/do not promise/) });
  });
});

describe('appointments', () => {
  const said = ["ممكن نأجل الموعد لبكرة الساعة 6", "ابغى الغي الموعد", "الغي", "أجل الموعد"].map((text, i) => ({ role: "customer", text, at: `2026-12-09T1${i}:00:00Z` }));
  const withAppts = () => ({ ...ctx(), messages: said, appointments: [{ id: 'a1', at: '2026-12-12T17:00:00+03:00', status: 'scheduled', project_id: 'p1', project: 'تلال' }, { id: 'a2', at: '2026-12-14T10:00:00+03:00', status: 'confirmed', project_id: 'outside', project: 'Other' }] } as unknown as AgentContext);

  it('lists the booked appointments, or says there are none', () => {
    expect(registryTool('my_appointments')!.run(withAppts(), {})).toMatchObject({ appointments: [{ appointment_id: 'a1', project: 'تلال' }, { appointment_id: 'a2' }] });
    expect(registryTool('my_appointments')!.run(ctx(), {})).toMatchObject({ appointments: [], next: expect.stringMatching(/No booked/) });
  });

  it('stages a move or a cancel as a request for the team, never a confirmed change', async () => {
    const tools = new TurnTools(withAppts());
    await expect(tools.execute('change_visit', { appointment_id: 'a1', change: 'reschedule', at: '2026-12-13T18:00:00+03:00', customer_evidence: 'ممكن نأجل الموعد لبكرة الساعة 6' })).resolves.toMatchObject({ status: 'request_only', confirmed: false });
    await tools.execute('change_visit', { appointment_id: 'a2', change: 'cancel', customer_evidence: 'ابغى الغي الموعد' });
    expect(tools.actions).toEqual([
      { kind: 'visit_request', project_id: 'p1', at: '2026-12-13T18:00:00+03:00', customer_evidence: 'ممكن نأجل الموعد لبكرة الساعة 6', appointment_id: 'a1', change: 'reschedule' },
      { kind: 'visit_request', project_id: null, at: '2026-12-14T10:00:00+03:00', customer_evidence: 'ابغى الغي الموعد', appointment_id: 'a2', change: 'cancel' },
    ]);
  });

  it('refuses an unknown appointment and a new time in UTC or the past', async () => {
    const tools = new TurnTools(withAppts());
    await expect(tools.execute('change_visit', { appointment_id: 'zz', change: 'cancel', customer_evidence: 'الغي' })).rejects.toThrow(/my_appointments/);
    await expect(tools.execute('change_visit', { appointment_id: 'a1', change: 'reschedule', at: '2026-12-13T15:00:00Z', customer_evidence: 'أجل الموعد' })).rejects.toThrow(/Exact local/);
    await expect(tools.execute('change_visit', { appointment_id: 'a1', change: 'reschedule', at: '2026-12-01T15:00:00+03:00', customer_evidence: 'أجل الموعد' })).rejects.toThrow(/future/);
  });
});
