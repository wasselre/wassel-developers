// Digital reservation signing (owner, 2026-10-19; docs/reservation-signing.md).
//
// /api/reservation-link is the one route a customer reaches without an account:
// it opens a reservation only by its secret link, after a one-time code sent by
// SMS to the phone frozen on the reservation. Every database step goes through
// alk_reservation_public (service role only).
//
// The server may make exactly one kind of outbound request: one POST to the
// configured SMS provider's send endpoint, with the ALKHOYOOL_SMS_* server
// variables, only while ALKHOYOOL_SMS_ENABLED is 'true'. Nothing else is sent.

export const reservationLinkCapability = {
  enabled: true,
  apiPaths: ['/api/reservation-link'],
  enableEnvironmentVariable: 'ALKHOYOOL_SMS_ENABLED',
  providerEnvironmentVariable: 'ALKHOYOOL_SMS_PROVIDER',
  smsProviders: {
    taqnyat: { origin: 'https://api.taqnyat.sa', path: '/v1/messages' },
    unifonic: { origin: 'https://el.cloud.unifonic.com', path: '/rest/SMS/messages' },
    msegat: { origin: 'https://www.msegat.com', path: '/gw/sendsms.php' },
  },
} as const;

export type SmsProvider = keyof typeof reservationLinkCapability.smsProviders;

type Capability = Pick<typeof reservationLinkCapability, 'enabled' | 'apiPaths' | 'smsProviders'>;

export function isSmsProvider(value: string | undefined): value is SmsProvider {
  return !!value && Object.prototype.hasOwnProperty.call(reservationLinkCapability.smsProviders, value);
}

/** The route exists only while the reviewed capability is on. */
export function reservationLinkPathEnabled(path: string, config: Capability = reservationLinkCapability): boolean {
  return config.enabled && (config.apiPaths as readonly string[]).includes(path);
}

/** Server-only exception: one POST to the chosen provider's send endpoint, no query, no credentials in the URL. */
export function permitsReservationSms(url: URL, method: string,
  enabled = typeof process !== 'undefined' && process.env?.ALKHOYOOL_SMS_ENABLED === 'true',
  provider = typeof process !== 'undefined' ? process.env?.ALKHOYOOL_SMS_PROVIDER : undefined,
  config: Capability = reservationLinkCapability): boolean {
  if (!enabled || !config.enabled || method !== 'POST' || !isSmsProvider(provider)) return false;
  const target = config.smsProviders[provider];
  if (url.origin !== target.origin || url.username || url.password || url.hash || url.search) return false;
  return url.pathname === target.path;
}
