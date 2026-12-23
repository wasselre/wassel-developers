// hq-dev: the development space's connection for Claude and its server-side helpers, on wd-control only.
//
//   POST /hq-dev/mcp           MCP (JSON-RPC over HTTP), token in "Authorization: Bearer hqd_…"
//   POST /hq-dev/mcp/<token>   the same, for clients that take only a URL (claude.ai custom connectors)
//   POST /hq-dev/api           {op, args, area?} → one development-space operation (area "products": the product
//                              area, "flows": the Wassel map), Bearer token
//   POST /hq-dev/upload        {ownerKind, ownerId, role, name, mime, data(base64)}, Bearer token
//   POST /hq-dev/transcribe    {sourceId, fileId?, check?}, Bearer token or an HQ operator's session (from HQ)
//
// HQ itself calls /api and /transcribe with the operator's session: the database checks the operator, the key and the
// second factor, and the function then removes stored objects the database let go (a deleted file, source, ticket or
// view, a replaced picture), which the browser may not remove itself.
//
// Every operation runs in the database as the token's operator through public.hq_dev_connector (products:
// hq_products_connector, flows: hq_dev_flows_connector), or as the signed-in operator through public.hq_dev
// (hq_products, hq_dev_flows; second factor and permission checked there). JWT verification is off for every
// function on Control's stack: the token is checked here and in the database. Release it as docs/hq/dev-space.md says
// (stack-functions.mjs --control and the stack's install step; never the Supabase CLI's functions deploy while Control
// is moved). Secrets: FLEET_CONTROL_REF
// (must name this project), optional FAL_KEY (transcription stays off without it), optional HQ_DEV_ORIGINS.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.103.3';
import { keyBelongsTo, projectOriginFor } from '../_shared/projectOrigin.ts';
import {
  HqDevError, MAX_UPLOAD_BASE64, MAX_UPLOAD_BYTES, WIZPER, decodeUpload, handleMcp, jobKey, parseJobKey, refusalCode, storedName,
  wizperRequest, wizperText,
} from './core.mjs';

const BUCKET = 'hq-dev';
const FAL = 'https://queue.fal.run';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

type Run = (op: string, args?: Record<string, unknown>) => Promise<any>;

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

/**
 * Reads a JSON body of at most `limit` bytes; a larger one is refused with `tooLarge` (file_too_large for uploads).
 * An oversized body is read to its end and thrown away before the refusal: through the platform's gateway an answer
 * sent while the body is still arriving never reaches the sender, who then waits for a gateway timeout (REL-L5).
 */
async function readJson(request: Request, limit: number, tooLarge = 'too_large'): Promise<any> {
  const reader = request.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let over = Number(request.headers.get('content-length') ?? '0') > limit;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) over = true;
      if (!over) parts.push(value);
    }
  }
  if (over) throw new HqDevError(tooLarge, 413);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HqDevError('invalid_json');
  }
}

/** A refusal's HTTP status: access refusals are 403, a bad token 401, a missing row 404, anything else 400. */
function refusalStatus(code: string): number {
  if (code === 'invalid_token') return 401;
  if (code === 'permission_required' || code === 'second_factor_required') return 403;
  if (/_not_found$/.test(code)) return 404;
  if (code === 'version_conflict') return 409;
  return 400;
}

/** A database refusal as the connector reports it; an error that is not a bare refusal code is logged (never the arguments). */
function refusalFrom(error: { message?: string; code?: string }, op: string): HqDevError {
  const code = refusalCode(error);
  if (code === 'failed') console.error(JSON.stringify({ at: 'hq-dev', op, sqlstate: error?.code ?? null, message: String(error?.message ?? '').slice(0, 300) }));
  return new HqDevError(code, refusalStatus(code));
}

/** Storage's refusal of an upload in plain words: the type or the size, else a generic failure (logged). */
function uploadRefusal(error: { message?: string; statusCode?: string | number }): HqDevError {
  const text = String(error?.message ?? '');
  if (/mime|content.?type/i.test(text)) return new HqDevError('file_type_not_allowed', 400);
  if (/size|too large|exceed/i.test(text) || String(error?.statusCode) === '413') return new HqDevError('file_too_large', 400);
  console.error(JSON.stringify({ at: 'hq-dev', op: 'upload', message: text.slice(0, 300) }));
  return new HqDevError('upload_failed', 400);
}

Deno.serve(async (request) => {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const ref = Deno.env.get('FLEET_CONTROL_REF') || '';
  if (!/^[a-z0-9]{20}$/.test(ref) || url !== projectOriginFor(ref, Deno.env.get('APP_DATA_ORIGIN') || '') || !keyBelongsTo(ref, Deno.env.get('APP_DATA_ORIGIN') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')) return reply(503, { error: 'unavailable' });
  const cors = corsFor(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });

  const path = new URL(request.url).pathname.replace(/^.*?\/hq-dev(?=\/|$)/, '');
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(25_000) }) },
  });

  // Who is calling: a connector token (in the header, or in the MCP address), or an HQ session from the browser.
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  const pathToken = /^\/mcp\/(hqd_[0-9a-f]{64})$/.exec(path)?.[1];
  const token = pathToken ?? (bearer.startsWith('hqd_') ? bearer : '');
  let run: Run;
  let runProducts: Run;
  let runFlows: Run;
  if (token) {
    run = async (op, args = {}) => {
      const { data, error } = await service.rpc('hq_dev_connector', { p_token: token, p_op: op, p_args: args });
      if (error) throw refusalFrom(error, op);
      return data;
    };
    // The product area has its own dispatcher (control migration 20261223200000), checked the same way.
    runProducts = async (op, args = {}) => {
      const { data, error } = await service.rpc('hq_products_connector', { p_token: token, p_op: op, p_args: args });
      if (error) throw refusalFrom(error, op);
      return data;
    };
    // The Wassel map's flows have their own dispatcher too (control migration 20261202120000).
    runFlows = async (op, args = {}) => {
      const { data, error } = await service.rpc('hq_dev_flows_connector', { p_token: token, p_op: op, p_args: args });
      if (error) throw refusalFrom(error, op);
      return data;
    };
  } else if (bearer && (path === '/transcribe' || path === '/api')) {
    const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') || '', {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    run = async (op, args = {}) => {
      const { data, error } = await user.rpc('hq_dev', { p_op: op, p_args: args });
      if (error) throw refusalFrom(error, op);
      return data;
    };
    runProducts = async (op, args = {}) => {
      const { data, error } = await user.rpc('hq_products', { p_op: op, p_args: args });
      if (error) throw refusalFrom(error, op);
      return data;
    };
    runFlows = async (op, args = {}) => {
      const { data, error } = await user.rpc('hq_dev_flows', { p_op: op, p_args: args });
      if (error) throw refusalFrom(error, op);
      return data;
    };
  } else {
    return reply(401, { error: 'unauthorized' }, cors);
  }

  // Deleting a source, ticket, view, flow, station or file (or replacing a picture or a station's screen idea) returns the
  // stored paths the database let go; the objects go with them.
  const cleaning = (runner: Run): Run => async (op, args = {}) => {
    const result = await runner(op, args);
    const paths = [...(Array.isArray(result?.paths) ? result.paths : []), ...(Array.isArray(result?.replaced) ? result.replaced : []),
      ...(op === 'file.delete' && typeof result?.path === 'string' ? [result.path] : [])].filter((value) => typeof value === 'string');
    if (paths.length) await service.storage.from(BUCKET).remove(paths);
    return result;
  };
  const cleaned = cleaning(run);
  const cleanedFlows = cleaning(runFlows);
  const special = specials(service, cleaned, cleanedFlows, runProducts);
  try {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' }, { Allow: 'POST', ...cors });
    if (path === '/mcp' || pathToken) {
      if (!token) return reply(401, { error: 'unauthorized' });
      const who = await special.whoami();
      const answer = await handleMcp(await readJson(request, MAX_UPLOAD_BASE64 + 100_000, 'file_too_large'), { run: cleaned, runProducts, runFlows: cleanedFlows, special, keys: who.keys });
      return answer === null ? new Response(null, { status: 202, headers }) : reply(200, answer);
    }
    if (path === '/api') {
      const body = await readJson(request, 2_000_000);
      if (typeof body?.op !== 'string') throw new HqDevError('invalid_op');
      // area "products" runs a product operation, "flows" a Wassel map one; anything else is the development space.
      const result = body.area === 'products' ? await runProducts(body.op, body.args ?? {})
        : body.area === 'flows' ? await cleanedFlows(body.op, body.args ?? {})
        : await cleaned(body.op, body.args ?? {});
      return reply(200, { result }, cors);
    }
    if (path === '/upload') {
      if (!token) return reply(401, { error: 'unauthorized' });
      return reply(200, { result: await uploadBody(special, await readJson(request, MAX_UPLOAD_BASE64 + 10_000, 'file_too_large')) });
    }
    if (path === '/transcribe') return reply(200, { result: await special.transcribe(await readJson(request, 10_000)) }, cors);
    return reply(404, { error: 'not_found' }, cors);
  } catch (error) {
    const code = error instanceof HqDevError ? error.code : 'failed';
    const status = error instanceof HqDevError ? error.status : 500;
    if (!(error instanceof HqDevError)) console.error(`[hq-dev] ${path}: ${error instanceof Error ? error.message : String(error)}`);
    return reply(status, { error: code }, cors);
  }
});

/** An upload for a product document, message or check says what it is `for`; every other one names its owner. */
const uploadBody = (special: ReturnType<typeof specials>, body: any) => (typeof body?.for === 'string' ? special.uploadProduct(body) : special.upload(body));

function specials(service: SupabaseClient, run: Run, runFlows: Run, runProducts: Run) {
  const storage = () => service.storage.from(BUCKET);

  const signed = async (path: string, seconds: number) => {
    const { data, error } = await storage().createSignedUrl(path, seconds);
    if (error || !data?.signedUrl) throw new HqDevError('file_not_stored', 404);
    return data.signedUrl;
  };

  // Someone may hold the product area, the development space or both; a connection with neither is refused.
  async function whoami(): Promise<{ keys: string[] } & Record<string, unknown>> {
    try {
      return await runProducts('me');
    } catch (error) {
      if (!(error instanceof HqDevError) || !['invalid_token', 'permission_required'].includes(error.code)) throw error;
      return { ...(await run('whoami')), keys: ['hq.dev.use'] };
    }
  }

  async function uploadProduct(args: any) {
    const bytes = decodeUpload(args?.data);
    if (typeof args?.mime !== 'string' || !/^[a-z]+\/[a-z0-9.+-]+$/i.test(args.mime)) throw new HqDevError('invalid_mime');
    const name = typeof args?.name === 'string' ? args.name.slice(0, 200) : 'file';
    // Refused before anything is stored for someone who may not write here.
    const { keys } = await whoami();
    if (!['hq.products.discuss', 'hq.products.plan', 'hq.products.build', 'hq.products.check'].some((key) => keys.includes(key))) throw new HqDevError('permission_required', 403);
    const path = `api/${crypto.randomUUID()}/${storedName(name)}`;
    const stored = await storage().upload(path, bytes, { contentType: args.mime.toLowerCase(), upsert: false });
    if (stored.error) throw uploadRefusal(stored.error as any);
    try {
      return await runProducts('files.register', { for: args.for, path, name, mime: args.mime, size: bytes.length });
    } catch (error) {
      await storage().remove([path]);
      throw error;
    }
  }

  async function productFileUrl(args: any) {
    const file = await runProducts('file', { id: args?.id });
    if (!file) throw new HqDevError('file_not_found', 404);
    return { url: await signed(file.path, 600), name: file.name, mime: file.mime, size: file.size };
  }

  async function upload(args: any) {
    const bytes = decodeUpload(args?.data);
    if (typeof args?.mime !== 'string' || !/^[a-z]+\/[a-z0-9.+-]+$/i.test(args.mime)) throw new HqDevError('invalid_mime');
    const name = typeof args?.name === 'string' ? args.name.slice(0, 200) : 'file';
    // The capture script's pictures are kept apart, so HQ can tell a captured picture from an uploaded one.
    const captured = args?.capture === true && args?.ownerKind === 'screen' && args?.role === 'picture';
    const path = `${captured ? 'capture' : 'api'}/${crypto.randomUUID()}/${storedName(name)}`;
    const stored = await storage().upload(path, bytes, { contentType: args.mime.toLowerCase(), upsert: false });
    if (stored.error) throw uploadRefusal(stored.error as any);
    try {
      // A station's screen idea is registered by the Wassel map, which also replaces the station's earlier one.
      const file = args.ownerKind === 'station'
        ? await runFlows('station.file', { stationId: args.ownerId, role: args.role, path, name, mime: args.mime, size: bytes.length })
        : await run('files.register', { ownerKind: args.ownerKind, ownerId: args.ownerId, role: args.role, path, name, mime: args.mime, size: bytes.length });
      if (args.ownerKind === 'screen' && args.role === 'picture') {
        await run('screen.picture', { key: args.ownerId, fileId: file.id, ...(typeof args.release === 'string' ? { release: args.release.slice(0, 100) } : {}) });
      }
      return file;
    } catch (error) {
      await storage().remove([path]);
      throw error;
    }
  }

  async function fileUrl(args: any) {
    const file = await run('file.get', { id: args?.id });
    return { url: await signed(file.path, 600), name: file.name, mime: file.mime, size: file.size };
  }

  async function deleteFile(args: any) {
    const done = await run('file.delete', { id: args?.id });
    return { deleted: done?.deleted };
  }

  async function saveResult(args: { p_source: string; p_job: string | null; p_text: string | null; p_error: string | null }) {
    const { error } = await service.rpc('hq_dev_transcript_result', args);
    if (error) console.error(`[hq-dev] transcript result for ${args.p_source} not saved: ${error.message}`);
  }

  async function falFetch(target: string, init: RequestInit = {}) {
    const key = Deno.env.get('FAL_KEY');
    if (!key) throw new HqDevError('transcription_not_set_up', 503);
    const response = await fetch(target, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Key ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    return response;
  }

  async function submit(sourceId: string, audioUrl: string, language: string | null) {
    const response = await falFetch(`${FAL}/${WIZPER}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wizperRequest(audioUrl, language)) });
    const body = await response.json().catch(() => null) as { request_id?: string } | null;
    if (!response.ok || !body?.request_id) {
      await saveResult({ p_source: sourceId, p_job: null, p_text: null, p_error: `The transcriber refused the recording (HTTP ${response.status}).` });
      throw new HqDevError('transcription_failed', 502);
    }
    await saveResult({ p_source: sourceId, p_job: jobKey(language, body.request_id), p_text: null, p_error: null });
  }

  async function check(sourceId: string) {
    const source = await run('source.get', { id: sourceId });
    const job = parseJobKey(source?.transcriptJob);
    if (source?.transcriptStatus !== 'pending' || !job) return { status: source?.transcriptStatus ?? 'none' };
    const base = `${FAL}/${WIZPER}/requests/${job.requestId}`;
    const state = await falFetch(`${base}/status`);
    const status = String((await state.json().catch(() => ({})) as { status?: string }).status ?? '').toUpperCase();
    if (status === 'FAILED' || status === 'ERROR') {
      await saveResult({ p_source: sourceId, p_job: jobKey(job.language, job.requestId), p_text: null, p_error: 'The transcriber could not read the recording.' });
      return { status: 'failed' };
    }
    if (status !== 'COMPLETED') return { status: 'pending' };
    const result = await falFetch(base);
    if (!result.ok) {
      await saveResult({ p_source: sourceId, p_job: jobKey(job.language, job.requestId), p_text: null, p_error: `The transcriber's answer could not be read (HTTP ${result.status}).` });
      return { status: 'failed' };
    }
    const read = wizperText(await result.json(), job.language);
    if (read.retryArabic) {
      const file = await run('file.get', { id: source.transcriptFile });
      await submit(sourceId, await signed(file.path, 3 * 3600), 'ar');
      return { status: 'pending' };
    }
    await saveResult({ p_source: sourceId, p_job: jobKey(job.language, job.requestId), p_text: read.text ?? '', p_error: null });
    return { status: 'done' };
  }

  async function transcribe(args: any) {
    const sourceId = typeof args?.sourceId === 'string' ? args.sourceId : '';
    if (args?.check || !args?.fileId) return check(sourceId);
    if (!Deno.env.get('FAL_KEY')) throw new HqDevError('transcription_not_set_up', 503);
    const begun = await run('transcript.begin', { sourceId, fileId: args.fileId });
    await submit(sourceId, await signed(begun.path, 3 * 3600), null);
    return { status: 'pending' };
  }

  return { whoami, upload, uploadProduct, productFileUrl, fileUrl, deleteFile, transcribe };
}
