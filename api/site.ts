import { isolatedHandler } from './_lib/isolation.js';
/**
 * The company's public website (docs/website.md, src/lib/isolation/website.ts).
 *
 * middleware.ts rewrites every request for a site host here, and /site/… on the app's
 * own address for a staff preview. Customers need no account: pages show published facts
 * only, and their requests go to Sales through app_site_public (service role only),
 * which checks and limits them. The preview link needs website.view.
 *
 * Owners' sign-in codes go out by the channel the reservation link already uses (the
 * company's WhatsApp code template, else SMS), so the site opens no new outbound route.
 */
import { requirePermission } from './_lib/workspaceAccess.js';
import { makeServiceClient } from './_lib/serviceClient.js';
import { handleSite } from './_lib/site/render.js';
import { sendSms, smsConfig } from './_lib/sms.js';
import { sendWhatsAppTemplate, whatsappConfig } from './_lib/whatsappTemplates.js';
import { assertProjectUrl } from '../src/lib/isolation/policy.js';
import { COMPANY_PUBLIC_BUCKET } from '../src/lib/companyProfile/format.js';
import { SITE_BUCKET } from '../src/lib/site/host.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

async function handler(req: Request): Promise<Response> {
  const svc = makeServiceClient('api:site');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  if (!svc || !url) return new Response('Server database settings are missing.', { status: 500 });
  const project = assertProjectUrl(url);
  return handleSite(req, {
    rpc: async (action, p = {}) => {
      const { data, error } = await svc.rpc('app_site_public', { p_action: action, p });
      if (error) throw new Error(`app_site_public ${action}: ${error.message}`);
      return data;
    },
    storageBase: `${project}/storage/v1/object/public/${COMPANY_PUBLIC_BUCKET}/`,
    mediaBase: `${project}/storage/v1/object/public/${SITE_BUCKET}/`,
    appOrigin: process.env.APP_ORIGIN ?? null,
    secret: process.env.SUPABASE_SERVICE_ROLE_KEY ?? null,
    now: () => Date.now(),
    requirePreviewPermission: (request) => requirePermission(request, [['website', 'website.view']]),
    signFile: async (bucket, path, seconds) => {
      const { data, error } = await svc.storage.from(bucket).createSignedUrl(path, seconds);
      if (error || !data?.signedUrl) throw new Error(`signed link for an owner's file: ${error?.message ?? 'none returned'}`);
      return data.signedUrl;
    },
    sendCode: async (phone, code, text) => {
      const wa = whatsappConfig();
      if (wa) { await sendWhatsAppTemplate(wa, phone, 'code', code); return 'sent'; }
      const sms = smsConfig();
      if (sms) { await sendSms(sms, phone, text); return 'sent'; }
      return 'off';
    },
  });
}

// Pages reach this handler through the middleware's rewrite, under the visitor's own address.
export default isolatedHandler(handler, '/api/site');
