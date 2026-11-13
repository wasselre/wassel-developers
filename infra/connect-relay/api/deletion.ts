// Meta's Data Deletion Request Callback and its status page (docs/marketing/providers/meta-data-deletion.md).
//   POST /data-deletion/meta              Meta posts signed_request; answers { url, confirmation_code }
//   GET  /data-deletion/status?code=<c>   the person's page for that confirmation code
// The relay stays stateless: it forwards a signed request to every company in DATA_DELETION_COMPANY_ORIGINS
// and asks them again for the status page. Each company deletes what it holds and keeps the code.
import { relayOriginAllowed } from './index.js';
import { deletionKey, DELETION_SIGNATURE_HEADER, signDeletionBody } from './deletionSignature.js';
import { parseMetaSignedRequest, SignedRequestError } from './signedRequest.js';

export const config = { runtime: 'edge' };

export const PUBLIC_DELETION_PAGE = 'https://wassel.re/data-deletion';
const DEFAULT_RELAY_ORIGIN = 'https://connect.wassel.re';
const COMPANY_PATH = '/api/platform-data/deletion';
const CODE = /^[0-9a-f]{20}$/;
const COMPANY_TIMEOUT_MS = 10_000;
const MAX_COMPANIES = 200;

type Env = Record<string, string | undefined>;
type CompanyAnswer = { ok: true; known: boolean; status: string | null } | { ok: false };

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The same request (same person, same issued_at) always gets the same code, so a retry finds the first result. */
export async function confirmationCode(stateSecret: string, userId: string, issuedAt: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', await deletionKey(stateSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`meta:${userId}:${issuedAt}`));
  return hex(new Uint8Array(digest)).slice(0, 20);
}

/** Companies that may hold platform data. Each must pass the same origin rule as the OAuth return. */
export function companyOrigins(env: Env): string[] | null {
  const listed = (env.DATA_DELETION_COMPANY_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean);
  if (!listed.length || listed.length > MAX_COMPANIES) return null;
  if (listed.some(origin => !relayOriginAllowed(origin, env.CONNECT_ALLOWED_ORIGINS ?? ''))) return null;
  return [...new Set(listed)];
}

function relayOrigin(env: Env): string {
  const configured = env.CONNECT_RELAY_ORIGIN?.trim();
  if (!configured) return DEFAULT_RELAY_ORIGIN;
  try {
    const url = new URL(configured);
    return url.protocol === 'https:' && configured === url.origin ? url.origin : DEFAULT_RELAY_ORIGIN;
  } catch {
    return DEFAULT_RELAY_ORIGIN;
  }
}

export function statusUrl(env: Env, code: string): string {
  const url = new URL('/data-deletion/status', relayOrigin(env));
  url.searchParams.set('code', code);
  return url.toString();
}

async function askCompany(origin: string, secret: string, body: Record<string, string>, fetcher: typeof fetch): Promise<CompanyAnswer> {
  const raw = JSON.stringify(body);
  try {
    const response = await fetcher(new URL(COMPANY_PATH, origin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DELETION_SIGNATURE_HEADER]: await signDeletionBody(secret, raw) },
      body: raw,
      redirect: 'manual',
      signal: AbortSignal.timeout(COMPANY_TIMEOUT_MS),
    });
    if (!response.ok) return { ok: false };
    const answer = await response.json().catch(() => null) as { known?: unknown; status?: unknown } | null;
    if (!answer || typeof answer.known !== 'boolean') return { ok: false };
    return { ok: true, known: answer.known, status: typeof answer.status === 'string' ? answer.status : null };
  } catch {
    return { ok: false };
  }
}

function enabled(env: Env): boolean {
  return env.META_DATA_DELETION_ENABLED === 'true' && Boolean(env.META_APP_SECRET) && Boolean(env.APP_CONNECT_STATE_SECRET);
}

async function readSignedRequest(req: Request): Promise<string | null> {
  const type = (req.headers.get('Content-Type') ?? '').toLowerCase();
  const raw = await req.text().catch(() => '');
  if (!raw || raw.length > 16_384) return null;
  if (type.startsWith('application/json')) {
    try {
      const value = (JSON.parse(raw) as Record<string, unknown>).signed_request;
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  }
  const form = new URLSearchParams(raw);
  const values = form.getAll('signed_request');
  return values.length === 1 ? values[0]! : null;
}

export async function metaDeletionCallback(req: Request, env: Env = process.env, fetcher: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!enabled(env)) return json(503, { error: 'data_deletion_unavailable' });
  const origins = companyOrigins(env);
  if (!origins) return json(503, { error: 'data_deletion_unavailable' });
  const signedRequest = await readSignedRequest(req);
  if (!signedRequest) return json(400, { error: 'invalid_signed_request' });

  let parsed;
  try {
    parsed = await parseMetaSignedRequest(signedRequest, env.META_APP_SECRET!);
  } catch (error) {
    return json(error instanceof SignedRequestError && error.reason === 'bad_signature' ? 401 : 400, { error: 'invalid_signed_request' });
  }

  const secret = env.APP_CONNECT_STATE_SECRET!;
  const code = await confirmationCode(secret, parsed.user_id, parsed.issued_at);
  const body = {
    action: 'delete',
    platform: 'meta',
    provider_user_id: parsed.user_id,
    confirmation_code: code,
    requested_at: new Date(parsed.issued_at * 1000).toISOString(),
  };
  const answers = await Promise.all(origins.map(origin => askCompany(origin, secret, body, fetcher)));
  // Confirm only when every company has finished; otherwise Meta sees a failure, not a false confirmation.
  if (answers.some(answer => !answer.ok || answer.status !== 'completed')) return json(502, { error: 'deletion_incomplete' });
  return Response.json({ url: statusUrl(env, code), confirmation_code: code }, {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export type DeletionState = 'completed' | 'in_progress' | 'failed' | 'not_found';

export function combineAnswers(answers: readonly CompanyAnswer[]): DeletionState {
  if (answers.some(answer => answer.ok && answer.known && answer.status === 'failed')) return 'failed';
  if (answers.length && answers.every(answer => answer.ok && answer.known && answer.status === 'completed')) return 'completed';
  if (answers.every(answer => answer.ok && !answer.known)) return 'not_found';
  return 'in_progress';
}

const COPY: Record<DeletionState, { ar: string; en: string }> = {
  completed: {
    ar: 'اكتمل حذف بياناتك. حُذفت رموز الوصول وسجلات الحسابات المتصلة التي حصلت عليها وصل من حسابك في Meta.',
    en: 'Your data has been deleted. The access tokens and connected-account records Wassel received from your Meta account were removed.',
  },
  in_progress: {
    ar: 'طلبك قيد التنفيذ. أعد فتح هذه الصفحة لاحقاً لمعرفة حالته.',
    en: 'Your request is being processed. Open this page again later to see its status.',
  },
  failed: {
    ar: 'تعذر إكمال الحذف. تواصل معنا عبر صفحة حذف البيانات وأرسل رمز التأكيد أدناه.',
    en: 'The deletion could not be completed. Contact us through the data deletion page and include the confirmation code below.',
  },
  not_found: {
    ar: 'لم نجد طلب حذف بهذا الرمز. تأكد من الرابط أو تواصل معنا عبر صفحة حذف البيانات.',
    en: 'We found no deletion request with this code. Check the link, or contact us through the data deletion page.',
  },
};

const TITLES: Record<DeletionState, { ar: string; en: string }> = {
  completed: { ar: 'اكتمل الحذف', en: 'Deletion complete' },
  in_progress: { ar: 'الحذف قيد التنفيذ', en: 'Deletion in progress' },
  failed: { ar: 'تعذر إكمال الحذف', en: 'Deletion not completed' },
  not_found: { ar: 'لم يُعثر على الطلب', en: 'Request not found' },
};

function statusPage(httpStatus: number, state: DeletionState, code: string | null): Response {
  const title = TITLES[state];
  const copy = COPY[state];
  const codeLine = code ? `<p>رمز التأكيد: <bdi>${code}</bdi></p>` : '';
  const codeLineEn = code ? `<p>Confirmation code: <bdi>${code}</bdi></p>` : '';
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + `<title>${title.ar} | ${title.en}</title></head><body><main>`
    + `<h1>${title.ar}</h1><p>${copy.ar}</p>${codeLine}<p><a href="${PUBLIC_DELETION_PAGE}">سياسة حذف البيانات في وصل</a></p>`
    + `<section lang="en" dir="ltr"><h2>${title.en}</h2><p>${copy.en}</p>${codeLineEn}<p><a href="${PUBLIC_DELETION_PAGE}">Wassel data deletion</a></p></section>`
    + '</main></body></html>';
  return new Response(html, {
    status: httpStatus,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export async function deletionStatusPage(req: Request, env: Env = process.env, fetcher: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'GET') return statusPage(405, 'not_found', null);
  const codes = new URL(req.url).searchParams.getAll('code');
  const code = codes.length === 1 && CODE.test(codes[0]!) ? codes[0]! : null;
  if (!code) return statusPage(400, 'not_found', null);
  const origins = companyOrigins(env);
  if (!enabled(env) || !origins) return statusPage(503, 'in_progress', code);
  const answers = await Promise.all(origins.map(origin => askCompany(origin, env.APP_CONNECT_STATE_SECRET!, { action: 'status', confirmation_code: code }, fetcher)));
  const state = combineAnswers(answers);
  return statusPage(state === 'not_found' ? 404 : 200, state, code);
}

export async function deletionHandler(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (path === '/data-deletion/meta') return metaDeletionCallback(req);
  if (path === '/data-deletion/status') return deletionStatusPage(req);
  return json(404, { error: 'not_found' });
}

export default deletionHandler;
