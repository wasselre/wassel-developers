import { isPausedCampaignPayload } from '../../../src/lib/metaConnection/drafts.js';
import { permitsMetaPausedCreation } from '../../../src/lib/metaConnection/policy.js';

/** Defense at the global server transport, including raw fetch and legacy callers. */
export function guardMetaMutations(original: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), process.env.APP_URL);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (url.origin === 'https://graph.facebook.com' && method !== 'GET') {
      if (!permitsMetaPausedCreation(url, method) || process.env.ALKHOYOOL_META_DRAFTS_ENABLED !== 'true'
        || !(init?.body instanceof URLSearchParams)) throw new Error('Meta advertising changes are not activated.');
      const body: Record<string, unknown> = {};
      for (const [key, value] of init.body) {
        if (key in body) throw new Error('Duplicate Meta campaign fields are not permitted.');
        if (['special_ad_categories', 'execution_options', 'is_adset_budget_sharing_enabled'].includes(key)) {
          try { body[key] = JSON.parse(value); } catch { throw new Error('Invalid paused campaign fields.'); }
        } else body[key] = value;
      }
      if (!isPausedCampaignPayload(body)) throw new Error('Only a paused housing campaign without spending settings may be created.');
    }
    return original(input, init);
  };
}
