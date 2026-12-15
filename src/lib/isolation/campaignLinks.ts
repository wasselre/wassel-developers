// Campaign links and QR codes (Marketing «الحملات», docs/marketing/campaigns.md).
//
// /c/<code> (rewritten to /api/campaign-link) is printed on billboards, brochures and exhibition stands. It counts
// the scan through app_mkt_campaign_link_hit (service role only) and redirects: to the company's page with the
// campaign's tags, to a WhatsApp chat whose first message carries the code, or to a reviewed https address. No
// account, no outbound request, nothing stored about the person who scanned.

export const campaignLinkCapability = {
  enabled: true,
  apiPaths: ['/api/campaign-link'],
} as const;

type Capability = Pick<typeof campaignLinkCapability, 'enabled' | 'apiPaths'>;

/** The printed address /c/<code>: the eight-character code, or null for any other path. */
export function campaignLinkCode(path: string): string | null {
  const m = /^\/c\/([0-9a-fA-F]{8})\/?$/.exec(path);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * Any address in /c/: a printed code, or one mistyped or made up. All go to /api/campaign-link, so a code that is
 * not one answers a real 404 there instead of the app's page. No screen of the app lives under /c/.
 */
export function isCampaignLinkPath(path: string): boolean {
  return path.startsWith('/c/');
}

export function campaignLinkPathEnabled(path: string, config: Capability = campaignLinkCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

export interface LinkHit {
  found: boolean;
  destination?: 'website' | 'whatsapp' | 'url';
  target_url?: string | null;
  whatsapp_phone?: string | null;
  whatsapp_text?: string | null;
  code?: string;
  placement?: string;
  campaign_ref?: string;
}

/** Where a scan goes. Returns null when the link is unknown, off or its address is not a safe https one. */
export function campaignLinkTarget(hit: LinkHit): string | null {
  if (!hit.found || !hit.code || !/^[0-9a-f]{8}$/.test(hit.code)) return null;
  if (hit.destination === 'whatsapp') {
    const phone = String(hit.whatsapp_phone ?? '').replace(/\D/g, '');
    if (!/^[0-9]{8,15}$/.test(phone)) return null;
    const text = `${(hit.whatsapp_text ?? '').trim()} (WSL-${hit.code.toUpperCase()})`.trim();
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  }
  let url: URL;
  try { url = new URL(String(hit.target_url ?? '')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (hit.destination === 'website') {
    url.searchParams.set('utm_source', hit.placement ?? 'offline');
    url.searchParams.set('utm_medium', 'offline');
    if (hit.campaign_ref) url.searchParams.set('utm_campaign', hit.campaign_ref);
    url.searchParams.set('utm_id', `wsl-${hit.code}`);
  }
  return url.toString();
}
