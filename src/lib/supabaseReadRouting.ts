/**
 * Plain reads go to the nearest database (2026-10-16).
 *
 * The primary database is in Sydney, about 400 ms per request from Saudi
 * Arabia. A read replica in Frankfurt answers in about 120 ms, and Supabase's
 * API load balancer sends each GET to whichever database is closest to the
 * caller (a Frankfurt read replica for Saudi users). Only PostgREST reads
 * (GET/HEAD under /rest/v1/) are routed there. Writes, RPC POSTs, Auth,
 * Storage, Realtime and Edge Functions keep the primary URL, so public and
 * signed file URLs never carry the load-balancer host, which stops existing
 * when the replica is removed.
 *
 * VITE_SUPABASE_READ_URL switches this on; unset, every request goes to the
 * primary as before.
 */

/** The load-balancer origin when `value` is exactly the bound project's; otherwise null. */
export function loadBalancerOrigin(value: string | undefined, projectRef: string | null): string | null {
  if (!value || !projectRef) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const exact = url.protocol === 'https:' && url.hostname === `${projectRef}-all.supabase.co`
    && !url.port && !url.username && !url.password
    && ['', '/'].includes(url.pathname) && !url.search && !url.hash;
  return exact ? url.origin : null;
}

/**
 * The browser's network guard (isolation/network.ts) only lets requests reach
 * the primary project URL. This admits the load balancer too, for exactly
 * the requests makeReadRoutingFetch sends there: GET/HEAD under /rest/v1/.
 */
export function permitsLoadBalancerReads(readOrigin: string | null): ((url: URL, method: string) => boolean) | undefined {
  if (!readOrigin) return undefined;
  return (url, method) => url.origin === readOrigin && (method === 'GET' || method === 'HEAD')
    && url.pathname.startsWith('/rest/v1/') && !url.username && !url.password;
}

export function makeReadRoutingFetch(
  primaryOrigin: string,
  readOrigin: string | null,
  baseFetch: typeof fetch = (...args) => fetch(...args),
): typeof fetch {
  if (!readOrigin) return baseFetch;
  const reads = `${primaryOrigin}/rest/v1/`;
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if ((method !== 'GET' && method !== 'HEAD') || !url.startsWith(reads)) return baseFetch(input, init);
    const routed = readOrigin + url.slice(primaryOrigin.length);
    return baseFetch(input instanceof Request ? new Request(routed, input) : routed, init);
  };
}
