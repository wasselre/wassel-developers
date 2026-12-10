import { describe, expect, it } from 'vitest';
import { prepareSearch, readBedrooms, readBudget } from './prepare.js';
import { TurnTools } from './tools.js';
import type { AgentContext } from '../../../src/lib/whatsappAgent/types.js';

const unit = (id: string, project_id: string, type: string, bedrooms: number, price: number) => ({ id, project_id, code: id.toUpperCase(), type, bedrooms, area: 120, price, floor: '1', components: [], component_counts: [], revision: '1' });
const project = (id: string, name: string, city: string, district: string) => ({ id, name, city, district, readiness: 'جاهز', handover: null, knowledge: {}, revision: '1' });
function ctx(...texts: string[]): AgentContext {
  return {
    now: '2026-12-09T12:00:00Z',
    messages: [{ id: 'a', role: 'agent', text: 'أهلاً', at: '2026-12-09T11:00:00Z' }, ...texts.map((text, i) => ({ id: `c${i}`, role: 'customer', text, at: '2026-12-09T11:5' + i + ':00Z' }))],
    projects: [project('p1', 'تلال السعادة', 'الرياض', 'حي الملقا'), project('p2', 'مرسى الخليج', 'الدمام', 'حي الشاطئ')],
    units: [unit('u1', 'p1', 'شقة', 3, 950000), unit('u2', 'p1', 'شقة', 2, 700000), unit('u3', 'p2', 'فيلا', 5, 2400000), unit('u4', 'p2', 'شقة', 3, 1100000)],
    profiles: [], calls: [], sent_projects: [], pending_questions: [], colleague_answers: [], commitments: [], asked: [],
  } as unknown as AgentContext;
}

describe('prepare step: reading wishes', () => {
  it('reads budgets the way customers write them', () => {
    expect(readBudget('ميزانيتي مليون')).toBe(1_000_000);
    expect(readBudget('عندي مليون ونص')).toBe(1_500_000);
    expect(readBudget('بحدود ١.٢ مليون')).toBe(1_200_000);
    expect(readBudget('ابي بحدود 900 ألف')).toBe(900_000);
    expect(readBudget('budget 1,500,000')).toBe(1_500_000);
    expect(readBudget('عندي مليون و٩٠٠')).toBe(1_900_000);
    expect(readBudget('كم سعرها مليون؟')).toBeNull(); // a price question, not a budget
    expect(readBudget('والله 560 ألف فوق ميزانيتي، أنا ثابت على 400 ألف')).toBe(400_000);
    expect(readBudget('ميزانيتي تقريباً بين مليون ومليون ونصف')).toBe(1_500_000);
    expect(readBudget('أي حدود تقريبية؟ مليون ولا مليونين؟')).toBeNull();
  });

  it('reads bedrooms in digits and words', () => {
    expect(readBedrooms('ابي شقة ٣ غرف')).toBe(3);
    expect(readBedrooms('غرفتين وصالة')).toBe(2);
    expect(readBedrooms('ثلاث غرف نوم')).toBe(3);
    expect(readBedrooms('3 bedroom flat')).toBe(3);
    expect(readBedrooms('الدور الثالث')).toBeNull();
  });

  it('builds criteria only from the new customer messages, with city and named project', () => {
    expect(prepareSearch(ctx('ابي شقة ٣ غرف في الرياض', 'ميزانيتي مليون'))?.criteria).toEqual({ unit_type: 'شقة', bedrooms: 3, budget_max: 1_000_000, city: 'riyadh' });
    expect(prepareSearch(ctx('عندكم فيلا في مرسى الخليج؟'))?.criteria).toEqual({ unit_type: 'فيلا', project_id: 'p2' });
    expect(prepareSearch(ctx('السلام عليكم، وش المشاريع اللي عندكم في الرياض؟'))).toBeNull();
  });
});

describe('merged search tool', () => {
  it('searches all projects and returns short units that fit on the same unit', async () => {
    const tools = new TurnTools(ctx('x'));
    const r = await tools.execute('search', { unit_type: 'شقة', bedrooms: 3, budget_max: 1_000_000 }) as { projects: Array<{ id: string }>; units: Array<{ id: string }>; total_units: number };
    expect(r.projects.map((p) => p.id)).toEqual(['p1']);
    expect(r.units.map((u) => u.id)).toEqual(['u1']);
    expect(r.total_units).toBe(1);
  });

  it('resolves a project name, and its units can then be sent', async () => {
    const tools = new TurnTools(ctx('x'));
    const r = await tools.execute('search', { project_name: 'Marsa Al Khaleej', unit_type: 'apartment' }) as { units: Array<{ id: string }> };
    expect(r.units.map((u) => u.id)).toEqual(['u4']);
    await expect(tools.execute('send_units', { project_id: 'p2', unit_ids: ['u4'] })).resolves.toMatchObject({ status: 'staged' });
    await expect(tools.execute('search', { project_name: 'برج غير موجود' })).rejects.toThrow(/No approved project/);
  });
});
