import { whatsappLineService } from '../../../config/runtimeBindings.js';

export const whatsappLineServiceCapability = whatsappLineService;

type Capability = typeof whatsappLineServiceCapability;
export type LineServiceAction = 'code' | 'pin' | 'create' | 'cancel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION_PATH = /^\/v1\/line-orders\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(code|pin|create|cancel)$/i;

export function whatsappLineServicePathEnabled(path: string, config: Capability = whatsappLineServiceCapability): boolean {
  if (path === '/api/whatsapp/line-order') return config.orderingEnabled;
  if (path === '/api/whatsapp/line-order-callback') return config.callbackEnabled;
  if (path === '/api/whatsapp/line-probe') return config.probeEnabled;
  return false;
}

/**
 * The line service's HTTPS base: an origin, or an origin with a short path prefix such as `/functions` for
 * wd-control's Edge Function (`<base>/v1/line-orders/<uuid>/<action>` then reaches the `line-orders` function,
 * as `APP_WHATSAPP_CONTROL_URL` reaches cloud-signup). No credentials, query, fragment or trailing slash.
 */
export function lineServiceOrigin(value = typeof process !== 'undefined' ? process.env.APP_WHATSAPP_LINE_SERVICE_URL : undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    if (url.pathname === '/') return url.origin;
    return /^(\/[a-z0-9-]{1,40}){1,3}$/.test(url.pathname) ? `${url.origin}${url.pathname}` : null;
  } catch {
    return null;
  }
}

export function lineServiceConfigured(): boolean {
  return whatsappLineServiceCapability.lineServiceEgressEnabled
    && Boolean(lineServiceOrigin() && process.env.APP_WHATSAPP_LINE_SERVICE_KEY?.trim());
}

export function lineServiceEndpoint(orderId: string, action: LineServiceAction): string {
  const origin = lineServiceOrigin();
  if (!origin || !UUID.test(orderId)) throw new Error('The WhatsApp line service is not configured.');
  return `${origin}/v1/line-orders/${orderId}/${action}`;
}

export function permitsWhatsAppLineService(
  url: URL,
  method: string,
  origin = lineServiceOrigin(),
  config: Capability = whatsappLineServiceCapability,
): boolean {
  if (!config.lineServiceEgressEnabled || method !== 'POST' || !origin) return false;
  if (url.username || url.password || url.search || url.hash) return false;
  let base: URL;
  try { base = new URL(origin); } catch { return false; }
  const prefix = base.pathname === '/' ? '' : base.pathname;
  return url.origin === base.origin && url.pathname.startsWith(`${prefix}/`)
    && ACTION_PATH.test(url.pathname.slice(prefix.length));
}
