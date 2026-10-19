/**
 * Official WhatsApp (Meta Cloud API) template messages for reservation signing
 * (src/lib/isolation/reservationLink.ts allows exactly this endpoint).
 *
 * Server variables (set by the owner in Vercel, never in the repository):
 *   ALKHOYOOL_WA_TEMPLATES_ENABLED  'true' to send
 *   ALKHOYOOL_WA_TOKEN              permanent System User token with whatsapp_business_messaging
 *   ALKHOYOOL_WA_PHONE_NUMBER_ID    the sending number's Phone number ID (WhatsApp Manager → API setup)
 *   ALKHOYOOL_WA_CODE_TEMPLATE      approved AUTHENTICATION template with a "Copy code" button
 *   ALKHOYOOL_WA_LINK_TEMPLATE      optional UTILITY template, URL button https://<app>/r/{{1}}
 *   ALKHOYOOL_WA_COPY_TEMPLATE      optional UTILITY template for the signed copy, same URL button
 *   ALKHOYOOL_WA_TEMPLATE_LANGUAGE  template language code (default 'ar')
 */
import { reservationLinkCapability } from '../../src/lib/isolation/reservationLink.js';

export class WhatsAppTemplateError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

export interface WhatsAppConfig { token: string; phoneNumberId: string; codeTemplate: string; linkTemplate?: string; copyTemplate?: string; language: string }

const NAME = /^[a-z0-9_]{1,512}$/;
export function whatsappConfig(env: Record<string, string | undefined> = process.env): WhatsAppConfig | null {
  if (env.ALKHOYOOL_WA_TEMPLATES_ENABLED !== 'true') return null;
  const token = env.ALKHOYOOL_WA_TOKEN?.trim(), phoneNumberId = env.ALKHOYOOL_WA_PHONE_NUMBER_ID?.trim(), codeTemplate = env.ALKHOYOOL_WA_CODE_TEMPLATE?.trim();
  if (!token || !phoneNumberId || !/^[0-9]{5,25}$/.test(phoneNumberId) || !codeTemplate || !NAME.test(codeTemplate)) return null;
  const optional = (v: string | undefined) => (v?.trim() && NAME.test(v.trim()) ? v.trim() : undefined);
  return { token, phoneNumberId, codeTemplate, linkTemplate: optional(env.ALKHOYOOL_WA_LINK_TEMPLATE), copyTemplate: optional(env.ALKHOYOOL_WA_COPY_TEMPLATE),
    language: env.ALKHOYOOL_WA_TEMPLATE_LANGUAGE?.trim() || 'ar' };
}

type Kind = 'code' | 'link' | 'copy';
/** The Cloud API request: an authentication template carries the code in the body and its copy-code button;
 * the link templates carry the link token as the URL button's suffix. */
export function whatsappRequest(config: WhatsAppConfig, to: string, kind: Kind, value: string): { url: string; init: RequestInit } {
  if (!/^9665[0-9]{8}$/.test(to)) throw new WhatsAppTemplateError('Only Saudi mobile numbers can receive the message.', 400);
  const name = kind === 'code' ? config.codeTemplate : kind === 'link' ? config.linkTemplate : config.copyTemplate;
  if (!name) throw new WhatsAppTemplateError('This WhatsApp template is not set up.', 503);
  const button = { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: value }] };
  const components = kind === 'code' ? [{ type: 'body', parameters: [{ type: 'text', text: value }] }, button] : [button];
  const { origin, version } = reservationLinkCapability.whatsapp;
  return {
    url: `${origin}/${version}/${config.phoneNumberId}/messages`,
    init: { method: 'POST', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template: { name, language: { code: config.language }, components } }) },
  };
}

export async function sendWhatsAppTemplate(config: WhatsAppConfig, to: string, kind: Kind, value: string, fetcher: typeof fetch = fetch): Promise<string> {
  const { url, init } = whatsappRequest(config, to, kind, value);
  let res: Response;
  try { res = await fetcher(url, init); }
  catch { throw new WhatsAppTemplateError('WhatsApp did not respond.'); }
  const payload = await res.json().catch(() => null) as { messages?: Array<{ id?: string }>; error?: { message?: string } } | null;
  const id = payload?.messages?.[0]?.id;
  if (!res.ok || !id) throw new WhatsAppTemplateError(payload?.error?.message ? `WhatsApp refused the message: ${payload.error.message}` : 'WhatsApp did not accept the message.');
  return id;
}
