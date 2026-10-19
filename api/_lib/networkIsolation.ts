import { guardedFetch } from '../../src/lib/isolation/network.js';
import { maqsam } from '../../config/runtimeBindings.js';
import { permitsWhatsAppPairing } from '../../src/lib/isolation/whatsapp.js';
import { permitsManyChatTags } from '../../src/lib/isolation/manychatTags.js';
import { permitsClientSummaryAi } from '../../src/lib/isolation/clientSummary.js';
import { permitsReservationSms, permitsReservationWhatsApp } from '../../src/lib/isolation/reservationLink.js';
import { permitsMetaRead, permitsMetaPausedCreation } from '../../src/lib/metaConnection/policy.js';
import { guardMetaMutations } from './meta/transport.js';
import { workflowEdge } from '../../src/lib/metaConnection/workflowPolicy.js';

export function permitsMaqsam(url: URL, method: string): boolean {
  if (!maqsam.enabled || process.env.MAQSAM_ENABLED !== 'true' || url.origin !== maqsam.apiOrigin || url.username || url.password) return false;
  return (method === 'GET' && (/^\/v3\/calls(?:\/(?:id|reference_id)\/[A-Za-z0-9_-]+)?$/.test(url.pathname) || /^\/v3\/recording\/id\/[A-Za-z0-9_-]+$/.test(url.pathname) || /^\/v1\/agents\/page\/[0-9]+$/.test(url.pathname))) || (method === 'POST' && url.pathname === '/v2/token');
}

const marker = Symbol.for('alkhoyool.fetch-isolation');
const state = globalThis as typeof globalThis & { [marker]?: boolean };
if (!state[marker]) {
  globalThis.fetch = guardMetaMutations(guardedFetch(globalThis.fetch.bind(globalThis), process.env.APP_URL,
    (url, method) => permitsMaqsam(url, method) || permitsWhatsAppPairing(url, method) || permitsMetaRead(url, method) || permitsManyChatTags(url, method) || permitsClientSummaryAi(url, method) || permitsReservationSms(url, method) || permitsReservationWhatsApp(url, method)
      || (process.env.ALKHOYOOL_META_DRAFTS_ENABLED === 'true' && permitsMetaPausedCreation(url, method))
      || (process.env.ALKHOYOOL_META_WORKFLOW_ENABLED === 'true' && !!workflowEdge(url,method))));
  state[marker] = true;
}
