// Meta's Data Deletion Request Callback and its status page (docs/marketing/providers/meta-data-deletion.md).
//   POST /data-deletion/meta              Meta posts signed_request; answers { url, confirmation_code }
//   GET  /data-deletion/status?code=<c>   the person's page for that confirmation code
// The relay stays stateless: it forwards a signed request to every company in DATA_DELETION_COMPANY_ORIGINS
// and asks them again for the status page. Each company deletes what it holds and keeps the code.
import { relayOriginAllowed } from './index.js';
import { deletionConfirmationCode, DELETION_SIGNATURE_HEADER, signDeletionBody } from './deletionSignature.js';
import { parseMetaSignedRequest, SignedRequestError } from './signedRequest.js';

// Pinned to Mumbai with the OAuth return (see index.ts), so the relay runs in one country.
export const config = { runtime: 'edge', regions: ['bom1'] };

export const PUBLIC_DELETION_PAGE = 'https://wassel.re/data-deletion';
const DEFAULT_RELAY_ORIGIN = 'https://connect.wassel.re';
const COMPANY_PATH = '/api/platform-data/deletion';
const CODE = /^[0-9a-f]{20}$/;
const COMPANY_TIMEOUT_MS = 10_000;
const MAX_COMPANIES = 200;

type Env = Record<string, string | undefined>;
export type CompanyAnswer = { ok: true; known: boolean; status: string | null; held: boolean } | { ok: false };

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

/** The same request (same person, same issued_at) always gets the same code, so a retry finds the first result. */
export function confirmationCode(stateSecret: string, userId: string, issuedAt: number): Promise<string> {
  return deletionConfirmationCode(stateSecret, 'meta', userId, issuedAt);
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

export async function askCompany(origin: string, secret: string, body: Record<string, string>, fetcher: typeof fetch): Promise<CompanyAnswer> {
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
    const answer = await response.json().catch(() => null) as { known?: unknown; status?: unknown; held?: unknown } | null;
    if (!answer || typeof answer.known !== 'boolean') return { ok: false };
    return { ok: true, known: answer.known, status: typeof answer.status === 'string' ? answer.status : null, held: answer.held === true };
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

/** The code Meta is given is a tracking code; whether the data is gone is what the status page says. */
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
  // Every company must have recorded the request: finished, or held for a check by hand (`unverified`, which the
  // status page says plainly). A company that did not answer, or failed, means Meta gets a failure instead.
  if (answers.some(answer => !answer.ok || !answer.known || !['completed', 'unverified'].includes(answer.status ?? ''))) {
    return json(502, { error: 'deletion_incomplete' });
  }
  return json(200, { url: statusUrl(env, code), confirmation_code: code });
}

export type DeletionState = 'completed' | 'no_data' | 'unverified' | 'in_progress' | 'failed' | 'not_found' | 'unavailable' | 'bad_code';

export function combineAnswers(answers: readonly CompanyAnswer[]): DeletionState {
  if (!answers.length || answers.some(answer => !answer.ok)) return 'unavailable';
  const known = answers.filter((answer): answer is Extract<CompanyAnswer, { ok: true }> => answer.ok && answer.known);
  if (known.some(answer => answer.status === 'failed')) return 'failed';
  if (!known.length) return 'not_found';
  if (known.length < answers.length) return 'in_progress';
  if (known.some(answer => answer.status === 'unverified')) return 'unverified';
  if (known.every(answer => answer.status === 'completed')) return known.some(answer => answer.held) ? 'completed' : 'no_data';
  return 'in_progress';
}

type PageText = { title: [string, string]; body: [string, string] };

const PAGES: Record<DeletionState, PageText> = {
  completed: {
    title: ['اكتمل الحذف', 'Deletion complete'],
    body: [
      'حُذفت بياناتك: رموز الوصول وسجلات الحسابات المتصلة التي حصلت عليها وصل من حسابك في Meta.',
      'Your data has been deleted: the access tokens and connected-account records Wassel received from your Meta account.',
    ],
  },
  no_data: {
    title: ['لا نحتفظ ببيانات لهذا الحساب', 'No data held'],
    body: [
      'لا نحتفظ بأي بيانات مرتبطة بحساب Meta هذا. لا يلزم شيء آخر.',
      'We hold no data linked to this Meta account. Nothing else is needed.',
    ],
  },
  unverified: {
    title: ['الطلب قيد المراجعة', 'Request under review'],
    body: [
      'حُذف كل ما وجدناه مرتبطاً بحسابك. بقيت لدينا حسابات متصلة لا نعرف من ربطها، فيراجعها فريق وصل يدوياً. أعد فتح هذه الصفحة لاحقاً.',
      'Everything we found linked to your account was deleted. Some connected accounts remain whose owner we cannot tell, so the Wassel team is checking them by hand. Open this page again later.',
    ],
  },
  in_progress: {
    title: ['الحذف قيد التنفيذ', 'Deletion in progress'],
    body: [
      'لم يكتمل طلبك في كل الأماكن بعد. أعد فتح هذه الصفحة لاحقاً لمعرفة حالته.',
      'Your request has not finished everywhere yet. Open this page again later to see its status.',
    ],
  },
  failed: {
    title: ['تعذر إكمال الحذف', 'Deletion not completed'],
    body: [
      'تعذر إكمال الحذف. تواصل معنا عبر صفحة حذف البيانات وأرسل رمز التأكيد أدناه.',
      'The deletion could not be completed. Contact us through the data deletion page and include the confirmation code below.',
    ],
  },
  not_found: {
    title: ['لم يُعثر على الطلب', 'Request not found'],
    body: [
      'لم نجد طلب حذف بهذا الرمز. تأكد من الرابط أو تواصل معنا عبر صفحة حذف البيانات.',
      'We found no deletion request with this code. Check the link, or contact us through the data deletion page.',
    ],
  },
  unavailable: {
    title: ['تعذر عرض الحالة الآن', 'Status unavailable right now'],
    body: [
      'لا نستطيع التحقق من حالة طلبك الآن. لم يُفقد شيء؛ أعد فتح هذه الصفحة بعد قليل.',
      'We cannot check your request right now. Nothing is lost; open this page again in a little while.',
    ],
  },
  bad_code: {
    title: ['الرابط ناقص', 'Incomplete link'],
    body: [
      'هذا الرابط لا يحمل رمز تأكيد صحيحاً. افتح الرابط الذي أعطتك إياه Meta كما هو، أو تواصل معنا عبر صفحة حذف البيانات.',
      'This link has no valid confirmation code. Open the link Meta gave you exactly as it is, or contact us through the data deletion page.',
    ],
  },
};

const METHOD_PAGE: PageText = {
  title: ['طريقة طلب غير مدعومة', 'Request method not supported'],
  body: ['افتح هذه الصفحة من المتصفح.', 'Open this page in a browser.'],
};

// Only colours from the design standard's set (B1); system Arabic fonts; no external resources.
export const STATUS_STYLE = [
  'body{margin:0;background:#F8F5E9;color:#302820;font-family:"SF Arabic","Geeza Pro","Segoe UI","Noto Sans Arabic",Tahoma,system-ui,sans-serif;font-size:17px;line-height:1.7}',
  'main{max-width:40rem;margin:0 auto;padding:2rem 1rem}',
  '.brand{color:#6B4226;font-weight:700;font-size:16px;margin:0 0 1.5rem}',
  'h1,h2{font-size:22px;line-height:1.4;margin:0 0 .75rem}',
  'section{background:#FFFFFF;border:1px solid rgba(107,66,38,0.14);border-radius:16px;padding:1.25rem;margin:0 0 1rem}',
  'code{display:inline-block;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:18px;background:#E8D9C0;border-radius:8px;padding:.25rem .5rem;direction:ltr;unicode-bidi:isolate}',
  'a{color:#6B4226}',
].join('');

let styleHash: Promise<string> | null = null;
function styleSource(): Promise<string> {
  styleHash ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(STATUS_STYLE)).then(digest => {
    let binary = '';
    for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
    return `'sha256-${btoa(binary)}'`;
  });
  return styleHash;
}

export function groupedCode(code: string): string {
  return code.match(/.{1,4}/g)!.join(' ');
}

async function page(httpStatus: number, content: PageText, code: string | null): Promise<Response> {
  const shown = code ? groupedCode(code) : '';
  const codeAr = code ? `<p>رمز التأكيد: <code>${shown}</code></p>` : '';
  const codeEn = code ? `<p>Confirmation code: <code>${shown}</code></p>` : '';
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + `<title>${content.title[0]} | ${content.title[1]}</title><style>${STATUS_STYLE}</style></head><body><main>`
    + '<p class="brand">وصل · Wassel</p>'
    + `<section role="status"><h1>${content.title[0]}</h1><p>${content.body[0]}</p>${codeAr}<p><a href="${PUBLIC_DELETION_PAGE}">سياسة حذف البيانات في وصل</a></p></section>`
    + `<section lang="en" dir="ltr"><h2>${content.title[1]}</h2><p>${content.body[1]}</p>${codeEn}<p><a href="${PUBLIC_DELETION_PAGE}">Wassel data deletion</a></p></section>`
    + '</main></body></html>';
  return new Response(html, {
    status: httpStatus,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; style-src ${await styleSource()}; base-uri 'none'; frame-ancestors 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

// Best-effort throttles, per edge instance: a short memo per code so repeated views ask the companies once,
// and a per-address limit on views that would ask them.
const MEMO_MS = 30_000;
const LIMIT_WINDOW_MS = 60_000;
const LIMIT_PER_WINDOW = 20;
const memo = new Map<string, { state: DeletionState; until: number }>();
const views = new Map<string, { count: number; until: number }>();

export function resetStatusThrottles(): void {
  memo.clear();
  views.clear();
}

function clientAddress(req: Request): string {
  return req.headers.get('x-real-ip')?.trim() || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

function overLimit(address: string, now: number): boolean {
  const entry = views.get(address);
  if (!entry || entry.until <= now) {
    if (views.size > 10_000) views.clear();
    views.set(address, { count: 1, until: now + LIMIT_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > LIMIT_PER_WINDOW;
}

export async function deletionStatusPage(req: Request, env: Env = process.env, fetcher: typeof fetch = fetch, now = Date.now()): Promise<Response> {
  if (req.method !== 'GET') return page(405, METHOD_PAGE, null);
  const codes = new URL(req.url).searchParams.getAll('code');
  const code = codes.length === 1 && CODE.test(codes[0]!) ? codes[0]! : null;
  if (!code) return page(400, PAGES.bad_code, null);
  const origins = companyOrigins(env);
  if (!enabled(env) || !origins) return page(503, PAGES.unavailable, code);

  const remembered = memo.get(code);
  let state: DeletionState;
  if (remembered && remembered.until > now) {
    state = remembered.state;
  } else {
    if (overLimit(clientAddress(req), now)) return page(429, PAGES.unavailable, code);
    const answers = await Promise.all(origins.map(origin => askCompany(origin, env.APP_CONNECT_STATE_SECRET!, { action: 'status', confirmation_code: code }, fetcher)));
    state = combineAnswers(answers);
    if (memo.size > 10_000) memo.clear();
    memo.set(code, { state, until: now + MEMO_MS });
  }
  const httpStatus = state === 'not_found' ? 404 : state === 'unavailable' ? 503 : 200;
  return page(httpStatus, PAGES[state], code);
}

export async function deletionHandler(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (path === '/data-deletion/meta') return metaDeletionCallback(req);
  if (path === '/data-deletion/status') return deletionStatusPage(req);
  return json(404, { error: 'not_found' });
}

export default deletionHandler;
