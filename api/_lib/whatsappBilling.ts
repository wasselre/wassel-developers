export const WHATSAPP_LINE_ITEMS = {
  wassel: 'whatsapp_line_unofficial',
  official: 'whatsapp_line_official',
} as const;

export const WHATSAPP_OFFICIAL_METERS = {
  marketing: 'whatsapp_official_marketing',
  utility: 'whatsapp_official_utility',
  authentication: 'whatsapp_official_authentication',
  service: 'whatsapp_official_service',
} as const;

export type WhatsAppLineKind = keyof typeof WHATSAPP_LINE_ITEMS;

export function whatsappLineSubscriptionRef(orderId: string): string {
  return `wa_line:${orderId}`;
}

export function whatsappLineSubscriptionItem(kind: WhatsAppLineKind): string {
  return WHATSAPP_LINE_ITEMS[kind];
}

export function whatsappLinePrices(prices: Record<string, unknown> | null | undefined): Record<WhatsAppLineKind, number | null> {
  const price = (kind: WhatsAppLineKind) => {
    const value = prices?.[WHATSAPP_LINE_ITEMS[kind]];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  return { wassel: price('wassel'), official: price('official') };
}

export type WalletResult = { ok?: unknown; mode?: unknown; charged_sar?: unknown; reason?: unknown };

export function walletAccepted(result: WalletResult | null | undefined): boolean {
  return result?.ok === true;
}

export type WalletClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };

async function walletCall(client: WalletClient, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(`WhatsApp wallet ${name}: ${error.message}`);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`WhatsApp wallet ${name} returned no result.`);
  return data as Record<string, unknown>;
}

export function waSubscriptionActivate(client: WalletClient, ref: string) {
  return walletCall(client, 'app_subscription_activate', { p_item: WHATSAPP_LINE_ITEMS.official, p_quantity: 1, p_ref: ref, p_meta: {} });
}

export function waSubscriptionEnd(client: WalletClient, ref: string) {
  return walletCall(client, 'app_subscription_end', { p_ref: ref, p_at_period_end: true });
}

export function waMeterRecord(client: WalletClient, meter: string, quantity: number, ref: string, holdRef: string | null = null) {
  return walletCall(client, 'app_meter_record', { p_service: meter, p_quantity: quantity, p_ref: ref, p_meta: { provider: 'meta_cloud' }, p_hold_ref: holdRef });
}

export function waWalletHoldOpen(client: WalletClient, meter: string, amount: number, ref: string) {
  return walletCall(client, 'app_wallet_hold_open', { p_service: meter, p_amount_sar: amount, p_ref: ref, p_expires_at: null, p_meta: { provider: 'meta_cloud' } });
}

export function waWalletHoldSettle(client: WalletClient, ref: string, amount: number) {
  return walletCall(client, 'app_wallet_hold_settle', { p_ref: ref, p_settled_total_sar: amount, p_final: true, p_meta: { provider: 'meta_cloud' } });
}

export function waWalletHoldRelease(client: WalletClient, ref: string, reason: string) {
  return walletCall(client, 'app_wallet_hold_release', { p_ref: ref, p_reason: reason });
}
