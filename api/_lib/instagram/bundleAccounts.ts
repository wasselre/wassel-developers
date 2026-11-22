import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deploymentOrigin, instagramAccount } from '../../../src/lib/isolation/deployment.js';
import { instagramBinding } from '../../../src/lib/isolation/instagramConfig.js';
import { bridgeConfigured, bridgeSelected } from './route.js';
import * as provider from './provider.js';

type Platform = provider.SocialPlatform;
interface SocialAccount {
  id: string;
  type: string;
  teamId: string;
  externalId?: string | null;
  deletedAt?: string | null;
  deleteOn?: string | null;
  instagramConnectionMethod?: 'FACEBOOK' | 'INSTAGRAM' | null;
  channels?: { id: string; name?: string | null; username?: string | null }[] | null;
}

const oauthHosts: Record<Platform, readonly string[]> = {
  instagram: ['www.facebook.com', 'www.instagram.com', 'api.instagram.com'],
  facebook: ['www.facebook.com'],
  tiktok: ['www.tiktok.com'],
  snapchat: ['accounts.snapchat.com'],
  linkedin: ['www.linkedin.com'],
  x: ['twitter.com', 'api.twitter.com', 'x.com'],
};

export function bundleManagementEnabled() {
  return instagramBinding.connectionChecksEnabled && bridgeConfigured()
    && process.env.APP_BUNDLE_ACCOUNT_SETUP === 'true'
    && process.env.APP_INSTAGRAM_ENABLED !== 'true'
    && Boolean(deploymentOrigin()?.startsWith('https://'));
}

class SetupError extends Error {
  constructor(readonly status: number, readonly reason: string) { super(reason); }
}

function stateMac(value: string, platform: Platform, userId: string): Buffer {
  return createHmac('sha256', process.env.BUNDLE_SOCIAL_API_KEY!.trim())
    .update(JSON.stringify(['wassel-bundle-oauth-v1', deploymentOrigin(), instagramAccount.organizationId, instagramAccount.teamId, platform, userId, value]))
    .digest();
}

function oauthState(platform: Platform, userId: string): string {
  const value = `${Date.now() + 15 * 60_000}.${randomBytes(24).toString('base64url')}`;
  return `${value}.${stateMac(value, platform, userId).toString('base64url')}`;
}

function verifyState(token: unknown, platform: Platform, userId: string) {
  if (typeof token !== 'string' || !/^\d{13}\.[\w-]{32}\.[\w-]{43}$/.test(token)) throw new SetupError(400, 'return_expired');
  const [expires, nonce, mac] = token.split('.');
  const supplied = Buffer.from(mac!, 'base64url');
  if (Number(expires) <= Date.now() || !timingSafeEqual(stateMac(`${expires}.${nonce}`, platform, userId), supplied)) {
    throw new SetupError(400, 'return_expired');
  }
}

export function bundleOAuthUrl(raw: string, platform: Platform): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SetupError(502, 'oauth_unavailable'); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !oauthHosts[platform].includes(url.hostname)) {
    throw new SetupError(502, 'oauth_unavailable');
  }
  return url.href;
}

async function readAccount(platform: Platform): Promise<SocialAccount | null> {
  const type = provider.TYPE[platform];
  const teamId = instagramAccount.teamId;
  try {
    const account = await provider.providerRequest<SocialAccount>('GET', '/social-account/by-type?' + new URLSearchParams({ type, teamId }));
    if (!account || account.deletedAt) return null;
    if (account.deleteOn) throw new SetupError(409, 'account_removal_pending');
    if (!account.id || account.type !== type || account.teamId !== teamId) throw new SetupError(409, 'team_mismatch');
    return account;
  } catch (e) {
    if (e instanceof provider.ProviderError && e.status === 404) return null;
    throw e;
  }
}

async function assertQueueClear(db: SupabaseClient, platform: Platform) {
  // A remote disconnect can remove a destination from posts Bundle already holds.
  const { data, error } = await db.from('app_instagram_jobs').select('id')
    .eq('snapshot->>platform', platform)
    .not('status', 'in', '(posted,cancelled)')
    // A local error can still retain a DRAFT/REVIEW post at the provider. Only a failure
    // proven never handed off is safe to ignore; cancel/reconcile attempted sends first.
    .or('status.neq.error,provider_id.not.is.null,create_attempted_at.not.is.null').limit(1);
  if (error) throw new SetupError(503, 'queue_unavailable');
  if (data?.length) throw new SetupError(409, 'pending_posts');
}

export async function bundleAccountAction(db: SupabaseClient, payload: Record<string, unknown>, userId: string): Promise<Response> {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    if (!bundleManagementEnabled()) throw new SetupError(503, 'setup_unavailable');
    const platform = payload.platform;
    if (!provider.isSocialPlatform(platform) || !bridgeSelected(platform)) throw new SetupError(400, 'invalid_platform');
    if (payload.action === 'bundle_return') verifyState(payload.state, platform, userId);
    // Account operations are always scoped to the deployment's verified team and organization.
    const team = await provider.getTeam();
    provider.verifyTeam(team, platform);
    const account = await readAccount(platform);
    const teamAccounts = team.socialAccounts.filter(member => member.type === provider.TYPE[platform] && !member.deletedAt);
    const current = teamAccounts[0];
    if (teamAccounts.length !== (account ? 1 : 0)
      || (account && (current?.id !== account.id || (current.externalId ?? null) !== (account.externalId ?? null)))) {
      throw new SetupError(409, 'account_changed');
    }
    const reconnectInPlace = platform === 'instagram' && account?.instagramConnectionMethod === 'INSTAGRAM'
      && !instagramAccount.bundleAccountId;
    if (payload.action === 'bundle_account' || payload.action === 'bundle_return') return reply({
      accountId: account?.id ?? null,
      selectedId: account?.externalId ?? null,
      ...(account ? { reconnectInPlace } : {}),
      targets: (account?.channels ?? []).map(channel => ({
        id: channel.id, label: channel.name || channel.username || channel.id,
      })),
    });

    await assertQueueClear(db, platform);
    if (payload.accountId !== (account?.id ?? null) || payload.selectedId !== (account?.externalId ?? null)) {
      throw new SetupError(409, 'account_changed');
    }
    const binding = { type: provider.TYPE[platform], teamId: instagramAccount.teamId };
    if (platform === 'instagram' && instagramAccount.bundleAccountId
      && (payload.action !== 'bundle_select' || payload.channelId !== instagramAccount.externalId)) {
      throw new SetupError(409, 'locked_account');
    }
    if (payload.action === 'bundle_connect') {
      if (account && !reconnectInPlace) throw new SetupError(409, 'disconnect_before_connect');
      const instagramMethod = !reconnectInPlace && payload.instagramMethod === 'FACEBOOK' ? 'FACEBOOK' : 'INSTAGRAM';
      const redirectUrl = new URL('/m/social', deploymentOrigin()!);
      const state = oauthState(platform, userId);
      redirectUrl.searchParams.set('setup', platform);
      redirectUrl.searchParams.set('setup_state', state);
      const result = await provider.providerRequest<{ url: string }>('POST', '/social-account/connect', {
        ...binding, redirectUrl: redirectUrl.href, disableAutoLogin: true,
        ...(platform === 'instagram' ? { instagramConnectionMethod: instagramMethod, ...(reconnectInPlace ? { reconnect: true } : {}), ...(instagramMethod === 'INSTAGRAM' ? { forceBrowserOAuth: true } : {}) } : {}),
        ...(platform === 'snapchat' ? { snapchatConnectionMethod: 'BUSINESS' } : {}),
      });
      return reply({ url: bundleOAuthUrl(result.url, platform), state, returnOrigin: redirectUrl.origin });
    }
    if (!account) throw new SetupError(409, 'account_changed');
    if (payload.action === 'bundle_select') {
      const channelId = account.channels?.find(channel => channel.id === payload.channelId)?.id;
      if (!channelId) throw new SetupError(409, 'invalid_channel');
      await provider.providerRequest('POST', '/social-account/set-channel', { ...binding, channelId });
    } else if (payload.action === 'bundle_disconnect') {
      await provider.providerRequest('DELETE', '/social-account/disconnect', binding);
    } else {
      throw new SetupError(400, 'invalid_action');
    }
    return reply({ ok: true });
  } catch (e) {
    const reason = e instanceof SetupError ? e.reason : 'provider_unavailable';
    return reply({ error: reason, reason }, e instanceof SetupError ? e.status : 502);
  }
}
