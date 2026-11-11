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
