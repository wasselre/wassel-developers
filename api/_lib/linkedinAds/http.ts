import { spendingProtectionView,spendingProtectionAction } from '../ads/operator.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { callerSupabase, requirePermission, type Need } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { linkedinBillingAdminGuideEnabled, linkedinCampaignsEnabled } from '../../../src/lib/isolation/linkedinAdsWasselPays.js';
import { AdsBillingError } from '../ads/billing.js';
import { PreflightBlocked } from '../marketingCompliance/assertPreflight.js';
import { FeeNoticeError } from '../feeNotice/http.js';
import { requireModule } from '../modules.js';
import { moduleRefusalMessage } from '../connect/modules.js';
import { chooseLinkedinAccount, LinkedinAccountError, listLinkedinAccounts } from './account.js';
import { linkedinBillingService, LinkedinBillingError } from './billingAdmin.js';
import {
  activateLinkedinCampaign, createPausedLinkedinCampaign, endLinkedinCampaign, LinkedinCampaignError, linkedinCampaignsView,
  pauseLinkedinCampaign, recheckLinkedinCampaign, searchLinkedinLocations, type CreateLinkedinCampaignInput,
} from './campaigns.js';
import { LinkedinOutsideSpendError } from './outsideSpend.js';
import { LinkedinSpendSyncError, syncLinkedinCampaign } from './spendSync.js';

const VIEW: Need[] = [['marketing', 'campaigns.view']];
const PUSH: Need[] = [['marketing', 'campaigns.push']];
const ACTIVATE: Need[] = [['marketing', 'campaigns.activate']];
const CHOOSE: Need[] = [['marketing', 'marketing.connections_manage']];
const BILLING: Need[] = [['marketing', 'ads.linkedin_billing_admin']];
const NEEDS: Record<string, Need[]> = { protection_stop:BILLING,protection_check:BILLING,
  create_paused: PUSH, pause: PUSH, end_campaign: PUSH, recheck: PUSH, activate: ACTIVATE, sync: VIEW,
  choose_account: CHOOSE, billing_admin_check: BILLING, billing_stop: BILLING,
};
const VIEWS: Record<string, Need[]> = { protection:BILLING, campaigns: VIEW, accounts: CHOOSE, billing_admin: BILLING, locations: PUSH };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID = /^\d{1,20}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };
const DAY_MS = 86_400_000;

export function linkedinRouteActions(db: SupabaseClient, caller: SupabaseClient, actorId: string) {
  const billing = linkedinBillingService(db, actorId);
  return {
    campaigns: () => linkedinCampaignsView(db, actorId),
    accounts: async () => ({ enabled: true, guide: linkedinBillingAdminGuideEnabled(), ...await listLinkedinAccounts(db) }),
    billingView: () => billing.view(),
    protection:()=>spendingProtectionView(db,'linkedin'),
    protectionAction:(action:'stop'|'check',id:string)=>spendingProtectionAction(db,'linkedin',actorId,id,action),
    locations: (query: string) => searchLinkedinLocations(db, query),
    choose: (adAccountId: string) => chooseLinkedinAccount(db, actorId, adAccountId),
    billingCheck: () => billing.check(),
    billingStop: () => billing.stop(),
    create: (input: CreateLinkedinCampaignInput) => createPausedLinkedinCampaign(db, caller, actorId, input),
    activate: (id: string) => activateLinkedinCampaign(db, actorId, id),
    pause: (id: string) => pauseLinkedinCampaign(db, actorId, id),
    end: (id: string) => endLinkedinCampaign(db, actorId, id),
    recheck: (id: string) => recheckLinkedinCampaign(db, actorId, id),
    sync: (id: string) => syncLinkedinCampaign(db, actorId, id),
  };
}

const defaults = {
  enabled: linkedinCampaignsEnabled,
  guide: linkedinBillingAdminGuideEnabled,
  verify: verifySupabaseJWT,
  authorize: (req: Request, needs: Need[]) => requirePermission(req, needs),
  module: () => requireModule('paid_ads'),
  database: getServiceSupabase,
  caller: callerSupabase,
  actions: linkedinRouteActions,
  now: Date.now,
};

function invalid(code = 'invalid_request'): never {
  throw new LinkedinCampaignError(400, code);
}

function exact(body: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key))) invalid();
}

/** A LinkedIn Page post: its URN, or a linkedin.com/feed/update/{urn} link. */
export function postUrn(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300) invalid();
  const text = value.trim();
  const direct = text.match(/^urn:li:(share|ugcPost):(\d{1,30})$/);
  if (direct) return text;
  try {
    const url = new URL(text);
    const match = url.protocol === 'https:' && ['www.linkedin.com', 'linkedin.com'].includes(url.hostname)
      ? decodeURIComponent(url.pathname).match(/^\/feed\/update\/(urn:li:(?:share|ugcPost):\d{1,30})\/?$/) : null;
    if (match) return match[1]!;
  } catch { /* falls through */ }
  invalid('post_required');
}

export function createInput(body: Record<string, unknown>, now: number): CreateLinkedinCampaignInput {
  exact(body, ['action', 'campaign_id', 'lifetime_budget', 'start_ms', 'end_ms', 'locale', 'location_urns', 'post_urn']);
  if (typeof body.campaign_id !== 'string' || !UUID.test(body.campaign_id)) invalid();
  if (typeof body.lifetime_budget !== 'number' || !Number.isFinite(body.lifetime_budget) || body.lifetime_budget <= 0
    || Math.abs(Math.round(body.lifetime_budget * 100) - body.lifetime_budget * 100) > 0.000001) invalid();
  const start = body.start_ms, end = body.end_ms;
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || start < now - DAY_MS || end <= start || end - start > 366 * DAY_MS) invalid();
  if (body.locale !== 'ar' && body.locale !== 'en') invalid();
  const locations = body.location_urns;
  if (!Array.isArray(locations) || !locations.length || locations.length > 10
    || locations.some(item => typeof item !== 'string' || !/^urn:li:geo:\d{1,20}$/.test(item)) || new Set(locations).size !== locations.length) invalid();
  return {
    campaign_id: body.campaign_id, lifetime_budget: body.lifetime_budget, start_ms: start as number, end_ms: end as number,
    locale: body.locale, location_urns: locations as string[], post_urn: postUrn(body.post_urn),
  };
}

async function body(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) invalid();
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > 8192) throw new LinkedinCampaignError(413, 'body_too_large');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { invalid('invalid_json'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid();
  return parsed as Record<string, unknown>;
}

export async function linkedinAdsHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: NO_STORE });
  if (!deps.enabled()) return reply({ error: 'linkedin_campaigns_disabled', code: 'linkedin_campaigns_disabled' }, 503);
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'method_not_allowed', code: 'method_not_allowed' }, 405);
  try {
    const url = new URL(req.url);
    const parsed = req.method === 'POST' ? await body(req) : null;
    const action = parsed?.action;
    const view = url.searchParams.get('view') ?? '';
    if (req.method === 'GET') {
      const allowed = view === 'locations' ? ['view', 'query'] : ['view'];
      if ([...url.searchParams.keys()].some(key => !allowed.includes(key)) || url.searchParams.getAll('view').length !== 1 || !VIEWS[view]) invalid();
      if (view === 'locations') {
        const query = url.searchParams.getAll('query');
        if (query.length !== 1 || query[0]!.trim().length < 2 || query[0]!.length > 60 || /[\u0000-\u001f]/.test(query[0]!)) invalid();
      }
    } else if (url.search || typeof action !== 'string' || !NEEDS[action]) invalid();
    // Choosing the ad account belongs to campaigns (on with campaignsEnabled); the billing-admin steps need the guide.
    const guideAction = req.method === 'GET' ? view === 'billing_admin' : ['billing_admin_check', 'billing_stop'].includes(action as string);
    // With the guide off, the screen's reads learn only that it is off (no data, no sign-in needed); writes are refused.
    if (guideAction && !deps.guide()) {
      return req.method === 'GET' ? reply({ enabled: false }) : reply({ error: 'billing_admin_guide_disabled', code: 'billing_admin_guide_disabled' }, 503);
    }
    const user = await deps.verify(req);
    await deps.authorize(req, req.method === 'POST' ? NEEDS[action as string]! : VIEWS[view]!);
    const gate = await deps.module();
    if (!gate.ok) return reply({ error: moduleRefusalMessage(gate), code: gate.code }, gate.status);
    const actions = deps.actions(deps.database(), deps.caller(req), user.userId);
    if (req.method === 'GET') {
      if (view === 'campaigns') return reply(await actions.campaigns());
      if (view === 'protection') return reply(await actions.protection());
      if (view === 'accounts') return reply(await actions.accounts());
      if (view === 'billing_admin') return reply(await actions.billingView());
      return reply(await actions.locations(url.searchParams.get('query')!.trim()));
    }
    if(action==='protection_stop'||action==='protection_check'){
      exact(parsed!,['action','account_id']);
      if(typeof parsed!.account_id!=='string'||!ID.test(parsed!.account_id))invalid();
      return reply(await actions.protectionAction(action==='protection_stop'?'stop':'check',parsed!.account_id));
    }
    if (action === 'choose_account') {
      exact(parsed!, ['action', 'ad_account_id']);
      if (typeof parsed!.ad_account_id !== 'string' || !ID.test(parsed!.ad_account_id)) invalid();
      return reply(await actions.choose(parsed!.ad_account_id));
    }
    if (action === 'billing_admin_check' || action === 'billing_stop') {
      exact(parsed!, ['action']);
      return reply({ billing_admin: action === 'billing_stop' ? await actions.billingStop() : await actions.billingCheck() });
    }
    if (action === 'create_paused') return reply(await actions.create(createInput(parsed!, deps.now())));
    exact(parsed!, ['action', 'external_id']);
    if (typeof parsed!.external_id !== 'string' || !ID.test(parsed!.external_id)) invalid();
    if (action === 'activate') return reply(await actions.activate(parsed!.external_id));
    if (action === 'pause') return reply(await actions.pause(parsed!.external_id));
    if (action === 'end_campaign') return reply(await actions.end(parsed!.external_id));
    if (action === 'recheck') return reply(await actions.recheck(parsed!.external_id));
    return reply(await actions.sync(parsed!.external_id));
  } catch (error) {
    if (error instanceof LinkedinCampaignError || error instanceof LinkedinBillingError || error instanceof LinkedinOutsideSpendError) {
      return reply({ error: error.code, code: error.code, ...error.extra }, error.status);
    }
    if (error instanceof LinkedinAccountError || error instanceof LinkedinSpendSyncError || error instanceof FeeNoticeError) {
      return reply({ error: error.code, code: error.code }, error.status);
    }
    if (error instanceof AdsBillingError) return reply({ error: error.code, code: error.code, ...(error.neededSar !== undefined ? { needed_sar: error.neededSar } : {}) }, error.status);
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    if (error instanceof PreflightBlocked) return reply({ error: error.message, code: 'preflight_blocked', issues: error.issues }, error.status);
    return reply({ error: 'linkedin_unavailable', code: 'linkedin_unavailable' }, 503);
  }
}

export async function nodeHandler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  let raw: string | undefined;
  if (req.method === 'POST') {
    if (req.body !== undefined) raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    else {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) { res.statusCode = 413; res.end(); return; }
        chunks.push(chunk);
      }
      raw = Buffer.concat(chunks).toString('utf8');
    }
    if (Buffer.byteLength(raw ?? '') > 8192) { res.statusCode = 413; res.end(); return; }
  }
  const response = await linkedinAdsHttp(new Request(new URL(req.url ?? '/api/linkedin-ads', 'https://app.invalid'), { method: req.method, headers, body: raw }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}
