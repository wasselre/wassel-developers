// Wassel-only pause helper: pauses LinkedIn campaigns with Wassel's billing-admin token, one status-only
// PARTIAL_UPDATE per campaign, so a client token that has gone does not leave Wassel's money running.
import type { SupabaseClient } from '@supabase/supabase-js';
import { LINKEDIN_API, linkedinTransport, type LinkedinPermit, type LinkedinTransport } from './transport.js';
import { wasselLinkedinAccount, wasselPermit, type LinkedinAccount } from './wasselAccess.js';

export interface WasselPauseResult {
  externalId: string;
  state: 'confirmed' | 'failed' | 'unknown';
  detail?: string;
}

export interface WasselPauseOptions {
  transport?: LinkedinTransport;
  permit?: LinkedinPermit;
  resolveWasselAccount?: (accountId: string) => Promise<LinkedinAccount>;
}

export async function pauseLinkedinCampaignsWithWassel(
  db: SupabaseClient,
  accountId: string,
  campaignIds: string[],
  options: WasselPauseOptions = {},
): Promise<WasselPauseResult[]> {
  const ids = [...new Set(campaignIds)];
  if (!/^\d{1,20}$/.test(accountId) || ids.some(id => !/^\d{1,20}$/.test(id))) throw new Error('Numeric LinkedIn ad account and campaign ids are required.');
  if (!ids.length) return [];
  let account: LinkedinAccount;
  try {
    account = await (options.resolveWasselAccount ?? (id => wasselLinkedinAccount(db, id)))(accountId);
    if (account.externalId !== accountId || account.wassel !== true) throw new Error('Wassel access is invalid.');
  } catch {
    return ids.map(externalId => ({ externalId, state: 'unknown', detail: 'Wassel billing-admin access could not be confirmed.' }));
  }
  const transport = options.transport ?? linkedinTransport;
  const permit = options.permit ?? wasselPermit(db);
  const results: WasselPauseResult[] = [];
  for (const externalId of ids) {
    const url = `${LINKEDIN_API}/adAccounts/${accountId}/adCampaigns/${externalId}`;
    const body = { patch: { $set: { status: 'PAUSED' } } };
    try {
      if (!await permit(new URL(url), 'POST', accountId, body)) {
        results.push({ externalId, state: 'failed', detail: 'The Wassel pause was refused before sending.' });
        continue;
      }
      const response = await transport({ method: 'POST', url, token: account.token, restliMethod: 'PARTIAL_UPDATE', body });
      if (response.status >= 500 || response.status === 429) results.push({ externalId, state: 'unknown', detail: 'LinkedIn did not confirm the pause.' });
      else if (response.status < 200 || response.status >= 300) results.push({ externalId, state: 'failed', detail: 'LinkedIn refused the pause.' });
      else results.push({ externalId, state: 'confirmed' });
    } catch {
      results.push({ externalId, state: 'unknown', detail: 'LinkedIn did not confirm the pause.' });
    }
  }
  return results;
}
