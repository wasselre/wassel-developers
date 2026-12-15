// What uses a template (15 Dec 2026): its account's unfinished broadcasts and the flows whose steps send it.
import { describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ filters: [] as Array<[string, string, unknown]> }));
function query(table: string, rows: unknown[]) {
  const b: Record<string, unknown> = {};
  for (const name of ['select', 'order', 'limit']) b[name] = () => b;
  b.eq = (col: string, v: unknown) => { f.filters.push([table, col, v]); return b; };
  b.in = (col: string, v: unknown) => { f.filters.push([table, col, v]); return b; };
  b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve);
  return b;
}
const step = (name: string, language: string) => ({ id: 'n1', type: 'template', name, language, params: [], next: null });
vi.mock('../supabaseServer.js', () => ({
  getServiceSupabase: () => ({
    from: (table: string) => query(table, table === 'app_whatsapp_templates' ? [{ waba_id: 'W1', name: 'open_house', language: 'ar' }]
      : table === 'app_whatsapp_broadcasts' ? [{ id: 'b1', name: 'Malqa launch', status: 'scheduled', scheduled_at: '2026-12-16T09:00:00Z' }]
      : [
        { id: 'f1', name_ar: 'ترحيب', name_en: 'Welcome', status: 'active', sessions: [], graph: { nodes: [step('open_house', 'ar')] }, published_graph: { nodes: [step('open_house', 'ar')] } },
        { id: 'f2', name_ar: 'متابعة', name_en: 'Follow-up', status: 'draft', sessions: ['line_b'], graph: { nodes: [step('open_house', 'ar')] }, published_graph: null },
        { id: 'f3', name_ar: 'آخر', name_en: 'Other', status: 'active', sessions: ['line_a'], graph: { nodes: [step('open_house', 'en')] }, published_graph: null },
      ]),
  }),
}));
vi.mock('./lines.js', () => ({ cloudLines: async () => [{ wabaId: 'W1', session: 'line_a' }, { wabaId: 'W2', session: 'line_b' }] }));

const { templateUses } = await import('./templateUses');

describe('what uses a template', () => {
  it("lists its account's unfinished broadcasts and the flows on its lines whose steps send it", async () => {
    const uses = await templateUses('1234567890');
    expect(uses.broadcasts).toEqual([{ id: 'b1', name: 'Malqa launch', status: 'scheduled', scheduled_at: '2026-12-16T09:00:00Z' }]);
    // f2 runs on another account's line; f3 sends the English version.
    expect(uses.flows).toEqual([{ id: 'f1', name_ar: 'ترحيب', name_en: 'Welcome', status: 'active', steps: 1, live: true }]);
    expect(f.filters).toEqual(expect.arrayContaining([['app_whatsapp_broadcasts', 'session_name', ['line_a']], ['app_whatsapp_broadcasts', 'status', ['draft', 'scheduled', 'sending']]]));
  });

  it('shows counts but no names to someone whose role opens neither broadcasts nor flows', async () => {
    const uses = await templateUses('1234567890', { broadcastNames: false, flowNames: false });
    expect(uses.broadcasts).toEqual([{ id: 'b1', name: null, status: 'scheduled', scheduled_at: '2026-12-16T09:00:00Z' }]);
    expect(uses.flows).toEqual([{ id: 'f1', name_ar: null, name_en: null, status: 'active', steps: 1, live: true }]);
  });
});
