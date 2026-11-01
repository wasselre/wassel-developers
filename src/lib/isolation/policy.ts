import { isolation, maqsam } from '../../../config/runtimeBindings.js';
import { instagramPathEnabled } from './instagram.js';
import { whatsappPathEnabled } from './whatsapp.js';
import { metaPathEnabled } from '../metaConnection/policy.js';
import { manychatTagsPathEnabled } from './manychatTags.js';
import { clientSummaryPathEnabled } from './clientSummary.js';
import { reservationLinkPathEnabled } from './reservationLink.js';

export const PROJECT_REF = isolation.supabaseProjectRef as string | null;
export const CACHE_NAMESPACE = `wassel-developers:${PROJECT_REF ?? 'unconfigured'}:`;

export function assertProjectUrl(value: string): string {
  if (!PROJECT_REF) throw new Error('Alkhoyool Supabase project has not been bound yet.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== `${PROJECT_REF}.supabase.co` || url.port || url.username || url.password) {
    throw new Error('Supabase URL does not match the approved Alkhoyool project.');
  }
  return url.origin;
}

// Reviewed routes authenticate callers and enforce their own runtime activation.
// New capabilities require a reviewed change to this allowlist.
export function apiPathEnabled(path: string): boolean {
  return path === '/api/version' || instagramPathEnabled(path) || whatsappPathEnabled(path) || metaPathEnabled(path) || manychatTagsPathEnabled(path) || clientSummaryPathEnabled(path) || reservationLinkPathEnabled(path) || (maqsam.enabled && maqsam.apiPaths.includes(path));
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
