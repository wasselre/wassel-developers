// Tracked links (owner, 2026-11-02; build plan wave 5; docs/sales/broker-portal.md).
//
// /api/tracked-link serves the public /v/<token> pages to a customer with no account and
// records what they open; /api/tracked-links/create makes a link for a person who may send in
// that conversation. Both go through app_tracked_link_public (service role only), which
// decides what a customer may see. No outbound request.

export const trackedLinkCapability = {
  enabled: true,
  apiPaths: ['/api/tracked-link', '/api/tracked-links/create'],
} as const;

type Capability = Pick<typeof trackedLinkCapability, 'enabled' | 'apiPaths'>;

/** The routes exist only while the reviewed capability is on. */
export function trackedLinkPathEnabled(path: string, config: Capability = trackedLinkCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** 12 characters from an unambiguous 56-symbol alphabet, about 70 bits: unguessable and short. */
export function newTrackedToken(): string {
  const out: string[] = [];
  const bytes = new Uint8Array(1);
  while (out.length < 12) {
    globalThis.crypto.getRandomValues(bytes);
    // 224 = 4 × 56: dropping the rest keeps every symbol equally likely.
    if (bytes[0]! < 224) out.push(ALPHABET[bytes[0]! % 56]!);
  }
  return out.join('');
}
