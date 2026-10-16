import { describe, expect, it, vi } from 'vitest';
import { guardedFetch } from './isolation/network';
import { loadBalancerOrigin, makeReadRoutingFetch, permitsLoadBalancerReads } from './supabaseReadRouting';

const REF = 'bcarvwvdwybriatohjoz';
const PRIMARY = `https://${REF}.supabase.co`;
const BALANCER = `https://${REF}-all.supabase.co`;

function recorder() {
  const calls: { url: string; method: string }[] = [];
  const base = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() });
    return new Response('[]', { status: 200 });
  });
  return { calls, base: base as unknown as typeof fetch };
}

describe('loadBalancerOrigin', () => {
  it('accepts only the bound project load balancer', () => {
    expect(loadBalancerOrigin(BALANCER, REF)).toBe(BALANCER);
    expect(loadBalancerOrigin(`${BALANCER}/`, REF)).toBe(BALANCER);
  });

  it('rejects anything else, so a wrong setting leaves every request on the primary', () => {
    for (const value of [
      undefined,
      '',
      'not a url',
      PRIMARY,
      `http://${REF}-all.supabase.co`,
      'https://otherproject-all.supabase.co',
      `https://${REF}-all.supabase.co.evil.example`,
      `${BALANCER}:8443`,
      `${BALANCER}/rest/v1`,
      `${BALANCER}/?x=1`,
      `https://user:pass@${REF}-all.supabase.co`,
    ]) {
      expect(loadBalancerOrigin(value, REF)).toBeNull();
    }
    expect(loadBalancerOrigin(BALANCER, null)).toBeNull();
  });
});

describe('makeReadRoutingFetch', () => {
  it('sends table and RPC reads to the load balancer', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(`${PRIMARY}/rest/v1/clients?select=id&limit=1`, { method: 'GET' });
    await routed(`${PRIMARY}/rest/v1/clients?select=id`, { method: 'HEAD' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_access_me`);
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/clients?select=id&limit=1`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'HEAD' },
      { url: `${BALANCER}/rest/v1/rpc/alk_access_me`, method: 'GET' },
    ]);
  });

  it('keeps writes, Auth, Storage and Functions on the primary', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(`${PRIMARY}/rest/v1/rpc/alk_access_me`, { method: 'POST', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/clients?id=eq.1`, { method: 'PATCH', body: '{}' });
    await routed(`${PRIMARY}/rest/v1/clients`, { method: 'post', body: '{}' });
    await routed(`${PRIMARY}/auth/v1/user`);
    await routed(`${PRIMARY}/storage/v1/object/public/images/a.png`);
    await routed(`${PRIMARY}/functions/v1/maqsam-incoming-alerts`, { method: 'GET' });
    expect(calls.map((c) => c.url.startsWith(PRIMARY))).toEqual([true, true, true, true, true, true]);
  });

  it('routes a Request object and keeps its method and headers', async () => {
    const { calls, base } = recorder();
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, base);
    await routed(new Request(`${PRIMARY}/rest/v1/clients?select=id`, { headers: { Authorization: 'Bearer t' } }));
    expect(calls).toEqual([{ url: `${BALANCER}/rest/v1/clients?select=id`, method: 'GET' }]);
    const [input] = (base as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect((input as Request).headers.get('Authorization')).toBe('Bearer t');
  });

  it('is the plain fetch when no load balancer is configured', () => {
    const { base } = recorder();
    expect(makeReadRoutingFetch(PRIMARY, null, base)).toBe(base);
  });
});

// The browser installs the network guard as the global fetch (isolation/browser.ts),
// so every routed read passes through it. 2026-10-16: without the guard admitting
// the load balancer, every table read in production failed until rolled back.
describe('routed reads through the browser network guard', () => {
  const OWN = 'https://alkhoyool.wassel.re';

  it('lets routed table and RPC reads reach the load balancer', async () => {
    const { calls, base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(BALANCER));
    const routed = makeReadRoutingFetch(PRIMARY, BALANCER, guarded);
    await routed(`${PRIMARY}/rest/v1/clients?select=id`, { method: 'GET' });
    await routed(`${PRIMARY}/rest/v1/clients?select=id`, { method: 'HEAD' });
    await routed(`${PRIMARY}/rest/v1/rpc/alk_access_me`, { method: 'GET' });
    expect(calls).toEqual([
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'GET' },
      { url: `${BALANCER}/rest/v1/clients?select=id`, method: 'HEAD' },
      { url: `${BALANCER}/rest/v1/rpc/alk_access_me`, method: 'GET' },
    ]);
  });

  it('keeps writes on the primary and refuses anything but reads at the load balancer', async () => {
    const { calls, base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(BALANCER));
    await makeReadRoutingFetch(PRIMARY, BALANCER, guarded)(`${PRIMARY}/rest/v1/clients`, { method: 'POST', body: '{}' });
    expect(calls).toEqual([{ url: `${PRIMARY}/rest/v1/clients`, method: 'POST' }]);
    const refused = 'External network actions are disabled';
    await expect(guarded(`${BALANCER}/rest/v1/clients`, { method: 'POST', body: '{}' })).rejects.toThrow(refused);
    await expect(guarded(`${BALANCER}/auth/v1/user`)).rejects.toThrow(refused);
    await expect(guarded('https://otherproject-all.supabase.co/rest/v1/clients')).rejects.toThrow(refused);
  });

  it('admits nothing extra when no load balancer is configured', async () => {
    const { base } = recorder();
    const guarded = guardedFetch(base, OWN, permitsLoadBalancerReads(null));
    await expect(guarded(`${BALANCER}/rest/v1/clients`)).rejects.toThrow('External network actions are disabled');
  });
});
