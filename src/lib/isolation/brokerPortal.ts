// The broker portal (owner, 2026-11-02; build plan wave 5; docs/sales/broker-portal.md).
//
// /api/broker-portal and /api/broker-portal-send are reached by an outside broker with no
// account: the secret link is the only credential. Every database step goes through
// app_broker_portal_public (service role only), which checks the link, the broker and the
// mandates, and decides what may leave. Files are handed out one open at a time, through a
// short-lived storage address made on each open, so a withdrawn link opens nothing more.
//
// No outbound request: sending a project from the company's WhatsApp line for a broker is not
// part of this capability (`sending` stays false; the route answers 'sending_off').

export const brokerPortalCapability = {
  enabled: true,
  apiPaths: ['/api/broker-portal', '/api/broker-portal-send'],
  sending: false,
} as const;

type Capability = Pick<typeof brokerPortalCapability, 'enabled' | 'apiPaths'>;

/** The routes exist only while the reviewed capability is on. */
export function brokerPortalPathEnabled(path: string, config: Capability = brokerPortalCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

/** A portal link's token as the issuing function makes it: 48 lowercase hex characters. */
export const BROKER_TOKEN_RE = /^[0-9a-f]{48}$/;
