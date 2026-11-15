// ============================================================================
// Meta (Facebook/Instagram) Marketing API client — OUR OWN ad account.
// ----------------------------------------------------------------------------
// This is NOT the Meta Ad Library scraper (that's competitor intelligence, via
// Apify, in worker/src/marketing/metaAdsLifecycle.ts). This client authenticates
// with a System User token bound to the independent ad account.
// Credentials permit connection checks; campaign writes remain disabled.
//
//   Campaign  → GET/POST /act_<id>/campaigns
//   Ad Set    → GET/POST /act_<id>/adsets
//   Ad        → GET/POST /act_<id>/ads
//   Creative  → POST     /act_<id>/adcreatives
//   Insights  → GET      /<node>/insights
//
// Field reference: docs/reference/ad-platforms/meta.md (ODAX era, v25–v26).
//
// loadMetaConfig() returns null when required credentials are absent and
// rejects mismatched asset bindings. Credentials enable read-only checks;
// execution requires a separate reviewed capability change.
//
// This module is the CANONICAL copy. The worker is a standalone package and
// cannot import from api/_lib; when the read-sync lane moves into the worker it
// needs its own reviewed binding before activation. Workers remain disabled.
// ============================================================================

import { metaAds } from '../../../src/lib/isolation/deployment.js';
import { pausedCampaignPayload, isPausedCampaignPayload, type DraftSnapshot } from '../../../src/lib/metaConnection/drafts.js';
import { validWorkflowPayload, type WorkflowEdge } from '../../../src/lib/metaConnection/workflowPolicy.js';
import { managementOn, spendingOn, spendsMoney, validManagementPayload, validMetaId, type ManagedLevel } from '../../../src/lib/metaConnection/management.js';

const DEFAULT_GRAPH_VERSION = metaAds.graphVersion;

export function assertMetaBinding(cfg: MetaConfig): void {
  if (!metaAds.adAccountId || cfg.appId !== metaAds.appId || cfg.adAccountId !== metaAds.adAccountId || (cfg.pageId ?? '') !== metaAds.pageId
    || (cfg.instagramId ?? '') !== metaAds.instagramId || cfg.graphVersion !== metaAds.graphVersion) {
    throw new Error('Meta settings do not match this deployment\'s approved assets.');
  }
}

export interface MetaConfig {
  appId: string;
  appSecret: string;
  /** Long-lived System User token with ads_read + ads_management. */
  token: string;
  /** Numeric ad account id WITHOUT the act_ prefix. */
  adAccountId: string;
  /** Facebook Page id — every creative runs from a page. */
  pageId: string | null;
  /** Instagram account id for IG delivery / IG-identity creatives. */
  instagramId: string | null;
  graphVersion: string;
}

/**
 * Build the approved independent config. Missing credentials self-disable;
 * token verification requires the app secret. Credential presence never
 * activates advertising writes.
 */
export function loadMetaConfig(env: NodeJS.ProcessEnv = process.env): MetaConfig | null {
  const token = env.META_SYSTEM_USER_TOKEN?.trim();
  const adAccountId = env.META_AD_ACCOUNT_ID?.trim();
  if (!token || !adAccountId || !env.META_APP_SECRET?.trim()) return null;
  const cfg: MetaConfig = {
    appId: env.META_APP_ID?.trim() ?? '',
    appSecret: env.META_APP_SECRET?.trim() ?? '',
    token,
    adAccountId: adAccountId.replace(/^act_/, ''),
    pageId: env.META_PAGE_ID?.trim() || null,
    instagramId: env.META_INSTAGRAM_ID?.trim() || null,
    graphVersion: env.META_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION,
  };
  assertMetaBinding(cfg);
  return cfg;
}

/** A Graph API error, carrying Meta's structured error payload for logging. */
export class MetaApiError extends Error {
  retryAfterSeconds?:number;
  constructor(
    message: string,
    readonly code: number | null,
    readonly subcode: number | null,
    readonly type: string | null,
    readonly fbtraceId: string | null,
    readonly httpStatus: number,
    readonly raw: unknown,
  ) {
    super(message);
    this.name = 'MetaApiError';
  }
  /** Transient errors worth a retry: rate limits (#4/#17/#32/#613) + 5xx. */
  get isTransient(): boolean {
    if (this.httpStatus >= 500) return true;
    return [4, 17, 32, 613, 80000, 80004].includes(this.code ?? -1);
  }
}

export class MetaMarketingClient {
  private readonly base: string;
  constructor(private readonly cfg: MetaConfig) {
    assertMetaBinding(cfg);
    this.base = `https://graph.facebook.com/${cfg.graphVersion}`;
  }

  /**
   * appsecret_proof hardens calls against a stolen token (Meta best practice).
   * Uses Web Crypto (SubtleCrypto) so the client is runtime-agnostic — it works
   * unchanged on the Vercel EDGE runtime (marketing-os.ts), the Node API
   * runtime, and the Fly worker. node:crypto would break the Edge bundle.
   */
  private async proof(): Promise<string | null> {
    if (!this.cfg.appSecret) return null;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw', enc.encode(this.cfg.appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
    );
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(this.cfg.token));
    return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  private async authParams(): Promise<Record<string, string>> {
    const p: Record<string, string> = {};
    const proof = await this.proof();
    if (proof) p.appsecret_proof = proof;
    return p;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    params: Record<string, unknown>,
    authorization = this.cfg.token,
    pausedDraft = false,
    managedChange = false,
  ): Promise<T> {
    // This cannot be activated by supplying credentials or a runtime env flag.
    const campaignAllowed=metaAds.pausedCampaignCreationEnabled&&process.env.APP_META_DRAFTS_ENABLED==='true'&&path===`${this.act}/campaigns`&&isPausedCampaignPayload(params);
    const edge=path.startsWith(`${this.act}/`)?path.slice(this.act.length+1):'';
    const workflowAllowed=metaAds.pausedWorkflowEnabled&&process.env.APP_META_WORKFLOW_ENABLED==='true'&&validWorkflowPayload(edge,params);
    // A change to something that already exists: one reviewed field, under its own switches.
    const changeAllowed=managedChange&&validMetaId(path)&&managementOn()&&validManagementPayload(params)&&(!spendsMoney(params)||spendingOn());
    if (method === 'POST' && !changeAllowed && (!pausedDraft||(!campaignAllowed&&!workflowAllowed))) throw new Error('Meta advertising changes are not activated.');
    const url = `${this.base}/${path.replace(/^\//, '')}`;
    const auth = await this.authParams();
    let res: Response;
    if (method === 'GET') {
      const qs = new URLSearchParams(auth);
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null) continue;
        qs.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
      res = await fetch(`${url}?${qs.toString()}`, { method: 'GET', headers: { Authorization: `Bearer ${authorization}` }, signal: AbortSignal.timeout(10000), redirect: 'manual' });
    } else {
      const body = new URLSearchParams(auth);
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null) continue;
        body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${this.cfg.token}` },
        body,
        signal: AbortSignal.timeout(45000),
        redirect: 'manual',
      });
    }
    if (res.status >= 300 && res.status < 400) throw new Error('Meta redirects are not permitted.');
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new MetaApiError(`Non-JSON response (${res.status}): ${text.slice(0, 200)}`, null, null, null, null, res.status, text);
    }
    if (!res.ok || (json as { error?: unknown }).error) {
      const e = (json as { error?: Record<string, unknown> }).error ?? {};
      const failure=new MetaApiError(
        String(e.message ?? `Graph ${method} ${path} failed (${res.status})`),
        typeof e.code === 'number' ? e.code : null,
        typeof e.error_subcode === 'number' ? e.error_subcode : null,
        typeof e.type === 'string' ? e.type : null,
        typeof e.fbtrace_id === 'string' ? e.fbtrace_id : null,
        res.status,
        json,
      );
      if([4,17,32,613].includes(failure.code??-1)){
        try{const usage=JSON.parse(res.headers.get('x-ad-account-usage')??'{}') as {reset_time_duration?:number};failure.retryAfterSeconds=Math.min(86400,Math.max(60,Math.ceil(Number(usage.reset_time_duration)||60)));}catch{failure.retryAfterSeconds=60;}
      }
      throw failure;
    }
    return json as T;
  }

  /** GET a paginated edge, following cursors until exhausted (or maxPages). */
  private async getAll<T>(
    path: string,
    params: Record<string, unknown>,
    maxPages = 50,
  ): Promise<T[]> {
    const out: T[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const resp = await this.request<{ data: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(
        'GET',
        path,
        { ...params, limit: 200, ...(after ? { after } : {}) },
      );
      if (Array.isArray(resp.data)) out.push(...resp.data);
      const next = resp.paging?.cursors?.after;
      if (!next || !resp.paging?.next) break;
      after = next;
    }
    return out;
  }

  private get act(): string {
    return `act_${this.cfg.adAccountId}`;
  }

  // ----- Health / debug -----------------------------------------------------

  /** Reads the ad account — cheapest proof the token can see the account. */
  async getAdAccount(): Promise<MetaAdAccount> {
    return this.request<MetaAdAccount>('GET', this.act, {
      fields: 'id,name,currency,account_status,timezone_name,amount_spent,business_name',
    });
  }

  /**
   * B23: the account's money and payment fields, one GET with a reviewed field list
   * (src/lib/isolation/metaBilling.ts permits only those two lists, and only while its switch is on).
   */
  async getAdAccountBilling(fields: string): Promise<MetaAdAccountBilling> {
    return this.request<MetaAdAccountBilling>('GET', this.act, { fields });
  }

  async verifySystemUserToken(): Promise<boolean> {
    const { data } = await this.request<{ data: { app_id: string; type: string; is_valid: boolean; scopes?: string[]; expires_at?: number; data_access_expires_at?: number } }>(
      'GET', 'debug_token', { input_token: this.cfg.token }, `${this.cfg.appId}|${this.cfg.appSecret}`,
    );
    const now = Math.floor(Date.now() / 1000);
    return data.app_id === this.cfg.appId && data.type === 'SYSTEM_USER' && data.is_valid === true
      && ['ads_read', 'ads_management'].every(scope => data.scopes?.includes(scope))
      && (data.expires_at === 0 || (data.expires_at ?? 0) > now)
      && (data.data_access_expires_at === 0 || (data.data_access_expires_at ?? 0) > now);
  }

  async getInstagramIdentities(edge: 'instagram_accounts' | 'connected_instagram_accounts'): Promise<{ id: string; username: string }[]> {
    const result = await this.request<{ data: { id: string; username: string }[] }>('GET', `${this.act}/${edge}`, { fields: 'id,username', limit: 200 });
    return result.data ?? [];
  }

  async createPausedCampaign(snapshot: DraftSnapshot, validateOnly = false): Promise<{ id?: string; success?: boolean }> {
    return this.request('POST', `${this.act}/campaigns`, this.withValidate(pausedCampaignPayload(snapshot), validateOnly), this.cfg.token, true);
  }

  async findDraft(name: string): Promise<{ id: string; name: string; account_id: string; objective: string; status: string }[]> {
    const items = await this.getAll<{ id: string; name: string; account_id: string; objective: string; status: string }>(`${this.act}/campaigns`, {
      fields: 'id,name,account_id,objective,status', filtering: [{ field: 'name', operator: 'EQUAL', value: name }],
    }, 5);
    return items.filter(item => item.name === name);
  }

  // ----- READ: campaign tree ------------------------------------------------

  async listCampaigns(): Promise<MetaCampaign[]> {
    return this.getAll<MetaCampaign>(`${this.act}/campaigns`, {
      fields: 'id,name,objective,status,effective_status,daily_budget,lifetime_budget,bid_strategy,buying_type,special_ad_categories,start_time,stop_time,created_time,updated_time',
    });
  }

  async listAdSets(): Promise<MetaAdSet[]> {
    return this.getAll<MetaAdSet>(`${this.act}/adsets`, {
      fields: 'id,name,campaign_id,status,effective_status,optimization_goal,billing_event,bid_strategy,bid_amount,daily_budget,lifetime_budget,destination_type,promoted_object,targeting,start_time,end_time,created_time,updated_time',
    });
  }

  async listAds(): Promise<MetaAd[]> {
    return this.getAll<MetaAd>(`${this.act}/ads`, {
      fields: 'id,name,adset_id,campaign_id,status,effective_status,creative{id,name,object_story_id},created_time,updated_time',
    });
  }

  /**
   * Saved Audiences the buyer built in Ads Manager — the Option-B source for an
   * ad set's targeting. Each carries its full `targeting` spec, which we cache
   * on the linked Wassel audience and send verbatim as the ad set targeting.
   */
  async listSavedAudiences(): Promise<MetaSavedAudience[]> {
    return this.getAll<MetaSavedAudience>(`${this.act}/saved_audiences`, {
      fields: 'id,name,targeting,approximate_count_lower_bound,approximate_count_upper_bound',
    });
  }

  /**
   * Insights for the whole account at a given level, one row per entity.
   * level: 'campaign' | 'adset' | 'ad'. date_preset defaults to lifetime.
   */
  async getInsights(level: MetaInsightLevel, datePreset = 'maximum'): Promise<MetaInsightRow[]> {
    return this.getAll<MetaInsightRow>(`${this.act}/insights`, {
      level,
      date_preset: datePreset,
      fields: 'campaign_id,adset_id,ad_id,spend,impressions,clicks,inline_link_clicks,actions,cost_per_action_type,reach,frequency',
    });
  }

  /**
   * Insights over an explicit date window (both dates inclusive, YYYY-MM-DD).
   * The perf system's monthly CPL/CTR snapshot uses this — the sync's stored
   * numbers are LIFETIME (date_preset 'maximum') and cannot answer "what did
   * this month cost", so the monthly cron pulls the month's own window.
   */
  async getInsightsRange(level: MetaInsightLevel, since: string, until: string): Promise<MetaInsightRow[]> {
    return this.getAll<MetaInsightRow>(`${this.act}/insights`, {
      level,
      time_range: JSON.stringify({ since, until }),
      fields: 'campaign_id,adset_id,ad_id,spend,impressions,clicks,inline_link_clicks,actions,cost_per_action_type,reach,frequency',
    });
  }

  /**
   * Meta's numbers for the app (docs/ad-attribution.md): the account-wide
   * insights edge at one level, any reviewed parameters, every page. GET only.
   */
  async insightRows(params: { level: MetaInsightLevel; fields: string; time_range?: { since: string; until: string };
    time_increment?: 1; date_preset?: 'maximum'; breakdowns?: string }, maxPages = 50): Promise<Record<string, unknown>[]> {
    return this.getAll<Record<string, unknown>>(`${this.act}/insights`, {
      level: params.level, fields: params.fields,
      ...(params.time_range ? { time_range: JSON.stringify(params.time_range) } : {}),
      ...(params.time_increment ? { time_increment: String(params.time_increment) } : {}),
      ...(params.date_preset ? { date_preset: params.date_preset } : {}),
      ...(params.breakdowns ? { breakdowns: params.breakdowns } : {}),
    }, maxPages);
  }

  /** The account's campaigns, ad sets or ads with the requested fields. GET only. */
  async listObjects(edge: 'campaigns' | 'adsets' | 'ads', fields: string, maxPages = 25): Promise<Record<string, unknown>[]> {
    return this.getAll<Record<string, unknown>>(`${this.act}/${edge}`, { fields }, maxPages);
  }

  // ----- WRITE (ads_management) --------------------------------------------
  async createReviewed(edge:WorkflowEdge,payload:Record<string,unknown>,validateOnly=false):Promise<Record<string,unknown>> {
    return this.request('POST',`${this.act}/${edge}`,this.withValidate(payload,validateOnly),this.cfg.token,true);
  }
  async workflowLookup(edge:WorkflowEdge,name:string,diagnosticId?:string):Promise<Record<string,unknown>[]> {
    const fields=edge==='adsets'?'id,name,account_id,campaign_id,status,lifetime_budget,end_time,targeting,destination_type,optimization_goal'
      :edge==='ads'?'id,name,account_id,adset_id,status,creative{id}'
      :edge==='adcreatives'?'id,name,account_id,object_story_spec'
      :edge==='advideos'?'id,title,status,thumbnails{uri,is_preferred}' : 'hash,name,width,height';
    return (await this.getAll<Record<string,unknown>>(`${this.act}/${edge}`,{fields},5)).filter(x=>diagnosticId==='*'||(diagnosticId?String(edge==='adimages'?x.hash:x.id)===diagnosticId:
      (x.name??x.title)===name||edge==='adcreatives'&&typeof x.name==='string'&&x.name.startsWith(name+' ')&&/^\d{4}-\d{2}-\d{2}-[0-9a-f]{32}$/.test(x.name.slice(name.length+1))));
  }
  async workflowOptions(cityQuery?:string):Promise<{forms:Record<string,unknown>[];cities:Record<string,unknown>[];formsError?:string}> {
    if(cityQuery) {const result=await this.request<{data:Record<string,unknown>[]} >('GET','search',{type:'adgeolocation',q:cityQuery.slice(0,80),country_code:'SA',location_types:['city'],limit:20});return {forms:[],cities:result.data??[]};}
    try{return {forms:await this.getAll<Record<string,unknown>>(`${this.cfg.pageId}/leadgen_forms`,{fields:'id,name,status,page_id'},3),cities:[]};}
    catch(e){return {forms:[],cities:[],formsError:`Page lead forms cannot be read${e instanceof MetaApiError?` (Meta ${e.code}/${e.subcode??0})`:''}. Connect Page lead-form permissions before choosing an instant-form destination.`};}
  }
  // Every write accepts validateOnly → Meta's execution_options:["validate_only"]
  // so a "check" button can dry-run without creating anything or spending.

  async createCampaign(input: Record<string, unknown>, validateOnly = false): Promise<{ id: string }> {
    return this.request('POST', `${this.act}/campaigns`, this.withValidate(input, validateOnly));
  }

  async createAdSet(input: Record<string, unknown>, validateOnly = false): Promise<{ id: string }> {
    return this.request('POST', `${this.act}/adsets`, this.withValidate(input, validateOnly));
  }

  async createAdCreative(input: Record<string, unknown>): Promise<{ id: string }> {
    return this.request('POST', `${this.act}/adcreatives`, input);
  }

  async createAd(input: Record<string, unknown>, validateOnly = false): Promise<{ id: string }> {
    return this.request('POST', `${this.act}/ads`, this.withValidate(input, validateOnly));
  }

  // ----- Creative media (verified live 2026-09-10) ---------------------------
  // `adimages` accepts the bytes as base64 in the `bytes` form field — the
  // documented `url` parameter answers "(#3) Application does not have the
  // capability to make this API call" for our app, so we always download the
  // file ourselves and re-upload. `advideos` DOES accept a `file_url` (Meta
  // fetches it — a 1h signed Storage URL is enough), then processes the video
  // asynchronously; a creative can only reference it once `status.video_status`
  // is `ready` (a tiny clip took ~10s, a real reel can take minutes).

  /** Upload image bytes; returns the account-scoped image hash a creative uses. */
  async uploadImageBytes(bytes: Uint8Array, name: string): Promise<{ hash: string; width: number | null; height: number | null }> {
    const res = await this.request<{ images: Record<string, { hash: string; width?: number; height?: number }> }>(
      'POST', `${this.act}/adimages`, { bytes: base64Of(bytes), name },
    );
    const first = Object.values(res.images ?? {})[0];
    if (!first?.hash) throw new MetaApiError('adimages returned no hash', null, null, null, null, 200, res);
    return { hash: first.hash, width: first.width ?? null, height: first.height ?? null };
  }

  /** Start a video upload from a URL Meta can fetch; returns the video id. */
  async uploadVideoByUrl(fileUrl: string, name: string): Promise<{ id: string }> {
    return this.request('POST', `${this.act}/advideos`, { file_url: fileUrl, name });
  }

  /** Processing status + Meta's own generated thumbnails (the preferred one
   *  becomes the creative's `image_url`, so no thumbnail upload is needed). */
  async getVideoStatus(videoId: string): Promise<{ ready: boolean; status: string | null; thumbnailUrl: string | null }> {
    const res = await this.request<{
      status?: { video_status?: string };
      thumbnails?: { data?: Array<{ uri: string; is_preferred?: boolean }> };
    }>('GET', videoId, { fields: 'status,thumbnails{uri,is_preferred}' });
    const status = res.status?.video_status ?? null;
    const thumbs = res.thumbnails?.data ?? [];
    const preferred = thumbs.find((t) => t.is_preferred) ?? thumbs[0];
    return { ready: status === 'ready', status, thumbnailUrl: preferred?.uri ?? null };
  }

  /** One object as Meta has it now, with the fields a change is checked against. */
  async readNode(id: string, level: ManagedLevel): Promise<{ id: string; account_id?: string; name?: string; status?: string; effective_status?: string; campaign_id?: string; adset_id?: string; daily_budget?: string; lifetime_budget?: string; end_time?: string }> {
    const fields = level === 'ad' ? 'id,account_id,name,status,effective_status,campaign_id,adset_id' : 'id,account_id,name,status,effective_status,campaign_id,daily_budget,lifetime_budget,end_time';
    return this.request('GET', id, { fields });
  }

  /** One reviewed change to an existing object (src/lib/metaConnection/management.ts). */
  async manageNode(id: string, change: Record<string, unknown>): Promise<{ success?: boolean }> {
    return this.request('POST', id, change, this.cfg.token, false, true);
  }

  /** Update a node's mutable fields (status, budget, name…). id = node id. */
  async updateNode(id: string, input: Record<string, unknown>): Promise<{ success: boolean }> {
    return this.request('POST', id, input);
  }

  /** Set ACTIVE / PAUSED on any campaign/adset/ad node. */
  async setStatus(id: string, status: 'ACTIVE' | 'PAUSED'): Promise<{ success: boolean }> {
    return this.updateNode(id, { status });
  }

  /** Delete a node (campaign/adset/ad). Deleting a campaign cascades to its ad
   *  sets in Meta — used to roll back a partially-built push. */
  async deleteNode(id: string): Promise<{ success: boolean }> {
    const auth = await this.authParams();
    const qs = new URLSearchParams(auth);
    const res = await fetch(`${this.base}/${id.replace(/^\//, '')}?${qs.toString()}`, { method: 'DELETE' });
    const text = await res.text();
    let json: unknown = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* Graph returns {"success":true}; tolerate empty. */ }
    if (!res.ok || (json as { error?: unknown }).error) {
      const e = (json as { error?: Record<string, unknown> }).error ?? {};
      throw new MetaApiError(
        String(e.message ?? `Graph DELETE ${id} failed (${res.status})`),
        typeof e.code === 'number' ? e.code : null,
        typeof e.error_subcode === 'number' ? e.error_subcode : null,
        typeof e.type === 'string' ? e.type : null,
        typeof e.fbtrace_id === 'string' ? e.fbtrace_id : null,
        res.status,
        json,
      );
    }
    return { success: true };
  }

  private withValidate(input: Record<string, unknown>, validateOnly: boolean): Record<string, unknown> {
    return validateOnly ? { ...input, execution_options: ['validate_only'] } : input;
  }
}

/** Runtime-agnostic base64 (no `Buffer` on the Vercel Edge runtime). Chunked so
 *  a multi-MB image never builds one giant argument list for fromCharCode. */
export function base64Of(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}

// ----- Raw Graph response shapes (only the fields we request) ---------------

export interface MetaAdAccount {
  id: string;
  name: string;
  currency: string;
  account_status: number;
  timezone_name?: string;
  amount_spent?: string;
  business_name?: string;
}

/** Ad Account reference (read 2026-11-15): numeric strings, except the two status codes and the details object. */
export interface MetaAdAccountBilling {
  id?: string;
  currency?: string;
  amount_spent?: string;
  spend_cap?: string;
  balance?: string;
  account_status?: number;
  disable_reason?: number;
  funding_source?: string;
  funding_source_details?: { id?: string; type?: number; display_string?: string } & Record<string, unknown>;
}

export interface MetaCampaign {
  id: string;
  name: string;
  objective: string;
  status: string;
  effective_status?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  bid_strategy?: string;
  buying_type?: string;
  special_ad_categories?: string[];
  start_time?: string;
  stop_time?: string;
  created_time?: string;
  updated_time?: string;
}

export interface MetaAdSet {
  id: string;
  name: string;
  campaign_id: string;
  status: string;
  effective_status?: string;
  optimization_goal?: string;
  billing_event?: string;
  bid_strategy?: string;
  bid_amount?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  destination_type?: string;
  promoted_object?: Record<string, unknown>;
  targeting?: Record<string, unknown>;
  start_time?: string;
  end_time?: string;
  created_time?: string;
  updated_time?: string;
}

export interface MetaAd {
  id: string;
  name: string;
  adset_id: string;
  campaign_id: string;
  status: string;
  effective_status?: string;
  creative?: { id: string; name?: string; object_story_id?: string };
  created_time?: string;
  updated_time?: string;
}

export interface MetaSavedAudience {
  id: string;
  name: string;
  targeting?: Record<string, unknown>;
  approximate_count_lower_bound?: number;
  approximate_count_upper_bound?: number;
}

export type MetaInsightLevel = 'campaign' | 'adset' | 'ad';

export interface MetaInsightRow {
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  inline_link_clicks?: string;
  reach?: string;
  frequency?: string;
  actions?: Array<{ action_type: string; value: string }>;
  cost_per_action_type?: Array<{ action_type: string; value: string }>;
}

/** Pull lead count out of the insights `actions` array (leadgen + messaging). */
export function leadsFromActions(actions?: Array<{ action_type: string; value: string }>): number {
  if (!actions) return 0;
  const leadTypes = new Set([
    'lead',
    'leadgen_grouped',
    'onsite_conversion.lead_grouped',
    'onsite_conversion.messaging_conversation_started_7d',
    'offsite_conversion.fb_pixel_lead',
  ]);
  let n = 0;
  for (const a of actions) if (leadTypes.has(a.action_type)) n += Number(a.value) || 0;
  return n;
}
