// hq-sales: the sales area's server-side helpers, on wd-control only (docs/hq/sales.md).
//
//   POST /hq-sales/file-url     {id}             a 10-minute link to one company file
//   POST /hq-sales/file-delete  {id}             lets a file go and removes its stored object
//   POST /hq-sales/transcribe   {fileId, check?} a voice note to text with fal's wizper
//
// Called only by HQ with the operator's session: every call runs in the database as that operator (hq_sales_*
// functions check the permission and the second factor), and the service role here only signs links, removes objects
// the database let go, and writes the transcriber's answer (public.hq_sales_transcript_result). JWT verification is off
// on Control's stack: the session is checked by the database. Release with scripts/fleet/stack-functions.mjs --control.
// Secrets: FLEET_CONTROL_REF (must name this project), FAL_KEY (without it transcription answers 503
// transcription_not_set_up), optional HQ_DEV_ORIGINS (HQ's address, shared with hq-dev).
import { createClient } from 'npm:@supabase/supabase-js@2.103.3';
import { keyBelongsTo, projectOriginFor } from '../_shared/projectOrigin.ts';
import { SalesFunctionError, createSales, refusalCode, refusalStatus } from './core.mjs';

const BUCKET = 'hq-sales';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function corsFor(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const allowed = (Deno.env.get('HQ_DEV_ORIGINS') || 'https://hq.wassel.re').split(',').map((value) => value.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

const reply = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });

Deno.serve(async (request) => {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const ref = Deno.env.get('FLEET_CONTROL_REF') || '';
  const origin = Deno.env.get('APP_DATA_ORIGIN') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!/^[a-z0-9]{20}$/.test(ref) || url !== projectOriginFor(ref, origin) || !keyBelongsTo(ref, origin, serviceKey)) return reply(503, { error: 'unavailable' });
  const cors = corsFor(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' }, { Allow: 'POST', ...cors });

  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  if (!bearer) return reply(401, { error: 'unauthorized' }, cors);
  const path = new URL(request.url).pathname.replace(/^.*?\/hq-sales(?=\/|$)/, '');
  if (Number(request.headers.get('content-length') ?? '0') > 10_000) return reply(413, { error: 'too_large' }, cors);
  let body: unknown;
  try {
    body = JSON.parse((await request.text()).slice(0, 10_000) || '{}');
  } catch {
    return reply(400, { error: 'invalid_json' }, cors);
  }

  const timed = (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(25_000) });
  const service = createClient(url, serviceKey, { auth: { persistSession: false }, global: { fetch: timed } });
  const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') || '', {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${bearer}` }, fetch: timed },
  });

  const sales = createSales({
    rpc: async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await user.rpc(name, args);
      if (error) {
        const code = refusalCode(error);
        if (code === 'failed') console.error(JSON.stringify({ at: 'hq-sales', rpc: name, sqlstate: error.code ?? null, message: String(error.message ?? '').slice(0, 300) }));
        throw new SalesFunctionError(code, refusalStatus(code));
      }
      return data;
    },
    saveResult: async (args: Record<string, unknown>) => {
      const { error } = await service.rpc('hq_sales_transcript_result', args);
      if (error) console.error(`[hq-sales] transcript result not saved: ${error.message}`);
    },
    signed: async (objectPath: string, seconds: number) => {
      const { data, error } = await service.storage.from(BUCKET).createSignedUrl(objectPath, seconds);
      if (error || !data?.signedUrl) throw new SalesFunctionError('file_not_stored', 404);
      return data.signedUrl;
    },
    remove: async (paths: string[]) => {
      const { error } = await service.storage.from(BUCKET).remove(paths);
      if (error) console.error(`[hq-sales] stored object not removed: ${error.message}`);
    },
    fetch,
    falKey: Deno.env.get('FAL_KEY') || '',
    // The voice note's text is followed after the answer; without the runtime's waitUntil the page's check finishes it.
    background: (work: Promise<unknown>) => {
      const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(work.catch(() => undefined));
    },
  });
  const answer = await sales.handle(path, body);
  return reply(answer.status, answer.body, cors);
});
