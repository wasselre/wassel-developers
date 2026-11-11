import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'http';

// The client summary when AI budget refuses (docs/ai-billing.md): the on-demand route answers 409
// with a plain reason, and the worker puts each refused job back to wait and stops its batches.
const s = vi.hoisted(() => ({
  refuse: null as null | { reason: 'budget_reached' | 'feature_paused' | 'feature_not_offered'; retryAt: string | null },
  rpc: [] as [string, Record<string, unknown>][],
  claims: 0,
}));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  withAuth: async (_req: Request, handler: (user: unknown) => Promise<Response>) => handler({ userId: 'u1', email: 'person@example.invalid' }),
  jsonOk: (body: unknown) => Response.json(body),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../workspaceAccess', () => ({ requirePermission: async () => undefined }));
vi.mock('../clientSummaryAi', async () => {
  const { AiBudgetRefusal } = await import('../aiUsage');
  return {
    SYSTEM_PROMPT: 'system', UPDATE_PROMPT: 'update',
    summaryUserContent: () => 'facts',
    kimiSummary: async () => {
      if (s.refuse) throw new AiBudgetRefusal(s.refuse.reason, 'client_summary', s.refuse.retryAt);
      return 'A short summary.';
    },
  };
});
vi.mock('../supabaseServer', () => ({
  getServiceSupabase: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      s.rpc.push([name, args]);
      if (name === 'app_client_summary_claim') {
        s.claims += 1;
        // Always more work waiting: only the refusal may stop the batches.
        return { data: [1, 2].map((n) => ({ client_id: `c${s.claims}-${n}`, claimed_at: 'now', mode: 'full', latest: null, summary: null, covered_until: null })), error: null };
      }
      if (name === 'app_client_summary_facts') {
        return { data: { calls: [], whatsapp: [{ at: '2026-11-01', text: 'hello' }], followups: [], appointments: [], visits: [], changes: [], reservations: [] }, error: null };
      }
      return { data: null, error: null };
    },
  }),
}));

import onDemand from '../../client-summary';
import worker from '../../client-summary-worker';

const ask = (language?: 'ar' | 'en') => onDemand(new Request('https://app.example.test/api/client-summary', { method: 'POST', body: JSON.stringify({ facts: { calls: [] }, ...(language ? { language } : {}) }) }));

async function runWorker(): Promise<{ status: number; body: { done: Record<string, number> } }> {
  let status = 0;
  let body = '';
  const res = {
    set statusCode(v: number) { status = v; },
    setHeader: () => undefined,
    end: (buf: Buffer) => { body = buf.toString('utf8'); },
  } as unknown as ServerResponse;
  await (worker as unknown as (req: IncomingMessage, res: ServerResponse) => Promise<void>)({ headers: { authorization: 'Bearer test-secret' } } as unknown as IncomingMessage, res);
  return { status, body: JSON.parse(body) };
}

beforeEach(() => {
  s.refuse = null; s.rpc = []; s.claims = 0;
  process.env.CLIENT_SUMMARY_WORKER_SECRET = 'test-secret';
});

describe('the client summary when the AI budget refuses', () => {
  it('answers 409 with the reason on demand, and the summary when it may', async () => {
    s.refuse = { reason: 'budget_reached', retryAt: null };
    let res = await ask();
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toMatch(/ceiling for this month is reached/);
    s.refuse = { reason: 'feature_paused', retryAt: null };
    res = await ask();
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toMatch(/paused for now/);
    s.refuse = { reason: 'feature_not_offered', retryAt: null };
    res = await ask('en');
    expect(res.status).toBe(409);
    const unavailableError = (await res.json() as { error: string }).error;
    expect(unavailableError).toBe('Client summaries are not in your plan. Ask Wassel.');
    expect(unavailableError).not.toMatch(/resume by themselves/);
    res = await ask('ar');
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe('ملخصات العملاء ليست ضمن باقتك. تواصل مع وصل.');
    s.refuse = null;
    res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: 'A short summary.' });
  });

  it('puts each refused job back to wait and stops taking batches', async () => {
    s.refuse = { reason: 'budget_reached', retryAt: '2026-12-01T00:00:00Z' };
    const { status, body } = await runWorker();
    expect(status).toBe(200);
    expect(body.done).toMatchObject({ waiting: 2, failed: 0, full: 0 });
    expect(s.claims).toBe(1);
    const waits = s.rpc.filter(([name]) => name === 'app_client_summary_wait');
    expect(waits.map(([, a]) => a)).toEqual([
      { p_client: 'c1-1', p_reason: 'budget_reached', p_until: '2026-12-01T00:00:00Z' },
      { p_client: 'c1-2', p_reason: 'budget_reached', p_until: '2026-12-01T00:00:00Z' },
    ]);
    expect(s.rpc.some(([name]) => name === 'app_client_summary_fail' || name === 'app_client_summary_save')).toBe(false);
  });

  it('drops not-offered work without waiting, failing or claiming another batch', async () => {
    s.refuse = { reason: 'feature_not_offered', retryAt: null };
    const { status, body } = await runWorker();
    expect(status).toBe(200);
    expect(body.done).toMatchObject({ skipped: 2, waiting: 0, failed: 0, full: 0 });
    expect(s.claims).toBe(1);
    expect(s.rpc.filter(([name]) => name === 'app_client_summary_skip').map(([, args]) => args)).toEqual([
      { p_client: 'c1-1', p_claimed_at: 'now' },
      { p_client: 'c1-2', p_claimed_at: 'now' },
    ]);
    expect(s.rpc.some(([name]) => name === 'app_client_summary_wait' || name === 'app_client_summary_fail' || name === 'app_client_summary_save')).toBe(false);
  });
});
