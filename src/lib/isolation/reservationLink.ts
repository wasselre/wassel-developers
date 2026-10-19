// Digital reservation signing (owner, 2026-10-19; docs/reservation-signing.md).
//
// /api/reservation-link is the one route a customer reaches without an account:
// it opens a reservation only by its secret link, after a one-time code sent to
// the phone frozen on the reservation. Every database step goes through
// alk_reservation_public (service role only).
//
// Outbound requests, each only while its own switch is on:
// - WhatsApp (owner's choice, official Meta Cloud API): one POST to
//   graph.facebook.com/<version>/<ALKHOYOOL_WA_PHONE_NUMBER_ID>/messages with
//   an approved template (the code, the link, the signed copy), while
//   ALKHOYOOL_WA_TEMPLATES_ENABLED is 'true'.
// - SMS (optional backup): one POST to the configured provider's send endpoint,
//   while ALKHOYOOL_SMS_ENABLED is 'true'.
// Nothing else is sent.

export const reservationLinkCapability = {
  enabled: true,
  apiPaths: ['/api/reservation-link'],
  // Customers see this address; the approved WhatsApp templates link to <publicOrigin>/r/{{1}}.
  publicOrigin: 'https://sign.alkhoyool.com',
  whatsapp: { origin: 'https://graph.facebook.com', version: 'v26.0', enableEnvironmentVariable: 'ALKHOYOOL_WA_TEMPLATES_ENABLED', phoneNumberIdEnvironmentVariable: 'ALKHOYOOL_WA_PHONE_NUMBER_ID' },
  enableEnvironmentVariable: 'ALKHOYOOL_SMS_ENABLED',
  providerEnvironmentVariable: 'ALKHOYOOL_SMS_PROVIDER',
  smsProviders: {
    taqnyat: { origin: 'https://api.taqnyat.sa', path: '/v1/messages' },
    unifonic: { origin: 'https://el.cloud.unifonic.com', path: '/rest/SMS/messages' },
    msegat: { origin: 'https://www.msegat.com', path: '/gw/sendsms.php' },
  },
} as const;

export type SmsProvider = keyof typeof reservationLinkCapability.smsProviders;

type Capability = Pick<typeof reservationLinkCapability, 'enabled' | 'apiPaths' | 'smsProviders' | 'whatsapp'>;

/** The customer's link: always on the public address the WhatsApp templates point to. */
export const reservationLinkFor = (token: string, origin: string = reservationLinkCapability.publicOrigin) => `${origin}/r/${token}`;

/** On the public address only the customer pages are served; anything else goes to the company site. */
export const isReservationHost = (hostname: string) => hostname === new URL(reservationLinkCapability.publicOrigin).hostname;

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

/** Server-only exception: one POST to the configured WhatsApp number's messages edge on the Cloud API. */
export function permitsReservationWhatsApp(url: URL, method: string,
  enabled = typeof process !== 'undefined' && process.env?.ALKHOYOOL_WA_TEMPLATES_ENABLED === 'true',
  phoneNumberId = typeof process !== 'undefined' ? process.env?.ALKHOYOOL_WA_PHONE_NUMBER_ID : undefined,
  config: Capability = reservationLinkCapability): boolean {
  if (!enabled || !config.enabled || method !== 'POST' || !phoneNumberId || !/^[0-9]{5,25}$/.test(phoneNumberId)) return false;
  if (url.origin !== config.whatsapp.origin || url.username || url.password || url.hash || url.search) return false;
  return url.pathname === `/${config.whatsapp.version}/${phoneNumberId}/messages`;
}
