// hq-notify: sends Wassel HQ's notices to phones and by email, and takes answers by email back into their discussion
// (docs/hq/products.md). Off until HQ_NOTIFY_ENABLED is 'true'.
//
//   POST /hq-notify/tick      the database clock (control_private.hq_notify_tick), Bearer = Vault secret hq_notify_secret
//   POST /hq-notify/inbound   Resend's email.received webhook, checked by its signature (HQ_NOTIFY_INBOUND_SECRET)
//   GET  /hq-notify/health
//
// JWT verification is off for this function: the clock and Resend hold no HQ session. Each path checks its own secret.
// The database decides who is told and who may answer. Outside calls: the browsers' push services and api.resend.com.
import { createClient } from 'npm:@supabase/supabase-js@2.103.3';
import webpush from 'npm:web-push@3.6.7';
import { receiveAnswer, sendDue, signedByResend } from './core.mjs';

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const env = (name: string) => Deno.env.get(name)?.trim() || undefined;
const MAX_BODY = 200_000;

async function sameSecret(received: string, expected: string): Promise<boolean> {
  const [left, right] = await Promise.all([received, expected].map(async (value) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))));
  let difference = 0;
  for (let index = 0; index < left!.length; index += 1) difference |= left![index]! ^ right![index]!;
  return difference === 0;
}

async function resend(path: string, init: RequestInit = {}): Promise<Response> {
  const key = env('RESEND_API_KEY');
  if (!key) throw new Error('RESEND_API_KEY is not set');
  return await fetch(`https://api.resend.com${path}`, {
    ...init, signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'wassel-hq/1.0' },
  });
}
const sendEmail = async (message: unknown) => {
  const response = await resend('/emails', { method: 'POST', body: JSON.stringify(message) });
  await response.body?.cancel();
  return response.ok;
};

Deno.serve(async (request) => {
  const path = new URL(request.url).pathname;
  const enabled = env('HQ_NOTIFY_ENABLED') === 'true';
  if (request.method === 'GET' && path.endsWith('/health')) return reply(200, { ok: true, enabled });
  if (!enabled) return reply(503, { error: 'off' });
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return reply(503, { error: 'not_configured' });
  const db = createClient(url, serviceKey, { auth: { persistSession: false }, global: { headers: { 'x-wassel-service': 'edge:hq-notify' } } });
  const from = env('HQ_NOTIFY_FROM');
  const replyDomain = env('HQ_NOTIFY_REPLY_DOMAIN');

  try {
    if (path.endsWith('/tick')) {
      const { data: secret, error } = await db.schema('control_private').rpc('secret_get', { p_name: 'hq_notify_secret' });
      const bearer = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('authorization') ?? '')?.[1];
      if (error || typeof secret !== 'string' || !secret || !bearer || !await sameSecret(bearer, secret)) return reply(401, { error: 'unauthorized' });
      const { data: setting } = await db.from('control_settings').select('value').eq('key', 'hq_push_public_key').maybeSingle();
      const publicKey = setting?.value as string | undefined;
      const privateKey = env('HQ_PUSH_PRIVATE_KEY');
      const subject = env('HQ_PUSH_SUBJECT');
      const result = await sendDue({
        settings: { from, origin: env('HQ_ORIGIN'), replyDomain },
        claim: async () => {
          const { data, error: failed } = await db.rpc('hq_notify_claim', { p_limit: 50 });
          if (failed) throw new Error('claim failed');
          return data;
        },
        push: async (device: { endpoint: string; p256dh: string; auth: string }, payload: unknown) => {
          if (!publicKey || !privateKey || !subject) return 'failed';
          try {
            await webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(payload), {
              TTL: 86_400, urgency: 'high', timeout: 8000, vapidDetails: { subject, publicKey, privateKey },
            });
            return 'ok';
          } catch (sendError) {
            const status = (sendError as { statusCode?: number }).statusCode;
            return status === 404 || status === 410 ? 'gone' : 'failed';
          }
        },
        email: sendEmail,
        done: async (id: string, channel: string, ok: boolean, gone: string[]) => {
          const { error: failed } = await db.rpc('hq_notify_done', { p_id: id, p_channel: channel, p_ok: ok, p_gone: gone });
          if (failed) console.error('hq-notify: a result was not recorded');
        },
      });
      return reply(200, result);
    }

    if (path.endsWith('/inbound')) {
      const body = await request.text();
      if (body.length > MAX_BODY) return reply(413, { error: 'too_large' });
      if (!await signedByResend(body, request.headers, env('HQ_NOTIFY_INBOUND_SECRET'))) return reply(401, { error: 'unauthorized' });
      const result = await receiveAnswer(JSON.parse(body), {
        replyDomain,
        fetchEmail: async (id: string) => {
          const response = await resend(`/emails/receiving/${encodeURIComponent(id)}`);
          if (!response.ok) throw new Error('email not read');
          return await response.json();
        },
        post: async (token: string, sender: string, text: string, key: string) => {
          const { error } = await db.rpc('hq_notify_email_reply', { p_token: token, p_from: sender, p_text: text, p_key: key });
          if (!error) return null;
          // A refusal has a code of its own; anything else is a failure, so Resend tries again.
          if (!/^[a-z_]+$/i.test(error.message)) throw new Error('answer not saved');
          return error.message;
        },
        tell: async (to: string, text: string) => { if (from) await sendEmail({ from, to: [to], subject: 'لم يُنشر ردك | Your answer was not posted', text }); },
      });
      return reply(200, result);
    }
    return reply(404, { error: 'not_found' });
  } catch (error) {
    // Never the content: only which step failed.
    console.error(`hq-notify: ${error instanceof Error ? error.message.slice(0, 120) : 'failed'}`);
    return reply(500, { error: 'failed' });
  }
});
