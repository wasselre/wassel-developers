// Wassel's fee on ad spend, as the spend screens show it (owner, 16 Nov: "No fee for now").
// The fee is the price list's active `ads_spend` margin (`app_private.ads_margin_factor()` - 1, read as a
// percentage by `app_private.ads_fee_pct()`); each hold keeps the factor it opened with and each spend day's
// `fee` is charged at it. The browser reads the current percentage through /api/ads-fee-notice, which is
// served only while the fee switch (`config/ads-fee-notice.json` `enabled`) is on. With the switch off, or
// a fee of 0, no fee is shown, unless a row in view actually carries one: money that was charged stays visible.
import { serviceOn } from '@/lib/services';
import { googleAdsApi } from '@/lib/googleAds/client';

export const FEE_NOTICE_PATH = '/api/ads-fee-notice';

export const FEE_READ_TIMEOUT_MS = 5_000;

/**
 * The current fee percentage: 0 while the fee switch is off, null when it is on but cannot be read in time
 * (FEE_READ_TIMEOUT_MS). Never throws.
 */
export async function readCurrentAdsFeePct(deps: {
  on?: () => boolean;
  read?: () => Promise<{ fee_pct: number }>;
  timeoutMs?: number;
} = {}): Promise<number | null> {
  const on = deps.on ?? (() => serviceOn(FEE_NOTICE_PATH));
  const read = deps.read ?? (() => googleAdsApi.feeNotice('google_ads'));
  if (!on()) return 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), deps.timeoutMs ?? FEE_READ_TIMEOUT_MS); });
    const notice = await Promise.race([read(), late]);
    if (!notice) return null;
    const pct = Number(notice.fee_pct);
    return Number.isFinite(pct) && pct >= 0 ? pct : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A percentage in Latin digits, up to two decimals. */
export function feePctText(pct: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(pct);
}

const feeOn = (pct: number | null | undefined): pct is number => typeof pct === 'number' && pct > 0;

export interface FeeDisplay {
  /** Whether the fee column, tile and line appear at all. */
  show: boolean;
  /** The percentage to name in the label; null when no single rate can be stated truthfully. */
  pct: number | null;
}

/**
 * What the statement says about the fee. Shown while a fee is on, or whenever a row carries a charged fee.
 * The percentage is named only when the fee is on and every row matches it, a row with no fee included (rows
 * under 10 of the currency are too small to tell a rate from cent rounding); a historic fee at another rate,
 * or spend that carried none, is shown without a percentage rather than under a wrong one.
 */
export function spendFeeDisplay(current: number | null | undefined, rows: ReadonlyArray<{ platform_spend: number | string; fee: number | string }>): FeeDisplay {
  const charged = rows.filter(row => Number(row.fee) > 0);
  if (!feeOn(current)) return { show: charged.length > 0, pct: null };
  const matches = rows.every(row => {
    const spend = Number(row.platform_spend);
    return !(spend >= 10) || Math.abs((Number(row.fee) / spend) * 100 - current) <= 0.5;
  });
  return { show: true, pct: matches ? current : null };
}

export const adFeeBase = (ar: boolean) => ar ? 'رسوم خدمة الإعلانات من وصل' : 'Wassel advertising service fee';

/** The label as plain text (accessible names, keys, tests). On screen the percentage sits in a <bdi>. */
export function adFeeLabel(pct: number | null, ar: boolean): string {
  return pct === null ? adFeeBase(ar) : `${adFeeBase(ar)} (${feePctText(pct)}%)`;
}
