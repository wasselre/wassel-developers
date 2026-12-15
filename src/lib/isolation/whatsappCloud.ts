// WhatsApp on Meta's official platform (docs/whatsapp/official-platform.md).
// Each switch is a reviewed capability. Sign-up is on (with officialSignupEnabled in
// config/whatsapp-line-service.json) after Meta approved App Review; it stays inert on a company
// until that company's own sign-up values are set. Coexistence and wallet-paid Meta messages are
// off; usage metering records provider facts locally without outbound calls.
import { deploymentProjectRef } from './deployment.js';
import { whatsappLineService } from '../../../config/runtimeBindings.js';

export const GRAPH_VERSION = 'v27.0';
export const GRAPH_ORIGIN = 'https://graph.facebook.com';
export const MEDIA_ORIGIN = 'https://lookaside.fbsbx.com';
export const META_SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';
export const CLOUD_SIGNUP_CONTROL_PATH = '/v1/cloud-signup/exchange';
export const CLOUD_SIGNUP_HEALTH_PATH = '/v1/cloud-signup/health';

export type CloudBinding = {
  application: string;
  graphVersion: string;
  inboundEnabled: boolean;
  sendingEnabled: boolean;
  templateSendingEnabled: boolean;
  mediaEnabled: boolean;
  templateManagementEnabled: boolean;
  flowsEnabled: boolean;
  broadcastsEnabled: boolean;
  signupEnabled: boolean;
  coexistenceEnabled: boolean;
  /** Local, idempotent recording only; this alone never opens a route or a network call. */
  usageMeteringEnabled: boolean;
  /** Route 1 only. Route 3 (the client's card pays Meta) is the default. */
  walletMetaBillingEnabled: boolean;
  /** The business profile customers see on an official number: read and save it, and upload its picture. */
  businessProfileEnabled?: boolean;
};

export const whatsappCloudCapability: CloudBinding = {
  application: 'wassel-developers',
  graphVersion: GRAPH_VERSION,
  inboundEnabled: true,
  sendingEnabled: true,
  templateSendingEnabled: true,
  mediaEnabled: true,
  templateManagementEnabled: true,
  flowsEnabled: true,
  broadcastsEnabled: true,
  signupEnabled: true,
  coexistenceEnabled: false,
  usageMeteringEnabled: true,
  walletMetaBillingEnabled: false,
  // WhatsApp workspace step 3 (15 Dec 2026, coordinator decision on the owner's build order): reviewed with the
  // business profile piece. Built to Meta's published spec, not observed live.
  businessProfileEnabled: true,
};

const META_ID = '[0-9]{5,30}';
let sdkRequested = false;

function approved(binding: CloudBinding): boolean {
  return binding.application === 'wassel-developers' && !!deploymentProjectRef() && binding.graphVersion === GRAPH_VERSION;
}

export function whatsappCloudPathEnabled(path: string, binding: CloudBinding = whatsappCloudCapability, serviceSignupEnabled = whatsappLineService.officialSignupEnabled): boolean {
  if (!approved(binding)) return false;
  switch (path) {
    case '/api/webhook/whatsapp-cloud':
      return binding.inboundEnabled === true;
    case '/api/whatsapp/cloud-line':
      return binding.inboundEnabled === true || binding.sendingEnabled === true;
    case '/api/whatsapp/cloud-signup':
      return binding.signupEnabled === true && serviceSignupEnabled === true;
    case '/api/whatsapp/cloud-send':
    case '/api/whatsapp/cloud-read':
      return binding.sendingEnabled === true;
    case '/api/whatsapp/cloud-media':
      return binding.mediaEnabled === true;
    case '/api/whatsapp/cloud-templates':
      return binding.templateManagementEnabled === true || binding.templateSendingEnabled === true;
    case '/api/whatsapp/cloud-flow':
      return binding.flowsEnabled === true && binding.sendingEnabled === true;
    case '/api/whatsapp/cloud-broadcast':
      return binding.broadcastsEnabled === true;
    case '/api/whatsapp/cloud-profile':
      return binding.businessProfileEnabled === true && (binding.inboundEnabled === true || binding.sendingEnabled === true);
    case '/api/whatsapp/cloud-tick':
      return binding.flowsEnabled === true || binding.broadcastsEnabled === true || binding.templateManagementEnabled === true;
    default:
      return false;
  }
}

function graphPath(binding: CloudBinding): string {
  return `^/${binding.graphVersion.replace('.', '\\.')}/(${META_ID})`;
}

export function cloudPhoneNumberId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  return url.pathname.match(new RegExp(`${graphPath(binding)}/messages$`))?.[1] ?? null;
}

/** The business profile of one number: `/{v}/{phone-number-id}/whatsapp_business_profile`. */
export function cloudProfilePhoneNumberId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  return url.pathname.match(new RegExp(`${graphPath(binding)}/whatsapp_business_profile$`))?.[1] ?? null;
}

/** The app whose upload sessions may carry a profile picture: this deployment's own Meta app, from the environment. */
export function cloudAppId(value = typeof process !== 'undefined' ? process.env.VITE_WA_CLOUD_APP_ID : undefined): string | null {
  return value && /^[0-9]{5,30}$/.test(value.trim()) ? value.trim() : null;
}

/** A profile picture upload: starting a session on this app, then sending its bytes (Resumable Upload API). */
/** What Meta's Resumable Upload takes from this deployment: a profile picture, or a template header's sample file. */
const profileOn = (binding: CloudBinding) => binding.businessProfileEnabled === true;
const samplesOn = (binding: CloudBinding) => binding.templateManagementEnabled === true;
/** Each name goes with its one type. */
const UPLOADS: Array<{ name: string; type: string; on: (binding: CloudBinding) => boolean }> = [
  { name: 'profile.jpg', type: 'image/jpeg', on: profileOn }, { name: 'profile.png', type: 'image/png', on: profileOn },
  { name: 'sample.jpg', type: 'image/jpeg', on: samplesOn }, { name: 'sample.png', type: 'image/png', on: samplesOn },
  { name: 'sample.mp4', type: 'video/mp4', on: samplesOn }, { name: 'sample.pdf', type: 'application/pdf', on: samplesOn },
];

function permitsProfileUpload(url: URL, method: string, binding: CloudBinding): boolean {
  const kinds = UPLOADS.filter((kind) => kind.on(binding));
  // GET only asks where an interrupted upload stopped; it is allowed on a session path alone.
  if (kinds.length === 0 || (method !== 'POST' && method !== 'GET')) return false;
  const version = binding.graphVersion.replace('.', '\\.');
  const app = cloudAppId();
  if (app && method === 'POST' && url.pathname === `/${binding.graphVersion}/${app}/uploads`) {
    const name = url.searchParams.get('file_name') ?? '', type = url.searchParams.get('file_type') ?? '';
    return onlyKeys(url, ['file_name', 'file_length', 'file_type'])
      && kinds.some((kind) => kind.name === name && kind.type === type)
      // Up to Meta's largest media limit, 100 MB for a PDF.
      && /^[0-9]{1,9}$/.test(url.searchParams.get('file_length') ?? '') && Number(url.searchParams.get('file_length')) <= 104857600;
  }
  // Meta's session id may carry its signature as `?sig=` (the id is returned whole and posted back as it came).
  return (url.search === '' || (onlyKeys(url, ['sig']) && /^[A-Za-z0-9_-]{1,300}$/.test(url.searchParams.get('sig') ?? '')))
    && new RegExp(`^/${version}/upload:[A-Za-z0-9_=-]{1,300}$`).test(url.pathname);
}

/** A profile picture upload this deployment may send: it names no number, so the line registry cannot bind it. */
export function cloudProfileUpload(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  return url.origin === 'https://graph.facebook.com' && permitsProfileUpload(url, method, binding);
}

export function cloudRegisterPhoneNumberId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  return url.pathname.match(new RegExp(`${graphPath(binding)}/register$`))?.[1] ?? null;
}

export function cloudAccountId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  return url.pathname.match(new RegExp(`${graphPath(binding)}/message_templates$`))?.[1] ?? null;
}

/** A template's own address, POSTed to edit it: Graph's version, then its numeric id and nothing more. */
export function cloudTemplateEditId(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN || method !== 'POST' || url.search !== '' || binding.templateManagementEnabled !== true) return null;
  return url.pathname.match(new RegExp(`^/${binding.graphVersion.replace('.', '\\.')}/([0-9]{5,30})$`))?.[1] ?? null;
}

export function cloudSubscriptionAccountId(url: URL, binding: CloudBinding = whatsappCloudCapability): string | null {
  if (url.origin !== GRAPH_ORIGIN) return null;
  return url.pathname.match(new RegExp(`${graphPath(binding)}/subscribed_apps$`))?.[1] ?? null;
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

export function permitsWhatsAppCloud(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  if (!approved(binding) || url.username || url.password || url.hash) return false;
  if (url.origin === MEDIA_ORIGIN) {
    return method === 'GET' && binding.mediaEnabled === true && url.pathname.startsWith('/whatsapp_business/attachments/');
  }
  if (url.origin !== GRAPH_ORIGIN) return false;
  if (binding.signupEnabled === true && method === 'POST' && !url.search
      && (cloudSubscriptionAccountId(url, binding) !== null || cloudRegisterPhoneNumberId(url, binding) !== null)) return true;
  if (cloudAccountId(url, binding) !== null) return permitsTemplates(url, method, binding);
  if (cloudProfilePhoneNumberId(url, binding) !== null) {
    if (binding.businessProfileEnabled !== true || !(binding.inboundEnabled === true || binding.sendingEnabled === true)) return false;
    if (method === 'GET') return /^\?fields=[a-z_,]{1,300}$/.test(url.search);
    return method === 'POST' && url.search === '';
  }
  if (permitsProfileUpload(url, method, binding)) return true;
  if (cloudTemplateEditId(url, method, binding) !== null) return true;
  if (method === 'POST') {
    return binding.sendingEnabled === true && !url.search && cloudPhoneNumberId(url, binding) !== null;
  }
  if (method !== 'GET' || !new RegExp(`${graphPath(binding)}$`).test(url.pathname)) return false;
  if (url.search === '') return binding.mediaEnabled === true;
  return (binding.inboundEnabled === true || binding.sendingEnabled === true) && /^\?fields=[a-z_,]{1,300}$/.test(url.search);
}

/**
 * The control plane exchanges the code; it, not the company deployment, holds Meta's app secret.
 * The value is an HTTPS base: an origin, or an origin with a path prefix such as `/functions` for
 * wd-control's Edge Function (`<base>/v1/cloud-signup/exchange` then reaches the `cloud-signup`
 * function). No credentials, query, fragment or trailing slash.
 */
export function cloudSignupControlOrigin(value = typeof process !== 'undefined' ? process.env.APP_WHATSAPP_CONTROL_URL : undefined): string | null {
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

function exactlyControl(url: URL, path: string): boolean {
  const base = cloudSignupControlOrigin();
  return base !== null && !url.username && !url.password && !url.search && !url.hash && `${url.origin}${url.pathname}` === `${base}${path}`;
}

export function permitsWhatsAppCloudSignup(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  return binding.signupEnabled === true && method === 'POST' && exactlyControl(url, CLOUD_SIGNUP_CONTROL_PATH);
}

/**
 * The readiness check's one signed GET to the exchange service's health address. It carries no
 * customer data and works while sign-up is off, so the owner can check before switching it on.
 */
export function permitsWhatsAppCloudSignupHealth(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  return approved(binding) && method === 'GET' && exactlyControl(url, CLOUD_SIGNUP_HEALTH_PATH);
}

/** A click's short-lived permission for the exact SDK script, never a blanket Facebook permit. */
export async function withWhatsAppCloudSdk<T>(load: () => Promise<T>, binding: CloudBinding = whatsappCloudCapability): Promise<T> {
  if (!binding.signupEnabled) throw new Error('Official WhatsApp sign-up is switched off.');
  sdkRequested = true;
  try { return await load(); } finally { sdkRequested = false; }
}

export function permitsWhatsAppCloudSdk(url: URL, method: string, binding: CloudBinding = whatsappCloudCapability): boolean {
  return sdkRequested && binding.signupEnabled === true && method === 'GET'
    && url.origin === 'https://connect.facebook.net' && url.pathname === '/en_US/sdk.js'
    && !url.search && !url.hash && !url.username && !url.password;
}
