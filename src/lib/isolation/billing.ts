export const billingCapability = {
  walletEnabled: false,
  subscriptionsEnabled: false,
  cardTopupsEnabled: false,
  adsHoldsEnabled: false,
  apiPaths: ['/api/billing/pay', '/api/billing/confirm', '/api/billing/moyasar-webhook', '/api/billing/subscriptions'],
  provider: 'moyasar',
  apiOrigin: 'https://api.moyasar.com',
  invoicesPath: '/v1/invoices',
  credentialEnvironmentVariable: 'APP_MOYASAR_SECRET_KEY',
  webhookTokenEnvironmentVariable: 'APP_MOYASAR_WEBHOOK_TOKEN',
  enableEnvironmentVariable: 'APP_BILLING_ENABLED',
  liveKeyEnvironmentVariable: 'APP_MOYASAR_LIVE_OK',
} as const;

type Capability = Pick<typeof billingCapability,
  'walletEnabled' | 'subscriptionsEnabled' | 'cardTopupsEnabled' | 'apiPaths' | 'apiOrigin' | 'invoicesPath'>;

export function billingPathEnabled(path: string, config: Capability = billingCapability): boolean {
  if (!(config.apiPaths as readonly string[]).includes(path)) return false;
  if (!config.walletEnabled) return false;
  if (path === '/api/billing/subscriptions') return config.subscriptionsEnabled;
  return config.cardTopupsEnabled;
}

const INVOICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function permitsBillingPayments(
  url: URL,
  method: string,
  enabled = typeof process !== 'undefined' && process.env?.APP_BILLING_ENABLED === 'true',
  config: Capability = billingCapability,
): boolean {
  if (!enabled || !config.walletEnabled || !config.cardTopupsEnabled) return false;
  if (url.origin !== config.apiOrigin || url.username || url.password || url.hash || url.search) return false;
  if (method === 'POST') return url.pathname === config.invoicesPath;
  if (method === 'GET') {
    const rest = url.pathname.startsWith(`${config.invoicesPath}/`) ? url.pathname.slice(config.invoicesPath.length + 1) : '';
    return INVOICE_ID.test(rest);
  }
  return false;
}

export function isMoyasarTestKey(key: string): boolean {
  return key.startsWith('sk_test_');
}
