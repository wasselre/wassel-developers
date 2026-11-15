// Meta option (b): the client's own card pays Meta (B23; owner decision 15 November 2026,
// docs/marketing/platforms/meta.md §9). Three reviewed switches, each off by default and each needing
// both the code switch below and its own environment variable:
//   overview       the server may read the chosen client-owned ad account's money and payment fields with
//                  one documented GET (`act_<id>?fields=…`), and /api/meta?view=billing answers;
//   payment dialog the browser may load Meta's JavaScript SDK, on a click only, and open
//                  FB.ui({ method: 'ads_payment' }) from the one origin registered in the Meta app;
//   client fee     (`metaClientFeeEnabled`) Wassel charges its ads_spend margin on the client's real spend.
//                  The owner has NOT decided whether Wassel charges this fee; it stays off until they do.
// Wassel never pays Meta here (option (a), Wassel's wallet paying Meta, stays off: config/ads-billing.json).
import { metaAds } from './deployment.js';

export interface MetaBillingCapability {
  overviewEnabled: boolean;
  paymentDialogEnabled: boolean;
  metaClientFeeEnabled: boolean;
}

export const metaBillingCapability: MetaBillingCapability = {
  overviewEnabled: false,
  paymentDialogEnabled: false,
  metaClientFeeEnabled: false,
};

export const META_BILLING_OVERVIEW_ENV = 'APP_META_BILLING_ENABLED';
export const META_CLIENT_FEE_ENV = 'APP_META_CLIENT_FEE_ENABLED';
/** Browser variables (public values only: never a secret). */
export const META_PAYMENT_DIALOG_ENV = 'VITE_META_PAYMENT_DIALOG_ENABLED';
export const META_PAYMENT_DIALOG_ORIGIN_ENV = 'VITE_META_PAYMENT_DIALOG_ORIGIN';
export const META_APP_ID_ENV = 'VITE_META_APP_ID';
export const META_JS_SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';

/**
 * The ad account fields read after the pop-up closes, from the Ad Account reference (read 2026-11-15).
 * `funding_source_details` needs the MANAGE task on that ad account; when Meta refuses it, the same GET is
 * repeated once without it (the second list), and the payment state is then "unknown".
 */
export const ACCOUNT_BILLING_FIELDS = 'currency,amount_spent,spend_cap,balance,account_status,disable_reason,funding_source,funding_source_details';
export const ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS = 'currency,amount_spent,spend_cap,balance,account_status,disable_reason,funding_source';

type Env = Record<string, string | undefined>;
const serverEnv = (): Env => (typeof process !== 'undefined' && process.env ? process.env : {});

export function metaBillingOverviewEnabled(env: Env = serverEnv(), config: MetaBillingCapability = metaBillingCapability): boolean {
  return config.overviewEnabled === true && env[META_BILLING_OVERVIEW_ENV] === 'true';
}

/** The fee on real spend. With this off nothing is charged and no wallet function is called. */
export function metaClientFeeEnabled(env: Env = serverEnv(), config: MetaBillingCapability = metaBillingCapability): boolean {
  return config.metaClientFeeEnabled === true && env[META_CLIENT_FEE_ENV] === 'true';
}

type Binding = Pick<typeof metaAds, 'graphVersion' | 'adAccountId' | 'writesEnabled'>;

/**
 * Server egress: exactly one documented GET on the bound ad account node, with one of the two reviewed field
 * lists and nothing else but `appsecret_proof`. Only while the overview switch is on.
 */
export function permitsMetaBillingRead(url: URL, method: string, env: Env = serverEnv(),
  config: MetaBillingCapability = metaBillingCapability, binding: Binding = metaAds): boolean {
  if (!metaBillingOverviewEnabled(env, config) || method !== 'GET' || !binding.adAccountId || binding.writesEnabled !== false) return false;
  if (url.origin !== 'https://graph.facebook.com' || url.username || url.password || url.hash) return false;
  if (url.pathname !== `/${binding.graphVersion}/act_${binding.adAccountId}`) return false;
  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length || keys.some(key => key !== 'fields' && key !== 'appsecret_proof')) return false;
  const fields = url.searchParams.get('fields');
  return fields === ACCOUNT_BILLING_FIELDS || fields === ACCOUNT_BILLING_FIELDS_WITHOUT_DETAILS;
}
