/**
 * GENERATED FROM api/_lib/wallet.ts by scripts/sync-wallet-copy.mjs.
 * Do not edit this worker copy directly; run the sync script instead.
 */
export interface WalletDb {
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }>;
}

export type WalletMode = 'shadow' | 'wallet' | 'unavailable';
export type WalletResult = {
  ok: boolean;
  mode: WalletMode;
  reason?: string;
  [key: string]: unknown;
};

export const WALLET_UNAVAILABLE: WalletResult = { ok: false, mode: 'unavailable', reason: 'wallet_unavailable' };

export const WALLET_SERVICES = [
  'ai',
  'ads_spend',
  'x_post',
  'x_post_link',
  'whatsapp_official_marketing',
  'whatsapp_official_utility',
  'whatsapp_official_authentication',
  'whatsapp_official_service',
  'calling_minute',
  'base_developers',
  'base_marketers',
  'whatsapp_line_unofficial',
  'whatsapp_line_official',
  'storage_pack_50',
  'pitr',
] as const;

export type WalletService = typeof WALLET_SERVICES[number];

function isWalletMode(value: unknown): value is WalletMode {
  return value === 'shadow' || value === 'wallet';
}

async function call(db: WalletDb, name: string, args: Record<string, unknown>, requireMode = false): Promise<WalletResult> {
  try {
    const { data, error } = await db.rpc(name, args);
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return { ...WALLET_UNAVAILABLE };
    const result = data as WalletResult;
    if (requireMode && !isWalletMode(result.mode)) return { ...WALLET_UNAVAILABLE };
    if (result.ok === true) return result;
    if (result.ok === false && typeof result.reason === 'string') return result;
    return { ...WALLET_UNAVAILABLE };
  } catch {
    return { ...WALLET_UNAVAILABLE };
  }
}

export function meterRecord(db: WalletDb, service: string, quantity: number, ref: string, meta: Record<string, unknown> = {}, holdRef?: string): Promise<WalletResult> {
  return call(db, 'app_meter_record', {
    p_service: service,
    p_quantity: quantity,
    p_ref: ref,
    p_meta: meta,
    ...(holdRef === undefined ? {} : { p_hold_ref: holdRef }),
  });
}

export function holdOpen(db: WalletDb, service: string, amountSar: number, ref: string, expiresAt?: string, meta: Record<string, unknown> = {}): Promise<WalletResult> {
  return call(db, 'app_wallet_hold_open', {
    p_service: service,
    p_amount_sar: amountSar,
    p_ref: ref,
    p_expires_at: expiresAt ?? null,
    p_meta: meta,
  });
}

export function holdSettle(db: WalletDb, ref: string, settledTotalSar: number, final = false, meta: Record<string, unknown> = {}): Promise<WalletResult> {
  return call(db, 'app_wallet_hold_settle', {
    p_ref: ref,
    p_settled_total_sar: settledTotalSar,
    p_final: final,
    p_meta: meta,
  });
}

export function holdRelease(db: WalletDb, ref: string, reason?: string): Promise<WalletResult> {
  return call(db, 'app_wallet_hold_release', { p_ref: ref, p_reason: reason ?? null });
}

export function canSpend(db: WalletDb, service: string, amountSar: number): Promise<WalletResult> {
  return call(db, 'app_wallet_can_spend', { p_service: service, p_amount_sar: amountSar }, true);
}

export function subscriptionActivate(db: WalletDb, item: string, qty: number, ref: string, meta: Record<string, unknown> = {}): Promise<WalletResult> {
  return call(db, 'app_subscription_activate', { p_item: item, p_quantity: qty, p_ref: ref, p_meta: meta });
}

export function subscriptionEnd(db: WalletDb, ref: string, atPeriodEnd = true): Promise<WalletResult> {
  return call(db, 'app_subscription_end', { p_ref: ref, p_at_period_end: atPeriodEnd });
}
