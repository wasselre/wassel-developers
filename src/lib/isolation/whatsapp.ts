import { isolation, whatsapp } from '../../../config/runtimeBindings.js';

type PairingBinding = {
  application: string; supabaseProjectRef: string; proxyOrigin: string | null;
  salesSession: string; pairingEnabled: boolean;
  /** Reviewed WhatsApp lines (WAHA sessions); each is still bound to its registry row and phone. */
  approvedSessions?: string[];
  inboundEnabled?: boolean; sendingEnabled?: boolean; mediaSendingEnabled?: boolean;
};

function approved(binding: PairingBinding): boolean {
  return binding.application === 'alkhoyool-os'
    && binding.supabaseProjectRef === isolation.supabaseProjectRef
    && binding.salesSession === 'alkhoyool_sales'
    && binding.pairingEnabled === true;
}

const SEGMENT = '[^/?#]+';
const OWN_SESSION = /^alkhoyool_[a-z0-9_]{1,48}$/;

/** The operations line plus every reviewed line in config/whatsapp.json. */
export function approvedSessions(binding: PairingBinding = whatsapp): string[] {
  return [...new Set([binding.salesSession, ...(binding.approvedSessions ?? [])])].filter((s) => OWN_SESSION.test(s));
}

/**
 * Pairing, plus the messaging routes once activated. Every handler still checks
 * the caller, the registry and the matching paired phone on its own.
 *   inbound: the signed WAHA webhook, chat status (CRM-owned) and media download
 *   sending: the send route (scheduled sends stay off)
 *   media:   the signed upload for composer attachments and template uploads
 */
export function whatsappPathEnabled(path: string, binding: PairingBinding = whatsapp): boolean {
  if (!approved(binding)) return false;
  if (path === '/api/whatsapp/session') return true;
  if (binding.inboundEnabled === true && (
    path === '/api/webhook/waha'
    || new RegExp(`^/api/haberchat/chats/${SEGMENT}$`).test(path)
    || new RegExp(`^/api/haberchat/files/${SEGMENT}$`).test(path)
  )) return true;
  if (binding.sendingEnabled !== true) return false;
  if (path === '/api/haberchat/messages') return true;
  // Project sends (text + the project's files) from the caller's own line.
  return binding.mediaSendingEnabled === true && (path === '/api/whatsapp/upload-url' || path === '/api/haberchat/files' || path === '/api/whatsapp/send-project');
}

/**
 * Server egress may reach only the reviewed sessions (approvedSessions): their
 * lifecycle and pairing, and once activated, the exact messaging routes the webhook and
 * the send endpoint use. The relay re-checks that a send names an own session.
 */
export function permitsWhatsAppPairing(url: URL, method: string, binding: PairingBinding = whatsapp): boolean {
  if (!approved(binding) || !binding.proxyOrigin || url.origin !== binding.proxyOrigin
      || url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  const root = '/waha/api/sessions';
  const sessions = approvedSessions(binding);
  const own = (pattern: (session: string) => string) => sessions.some((s) => url.pathname === pattern(s));
  if (method === 'GET' && own((s) => `/waha/api/${s}/auth/qr`))
    return ['', '?format=image', '?format=raw'].includes(url.search);
  if (url.pathname === root && method === 'GET') return ['', '?all=true'].includes(url.search);
  if (url.search) return false;
  if (url.pathname === root) return method === 'POST';
  if (own((s) => `${root}/${s}`)) return method === 'GET' || method === 'PUT';
  if (method === 'POST' && ['start', 'restart', 'stop'].some((action) => own((s) => `${root}/${s}/${action}`))) return true;
  if (method === 'POST' && own((s) => `/waha/api/${s}/auth/request-code`)) return true;
  if (binding.sendingEnabled === true && method === 'POST' && url.pathname === '/waha/api/sendText') return true;
  if (binding.sendingEnabled === true && binding.mediaSendingEnabled === true && method === 'POST'
      && /^\/waha\/api\/send(?:Image|File|Video|Voice)$/.test(url.pathname)) return true;
  // LID → phone, group names and transient media for inbound messages.
  return binding.inboundEnabled === true && method === 'GET' && sessions.some((s) =>
    new RegExp(`^/waha/api/${s}/(?:lids|groups)/${SEGMENT}$`).test(url.pathname)
    || new RegExp(`^/waha/api/files/${s}/${SEGMENT}$`).test(url.pathname)
  );
}
