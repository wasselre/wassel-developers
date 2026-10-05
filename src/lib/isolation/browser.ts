import { guardedFetch } from './network';

if (typeof window !== 'undefined') {
  globalThis.fetch = guardedFetch(globalThis.fetch.bind(globalThis), window.location.origin);
}
