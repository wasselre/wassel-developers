import { instagramCapability as capability } from './instagramConfig.js';

/** Reviewed routes only. Runtime activation also requires server-side settings. */
export function instagramPathEnabled(path: string): boolean {
  return capability.apiPaths.includes(path);
}
