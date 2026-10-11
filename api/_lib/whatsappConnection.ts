import approved from '../../config/whatsapp.json' with { type: 'json' };
import isolation from '../../config/isolation.json' with { type: 'json' };
import { makeServiceClient } from './serviceClient.js';
import { pairedPhoneMatches, validOwnSession } from '../../src/lib/whatsappSetup/config.js';

export class WhatsAppSetupError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
type GatewayApproval = { application: string; supabaseProjectRef: string; gatewayOrigin: string | null; proxyOrigin: string | null };
type Environment = Record<string, string | undefined>;
function boundOrigin(actual: string | undefined, expected: string | null): string {
  if (!actual || !expected) throw new WhatsAppSetupError(503, 'GATEWAY_NOT_CONFIGURED', 'Configure an independent Alkhoyool WhatsApp gateway first.');
  const url = new URL(actual);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash || url.origin !== expected)
    throw new WhatsAppSetupError(503, 'GATEWAY_BINDING_MISMATCH', 'WhatsApp gateway does not match the reviewed Alkhoyool configuration.');
  return url.origin;
}
/** Same direct/proxy topology as Wassel, with independent, explicitly bound origins and secrets. */
export function gatewayTransport(env: Environment, binding: GatewayApproval = approved): { url: string; headers: Record<string, string> } {
  if (binding.application !== 'alkhoyool-os' || binding.supabaseProjectRef !== isolation.supabaseProjectRef)
    throw new WhatsAppSetupError(503, 'PROJECT_BINDING_MISMATCH', 'Invalid WhatsApp project binding.');
  if (env.WAHA_PROXY_URL) {
    const origin = boundOrigin(env.WAHA_PROXY_URL, binding.proxyOrigin);
    if (!env.ALK_WHATSAPP_PROXY_SECRET) throw new WhatsAppSetupError(503, 'PROXY_SECRET_MISSING', 'WhatsApp proxy credentials are not configured.');
    return { url: origin + '/waha', headers: { 'x-alkhoyool-proxy-secret': env.ALK_WHATSAPP_PROXY_SECRET } };
  }
  const origin = boundOrigin(env.WAHA_URL, binding.gatewayOrigin);
  if (!env.WAHA_API_KEY) throw new WhatsAppSetupError(503, 'GATEWAY_KEY_MISSING', 'WhatsApp gateway credentials are not configured.');
  return { url: origin, headers: { 'X-Api-Key': env.WAHA_API_KEY } };
}
export function approvedWebhookUrl(appUrl: string | undefined): string {
  const url = new URL(appUrl ?? 'https://unconfigured.invalid');
  if (url.origin !== 'https://alkhoyool-os-wassel1.vercel.app' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new WhatsAppSetupError(503, 'APP_BINDING_MISMATCH', 'Use the reviewed Alkhoyool application URL.');
  return url.origin + '/api/webhook/waha';
}
export function assertPairingEnabled(): void {
  if (!approved.pairingEnabled) throw new WhatsAppSetupError(503, 'PAIRING_NOT_ENABLED', 'WhatsApp structure is prepared; pairing requires independent gateway setup and reviewed activation.');
}
export function assertInboundEnabled(): void {
  if (!approved.inboundEnabled) throw new WhatsAppSetupError(503, 'INBOUND_NOT_ENABLED', 'WhatsApp inbound processing has not been activated.');
}
export function assertSendingEnabled(scheduled = false): void {
  if (!approved.sendingEnabled || (scheduled && !approved.scheduledSendingEnabled))
    throw new WhatsAppSetupError(503, 'SENDING_NOT_ENABLED', 'WhatsApp sending has not been activated.');
}
/** Denies arbitrary/source/retired sessions even if a caller possesses a gateway key. */
export async function requireRegisteredSession(session: string, requirePhone = false, forInbound = false): Promise<{ expected_phone: string | null }> {
  if (!validOwnSession(session)) throw new WhatsAppSetupError(400, 'INVALID_SESSION', 'Use an Alkhoyool session name.');
  const svc = makeServiceClient('api:alk-whatsapp-binding');
  if (!svc) throw new WhatsAppSetupError(503, 'DATABASE_NOT_CONFIGURED', 'WhatsApp server database credentials are not configured.');
  const { data, error } = await svc.from('alk_whatsapp_connections').select('expected_phone,pairing_enabled,paired_phone,inbound_enabled').eq('session_name', session).maybeSingle();
  if (error) throw new WhatsAppSetupError(503, 'REGISTRY_UNAVAILABLE', 'WhatsApp connection registry is unavailable.');
  if (!data || data.pairing_enabled !== true) throw new WhatsAppSetupError(403, 'SESSION_NOT_APPROVED', 'This session has not been approved for pairing or inbound processing.');
  if (requirePhone && !data.expected_phone) throw new WhatsAppSetupError(409, 'PHONE_REQUIRED', 'Record the company phone number before pairing.');
  if (forInbound && (data.inbound_enabled !== true || !data.paired_phone || data.paired_phone !== data.expected_phone))
    throw new WhatsAppSetupError(403, 'INBOUND_IDENTITY_NOT_APPROVED', 'Verify and approve the linked company phone before receiving messages.');
  return data;
}
export function verifyPairedIdentity(expected: string | null, state: { status: string; me: { id: string } | null }): void {
  if (state.status === 'WORKING' && !pairedPhoneMatches(expected, state.me?.id))
    throw new WhatsAppSetupError(409, 'PAIRED_NUMBER_MISMATCH', 'The linked WhatsApp number does not match the configured company number. Sending stays unavailable.');
}
