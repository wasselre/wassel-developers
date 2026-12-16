/**
 * POST /api/payments/documents (docs/payments-documents.md), apart from the HTTP wrapper so it can be tested with
 * stand-ins and a fake payment provider:
 *
 *   { action: 'save', type, index, details, file?: { name, data } }   a paper's typed details and, with it, its file
 *   { action: 'file', id }                                            a one-minute address to open a paper's file
 *   { action: 'refresh' }                                             read the account back from the provider
 *   { action: 'send' }                                                send every paper waiting, then send for review
 *   { action: 'signatory', type, count }                              who signs for the company (owner, contract, POA)
 *
 * Every step checks the permission under the caller's own token first (payments.documents.edit to save and send,
 * .view to open a file and refresh), and the database checks it again for the person behind the call. Files go to this
 * company's own private bucket at the paper's own path; only the path the database gives back is ever opened or sent.
 * A paper's details reach the provider whole and nothing else: the answers here carry plain words and counts, never a
 * detail, a path, the provider's own words or a key. No AI sees anything.
 */
import { cleanDetails, detailsProblems, docTitle, DOC_SPECS, isDocType, type DocType } from '../../../src/lib/payments/documentTypes.js';
import { PAPER_MAX_BYTES, paperExtension, sniffPaperMime, type PaperMime } from '../../../src/lib/payments/fileRules.js';
import { ProviderRefusal, type MerchantReading, type PlatformClient } from './platformClient.js';

export const PAYMENT_DOCUMENTS_BUCKET = 'payment-documents';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Lang = 'ar' | 'en';

/** A refusal in plain words for the screen; `retryable` says whether trying again now can help. */
export class PaymentDocumentsRefusal extends Error {
  constructor(readonly status: number, message: string, readonly retryable = false, readonly problems: Record<string, string> = {}) {
    super(message);
    this.name = 'PaymentDocumentsRefusal';
  }
}

export interface ToSend {
  merchant_id: string;
  missing: number;
  documents: Array<{ id: string; type: string; index: number; details: Record<string, string>; path: string | null; mime: string | null;
    provider_document_id: string | null; requires_upload?: boolean }>;
}

/** A database refusal as its code only; the route words it for the step it happened in. */
export class DatabaseError extends Error {
  constructor(readonly code: string) { super(`database refused: ${code}`); this.name = 'DatabaseError'; }
}

type Step = 'save' | 'file' | 'refresh' | 'send' | 'signatory';

export interface DocumentsDb {
  /** Under the caller's own token: throws a 403 refusal without the key. */
  may(need: 'view' | 'edit'): Promise<void>;
  save(type: DocType, index: number, details: Record<string, string>): Promise<string>;
  fileSet(id: string, path: string, name: string, mime: PaperMime, size: number): Promise<string | null>;
  file(id: string): Promise<{ bucket: string; path: string; name: string; mime: string }>;
  merchant(): Promise<string | null>;
  toSend(): Promise<ToSend>;
  /** Marks the paper sent, only while its file is still `path` (null for a details-only paper). */
  sent(id: string, providerDocumentId: string, path: string | null): Promise<void>;
  reading(reading: MerchantReading, sentForReview: boolean): Promise<void>;
  signatory(type: 'owner' | 'commercial_contract' | 'power_of_attorney', count: number): Promise<void>;
  /** One system alert for Wassel's team, with the kind of problem only. */
  /** True only when the alert was written. */
  alert(problem: 'key_refused' | 'refused' | 'unreadable' | 'not_found'): Promise<boolean>;
}

export interface DocumentsStorage {
  put(path: string, bytes: Uint8Array, mime: PaperMime): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(path: string): Promise<void>;
  sign(path: string, seconds: number): Promise<string>;
}

export interface RouteContext {
  db: DocumentsDb;
  storage: DocumentsStorage;
  /** The provider, or null while this deployment cannot reach it (switch, host or key missing). */
  provider: PlatformClient | null;
  newId: () => string;
}

const say = (lang: Lang, ar: string, en: string) => (lang === 'ar' ? ar : en);

export const WORDS = {
  stopped: (l: Lang) => say(l, 'لم يُرسل شيء: الاتصال بمزود الدفع متوقف الآن. ما حفظته باقٍ هنا.', 'Nothing was sent: the connection to the payment provider is stopped for now. What you saved stays here.'),
  notOpened: (l: Lang) => say(l, 'حساب الدفع لم يُفتح بعد لدى مزود الدفع. تفتحه وصل، ثم تظهر المستندات المطلوبة هنا.', 'The payment account is not opened at the payment provider yet. Wassel opens it; then the papers it needs show here.'),
  badRequest: (l: Lang) => say(l, 'لم يُحفظ: الطلب ناقص. أعد فتح الصفحة وحاول مرة أخرى.', 'Not saved: the request was incomplete. Open the page again and retry.'),
  details: (l: Lang) => say(l, 'لم يُحفظ: بعض البيانات تحتاج تصحيحاً. صحّحها تحت كل حقل ثم احفظ.', 'Not saved: some details need correcting. Fix them under each box, then save.'),
  fileType: (l: Lang) => say(l, 'لم يُحفظ: يُقبل ملف PDF أو صورة PNG أو JPEG أو WEBP فقط. بياناتك ما زالت هنا.', 'Not saved: only a PDF, PNG, JPEG or WEBP file is accepted. Your details are still here.'),
  fileSize: (l: Lang) => say(l, 'لم يُحفظ: الملف أكبر من 3 ميجابايت. صغّره ثم ارفعه.', 'Not saved: the file is larger than 3 MB. Make it smaller, then upload it.'),
  halfSaved: (l: Lang) => say(l, 'حُفظت البيانات، لكن الملف لم يُرفع. ارفعه مرة أخرى.', 'The details were saved, but the file did not upload. Upload it again.'),
  savedByOther: (l: Lang) => say(l, 'حفظ شخص آخر هذا المستند للتو. أعد تحميل الصفحة ثم حاول مرة أخرى.', 'Someone else just saved this paper. Reload the page, then try again.'),
  changedWhileSending: (l: Lang) => say(l, 'تغيّر أحد المستندات أثناء الإرسال، فلم نعدّه مرسلاً. نسخته الجديدة تنتظر؛ أرسل مرة أخرى.', 'A paper changed while it was being sent, so it was not marked sent. Its new version is waiting; send again.'),
  answerUnrecorded: (l: Lang) => say(l, 'وصل الطلب إلى مزود الدفع، لكن رده لم يُسجَّل. لم يضع شيء؛ اضغط «تحديث الحالة» بعد دقيقة.', "The request reached the payment provider, but its answer was not recorded. Nothing was lost; press Check the status in a minute."),
  missing: (l: Lang, n: number) => say(l, `لم يُرسل شيء: ${n} من المستندات المطلوبة بلا ملف بعد. ارفعها أولاً.`, `Nothing was sent: ${n} of the papers asked for have no file yet. Upload them first.`),
  profileMissing: (l: Lang, name: string) => say(l, `لم يُرسل: رقم «${name}» غير موجود في ملف الشركة أو غير صحيح. أضفه من ملف الشركة ثم أرسل.`, `Not sent: the number for "${name}" is missing or not valid in the Company profile. Add it there, then send.`),
  incomplete: (l: Lang, name: string) => say(l, `لم يُرسل: بيانات «${name}» ناقصة. أكملها ثم أرسل.`, `Not sent: the details of "${name}" are incomplete. Complete them, then send.`),
  providerFile: (l: Lang, name: string) => say(l, `رفض مزود الدفع ملف «${name}». ارفعه بصيغة PDF أو صورة واضحة ثم أرسل. ما أُرسل قبله محفوظ.`, `The payment provider refused the file of "${name}". Upload it as a PDF or a clear picture, then send. What was sent before it is kept.`),
  providerDetails: (l: Lang, name: string) => say(l, `رفض مزود الدفع بيانات «${name}». راجعها ثم أرسل. ما أُرسل قبله محفوظ.`, `The payment provider refused the details of "${name}". Check them, then send. What was sent before it is kept.`),
  providerBusy: (l: Lang) => say(l, 'مزود الدفع مشغول الآن. لم يضع شيء؛ أعد المحاولة بعد دقيقة.', 'The payment provider is busy. Nothing was lost; try again in a minute.'),
  providerDown: (l: Lang) => say(l, 'لم نصل إلى مزود الدفع. لم يضع شيء؛ أعد المحاولة.', 'We could not reach the payment provider. Nothing was lost; try again.'),
  // "We recorded an alert" only when the alert was written; otherwise only "contact Wassel's support".
  providerKey: (l: Lang, alerted: boolean) => say(l,
    `رفض مزود الدفع اتصال وصل. ${alerted ? 'سجّلنا تنبيهاً لفريق وصل؛ إن استمر فتواصل مع دعم وصل.' : 'تواصل مع دعم وصل.'} ما حفظته باقٍ هنا.`,
    `The payment provider refused Wassel's connection. ${alerted ? "We recorded an alert for Wassel's team; if it continues, contact Wassel's support." : "Contact Wassel's support."} What you saved stays here.`),
  providerRefused: (l: Lang, alerted: boolean) => say(l,
    `رفض مزود الدفع الطلب. ${alerted ? 'سجّلنا تنبيهاً لفريق وصل؛ إن تكرر فتواصل مع دعم وصل.' : 'تواصل مع دعم وصل.'} ما حفظته باقٍ هنا.`,
    `The payment provider refused the request. ${alerted ? "We recorded an alert for Wassel's team; if it happens again, contact Wassel's support." : "Contact Wassel's support."} What you saved stays here.`),
  providerNotFound: (l: Lang, alerted: boolean) => say(l,
    `لا يجد مزود الدفع حساب الدفع المربوط بشركتكم. ${alerted ? 'سجّلنا تنبيهاً لفريق وصل؛ إن استمر فتواصل مع دعم وصل.' : 'تواصل مع دعم وصل.'} ما حفظته باقٍ هنا.`,
    `The payment provider cannot find the payment account linked to your company. ${alerted ? "We recorded an alert for Wassel's team; if it continues, contact Wassel's support." : "Contact Wassel's support."} What you saved stays here.`),
  noFile: (l: Lang) => say(l, 'هذا المستند بلا ملف.', 'This paper has no file.'),
  failed: (l: Lang) => say(l, 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.', 'The request did not complete. Nothing changed; try again.'),
} as const;

/**
 * The database's refusal codes in plain words, for the step they happened in. Its own message (which could name a
 * value) is never passed on.
 */
export function databaseRefusal(error: { code?: string } | null | undefined, lang: Lang, step: Step = 'save'): PaymentDocumentsRefusal {
  const code = error?.code ?? '';
  if (code === 'WS403' || code === '42501') {
    return new PaymentDocumentsRefusal(403, say(lang, 'لا تملك صلاحية مستندات حساب الدفع. يمنحها مدير الإعدادات التقنية من الأدوار.',
      'You do not have the payment account documents permission. The technical settings admin grants it in Roles.'));
  }
  if (code === '23505') return new PaymentDocumentsRefusal(409, WORDS.savedByOther(lang));
  if (code === 'WS404') return step === 'send' ? new PaymentDocumentsRefusal(409, WORDS.changedWhileSending(lang)) : new PaymentDocumentsRefusal(404, WORDS.noFile(lang));
  if (code === 'WS409') return new PaymentDocumentsRefusal(409, WORDS.notOpened(lang));
  if (code === 'WS422' || code === '23514') {
    return step === 'send' || step === 'refresh' ? new PaymentDocumentsRefusal(502, WORDS.answerUnrecorded(lang), true) : new PaymentDocumentsRefusal(422, WORDS.details(lang));
  }
  return new PaymentDocumentsRefusal(500, WORDS.failed(lang), true);
}

/**
 * A provider refusal in plain words. When it is about Wassel itself (its key, the linked account not found, an
 * unreadable or refused answer), one system alert first, best effort; the words say it was recorded only if it was.
 */
async function providerRefusal(e: ProviderRefusal, ctx: RouteContext, lang: Lang, name = ''): Promise<PaymentDocumentsRefusal> {
  if (e.problem === 'file_type') return new PaymentDocumentsRefusal(422, WORDS.providerFile(lang, name));
  if (e.problem === 'details') return new PaymentDocumentsRefusal(422, WORDS.providerDetails(lang, name));
  if (e.problem === 'busy') return new PaymentDocumentsRefusal(503, WORDS.providerBusy(lang), true);
  if (e.problem === 'unavailable') return new PaymentDocumentsRefusal(502, WORDS.providerDown(lang), true);
  const alerted = await ctx.db.alert(e.problem).catch(() => false);
  if (e.problem === 'key_refused') return new PaymentDocumentsRefusal(502, WORDS.providerKey(lang, alerted));
  if (e.problem === 'not_found') return new PaymentDocumentsRefusal(502, WORDS.providerNotFound(lang, alerted));
  return new PaymentDocumentsRefusal(502, WORDS.providerRefused(lang, alerted));
}

/** Base64 (optionally a data: URL) to bytes, refusing anything over the size limit before decoding it. */
export function decodeFile(data: unknown): Uint8Array | 'size' | null {
  if (typeof data !== 'string' || !data) return null;
  const b64 = data.replace(/^data:[^;,]{0,80};base64,/, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  if (Math.floor((b64.length * 3) / 4) > PAPER_MAX_BYTES + 3) return 'size';
  const bytes = typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(b64, 'base64')) : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (bytes.length > PAPER_MAX_BYTES) return 'size';
  return bytes.length ? bytes : null;
}

const nameOf = (type: string, index: number, lang: Lang) => (isDocType(type) ? docTitle(type, index, index > 1 ? 2 : 1, lang) : type);

async function save(body: Record<string, unknown>, ctx: RouteContext, lang: Lang) {
  await ctx.db.may('edit');
  const type = body.type;
  const index = body.index === undefined ? 1 : body.index;
  if (!isDocType(type) || typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > 20) {
    throw new PaymentDocumentsRefusal(400, WORDS.badRequest(lang));
  }
  const raw = body.details && typeof body.details === 'object' ? (body.details as Record<string, unknown>) : {};
  const details: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') details[k] = v;
  // Formats only: an empty box keeps the saved value; completeness is checked before sending.
  const problems = detailsProblems(type, details, new Set(DOC_SPECS[type].fields.map((x) => x.key)));
  if (Object.keys(problems).length) {
    throw new PaymentDocumentsRefusal(422, WORDS.details(lang), false, Object.fromEntries(Object.entries(problems).map(([k, p]) => [k, p ?? 'format'])));
  }
  let file: { bytes: Uint8Array; mime: PaperMime; name: string } | null = null;
  if (body.file !== undefined && body.file !== null) {
    const f = body.file as { name?: unknown; data?: unknown };
    const bytes = decodeFile(f.data);
    if (bytes === 'size') throw new PaymentDocumentsRefusal(413, WORDS.fileSize(lang));
    const mime = bytes ? sniffPaperMime(bytes) : null;
    if (!bytes || !mime) throw new PaymentDocumentsRefusal(415, WORDS.fileType(lang));
    const name = typeof f.name === 'string' && f.name.trim() ? f.name.trim().slice(0, 200) : `paper.${paperExtension(mime)}`;
    file = { bytes, mime, name };
  }
  const id = await ctx.db.save(type, index, cleanDetails(type, details));
  if (!UUID.test(id)) throw new PaymentDocumentsRefusal(500, WORDS.failed(lang), true);
  if (file) {
    // The details are saved by now: a failure from here says so, never "nothing changed".
    const path = `${id.toLowerCase()}/${ctx.newId().toLowerCase()}.${paperExtension(file.mime)}`;
    let old: string | null;
    try {
      await ctx.storage.put(path, file.bytes, file.mime);
      try {
        old = await ctx.db.fileSet(id, path, file.name, file.mime, file.bytes.length);
      } catch (e) {
        await ctx.storage.remove(path).catch(() => undefined);
        throw e;
      }
    } catch (e) {
      if (e instanceof DatabaseError && e.code === 'WS403') throw databaseRefusal(e, lang);
      throw new PaymentDocumentsRefusal(500, WORDS.halfSaved(lang), true);
    }
    if (old && old !== path && old.startsWith(`${id.toLowerCase()}/`)) await ctx.storage.remove(old).catch(() => undefined);
  }
  return { ok: true, id };
}

async function openFile(body: Record<string, unknown>, ctx: RouteContext, lang: Lang) {
  await ctx.db.may('view');
  const id = body.id;
  if (typeof id !== 'string' || !UUID.test(id)) throw new PaymentDocumentsRefusal(400, WORDS.badRequest(lang));
  const file = await ctx.db.file(id);
  // Only this company's bucket, only this paper's own folder: an id or path from anywhere else opens nothing.
  if (file.bucket !== PAYMENT_DOCUMENTS_BUCKET || !file.path.startsWith(`${id.toLowerCase()}/`) || file.path.includes('..')) {
    throw new PaymentDocumentsRefusal(404, WORDS.noFile(lang));
  }
  return { ok: true, url: await ctx.storage.sign(file.path, 60), name: file.name, mime: file.mime };
}

async function refresh(ctx: RouteContext, lang: Lang) {
  await ctx.db.may('view');
  const merchant = await ctx.db.merchant();
  if (!merchant) throw new PaymentDocumentsRefusal(409, WORDS.notOpened(lang));
  if (!ctx.provider) throw new PaymentDocumentsRefusal(503, WORDS.stopped(lang));
  let reading: MerchantReading;
  try { reading = await ctx.provider.readMerchant(merchant); } catch (e) {
    if (e instanceof ProviderRefusal) throw await providerRefusal(e, ctx, lang);
    throw e;
  }
  await ctx.db.reading(reading, false);
  return { ok: true, status: reading.status };
}

async function send(ctx: RouteContext, lang: Lang) {
  await ctx.db.may('edit');
  if (!ctx.provider) throw new PaymentDocumentsRefusal(503, WORDS.stopped(lang));
  const out = await ctx.db.toSend();
  if (out.missing > 0) throw new PaymentDocumentsRefusal(409, WORDS.missing(lang, out.missing));
  for (const paper of out.documents) {
    if (!isDocType(paper.type)) continue;
    if ((paper.type === 'commercial_registration' || paper.type === 'vat_certificate') && !paper.details.number) {
      throw new PaymentDocumentsRefusal(422, WORDS.profileMissing(lang, nameOf(paper.type, paper.index, lang)));
    }
    if (Object.keys(detailsProblems(paper.type, paper.details)).length) {
      throw new PaymentDocumentsRefusal(422, WORDS.incomplete(lang, nameOf(paper.type, paper.index, lang)));
    }
  }
  let sent = 0;
  for (const paper of out.documents) {
    if (!isDocType(paper.type)) continue;
    const name = nameOf(paper.type, paper.index, lang);
    try {
      // A details-only paper (the provider takes it without a file) goes with its details alone.
      const withFile = Boolean(paper.path);
      if (withFile ? !paper.mime || !paper.path!.startsWith(`${paper.id.toLowerCase()}/`) : paper.requires_upload !== false) {
        throw new PaymentDocumentsRefusal(409, WORDS.missing(lang, 1));
      }
      if (paper.provider_document_id) await ctx.provider.deleteDocument(out.merchant_id, paper.provider_document_id);
      const bytes = withFile ? await ctx.storage.get(paper.path!) : null;
      const answer = await ctx.provider.uploadDocument(out.merchant_id, { type: paper.type, info: paper.details, mime: paper.mime, bytes });
      try {
        await ctx.db.sent(paper.id, answer.id, paper.path);
      } catch (e) {
        // Not recorded as sent (its file changed meanwhile, or the database failed): take this copy back from the
        // provider, so the next send does not leave two of it there. Best effort; docs/payments-documents.md.
        await ctx.provider.deleteDocument(out.merchant_id, answer.id).catch(() => undefined);
        throw e;
      }
      sent += 1;
    } catch (e) {
      if (e instanceof ProviderRefusal) throw await providerRefusal(e, ctx, lang, name);
      throw e;
    }
  }
  let reading: MerchantReading;
  try { reading = await ctx.provider.submitForReview(out.merchant_id); } catch (e) {
    if (e instanceof ProviderRefusal) throw await providerRefusal(e, ctx, lang);
    throw e;
  }
  await ctx.db.reading(reading, true);
  return { ok: true, sent, status: reading.status };
}

const SIGNATORY = ['owner', 'commercial_contract', 'power_of_attorney'] as const;

async function signatory(body: Record<string, unknown>, ctx: RouteContext, lang: Lang) {
  await ctx.db.may('edit');
  const type = SIGNATORY.find((t) => t === body.type);
  const count = body.count === undefined ? 1 : body.count;
  if (!type || typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 5) throw new PaymentDocumentsRefusal(400, WORDS.badRequest(lang));
  await ctx.db.signatory(type, type === 'owner' ? 1 : count);
  return { ok: true };
}

/** Runs one action. Any failure that is not already in plain words becomes the general one: no raw message leaves. */
export async function runPaymentDocuments(body: Record<string, unknown>, ctx: RouteContext): Promise<{ status: number; body: Record<string, unknown> }> {
  const lang: Lang = body.language === 'en' ? 'en' : 'ar';
  const step: Step = body.action === 'file' || body.action === 'refresh' || body.action === 'send' || body.action === 'signatory' ? body.action : 'save';
  try {
    if (body.action === 'save') return { status: 200, body: await save(body, ctx, lang) };
    if (body.action === 'file') return { status: 200, body: await openFile(body, ctx, lang) };
    if (body.action === 'refresh') return { status: 200, body: await refresh(ctx, lang) };
    if (body.action === 'send') return { status: 200, body: await send(ctx, lang) };
    if (body.action === 'signatory') return { status: 200, body: await signatory(body, ctx, lang) };
    return { status: 400, body: { error: WORDS.badRequest(lang), retryable: false } };
  } catch (e) {
    const refusal = e instanceof PaymentDocumentsRefusal ? e
      : e instanceof DatabaseError ? databaseRefusal(e, lang, step)
        : new PaymentDocumentsRefusal(500, WORDS.failed(lang), true);
    return { status: refusal.status, body: { error: refusal.message, retryable: refusal.retryable, ...(Object.keys(refusal.problems).length ? { problems: refusal.problems } : {}) } };
  }
}
