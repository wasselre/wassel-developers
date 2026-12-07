import { spendingProtectionView,spendingProtectionAction } from '../ads/operator.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, verifySupabaseJWT } from '../auth.js';
import { callerSupabase, requirePermission, type Need } from '../workspaceAccess.js';
import { getServiceSupabase } from '../supabaseServer.js';
import { googleCampaignsEnabled } from '../../../src/lib/isolation/googleAdsWasselPays.js';
import { GOOGLE_TOTAL_BUDGET_DAYS, googleWholeDays } from '../../../src/lib/googleAds/schedule.js';
import { AdsBillingError } from '../ads/billing.js';
import { AdsProtectionError } from '../ads/protection.js';
import { PreflightBlocked } from '../marketingCompliance/assertPreflight.js';
import { httpsUrl } from '../ads/adapters/direct.js';
import {
  activateGoogleCampaign, addGoogleKeywords, APP_RECORD_ID, changeGoogleBudget, createPausedGoogleCampaign, editGoogleAd, endGoogleCampaign, GoogleCampaignError,
  googleCampaignEditView, googleCampaignsView, pauseGoogleCampaign, recheckGoogleCampaign, removeGoogleKeyword, setGoogleKeywordStatus,
} from './campaigns.js';
import { googleBillingService, GoogleBillingError } from './billingLink.js';
import { GoogleCustomerError } from './account.js';
import { ManagerTokenError } from './managerToken.js';
import { GoogleSpendSyncError, syncGoogleCampaign } from './spendSync.js';
import { GoogleOutsideSpendError } from './outsideSpend.js';
import { FeeNoticeError } from '../feeNotice/http.js';
import { requireModule } from '../modules.js';
import { moduleRefusalMessage } from '../connect/modules.js';

const VIEW: Need[] = [['marketing', 'campaigns.view']];
const PUSH: Need[] = [['marketing', 'campaigns.push']];
const ACTIVATE: Need[] = [['marketing', 'campaigns.activate']];
const BILLING: Need[] = [['marketing', 'ads.wassel_billing_setup']];
// Changing a budget changes what can be spent, so it has its own permission (as on Meta); keyword and ad edits
// change what is at Google without spending, like create and pause.
const BUDGET: Need[] = [['marketing', 'campaigns.budget']];
const NEEDS: Record<string, Need[]> = { protection_stop:BILLING,protection_check:BILLING,
  create_paused: PUSH, pause: PUSH, end_campaign: PUSH, recheck: PUSH, activate: ACTIVATE, sync: VIEW,
  billing_link: BILLING, billing_setup: BILLING, billing_recheck: BILLING, billing_stop: BILLING,
  edit_view: VIEW, budget_change: BUDGET, keywords_add: PUSH, keyword_status: PUSH, keyword_remove: PUSH, ad_edit: PUSH,
};
const ID =/^\d{1,20}$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

export function googleRouteActions(db: SupabaseClient, caller: SupabaseClient, actorId: string) {
  const billing = googleBillingService(db, actorId);
  return {
    campaigns: () => googleCampaignsView(db, actorId),
    billingView: () => billing.view(),
    protection:()=>spendingProtectionView(db,'google_ads'),
    protectionAction:(action:'stop'|'check',id:string)=>spendingProtectionAction(db,'google_ads',actorId,id,action),
    create: (body: Parameters<typeof createPausedGoogleCampaign>[3]) => createPausedGoogleCampaign(db, caller, actorId, body),
    activate: (id: string) => activateGoogleCampaign(db, actorId, id),
    pause: (id: string) => pauseGoogleCampaign(db, actorId, id),
    end: (id: string) => endGoogleCampaign(db, actorId, id),
    recheck: (id: string) => recheckGoogleCampaign(db, actorId, id),
    sync: (id: string) => syncGoogleCampaign(db, actorId, id),
    editView: (id: string) => googleCampaignEditView(db, actorId, id),
    changeBudget: (id: string, amount: number) => changeGoogleBudget(db, actorId, id, amount),
    addKeywords: (id: string, keywords: Parameters<typeof addGoogleKeywords>[3]) => addGoogleKeywords(db, actorId, id, keywords),
    keywordStatus: (id: string, criterionId: string, status: 'ENABLED' | 'PAUSED') => setGoogleKeywordStatus(db, actorId, id, criterionId, status),
    removeKeyword: (id: string, criterionId: string) => removeGoogleKeyword(db, actorId, id, criterionId),
    editAd: (id: string, adId: string, copy: { headlines: string[]; descriptions: string[] }) => editGoogleAd(db, actorId, id, adId, copy),
    billingLink: () => billing.link(),
    billingSetup: () => billing.setup(),
    billingStop: () => billing.stop(),
    billingRecheck: () => billing.recheck(),
  };
}

const defaults = {
  enabled: googleCampaignsEnabled,
  verify: verifySupabaseJWT,
  authorize: (req: Request, needs: Need[]) => requirePermission(req, needs),
  module: () => requireModule('paid_ads'),
  database: getServiceSupabase,
  caller: callerSupabase,
  actions: googleRouteActions,
};

/** A form field the person filled in; a refusal names it so the screen can point at it. */
type RequestField = 'campaign_id' | 'lifetime_budget' | 'start_date_time' | 'end_date_time' | 'keywords' | 'headlines' | 'descriptions' | 'final_url';

function invalid(code = 'invalid_request', field?: RequestField): never {
  throw new GoogleCampaignError(400, code, field ? { field } : {});
}

function badField(field: RequestField): never {
  return invalid('invalid_request', field);
}

function exact(body: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key))) invalid();
}

function wallTime(value: unknown, field: RequestField): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) badField(field);
  const [day, time] = value.split(' ');
  const timestamp = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== day
    || Number(time!.slice(0, 2)) > 23 || Number(time!.slice(3, 5)) > 59 || Number(time!.slice(6, 8)) > 59) badField(field);
  return value;
}

function texts(value: unknown, minimum: number, maximum: number, length: number, field: RequestField): string[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum
    || value.some(item => typeof item !== 'string' || !item.trim() || item.length > length)) badField(field);
  const result = value.map(item => (item as string).trim());
  if (new Set(result).size !== result.length) badField(field);
  return result;
}

/** A lifetime budget in SAR: positive, at most two decimals (create and Change budget alike). */
function budgetAmount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1_000_000_000
    || Math.abs(Math.round(value * 100) - value * 100) > 0.000001) badField('lifetime_budget');
  return value as number;
}

/** 1–20 keywords of up to 80 characters, each with its match type (create and adding keywords alike). */
function keywordList(value: unknown): { text: string; match_type: 'EXACT' | 'PHRASE' | 'BROAD' }[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) badField('keywords');
  return (value as unknown[]).map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) badField('keywords');
    const keyword = item as Record<string, unknown>;
    exact(keyword, ['text', 'match_type']);
    if (typeof keyword.text !== 'string' || !keyword.text.trim() || keyword.text.length > 80 || !['EXACT', 'PHRASE', 'BROAD'].includes(String(keyword.match_type))) badField('keywords');
    return { text: (keyword.text as string).trim(), match_type: keyword.match_type as 'EXACT' | 'PHRASE' | 'BROAD' };
  });
}

function createInput(body: Record<string, unknown>): Parameters<typeof createPausedGoogleCampaign>[3] {
  exact(body, ['action', 'campaign_id', 'lifetime_budget', 'start_date_time', 'end_date_time', 'keywords', 'headlines', 'descriptions', 'final_url']);
  if (typeof body.campaign_id !== 'string' || !APP_RECORD_ID.test(body.campaign_id)) badField('campaign_id');
  budgetAmount(body.lifetime_budget);
  const start = wallTime(body.start_date_time, 'start_date_time');
  const end = wallTime(body.end_date_time, 'end_date_time');
  if (start >= end) badField('end_date_time');
  // Google's whole-day rule for a total budget, the same check as the form (src/lib/googleAds/schedule.ts): a request
  // that skips the form is refused here, before anything is read or sent, so its Wassel campaign's one create stays unused.
  const { days } = googleWholeDays(start, end);
  if (days < GOOGLE_TOTAL_BUDGET_DAYS.min || days > GOOGLE_TOTAL_BUDGET_DAYS.max) {
    throw new GoogleCampaignError(400, 'invalid_request', { field: 'end_date_time', rule: 'total_budget_days', whole_days: days,
      min_days: GOOGLE_TOTAL_BUDGET_DAYS.min, max_days: GOOGLE_TOTAL_BUDGET_DAYS.max });
  }
  const keywords = keywordList(body.keywords);
  let finalUrl: string;
  try { finalUrl = httpsUrl(body.final_url, 'Landing page'); } catch { badField('final_url'); }
  return {
    campaign_id: body.campaign_id as string, lifetime_budget: body.lifetime_budget as number, start_date_time: start, end_date_time: end,
    keywords, headlines: texts(body.headlines, 3, 15, 30, 'headlines'), descriptions: texts(body.descriptions, 2, 4, 90, 'descriptions'), final_url: finalUrl!,
  };
}

function externalId(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) invalid();
  return value as string;
}

/** The four edits: each body carries exactly its own fields, checked before anything is read or sent. */
function editAction(actions: ReturnType<typeof googleRouteActions>, action: string, body: Record<string, unknown>) {
  if (action === 'budget_change') {
    exact(body, ['action', 'external_id', 'lifetime_budget']);
    return actions.changeBudget(externalId(body.external_id), budgetAmount(body.lifetime_budget));
  }
  if (action === 'keywords_add') {
    exact(body, ['action', 'external_id', 'keywords']);
    const keywords = keywordList(body.keywords);
    const keys = keywords.map(keyword => `${keyword.match_type}:${keyword.text.toLowerCase().replace(/\s+/g, ' ')}`);
    if (new Set(keys).size !== keys.length) badField('keywords');
    return actions.addKeywords(externalId(body.external_id), keywords);
  }
  if (action === 'keyword_status') {
    exact(body, ['action', 'external_id', 'criterion_id', 'status']);
    if (body.status !== 'ENABLED' && body.status !== 'PAUSED') invalid();
    return actions.keywordStatus(externalId(body.external_id), externalId(body.criterion_id), body.status as 'ENABLED' | 'PAUSED');
  }
  if (action === 'keyword_remove') {
    exact(body, ['action', 'external_id', 'criterion_id']);
    return actions.removeKeyword(externalId(body.external_id), externalId(body.criterion_id));
  }
  exact(body, ['action', 'external_id', 'ad_id', 'headlines', 'descriptions']);
  return actions.editAd(externalId(body.external_id), externalId(body.ad_id), { headlines: texts(body.headlines, 3, 15, 30, 'headlines'), descriptions: texts(body.descriptions, 2, 4, 90, 'descriptions') });
}

async function body(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) invalid();
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > 8192) throw new GoogleCampaignError(413, 'body_too_large');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { invalid('invalid_json'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid();
  return parsed as Record<string, unknown>;
}

export async function googleAdsHttp(req: Request, dependencies: Partial<typeof defaults> = {}): Promise<Response> {
  const deps = { ...defaults, ...dependencies };
  const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: NO_STORE });
  if (!deps.enabled()) return reply({ error: 'google_campaigns_disabled', code: 'google_campaigns_disabled' }, 503);
  if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'method_not_allowed', code: 'method_not_allowed' }, 405);
  try {
    const url = new URL(req.url);
    const parsed = req.method === 'POST' ? await body(req) : null;
    const action = parsed?.action;
    if (req.method === 'GET') {
      if ([...url.searchParams.keys()].some(key => key !== 'view') || url.searchParams.getAll('view').length !== 1
        || !['campaigns', 'billing','protection'].includes(url.searchParams.get('view') ?? '')) invalid();
    } else if (url.search || typeof action !== 'string' || !NEEDS[action]) invalid();
    const user = await deps.verify(req);
    await deps.authorize(req, req.method === 'POST' ? NEEDS[action as string]! : ['billing','protection'].includes(url.searchParams.get('view')??'') ? BILLING : VIEW);
    const gate = await deps.module();
    if (!gate.ok) return reply({ error: moduleRefusalMessage(gate), code: gate.code }, gate.status);
    const actions = deps.actions(deps.database(), deps.caller(req), user.userId);
    if (req.method === 'GET') return reply(url.searchParams.get('view') === 'protection' ? await actions.protection() : url.searchParams.get('view') === 'billing' ? await actions.billingView() : await actions.campaigns());
    if(action==='protection_stop'||action==='protection_check'){
      exact(parsed!,['action','account_id']);
      if(typeof parsed!.account_id!=='string'||!ID.test(parsed!.account_id))invalid();
      return reply(await actions.protectionAction(action==='protection_stop'?'stop':'check',parsed!.account_id));
    }
    if (['billing_link', 'billing_setup', 'billing_stop', 'billing_recheck'].includes(action as string)) {
      exact(parsed!, ['action']);
      return reply({ billing: action === 'billing_link' ? await actions.billingLink()
        : action === 'billing_setup' ? await actions.billingSetup()
          : action === 'billing_stop' ? await actions.billingStop() : await actions.billingRecheck() });
    }
    if (action === 'create_paused') return reply(await actions.create(createInput(parsed!)));
    if (action === 'budget_change' || action === 'keywords_add' || action === 'keyword_status' || action === 'keyword_remove' || action === 'ad_edit') {
      return reply(await editAction(actions, action, parsed!));
    }
    exact(parsed!, ['action', 'external_id']);
    if (typeof parsed!.external_id !== 'string' || !ID.test(parsed!.external_id)) invalid();
    if (action === 'activate') return reply(await actions.activate(parsed!.external_id));
    if (action === 'pause') return reply(await actions.pause(parsed!.external_id));
    if (action === 'end_campaign') return reply(await actions.end(parsed!.external_id));
    if (action === 'recheck') return reply(await actions.recheck(parsed!.external_id));
    if (action === 'edit_view') return reply(await actions.editView(parsed!.external_id));
    return reply(await actions.sync(parsed!.external_id));
  } catch (error) {
    if (error instanceof GoogleCampaignError || error instanceof GoogleBillingError || error instanceof GoogleOutsideSpendError) {
      return reply({ error: error.code, code: error.code, ...error.extra }, error.status);
    }
    if (error instanceof GoogleCustomerError) return reply({ error: error.code, code: error.code }, 409);
    if (error instanceof ManagerTokenError || error instanceof GoogleSpendSyncError || error instanceof FeeNoticeError) {
      return reply({ error: error.code, code: error.code }, error.status);
    }
    // The spend watcher's refusal (turn-on, protection view and actions) is its own answer, not "Google unavailable".
    if (error instanceof AdsProtectionError) return reply({ error: error.code, code: error.code }, error.status);
    if (error instanceof AdsBillingError) return reply({ error: error.code, code: error.code, ...(error.neededSar !== undefined ? { needed_sar: error.neededSar } : {}) }, error.status);
    if (error instanceof AuthError) return reply({ error: error.message }, error.status);
    if (error instanceof PreflightBlocked) return reply({ error: error.message, code: 'preflight_blocked', issues: error.issues }, error.status);
    return reply({ error: 'google_unavailable', code: 'google_unavailable' }, 503);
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
  const response = await googleAdsHttp(new Request(new URL(req.url ?? '/api/google-ads', 'https://app.invalid'), { method: req.method, headers, body: raw }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}
