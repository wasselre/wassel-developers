// TikTok media links (TT-D2; docs/app-review/tiktok.md, "Video address").
//
// TikTok's Content Posting API downloads a Direct Post video itself (PULL_FROM_URL), and only from a
// domain or URL prefix that TikTok has verified as the app's. A storage address is neither, so the
// publishing runner gives TikTok an address under this deployment's own APP_ORIGIN instead:
//
//   <APP_ORIGIN>/api/tiktok-media/<file id>.<expiry>.<signature>   one approved video, streamed, no redirect
//   <APP_ORIGIN>/api/tiktok-media/<TikTok's file name>.txt          TikTok's URL-prefix verification file
//
// The route's only outbound request is to this deployment's own Supabase storage. A link opens only
// while TikTok posting is on, for 90 minutes, for the exact approved file it was made for
// (api/_lib/tiktokMedia/). The verification file's name and text come from the environment.

export const TIKTOK_MEDIA_ROUTE = '/api/tiktok-media';

export const tiktokMediaCapability = {
  enabled: true,
} as const;

type Capability = Pick<typeof tiktokMediaCapability, 'enabled'>;

/** One name directly under the route: a link or the verification file, never a deeper path. */
const ITEM_PATH = /^\/api\/tiktok-media\/[A-Za-z0-9._~-]{1,200}$/;

/** The route and the single names under it exist only while the reviewed capability is on. */
export function tiktokMediaPathEnabled(path: string, config: Capability = tiktokMediaCapability): boolean {
  return config.enabled && (path === TIKTOK_MEDIA_ROUTE || ITEM_PATH.test(path));
}

/** The URL prefix TikTok verifies for a deployment, for example https://test.app.wassel.re/api/tiktok-media/ */
export function tiktokMediaPrefix(origin: string): string {
  return `${new URL(origin).origin}${TIKTOK_MEDIA_ROUTE}/`;
}

/** True only for an https address under this deployment's own TikTok media prefix. */
export function isTikTokMediaUrl(value: unknown, origin: string | null | undefined): boolean {
  if (typeof value !== 'string' || !origin) return false;
  try {
    const url = new URL(value);
    const prefix = tiktokMediaPrefix(origin);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search
      && url.href.startsWith(prefix) && ITEM_PATH.test(url.pathname);
  } catch {
    return false; // Not an address at all.
  }
}
