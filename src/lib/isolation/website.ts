// The company website (owner, 2026-11-02; docs/website.md).
//
// /api/site is the one route the public site uses. The middleware rewrites every request
// for a site host to it, and it renders that host's pages only when the host is one of
// the domains in the site's settings. It also takes the requests customers send from the
// site's forms, and gives signed-in staff (website.view) a preview link on the app's own
// address. Every database step goes through app_site_public (service role only).
//
// Outbound requests from the server: none. A page loads the company's own tracking tags
// in the visitor's browser, and only the tag ids saved in its settings.
export const websiteCapability = {
  enabled: true,
  apiPaths: ['/api/site'],
} as const;

type Capability = { enabled: boolean; apiPaths: readonly string[] };

/** The route exists only while the reviewed capability is on. */
export function websitePathEnabled(path: string, config: Capability = websiteCapability): boolean {
  return config.enabled && config.apiPaths.includes(path);
}
