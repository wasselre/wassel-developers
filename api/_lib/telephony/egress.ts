import { maqsam } from '../../../config/runtimeBindings.js';
import { telephonyCapability, telephonyProviderEnabled, validMaqsamApiOrigin, type TelephonyProvider } from '../../../src/lib/isolation/telephony.js';
import { makeServiceClient } from '../serviceClient.js';

export type OriginApproval = (provider: TelephonyProvider, origin: string) => Promise<boolean>;

export async function databaseOriginApproval(provider: TelephonyProvider, origin: string): Promise<boolean> {
  const db = makeServiceClient('api:telephony-egress');
  if (!db) return false;
  const { data, error } = await db.rpc('app_telephony_origin_allowed', { p_provider: provider, p_origin: origin });
  return !error && data === true;
}

function cleanUrl(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
}

function maqsamPath(url: URL, method: string): boolean {
  return (method === 'GET' && (/^\/v3\/calls(?:\/(?:id|reference_id)\/[A-Za-z0-9_-]+)?$/.test(url.pathname)
    || /^\/v3\/recording\/id\/[A-Za-z0-9_-]+$/.test(url.pathname)
    || /^\/v1\/agents\/page\/[0-9]+$/.test(url.pathname))) || (method === 'POST' && url.pathname === '/v2/token');
}

function hatifPath(url: URL, method: string): boolean {
  return (method === 'POST' && ['/connect/token', '/v1/contacts', '/v1/contacts/search'].includes(url.pathname))
    || (method === 'GET' && ['/v1/channels/service-account', '/v1/workspaces/users', '/v1/contacts'].includes(url.pathname))
    || (['GET', 'PUT'].includes(method) && /^\/v1\/contacts\/[0-9a-f-]{36}$/i.test(url.pathname));
}

export async function permitsMaqsam(url: URL, method: string, approved: OriginApproval = databaseOriginApproval): Promise<boolean> {
  if (!maqsam.enabled || process.env.MAQSAM_ENABLED !== 'true' || !cleanUrl(url) || !validMaqsamApiOrigin(url.origin) || !maqsamPath(url, method)) return false;
  return approved('maqsam', url.origin);
}

export async function permitsTelephony(url: URL, method: string, approved: OriginApproval = databaseOriginApproval): Promise<boolean> {
  if (process.env.TELEPHONY_ENABLED !== 'true' || !cleanUrl(url)) return false;
  const provider: TelephonyProvider | null = url.origin === telephonyCapability.providers.hatif.apiOrigin ? 'hatif'
    : validMaqsamApiOrigin(url.origin) ? 'maqsam' : null;
  if (!provider || !telephonyProviderEnabled(provider)) return false;
  if (!(provider === 'hatif' ? hatifPath(url, method) : maqsamPath(url, method))) return false;
  return approved(provider, url.origin);
}
