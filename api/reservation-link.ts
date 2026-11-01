import { isolatedHandler } from './_lib/isolation.js';
/**
 * POST /api/reservation-link — digital reservation signing (docs/reservation-signing.md).
 *
 * Customer actions (no account; the secret link token is in the body):
 *   open · send_code · verify · view · sign · receipt_url · receipt_done · copy
 * A verified code starts a 30-minute session in an http-only cookie limited to
 * this route. While APP_RESERVATION_CODE is not 'required' (owner,
 * 2026-10-25: WhatsApp codes are blocked for now), opening the secret link starts
 * that session itself (app_reservation_open_session, recorded as 'link_opened'). Every database step runs through app_reservation_public (service
 * role only), which checks the link, the session, the reservation state and the
 * rate limits. Codes, links and sessions are stored only as SHA-256 hashes.
 *
 * Staff actions (signed-in, the caller's own access decides):
 *   staff_send_link · staff_send_copy — make a fresh link and send it to the
 *   phone frozen on the reservation.
 *   staff_test_code — whoever may edit the reservation form sends one code
 *   message to a Saudi mobile to check the WhatsApp (or SMS) setup.
 *
 * Messages go by official WhatsApp (Meta Cloud API templates) when it is set
 * up, else by SMS when that is set up (src/lib/isolation/reservationLink.ts).
 */
import { createClient } from '@supabase/supabase-js';
import { jsonError, jsonOk, verifySupabaseJWT, AuthError } from './_lib/auth.js';
import { makeServiceClient, serviceIdentityHeaders } from './_lib/serviceClient.js';
import { assertProjectUrl } from '../src/lib/isolation/policy.js';
import { reservationLinkFor } from '../src/lib/isolation/reservationLink.js';
import { sendSms, smsConfig, SmsError } from './_lib/sms.js';
import { sendWhatsAppTemplate, whatsappConfig, WhatsAppTemplateError } from './_lib/whatsappTemplates.js';
import { loadCompanyProfile } from './_lib/companyProfile.js';
import { companyDisplayName, type PublicCompanyProfile } from '../src/lib/companyProfile/format.js';

export const config = {
  runtime: 'edge',
  regions: ['bom1'], // next to the Mumbai database; see docs/database-region.md
};

const COOKIE = 'app_rl';
const BUCKET = 'wassel-files';
const MAX_BODY = 600_000; // a drawn signature as PNG
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
/** A uniformly random 6-digit code. */
export function newCode(): string {
  const buf = new Uint32Array(1);
  let v: number;
  do { crypto.getRandomValues(buf); v = buf[0]!; } while (v >= 4_294_000_000);
  return String(v % 1_000_000).padStart(6, '0');
}
const TOKEN = /^[0-9a-f]{64}$/;

function clientInfo(req: Request) {
  const ip = (req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim().slice(0, 100);
  return { ip, user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300) };
}
function sessionCookie(req: Request): string | null {
  const m = (req.headers.get('cookie') ?? '').match(/(?:^|;\s*)app_rl=([0-9a-f]{64})/);
  return m ? m[1]! : null;
}
function withCookie(res: Response, session: string): Response {
  const headers = new Headers(res.headers);
  headers.append('Set-Cookie', `${COOKIE}=${session}; Path=/api/reservation-link; HttpOnly; Secure; SameSite=Strict; Max-Age=1800`);
  return new Response(res.body, { status: res.status, headers });
}
/** Texts carry the company's own name; a company with no name yet sends them without one. */
export function smsText(company: PublicCompanyProfile) {
  const name = companyDisplayName(company, 'ar');
  const from = name ? `${name}: ` : '';
  return {
    code: (code: string) => `رمز التحقق لنموذج الحجز${name ? ` من ${name}` : ''}: ${code}\nصالح لمدة 5 دقائق. لا تشاركه مع أحد.`,
    link: (url: string) => `${from}نموذج حجز الوحدة جاهز للمراجعة والتوقيع:\n${url}`,
    copy: (url: string) => `${from}نسختك الموقعة من نموذج الحجز جاهزة:\n${url}`,
  };
}

type Body = Record<string, unknown> & { action?: string; token?: string };
const sendFailed = (e: unknown) => e instanceof SmsError || e instanceof WhatsAppTemplateError;

/** Whether the customer must enter a phone code before the form opens. */
export function codeRequired(env: Record<string, string | undefined> = process.env): boolean {
  return env.APP_RESERVATION_CODE?.trim() === 'required';
}
/** How a code reaches the customer: official WhatsApp first, SMS as the backup. */
export function codeChannel(env: Record<string, string | undefined> = process.env): 'whatsapp' | 'sms' | null {
  return whatsappConfig(env) ? 'whatsapp' : smsConfig(env) ? 'sms' : null;
}
/** How staff send the link or the signed copy: the WhatsApp template for it, else SMS. */
export function linkChannel(kind: 'link' | 'copy', env: Record<string, string | undefined> = process.env): 'whatsapp_api' | 'sms' | null {
  const wa = whatsappConfig(env);
  if (wa && (kind === 'link' ? wa.linkTemplate : wa.copyTemplate)) return 'whatsapp_api';
  return smsConfig(env) ? 'sms' : null;
}

async function customer(req: Request, body: Body): Promise<Response> {
  const token = typeof body.token === 'string' ? body.token : '';
  if (!TOKEN.test(token)) return jsonOk({ state: 'gone' });
  const svc = makeServiceClient('api:reservation-link');
  if (!svc) return jsonError(500, 'Server database settings are missing.');
  const token_hash = await sha256(token);
  const info = clientInfo(req);
  const session = sessionCookie(req);
  const rpc = async (action: string, p: Record<string, unknown> = {}) => {
    const { data, error } = await svc.rpc('app_reservation_public', { p_action: action, p: { token_hash, ...info, ...p } });
    if (error) throw new Error(error.message);
    return (data ?? {}) as Record<string, unknown>;
  };

  switch (body.action) {
    case 'open': {
      const opened = await rpc('open');
      const signedIn = !!session && !(await rpc('view', { session_hash: await sha256(session) })).error;
      if (opened.state === 'active' && !signedIn && !codeRequired()) {
        const next = randomHex(32);
        const { data, error } = await svc.rpc('app_reservation_open_session', { p: { token_hash, ...info, session_hash: await sha256(next) } });
        if (error) throw new Error(error.message);
        if ((data as { ok?: boolean } | null)?.ok) return withCookie(jsonOk({ ...opened, code_channel: null, signed_in: true }), next);
      }
      return jsonOk({ ...opened, code_channel: codeRequired() ? codeChannel() : null, signed_in: signedIn });
    }
    case 'send_code': {
      const wa = whatsappConfig(), sms = smsConfig();
      if (!wa && !sms) return Response.json({ error: 'Sending codes is not switched on yet.', code: 'SEND_DISABLED' }, { status: 503 });
      const code = newCode();
      const issued = await rpc('issue_code', { code_hash: await sha256(`${token_hash}:${code}`) });
      if (issued.error) return jsonOk(issued);
      try {
        if (wa) await sendWhatsAppTemplate(wa, String(issued.phone), 'code', code);
        else await sendSms(sms!, String(issued.phone), smsText(await loadCompanyProfile(svc)).code(code));
      } catch (e) { return jsonError(sendFailed(e) ? (e as SmsError).status : 502, 'The code could not be sent; try again in a minute.'); }
      return jsonOk({ ok: true, channel: wa ? 'whatsapp' : 'sms' });
    }
    case 'verify': {
      const code = typeof body.code === 'string' ? body.code.replace(/\D/g, '') : '';
      if (code.length !== 6) return jsonOk({ error: 'wrong', remaining: null });
      const next = randomHex(32);
      const out = await rpc('verify_code', { code_hash: await sha256(`${token_hash}:${code}`), session_hash: await sha256(next) });
      return out.ok ? withCookie(jsonOk({ ok: true }), next) : jsonOk(out);
    }
  }
  if (!session) return jsonOk({ error: 'session' });
  const session_hash = await sha256(session);
  switch (body.action) {
    case 'view': return jsonOk(await rpc('view', { session_hash }));
    case 'sign':
      return jsonOk(await rpc('sign', { session_hash, name: body.name, image: body.image, document_hash: body.document_hash }));
    case 'receipt_url': {
      const target = await rpc('receipt_target', { session_hash, mime: body.mime, size: body.size });
      if (target.error) return jsonOk(target);
      const { data, error } = await svc.storage.from(BUCKET).createSignedUploadUrl(String(target.path));
      if (error || !data) return jsonError(502, 'Unable to prepare the upload.');
      return jsonOk({ file_id: target.file_id, path: data.path, token: data.token });
    }
    case 'receipt_done':
      return jsonOk(await rpc('receipt_attach', { session_hash, file_id: body.file_id, path: body.path }));
    case 'copy': {
      const copy = await rpc('copy', { session_hash });
      if (copy.error) return jsonOk(copy);
      const { data, error } = await svc.storage.from(String(copy.bucket)).createSignedUrl(String(copy.path), 300, { download: String(copy.name) });
      if (error || !data) return jsonError(502, 'Unable to prepare the download.');
      return jsonOk({ url: data.signedUrl });
    }
  }
  return jsonError(400, 'Unknown action.');
}

/** Staff: a fresh link made under the caller's own access, then sent to the reservation's phone. */
async function staffSend(req: Request, body: Body): Promise<Response> {
  await verifySupabaseJWT(req);
  const kind = body.action === 'staff_send_copy' ? 'copy' : 'link';
  const channel = linkChannel(kind);
  if (!channel) return Response.json({ error: 'Sending links is not switched on yet.', code: 'SEND_DISABLED' }, { status: 503 });
  const tx = typeof body.transaction_id === 'string' ? body.transaction_id : '';
  if (!/^[0-9a-f-]{36}$/.test(tx)) return jsonError(400, 'Choose a reservation.');
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return jsonError(500, 'Server database settings are missing.');
  const scoped = createClient(assertProjectUrl(url), anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('Authorization')!, ...serviceIdentityHeaders('api:reservation-link:staff') } },
  });
  const made = await scoped.rpc('app_reservation_staff', { p_action: 'create_link', p_tx: tx, p_payload: { channel } });
  if (made.error) return jsonError(400, made.error.message);
  const { token, phone, phone_masked } = made.data as { token: string; phone: string; phone_masked: string };
  const link = reservationLinkFor(token);
  try {
    if (channel === 'whatsapp_api') await sendWhatsAppTemplate(whatsappConfig()!, phone, kind, token);
    else {
      const text = smsText(await loadCompanyProfile(scoped));
      await sendSms(smsConfig()!, phone, kind === 'copy' ? text.copy(link) : text.link(link));
    }
  } catch (e) { return jsonError(sendFailed(e) ? (e as SmsError).status : 502, 'The message could not be sent; try again or send the link another way.'); }
  if (kind === 'copy') {
    const marked = await scoped.rpc('app_reservation_staff', { p_action: 'mark_copy_sent', p_tx: tx, p_payload: { channel } });
    if (marked.error) return jsonError(400, marked.error.message);
  }
  return jsonOk({ ok: true, phone_masked, channel });
}

/** Settings check: one code message to a number the form editor chooses (no reservation involved). */
async function staffTestCode(req: Request, body: Body): Promise<Response> {
  await verifySupabaseJWT(req);
  const digits = String(body.phone ?? '').replace(/\D/g, '');
  const phone = digits.startsWith('05') && digits.length === 10 ? `966${digits.slice(1)}` : digits.startsWith('9665') && digits.length === 12 ? digits : '';
  if (!phone) return jsonError(400, 'Enter a Saudi mobile number (05…).');
  const wa = whatsappConfig(), sms = smsConfig();
  if (!wa && !sms) return Response.json({ error: 'Sending codes is not switched on yet.', code: 'SEND_DISABLED' }, { status: 503 });
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return jsonError(500, 'Server database settings are missing.');
  const scoped = createClient(assertProjectUrl(url), anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('Authorization')!, ...serviceIdentityHeaders('api:reservation-link:test') } },
  });
  const form = await scoped.rpc('app_reservation_form_get');
  if (form.error || !(form.data as { can_edit?: boolean } | null)?.can_edit) return jsonError(403, 'Only an administrator or a sales manager can send a test.');
  try {
    if (wa) return jsonOk({ ok: true, channel: 'whatsapp', message_id: await sendWhatsAppTemplate(wa, phone, 'code', newCode()) });
    await sendSms(sms!, phone, smsText(await loadCompanyProfile(scoped)).code(newCode()));
    return jsonOk({ ok: true, channel: 'sms' });
  } catch (e) { return jsonError(sendFailed(e) ? (e as SmsError).status : 502, e instanceof Error ? e.message : 'The message could not be sent.'); }
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'POST required');
  const raw = await req.text();
  if (raw.length > MAX_BODY) return jsonError(413, 'Request too large.');
  let body: Body;
  try { body = JSON.parse(raw || '{}') as Body; } catch { return jsonError(400, 'invalid JSON body'); }
  try {
    const res = body.action === 'staff_send_link' || body.action === 'staff_send_copy' ? await staffSend(req, body)
      : body.action === 'staff_test_code' ? await staffTestCode(req, body) : await customer(req, body);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (e) {
    if (e instanceof AuthError) return jsonError(e.status, e.message);
    return jsonError(500, 'Something went wrong; try again.');
  }
}

export default isolatedHandler(handler);
