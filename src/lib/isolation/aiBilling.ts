// AI billing card payments (owner, 2026-11-03: Moyasar; docs/ai-billing.md). A company's admins
// with ai.billing_pay may buy prepaid AI credit or pay an AI invoice by card. The server opens a
// Moyasar invoice and sends the browser to Moyasar's own payment page, so no card detail ever
// reaches the app; it then reads the payment back from Moyasar before anything is credited.
//
// Switched off: the routes answer 503 and the page hides its card buttons until this is turned
// on in a reviewed capability change, the server variable APP_AI_PAYMENTS_ENABLED is 'true' and
// the company's Moyasar secret key is set. The usage page, statements and invoices need none of it.

export const aiBillingCapability = {
  cardPaymentsEnabled: false,
  apiPaths: ['/api/ai-billing/pay', '/api/ai-billing/confirm', '/api/ai-billing/moyasar-webhook'],
  provider: 'moyasar',
  apiOrigin: 'https://api.moyasar.com',
  invoicesPath: '/v1/invoices',
  credentialEnvironmentVariable: 'APP_MOYASAR_SECRET_KEY',
  webhookTokenEnvironmentVariable: 'APP_MOYASAR_WEBHOOK_TOKEN',
  enableEnvironmentVariable: 'APP_AI_PAYMENTS_ENABLED',
} as const;

type Capability = Pick<typeof aiBillingCapability, 'cardPaymentsEnabled' | 'apiPaths' | 'apiOrigin' | 'invoicesPath'>;

/** The routes exist only while the reviewed capability is on. */
export function aiBillingPathEnabled(path: string, config: Capability = aiBillingCapability): boolean {
  return config.cardPaymentsEnabled && (config.apiPaths as readonly string[]).includes(path);
}

const INVOICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Server-only exception: opening one invoice (POST /v1/invoices) and reading one back
 * (GET /v1/invoices/<id>), with no query and no credentials in the URL.
 */
export function permitsAiBillingPayments(url: URL, method: string,
  enabled = typeof process !== 'undefined' && process.env?.APP_AI_PAYMENTS_ENABLED === 'true', config: Capability = aiBillingCapability): boolean {
  if (!enabled || !config.cardPaymentsEnabled) return false;
  if (url.origin !== config.apiOrigin || url.username || url.password || url.hash || url.search) return false;
  if (method === 'POST') return url.pathname === config.invoicesPath;
  if (method === 'GET') {
    const rest = url.pathname.startsWith(`${config.invoicesPath}/`) ? url.pathname.slice(config.invoicesPath.length + 1) : '';
    return INVOICE_ID.test(rest);
  }
  return false;
}
