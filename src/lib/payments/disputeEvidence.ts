/**
 * Dispute evidence kept with every card payment (docs/payments-disputes.md), shared by the server and the screen.
 *
 * When a cardholder disputes a card payment, the payment provider asks for these items within a few business days; a
 * dispute left unanswered is lost. EVIDENCE_ITEMS lists them in the provider's order, with their words. The database
 * names the items a payment still misses (app_private.payment_evidence_missing); the screen and the pack only word them.
 *
 * `providerEvidence` turns the provider's own payment object, as the server read it back after confirming a payment,
 * into the fields the database keeps, each checked on its own: a field that fails its check is left out and named
 * missing, never guessed. A card number is never kept whole: only the first six and last four digits.
 */

export type EvidenceItem = 'card_number' | 'approval_code' | 'paid_at' | 'amount' | 'description' | 'payer_name' | 'payer_address'
  | 'invoice' | 'confirmation_email' | 'delivery_proof';

export const EVIDENCE_ITEMS: readonly EvidenceItem[] = ['card_number', 'approval_code', 'paid_at', 'amount', 'description', 'payer_name',
  'payer_address', 'invoice', 'confirmation_email', 'delivery_proof'];

export const EVIDENCE_WORDS: Record<EvidenceItem, { ar: string; en: string }> = {
  card_number: { ar: 'رقم البطاقة المخفي', en: 'Masked card number' },
  approval_code: { ar: 'رمز الموافقة', en: 'Approval code' },
  paid_at: { ar: 'تاريخ العملية', en: 'Transaction date' },
  amount: { ar: 'المبلغ', en: 'Amount' },
  description: { ar: 'وصف الخدمة', en: 'Service description' },
  payer_name: { ar: 'اسم الدافع', en: "Payer's name" },
  payer_address: { ar: 'عنوان الدافع', en: "Payer's address" },
  invoice: { ar: 'الفاتورة', en: 'Invoice' },
  confirmation_email: { ar: 'إيميل تأكيد الدفع', en: 'Payment confirmation email' },
  delivery_proof: { ar: 'إثبات التسليم', en: 'Proof of delivery' },
};

export function isEvidenceItem(value: unknown): value is EvidenceItem {
  return typeof value === 'string' && (EVIDENCE_ITEMS as readonly string[]).includes(value);
}

export type PaymentKind = 'wallet_topup' | 'ai_payment' | 'payment_link';
export const PAYMENT_KINDS: readonly PaymentKind[] = ['wallet_topup', 'ai_payment', 'payment_link'];
export function isPaymentKind(value: unknown): value is PaymentKind {
  return typeof value === 'string' && (PAYMENT_KINDS as readonly string[]).includes(value);
}

/** What the database keeps from the provider's payment object (app_payment_evidence_capture's p_provider). */
export interface ProviderEvidence {
  id?: string;
  invoice_id?: string;
  source_type?: 'creditcard' | 'applepay' | 'samsungpay' | 'stcpay';
  card_brand?: 'mada' | 'visa' | 'master' | 'amex' | 'unionpay';
  card_masked?: string;
  authorization_code?: string;
  reference_number?: string;
  cardholder_name?: string;
  created_at?: string;
  amount?: number;
  currency?: string;
  description?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SOURCES = ['creditcard', 'applepay', 'samsungpay', 'stcpay'] as const;
const BRANDS = ['mada', 'visa', 'master', 'amex', 'unionpay'] as const;

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
  return clean && clean.length <= max ? clean : undefined;
};

/**
 * The provider's masked card number in the one form the database keeps: the first six and last four digits with six
 * stars between ("440647******0010"), or four stars and the last four when only those are given (a wallet's device
 * number). Anything else, a whole number included, keeps only those digits and never the rest; fewer than four is none.
 */
export function maskCardNumber(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const digits = value.replace(/\D/g, '');
  if (digits.length >= 10) return `${digits.slice(0, 6)}******${digits.slice(-4)}`;
  if (digits.length >= 4) return `****${digits.slice(-4)}`;
  return undefined;
}

/** The fields the database keeps from the provider's payment object; every field checked on its own. */
export function providerEvidence(payment: unknown, invoiceId?: string): ProviderEvidence {
  if (!payment || typeof payment !== 'object') return {};
  const p = payment as Record<string, unknown>;
  const source = p.source && typeof p.source === 'object' ? p.source as Record<string, unknown> : {};
  const out: ProviderEvidence = {};
  const id = typeof p.id === 'string' ? p.id.toLowerCase() : '';
  if (UUID.test(id)) out.id = id;
  const invoice = (typeof p.invoice_id === 'string' ? p.invoice_id : invoiceId ?? '').toLowerCase();
  if (UUID.test(invoice)) out.invoice_id = invoice;
  const type = typeof source.type === 'string' ? source.type.toLowerCase() : '';
  if ((SOURCES as readonly string[]).includes(type)) out.source_type = type as ProviderEvidence['source_type'];
  const brand = typeof source.company === 'string' ? source.company.toLowerCase() : '';
  if ((BRANDS as readonly string[]).includes(brand)) out.card_brand = brand as ProviderEvidence['card_brand'];
  // Apple Pay and Samsung Pay give the device number's last four in `number` and the card's masked number in `dpan`.
  const masked = maskCardNumber(source.dpan) ?? maskCardNumber(source.number);
  if (masked) out.card_masked = masked;
  if (typeof source.authorization_code === 'string' && /^[0-9A-Za-z]{1,12}$/.test(source.authorization_code)) out.authorization_code = source.authorization_code;
  if (typeof source.reference_number === 'string' && /^[0-9A-Za-z]{1,32}$/.test(source.reference_number)) out.reference_number = source.reference_number;
  const holder = text(source.name, 200);
  if (holder) out.cardholder_name = holder;
  if (typeof p.created_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(p.created_at) && !Number.isNaN(Date.parse(p.created_at))) {
    out.created_at = new Date(p.created_at).toISOString();
  }
  if (typeof p.amount === 'number' && Number.isSafeInteger(p.amount) && p.amount > 0) out.amount = p.amount;
  if (typeof p.currency === 'string' && /^[A-Z]{3}$/.test(p.currency)) out.currency = p.currency;
  const description = text(p.description, 500);
  if (description) out.description = description;
  return out;
}

/** One proof added by hand, as the list shows it (no storage path). */
export interface DisputeProof {
  id: string;
  note: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  added_at: string;
  added_by: string | null;
}

/** One card payment as app_payment_disputes_read gives it: personal data masked, missing items named. */
export interface DisputePayment {
  kind: PaymentKind;
  payment_id: string;
  paid_at: string | null;
  amount_halalas: number | null;
  currency: string;
  card_brand: ProviderEvidence['card_brand'] | null;
  /** The card's last four digits only: the first six never reach the browser. */
  card_last4: string | null;
  source_type: ProviderEvidence['source_type'] | null;
  approval_code: string | null;
  payer_name: string | null;
  payer_email: string | null;
  invoice_ref: string | null;
  email_sent_at: string | null;
  delivery_kind: 'wallet_credited' | 'ai_credit_added' | 'ai_invoice_paid' | 'service_delivered' | null;
  delivered_at: string | null;
  captured: boolean;
  proofs: DisputeProof[];
  missing: EvidenceItem[];
}

export interface DisputesRead {
  can_edit: boolean;
  payments: DisputePayment[];
}

/** The key a payment goes by on the page and in the route. */
export const paymentKey = (p: Pick<DisputePayment, 'kind' | 'payment_id'>) => `${p.kind}:${p.payment_id}`;

/** The items a payment still misses, in the provider's order, keeping only known ones. */
export function missingItems(missing: readonly unknown[] | null | undefined): EvidenceItem[] {
  const known = new Set((missing ?? []).filter(isEvidenceItem));
  return EVIDENCE_ITEMS.filter((item) => known.has(item));
}

export function itemWords(item: EvidenceItem, language: 'ar' | 'en'): string {
  return EVIDENCE_WORDS[item][language];
}
