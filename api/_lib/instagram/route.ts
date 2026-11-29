// Which way each platform's posts go (build item B1, owner decision 13 Nov 2026).
// A platform posts through Wassel's own connection once its switch is on and the company has one
// healthy connected account for it; until then it posts through bundle.social (the bridge) when the
// bridge is set up for this company and selected for the platform; otherwise it cannot be posted to,
// and the reason says why in plain words.
// The in-house adapters are built to each platform's published spec, not observed live.
import type { SupabaseClient } from '@supabase/supabase-js';
import { socialAdapters as adapterMap } from '../../../config/runtimeBindings.js';
import { adPlatformEnabled, snapchatAllowlisted } from '../../../src/lib/isolation/adPlatforms.js';
import { instagramAccount } from '../../../src/lib/isolation/deployment.js';
import { CONNECT_PLATFORM_DEFINITIONS } from '../connect/platforms.js';
import { metaAdAccountPickerEnabled } from '../../../src/lib/isolation/socialConnect.js';
import { SOCIAL_ADAPTER_PLATFORMS, type SocialAdapterPlatform, type SocialDestination } from '../social/adapters/types.js';
import * as provider from './provider.js';

export const PUBLISH_PLATFORMS = SOCIAL_ADAPTER_PLATFORMS;
export type PublishPlatform = SocialAdapterPlatform;
export type PublishRoute = 'in_house' | 'bundle';

/** Why a platform cannot be posted to now. The screen turns each into plain words. */
export type RouteReason =
  | 'reconnect_meta'          // the Page or Instagram account chosen in the Meta picker needs reconnecting
  | 'publishing_off'          // the company's automatic publishing is not switched on
  | 'connect_account'         // Wassel's own connection is on; no healthy connected account yet
  | 'several_accounts'        // Wassel's own connection is on; more than one connected account
  | 'in_house_blocked'        // Wassel's own connection cannot sign in yet (a gap in the platform's published spec)
  | 'bridge_account_missing'  // the bridge is set up, but this platform's account is not in the company's team
  | 'bridge_unreachable'      // the bridge did not answer, or its team does not match this company
  | 'not_available';          // neither Wassel's own connection nor the bridge is on for this platform

export interface RouteAccount {
  /** app_social_connections.id for in-house; bundle.social account id for the bridge. */
  accountId: string;
  externalId: string;
  handle: string;
  connectionId?: string;
}

export interface PlatformRoute {
  platform: PublishPlatform;
  route: PublishRoute | null;
  reason: RouteReason | null;
  /** Wassel's own connection is switched on for this platform. */
  inHouseOn: boolean;
  /** bundle.social is selected for this platform and set up for this company. */
  bridgeOn: boolean;
  account: RouteAccount | null;
}

/** The marker a queued post carries so it is followed on the same route it was sent on. */
export const IN_HOUSE_PREFIX = 'inhouse:';
export function isInHouseDestination(destination: SocialDestination | undefined | null): boolean {
  return typeof destination?.bundle_account_id === 'string' && destination.bundle_account_id.startsWith(IN_HOUSE_PREFIX);
}

type Environment = Record<string, string | undefined>;

/**
 * Wassel's own posting switch for a platform. Every one is off by default, except Meta's config switch (on since
 * 28 Nov for the TEST recordings), which still needs APP_META_ORGANIC_ENABLED on the deployment.
 * Instagram and Facebook also need B7's Meta picker on (`metaAdAccountPickerEnabled`): the picker is
 * where the client chooses the one Page and Instagram account used for ads and posts, so the own
 * connection never starts without a way to make that choice (B1 recheck R1).
 */
export function inHouseSwitchOn(
  platform: PublishPlatform,
  env: Environment = process.env,
  meta: { organic?: boolean; picker?: () => boolean } = {},
): boolean {
  if (platform === 'instagram' || platform === 'facebook') {
    const organic = meta.organic ?? (adapterMap as { metaOrganicEnabled?: boolean }).metaOrganicEnabled === true;
    return organic && env.APP_META_ORGANIC_ENABLED === 'true' && (meta.picker ?? (() => metaAdAccountPickerEnabled()))();
  }
  if (platform === 'snapchat') return adPlatformEnabled('snapchat', 'organic', env) && snapchatAllowlisted();
  return adPlatformEnabled(platform, 'organic', env);
}

/** A gap in the platform's published spec that stops Wassel's own sign-in, if any. */
export function inHouseBlocked(platform: PublishPlatform): string | null {
  if (platform === 'x') return CONNECT_PLATFORM_DEFINITIONS.x.exchangeSpecGap ?? null;
  return null;
}

/** bundle.social is chosen as the bridge for this platform (config/social-adapters.json: "bundle"). */
export function bridgeSelected(platform: PublishPlatform): boolean {
  return (adapterMap as Record<string, unknown>)[platform] === 'bundle' && provider.isSocialPlatform(platform);
}

/** This company's own bundle.social team is set. Reading it publishes nothing. */
export function bridgeConfigured(env: Environment = process.env): boolean {
  return !!env.BUNDLE_SOCIAL_API_KEY?.trim() && !!instagramAccount.teamId && !!instagramAccount.organizationId;
}

const ACCOUNT_KIND: Record<PublishPlatform, string> = {
  instagram: 'ig_account', facebook: 'page', tiktok: 'profile', snapchat: 'profile', linkedin: 'organization', x: 'profile',
};
/** The scopes each in-house adapter checks before it posts (api/_lib/social/adapters/direct.ts). */
const REQUIRED_SCOPES: Partial<Record<PublishPlatform, string[]>> = {
  tiktok: ['video.publish'],
  snapchat: ['snapchat-profile-api'],
  linkedin: ['w_organization_social', 'r_organization_social'],
  x: ['tweet.read', 'tweet.write', 'users.read', 'media.write'],
};

export type ConnectionLookup = (platform: PublishPlatform) => Promise<RouteAccount[]>;

/** No Page and Instagram account was chosen in the Meta picker while several could be used (B7). */
export class MetaChoiceNeeded extends Error {
  /** 'choose': nothing chosen yet; 'reconnect': the chosen Page or account is not usable now. */
  constructor(readonly need: 'choose' | 'reconnect' = 'choose') {
    super(need === 'choose' ? 'Choose which Facebook Page and Instagram account to use.' : 'Reconnect the chosen Facebook Page or Instagram account.');
    this.name = 'MetaChoiceNeeded';
  }
}

type ConnectionRow = { id: string; external_id: string; display_name: string; health: string; token_expires_at: string | null; scopes: unknown; mode?: string | null };

/**
 * The company's healthy, unexpired connections for a platform that grant its posting scopes, one per
 * platform account: a Page or profile registered twice (Wassel-managed and client-owned) counts once,
 * the client-owned row first (B1 review F3). A client-owned TikTok profile with a dated expiry stays
 * eligible after expiry, because its adapter renews the token first (TT-D3).
 *
 * Facebook and Instagram with the Meta picker on (B7, `metaAdAccountPickerEnabled`): posts use the same
 * Page and Instagram account the client chose for its campaigns (`app_meta_campaign_identity`), one choice
 * for ads and posts. With none chosen, MetaChoiceNeeded asks for the choice. With the picker off, exactly
 * one healthy connection is used, as before.
 */
export function registryConnections(
  db: SupabaseClient,
  now: () => number = Date.now,
  pickerOn: () => boolean = () => metaAdAccountPickerEnabled(),
): ConnectionLookup {
  return async platform => {
    const { data, error } = await db.from('app_social_connections')
      .select('id,external_id,display_name,health,token_expires_at,scopes,mode')
      .eq('platform', platform).eq('account_kind', ACCOUNT_KIND[platform]).eq('health', 'connected').limit(20);
    if (error) throw new Error('The company\'s connected accounts could not be read.');
    const required = REQUIRED_SCOPES[platform] ?? [];
    const usable = ((data ?? []) as ConnectionRow[]).filter(row => {
      const expires = row.token_expires_at;
      const fresh = expires === null || (Number.isFinite(Date.parse(expires)) && Date.parse(expires) > now());
      const scopes = Array.isArray(row.scopes) ? row.scopes as string[] : [];
      // TT-D3: a client-owned TikTok profile keeps a refresh token, and the adapter renews it before use
      // (freshConnectionToken), so an expired access token alone does not drop it to the bridge.
      const renewableTikTok = platform === 'tiktok' && row.mode === 'client_owned'
        && expires !== null && Number.isFinite(Date.parse(expires));
      return (fresh || renewableTikTok) && required.every(scope => scopes.includes(scope));
    });
    const byAccount = new Map<string, ConnectionRow>();
    for (const row of [...usable].sort((a, b) => Number(b.mode === 'client_owned') - Number(a.mode === 'client_owned'))) {
      if (!byAccount.has(row.external_id)) byAccount.set(row.external_id, row);
    }
    let rows = [...byAccount.values()];
    if ((platform === 'instagram' || platform === 'facebook') && pickerOn() && rows.length > 0) {
      const identity = await db.from('app_meta_campaign_identity').select('page_connection_id,ig_connection_id').limit(1);
      if (identity.error) throw new Error('The chosen Facebook Page and Instagram account could not be read.');
      const chosen = (identity.data?.[0] ?? null) as { page_connection_id?: string | null; ig_connection_id?: string | null } | null;
      const chosenId = platform === 'facebook' ? chosen?.page_connection_id : chosen?.ig_connection_id;
      const chosenRow = chosenId ? usable.find(row => row.id === chosenId) : undefined;
      if (!chosenRow) throw new MetaChoiceNeeded(chosenId ? 'reconnect' : 'choose');
      rows = [chosenRow];
    }
    return rows.map(row => ({
      accountId: `${IN_HOUSE_PREFIX}${row.id}`,
      connectionId: row.id,
      externalId: row.external_id,
      handle: row.display_name || row.external_id,
    }));
  };
}

export interface RouteOptions {
  /** The company's automatic publishing switch (both routes). */
  publishingOn: boolean;
  connections: ConnectionLookup;
  /** Reads the company's bundle.social team; called at most once, only when a platform needs the bridge. */
  team?: () => Promise<provider.Team>;
  verifyTeam?: typeof provider.verifyTeam;
  channelOf?: typeof provider.channelOf;
  switchOn?: (platform: PublishPlatform) => boolean;
  blocked?: (platform: PublishPlatform) => string | null;
  selected?: (platform: PublishPlatform) => boolean;
  configured?: () => boolean;
}

/** Each platform's route, in the order the screen shows them. Never throws for one platform's trouble. */
export async function resolveRoutes(options: RouteOptions, platforms: readonly PublishPlatform[] = PUBLISH_PLATFORMS): Promise<PlatformRoute[]> {
  const switchOn = options.switchOn ?? (p => inHouseSwitchOn(p));
  const blocked = options.blocked ?? inHouseBlocked;
  const selected = options.selected ?? bridgeSelected;
  const configured = (options.configured ?? (() => bridgeConfigured()))();
  let team: Promise<provider.Team | null> | null = null;
  const readTeam = () => team ??= (async () => {
    if (!options.team) return null;
    try {
      const value = await options.team();
      (options.verifyTeam ?? provider.verifyTeam)(value);
      return value;
    } catch (error) {
      console.error(`[social] bridge team read failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  })();
  const out: PlatformRoute[] = [];
  for (const platform of platforms) {
    const inHouseOn = switchOn(platform);
    const bridgeOn = selected(platform) && configured;
    const base = { platform, inHouseOn, bridgeOn };
    if (!options.publishingOn) { out.push({ ...base, route: null, reason: 'publishing_off', account: null }); continue; }
    let inHouseReason: RouteReason | null = null;
    if (inHouseOn) {
      if (blocked(platform)) inHouseReason = 'in_house_blocked';
      else {
        let accounts: RouteAccount[] = [];
        let need: MetaChoiceNeeded['need'] | null = null;
        try { accounts = await options.connections(platform); } catch (error) { accounts = []; need = error instanceof MetaChoiceNeeded ? error.need : null; }
        if (accounts.length === 1) { out.push({ ...base, route: 'in_house', reason: null, account: accounts[0]! }); continue; }
        inHouseReason = need === 'reconnect' ? 'reconnect_meta' : need === 'choose' || accounts.length > 1 ? 'several_accounts' : 'connect_account';
      }
    }
    if (bridgeOn && provider.isSocialPlatform(platform)) {
      const current = await readTeam();
      const channel = current ? (options.channelOf ?? provider.channelOf)(current, platform) : null;
      if (channel) {
        out.push({ ...base, route: 'bundle', reason: null, account: { accountId: channel.accountId, externalId: channel.externalId, handle: channel.handle } });
        continue;
      }
      // A spec gap on the own connection is not something the company can act on: say what the bridge needs.
      const bridgeReason: RouteReason = current ? 'bridge_account_missing' : 'bridge_unreachable';
      out.push({ ...base, route: null, reason: inHouseReason && inHouseReason !== 'in_house_blocked' ? inHouseReason : bridgeReason, account: null });
      continue;
    }
    out.push({ ...base, route: null, reason: inHouseReason ?? 'not_available', account: null });
  }
  return out;
}
