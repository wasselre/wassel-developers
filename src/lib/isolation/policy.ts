import isolation from '../../../config/isolation.json' with { type: 'json' };
import maqsam from '../../../config/maqsam.json' with { type: 'json' };

export const PROJECT_REF = isolation.supabaseProjectRef as string | null;
export const CACHE_NAMESPACE = `alkhoyool-os:${PROJECT_REF ?? 'unconfigured'}:`;

export function assertProjectUrl(value: string): string {
  if (!PROJECT_REF) throw new Error('Alkhoyool Supabase project has not been bound yet.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== `${PROJECT_REF}.supabase.co` || url.port || url.username || url.password) {
    throw new Error('Supabase URL does not match the approved Alkhoyool project.');
  }
  return url.origin;
}

// Only version detection is enabled until the new backend has been verified.
// New capabilities require a reviewed change to this allowlist.
export function apiPathEnabled(path: string): boolean {
  return path === '/api/version' || (maqsam.enabled && maqsam.apiPaths.includes(path));
}

export function externalActionsEnabled(): boolean {
  return isolation.externalActionsEnabled === true;
}

export function requireAppUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('APP_URL is required.');
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid APP_URL.');
  return url.origin;
}
