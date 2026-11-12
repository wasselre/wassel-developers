import { beforeEach, describe, expect, it, vi } from 'vitest';

// AI-10: /api/client-summary needs Sales clients.view AND client_summary.view. A role without the
// summary key gets 403 and no model call.
const s = vi.hoisted(() => ({ held: new Set<string>(), asked: [] as string[], calls: 0 }));

vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  withAuth: async (_req: Request, handler: (user: unknown) => Promise<Response>) => {
    try { return await handler({ userId: 'u1', email: 'person@example.invalid' }); }
    catch (e) { const status = (e as { status?: number }).status ?? 500; return Response.json({ error: String((e as Error).message) }, { status }); }
  },
  jsonOk: (body: unknown) => Response.json(body),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../workspaceAccess', () => ({
  requirePermission: async (_req: Request, needs: readonly (readonly [string, string])[]) => {
    s.asked.push(...needs.map(([kind, key]) => `${kind}:${key}`));
    if (!needs.some(([kind, key]) => s.held.has(`${kind}:${key}`))) throw Object.assign(new Error('Workspace permission required.'), { status: 403 });
  },
  callerSupabase: () => ({ rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock('../../../src/lib/isolation/policy.js', () => ({ apiPathEnabled: () => false }));
vi.mock('../clientSummaryAi', () => ({
  SYSTEM_PROMPT: 'system',
  summaryUserContent: () => 'facts',
  kimiSummary: async () => { s.calls += 1; return 'A short summary.'; },
}));

import onDemand from '../../client-summary';

const ask = () => onDemand(new Request('https://app.example.test/api/client-summary', { method: 'POST', body: JSON.stringify({ facts: { calls: [] } }) }));

beforeEach(() => { s.held = new Set(); s.asked = []; s.calls = 0; });

describe('the client summary permission on the server', () => {
  it('refuses a role with clients.view but without client_summary.view, before any model call', async () => {
    s.held = new Set(['sales:clients.view']);
    const res = await ask();
    expect(res.status).toBe(403);
    expect(s.asked).toEqual(['sales:clients.view', 'sales:client_summary.view']);
    expect(s.calls).toBe(0);
  });

  it('refuses a role with only client_summary.view', async () => {
    s.held = new Set(['sales:client_summary.view']);
    expect((await ask()).status).toBe(403);
    expect(s.calls).toBe(0);
  });

  it('answers a role holding both', async () => {
    s.held = new Set(['sales:clients.view', 'sales:client_summary.view']);
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: 'A short summary.' });
    expect(s.calls).toBe(1);
  });
});
