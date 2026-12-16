import { xAdsPathEnabled } from './xAds.js';
import { adsMonitorPathEnabled } from './adsBilling.js';
import { isolation, maqsam } from '../../../config/runtimeBindings.js';
import { deploymentDataOrigin, deploymentProjectRef, deploymentSupabaseUrl, isFakeProjectRef, keyBelongsToDeployment } from './deployment.js';
import { instagramPathEnabled } from './instagram.js';
import { whatsappPathEnabled } from './whatsapp.js';
import { whatsappCloudPathEnabled } from './whatsappCloud.js';
import { whatsappLineServicePathEnabled } from './whatsappLineService.js';
import { metaPathEnabled } from '../metaConnection/policy.js';
import { clientSummaryPathEnabled } from './clientSummary.js';
import { projectReaderPathEnabled } from './projectReader.js';
import { marketingEngagementPathEnabled } from './marketingEngagement.js';
import { nationalAddressPathEnabled } from './nationalAddress.js';
import { ejarPathEnabled } from './ejar.js';
import { paymentDocumentsPathEnabled } from './paymentDocuments.js';
import { paymentDisputesPathEnabled } from './paymentDisputes.js';
import { aiBillingPathEnabled } from './aiBilling.js';
import { billingPathEnabled } from './billing.js';
import { reservationLinkPathEnabled } from './reservationLink.js';
import { studioWriterPathEnabled } from './studioWriter.js';
import { websitePathEnabled } from './website.js';
import { brokerPortalPathEnabled } from './brokerPortal.js';
import { trackedLinkPathEnabled } from './trackedLink.js';
import { campaignLinkPathEnabled } from './campaignLinks.js';
import { fleetMonitorPathEnabled } from './fleetMonitor.js';
import { fileActionsPathEnabled } from './files.js';
import { telephonyPathEnabled } from './telephony.js';
import { socialConnectPathEnabled } from './socialConnect.js';
import { platformDataDeletionPathEnabled } from './platformDataDeletion.js';
import { googleAdsPathEnabled, adsFeeNoticePathEnabled } from './googleAdsWasselPays.js';
import { snapchatAdsPathEnabled, tiktokAdsPathEnabled } from './tiktokSnapchatAds.js';
import { linkedinAdsPathEnabled } from './linkedinAdsWasselPays.js';
import { tiktokMediaPathEnabled } from './tiktokMedia.js';
import { tiktokAdsRelayPathEnabled } from './tiktokAdsRelay.js';

export const PROJECT_REF = deploymentProjectRef();
export const CACHE_NAMESPACE = `wassel-developers:${PROJECT_REF ?? 'unconfigured'}:`;

/**
 * This deployment's own Supabase address: its own stack's (APP_DATA_ORIGIN) when it runs one,
 * otherwise https://<ref>.supabase.co. Null when no project is bound or the stack's address is malformed.
 */
export function projectOrigin(): string | null {
  const ref = deploymentProjectRef();
  if (!ref) return null;
  const data = deploymentDataOrigin();
  return data === undefined ? `https://${ref}.supabase.co` : data;
}

/** The origin of this deployment's own Supabase project. Throws for anything else, and when no project is bound. */
export function assertProjectUrl(value: string): string {
  const ref = deploymentProjectRef();
  if (!ref) throw new Error('This deployment has no Supabase project: set APP_PROJECT_REF (server) and VITE_APP_PROJECT_REF (browser).');
  const url = new URL(value);
  const data = deploymentDataOrigin();
  if (data !== undefined) {
    // Its own stack: exactly that address. A hosted project, its own included, is refused.
    if (!data || url.origin !== data || url.username || url.password) throw new Error('Supabase URL does not match this deployment\'s project.');
    return url.origin;
  }
  if (url.protocol !== 'https:' || url.hostname !== `${ref}.supabase.co` || url.port || url.username || url.password) {
    throw new Error('Supabase URL does not match this deployment\'s project.');
  }
  return url.origin;
}

/** False unless this server names its project and its Supabase URL is that project's (and, on its own stack, its public key too). */
export function deploymentBound(): boolean {
  const url = deploymentSupabaseUrl();
  if (!url) return false;
  try {
    assertProjectUrl(url);
    return keyBelongsToDeployment(process.env?.SUPABASE_ANON_KEY ?? process.env?.VITE_SUPABASE_ANON_KEY);
  } catch { return false; /* Unbound or mismatched: the caller refuses the request. */ }
}

/** What an API route answers while its deployment is not bound to its own project. */
export const UNBOUND_RESPONSE = { error: 'This deployment is not bound to its Supabase project.', code: 'DEPLOYMENT_NOT_BOUND' } as const;

/**
 * Previews and other non-production deployments never reach a real database with the service role.
 * Vercel names the environment in VERCEL_ENV; elsewhere (Cloud Run) the deployment sets APP_ENVIRONMENT.
 */
export function assertServiceAccessAllowed(): void {
  const environment = process.env.VERCEL_ENV ?? process.env.APP_ENVIRONMENT;
  if (environment && environment !== 'production' && !isFakeProjectRef(deploymentProjectRef())) {
    throw new Error('Production database access is prohibited outside production deployments.');
  }
}

// Reviewed routes authenticate callers and enforce their own runtime activation.
// New capabilities require a reviewed change to this allowlist.
export function apiPathEnabled(path: string): boolean {
  return path === '/api/version' || xAdsPathEnabled(path) || adsMonitorPathEnabled(path) || instagramPathEnabled(path) || whatsappPathEnabled(path) || whatsappCloudPathEnabled(path) || whatsappLineServicePathEnabled(path) || metaPathEnabled(path) || clientSummaryPathEnabled(path) || projectReaderPathEnabled(path) || marketingEngagementPathEnabled(path) || nationalAddressPathEnabled(path) || ejarPathEnabled(path) || paymentDocumentsPathEnabled(path) || paymentDisputesPathEnabled(path) || aiBillingPathEnabled(path) || billingPathEnabled(path) || reservationLinkPathEnabled(path) || studioWriterPathEnabled(path) || websitePathEnabled(path) || brokerPortalPathEnabled(path) || trackedLinkPathEnabled(path) || campaignLinkPathEnabled(path) || fleetMonitorPathEnabled(path) || fileActionsPathEnabled(path) || telephonyPathEnabled(path) || socialConnectPathEnabled(path) || platformDataDeletionPathEnabled(path) || googleAdsPathEnabled(path) || adsFeeNoticePathEnabled(path) || linkedinAdsPathEnabled(path) || tiktokAdsPathEnabled(path) || tiktokAdsRelayPathEnabled(path) || tiktokMediaPathEnabled(path) || snapchatAdsPathEnabled(path) || (maqsam.enabled && maqsam.apiPaths.includes(path));
}

export function externalActionsEnabled(): boolean {
  return isolation.externalActionsEnabled === true;
}

export function requireAppUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('APP_ORIGIN is required.');
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid APP_ORIGIN.');
  return url.origin;
}
