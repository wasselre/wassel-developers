import { permitsReservationWhatsApp } from '../../../src/lib/isolation/reservationLink.js';
import { cloudAccountId, cloudPhoneNumberId, cloudRegisterPhoneNumberId, cloudProfilePhoneNumberId, cloudProfileUpload, cloudSubscriptionAccountId, cloudTemplateEditId, permitsWhatsAppCloud } from '../../../src/lib/isolation/whatsappCloud.js';
import { cloudAccountApproved, cloudNumberApproved, cloudTemplateApproved } from '../whatsappCloud/lines.js';
import { isPausedCampaignPayload } from '../../../src/lib/metaConnection/drafts.js';
import { permitsMetaPausedCreation } from '../../../src/lib/metaConnection/policy.js';
import { workflowEdge, validWorkflowPayload } from '../../../src/lib/metaConnection/workflowPolicy.js';
import { managedNode, spendingOn, spendsMoney, validManagementPayload } from '../../../src/lib/metaConnection/management.js';
import { permitsMetaOrganic } from '../social/adapters/meta.js';
import { permitsMarketingEngagement } from '../../../src/lib/isolation/marketingEngagement.js';

/**
 * An official line's message or template change, or a sign-up step (subscribing its account to the
 * app, registering its number; `permitsWhatsAppCloud` admits those only while sign-up is on), only
 * for a number or account of a registered, open line: the shape alone would let any number through
 * once the switches are on. The same four calls as `permitsWhatsAppCloudLine` in networkIsolation.ts.
 * The registry checks fail closed and log when the database cannot be read.
 */
async function permitsOfficialLine(url: URL, method: string): Promise<boolean> {
  if (!permitsWhatsAppCloud(url, method)) return false;
  const account = cloudAccountId(url) ?? cloudSubscriptionAccountId(url);
  if (account !== null) return cloudAccountApproved(account);
  // A template's edit names only the template: one synced from an open line's account.
  const template = cloudTemplateEditId(url, method);
  if (template !== null) return cloudTemplateApproved(template);
  // A number's messages, registration or business profile: only an open line's number.
  const number = cloudPhoneNumberId(url) ?? cloudRegisterPhoneNumberId(url) ?? cloudProfilePhoneNumberId(url);
  if (number !== null) return cloudNumberApproved(number);
  // A profile picture's upload names no number: only this deployment's own app and the session Meta gave it.
  return cloudProfileUpload(url, method);
}

/** Defense at the global server transport, including raw fetch and legacy callers. */
export function guardMetaMutations(original: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), process.env.APP_ORIGIN);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    // The reservation code/link templates (src/lib/isolation/reservationLink.ts) and an official
    // line's messages (src/lib/isolation/whatsappCloud.ts) are messages, not advertising changes.
    if (url.origin === 'https://graph.facebook.com' && method !== 'GET' && !permitsReservationWhatsApp(url, method) && !(await permitsOfficialLine(url, method)) && !(await permitsMetaOrganic(url, method)) && !permitsMarketingEngagement(url, method)) {
      if (managedNode(url,method)) {
        if (!(init?.body instanceof URLSearchParams)) throw new Error('Meta advertising changes are not activated.');
        const change: Record<string, unknown> = {};
        for (const [key, value] of init.body) {
          if (key in change) throw new Error('Duplicate Meta fields are not permitted.');
          change[key] = key==='lifetime_budget'?Number(value):value;
        }
        if (!validManagementPayload(change) || (spendsMoney(change) && !spendingOn())) throw new Error('Only one reviewed lifetime-budget change to an existing object may be sent.');
        return original(input, init);
      }
      const edge=workflowEdge(url,method);
      const campaign=permitsMetaPausedCreation(url,method)&&process.env.APP_META_DRAFTS_ENABLED==='true';
      const workflow=edge&&process.env.APP_META_WORKFLOW_ENABLED==='true';
      if ((!campaign&&!workflow)||!(init?.body instanceof URLSearchParams)) throw new Error('Meta advertising changes are not activated.');
      const body: Record<string, unknown> = {};
      for (const [key, value] of init.body) {
        if (key in body) throw new Error('Duplicate Meta campaign fields are not permitted.');
        if (['special_ad_categories', 'special_ad_category_country', 'execution_options', 'is_adset_budget_sharing_enabled','targeting','promoted_object','creative','object_story_spec','degrees_of_freedom_spec','contextual_multi_ads'].includes(key)) {
          try { body[key] = JSON.parse(value); } catch { throw new Error('Invalid paused campaign fields.'); }
        } else body[key] = key==='lifetime_budget'?Number(value):value;
      }
      if (campaign?!isPausedCampaignPayload(body):!validWorkflowPayload(edge!,body)) throw new Error('Only a paused housing campaign without spending settings or a reviewed paused advertising workflow may be created.');
    }
    return original(input, init);
  };
}
