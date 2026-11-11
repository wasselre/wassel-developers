import { guardedFetch } from '../../src/lib/isolation/network.js';
import { maqsam } from '../../config/runtimeBindings.js';
import { gatewaySession, permitsAssistantModel, permitsWhatsAppPairing } from '../../src/lib/isolation/whatsapp.js';
import { permitsClientSummaryAi } from '../../src/lib/isolation/clientSummary.js';
import { permitsAiBillingPayments } from '../../src/lib/isolation/aiBilling.js';
import { permitsBillingPayments } from '../../src/lib/isolation/billing.js';
import { permitsReservationSms, permitsReservationWhatsApp } from '../../src/lib/isolation/reservationLink.js';
import { permitsMetaRead, permitsMetaPausedCreation } from '../../src/lib/metaConnection/policy.js';
import { guardMetaMutations } from './meta/transport.js';
import { workflowEdge } from '../../src/lib/metaConnection/workflowPolicy.js';
import { managedNode } from '../../src/lib/metaConnection/management.js';
import { lineApproved } from './whatsappConnection.js';
import { cloudAccountId, cloudPhoneNumberId, permitsWhatsAppCloud } from '../../src/lib/isolation/whatsappCloud.js';
import { cloudAccountApproved, cloudNumberApproved } from './whatsappCloud/lines.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';

export function permitsMaqsam(url: URL, method: string): boolean {
  if (!maqsam.enabled || process.env.MAQSAM_ENABLED !== 'true' || url.origin !== maqsam.apiOrigin || url.username || url.password) return false;
  return (method === 'GET' && (/^\/v3\/calls(?:\/(?:id|reference_id)\/[A-Za-z0-9_-]+)?$/.test(url.pathname) || /^\/v3\/recording\/id\/[A-Za-z0-9_-]+$/.test(url.pathname) || /^\/v1\/agents\/page\/[0-9]+$/.test(url.pathname))) || (method === 'POST' && url.pathname === '/v2/token');
}

/** A reviewed route on this deployment's gateway and, when it names a line, a line this company's registry approved. */
export async function permitsWhatsAppLine(url: URL, method: string, approved: (session: string) => Promise<boolean> = lineApproved): Promise<boolean> {
  if (!permitsWhatsAppPairing(url, method)) return false;
  const session = gatewaySession(url);
  return session === null || approved(session);
}

/**
 * A reviewed Meta route for an official line and, when it sends, a number this company's
 * registry has open; for templates, an account one of its open lines uses.
 */
export async function permitsWhatsAppCloudLine(
  url: URL,
  method: string,
  approved: (phoneNumberId: string) => Promise<boolean> = cloudNumberApproved,
  accountApproved: (wabaId: string) => Promise<boolean> = cloudAccountApproved,
): Promise<boolean> {
  if (!permitsWhatsAppCloud(url, method)) return false;
  const account = cloudAccountId(url);
  if (account !== null) return accountApproved(account);
  const number = cloudPhoneNumberId(url);
  return number === null || approved(number);
}

/** Both kinds of WhatsApp line. Each answer may need the registry, so they are awaited in turn. */
async function permitsAnyWhatsAppLine(url: URL, method: string): Promise<boolean> {
  return (await permitsWhatsAppLine(url, method)) || (await permitsWhatsAppCloudLine(url, method));
}

const marker = Symbol.for('app.fetch-isolation');
const state = globalThis as typeof globalThis & { [marker]?: boolean };
if (!state[marker]) {
  globalThis.fetch = guardMetaMutations(guardedFetch(globalThis.fetch.bind(globalThis), deploymentOrigin() ?? undefined,
    (url, method) => permitsMaqsam(url, method) || permitsMetaRead(url, method) || permitsClientSummaryAi(url, method) || permitsAiBillingPayments(url, method) || permitsBillingPayments(url, method) || permitsAssistantModel(url, method) || permitsReservationSms(url, method) || permitsReservationWhatsApp(url, method)
      || (process.env.APP_META_DRAFTS_ENABLED === 'true' && permitsMetaPausedCreation(url, method))
      || (process.env.APP_META_WORKFLOW_ENABLED === 'true' && !!workflowEdge(url,method))
      || !!managedNode(url, method)
      || permitsAnyWhatsAppLine(url, method)));
  state[marker] = true;
}
