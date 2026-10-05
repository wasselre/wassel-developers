import { assertProjectUrl, externalActionsEnabled } from './policy';

export function guardedFetch(original: typeof fetch, ownOrigin?: string): typeof fetch {
  return async (input, init) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl, ownOrigin);
    let ownProject = false;
    try { ownProject = assertProjectUrl(url.origin) === url.origin; } catch { /* Other origins need an explicit capability. */ }
    if (!ownProject && url.origin !== ownOrigin && !externalActionsEnabled()) {
      throw new Error('External network actions are disabled during Alkhoyool setup.');
    }
    // A permitted host cannot silently redirect a credential-bearing request elsewhere.
    return original(input, { ...init, redirect: 'error' });
  };
}
