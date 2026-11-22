/**
 * Tech Hub v3 rental score ("Rental behaviour inquiry", UAT-02 / UAT-07).
 *
 * Three calls, all on the direct Ejar host under `/api/e3co` (UAT-07 "Servers"):
 *   POST /tech-hub/v3/rental-score/submitConsentRequest  ask the tenant to consent to a score inquiry
 *   GET  /tech-hub/v3/rental-score/checkRequestStatus    poll the inquiry ("polling fallback")
 *   GET  /tech-hub/v3/rental-score/getScoreReport        download the score report as a PDF
 *
 * Same credentials and headers as ECRS (UAT-04): raw JWT, `X-EPID`, `X-Client-BO-UUID`.
 *
 * UAT-07 publishes only the paths and summaries, not the fields. Every field name below
 * (`id_number`, `id_type`, `mobile_number`, `request_id`, `status`, `score`) is ASSUMED and
 * marked so; check them against the sandbox on day one (see docs/ejar-techhub.md). The
 * request id query name and the base URL can be changed without code edits (`TechHubOptions`).
 *
 * Privacy: a rental score is personal data about the tenant. Ejar asks the tenant for consent
 * itself; we never mark consent on the tenant's behalf. The integration plan keeps this out of
 * version 1 until the owner and legal agree, so nothing in the app calls it yet.
 */
import { EjarError } from './errors';
import { body } from './jsonapi';
import { EjarTransport, type EjarConnection } from './transport';

/** Paths from UAT-07, relative to the Tech Hub base URL. */
export const TECH_HUB_PATHS = {
  SubmitRentalScoreRequest: '/tech-hub/v3/rental-score/submitConsentRequest',
  CheckRentalScoreStatus: '/tech-hub/v3/rental-score/checkRequestStatus',
  GetRentalScoreReport: '/tech-hub/v3/rental-score/getScoreReport',
} as const;

export type TechHubOperation = keyof typeof TECH_HUB_PATHS;

/** UAT-07 server: `https://uat-ejar3.housingapps.sa/api/e3co/`, i.e. the direct host + `/api/e3co`. */
export const TECH_HUB_BASE_PATH = '/api/e3co';

/** ASSUMED: UAT-07 does not name the query parameter that identifies an inquiry. */
export const DEFAULT_REQUEST_ID_PARAM = 'request_id';

export interface TechHubOptions {
  /** Full Tech Hub base URL. Default: the connection's `directBaseUrl` + `/api/e3co`. */
  baseUrl?: string;
  /** Query parameter name for the inquiry id on the two GET calls. Default `request_id` (assumed). */
  requestIdParam?: string;
}

/** Only Saudi IDs and residence permits have a credit-style rental history; others are refused locally. */
export type RentalScoreIdType = 'national_id' | 'resident_id';

export interface RentalScoreRequestInput {
  /** Tenant's national ID (starts with 1) or residence permit (starts with 2), 10 digits. */
  tenantIdNumber: string;
  tenantIdType: RentalScoreIdType;
  /** Tenant's Saudi mobile, `05XXXXXXXX` or `+9665XXXXXXXX`. Optional: Ejar may use its own record. */
  tenantMobile?: string;
  /**
   * Fields the sandbox turns out to need that are not documented yet (for example a date of birth).
   * Sent as extra attributes, never overriding the typed fields above.
   */
  extraAttributes?: Record<string, unknown>;
}

/** What we do with a status, whatever word Ejar uses for it. */
export type RentalScoreState = 'pending' | 'ready' | 'refused' | 'expired' | 'failed' | 'unknown';

export interface RentalScoreStatus {
  requestId: string;
  state: RentalScoreState;
  /** Ejar's own status word, kept for the screen and for support. */
  rawStatus: string | null;
  /** ASSUMED field `score`; null when Ejar sends none (the PDF is then the only source). */
  score: number | null;
}

export interface RentalScoreReport {
  requestId: string;
  /** The PDF bytes as Ejar sent them. */
  pdf: Uint8Array;
}

const STATE_WORDS: Record<Exclude<RentalScoreState, 'unknown'>, string[]> = {
  pending: ['pending', 'pending_consent', 'awaiting_consent', 'waiting_consent', 'consent_pending', 'new', 'submitted', 'in_progress', 'processing', 'consented', 'accepted'],
  ready: ['ready', 'completed', 'complete', 'done', 'success', 'report_ready', 'generated'],
  refused: ['rejected', 'refused', 'declined', 'consent_rejected', 'denied'],
  expired: ['expired', 'timeout', 'timed_out', 'consent_expired', 'cancelled', 'canceled'],
  failed: ['failed', 'failure', 'error'],
};

/**
 * Maps Ejar's status word to a state. Unknown words stay `unknown` (never treated as ready), so a
 * renamed status cannot make us download or show a report early.
 */
export function rentalScoreState(raw: string | null | undefined): RentalScoreState {
  if (!raw) return 'unknown';
  const word = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  for (const [state, words] of Object.entries(STATE_WORDS) as Array<[RentalScoreState, string[]]>) {
    if (words.includes(word)) return state;
  }
  return 'unknown';
}

export interface Problem { field: string; en: string; ar: string }

/** Checks a score request before it is sent. Empty list means it may be sent. */
export function checkRentalScoreRequest(input: RentalScoreRequestInput): Problem[] {
  const out: Problem[] = [];
  const id = (input.tenantIdNumber ?? '').trim();
  if (input.tenantIdType !== 'national_id' && input.tenantIdType !== 'resident_id') {
    out.push({ field: 'tenantIdType', en: 'The rental score needs a national ID or residence permit.', ar: 'تقييم الإيجار يتطلب هوية وطنية أو إقامة.' });
  }
  if (!/^\d{10}$/.test(id)) {
    out.push({ field: 'tenantIdNumber', en: 'The ID number must be exactly 10 digits.', ar: 'رقم الهوية يجب أن يكون 10 أرقام.' });
  } else if (input.tenantIdType === 'national_id' && !id.startsWith('1')) {
    out.push({ field: 'tenantIdNumber', en: 'A national ID starts with 1.', ar: 'رقم الهوية الوطنية يبدأ بالرقم 1.' });
  } else if (input.tenantIdType === 'resident_id' && !id.startsWith('2')) {
    out.push({ field: 'tenantIdNumber', en: 'A residence permit number starts with 2.', ar: 'رقم الإقامة يبدأ بالرقم 2.' });
  }
  if (input.tenantMobile !== undefined && normaliseMobile(input.tenantMobile) === null) {
    out.push({ field: 'tenantMobile', en: 'The mobile must be a Saudi number like 05XXXXXXXX.', ar: 'رقم الجوال يجب أن يكون رقماً سعودياً مثل 05XXXXXXXX.' });
  }
  return out;
}

/** `05XXXXXXXX`, `5XXXXXXXX`, `9665XXXXXXXX` or `+9665XXXXXXXX` → `05XXXXXXXX`; anything else → null. */
export function normaliseMobile(value: string): string | null {
  const digits = value.replace(/[\s-]/g, '');
  const m = digits.match(/^(?:\+?966|0)?(5\d{8})$/);
  return m ? `0${m[1]}` : null;
}

export class TechHubClient {
  private readonly baseUrl: string;
  private readonly requestIdParam: string;

  constructor(
    private readonly transport: EjarTransport,
    private readonly boUuid: string,
    options: TechHubOptions = {},
  ) {
    if (!/^[0-9a-f-]{8,}$/i.test(boUuid ?? '')) throw new Error('A BO UUID is required to act for an office.');
    const base = options.baseUrl ?? transport.connectionInfo.directBaseUrl.replace(/\/+$/, '') + TECH_HUB_BASE_PATH;
    if (!/^https?:\/\//.test(base)) throw new Error('The Tech Hub base URL must be an http(s) URL.');
    this.baseUrl = base.replace(/\/+$/, '');
    this.requestIdParam = options.requestIdParam ?? DEFAULT_REQUEST_ID_PARAM;
  }

  /** One client per office. Pass the same transport as `EjarClient` to share its login token. */
  static create(connection: EjarConnection, fetchImpl: typeof fetch, boUuid: string, options?: TechHubOptions): TechHubClient {
    return new TechHubClient(new EjarTransport(connection, fetchImpl), boUuid, options);
  }

  /**
   * Starts a rental score inquiry. Ejar asks the tenant to consent; the score exists only after
   * they do. Store the returned `requestId` and poll `checkStatus`.
   * Body is ASSUMED JSON:API like every other ECRS write.
   */
  async requestScore(input: RentalScoreRequestInput): Promise<RentalScoreStatus> {
    const op: TechHubOperation = 'SubmitRentalScoreRequest';
    const problems = checkRentalScoreRequest(input);
    if (problems.length) throw safety(op, problems.map(p => p.en).join(' '), problems[0]!.ar);

    const attributes: Record<string, unknown> = {
      ...(input.extraAttributes ?? {}),
      id_number: input.tenantIdNumber.trim(),
      id_type: input.tenantIdType,
      mobile_number: input.tenantMobile !== undefined ? normaliseMobile(input.tenantMobile)! : undefined,
    };
    const res = await this.transport.send({ operation: op, method: 'POST', url: this.url(op), boUuid: this.boUuid, json: body(attributes) });
    const status = readStatus(res.body, op);
    if (!status.requestId) throw new EjarError({ message: 'Ejar accepted the rental score request without a request id.', kind: 'unexpected', operation: op, httpStatus: res.status });
    return status;
  }

  /** Polls an inquiry ("polling fallback" in UAT-07; the push channel is not documented). */
  async checkStatus(requestId: string): Promise<RentalScoreStatus> {
    const op: TechHubOperation = 'CheckRentalScoreStatus';
    const id = requireRequestId(op, requestId);
    const res = await this.transport.send({ operation: op, method: 'GET', url: this.url(op), boUuid: this.boUuid, query: { [this.requestIdParam]: id } });
    const status = readStatus(res.body, op);
    // Ejar may not echo the id back; the one we asked about is the answer's id.
    return { ...status, requestId: status.requestId || id };
  }

  /** Downloads the report PDF. Refuses an answer that is not a PDF instead of storing it as one. */
  async getScoreReport(requestId: string): Promise<RentalScoreReport> {
    const op: TechHubOperation = 'GetRentalScoreReport';
    const id = requireRequestId(op, requestId);
    const res = await this.transport.send<Uint8Array>({ operation: op, method: 'GET', url: this.url(op), boUuid: this.boUuid, query: { [this.requestIdParam]: id }, binary: true });
    const pdf = res.body;
    if (!(pdf instanceof Uint8Array) || !isPdf(pdf)) {
      throw new EjarError({ message: 'Ejar did not send a PDF for the rental score report.', kind: 'unexpected', operation: op, httpStatus: res.status });
    }
    return { requestId: id, pdf };
  }

  /**
   * Checks the status first and downloads only when the inquiry is ready. Anything else is refused
   * locally (kind `safety`) with a message for the screen, so we never ask for a report too early.
   */
  async getReportIfReady(requestId: string): Promise<RentalScoreReport> {
    const status = await this.checkStatus(requestId);
    if (status.state !== 'ready') {
      const msg = NOT_READY[status.state];
      throw safety('GetRentalScoreReport', msg.en, msg.ar);
    }
    return this.getScoreReport(status.requestId);
  }

  private url(op: TechHubOperation): string {
    return this.baseUrl + TECH_HUB_PATHS[op];
  }
}

const NOT_READY: Record<Exclude<RentalScoreState, 'ready'>, { en: string; ar: string }> = {
  pending: { en: 'The tenant has not consented yet, or the score is still being prepared.', ar: 'لم يوافق المستأجر بعد، أو ما زال التقييم قيد الإعداد.' },
  refused: { en: 'The tenant refused the rental score inquiry.', ar: 'رفض المستأجر طلب تقييم الإيجار.' },
  expired: { en: 'The rental score request expired. Send a new one.', ar: 'انتهت صلاحية طلب تقييم الإيجار. أرسل طلباً جديداً.' },
  failed: { en: 'Ejar could not prepare the rental score.', ar: 'تعذر على إيجار إعداد تقييم الإيجار.' },
  unknown: { en: 'Ejar sent a status we do not recognise; the report was not requested.', ar: 'أرسل إيجار حالة غير معروفة؛ لم يُطلب التقرير.' },
};

function safety(operation: TechHubOperation, en: string, ar: string): EjarError {
  return new EjarError({ message: en, kind: 'safety', operation, items: [{ title: en, detail: { en, ar } }] });
}

function requireRequestId(op: TechHubOperation, requestId: string): string {
  const id = (requestId ?? '').trim();
  // Letters, digits, dash, underscore: enough for a UUID or a numeric id, nothing that changes the URL.
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw safety(op, 'A valid rental score request id is required.', 'رقم طلب تقييم الإيجار مطلوب وصحيح.');
  return id;
}

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d; // "%PDF-"
}

/**
 * Reads `{data:{id, attributes:{…}}}`, `{data:{…}}` or a flat object (Ejar uses all three across
 * ECRS). ASSUMED names: `request_id` (or the resource `id`), `status` (or `request_status`), `score`.
 */
function readStatus(raw: unknown, op: TechHubOperation): RentalScoreStatus {
  if (!raw || typeof raw !== 'object') throw new EjarError({ message: `Ejar sent an empty answer for ${op}.`, kind: 'unexpected', operation: op });
  let flat = raw as Record<string, unknown>;
  const data = flat.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const d = data as Record<string, unknown>;
    const attrs = d.attributes && typeof d.attributes === 'object' ? (d.attributes as Record<string, unknown>) : d;
    flat = { ...attrs, id: attrs.id ?? d.id };
  }
  const requestId = str(flat.request_id) ?? str(flat.requestId) ?? str(flat.id) ?? '';
  const rawStatus = str(flat.status) ?? str(flat.request_status) ?? null;
  const scoreValue = typeof flat.score === 'number' ? flat.score : typeof flat.score === 'string' && flat.score.trim() !== '' ? Number(flat.score) : null;
  return { requestId, state: rentalScoreState(rawStatus), rawStatus, score: scoreValue !== null && Number.isFinite(scoreValue) ? scoreValue : null };
}

function str(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}
