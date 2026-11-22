/**
 * Ejar errors. Ejar answers failures with a JSON:API error envelope:
 * `{"errors":[{"status","code","type","title","detail":{"en","ar"},"meta"}]}`.
 * We keep Ejar's own Arabic and English text so the screen can show it as is.
 */

export interface EjarErrorItem {
  status?: string | number;
  code?: string;
  type?: string;
  title?: string;
  detail?: { en?: string; ar?: string } | string;
  meta?: Record<string, unknown>;
}

/** Why a call failed, in terms the app can act on. */
export type EjarFailureKind =
  | 'auth' // 401/403, bad or expired credentials (E1256)
  | 'not_found' // 404
  | 'conflict' // 409, for example a linked deed already exists
  | 'validation' // 400/422, Ejar refused the data
  | 'rate_limited' // 429
  | 'unavailable' // 5xx, network failure or timeout
  | 'activation' // E1.x activation refusals
  | 'safety' // refused locally before sending (never reached Ejar)
  | 'unexpected'; // anything else, including an unreadable answer

export class EjarError extends Error {
  readonly kind: EjarFailureKind;
  readonly httpStatus: number | null;
  readonly code: string | null;
  readonly items: EjarErrorItem[];
  readonly operation: string;
  /** True when sending the same request again later may succeed. */
  readonly retryable: boolean;

  constructor(args: {
    message: string;
    kind: EjarFailureKind;
    operation: string;
    httpStatus?: number | null;
    code?: string | null;
    items?: EjarErrorItem[];
  }) {
    super(args.message);
    this.name = 'EjarError';
    this.kind = args.kind;
    this.operation = args.operation;
    this.httpStatus = args.httpStatus ?? null;
    this.code = args.code ?? null;
    this.items = args.items ?? [];
    this.retryable = args.kind === 'rate_limited' || args.kind === 'unavailable';
  }

  /** Ejar's Arabic message for the first error, when it sent one. */
  get messageAr(): string | null {
    return detailText(this.items[0], 'ar');
  }

  /** Ejar's English message for the first error, when it sent one. */
  get messageEn(): string | null {
    return detailText(this.items[0], 'en');
  }
}

function detailText(item: EjarErrorItem | undefined, lang: 'ar' | 'en'): string | null {
  if (!item) return null;
  if (typeof item.detail === 'string') return item.detail;
  return item.detail?.[lang] ?? item.title ?? null;
}

/** Activation refusals from UAT-03 / UAT-06. */
export const ACTIVATION_ERRORS: Record<string, { en: string; ar: string }> = {
  'E1.1': { en: 'The platform is not valid or not active on Ejar.', ar: 'المنصة غير صالحة أو غير مفعلة في إيجار.' },
  'E1.2': { en: 'This office is not registered as a brokerage office on Ejar.', ar: 'المكتب غير مسجل كمكتب وساطة في إيجار.' },
  'E1.3': { en: 'This office is suspended on Ejar.', ar: 'المكتب موقوف في إيجار.' },
  'E1.4': { en: 'The office FAL licence is missing, invalid or expired.', ar: 'ترخيص فال للمكتب غير موجود أو غير صالح أو منتهي.' },
  'E1.5': { en: 'A requested service is not permitted for this platform.', ar: 'إحدى الخدمات المطلوبة غير مسموحة لهذه المنصة.' },
  'E1.6': { en: 'An activation request for this office already exists.', ar: 'يوجد طلب تفعيل سابق لهذا المكتب.' },
};

export function kindForStatus(status: number, code: string | null): EjarFailureKind {
  if (code && /^E1\.[1-6]$/.test(code)) return 'activation';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'validation';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  return 'unexpected';
}

/** Builds an EjarError from an HTTP answer body (already parsed, or null if unreadable). */
export function errorFromResponse(operation: string, status: number, body: unknown): EjarError {
  const items = readErrorItems(body);
  const first = items[0];
  const code = first?.code != null ? String(first.code) : null;
  const known = code ? ACTIVATION_ERRORS[code] : undefined;
  const message = known?.en ?? detailText(first, 'en') ?? `Ejar answered ${status} for ${operation}.`;
  return new EjarError({ message, kind: kindForStatus(status, code), operation, httpStatus: status, code, items });
}

function readErrorItems(body: unknown): EjarErrorItem[] {
  if (!body || typeof body !== 'object') return [];
  const errors = (body as { errors?: unknown }).errors;
  if (Array.isArray(errors)) return errors.filter((e): e is EjarErrorItem => !!e && typeof e === 'object');
  const single = body as { message?: unknown; error?: unknown };
  const text = typeof single.message === 'string' ? single.message : typeof single.error === 'string' ? single.error : null;
  return text ? [{ title: text }] : [];
}
