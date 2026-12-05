// Provider contracts: docs/marketing/platforms/meta.md (section 7), tiktok.md
// (section 3.3), snapchat.md (section 3.4), google-ads.md (section 4),
// linkedin.md (section 6.1), and x.md (advertising API specification gaps).
// Planning reads no credentials and performs no provider calls or registry writes.

export const ADS_ACCOUNT_PLATFORMS = ['meta', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'];
export const OWNER_APPROVAL_MESSAGE = 'owner approval required: Phase 0 approvals not in place';
export const REGISTRY_COLUMNS = 'id,platform,account_kind,external_id,display_name,parent_external_id,mode,health,token_expires_at';

export const PARENT_ENV = {
  meta: 'META_PARENT_BUSINESS_ID',
  tiktok: 'TIKTOK_BUSINESS_CENTER_ID',
  snapchat: 'SNAPCHAT_ORGANIZATION_ID',
  google_ads: 'GOOGLE_ADS_MANAGER_CUSTOMER_ID',
  linkedin: 'LINKEDIN_ORGANIZATION_ID',
  x: 'X_ADS_ACCOUNT_PARENT_ID',
};

export const TOKEN_ENV = {
  meta: 'META_PARENT_SYSTEM_USER_TOKEN',
  tiktok: 'TIKTOK_ADS_ACCESS_TOKEN',
  snapchat: 'SNAPCHAT_ADS_ACCESS_TOKEN',
  google_ads: 'GOOGLE_ADS_ACCESS_TOKEN',
  linkedin: 'LINKEDIN_ADS_ACCESS_TOKEN',
  x: 'X_ADS_ACCESS_TOKEN',
};

const SPECIFICATIONS = {
  meta: 'docs/marketing/platforms/meta.md#7-business-management--2-tier-bm',
  tiktok: 'docs/marketing/platforms/tiktok.md#33-business-center-create-an-ad-account',
  snapchat: 'docs/marketing/platforms/snapchat.md#34-ad-accounts-can-they-be-created-by-api',
  google_ads: 'docs/marketing/platforms/google-ads.md#4-customerservicecreatecustomerclient',
  linkedin: 'docs/marketing/platforms/linkedin.md#61-ad-accounts',
  x: 'docs/marketing/platforms/x.md',
};

export function isAdsAccountPlatform(value) {
  return typeof value === 'string' && ADS_ACCOUNT_PLATFORMS.includes(value);
}

export function assertAdsAccountPlatform(value) {
  if (!isAdsAccountPlatform(value)) throw new Error(`Unsupported ads platform: ${String(value)}`);
  return value;
}

function operation(key, object, method, path, fields, specification) {
  return { key, object, method, path, fields, specification };
}

function metaOperations(parentEnv) {
  return [
    operation('meta.child_business', 'child_business', 'POST', `/{${parentEnv}}/owned_businesses`, ['name', 'shared_page_id', 'page_permitted_tasks', 'timezone_id', 'child_business_external_id'], SPECIFICATIONS.meta),
    operation('meta.system_user', 'system_user', 'POST', '/{child_business_id}/system_users', ['name', 'role'], SPECIFICATIONS.meta),
    operation('meta.application', 'system_user_application', 'POST', '/{system_user_id}/applications', ['business_app'], SPECIFICATIONS.meta),
    operation('meta.ad_account', 'ad_account', 'POST', '/{child_business_id}/adaccount', ['name', 'currency', 'timezone_id', 'end_advertiser', 'media_agency', 'partner'], SPECIFICATIONS.meta),
    operation('meta.assignment', 'system_user_assignment', 'POST', '/act_{ad_account_id}/assigned_users', ['user', 'tasks', 'business'], SPECIFICATIONS.meta),
    operation('meta.system_user_token', 'system_user_token', 'POST', '/{system_user_id}/access_tokens', ['business_app', 'scope', 'appsecret_proof', 'set_token_expires_in_60_days'], SPECIFICATIONS.meta),
  ];
}

function providerOperation(platform, parentEnv) {
  if (platform === 'meta') throw new Error('Meta has a multi-step plan.');
  if (platform === 'tiktok') {
    return [operation('tiktok.ad_account', 'business_center_advertiser', 'POST', '/open_api/v1.3/bc/advertiser/create/', ['bc_id', 'advertiser_info.name', 'advertiser_info.currency', 'advertiser_info.timezone', 'customer_info.company', 'customer_info.industry_id (from /bc/industry/get/, is_selectable)', 'customer_info.registered_area', 'qualification_info (AGENCY / SELF_SERVICE_AGENCY only)'], SPECIFICATIONS.tiktok)];
  }
  if (platform === 'snapchat') {
    return [operation('snapchat.ad_account', 'organization_ad_account', 'POST', `/v1/organizations/{${parentEnv}}/adaccounts`, ['adaccounts[].name', 'adaccounts[].type', 'adaccounts[].organization_id', 'adaccounts[].funding_source_ids (existing IDs)', 'adaccounts[].currency', 'adaccounts[].billing_type', 'adaccounts[].timezone', 'adaccounts[].advertiser', 'adaccounts[].regulations.restricted_delivery_signals'], SPECIFICATIONS.snapchat)];
  }
  if (platform === 'google_ads') {
    return [operation('google_ads.customer_client', 'customer_client', 'POST', `/v26/customers/{${parentEnv}}:createCustomerClient`, ['customerClient.descriptiveName', 'customerClient.currencyCode', 'customerClient.timeZone'], SPECIFICATIONS.google_ads)];
  }
  if (platform === 'linkedin') {
    return [operation('linkedin.ad_account', 'ad_account', 'POST', '/rest/adAccounts', ['currency', 'name', 'reference', 'type', 'response header: x-restli-id'], SPECIFICATIONS.linkedin)];
  }
  // SPEC GAP: X's production ad-account creation endpoint is not documented.
  return [operation('x.ad_account', 'ad_account', 'UNAVAILABLE', null, [], SPECIFICATIONS.x)];
}

function rowSummary(row) {
  return { id: String(row.id), kind: row.account_kind, externalId: String(row.external_id) };
}

function safeRows(rows, platform) {
  if (!Array.isArray(rows)) throw new Error('The connections registry returned an invalid result.');
  return rows.filter(row => row?.platform === platform && row?.mode === 'wassel_managed').map(row => {
    if (typeof row.id !== 'string' || !row.id || typeof row.account_kind !== 'string'
      || typeof row.external_id !== 'string' || !row.external_id.trim()) {
      throw new Error(`The ${platform} managed registry is incomplete.`);
    }
    return row;
  });
}

function one(rows, kind, platform) {
  const matches = rows.filter(row => row.account_kind === kind);
  if (matches.length > 1) throw new Error(`The ${platform} managed ${kind} registry is ambiguous.`);
  return matches[0] ?? null;
}

function registryWrite(platform, kind, externalId, parent, tokenEnv) {
  return {
    action: 'upsert', platform, kind, externalId, parent,
    mode: 'wassel_managed',
    tokenSource: platform === 'meta'
      ? 'Generated system-user token; service-only Vault write'
      : `Provider token from ${tokenEnv}; service-only Vault write`,
  };
}

function basePlan(slug, platform, action, execute = false) {
  return {
    version: 1,
    company: slug,
    platform,
    action,
    mode: 'dry-run',
    execute,
    providerOperations: [],
    registryWrites: [],
    existing: [],
    requirements: [],
    specification: SPECIFICATIONS[platform],
    summary: '',
  };
}

export function planAdsAccount({ slug, platform, rows, env = {} }) {
  assertAdsAccountPlatform(platform);
  if (typeof slug !== 'string' || !slug.trim()) throw new Error('A company is required.');
  const managed = safeRows(rows, platform);
  const plan = basePlan(slug.trim(), platform, 'plan');
  plan.existing = managed.map(rowSummary);
  const parentEnv = PARENT_ENV[platform];
  if (platform === 'meta') {
    const business = one(managed, 'business', platform);
    const account = one(managed, 'ad_account', platform);
    if (business && account) {
      if (account.parent_external_id !== business.external_id) throw new Error('The Meta managed business and ad account are not linked.');
      plan.summary = 'Meta child business and ad account are already recorded; no operations or writes are needed.';
      return plan;
    }
    if (!business && account) throw new Error('The Meta managed ad account has no recorded business.');
    plan.providerOperations = metaOperations(parentEnv).filter(item => !business || item.key !== 'meta.child_business');
    plan.requirements = [parentEnv, 'META_PARENT_USER_TOKEN', 'META_SHARED_PAGE_ID', 'META_ADS_TIMEZONE_ID', 'META_ADS_CURRENCY', 'META_GRAPH_VERSION', TOKEN_ENV.meta, 'META_APP_ID', 'META_APP_SECRET'];
    if (business) {
      plan.registryWrites = [registryWrite(platform, 'ad_account', 'provider result: act_<id>', business.external_id, TOKEN_ENV.meta)];
    } else {
      plan.registryWrites = [
        registryWrite(platform, 'business', 'provider result: child_business_id', null, TOKEN_ENV.meta),
        registryWrite(platform, 'ad_account', 'provider result: act_<id>', 'provider result: child_business_id', TOKEN_ENV.meta),
      ];
    }
  } else {
    const kind = platform === 'google_ads' ? 'customer' : 'ad_account';
    if (one(managed, kind, platform)) {
      plan.summary = `${platform} ${kind} is already recorded; no operations or writes are needed.`;
      return plan;
    }
    plan.providerOperations = providerOperation(platform, parentEnv);
    plan.requirements = platform === 'x'
      ? ['A documented production ad-account creation endpoint and owner-approved OAuth 1.0a credentials']
      : [parentEnv, TOKEN_ENV[platform]];
    if (platform === 'snapchat') plan.requirements.push('SNAPCHAT_FUNDING_SOURCE_IDS', 'SNAPCHAT_ADS_CURRENCY (SAR is not a documented account currency)', 'SNAPCHAT_ADS_TIMEZONE');
    if (platform === 'tiktok') plan.requirements.push('TIKTOK_BUSINESS_CENTER_TYPE', 'TIKTOK_ADS_CURRENCY', 'TIKTOK_ADS_TIMEZONE', 'TIKTOK_CUSTOMER_INDUSTRY_ID (a selectable ID from /bc/industry/get/)', 'TIKTOK_REGISTERED_AREA', 'TIKTOK_COMPANY_WEBSITE for agency qualification');
    if (platform === 'google_ads') plan.requirements.push('GOOGLE_ADS_CURRENCY', 'GOOGLE_ADS_TIMEZONE');
    if (platform === 'linkedin') plan.requirements.push('LINKEDIN_ADS_CURRENCY', 'LINKEDIN_API_VERSION');
    plan.registryWrites = [registryWrite(platform, kind, platform === 'google_ads' ? 'provider result: customers/<id>' : 'provider result: ad_account_id', `environment: ${parentEnv}`, TOKEN_ENV[platform])];
  }
  plan.summary = `${plan.providerOperations.length} provider operation(s) and ${plan.registryWrites.length} registry write(s) planned; nothing was sent or written.`;
  return plan;
}

export function planAdsAccountRemoval({ slug, platform, rows }) {
  assertAdsAccountPlatform(platform);
  const managed = safeRows(rows, platform);
  const plan = basePlan(slug, platform, 'remove');
  plan.existing = managed.map(rowSummary);
  if (platform === 'meta') {
    const business = one(managed, 'business', platform);
    const account = one(managed, 'ad_account', platform);
    if (business && account) {
      plan.providerOperations.push(operation('meta.remove_assignment', 'system_user_assignment', 'DELETE', `/act_${account.external_id}/assigned_users?user=<system_user_id>`, ['user'], SPECIFICATIONS.meta));
      plan.providerOperations.push(operation('meta.detach_business', 'child_business', 'DELETE', `/{${PARENT_ENV.meta}}/owned_businesses?client_id=${business.external_id}`, ['client_id'], SPECIFICATIONS.meta));
    } else if (business || account) {
      throw new Error('The Meta managed registry is incomplete; review offboarding manually.');
    }
  } else {
    for (const row of managed) {
      plan.providerOperations.push({ key: `${platform}.offboard.${row.account_kind}`, object: row.account_kind, externalId: row.external_id, method: 'REVIEW', path: null, specification: SPECIFICATIONS[platform], detail: 'Provider-supported offboarding must be reviewed; no delete endpoint is assumed.' });
    }
  }
  plan.registryWrites = managed.map(row => ({ action: 'disconnect', id: row.id, platform, kind: row.account_kind, externalId: row.external_id }));
  plan.summary = `${plan.providerOperations.length} provider offboarding operation(s) and ${plan.registryWrites.length} registry disconnect(s) planned; nothing was sent or written. Removal is plan-only.`;
  return plan;
}

export async function readAdsRegistry(client, platform) {
  assertAdsAccountPlatform(platform);
  const { data, error } = await client.from('app_social_connections').select(REGISTRY_COLUMNS)
    .eq('platform', platform).eq('mode', 'wassel_managed');
  if (error) throw new Error(`Could not read the ${platform} connections registry.`);
  return data ?? [];
}

export async function createAdsAccountPlan({ client, slug, platform, action = 'plan', env = {} }) {
  const rows = await readAdsRegistry(client, platform);
  return action === 'plan' ? planAdsAccount({ slug, platform, rows, env }) : planAdsAccountRemoval({ slug, platform, rows });
}

export function assertAdsAccountsExecution(env = {}) {
  if (env.ADS_ACCOUNTS_EXECUTE !== 'yes') throw new Error('ADS_ACCOUNTS_EXECUTE=yes is required to request execution.');
  throw new Error(OWNER_APPROVAL_MESSAGE);
}

export function formatAdsAccountPlan(plan) {
  return JSON.stringify(plan, null, 2);
}

// The request builder is pure data. Every provider call and Vault write remains
// behind the owner-approval refusal in executeAdsAccountPlan below.
export function approvedProviderRequest({ platform, path, token, body, headers = {} }) {
  assertAdsAccountPlatform(platform);
  if (platform === 'x') throw new Error('SPEC GAP: X production ad-account creation is not documented.');
  if (typeof token !== 'string' || !token) throw new Error('A provider token is required.');
  if (platform === 'meta') return { method: 'POST', origin: 'https://graph.facebook.com', path, form: body, headers: { Authorization: `Bearer ${token}` } };
  if (platform === 'tiktok') return { method: 'POST', origin: 'https://business-api.tiktok.com', path, body, headers: { 'Access-Token': token, 'Content-Type': 'application/json', ...headers } };
  if (platform === 'snapchat') return { method: 'POST', origin: 'https://adsapi.snapchat.com', path, body, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers } };
  if (platform === 'google_ads') return { method: 'POST', origin: 'https://googleads.googleapis.com', path, body, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers } };
  return { method: 'POST', origin: 'https://api.linkedin.com', path, body, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'LinkedIn-Version': headers['LinkedIn-Version'], 'X-Restli-Protocol-Version': '2.0.0' } };
}

function requiredEnvironment(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required for the approved provider request.`);
  return value;
}

function providerId(value, label) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) {
    throw new Error(`${label} returned no account ID. Reconcile the provider before any retry; never create twice.`);
  }
  return String(value).trim();
}

async function providerPost(platform, path, token, body, fetchImpl, headers = {}) {
  const request = approvedProviderRequest({ platform, path, token, body, headers });
  const init = { method: 'POST', headers: request.headers, redirect: 'manual', signal: AbortSignal.timeout(15000) };
  if (request.form) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(request.form)) {
      if (value !== undefined && value !== null) form.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    init.body = form;
  } else {
    init.body = JSON.stringify(request.body);
  }
  const response = await fetchImpl(`${request.origin}${request.path}`, init);
  if (platform === 'linkedin') {
    if (!response.ok) throw new Error('LinkedIn account creation failed; reconcile before any retry.');
    return { data: null, id: providerId(response.headers.get('x-restli-id'), 'LinkedIn') };
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || (platform === 'tiktok' && data.error && data.error.code !== 'ok')) {
    throw new Error(`${platform} account creation failed or returned an unclear response; reconcile before any retry.`);
  }
  return { data, id: null };
}

async function metaProof(token, secret) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, bytes.encode(token));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function writeVaultConnection(client, { platform, kind, externalId, parent, token, expiresAt = null, scopes }) {
  const { error } = await client.rpc('app_social_connection_upsert', {
    p_platform: platform, p_kind: kind, p_external_id: externalId,
    p_display_name: `Wassel managed ${platform} ${kind}`, p_scopes: scopes,
    p_token: token, p_expires_at: expiresAt, p_parent: parent,
    p_mode: 'wassel_managed', p_connected_by: null,
  });
  if (error) throw new Error('The provider object was created but its registry write failed. Reconcile it before any retry; never create twice.');
}

function optionalExpiry(env) {
  const value = env.ADS_PROVIDER_TOKEN_EXPIRES_AT?.trim();
  if (!value) return null;
  if (!Number.isFinite(Date.parse(value))) throw new Error('ADS_PROVIDER_TOKEN_EXPIRES_AT must be an ISO timestamp.');
  return new Date(value).toISOString();
}

async function executeApprovedMeta(plan, client, env, fetchImpl) {
  const parent = requiredEnvironment(env, PARENT_ENV.meta);
  const userToken = requiredEnvironment(env, 'META_PARENT_USER_TOKEN');
  const adminToken = requiredEnvironment(env, TOKEN_ENV.meta);
  const page = requiredEnvironment(env, 'META_SHARED_PAGE_ID');
  const appId = requiredEnvironment(env, 'META_APP_ID');
  const appSecret = requiredEnvironment(env, 'META_APP_SECRET');
  const graphVersion = requiredEnvironment(env, 'META_GRAPH_VERSION');
  const currency = requiredEnvironment(env, 'META_ADS_CURRENCY');
  const timezoneId = Number(requiredEnvironment(env, 'META_ADS_TIMEZONE_ID'));
  if (!/^\d+$/.test(parent) || !/^\d+$/.test(page) || !/^v\d+\.\d+$/.test(graphVersion)
    || !Number.isInteger(timezoneId) || timezoneId < 0 || timezoneId > 592) {
    throw new Error('Meta parent, Page, Graph version or timezone binding is invalid.');
  }
  const name = plan.company.replace(/[^A-Za-z0-9 ]+/g, ' ').trim() || 'Wassel company';
  const child = await providerPost('meta', `/${graphVersion}/${parent}/owned_businesses`, userToken, {
    name, shared_page_id: page, page_permitted_tasks: ['ADVERTISE', 'ANALYZE'],
    timezone_id: timezoneId, child_business_external_id: plan.company,
  }, fetchImpl);
  const businessId = providerId(child.data.id, 'Meta child business');
  if (!/^\d+$/.test(businessId)) throw new Error('Meta returned an invalid child-business ID.');
  const user = await providerPost('meta', `/${graphVersion}/${businessId}/system_users`, adminToken,
    { name: 'Wassel advertising', role: 'EMPLOYEE' }, fetchImpl);
  const systemUserId = providerId(user.data.id, 'Meta system user');
  await providerPost('meta', `/${graphVersion}/${systemUserId}/applications`, adminToken, { business_app: appId }, fetchImpl);
  const account = await providerPost('meta', `/${graphVersion}/${businessId}/adaccount`, adminToken, {
    name: `${name} advertising`, currency, timezone_id: timezoneId,
    end_advertiser: 'NONE', media_agency: 'NONE', partner: 'NONE',
  }, fetchImpl);
  const accountId = providerId(account.data.id, 'Meta ad account');
  if (!/^act_\d+$/.test(accountId)) throw new Error('Meta returned an invalid ad-account ID.');
  await providerPost('meta', `/${graphVersion}/${accountId}/assigned_users`, adminToken, {
    user: systemUserId, tasks: ['MANAGE', 'ADVERTISE', 'ANALYZE'], business: businessId,
  }, fetchImpl);
  const proof = await metaProof(adminToken, appSecret);
  const generated = await providerPost('meta', `/${graphVersion}/${systemUserId}/access_tokens`, adminToken, {
    business_app: appId,
    scope: 'ads_management,business_management,pages_read_engagement,pages_show_list',
    appsecret_proof: proof, set_token_expires_in_60_days: 'true',
  }, fetchImpl);
  const token = providerId(generated.data.access_token, 'Meta system-user token');
  const expiresAt = new Date(Date.now() + 60 * 24 * 3600_000).toISOString();
  const scopes = ['ads_management', 'business_management', 'pages_read_engagement', 'pages_show_list'];
  await writeVaultConnection(client, { platform: 'meta', kind: 'business', externalId: businessId, parent: null, token, expiresAt, scopes });
  await writeVaultConnection(client, { platform: 'meta', kind: 'ad_account', externalId: accountId, parent: businessId, token, expiresAt, scopes });
  return { company: plan.company, platform: 'meta', executed: true, externalIds: { businessId, systemUserId, accountId } };
}

async function executeApprovedSingleAccount(plan, client, env, fetchImpl) {
  const platform = plan.platform;
  if (platform === 'x') throw new Error('SPEC GAP: X production ad-account creation is not documented.');
  const token = requiredEnvironment(env, TOKEN_ENV[platform]);
  const parent = requiredEnvironment(env, PARENT_ENV[platform]);
  let result;
  let externalId;
  if (platform === 'tiktok') {
    const type = requiredEnvironment(env, 'TIKTOK_BUSINESS_CENTER_TYPE');
    if (!['AGENCY', 'SELF_SERVICE_AGENCY', 'DIRECT'].includes(type)) throw new Error('TIKTOK_BUSINESS_CENTER_TYPE is invalid.');
    // TikTok retires the numeric customer_info.industry on 1 Feb 2027; industry_id (a string from /bc/industry/get/) replaces it.
    const industryId = requiredEnvironment(env, 'TIKTOK_CUSTOMER_INDUSTRY_ID');
    if (!/^d{1,32}$/.test(industryId)) throw new Error('TIKTOK_CUSTOMER_INDUSTRY_ID must be a selectable industry ID from /bc/industry/get/.');
    const body = {
      bc_id: parent,
      advertiser_info: {
        name: plan.company, currency: requiredEnvironment(env, 'TIKTOK_ADS_CURRENCY'),
        timezone: requiredEnvironment(env, 'TIKTOK_ADS_TIMEZONE'),
      },
      customer_info: {
        company: plan.company, industry_id: industryId,
        registered_area: requiredEnvironment(env, 'TIKTOK_REGISTERED_AREA'),
      },
    };
    if (type !== 'DIRECT') body.qualification_info = { promotion_link: requiredEnvironment(env, 'TIKTOK_COMPANY_WEBSITE') };
    result = await providerPost(platform, '/open_api/v1.3/bc/advertiser/create/', token, body, fetchImpl);
    externalId = providerId(result.data.data?.advertiser_id, 'TikTok advertiser');
  } else if (platform === 'snapchat') {
    const currency = requiredEnvironment(env, 'SNAPCHAT_ADS_CURRENCY');
    if (!['AUD', 'DKK', 'CAD', 'EUR', 'GBP', 'NOK', 'SEK', 'USD'].includes(currency)) {
      throw new Error('SNAPCHAT_ADS_CURRENCY must be a documented account currency; SAR is not documented.');
    }
    const fundingSourceIds = requiredEnvironment(env, 'SNAPCHAT_FUNDING_SOURCE_IDS').split(',').map(id => id.trim()).filter(Boolean);
    if (!fundingSourceIds.length) throw new Error('At least one existing Snapchat funding-source ID is required.');
    result = await providerPost(platform, `/v1/organizations/${encodeURIComponent(parent)}/adaccounts`, token, {
      adaccounts: [{
        name: plan.company, type: 'PARTNER', organization_id: parent,
        funding_source_ids: fundingSourceIds, currency, billing_type: 'REVOLVING',
        timezone: requiredEnvironment(env, 'SNAPCHAT_ADS_TIMEZONE'), advertiser: plan.company,
        regulations: { restricted_delivery_signals: true },
      }],
    }, fetchImpl);
    externalId = providerId(result.data.adaccounts?.[0]?.adaccount?.id, 'Snapchat ad account');
  } else if (platform === 'google_ads') {
    if (!/^\d+$/.test(parent)) throw new Error('GOOGLE_ADS_MANAGER_CUSTOMER_ID must be numeric.');
    result = await providerPost(platform, `/v26/customers/${parent}:createCustomerClient`, token, {
      customerClient: {
        descriptiveName: plan.company, currencyCode: requiredEnvironment(env, 'GOOGLE_ADS_CURRENCY'),
        timeZone: requiredEnvironment(env, 'GOOGLE_ADS_TIMEZONE'),
      },
    }, fetchImpl, { 'login-customer-id': parent });
    const resource = providerId(result.data.resourceName ?? result.data.resource_name, 'Google Ads customer');
    const match = resource.match(/^customers\/(\d+)$/);
    if (!match) throw new Error('Google Ads returned an invalid customer resource name.');
    externalId = match[1];
  } else {
    const version = requiredEnvironment(env, 'LINKEDIN_API_VERSION');
    if (!/^\d{6}$/.test(version) || !/^\d+$/.test(parent)) throw new Error('LinkedIn organization or API version is invalid.');
    result = await providerPost(platform, '/rest/adAccounts', token, {
      currency: requiredEnvironment(env, 'LINKEDIN_ADS_CURRENCY'), name: plan.company,
      notifiedOnCampaignOptimization: true, notifiedOnCreativeApproval: true,
      notifiedOnCreativeRejection: true, reference: `urn:li:organization:${parent}`, type: 'BUSINESS',
    }, fetchImpl, { 'LinkedIn-Version': version });
    externalId = result.id;
  }
  await writeVaultConnection(client, {
    platform, kind: platform === 'google_ads' ? 'customer' : 'ad_account', externalId,
    parent, token, expiresAt: optionalExpiry(env), scopes: ['advertising'],
  });
  return { company: plan.company, platform, executed: true, externalIds: { accountId: externalId } };
}

async function executeApprovedPlan(plan, client, env, fetchImpl) {
  if (plan.action !== 'plan') throw new Error('Removal is plan-only.');
  if (!plan.providerOperations.length) return [];
  if (plan.existing.length) throw new Error('Partial provisioning requires manual reconciliation; never create twice.');
  return [plan.platform === 'meta'
    ? await executeApprovedMeta(plan, client, env, fetchImpl)
    : await executeApprovedSingleAccount(plan, client, env, fetchImpl)];
}

/** The first statement is the permanent Phase 0 gate, before prepare, secrets, or fetch. */
export async function executeAdsAccountPlan({ env = {}, prepare, fetchImpl = globalThis.fetch.bind(globalThis) }) {
  assertAdsAccountsExecution(env);
  const { client, plans } = await prepare();
  const results = [];
  for (const plan of plans) results.push(...await executeApprovedPlan(plan, client, env, fetchImpl));
  return results;
}
