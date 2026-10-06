import { assertProjectUrl, externalActionsEnabled } from './policy.js';

export function guardedFetch(original: typeof fetch, ownOrigin?: string, permits?: (url: URL, method: string) => boolean): typeof fetch {
  return async (input, init) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl, ownOrigin);
    let ownProject = false;
    try { ownProject = assertProjectUrl(url.origin) === url.origin; } catch { /* Other origins need an explicit capability. */ }
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (!ownProject && url.origin !== ownOrigin && !permits?.(url, method) && !externalActionsEnabled()) {
      throw new Error('External network actions are disabled during Alkhoyool setup.');
    }
    // A permitted host cannot silently redirect a credential-bearing request elsewhere.
    return original(input, { ...init, redirect: 'error' });
  };
}
