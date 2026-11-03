// WhatsApp on Meta's official platform (docs/whatsapp/official-platform.md).
//
// The capability's switches live here, as the reservation templates' do, because the
// middleware loads this module natively and a plain JSON import fails there. Turning a switch
// on or off is a reviewed change; the owner switched every part on on 2026-11-03 to test on the
// test company. A company without its own four values (APP_WA_CLOUD_*) and a registered,
// active official line stays inert: nothing can reach Meta for it. Routes and server egress
// open only while their own switch is on. Egress is Meta's Graph API at this version and nothing else: a
// registered number's messages edge, reading a number or a received file, downloading that
// file from Meta's file host, and a registered account's templates. Which numbers and
// accounts are registered takes a database read: see permitsWhatsAppCloudLine
// (api/_lib/networkIsolation.ts).
import { deploymentProjectRef } from './deployment.js';

export type CloudBinding = {
  application: string;
  graphVersion: string;
  inboundEnabled: boolean;
  sendingEnabled: boolean;
  templateSendingEnabled: boolean;
  mediaEnabled: boolean;
  /** List, create and delete the account's templates in Settings. */
  templateManagementEnabled: boolean;
  /** Automated flows: started by the webhook, carried on by the timer. */
  flowsEnabled: boolean;
  /** Broadcasts of an approved template, sent by the timer. */
  broadcastsEnabled: boolean;
};

export const whatsappCloudCapability: CloudBinding = {
  application: 'wassel-developers',
  graphVersion: 'v26.0',
  inboundEnabled: true,
  sendingEnabled: true,
  templateSendingEnabled: true,
  mediaEnabled: true,
  templateManagementEnabled: true,
  flowsEnabled: true,
  broadcastsEnabled: true,
};

export const GRAPH_ORIGIN = 'https://graph.facebook.com';
/** Where Meta serves a received file; the download needs the same token. */
export const MEDIA_ORIGIN = 'https://lookaside.fbsbx.com';
const META_ID = '[0-9]{5,30}';

function approved(binding: CloudBinding): boolean {
  return binding.application === 'wassel-developers' && !!deploymentProjectRef() && /^v[0-9]{1,3}\.[0-9]$/.test(binding.graphVersion);
}

/**
 * Each route opens only while its part is on, and each handler still checks its own caller:
 * Meta's signature, the timer's secret, or the person's permission.
 */
export function whatsappCloudPathEnabled(path: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  if (!approved(binding)) return false;
  switch (path) {
    case '/api/webhook/whatsapp-cloud':
      return binding.inboundEnabled === true;
    case '/api/whatsapp/cloud-line':
      return binding.inboundEnabled === true || binding.sendingEnabled === true;
    case '/api/whatsapp/cloud-send':
    case '/api/whatsapp/cloud-read':
      return binding.sendingEnabled === true;
    case '/api/whatsapp/cloud-media':
      return binding.mediaEnabled === true;
    case '/api/whatsapp/cloud-templates':
      return binding.templateManagementEnabled === true || binding.templateSendingEnabled === true;
    case '/api/whatsapp/cloud-flow':
      return binding.flowsEnabled === true && binding.sendingEnabled === true;
    case '/api/whatsapp/cloud-tick':
      return binding.flowsEnabled === true || binding.broadcastsEnabled === true || binding.templateManagementEnabled === true;
    default:
      return false;
  }
}

function graphPath(binding: CloudBinding): string {
  return `^/${binding.graphVersion.replace('.', '\\.')}/(${META_ID})`;
}

/** The Meta phone number id a messages URL names, or null for any other URL. */
export function cloudPhoneNumberId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  const match = url.pathname.match(new RegExp(`${graphPath(binding)}/messages$`));
  return match?.[1] ?? null;
}

/** The WhatsApp account id a templates URL names, or null for any other URL. */
export function cloudAccountId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  const match = url.pathname.match(new RegExp(`${graphPath(binding)}/message_templates$`));
  return match?.[1] ?? null;
}

function onlyKeys(url: URL, allowed: string[]): boolean {
  return [...url.searchParams.keys()].every((key) => allowed.includes(key)) && new Set(url.searchParams.keys()).size === [...url.searchParams.keys()].length;
}

function permitsTemplates(url: URL, method: string, binding: CloudBinding): boolean {
  if (binding.templateManagementEnabled !== true && !(method === 'GET' && binding.templateSendingEnabled === true)) return false;
  if (cloudAccountId(url, binding) === null) return false;
  if (method === 'GET') {
    return onlyKeys(url, ['fields', 'limit', 'after', 'name', 'status'])
      && /^[a-z_,]{1,300}$/.test(url.searchParams.get('fields') ?? '')
      && /^[0-9]{0,3}$/.test(url.searchParams.get('limit') ?? '')
      && /^[A-Za-z0-9_=-]{0,500}$/.test(url.searchParams.get('after') ?? '')
      && /^[a-z0-9_]{0,512}$/.test(url.searchParams.get('name') ?? '')
      && /^[A-Z_]{0,30}$/.test(url.searchParams.get('status') ?? '');
  }
  if (method === 'POST') return url.search === '';
  if (method === 'DELETE') {
    return onlyKeys(url, ['name', 'hsm_id'])
      && /^[a-z0-9_]{1,512}$/.test(url.searchParams.get('name') ?? '')
      && /^[0-9]{0,30}$/.test(url.searchParams.get('hsm_id') ?? '');
  }
  return false;
}

/**
 * The route alone: a POST to a number's messages edge while sending is on; a GET of one Meta
 * object (a number's own fields, or a received file) while inbound or sending is on; the
 * file itself from Meta's file host while media is on; and an account's templates while
 * template management is on (reading them also while template sending is on). No
 * credentials or fragments in the URL.
 */
export function permitsWhatsAppCloud(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  if (!approved(binding) || url.username || url.password || url.hash) return false;
  if (url.origin === MEDIA_ORIGIN) {
    return method === 'GET' && binding.mediaEnabled === true && url.pathname.startsWith('/whatsapp_business/attachments/');
  }
  if (url.origin !== GRAPH_ORIGIN) return false;
  if (cloudAccountId(url, binding) !== null) return permitsTemplates(url, method, binding);
  if (method === 'POST') {
    return binding.sendingEnabled === true && !url.search && cloudPhoneNumberId(url, binding) !== null;
  }
  if (method !== 'GET' || !new RegExp(`${graphPath(binding)}$`).test(url.pathname)) return false;
  if (url.search === '') return binding.mediaEnabled === true;
  return (binding.inboundEnabled === true || binding.sendingEnabled === true) && /^\?fields=[a-z_,]{1,300}$/.test(url.search);
}
