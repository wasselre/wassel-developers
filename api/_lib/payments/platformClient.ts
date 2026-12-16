/**
 * The payment provider's platform API, the four calls the payment account documents need (docs/payments-documents.md;
 * the provider's merchants, documents and review pages, read 16 Dec 2026, and our sandbox run of the same day):
 *   GET    /v1/merchants/:id                       the account: status, reasons, required papers, signature
 *   POST   /v1/merchants/:id/documents             one paper: { type, info, file: "data:<mime>;base64,..." }
 *   DELETE /v1/merchants/:id/documents/:doc        remove a paper before sending its replacement
 *   POST   /v1/merchants/:id/review                send the account for review
 * HTTP Basic with the platform key as the user and an empty password. The host is the deployment's setting (sandbox or
 * production), checked against the reviewed list, and every call also passes the egress guard
 * (permitsPaymentDocuments).
 *
 * Nothing the provider sends back is passed on whole: a reading keeps only the reviewed fields (never its fees or keys),
 * and a refusal keeps only its kind, its HTTP status and the names of the fields it refused. No error, here or above it,
 * carries the key, a document's details or the provider's own words.
 */
import { isPlatformKey } from '../../../src/lib/isolation/paymentDocuments.js';

const TIMEOUT_MS = 20_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ProviderProblem = 'file_type' | 'details' | 'refused' | 'key_refused' | 'not_found' | 'busy' | 'unavailable' | 'unreadable';

/** A refusal from the provider, in kinds only. Its message is fixed text, never the provider's or a paper's words. */
export class ProviderRefusal extends Error {
  constructor(readonly problem: ProviderProblem, readonly httpStatus: number | null = null, readonly fields: readonly string[] = []) {
    super(`payment provider refused: ${problem}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'ProviderRefusal';
  }
}

export interface MerchantReading {
  status: string;
  reasons: string[];
  required_documents: Array<{ type: string; required_count: number; requires_upload: boolean }>;
  documents_complete: boolean;
  signature: { status: string; url: string | null };
  documents: Array<{ id: string; type: string; file_uploaded: boolean }>;
}

export interface PlatformClient {
  readMerchant(merchantId: string): Promise<MerchantReading>;
  /** `bytes` null: a paper the provider takes with its details alone (requires_upload false). */
  uploadDocument(merchantId: string, paper: { type: string; info: Record<string, string>; mime: string | null; bytes: Uint8Array | null }): Promise<{ id: string }>;
  deleteDocument(merchantId: string, documentId: string): Promise<void>;
  submitForReview(merchantId: string): Promise<MerchantReading>;
}

const text = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Only the reviewed fields of a merchant object; fees, keys, names and emails are dropped here. */
export function readingOf(body: unknown): MerchantReading {
  if (!body || typeof body !== 'object') throw new ProviderRefusal('unreadable');
  const m = body as Record<string, unknown>;
  const status = text(m.status, 40);
  if (!status) throw new ProviderRefusal('unreadable');
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const signature = (m.signature && typeof m.signature === 'object' ? m.signature : {}) as Record<string, unknown>;
  return {
    status,
    reasons: list(m.reasons).filter((r): r is string => typeof r === 'string' && /^[a-z0-9_]{1,64}$/.test(r)),
    required_documents: list(m.required_documents).flatMap((r) => {
      if (!r || typeof r !== 'object') return [];
      const x = r as Record<string, unknown>;
      const type = text(x.type, 40);
      if (!/^[a-z_]{1,40}$/.test(type)) return [];
      const count = typeof x.required_count === 'number' && Number.isInteger(x.required_count) ? Math.min(Math.max(x.required_count, 1), 20) : 1;
      return [{ type, required_count: count, requires_upload: x.requires_upload !== false }];
    }),
    documents_complete: m.documents_complete === true,
    signature: { status: text(signature.status, 20) || 'unsigned', url: typeof signature.url === 'string' && /^https:\/\//.test(signature.url) ? text(signature.url) : null },
    documents: list(m.documents).flatMap((d) => {
      if (!d || typeof d !== 'object') return [];
      const x = d as Record<string, unknown>;
      return typeof x.id === 'string' && UUID.test(x.id) ? [{ id: x.id, type: text(x.type, 40), file_uploaded: x.file_uploaded === true }] : [];
    }),
  };
}

/** The refusal's kind from its status and the names (never the values) of the fields it lists. */
export function refusalOf(status: number, body: unknown): ProviderRefusal {
  const errors = body && typeof body === 'object' && (body as { errors?: unknown }).errors;
  const fields = errors && typeof errors === 'object' ? Object.keys(errors as object).filter((k) => /^[a-z_.]{1,60}$/i.test(k)).slice(0, 20) : [];
  if (status === 400 || status === 422) {
    if (fields.some((k) => k === 'file' || k.startsWith('file.'))) return new ProviderRefusal('file_type', status, fields);
    if (fields.length) return new ProviderRefusal('details', status, fields);
    return new ProviderRefusal('refused', status);
  }
  if (status === 401 || status === 403) return new ProviderRefusal('key_refused', status);
  if (status === 404) return new ProviderRefusal('not_found', status);
  if (status === 429) return new ProviderRefusal('busy', status);
  return new ProviderRefusal('unavailable', status);
}

function base64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i] ?? 0);
  return btoa(s);
}

export function platformClient(options: { origin: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number }): PlatformClient {
  if (!isPlatformKey(options.key)) throw new ProviderRefusal('key_refused');
  const key = options.key.trim();
  const auth = `Basic ${base64(new TextEncoder().encode(`${key}:`))}`;
  const doFetch = options.fetchImpl ?? fetch;
  const merchant = (id: string) => {
    if (!UUID.test(id)) throw new ProviderRefusal('not_found');
    return `/v1/merchants/${id.toLowerCase()}`;
  };
  async function call(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(new URL(path, options.origin), {
        method,
        headers: { Authorization: auth, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
    } catch {
      throw new ProviderRefusal('unavailable');
    }
    const raw = await res.text().catch(() => '');
    let json: unknown = null;
    try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
    if (!res.ok) throw refusalOf(res.status, json);
    return json;
  }
  return {
    async readMerchant(id) {
      return readingOf(await call('GET', merchant(id)));
    },
    async uploadDocument(id, paper) {
      const answer = await call('POST', `${merchant(id)}/documents`, {
        type: paper.type, info: paper.info, ...(paper.bytes && paper.mime ? { file: `data:${paper.mime};base64,${base64(paper.bytes)}` } : {}),
      }) as { id?: unknown } | null;
      if (!answer || typeof answer.id !== 'string' || !UUID.test(answer.id)) throw new ProviderRefusal('unreadable');
      return { id: answer.id.toLowerCase() };
    },
    async deleteDocument(id, documentId) {
      if (!UUID.test(documentId)) return;
      try {
        await call('DELETE', `${merchant(id)}/documents/${documentId.toLowerCase()}`);
      } catch (e) {
        if (e instanceof ProviderRefusal && e.problem === 'not_found') return;
        throw e;
      }
    },
    async submitForReview(id) {
      return readingOf(await call('POST', `${merchant(id)}/review`));
    },
  };
}
