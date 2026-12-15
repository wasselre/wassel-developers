// When a template comes to ask for other values (15 Dec 2026): broadcasts go through one database function under
// the claim's lock; flow steps filled before shapes were recorded take the old shape, and a running flow with a step
// filled for another shape is paused. Only the template's own account counts.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  rpc: [] as Array<[string, Record<string, unknown>]>,
  updates: [] as Array<{ values: Record<string, unknown>; id: unknown }>,
  released: [] as string[],
  flows: [] as unknown[],
  answer: { returned: 1, stopped: 0, holds: ['wa_bcast:b1'] } as Record<string, unknown>,
}));
vi.mock('../supabaseServer.js', () => ({
  getServiceSupabase: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      f.rpc.push([name, args]);
      if (name === 'app_wallet_hold_release') { f.released.push(String(args.p_ref)); return { data: { ok: true }, error: null }; }
      return { data: f.answer, error: null };
    },
    from: () => {
      let values: Record<string, unknown> | null = null;
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.in = () => b;
      b.update = (v: Record<string, unknown>) => { values = v; return b; };
      b.eq = (_col: string, id: unknown) => { if (values) f.updates.push({ values, id }); return b; };
      b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: values ? null : f.flows, error: null }).then(resolve);
      return b;
    },
  }),
}));
vi.mock('./lines.js', () => ({ cloudLines: async () => [{ wabaId: 'W1', session: 'line_a' }, { wabaId: 'W2', session: 'line_b' }] }));

const { templateShapeChanged } = await import('./templateShapeChange');
const step = (shape?: string, language = 'ar') => ({ id: 'n1', type: 'template', name: 'offer', language, params: ['Sara'], next: null, ...(shape ? { shape } : {}) });

beforeEach(() => { f.rpc = []; f.updates = []; f.released = []; f.flows = []; f.answer = { returned: 1, stopped: 0, holds: ['wa_bcast:b1'] }; });

describe('a template that now asks for other values', () => {
  it('does nothing when the shape is the same', async () => {
    await expect(templateShapeChanged('W1', 'offer', 'ar', 'b1h0u1c0', 'b1h0u1c0')).resolves.toEqual({ returned: 0, stopped: 0, flows: 0, paused: 0 });
    expect(f.rpc).toEqual([]);
  });

  it("hands its account's lines to the broadcast function and releases the holds it gives back", async () => {
    const result = await templateShapeChanged('W1', 'offer', 'ar', 'b1h0u1c0', 'b2h0u0c0');
    expect(f.rpc[0]).toEqual(['app_whatsapp_template_shape_changed', { p_sessions: ['line_a'], p_name: 'offer', p_language: 'ar', p_old: 'b1h0u1c0', p_new: 'b2h0u0c0' }]);
    expect(f.released).toEqual(['wa_bcast:b1']);
    expect(result).toMatchObject({ returned: 1, stopped: 0 });
  });

  it('pauses a running flow whose step was filled for the old shape, and stamps unshaped steps on any flow of the account', async () => {
    f.flows = [
      { id: 'f1', status: 'active', sessions: [], graph: { nodes: [step()] }, published_graph: { nodes: [step()] } },
      { id: 'f2', status: 'draft', sessions: ['line_a'], graph: { nodes: [step('b1h0u1c0')] }, published_graph: null },
      { id: 'f3', status: 'active', sessions: ['line_b'], graph: { nodes: [step()] }, published_graph: { nodes: [step()] } },
      { id: 'f4', status: 'active', sessions: [], graph: { nodes: [step('b2h0u0c0')] }, published_graph: { nodes: [step('b2h0u0c0')] } },
      { id: 'f5', status: 'active', sessions: [], graph: { nodes: [step(undefined, 'en')] }, published_graph: null },
    ];
    const result = await templateShapeChanged('W1', 'offer', 'ar', 'b1h0u1c0', 'b2h0u0c0');
    expect(result).toMatchObject({ flows: 2, paused: 1 });
    expect(f.updates.map((u) => u.id)).toEqual(['f1', 'f2']);
    expect(f.updates[0]!.values).toMatchObject({ status: 'paused', graph: { nodes: [step('b1h0u1c0')] }, published_graph: { nodes: [step('b1h0u1c0')] } });
    expect(f.updates[1]!.values).not.toHaveProperty('status');
  });
});
