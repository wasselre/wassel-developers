// What /api/meta?view=billing answers, and how a client-owned Meta ad account's payment state is read
// (B23; docs/marketing/platforms/meta.md §9). Shared by the server and the browser: no secrets, no I/O.

export type PaymentState = 'has_payment_method' | 'none' | 'unknown';
/** Why the state is "unknown", so the screen can say what to do. */
export type PaymentNote = 'manage_task_missing' | 'account_closed' | 'unreadable';

export interface MetaBillingAccount {
  /** `act_<digits>` */
  id: string;
  /** ISO 4217, from the account. */
  currency: string;
  /** In the account currency's major unit; null when Meta did not send it. */
  amountSpent: number | null;
  /** Null when Meta sent 0 ("no spending cap") or nothing. */
  spendCap: number | null;
  /** "Bill amount due for this Ad Account." */
  balance: number | null;
  accountStatus: number | null;
  /** Ad Account `disable_reason` (0 NONE … 15), only meaningful while the account is disabled. */
  disableReason: number | null;
}

export interface MetaBillingCampaign {
  metaId: string;
  name: string;
  /** Major units of the account currency; null when the budget sits on the ad sets. */
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  /** Spend since the campaign started, from Wassel's last Insights import; null before the first import. */
  spend: number | null;
}

export type MetaBillingOverview =
  | { state: 'off' }
  | { state: 'not_client_owned' }
  | { state: 'choice_required'; need: 'ad_account' | 'page_and_instagram' }
  | { state: 'unavailable'; reason: 'reconnect' | 'meta' }
  | {
    state: 'ok';
    account: MetaBillingAccount;
    payment: PaymentState;
    paymentNote?: PaymentNote;
    /** A short description Meta gives of the payment method, if any (never a card number Wassel keeps). */
    paymentLabel?: string;
    campaigns: MetaBillingCampaign[];
    /** Server time of the read from Meta, ISO. */
    readAt: string;
    /** When Wassel last imported the campaigns' spend, ISO; null before the first import. */
    spendReadAt: string | null;
    /** Whether Wassel charges its fee on this account's real spend (`metaClientFeeEnabled`). */
    feeOnSpend: boolean;
    /** The Meta login this account came through, and who connected it, for the MANAGE message. */
    connection?: { name: string; connectedBy?: { ar: string; en: string } };
  };

/** The raw Graph shape this reads (Ad Account reference, read 2026-11-15). */
export interface FundingFields {
  account_status?: unknown;
  funding_source?: unknown;
  funding_source_details?: unknown;
}

/** account_status values for which Meta says `funding_source` is not available ("if the account is disabled"). */
const NOT_OPEN = new Set([2, 100, 101]);
const PAYMENT_ID = /^[1-9]\d{0,30}$/;

function detailsSet(details: unknown): boolean {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return false;
  const { id, type } = details as { id?: unknown; type?: unknown };
  // TYPE 0 is UNSET in the reference's FundingSourceDetails enum.
  if (typeof type === 'number') return type !== 0;
  return typeof id === 'string' && PAYMENT_ID.test(id);
}

/**
 * Meta's 2018 guide for the dialog: if `funding_source` and `funding_source_details` are not present, no payment
 * method was added. So "none" is said only when Meta answered with the details read and neither is there; a
 * disabled or closing account, a read without the details (no MANAGE task) or an odd answer is "unknown".
 */
export function paymentStateOf(account: FundingFields | null | undefined, detailsRead: boolean): { payment: PaymentState; note?: PaymentNote } {
  if (!account || typeof account !== 'object' || typeof account.account_status !== 'number') return { payment: 'unknown', note: 'unreadable' };
  const source = typeof account.funding_source === 'string' && PAYMENT_ID.test(account.funding_source);
  if (source || detailsSet(account.funding_source_details)) return { payment: 'has_payment_method' };
  if (NOT_OPEN.has(account.account_status)) return { payment: 'unknown', note: 'account_closed' };
  if (!detailsRead) return { payment: 'unknown', note: 'manage_task_missing' };
  return { payment: 'none' };
}

/** Currencies Meta lists with offset 1 (docs/marketing/platforms/meta.md §6.1); every other one is offset 100. */
const NO_MINOR_UNITS = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);

/** An account money field (numeric string in the currency's offset units) in the major unit. */
export function accountMoney(value: unknown, currency: string): number | null {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return amount / (NO_MINOR_UNITS.has(currency) ? 1 : 100);
}

/** account_status values for which Meta could not take a payment: unsettled, pending settlement, grace period. */
export const UNPAID_STATUSES: ReadonlySet<number> = new Set([3, 8, 9]);
/** Disabled, closing or closed. */
export const CLOSED_STATUSES: ReadonlySet<number> = NOT_OPEN;

/**
 * Meta's Billing & payments page for one ad account, opened in a new tab when the pop-up cannot be used.
 * The path comes from vendor help pages, not Meta's developer docs (NOT CONFIRMED; meta.md §9.5).
 */
export function metaBillingPageUrl(adAccountId: string): string | null {
  const digits = /^act_(\d{1,30})$/.exec(adAccountId)?.[1];
  return digits ? `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${digits}` : null;
}
