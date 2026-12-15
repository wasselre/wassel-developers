// Marketing «التفاعل» (Engagement; docs/marketing/engagement.md). Owner-approved 15 December 2026.
//
// Two kinds of work, switched apart:
//   * The route /api/marketing-engagement is reviewed and served: it reads opinions with AI (one POST to the Messages
//     API, only while the company's own switch `app_mkt_eng_settings.analysis_enabled` is on, inside the AI budget under
//     the feature `marketing_research`), and it is the one door through which replies, hiding and syncs leave.
//   * Each platform's comments, messages, replies and hiding are switched one by one below, and every one is off. A
//     platform request also needs the environment switch APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED=true. They are built to
//     each platform's published API (docs/marketing/engagement.md "Platforms") and not observed live.
//   * Meta's webhook (/api/webhook/marketing-engagement) is served only while `metaWebhookEnabled` is on.
// Snapchat publishes no API for reading or answering comments or messages on a public profile: it has no switch, and
// the screens say so.
import { metaAds } from './deployment.js';

export type EngagementPlatform = 'facebook' | 'instagram' | 'tiktok' | 'snapchat' | 'linkedin' | 'x';
export type EngagementAction = 'comments' | 'messages' | 'reply' | 'hide';

export interface EngagementCapability {
  enabled: boolean;
  apiPaths: readonly string[];
  webhookPath: string;
  metaWebhookEnabled: boolean;
  /**
   * The timer (`app-mkt-eng-tick`, migration 20261221500000) and the route's `tick`: read comments as they arrive
   * while the company reads on arrival, and poll the switched-on platforms every 5 minutes. Also needs the bearer
   * APP_MKT_ENGAGEMENT_TICK_SECRET on the deployment and `app_origin` + `mkt_eng_tick_secret` in the company's vault.
   */
  tickEnabled: boolean;
  platforms: Record<Exclude<EngagementPlatform, 'snapchat'>, Partial<Record<EngagementAction, boolean>>>;
  anthropicOrigin: string;
  messagesPath: string;
  readModel: string;
  summaryModel: string;
  credentialEnvironmentVariable: string;
}

export const marketingEngagementCapability: EngagementCapability = {
  enabled: true,
  apiPaths: ['/api/marketing-engagement'],
  webhookPath: '/api/webhook/marketing-engagement',
  metaWebhookEnabled: false,
  tickEnabled: false,
  platforms: {
    facebook: { comments: false, messages: false, reply: false, hide: false },
    instagram: { comments: false, messages: false, reply: false, hide: false },
    linkedin: { comments: false, reply: false },
    x: { comments: false, messages: false, reply: false, hide: false },
    tiktok: { comments: false, reply: false, hide: false },
  },
  anthropicOrigin: 'https://api.anthropic.com',
  messagesPath: '/v1/messages',
  /** Reading short comments: many at a time, cheap. */
  readModel: 'claude-haiku-5-5',
  /** The written summary of a period: one call, worth the better writer. */
  summaryModel: 'claude-sonnet-5-5',
  credentialEnvironmentVariable: 'APP_ANTHROPIC_API_KEY',
};

export const ENGAGEMENT_PLATFORMS_ENV = 'APP_MKT_ENGAGEMENT_PLATFORMS_ENABLED';
export const ENGAGEMENT_TICK_SECRET_ENV = 'APP_MKT_ENGAGEMENT_TICK_SECRET';
/** Meta's app for Pages and Instagram (the marketing Connect app): its secret signs the webhook, its token answers the check. */
export const ENGAGEMENT_META_SECRET_ENV = 'APP_MKT_ENGAGEMENT_META_APP_SECRET';
export const ENGAGEMENT_META_VERIFY_ENV = 'APP_MKT_ENGAGEMENT_META_VERIFY_TOKEN';

/** Platforms whose published APIs have no way to read or answer comments or messages. */
export const ENGAGEMENT_UNSUPPORTED: Partial<Record<EngagementPlatform, readonly EngagementAction[]>> = {
  snapchat: ['comments', 'messages', 'reply', 'hide'],
  linkedin: ['messages', 'hide'],
  tiktok: ['messages'],
};

export function marketingEngagementPathEnabled(path: string, config: EngagementCapability = marketingEngagementCapability): boolean {
  if (!config.enabled) return false;
  if ((config.apiPaths as readonly string[]).includes(path)) return true;
  return path === config.webhookPath && config.metaWebhookEnabled;
}

/** The code switch for one platform and action (the browser reads this to decide what to show). */
export function engagementSwitch(platform: string, action: EngagementAction, config: EngagementCapability = marketingEngagementCapability): boolean {
  if (!config.enabled) return false;
  const p = (config.platforms as Record<string, Partial<Record<EngagementAction, boolean>>>)[platform];
  return p?.[action] === true;
}

/** On the server, a platform request needs the code switch and the environment switch. */
export function engagementPlatformOn(platform: string, action: EngagementAction, env: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env,
  config: EngagementCapability = marketingEngagementCapability): boolean {
  return env[ENGAGEMENT_PLATFORMS_ENV] === 'true' && engagementSwitch(platform, action, config);
}

const ID = '[A-Za-z0-9_-]{1,80}';
const URN = 'urn(?:%3A|:)li(?:%3A|:)(?:share|ugcPost|activity|comment)(?:%3A|:)[A-Za-z0-9%:(),_-]{1,200}';
const graph = (version: string, rest: string) => new RegExp(`^/${version.replace('.', '\\.')}/${rest}$`);

interface Rule { origin: string; method: string; path: RegExp; platform: Exclude<EngagementPlatform, 'snapchat'>; action: EngagementAction; query?: readonly string[] }

function rules(version: string): Rule[] {
  return [
    // Facebook Page comments: read a post's comments; reply under a comment; hide or show a comment (Pages API, Comments).
    { origin: 'https://graph.facebook.com', method: 'GET', path: graph(version, `${ID}/comments`), platform: 'facebook', action: 'comments', query: ['fields', 'filter', 'limit', 'after', 'order'] },
    { origin: 'https://graph.facebook.com', method: 'POST', path: graph(version, `${ID}/comments`), platform: 'facebook', action: 'reply' },
    { origin: 'https://graph.facebook.com', method: 'POST', path: graph(version, ID), platform: 'facebook', action: 'hide' },
    // Messenger: a reply inside the 24-hour window (Send API).
    { origin: 'https://graph.facebook.com', method: 'POST', path: graph(version, `${ID}/messages`), platform: 'facebook', action: 'messages' },
    // Instagram: a media's comments, a reply, hide (Instagram Graph API, Comment Moderation); messages (Instagram Messaging).
    { origin: 'https://graph.facebook.com', method: 'GET', path: graph(version, `${ID}/comments`), platform: 'instagram', action: 'comments', query: ['fields', 'limit', 'after'] },
    { origin: 'https://graph.facebook.com', method: 'POST', path: graph(version, `${ID}/replies`), platform: 'instagram', action: 'reply' },
    { origin: 'https://graph.facebook.com', method: 'POST', path: graph(version, ID), platform: 'instagram', action: 'hide' },
    // Instagram Messaging through Facebook Login answers through the linked Page: POST /me/messages with the Page's token.
    { origin: 'https://graph.facebook.com', method: 'POST', path: graph(version, 'me/messages'), platform: 'instagram', action: 'messages' },
    // LinkedIn: a post's comments, and a comment as the organization (Community Management API, Comments).
    { origin: 'https://api.linkedin.com', method: 'GET', path: new RegExp(`^/rest/socialActions/${URN}/comments$`), platform: 'linkedin', action: 'comments', query: ['start', 'count'] },
    { origin: 'https://api.linkedin.com', method: 'POST', path: new RegExp(`^/rest/socialActions/${URN}/comments$`), platform: 'linkedin', action: 'reply' },
    // X: a conversation's replies (recent search), a reply, hide a reply; direct messages (X API v2).
    { origin: 'https://api.x.com', method: 'GET', path: /^\/2\/tweets\/search\/recent$/, platform: 'x', action: 'comments', query: ['query', 'tweet.fields', 'expansions', 'user.fields', 'max_results', 'next_token', 'since_id'] },
    { origin: 'https://api.x.com', method: 'POST', path: /^\/2\/tweets$/, platform: 'x', action: 'reply' },
    { origin: 'https://api.x.com', method: 'PUT', path: /^\/2\/tweets\/[0-9]{1,25}\/hidden$/, platform: 'x', action: 'hide' },
    { origin: 'https://api.x.com', method: 'GET', path: /^\/2\/dm_events$/, platform: 'x', action: 'messages', query: ['dm_event.fields', 'event_types', 'expansions', 'user.fields', 'max_results', 'pagination_token'] },
    { origin: 'https://api.x.com', method: 'POST', path: /^\/2\/dm_conversations\/[0-9-]{1,60}\/messages$/, platform: 'x', action: 'messages' },
    // TikTok: a video's comments, a reply, hide (TikTok API for Business, Comments).
    { origin: 'https://business-api.tiktok.com', method: 'GET', path: /^\/open_api\/v1\.3\/business\/comment\/list\/$/, platform: 'tiktok', action: 'comments', query: ['business_id', 'video_id', 'cursor', 'max_count', 'fields'] },
    { origin: 'https://business-api.tiktok.com', method: 'POST', path: /^\/open_api\/v1\.3\/business\/comment\/reply\/create\/$/, platform: 'tiktok', action: 'reply' },
    { origin: 'https://business-api.tiktok.com', method: 'POST', path: /^\/open_api\/v1\.3\/business\/comment\/hide\/$/, platform: 'tiktok', action: 'hide' },
  ];
}

/**
 * Server-only exception for one platform request. `platform` is the one the caller is acting for, so a Facebook switch
 * never opens an Instagram path that looks the same. No credentials in the URL; only the documented query keys.
 */
export function permitsMarketingEngagementPlatform(url: URL, method: string, platform: string, env?: Record<string, string | undefined>,
  config: EngagementCapability = marketingEngagementCapability, version: string = metaAds.graphVersion): boolean {
  if (url.username || url.password || url.hash) return false;
  const m = method.toUpperCase();
  return rules(version).some((r) => r.platform === platform && r.origin === url.origin && r.method === m && r.path.test(url.pathname)
    && [...url.searchParams.keys()].every((k) => (r.query ?? []).includes(k))
    && engagementPlatformOn(r.platform, r.action, env, config));
}

/** For the network guard, which does not know the platform: any switched-on rule. */
export function permitsMarketingEngagement(url: URL, method: string, env?: Record<string, string | undefined>,
  config: EngagementCapability = marketingEngagementCapability, version: string = metaAds.graphVersion): boolean {
  if (!config.enabled) return false;
  if (method.toUpperCase() === 'POST' && url.origin === config.anthropicOrigin && !url.search && !url.hash && !url.username && !url.password
    && url.pathname === config.messagesPath) return true;
  return (['facebook', 'instagram', 'linkedin', 'x', 'tiktok'] as const).some((p) => permitsMarketingEngagementPlatform(url, method, p, env, config, version));
}

/** The timer may run: its switch and, on the server, the bearer it signs with. */
export function engagementTickOn(env: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env,
  config: EngagementCapability = marketingEngagementCapability): boolean {
  return config.enabled && config.tickEnabled && Boolean(env[ENGAGEMENT_TICK_SECRET_ENV]);
}

/** Any TikTok engagement action is on for this deployment (the sin1 relay then carries those requests too). */
export function tiktokEngagementOn(env: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env,
  config: EngagementCapability = marketingEngagementCapability): boolean {
  return (['comments', 'reply', 'hide'] as const).some((action) => engagementPlatformOn('tiktok', action, env, config));
}

/**
 * What the route tells the timer after a tick (app_mkt_eng_tick_note): with the switch off it rests an hour; a
 * refused AI budget rests 15 minutes and a failed read 5; reading left unfinished asks again at once.
 */
export function tickNote(outcome: { switchOn: boolean; polled: boolean; pollingOn: boolean; read: 'done' | 'more' | 'budget' | 'failed' | 'off'; lastSync?: Record<string, unknown> }) {
  if (!outcome.switchOn) return { switch_on: false, synced: false, sync_on_seconds: 0, read_rest_seconds: 3600 };
  return {
    switch_on: true,
    synced: outcome.polled,
    ...(outcome.polled && outcome.lastSync ? { last_sync: outcome.lastSync } : {}),
    sync_on_seconds: outcome.pollingOn ? 3600 : 0,
    read_rest_seconds: outcome.read === 'budget' ? 900 : outcome.read === 'failed' ? 300 : outcome.read === 'off' ? 3600 : 0,
  };
}
