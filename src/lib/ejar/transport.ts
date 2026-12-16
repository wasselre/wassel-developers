/**
 * The one place that talks HTTP to Ejar. Everything else calls `send`.
 *
 * Kept free of Vercel, Supabase and browser APIs on purpose, so the same module
 * can run inside the app today and inside the Saudi "Ejar island" later. The
 * caller passes `fetch` in: inside the app that is `guardedFetch` with an Ejar
 * allowlist, in tests it is the fake Ejar server.
 */
import { EjarError, errorFromResponse } from './errors';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Who is calling and where. Values come from the environment, never from code. */
export interface EjarConnection {
  /**
   * MoHo gateway prefix for operation-style calls, e.g. `https://integration-gw.housingapps.sa/nhc/uat/v1/ejar/ecrs`
   * (UAT-02). Most operations are documented only in this form: `/{Operation}?ContractId=…`.
   */
  gatewayBaseUrl: string;
  /**
   * Direct Ejar host for the calls that exist only there (login, activation, verify OTP),
   * e.g. `https://uat-ejar3.housingapps.sa` (UAT-04).
   */
  directBaseUrl: string;
  /**
   * Paths the documents do not give yet ("Update soon"), keyed by operation name,
   * e.g. `{ UpdateContractStatus: 'https://…/ecrs/contracts/{contractId}/update_contract_status' }`.
   * Placeholders use the connector's camelCase argument names (`{contractId}`, `{partyId}`), not Ejar's.
   */
  pathOverrides?: Record<string, string>;
  /** External Platform ID that Ejar issues to Wassel (`X-EPID`). */
  epId: string;
  /** How we authenticate. The documents disagree (UAT-04 vs UAT-03 §7), so both are supported. */
  auth: EjarAuth;
  /** Milliseconds before a single request is abandoned. */
  timeoutMs?: number;
  /** Retries for safe failures (GET only, or 429/5xx before Ejar accepted anything). */
  maxRetries?: number;
}

export type EjarAuth =
  | { mode: 'api_user'; username: string; password: string }
  | { mode: 'gateway'; clientId: string; clientSecret: string; clientIdHeader?: string; clientSecretHeader?: string };

export interface SendOptions {
  operation: string;
  method: HttpMethod;
  /** Absolute URL, built by the router from the operation map. */
  url: string;
  /** Brokerage office the call acts for (`X-Client-BO-UUID`). Required for business calls. */
  boUuid?: string | null;
  query?: Record<string, string | number | undefined>;
  json?: unknown;
  form?: FormData;
  /** Ask for raw bytes (PDF download). */
  binary?: boolean;
}

export interface EjarResponse<T = unknown> {
  status: number;
  body: T;
}

type Fetch = typeof fetch;

const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_RETRIES = 2;

export class EjarTransport {
  private token: string | null = null;
  private tokenPromise: Promise<string> | null = null;

  constructor(
    private readonly connection: EjarConnection,
    private readonly fetchImpl: Fetch,
    private readonly sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)),
  ) {
    for (const base of [connection.gatewayBaseUrl, connection.directBaseUrl]) {
      if (!/^https?:\/\//.test(base)) throw new Error('Ejar base URLs must be http(s) URLs.');
    }
  }

  get connectionInfo(): Readonly<EjarConnection> {
    return this.connection;
  }

  async send<T = unknown>(opts: SendOptions): Promise<EjarResponse<T>> {
    const retries = this.connection.maxRetries ?? DEFAULT_RETRIES;
    let attempt = 0;
    let refreshed = false;
    for (;;) {
      try {
        return await this.once<T>(opts);
      } catch (error) {
        if (!(error instanceof EjarError)) throw error;
        // An expired token (401 or E1256): log in again once, then repeat the call. A 403 is a refusal
        // (an office not approved yet), not an expired token, so it is never repeated.
        const expired = error.httpStatus === 401 || error.code === 'E1256';
        if (expired && this.connection.auth.mode === 'api_user' && !refreshed && opts.operation !== 'Login') {
          refreshed = true;
          this.token = null;
          continue;
        }
        // Only repeat what cannot create something twice.
        const safe = opts.method === 'GET' || error.httpStatus === 429 || error.httpStatus === 503;
        if (error.retryable && safe && attempt < retries) {
          attempt += 1;
          await this.sleep(250 * 2 ** attempt);
          continue;
        }
        throw error;
      }
    }
  }

  private async once<T>(opts: SendOptions): Promise<EjarResponse<T>> {
    const url = new URL(opts.url);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));

    const headers: Record<string, string> = { 'X-EPID': this.connection.epId, Accept: 'application/json' };
    if (opts.boUuid) headers['X-Client-BO-UUID'] = opts.boUuid;
    await this.applyAuth(headers, opts.operation);

    let body: BodyInit | undefined;
    if (opts.form) body = opts.form; // fetch sets the multipart boundary itself
    else if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      body = JSON.stringify(opts.json);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.connection.timeoutMs ?? DEFAULT_TIMEOUT);
    let response: Response;
    // The answer's body is read inside the same guard: a body cut off half way (a timeout, a dropped connection) means
    // Ejar's answer was lost, so it is `unavailable` like an answer that never came, never a crash.
    let text = '';
    let bytes: Uint8Array | null = null;
    try {
      response = await this.fetchImpl(url.toString(), { method: opts.method, headers, body, signal: controller.signal });
      if (opts.binary && response.ok) bytes = new Uint8Array(await response.arrayBuffer());
      else text = await response.text();
    } catch (cause) {
      throw new EjarError({ message: `Could not reach Ejar for ${opts.operation}: ${(cause as Error).message}`, kind: 'unavailable', operation: opts.operation });
    } finally {
      clearTimeout(timer);
    }

    if (bytes) return { status: response.status, body: bytes as unknown as T };
    let parsed: unknown = null;
    if (text) {
      try { parsed = JSON.parse(text); } catch { parsed = null; }
    }
    if (!response.ok) throw errorFromResponse(opts.operation, response.status, parsed);
    if (text && parsed === null) {
      throw new EjarError({ message: `Ejar sent an unreadable answer for ${opts.operation}.`, kind: 'unexpected', operation: opts.operation, httpStatus: response.status });
    }
    return { status: response.status, body: parsed as T };
  }

  private async applyAuth(headers: Record<string, string>, operation: string): Promise<void> {
    const auth = this.connection.auth;
    if (auth.mode === 'gateway') {
      // UAT-03 §7 names a Client ID and Secret but not the header names; they are configurable.
      headers[auth.clientIdHeader ?? 'client_id'] = auth.clientId;
      headers[auth.clientSecretHeader ?? 'client_secret'] = auth.clientSecret;
      return;
    }
    if (operation === 'Login') return;
    // UAT-04: the JWT goes in Authorization as is, with no "Bearer" prefix.
    headers.Authorization = await this.getToken();
  }

  private async getToken(): Promise<string> {
    if (this.token) return this.token;
    if (!this.tokenPromise) {
      this.tokenPromise = this.login().finally(() => { this.tokenPromise = null; });
    }
    this.token = await this.tokenPromise;
    return this.token;
  }

  private async login(): Promise<string> {
    const auth = this.connection.auth;
    if (auth.mode !== 'api_user') throw new Error('Login is only used in api_user mode.');
    const res = await this.once<{ token?: unknown }>({
      operation: 'Login',
      method: 'POST',
      url: this.connection.directBaseUrl.replace(/\/+$/, '') + '/api/v1/auth/api_users/login',
      json: { data: { attributes: { username: auth.username, password: auth.password } } },
    });
    const token = res.body?.token;
    if (typeof token !== 'string' || !token) {
      throw new EjarError({ message: 'Ejar login answered without a token.', kind: 'auth', operation: 'Login', httpStatus: res.status });
    }
    return token;
  }
}
