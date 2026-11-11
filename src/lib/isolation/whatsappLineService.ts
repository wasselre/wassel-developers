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

export function lineServiceOrigin(value = typeof process !== 'undefined' ? process.env.APP_WHATSAPP_LINE_SERVICE_URL : undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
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
  return config.lineServiceEgressEnabled && method === 'POST' && Boolean(origin)
    && url.origin === origin && !url.username && !url.password && !url.search && !url.hash
    && ACTION_PATH.test(url.pathname);
}
