/**
 * A fake Ejar Tech Hub v3 (rental score) for tests and local work, in the style of `fake.ts`.
 * Use: `const fake = new FakeTechHub(); const boUuid = fake.addOffice(); TechHubClient.create(fake.connection, fake.fetch, boUuid)`.
 *
 * UAT-07 gives only the three paths, so every field, status word and refusal here is the fake's
 * choice, marked "fake choice". It is the specification as we read it, never evidence of how
 * Ejar behaves. It has its own login (same rules as `fake.ts`: raw JWT, `X-EPID`), so it runs
 * without the contract fake. `handles(url)` lets a test route between this and `FakeEjar`.
 */
import type { EjarConnection } from './transport';
import type { RecordedRequest } from './fake';

export const FAKE_TECHHUB_DIRECT = 'https://fake-techhub.ejar.test';
const BASE = `${FAKE_TECHHUB_DIRECT}/api/e3co/tech-hub/v3/rental-score`;

/** Fake choice: Ejar's words for each step. `consented` = the tenant agreed, score not ready yet. */
export type FakeScoreStatus = 'pending_consent' | 'consented' | 'completed' | 'rejected' | 'expired';

interface ScoreRequest { id: string; office: string; idNumber: string; idType: string; status: FakeScoreStatus; score: number | null }

const err = (status: number, title: string, en: string, ar: string, code = 'EXXXX') =>
  new Response(JSON.stringify({ errors: [{ status: String(status), code, type: 'specific_error', title, detail: { en, ar } }] }), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });

export class FakeTechHub {
  readonly epId = 'fake-ep-0002';
  readonly username = 'fake-api-user';
  readonly password = 'fake-password-2';
  readonly requests: RecordedRequest[] = [];

  private seq = 5000;
  private tokens = new Set<string>();
  /** BO UUID → approved? */
  private offices = new Map<string, boolean>();
  private scores = new Map<string, ScoreRequest>();
  private failures: Array<{ status: number; body?: string }> = [];
  private nonPdfReport = false;

  get connection(): EjarConnection {
    return {
      gatewayBaseUrl: `${FAKE_TECHHUB_DIRECT}/nhc/uat/v1/ejar/ecrs`,
      directBaseUrl: FAKE_TECHHUB_DIRECT,
      epId: this.epId,
      auth: { mode: 'api_user', username: this.username, password: this.password },
      maxRetries: 0,
    };
  }

  /** Registers an office and returns its synthetic BO UUID. `approved: false` = activation not accepted yet. */
  addOffice(approved = true): string {
    const uuid = this.id();
    this.offices.set(uuid, approved);
    return uuid;
  }

  /** The tenant accepts Ejar's consent request (by SMS or Nafath on Ejar's side). */
  tenantConsents(requestId: string): void { this.move(requestId, 'pending_consent', 'consented'); }
  /** The tenant refuses. */
  tenantRefuses(requestId: string): void { this.move(requestId, 'pending_consent', 'rejected'); }
  /** The consent window closes without an answer. */
  expire(requestId: string): void { this.move(requestId, 'pending_consent', 'expired'); }
  /** Ejar finishes the score after consent. */
  finishScoring(requestId: string, score = 742): void {
    const r = this.scores.get(requestId);
    if (r?.status === 'consented') { r.status = 'completed'; r.score = score; }
  }
  /** The next calls (after login) answer with these HTTP statuses, in order. */
  failNext(...statuses: number[]): void { this.failures.push(...statuses.map(status => ({ status }))); }
  /** The report download answers 200 with JSON instead of a PDF (to test the PDF check). */
  sendNonPdfReport(): void { this.nonPdfReport = true; }
  status(requestId: string): FakeScoreStatus | undefined { return this.scores.get(requestId)?.status; }

  handles(url: string): boolean { return url.startsWith(FAKE_TECHHUB_DIRECT); }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    let parsed: unknown = null;
    if (typeof init?.body === 'string') { try { parsed = JSON.parse(init.body); } catch { parsed = init.body; } }
    this.requests.push({ method, url: url.toString(), headers, body: parsed });
    return this.route(url, method, headers, parsed);
  };

  private id(): string { this.seq += 1; return `00000000-0000-4000-9000-${String(this.seq).padStart(12, '0')}`; }

  private move(id: string, from: FakeScoreStatus, to: FakeScoreStatus): void {
    const r = this.scores.get(id);
    if (r?.status === from) r.status = to;
  }

  private route(url: URL, method: string, h: Record<string, string>, b: unknown): Response {
    const attrs = ((b as { data?: { attributes?: Record<string, unknown> } })?.data?.attributes ?? {}) as Record<string, unknown>;

    if (url.href === `${FAKE_TECHHUB_DIRECT}/api/v1/auth/api_users/login` && method === 'POST') {
      if (attrs.username !== this.username || attrs.password !== this.password) return err(401, 'Unauthorized', 'Invalid credentials', 'بيانات الدخول غير صحيحة', 'E1256');
      const token = `fake.jwt.${this.id()}`;
      this.tokens.add(token);
      return ok({ token });
    }

    // UAT-07 + UAT-04: raw JWT, X-EPID and X-Client-BO-UUID; missing either header → 401.
    const auth = h.authorization ?? '';
    if (auth.startsWith('Bearer ')) return err(401, 'Unauthorized', 'Authorization must be the raw JWT', 'رمز غير صالح', 'E1256');
    if (!this.tokens.has(auth)) return err(401, 'Unauthorized', 'Invalid or expired token', 'رمز منتهي أو غير صالح', 'E1256');
    if (h['x-epid'] !== this.epId) return err(401, 'Unauthorized', 'Missing or invalid X-EPID', 'معرّف المنصة غير صالح', 'E1.1');
    const bo = h['x-client-bo-uuid'];
    if (!bo || !this.offices.has(bo)) return err(401, 'Unauthorized', 'Missing or unknown X-Client-BO-UUID', 'معرّف المكتب غير صالح');
    if (!this.offices.get(bo)) return err(403, 'Forbidden', 'The office has not approved this platform', 'لم يوافق المكتب على المنصة بعد');

    const failure = this.failures.shift();
    if (failure) return err(failure.status, 'Injected failure', `Fake failure ${failure.status}`, `خطأ تجريبي ${failure.status}`);

    if (!url.href.startsWith(BASE + '/')) return err(404, 'Not found', 'Unknown path', 'مسار غير معروف');
    const op = url.pathname.slice(new URL(BASE).pathname.length + 1);
    const find = () => {
      const r = this.scores.get(url.searchParams.get('request_id') ?? '');
      return r && r.office === bo ? r : undefined; // another office's request is "not found", never shown
    };

    if (op === 'submitConsentRequest' && method === 'POST') {
      const idNumber = String(attrs.id_number ?? ''), idType = String(attrs.id_type ?? '');
      if (!/^\d{10}$/.test(idNumber)) return err(422, 'Invalid ID', 'id_number must be 10 digits', 'رقم الهوية يجب أن يكون 10 أرقام');
      if (!['national_id', 'resident_id'].includes(idType)) return err(422, 'Invalid ID type', 'id_type is not supported', 'نوع الهوية غير مدعوم');
      // Fake choice: one open inquiry per tenant per office; a second answers 409.
      if ([...this.scores.values()].some(r => r.office === bo && r.idNumber === idNumber && (r.status === 'pending_consent' || r.status === 'consented'))) {
        return err(409, 'Duplicate', 'An open rental score request exists for this tenant', 'يوجد طلب تقييم مفتوح لهذا المستأجر');
      }
      const r: ScoreRequest = { id: this.id(), office: bo, idNumber, idType, status: 'pending_consent', score: null };
      this.scores.set(r.id, r);
      return ok({ data: { id: r.id, type: 'rental_score_requests', attributes: { request_id: r.id, status: r.status } } }, 201);
    }

    if (op === 'checkRequestStatus' && method === 'GET') {
      const r = find();
      if (!r) return err(404, 'Not found', 'Rental score request not found', 'طلب التقييم غير موجود');
      return ok({ data: { id: r.id, type: 'rental_score_requests', attributes: { request_id: r.id, status: r.status, score: r.score } } });
    }

    if (op === 'getScoreReport' && method === 'GET') {
      const r = find();
      if (!r) return err(404, 'Not found', 'Rental score request not found', 'طلب التقييم غير موجود');
      if (r.status !== 'completed') return err(422, 'Report not ready', 'The score report is not ready', 'تقرير التقييم غير جاهز');
      if (this.nonPdfReport) return ok({ status: 'success' });
      const pdf = new TextEncoder().encode(`%PDF-1.4\n% fake rental score report ${r.id}\n%%EOF\n`);
      return new Response(pdf, { status: 200, headers: { 'Content-Type': 'application/pdf' } });
    }

    return err(404, 'Not implemented in fake', `Fake Tech Hub does not implement ${method} ${op}`, 'غير مدعوم في المحاكي');
  }
}
