import { assertProjectUrl, externalActionsEnabled } from './policy.js';

/** A capability's own allowlist. May ask the database, so the answer can arrive later. */
export type EgressPermit = (url: URL, method: string) => boolean | Promise<boolean>;

export function guardedFetch(original: typeof fetch, ownOrigin?: string, permits?: EgressPermit): typeof fetch {
  return async (input, init) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl, ownOrigin);
    let ownProject = false;
    try { ownProject = assertProjectUrl(url.origin) === url.origin; } catch { /* Other origins need an explicit capability. */ }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (!ownProject && url.origin !== ownOrigin && !externalActionsEnabled() && !(await permits?.(url, method))) {
      throw new Error('External network actions are disabled for this deployment.');
    }
    // Vercel's edge runtime supports manual redirects, but rejects 'error'.
    // Never follow a redirect or expose it as a usable response to callers.
    const response = await original(input, { ...init, redirect: 'manual' });
    if (response.type === 'opaqueredirect' || [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      throw new Error('Redirects are disabled for this deployment.');
    }
    return response;
  };
}
