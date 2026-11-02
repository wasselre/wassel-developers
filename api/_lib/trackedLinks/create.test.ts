// The staff route that makes a tracked link: who may, for which conversation (api/tracked-links/create.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  permitted: true,
  visibleToCaller: true,
  existsAtAll: true,
  minted: [] as Array<Record<string, unknown>>,
}));

vi.mock('../auth.js', async (orig) => {
  const real = await orig<typeof import('../auth.js')>();
  return {
    ...real,
    withAuth: async (_req: Request, handler: (user: { userId: string; email: string }) => Promise<Response>) => {
      try { return await handler({ userId: 'auth-1', email: 'x@example.test' }); }
      catch (e) { return e instanceof real.AuthError ? real.jsonError(e.status, e.message) : real.jsonError(500, String(e)); }
    },
  };
});
vi.mock('../workspaceAccess.js', async () => {
  const { AuthError } = await import('../auth.js');
  return { requirePermission: async (_req: Request, needs: unknown) => {
    expect(needs).toEqual([['sales', 'conversations.send']]);
    if (!state.permitted) throw new AuthError(403, 'Workspace permission required.');
  } };
});
const query = (row: () => unknown) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row(), error: null }) }) }) });
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (table: string) => query(() => (table === 'users' ? { id: 'user-1' } : state.visibleToCaller ? { id: 'chat' } : null)) }),
}));
vi.mock('../serviceClient.js', () => ({
  makeServiceClient: () => ({
    from: () => query(() => (state.existsAtAll ? { id: 'chat' } : null)),
    rpc: async (_name: string, args: { p_action: string; p: Record<string, unknown> }) => {
      state.minted.push(args.p);
      return { data: { token: args.p.token, sections: ['photos'], cover_file_id: null }, error: null };
    },
  }),
}));

process.env.SUPABASE_ANON_KEY ??= 'anon-test-key';
const { default: handler } = await import('../../tracked-links/create');
const P = '11111111-1111-4111-8111-111111111111';
const post = (body: unknown) => handler(new Request('https://co.app.test/api/tracked-links/create', {
  method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));

describe('making a tracked link for a conversation', () => {
  beforeEach(() => { Object.assign(state, { permitted: true, visibleToCaller: true, existsAtAll: true, minted: [] }); });

  it('needs the Sales permission to send in conversations', async () => {
    state.permitted = false;
    const res = await post({ projectId: P, chatWid: '966500000001@c.us' });
    expect(res.status).toBe(403);
    expect(state.minted).toHaveLength(0);
  });

  it('refuses someone else\'s conversation', async () => {
    state.visibleToCaller = false;
    const res = await post({ projectId: P, chatWid: '966500000001@c.us' });
    expect(res.status).toBe(403);
    expect(state.minted).toHaveLength(0);
  });

  it('allows a conversation that does not exist yet, and records who made the link', async () => {
    state.visibleToCaller = false;
    state.existsAtAll = false;
    const res = await post({ projectId: P, chatWid: '966500000001@c.us', sentVia: 'bulk', lang: 'en' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect((body.urls as Record<string, string>).photos).toMatch(/^https:\/\/app\.invalid\/v\/[A-Za-z0-9]{12}\/photos$/);
    expect(state.minted[0]).toMatchObject({ project_id: P, sent_via: 'bulk', user_id: 'user-1', chat_wid: '966500000001@c.us' });
  });

  it('checks what it is given before anything is written', async () => {
    expect((await post({ projectId: 'x', chatWid: '966500000001@c.us' })).status).toBe(400);
    expect((await post({ projectId: P, chatWid: 'not a chat' })).status).toBe(400);
    expect((await post({ projectId: P, chatWid: '966500000001@c.us', unitId: 'bad' })).status).toBe(400);
    expect((await post({ projectId: P, chatWid: '966500000001@c.us', unitIds: ['bad'] })).status).toBe(400);
    expect(state.minted).toHaveLength(0);
    expect((await handler(new Request('https://co.app.test/api/tracked-links/create'))).status).toBe(405);
  });
});
