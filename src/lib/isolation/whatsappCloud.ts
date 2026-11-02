// WhatsApp on Meta's official platform (docs/whatsapp/official-platform.md).
//
// The capability's switches live here, as the reservation templates' do, because the
// middleware loads this module natively and a plain JSON import fails there. Every switch
// starts off; turning one on is a reviewed change. Routes and server egress open only while
// their own switch is on. Egress is Meta's Graph API at this version and nothing else: a
// registered number's messages edge, and reading a number or a received file. Which numbers
// are registered takes a database read: see permitsWhatsAppCloudLine (api/_lib/networkIsolation.ts).
import { deploymentProjectRef } from './deployment.js';

export type CloudBinding = {
  application: string;
  graphVersion: string;
  inboundEnabled: boolean;
  sendingEnabled: boolean;
  templateSendingEnabled: boolean;
  mediaEnabled: boolean;
};

export const whatsappCloudCapability: CloudBinding = {
  application: 'wassel-developers',
  graphVersion: 'v26.0',
  inboundEnabled: false,
  sendingEnabled: false,
  templateSendingEnabled: false,
  mediaEnabled: false,
};

export const GRAPH_ORIGIN = 'https://graph.facebook.com';
const META_ID = '[0-9]{5,30}';

function approved(binding: CloudBinding): boolean {
  return binding.application === 'wassel-developers' && !!deploymentProjectRef() && /^v[0-9]{1,3}\.[0-9]$/.test(binding.graphVersion);
}

/**
 * The webhook while inbound is on, and the line check while any part is on (it is how a
 * company proves its number before anything is received or sent). Each handler still checks
 * its own caller: Meta's signature, or the connections.manage permission.
 */
export function whatsappCloudPathEnabled(path: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  if (!approved(binding)) return false;
  if (path === '/api/webhook/whatsapp-cloud') return binding.inboundEnabled === true;
  if (path === '/api/whatsapp/cloud-line') return binding.inboundEnabled === true || binding.sendingEnabled === true;
  return false;
}

/** The Meta phone number id a messages URL names, or null for any other URL. */
export function cloudPhoneNumberId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  const match = url.pathname.match(new RegExp(`^/${binding.graphVersion.replace('.', '\\.')}/(${META_ID})/messages$`));
  return match?.[1] ?? null;
}

/**
 * The route alone: a POST to a number's messages edge while sending is on, and a GET of one
 * Meta object (a number's own fields, or a received file) while inbound or sending is on.
 * No credentials or fragments in the URL, and a GET carries only a `fields` list.
 */
export function permitsWhatsAppCloud(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  if (!approved(binding) || url.origin !== GRAPH_ORIGIN || url.username || url.password || url.hash) return false;
  const version = binding.graphVersion.replace('.', '\\.');
  if (method === 'POST') {
    return binding.sendingEnabled === true && !url.search && cloudPhoneNumberId(url, binding) !== null;
  }
  if (method !== 'GET' || !new RegExp(`^/${version}/${META_ID}$`).test(url.pathname)) return false;
  if (url.search === '') return binding.mediaEnabled === true;
  return (binding.inboundEnabled === true || binding.sendingEnabled === true) && /^\?fields=[a-z_,]{1,300}$/.test(url.search);
}
