import type { SupabaseClient } from '@supabase/supabase-js';
import { permitsGoogleAdsManagerFallback } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { record, type AdPlatformPermit } from '../ads/adapters/direct.js';
import type { GoogleAccount, GoogleTransport } from '../ads/adapters/google.js';
import type { AdsAdapterContext } from '../ads/adapters/types.js';
import { activeGoogleManagerLink, managerGoogleAccount } from './managerAccess.js';

export interface ManagerPauseResult {
  externalId: string;
  state: 'confirmed' | 'failed' | 'unknown';
  detail?: string;
}

export interface ManagerPauseOptions {
  transport?: GoogleTransport;
  permit?: AdPlatformPermit;
  resolveManagerAccount?: (externalId: string, ctx: AdsAdapterContext) => Promise<GoogleAccount>;
  activeLink?: (customerId: string) => Promise<unknown>;
}

export function managerPauseBody(customerId: string, externalIds: string[]): Record<string, unknown> {
  if (!/^\d{1,20}$/.test(customerId) || !externalIds.length || externalIds.some(id => !/^\d+$/.test(id))) {
    throw new Error('Numeric Google customer and campaign ids are required.');
  }
  return {
    operations: externalIds.map(id => ({
      update: { resourceName: `customers/${customerId}/campaigns/${id}`, status: 'PAUSED' },
      updateMask: 'status',
    })),
  };
}

export async function pauseGoogleCampaignsWithManager(
  db: SupabaseClient,
  actorId: string,
  customerId: string,
  externalIds: string[],
  options: ManagerPauseOptions = {},
): Promise<ManagerPauseResult[]> {
  const ids = [...new Set(externalIds)];
  for (const id of ids) managerPauseBody(customerId, [id]);
  if (!ids.length) return [];
  let account: GoogleAccount;
  try {
    account = await (options.resolveManagerAccount ?? managerGoogleAccount)(customerId, { db, actorId });
    if (account.externalId !== customerId || !/^\d{10}$/.test(account.managerId ?? '')) throw new Error('Manager access is invalid.');
  } catch {
    return ids.map(externalId => ({ externalId, state: 'unknown', detail: 'Manager access could not be confirmed.' }));
  }
  const transport = options.transport ?? (await import('../ads/adapters/google.js')).googleAdsTransport;
  const results: ManagerPauseResult[] = [];
  for (const externalId of ids) {
    const body = managerPauseBody(customerId, [externalId]);
    const url = new URL(`https://googleads.googleapis.com/v26/customers/${customerId}/campaigns:mutate`);
    const permit = options.permit ?? ((candidate: URL, method: string, id: string, requestBody?: Record<string, unknown>) =>
      permitsGoogleAdsManagerFallback(candidate, method, id, async customer => {
        await (options.activeLink ?? (value => activeGoogleManagerLink(db, value)))(customer);
        return true;
      }, undefined, undefined, requestBody));
    try {
      if (!await permit(url, 'POST', customerId, body)) {
        results.push({ externalId, state: 'failed', detail: 'Manager pause was refused before sending.' });
        continue;
      }
      const response = await transport({
        url: url.href, method: 'POST', token: account.token, loginCustomerId: account.managerId, body,
      });
      if (response.status >= 500 || response.status === 429 || response.body === null) {
        results.push({ externalId, state: 'unknown', detail: 'Google did not confirm the manager pause.' });
      } else if (response.status < 200 || response.status >= 300 || record(response.body).error) {
        results.push({ externalId, state: 'failed', detail: 'Google refused the manager pause.' });
      } else {
        results.push({ externalId, state: 'confirmed' });
      }
    } catch {
      results.push({ externalId, state: 'unknown', detail: 'Google did not confirm the manager pause.' });
    }
  }
  return results;
}
