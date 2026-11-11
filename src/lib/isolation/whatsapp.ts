import { whatsappAgent as assistant } from '../../../config/runtimeBindings.js';
import { deploymentProjectRef, whatsapp } from './deployment.js';

type PairingBinding = {
  application: string; proxyOrigin: string | null;
  salesSession: string; pairingEnabled: boolean;
  inboundEnabled?: boolean; sendingEnabled?: boolean; mediaSendingEnabled?: boolean; aiRepliesEnabled?: boolean;
};
type AssistantBinding = { enabled: boolean; providerEnabled: boolean; model: string | null; providerOrigin: string };

function approved(binding: PairingBinding): boolean {
  return binding.application === 'wassel-developers'
    && !!deploymentProjectRef()
    && binding.salesSession === 'app_sales'
    && binding.pairingEnabled === true;
}

const SEGMENT = '[^/?#]+';
const SESSION = 'app_[a-z0-9_]{1,48}';
const SESSION_RE = new RegExp(`^${SESSION}$`);
const TENANT_RE = /^[a-z][a-z0-9]{1,15}$/;
const TENANT_SESSION = /^app_([a-z][a-z0-9]{1,15})_([a-z0-9_]+)$/;
const NAMED_SESSION = new RegExp(`^/waha/api/(?:sessions/|files/)?(${SESSION})(?:/|$)`);

/**
 * With a relay tenant configured, app_<tenant>_<line> is the only new qualified shape.
 * Unqualified legacy names remain eligible for the registry check; app_sales is the original one.
 * The registry still decides whether an eligible name is an approved line of this deployment.
 */
export function permitsTenantSession(session: string, tenant: string | null | undefined): boolean {
  if (!SESSION_RE.test(session)) return false;
  if (tenant == null || tenant === '') return true;
  if (!TENANT_RE.test(tenant)) return false;
  if (session.startsWith(`app_${tenant}_`)) return session.length > `app_${tenant}_`.length;
  const qualified = session.match(TENANT_SESSION);
  return qualified === null;
}

/**
 * The line a gateway URL names, or null for a route that names none (the session
 * list, and the send routes, which carry it in the body). Approved lines live in
 * this company's own app_whatsapp_connections registry, so whether this one is
 * approved takes a database read: see permitsWhatsAppLine (api/_lib/networkIsolation.ts).
 */
export function gatewaySession(url: URL): string | null {
  return url.pathname.match(NAMED_SESSION)?.[1] ?? null;
}

/**
 * Pairing, plus the messaging routes once activated. Every handler still checks
 * the caller, the registry and the matching paired phone on its own.
 *   inbound: the signed WAHA webhook, chat status (CRM-owned) and media download
 *   sending: the send route (scheduled sends stay off)
 *   media:   the signed upload for composer attachments and template uploads
 */
export function whatsappPathEnabled(path: string, binding: PairingBinding = whatsapp, agent: AssistantBinding = assistant): boolean {
  if (!approved(binding)) return false;
  if (path === '/api/whatsapp/session') return true;
  // Try it sends nothing: it is a simulation for holders of assistant.try.
  if (path === '/api/whatsapp/agent-try') return true;
  if ((path === '/api/whatsapp/agent-turn' || path === '/api/whatsapp/basic-reply') && agent.enabled === true && binding.aiRepliesEnabled === true) return true;
  if (binding.inboundEnabled === true && (
    path === '/api/webhook/waha'
    || path === '/api/haberchat/devices'
    || new RegExp(`^/api/haberchat/chats/${SEGMENT}$`).test(path)
    || new RegExp(`^/api/haberchat/files/${SEGMENT}$`).test(path)
  )) return true;
  if (binding.sendingEnabled !== true) return false;
  if (path === '/api/haberchat/messages') return true;
  // Project sends (text + the project's files) from the caller's own line.
  return binding.mediaSendingEnabled === true && (path === '/api/whatsapp/upload-url' || path === '/api/haberchat/files' || path === '/api/whatsapp/send-project');
}

/** The assistant's one model call, while the provider capability is on. */
export function permitsAssistantModel(url: URL, method: string, agent: AssistantBinding = assistant): boolean {
  return agent.providerEnabled === true && !!agent.model && method === 'POST' && url.origin === agent.providerOrigin
    && url.pathname === '/v1/messages' && !url.search && !url.username && !url.password;
}

/**
 * The exact gateway routes server egress may use, on this deployment's own gateway
 * and only for well-formed line names: their lifecycle and pairing, and once
 * activated, the messaging routes the webhook and the send endpoint use. The relay
 * re-checks that a send names an own session. This answers for the route alone; the
 * guard then asks the registry about the line (gatewaySession).
 */
export function permitsWhatsAppPairing(url: URL, method: string, binding: PairingBinding = whatsapp): boolean {
  if (!approved(binding) || !binding.proxyOrigin || url.origin !== binding.proxyOrigin
      || url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  const root = '/waha/api/sessions';
  const route = (pattern: string) => new RegExp(`^${pattern}$`).test(url.pathname);
  if (method === 'GET' && route(`/waha/api/${SESSION}/auth/qr`))
    return ['', '?format=image', '?format=raw'].includes(url.search);
  if (url.pathname === root && method === 'GET') return ['', '?all=true'].includes(url.search);
  if (url.search) return false;
  if (url.pathname === root) return method === 'POST';
  if (route(`${root}/${SESSION}`)) return method === 'GET' || method === 'PUT';
  if (method === 'POST' && route(`${root}/${SESSION}/(?:start|restart|stop)`)) return true;
  if (method === 'POST' && route(`/waha/api/${SESSION}/auth/request-code`)) return true;
  if (binding.sendingEnabled === true && method === 'POST' && url.pathname === '/waha/api/sendText') return true;
  if (binding.sendingEnabled === true && binding.mediaSendingEnabled === true && method === 'POST'
      && /^\/waha\/api\/send(?:Image|File|Video|Voice)$/.test(url.pathname)) return true;
  // LID → phone, group names and transient media for inbound messages.
  return binding.inboundEnabled === true && method === 'GET'
    && (route(`/waha/api/${SESSION}/me`) || route(`/waha/api/${SESSION}/(?:lids|groups)/${SEGMENT}`) || route(`/waha/api/files/${SESSION}/${SEGMENT}`));
}
