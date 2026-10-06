import capability from '../../../config/instagram-capability.json' with { type: 'json' };

/** Reviewed routes only. Runtime activation also requires server-side settings. */
export function instagramPathEnabled(path: string): boolean {
  return capability.apiPaths.includes(path);
}
