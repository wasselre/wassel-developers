// Dispute evidence (docs/payments-disputes.md): Settings → Online payments → Card payments, where a company sees every
// card payment with the evidence kept for a dispute, adds proof of delivery and downloads a payment's dispute pack.
//
// No switch of its own: /api/payments/disputes is served only while card payments are on, behind the existing billing
// switches (wallet card top-ups in src/lib/isolation/billing.ts, or AI card payments in src/lib/isolation/aiBilling.ts).
// Both are OFF, so the route answers 503 and the Settings card is hidden. The route makes no outbound request: the pack is
// built from this company's own database and storage and handed to the person who asked; nothing is emailed or sent.

import { billingCapability } from './billing.js';
import { aiBillingCapability } from './aiBilling.js';

export const paymentDisputesCapability = {
  apiPaths: ['/api/payments/disputes'],
} as const;

export interface CardPaymentSwitches {
  walletEnabled: boolean;
  cardTopupsEnabled: boolean;
  cardPaymentsEnabled: boolean;
}

const switches = (): CardPaymentSwitches => ({
  walletEnabled: billingCapability.walletEnabled,
  cardTopupsEnabled: billingCapability.cardTopupsEnabled,
  cardPaymentsEnabled: aiBillingCapability.cardPaymentsEnabled,
});

/** Card payments are on for this product: wallet card top-ups or AI card payments. */
export function cardPaymentsOn(config: CardPaymentSwitches = switches()): boolean {
  return (config.walletEnabled && config.cardTopupsEnabled) || config.cardPaymentsEnabled;
}

/** The route exists only while card payments are on. */
export function paymentDisputesPathEnabled(path: string, config: CardPaymentSwitches = switches()): boolean {
  return (paymentDisputesCapability.apiPaths as readonly string[]).includes(path) && cardPaymentsOn(config);
}
