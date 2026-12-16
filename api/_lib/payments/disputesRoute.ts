/**
 * POST /api/payments/disputes (docs/payments-disputes.md), apart from the HTTP wrapper so it can be tested with
 * stand-ins:
 *
 *   { action: 'proof', kind, payment_id, note?, file?: { name, data } }   add proof of delivery (a note, a file or both)
 *   { action: 'pack', kind, payment_id }                                   the payment's dispute pack, one ZIP file
 *   { action: 'recapture', kind, payment_id }                              capture again: read the provider invoice back
 *                                                                          (read only) and fill the fields still empty
 *
 * All need payments.disputes.edit, checked under the caller's own token first and again by the database for the person
 * behind the call. A proof file goes to this company's private bucket at the proof's own path; the pack is built from
 * this company's own database and storage and handed back to that person; nothing is emailed or sent anywhere. Answers
 * carry plain words only: never a payer's detail, a path or an id from the provider.
 */
import { buildDisputePack, type PackData } from './disputePack.js';
import { isPaymentKind, type PaymentKind } from '../../../src/lib/payments/disputeEvidence.js';
import { PAPER_MAX_BYTES, paperExtension, sniffPaperMime, type PaperMime } from '../../../src/lib/payments/fileRules.js';

export const PAYMENT_EVIDENCE_BUCKET = 'payment-evidence';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Lang = 'ar' | 'en';

/** A database refusal as its code only. */
export class DisputesDatabaseError extends Error {
  constructor(readonly code: string) { super(`database refused: ${code}`); this.name = 'DisputesDatabaseError'; }
}

export interface DisputesDb {
  /** Under the caller's own token: throws a DisputesDatabaseError without the key. */
  may(need: 'view' | 'edit'): Promise<void>;
  pack(kind: PaymentKind, paymentId: string): Promise<PackData>;
  slot(kind: PaymentKind, paymentId: string): Promise<string>;
  proofAdd(kind: PaymentKind, paymentId: string, proof: { note: string | null; id?: string; path?: string; name?: string; mime?: PaperMime; size?: number }): Promise<string>;
  /** The provider invoice and payment ids this database keeps for the payment (and its empty fields filled from it). */
  reread(kind: PaymentKind, paymentId: string): Promise<{ invoice_id: string | null; payment_id: string | null }>;
  /** The service-role capture: fills only the empty fields. */
  capture(kind: PaymentKind, paymentId: string, providerPayment: unknown, invoiceId: string): Promise<void>;
}

/** A provider invoice as the existing billing read returns it (only its payments are used). */
export interface ProviderInvoice { id: string; status: string; payments?: Array<{ id: string; status: string } & Record<string, unknown>> }

export interface DisputesStorage {
  put(path: string, bytes: Uint8Array, mime: PaperMime): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
}

export interface DisputesContext {
  db: DisputesDb;
  storage: DisputesStorage;
  newId: () => string;
  now?: () => Date;
  /**
   * Reads one provider invoice back through the existing, already allowed billing read; null while card payments of that
   * kind are off on this deployment (nothing is then read).
   */
  readInvoice?: ((kind: PaymentKind, invoiceId: string) => Promise<ProviderInvoice>) | null;
}

export type DisputesResult =
  | { kind: 'json'; status: number; body: Record<string, unknown> }
  | { kind: 'file'; bytes: Uint8Array; fileName: string; missing: number; leftOut: number };

const say = (lang: Lang, ar: string, en: string) => (lang === 'ar' ? ar : en);

export const WORDS = {
  noAccess: (l: Lang) => say(l, 'لا تملك صلاحية إضافة إثبات أو تنزيل ملف الاعتراض. يمنحها مالك الشركة من إعدادات الأدوار.',
    "You do not have permission to add proof or download a dispute pack. The company's owner grants it in the roles settings."),
  badRequest: (l: Lang) => say(l, 'لم يكتمل الطلب: ناقص. أعد فتح الصفحة وحاول مرة أخرى.', 'The request was incomplete. Open the page again and retry.'),
  notFound: (l: Lang) => say(l, 'لم نجد هذه الدفعة. أعد تحميل الصفحة.', 'This payment was not found. Reload the page.'),
  empty: (l: Lang) => say(l, 'لم يُحفظ: اكتب ملاحظة أو أرفق ملفاً.', 'Not saved: write a note or attach a file.'),
  noteLong: (l: Lang) => say(l, 'لم يُحفظ: الملاحظة أطول من 1000 حرف. اختصرها.', 'Not saved: the note is longer than 1,000 characters. Shorten it.'),
  fileType: (l: Lang) => say(l, 'لم يُحفظ: يُقبل ملف PDF أو صورة PNG أو JPEG أو WEBP فقط. ملاحظتك ما زالت هنا.', 'Not saved: only a PDF, PNG, JPEG or WEBP file is accepted. Your note is still here.'),
  fileSize: (l: Lang) => say(l, 'لم يُحفظ: الملف أكبر من 3 ميجابايت. صغّره ثم ارفعه.', 'Not saved: the file is larger than 3 MB. Make it smaller, then upload it.'),
  failed: (l: Lang) => say(l, 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.', 'The request did not complete. Nothing changed; try again.'),
  proofLimit: (l: Lang) => say(l, 'لم يُحفظ: لهذه الدفعة 10 إثباتات، وهو الحد. اجمع الملفات في ملف PDF واحد.', 'Not saved: this payment already has 10 proofs, the limit. Combine the files into one PDF.'),
  rereadOff: (l: Lang) => say(l, 'لا يمكن قراءة الدفعة مرة أخرى الآن: الدفع بالبطاقة متوقف. ما حُفظ باقٍ كما هو.', 'The payment cannot be read again now: card payments are switched off. What was kept stays as it is.'),
  rereadUnknown: (l: Lang) => say(l, 'لا نعرف رقم هذه الدفعة لدى مزود الدفع، فلا يمكن قراءتها مرة أخرى. أضف الإثبات يدوياً.', 'We do not know this payment at the payment provider, so it cannot be read again. Add the proof by hand.'),
  rereadFailed: (l: Lang) => say(l, 'لم نصل إلى مزود الدفع. لم يتغير شيء؛ أعد المحاولة بعد دقيقة.', 'We could not reach the payment provider. Nothing changed; try again in a minute.'),
  reread: (l: Lang) => say(l, 'قرأنا الدفعة مرة أخرى وأكملنا ما كان ناقصاً منها.', 'We read the payment again and filled what was missing.'),
} as const;

function refusal(error: unknown, lang: Lang, step: 'pack' | 'proof' | 'recapture' = 'pack'): DisputesResult {
  const code = error instanceof DisputesDatabaseError ? error.code : '';
  if (code === 'WS409') return { kind: 'json', status: 409, body: { error: step === 'proof' ? WORDS.proofLimit(lang) : WORDS.rereadUnknown(lang) } };
  if (code === 'WS403' || code === '42501') return { kind: 'json', status: 403, body: { error: WORDS.noAccess(lang) } };
  if (code === 'WS404') return { kind: 'json', status: 404, body: { error: WORDS.notFound(lang) } };
  if (code === 'WS422' || code === '23514') return { kind: 'json', status: 422, body: { error: WORDS.badRequest(lang) } };
  return { kind: 'json', status: 502, body: { error: WORDS.failed(lang), retryable: true } };
}

/** A base64 data URL (or bare base64) to bytes; null when it is not one. */
export function decodeFileData(data: unknown): Uint8Array | null {
  if (typeof data !== 'string' || !data) return null;
  const base64 = data.startsWith('data:') ? data.slice(data.indexOf(',') + 1) : data;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

export async function runPaymentDisputes(body: Record<string, unknown>, ctx: DisputesContext): Promise<DisputesResult> {
  const lang: Lang = body.language === 'en' ? 'en' : 'ar';
  const kind = body.kind;
  const paymentId = typeof body.payment_id === 'string' ? body.payment_id.toLowerCase() : '';
  if (!['proof', 'pack', 'recapture'].includes(String(body.action)) || !isPaymentKind(kind) || !UUID.test(paymentId)) {
    return { kind: 'json', status: 400, body: { error: WORDS.badRequest(lang) } };
  }
  try {
    await ctx.db.may('edit');
  } catch (error) {
    return refusal(error, lang);
  }

  if (body.action === 'recapture') {
    let ids: { invoice_id: string | null; payment_id: string | null };
    try {
      ids = await ctx.db.reread(kind, paymentId);
    } catch (error) {
      return refusal(error, lang, 'recapture');
    }
    if (!ids.invoice_id) return { kind: 'json', status: 409, body: { error: WORDS.rereadUnknown(lang) } };
    if (!ctx.readInvoice) return { kind: 'json', status: 503, body: { error: WORDS.rereadOff(lang) } };
    let invoice: ProviderInvoice;
    try {
      invoice = await ctx.readInvoice(kind, ids.invoice_id);
    } catch {
      return { kind: 'json', status: 502, body: { error: WORDS.rereadFailed(lang), retryable: true } };
    }
    // The payment this database recorded, else the invoice's paid one; never the browser's word.
    const payments = invoice.payments ?? [];
    const paid = payments.find((p) => ids.payment_id && p.id?.toLowerCase() === ids.payment_id)
      ?? payments.find((p) => p.status === 'paid' || p.status === 'captured');
    if (!paid) return { kind: 'json', status: 409, body: { error: WORDS.rereadUnknown(lang) } };
    try {
      await ctx.db.capture(kind, paymentId, paid, ids.invoice_id);
    } catch (error) {
      return refusal(error, lang, 'recapture');
    }
    return { kind: 'json', status: 200, body: { ok: true, message: WORDS.reread(lang) } };
  }

  if (body.action === 'pack') {
    let pack: PackData;
    try {
      pack = await ctx.db.pack(kind, paymentId);
    } catch (error) {
      return refusal(error, lang);
    }
    // Only a path the database gave back for this payment's own proofs is read.
    const built = await buildDisputePack(pack, (path) => ctx.storage.get(path), ctx.now?.() ?? new Date());
    return { kind: 'file', bytes: built.bytes, fileName: built.fileName, missing: built.missing.length, leftOut: built.leftOut };
  }

  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
  if (note && note.length > 1000) return { kind: 'json', status: 422, body: { error: WORDS.noteLong(lang) } };
  const file = body.file && typeof body.file === 'object' ? body.file as { name?: unknown; data?: unknown } : null;
  if (!note && !file) return { kind: 'json', status: 422, body: { error: WORDS.empty(lang) } };
  if (!file) {
    try {
      const id = await ctx.db.proofAdd(kind, paymentId, { note });
      return { kind: 'json', status: 200, body: { ok: true, id } };
    } catch (error) {
      return refusal(error, lang, 'proof');
    }
  }
  const bytes = decodeFileData(file.data);
  if (!bytes || bytes.length === 0) return { kind: 'json', status: 422, body: { error: WORDS.fileType(lang) } };
  if (bytes.length > PAPER_MAX_BYTES) return { kind: 'json', status: 413, body: { error: WORDS.fileSize(lang) } };
  // The file's type is read from its bytes, never from its name or what the browser said.
  const mime = sniffPaperMime(bytes);
  if (!mime) return { kind: 'json', status: 422, body: { error: WORDS.fileType(lang) } };
  const name = typeof file.name === 'string' && file.name.trim() ? file.name.trim().slice(0, 200) : `proof.${paperExtension(mime)}`;
  let evidenceId: string;
  try {
    evidenceId = await ctx.db.slot(kind, paymentId);
  } catch (error) {
    return refusal(error, lang, 'proof');
  }
  const proofId = ctx.newId();
  const path = `${evidenceId}/${proofId}.${paperExtension(mime)}`;
  try {
    await ctx.storage.put(path, bytes, mime);
  } catch {
    return { kind: 'json', status: 502, body: { error: WORDS.failed(lang), retryable: true } };
  }
  try {
    const id = await ctx.db.proofAdd(kind, paymentId, { note, id: proofId, path, name, mime, size: bytes.length });
    return { kind: 'json', status: 200, body: { ok: true, id } };
  } catch (error) {
    // The file is not recorded: take it back so no object without a row is left in the bucket.
    await ctx.storage.remove(path).catch(() => undefined);
    return refusal(error, lang, 'proof');
  }
}
