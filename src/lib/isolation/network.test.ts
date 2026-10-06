import { describe, expect, it, vi } from 'vitest';
import { guardedFetch } from './network';
import { PROJECT_REF } from './policy';

const origin = `https://${PROJECT_REF}.supabase.co`;
describe('edge-safe redirect isolation', () => {
  it('validates authentication through a transport supporting only manual redirects', async () => {
    const transport = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect !== 'manual') throw new TypeError('Unsupported redirect mode');
      return Response.json({ id: 'fixture' });
    });
    const response = await guardedFetch(transport)(`${origin}/auth/v1/user`, {
      headers: { Authorization: 'Bearer fixture-token' }, redirect: 'follow',
    });
    expect(response.status).toBe(200);
    expect(transport).toHaveBeenCalledOnce();
    expect(transport.mock.calls[0][1]).toEqual({
      headers: { Authorization: 'Bearer fixture-token' }, redirect: 'manual',
    });
  });
  it.each([301, 302, 303, 307, 308])('rejects a %i without following credentials to another host', async status => {
    const transport = vi.fn(async () => new Response(null, {
      status, headers: { Location: 'https://foreign.example/collect' },
    }));
    await expect(guardedFetch(transport)(`${origin}/auth/v1/user`)).rejects.toThrow('Redirects are disabled');
    expect(transport).toHaveBeenCalledOnce();
  });
  it('rejects browser opaque redirect responses', async () => {
    const response = new Response(null);
    Object.defineProperty(response, 'type', { value: 'opaqueredirect' });
    await expect(guardedFetch(vi.fn(async () => response))(`${origin}/auth/v1/user`))
      .rejects.toThrow('Redirects are disabled');
  });
  it('preserves ordinary failures and non-redirect cache responses', async () => {
    for (const status of [401, 403, 304, 500]) {
      const response = new Response(null, { status });
      expect(await guardedFetch(vi.fn(async () => response))(`${origin}/auth/v1/user`)).toBe(response);
    }
  });
});
