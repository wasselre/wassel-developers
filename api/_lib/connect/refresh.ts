import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConnectPlatform } from '../../../src/lib/isolation/socialConnect.js';
import { connectionOAuthToken, upsertConnection, type UpsertConnectionInput } from '../socialConnections/index.js';
import {
  ConnectPlatformError,
  refreshPlatformToken,
  type ExchangedConnectToken,
  type PlatformTokenOptions,
} from './platforms.js';

export interface RefreshConnectionInput extends UpsertConnectionInput {
  id: string;
  platform: ConnectPlatform;
}

export async function refreshPlatformConnection(
  client: SupabaseClient,
  input: RefreshConnectionInput,
  options: PlatformTokenOptions = {},
): Promise<ExchangedConnectToken> {
  const { id, ...connection } = input;
  const current = await connectionOAuthToken(client, id);
  if (!current?.refreshToken) throw new ConnectPlatformError('token_exchange_failed');
  const refreshed = await refreshPlatformToken(input.platform, current.refreshToken, options);
  await upsertConnection(client, {
    ...connection,
    token: refreshed.token,
    refreshToken: refreshed.refreshToken,
    expiresAt: refreshed.expiresAt,
    scopes: refreshed.scopes,
  });
  return refreshed;
}
