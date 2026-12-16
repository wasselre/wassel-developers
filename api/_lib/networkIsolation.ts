import { guardedFetch } from '../../src/lib/isolation/network.js';
import { gatewaySession, permitsAssistantModel, permitsTenantSession, permitsWhatsAppPairing } from '../../src/lib/isolation/whatsapp.js';
import { whatsappTenant } from './whatsappTenant.js';
import { permitsClientSummaryAi } from '../../src/lib/isolation/clientSummary.js';
import { permitsProjectReaderModel } from '../../src/lib/isolation/projectReader.js';
import { permitsMarketingEngagement } from '../../src/lib/isolation/marketingEngagement.js';
import { permitsEjar } from '../../src/lib/isolation/ejar.js';
import { permitsNationalAddress } from '../../src/lib/isolation/nationalAddress.js';
import { permitsPaymentDocuments } from '../../src/lib/isolation/paymentDocuments.js';
import { permitsStudioWriterModel } from '../../src/lib/isolation/studioWriter.js';
import { permitsAiBillingPayments } from '../../src/lib/isolation/aiBilling.js';
import { permitsBillingPayments } from '../../src/lib/isolation/billing.js';
import { permitsReservationSms, permitsReservationWhatsApp } from '../../src/lib/isolation/reservationLink.js';
import { permitsMetaRead, permitsMetaPausedCreation } from '../../src/lib/metaConnection/policy.js';
import { guardMetaMutations } from './meta/transport.js';
import { workflowEdge } from '../../src/lib/metaConnection/workflowPolicy.js';
import { managedNode } from '../../src/lib/metaConnection/management.js';
import { lineApproved } from './whatsappConnection.js';
import { cloudAccountId, cloudPhoneNumberId, cloudRegisterPhoneNumberId, cloudProfilePhoneNumberId, cloudSubscriptionAccountId, cloudTemplateEditId, permitsWhatsAppCloud, permitsWhatsAppCloudSignup, permitsWhatsAppCloudSignupHealth } from '../../src/lib/isolation/whatsappCloud.js';
import { cloudAccountApproved, cloudNumberApproved, cloudTemplateApproved } from './whatsappCloud/lines.js';
import { deploymentOrigin } from '../../src/lib/isolation/deployment.js';
import { permitsMaqsam, permitsTelephony } from './telephony/egress.js';
import { permitsWhatsAppLineService } from '../../src/lib/isolation/whatsappLineService.js';
import { permitsConnectAccountDiscovery, permitsConnectTokenExchange } from '../../src/lib/isolation/socialConnect.js';
import { permitsMarketingLandingPage } from '../../src/lib/marketingCompliance/capability.js';
import { guardMetaAdAccountEgress } from './meta/egress.js';
import { permitsMetaOrganic, permitsMetaPostResults } from './social/adapters/meta.js';
import { permitsMetaDiscoveryEgress } from './connect/discovery/meta.js';
import { permitsMetaIdentity } from './platformData/metaIdentity.js';
import { permitsMetaBillingRead } from '../../src/lib/isolation/metaBilling.js';
import { permitsAdPlatform } from '../../src/lib/isolation/adPlatforms.js';
import { permitsGoogleTokenRevoke } from './connect/providerRevoke.js';
import { permitsGoogleAdsWasselBilling } from '../../src/lib/isolation/googleAdsWasselPays.js';
import { permitsLinkedinAdsWasselPays } from '../../src/lib/isolation/linkedinAdsWasselPays.js';
import { relayTikTokAds } from './tiktokAds/relay.js';

export { permitsMaqsam, permitsTelephony } from './telephony/egress.js';

/** A reviewed route on this deployment's gateway and, when it names a line, a line this company's registry approved. */
export async function permitsWhatsAppLine(url: URL, method: string, approved: (session: string) => Promise<boolean> = lineApproved): Promise<boolean> {
  if (!permitsWhatsAppPairing(url, method)) return false;
  const session = gatewaySession(url);
  if (session === null) return true;
  try {
    if (!permitsTenantSession(session, whatsappTenant())) return false;
  } catch {
    return false;
  }
  return approved(session);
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
  templateApproved: (templateId: string) => Promise<boolean> = cloudTemplateApproved,
): Promise<boolean> {
  if (!permitsWhatsAppCloud(url, method)) return false;
  const account = cloudAccountId(url) ?? cloudSubscriptionAccountId(url);
  if (account !== null) return accountApproved(account);
  const template = cloudTemplateEditId(url, method);
  if (template !== null) return templateApproved(template);
  // A number's messages, registration or business profile: only an open line's number.
  const number = cloudPhoneNumberId(url) ?? cloudRegisterPhoneNumberId(url) ?? cloudProfilePhoneNumberId(url);
  return number === null || approved(number);
}

/** Both kinds of WhatsApp line. Each answer may need the registry, so they are awaited in turn. */
async function permitsAnyWhatsAppLine(url: URL, method: string): Promise<boolean> {
  return (await permitsWhatsAppLine(url, method)) || (await permitsWhatsAppCloudLine(url, method));
}

async function permitsReviewedNetwork(url: URL, method: string): Promise<boolean> {
  if (permitsWhatsAppLineService(url, method) || permitsWhatsAppCloudSignup(url, method) || permitsWhatsAppCloudSignupHealth(url, method) || permitsMetaRead(url, method) || permitsClientSummaryAi(url, method) || permitsProjectReaderModel(url, method) || permitsMarketingEngagement(url, method) || permitsEjar(url, method) || permitsNationalAddress(url, method) || permitsPaymentDocuments(url, method) || permitsAiBillingPayments(url, method) || permitsBillingPayments(url, method)
    || permitsAssistantModel(url, method) || permitsStudioWriterModel(url, method) || permitsReservationSms(url, method) || permitsReservationWhatsApp(url, method)
    || (process.env.APP_META_DRAFTS_ENABLED === 'true' && permitsMetaPausedCreation(url, method))
    || (process.env.APP_META_WORKFLOW_ENABLED === 'true' && !!workflowEdge(url, method))
    || !!managedNode(url, method)
    || permitsMetaIdentity(url, method)
    || permitsMetaBillingRead(url, method)
    || permitsConnectTokenExchange(url, method) || permitsConnectAccountDiscovery(url, method) || permitsGoogleTokenRevoke(url, method)
    || permitsMarketingLandingPage(url, method) || permitsMetaDiscoveryEgress(url, method)
    || permitsGoogleAdsWasselBilling(url, method) || permitsLinkedinAdsWasselPays(url, method)) return true;
  return (await permitsMaqsam(url, method)) || (await permitsTelephony(url, method)) || (await permitsAnyWhatsAppLine(url, method))
    || (await permitsMetaOrganic(url, method)) || (await permitsMetaPostResults(url, method)) || (await permitsAdPlatform(url, method));
}

const marker = Symbol.for('app.fetch-isolation');
const state = globalThis as typeof globalThis & { [marker]?: boolean };
if (!state[marker]) {
  // TikTok ads requests are permitted on their real address first, then leave through the sin1 relay (B2).
  globalThis.fetch = guardMetaAdAccountEgress(guardMetaMutations(guardedFetch(relayTikTokAds(globalThis.fetch.bind(globalThis)), deploymentOrigin() ?? undefined, permitsReviewedNetwork)));
  state[marker] = true;
}
