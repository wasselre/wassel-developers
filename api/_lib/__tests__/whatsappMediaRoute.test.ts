import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  tokenOk: true, tokenGate: null as Promise<void> | null,
  prepare: vi.fn(), check: vi.fn(), prefetch: vi.fn(), discard: vi.fn(), download: vi.fn(),
}));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  // Like withAuth: verify the token, then run the handler and map its errors.
  withAuth: async (_req: Request, handler: (user: unknown) => Promise<Response>) => {
    if (f.tokenGate) await f.tokenGate;
    if (!f.tokenOk) return Response.json({ error: 'invalid token' }, { status: 401 });
    try { return await handler({ userId: 'synthetic-user' }); }
    catch (error) { return Response.json({ error: (error as Error).message }, { status: (error as { status?: number }).status ?? 500 }); }
  },
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../whatsappChatAccess', () => ({ prepareWhatsAppMediaAccess: f.prepare }));
vi.mock('../workspaceAccess', () => ({ requirePermission: vi.fn(async () => undefined) }));
vi.mock('../whatsappGateway', () => ({
  prefetchFile: f.prefetch, discardPrefetch: f.discard, downloadFile: f.download,
  HaberchatError: class extends Error { constructor(public status: number, message: string) { super(message); } },
}));
import handler from '../../haberchat/files/[id]';

const file = 'wf_app_sales/3EB0AA.jpeg';
const chat = '966500000001@c.us';
const bubble = (headers: Record<string, string> = { Authorization: 'Bearer caller-token', 'X-Chat-Wid': chat }) =>
  new Request(`https://app.example.test/api/haberchat/files/${encodeURIComponent(file)}?deviceId=app_sales`, { headers });
const early = Promise.resolve(new Response('gateway bytes'));

beforeEach(() => {
  vi.clearAllMocks();
  f.tokenOk = true; f.tokenGate = null;
  f.check.mockResolvedValue(undefined);
  f.prepare.mockReturnValue(f.check);
  f.prefetch.mockReturnValue(early);
  f.download.mockResolvedValue(new Response('image bytes', { headers: { 'content-type': 'image/jpeg', 'content-length': '11' } }));
});
describe('Media bubble route', () => {
  it('starts the access reads and the gateway download while the token is still being checked', async () => {
    let release!: () => void;
    f.tokenGate = new Promise((resolve) => { release = resolve; });
    const pending = handler(bubble());
    await Promise.resolve();
    expect(f.prepare).toHaveBeenCalledWith(expect.any(Request), file, 'app_sales', chat);
    expect(f.prefetch).toHaveBeenCalledWith(file);
    expect(f.check).not.toHaveBeenCalled();
    release();
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('image bytes');
    expect(response.headers.get('cache-control')).toBe('private, max-age=86400, immutable');
    expect(f.download).toHaveBeenCalledWith(file, 'app_sales', early);
    expect(f.discard).not.toHaveBeenCalled();
  });
  it('returns no bytes and drops the download when access is refused', async () => {
    f.check.mockRejectedValue(Object.assign(new Error('Media access is not permitted'), { status: 403 }));
    const response = await handler(bubble());
    expect(response.status).toBe(403);
    expect(f.download).not.toHaveBeenCalled();
    expect(f.discard).toHaveBeenCalledWith(early);
  });
  it('drops the download when the token is refused, before any access decision', async () => {
    f.tokenOk = false;
    expect((await handler(bubble())).status).toBe(401);
    expect(f.check).not.toHaveBeenCalled();
    expect(f.download).not.toHaveBeenCalled();
    expect(f.discard).toHaveBeenCalledWith(early);
  });
  it('does not contact the gateway for a request without a bearer token', async () => {
    f.tokenOk = false;
    await handler(bubble({}));
    expect(f.prefetch).not.toHaveBeenCalled();
  });
  it('ignores an oversized conversation hint', async () => {
    await handler(bubble({ Authorization: 'Bearer caller-token', 'X-Chat-Wid': 'x'.repeat(201) }));
    expect(f.prepare).toHaveBeenCalledWith(expect.any(Request), file, 'app_sales', undefined);
  });
});
