/**
 * Lane: the Ads section (Officer: Google Ads): Connections, Campaigns, Rules and Spend.
 *
 * ?connections=<n> shows the Connections page in one of the 21 card states of the lane's plan:
 *   1 loading · 2 the list failed · 3 a platform that is off, nothing stored · 4 off, accounts still stored · 5 nothing
 *   connected, may manage · 6 no permission (open it with &role=analyst) · 7 a pending row · 8 only old disconnected
 *   accounts · 9 connecting (press Connect: the sample never answers) · 10 all healthy · 11 one of several needs
 *   reconnecting · 12 a Meta sign-in whose ad accounts are missing · 13 needs reconnect · 14 Google's sign-in refused ·
 *   15 X Ads sign-in alone · 16 more than five accounts · 17 a Wassel-managed account · 18 old Google accounts that can
 *   come back · 19 disconnect refused because campaigns run · 20 delete stored data (confirm it; the sample answers with a code) ·
 *   21 just back from Meta, nothing chosen yet (open it with #/m/connections?connected=meta)
 */
import type { GoogleCampaignsView } from '@/lib/googleAds/client';
import type { Connection } from '@/lib/socialConnections';
import {
  HEALTH_DETAIL_CONSENT_EXPIRED, HEALTH_DETAIL_GOOGLE_NOT_LISTED, HEALTH_DETAIL_GOOGLE_READD, HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED,
} from '@/lib/socialConnections/healthDetails';
import type { GoogleAdsAccountOption, MetaAdAccountList, MetaAdAccountOption } from '@/pages/Marketing/connections/client';
import type { SpendStatementRow } from '@/pages/Marketing/spend/SpendPage';
import { day, json, ME, uuid, type Lane } from '../base';

const connection = (n: number, platform: Connection['platform'], account_kind: Connection['account_kind'], display_name: string, patch: Partial<Connection> = {}): Connection => ({
  id: uuid(1600 + n), platform, account_kind, external_id: `${7000 + n}`, display_name, scopes: [], token_expires_at: null, health: 'connected', health_detail: null, mode: 'client_owned',
  parent_external_id: null, connected_by: ME, last_checked_at: day(0, 8), created_at: day(-40), updated_at: day(0, 8), ...patch,
});
const meta = [
  connection(1, 'meta', 'business', 'Waha Homes'),
  connection(2, 'facebook', 'page', 'Waha Homes', { parent_external_id: '7001' }),
  connection(3, 'instagram', 'ig_account', 'waha.homes', { parent_external_id: '7002' }),
  connection(4, 'meta', 'ad_account', 'Waha Homes Ads', { parent_external_id: '7001' }),
];
const tiktok = connection(5, 'tiktok', 'profile', 'waha.homes');
const googleLogin = connection(6, 'google_ads', 'login', 'ads@example.test');
const googleCustomer = connection(7, 'google_ads', 'customer', 'Waha Homes 123-456-7890', { parent_external_id: '7006' });
const expired: Partial<Connection> = { health: 'needs_reconnect', health_detail: HEALTH_DETAIL_CONSENT_EXPIRED };
const revoked: Partial<Connection> = { health: 'revoked', updated_at: day(-3) };
const usual = [...meta, tiktok, googleLogin, googleCustomer];

const STATES: Record<string, Connection[]> = {
  '3': [], '4': [connection(8, 'linkedin', 'organization', 'Waha Homes'), connection(9, 'snapchat', 'ad_account', 'Waha Homes')], '5': [], '6': usual,
  '7': [connection(10, 'tiktok', 'profile', 'waha.homes', { health: 'pending' })], '8': [connection(5, 'tiktok', 'profile', 'waha.homes', revoked)], '9': [], '10': usual,
  '11': [meta[0]!, meta[1]!, connection(3, 'instagram', 'ig_account', 'waha.homes', { ...expired, parent_external_id: '7002' }), meta[3]!],
  '12': [meta[0]!, connection(4, 'meta', 'ad_account', 'Waha Homes Ads', { ...expired, parent_external_id: '7001' })],
  '13': [connection(5, 'tiktok', 'profile', 'waha.homes', expired), connection(1, 'meta', 'business', 'Waha Homes', { health: 'error', health_detail: 'Missing scopes: ads_management' })],
  '14': [connection(6, 'google_ads', 'login', 'ads@example.test', expired), googleCustomer],
  '15': [connection(11, 'x', 'login', '@waha_homes')],
  '16': [googleLogin, ...Array.from({ length: 8 }, (_, i) => connection(20 + i, 'google_ads', 'customer', `Waha branch ${i + 1} 200-300-40${String(i).padStart(2, '0')}`, { parent_external_id: '7006' }))],
  '17': [connection(12, 'meta', 'business', 'Wassel for Waha Homes', { mode: 'wassel_managed', connected_by: null })],
  '18': [googleLogin, connection(13, 'google_ads', 'customer', 'Old branch 300-400-5001', revoked), connection(14, 'google_ads', 'customer', 'Old branch 300-400-5002', { ...revoked, health_detail: HEALTH_DETAIL_GOOGLE_READD }),
    connection(15, 'google_ads', 'customer', 'Old branch 300-400-5003', { ...revoked, health_detail: HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED }), connection(16, 'google_ads', 'customer', 'Old branch 300-400-5004', { ...revoked, health_detail: HEALTH_DETAIL_GOOGLE_NOT_LISTED })],
  '19': usual, '20': usual, '21': usual,
};
const state = new URLSearchParams(window.location.search).get('connections') ?? '10';

const adAccount = (n: number, accountName: string, patch: Partial<MetaAdAccountOption> = {}): MetaAdAccountOption => ({
  id: uuid(1650 + n), businessName: 'Waha Homes', relation: 'owned', accountName, accountNumber: `10${n}4455`, currency: 'SAR', status: 'active', hasFundingSource: true, chosen: n === 1, chosenHealth: n === 1 ? 'connected' : null, loginHealth: 'connected', ...patch,
});
const running = [{ name: 'حملة إطلاق الواحة', state: 'active' as const }];
const metaChoices: MetaAdAccountList = {
  accounts: [adAccount(1, 'Waha Homes Ads'), adAccount(2, 'Waha Homes Brand', { hasFundingSource: false }), adAccount(3, 'Waha Homes 2024', { status: 'disabled' })],
  identities: [
    { id: meta[1]!.id, kind: 'page', name: 'Waha Homes', pageKey: 'p1', health: 'connected', chosen: true }, { id: meta[2]!.id, kind: 'ig_account', name: 'waha.homes', pageKey: 'p1', health: 'connected', chosen: true },
    { id: uuid(1660), kind: 'page', name: 'Waha Homes Riyadh', pageKey: 'p2', health: 'connected', chosen: false },
  ],
  blockers: [], managedPresent: false,
};
/** States 12 and 13: the choices say what their cards say, that Meta must be connected again. */
const choicesNow = (): MetaAdAccountList => state === '21' ? { ...metaChoices, accounts: metaChoices.accounts.map((a) => ({ ...a, chosen: false, chosenHealth: null })), identities: metaChoices.identities.map((i) => ({ ...i, chosen: false })) } : state === '12' ? { ...metaChoices, accounts: metaChoices.accounts.map((a) => a.chosen ? { ...a, chosenHealth: 'needs_reconnect' } : a) }
  : state === '13' ? { ...metaChoices, accounts: metaChoices.accounts.map((a) => ({ ...a, loginHealth: 'needs_reconnect', chosenHealth: a.chosen ? 'needs_reconnect' : null })), identities: metaChoices.identities.map((i) => ({ ...i, health: 'needs_reconnect' })) } : metaChoices;
const googleChoices: GoogleAdsAccountOption[] = [
  { id: googleCustomer.id, displayName: 'Waha Homes', customerId: '123-456-7890', manager: false, currency: 'SAR', readable: true, connected: true, chosen: true },
  { id: uuid(1671), displayName: 'Waha Homes Manager', customerId: '222-333-4444', manager: true, currency: 'SAR', readable: true, connected: true, chosen: false },
];
const googleCampaigns: GoogleCampaignsView = {
  customer: { id: googleCustomer.id, customer_id_dashed: '123-456-7890', display_name: 'Waha Homes', currency: 'SAR', connected: true },
  fee_notice: { route: 'google_ads', version: 'sample', fee_pct: 0, terms_url: 'https://example.com/terms', accepted: true, accepted_at: day(-20), accepted_by_name: 'Marketing lead' } as GoogleCampaignsView['fee_notice'],
  fee_notice_enabled: false, billing: null, payer: 'client', client_pays_enabled: false, outside_spend_events: [],
  campaigns: [{ external_id: '880001', campaign_id: uuid(30), name: 'بحث: شقق الواحة', status: 'PAUSED', lifetime_budget: 5000, ends_at: day(30), hold: null, google_cost: 4200, impressions: 61000, clicks: 1480 }],
};
const spend: SpendStatementRow[] = [
  { campaign_ref: 'CMP-7', platform: 'meta', external_campaign_id: '700001', platform_spend: '18400.00', fee: '1840.00', total: '20240.00', impressions: 412000, clicks: 5120 },
  { campaign_ref: 'CMP-8', platform: 'meta', external_campaign_id: '700002', platform_spend: '9000.00', fee: '900.00', total: '9900.00', impressions: 187000, clicks: 2310 },
  { campaign_ref: 'CMP-9', platform: 'google_ads', external_campaign_id: '880001', platform_spend: '4200.00', fee: '420.00', total: '4620.00', impressions: 61000, clicks: 1480 },
];
/** The company's own Meta account as /api/meta answers it: a payment method in place and two campaigns running. */
const billing = {
  state: 'ok', payment: 'has_payment_method', paymentLabel: 'VISA *4242', readAt: day(0, 8), feeOnSpend: false, spendReadAt: day(0, 8),
  account: { id: 'act_1234567890', currency: 'SAR', amountSpent: 84250.5, spendCap: null, balance: 25, accountStatus: 1, disableReason: null },
  campaigns: [{ metaId: '700001', name: 'حملة إطلاق الواحة', dailyBudget: null, lifetimeBudget: 20000, spend: 18400 }, { metaId: '700002', name: 'Waha launch', dailyBudget: 150, lifetimeBudget: null, spend: 9000 }],
};
const googleMonth = [{ customer_id: '1234567890', month: day(0).slice(0, 7), google_spend: '4200.00', impressions: 61000, clicks: 1480, currency: 'SAR' }];

export const ads: Lane = {
  name: 'ads',
  answer: ({ path, method, query }) => {
    switch (path) {
      case '/rest/v1/rpc/app_social_connections_list': return state === '1' ? 'never' : state === '2' ? json(500, { message: 'sample failure' }) : json(200, STATES[state] ?? usual);
      case '/rest/v1/rpc/app_ad_spend_statement': return json(200, spend);
      case '/rest/v1/rpc/app_google_ads_insights': return json(200, googleMonth);
      case '/api/meta': return method === 'GET' && query.get('view') === 'billing' ? json(200, billing) : null;
      case '/api/connect/ad-accounts': return method === 'GET' ? json(200, choicesNow()) : null;
      case '/api/connect/google-ads-account': return method === 'GET' ? json(200, { accounts: state === '14' ? googleChoices.map((a) => ({ ...a, connected: false })) : googleChoices }) : null;
      case '/api/connect/start': return state === '9' ? 'never' : json(503, { code: 'not_configured' });
      case '/api/connect/disconnect': return state === '19' ? json(409, { code: 'campaigns_active', campaigns: running }) : null;
      case '/api/connect/erase': return state === '20' ? json(200, { code: 'SAMPLE-ERASE-1' }) : null;
      case '/api/google-ads': if (query.get('view') === 'protection') return json(200, { enabled: false, accounts: [] });
        return method === 'GET' ? json(200, googleCampaigns) : null;
      default: return null;
    }
  },
};
