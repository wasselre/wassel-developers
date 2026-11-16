import {
  connectionToken,
  createSocialConnectionRequest,
  permitsSocialAccount,
} from '../socialConnections/index.js';
import type { SocialAdapterContext } from './adapters/types.js';

export type MetaPlatform = 'instagram' | 'facebook';
export interface MetaOrganicAccount {
  connectionId: string;
  externalId: string;
  token: string;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function validExpiry(value: unknown): boolean {
  return value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now());
}

export async function registryConnection(platform: MetaPlatform, ctx: SocialAdapterContext): Promise<Omit<MetaOrganicAccount, 'token'>> {
  if (!ctx.db) throw new Error('The publishing registry is unavailable.');
  const connectionId = ctx.destination?.connection_id ?? ctx.channel?.accountId ?? null;
  const pinnedExternalId = ctx.destination?.external_id ?? ctx.channel?.externalId ?? null;
  let query = ctx.db.from('app_social_connections')
    .select('id,external_id,health,token_expires_at')
    .eq('platform', platform)
    .eq('account_kind', platform === 'instagram' ? 'ig_account' : 'page');
  if (connectionId && /^[0-9a-f-]{36}$/i.test(connectionId)) query = query.eq('id', connectionId);
  else if (pinnedExternalId) query = query.eq('external_id', pinnedExternalId);
  else throw new Error('Choose a registered Meta account before publishing.');
  const { data, error } = await query.single();
  const row = record(data);
  if (error || typeof row.id !== 'string' || typeof row.external_id !== 'string'
    || row.health !== 'connected' || !validExpiry(row.token_expires_at)
    || (pinnedExternalId && row.external_id !== pinnedExternalId)
    || (connectionId && row.id !== connectionId)) {
    throw new Error('The selected Meta account needs reconnection.');
  }
  const permitted = await permitsSocialAccount(
    platform,
    row.external_id,
    createSocialConnectionRequest(ctx.db),
  );
  if (!permitted) throw new Error('The selected Meta account is not registered for publishing.');
  return { connectionId: row.id, externalId: row.external_id };
}

export async function registryAccount(platform: MetaPlatform, ctx: SocialAdapterContext): Promise<MetaOrganicAccount> {
  const connection = await registryConnection(platform, ctx);
  const token = await connectionToken(ctx.db!, connection.connectionId);
  if (!token) throw new Error('The selected Meta account needs reconnection.');
  return { ...connection, token };
}
