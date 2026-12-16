// Dispute evidence (docs/payments-disputes.md): Settings → Online payments → Card payments, where a company sees every
// card payment with the evidence kept for it, adds proof of delivery, reads a payment back again and downloads its
// dispute pack.
//
// OFF, with its own switch: `enabled` here and APP_PAYMENT_DISPUTES_ENABLED=true on the deployment. It is independent of
// the billing switches: turning card payments on never shows this page. While `enabled` is false /api/payments/disputes
// answers 503 and the Settings card is hidden. It must stay off until the owner settles who answers disputes for
// payments made to Wassel (docs/payments-disputes.md, owner question 3).
//
// The route's only outbound request is "Capture again": reading one provider invoice back through the existing billing
// read (GET /v1/invoices/<id>, permitsBillingPayments / permitsAiBillingPayments, which need their own switches on). The
// pack is built from this company's own database and storage and handed to the person who asked; nothing is sent.

export const paymentDisputesCapability = {
  enabled: false,
  apiPaths: ['/api/payments/disputes'],
} as const;

export const PAYMENT_DISPUTES_ENV = 'APP_PAYMENT_DISPUTES_ENABLED';

export interface PaymentDisputesCapability {
  enabled: boolean;
  apiPaths: readonly string[];
}

type Env = Record<string, string | undefined>;
const processEnv = (): Env => (typeof process !== 'undefined' ? process.env : {});

/** The route exists only while this capability's own switch is on. */
export function paymentDisputesPathEnabled(path: string, config: PaymentDisputesCapability = paymentDisputesCapability): boolean {
  return config.enabled && config.apiPaths.includes(path);
}

/** Both switches on: the product's and the deployment's. */
export function paymentDisputesServerOn(env: Env = processEnv(), config: PaymentDisputesCapability = paymentDisputesCapability): boolean {
  return config.enabled && env[PAYMENT_DISPUTES_ENV] === 'true';
}
