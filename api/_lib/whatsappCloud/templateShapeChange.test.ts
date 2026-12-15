// When a template comes to ask for other values (15 Dec 2026): scheduled broadcasts go back to drafts, one that is
// sending stops, and flow steps filled before shapes were recorded take the old shape so their send is refused.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Op = { table: string; kind: string; values?: unknown; filters: Array<[string, string, unknown]> };
const f = vi.hoisted(() => ({ ops: [] as Op[], casts: [] as unknown[], flows: [] as unknown[] }));
function query(table: string) {
  const op: Op = { table, kind: 'select', filters: [] };
  f.ops.push(op);
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.update = (values: unknown) => { op.kind = 'update'; op.values = values; return b; };
  b.delete = () => { op.kind = 'delete'; return b; };
  for (const name of ['eq', 'in', 'is']) b[name] = (col: string, v: unknown) => { op.filters.push([name, col, v]); return b; };
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({
    data: op.kind === 'select' ? (table === 'app_whatsapp_flows' ? f.flows : f.casts) : [{ id: 'x' }], error: null,
  }).then(resolve);
  return b;
}
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ from: (t: string) => query(t) }) }));
vi.mock('./lines.js', () => ({ cloudLines: async () => [{ wabaId: 'W1', session: 'line_a' }, { wabaId: 'W2', session: 'line_b' }] }));

const { templateShapeChanged } = await import('./templateShapeChange');
const step = (shape?: string, language = 'ar') => ({ id: 'n1', type: 'template', name: 'offer', language, params: ['Sara'], next: null, ...(shape ? { shape } : {}) });

beforeEach(() => { f.ops = []; f.casts = []; f.flows = []; });

describe('a template that now asks for other values', () => {
  it('does nothing when the shape is the same', async () => {
    await expect(templateShapeChanged('W1', 'offer', 'ar', 'b1h0u1c0', 'b1h0u1c0')).resolves.toEqual({ returned: 0, stopped: 0, flows: 0 });
    expect(f.ops).toEqual([]);
  });

  it("returns a scheduled broadcast to drafts and stops a sending one, on that account's lines only", async () => {
    f.casts = [{ id: 'b1', status: 'scheduled', version: 3, params_shape: 'b1h0u1c0' }, { id: 'b2', status: 'sending', version: 5, params_shape: 'b1h0u1c0' }, { id: 'b3', status: 'scheduled', version: 1, params_shape: 'b2h0u0c0' }];
    const result = await templateShapeChanged('W1', 'offer', 'ar', 'b1h0u1c0', 'b2h0u0c0');
    expect(result).toMatchObject({ returned: 1, stopped: 1 });
    const updates = f.ops.filter((o) => o.kind === 'update' && o.table === 'app_whatsapp_broadcasts');
    expect(updates[0]).toMatchObject({ values: { params_shape: 'b1h0u1c0' }, filters: expect.arrayContaining([['in', 'session_name', ['line_a']], ['is', 'params_shape', null]]) });
    expect(updates[1]).toMatchObject({ values: { status: 'draft', scheduled_at: null, total: 0, version: 4 } });
    expect(updates[2]).toMatchObject({ values: { status: 'cancelled', version: 6 } });
    expect(f.ops.some((o) => o.kind === 'delete' && o.table === 'app_whatsapp_broadcast_recipients')).toBe(true);
    expect(f.ops.some((o) => o.kind === 'update' && o.table === 'app_whatsapp_broadcast_recipients' && (o.values as { status: string }).status === 'skipped')).toBe(true);
  });

  it('gives flow steps saved without a shape the old one, and leaves steps already filled for a shape alone', async () => {
    f.flows = [
      { id: 'f1', graph: { nodes: [step()] }, published_graph: { nodes: [step()] } },
      { id: 'f2', graph: { nodes: [step('b2h0u0c0')] }, published_graph: null },
      { id: 'f3', graph: { nodes: [step(undefined, 'en')] }, published_graph: null },
    ];
    const result = await templateShapeChanged('W1', 'offer', 'ar', 'b1h0u1c0', 'b2h0u0c0');
    expect(result.flows).toBe(1);
    const flowUpdate = f.ops.find((o) => o.kind === 'update' && o.table === 'app_whatsapp_flows')!;
    expect(flowUpdate.values).toEqual({ graph: { nodes: [step('b1h0u1c0')] }, published_graph: { nodes: [step('b1h0u1c0')] } });
  });
});
