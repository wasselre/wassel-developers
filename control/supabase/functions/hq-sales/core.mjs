// The hq-sales function's logic, without Deno: index.ts hands in the operator's database calls, the service role's
// transcript writer, storage and the transcriber, so the tests run it with fakes.
//
//   /file-url     {id}               → {url, name, mime, size}   a 10-minute link to one company file (hq.sales.view)
//   /file-delete  {id}               → {deleted}                 the database lets the file go, then its object goes
//   /transcribe   {fileId}           → {status: 'pending'}       sends a voice note to fal's wizper (hq.sales.manage)
//   /transcribe   {fileId, check}    → {status}                  asks wizper once; saves the text when it is ready
//   /expand-link  {url}              → {url}                     a Google Maps short link's full address (hq.sales.view)
//
// Permission, the second factor and every rule are the database's (hq_sales_* functions, control migration
// 20261215100000); this file only moves objects and talks to the transcriber.
import { wizperClient } from '../_shared/wizper.mjs';

export class SalesFunctionError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** The database's refusal code from a PostgREST error ("file_not_found", "permission_required", ...). */
export function refusalCode(error) {
  const match = /^([a-z][a-z0-9_]{2,60})$/.exec(String(error?.message ?? '').trim());
  return match ? match[1] : 'failed';
}

/** A refusal's HTTP status: access refusals are 403, a missing row 404, a running job 409, anything else 400. */
export function refusalStatus(code) {
  if (code === 'permission_required' || code === 'second_factor_required') return 403;
  if (/_not_found$/.test(code)) return 404;
  if (code === 'transcript_pending') return 409;
  if (code === 'link_not_followed') return 422;
  return 400;
}

/** Short Google Maps links, and the only addresses /expand-link follows. */
const SHORT_LINK = /^https:\/\/(maps\.app\.goo\.gl\/[A-Za-z0-9_-]+|goo\.gl\/maps\/[A-Za-z0-9_-]+)\/?(\?.*)?$/;
const MAPS_HOSTS = new Set(['www.google.com', 'google.com', 'maps.google.com', 'www.google.com.sa', 'google.com.sa', 'maps.app.goo.gl', 'goo.gl', 'consent.google.com']);
const MAX_REDIRECTS = 5;
/** A request the transcriber never got an answer for (no job) counts as lost after this. */
const LOST_MS = 5 * 60 * 1000;
/** The function's own checks after sending a voice note: every four seconds for up to about three minutes. */
const FOLLOW_MS = 4_000;
const FOLLOW_TRIES = 45;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value, key = 'id') => {
  if (typeof value?.[key] !== 'string' || !UUID.test(value[key])) throw new SalesFunctionError('invalid_request');
  return value[key];
};

/**
 * @param deps.rpc(name, args)      the signed-in operator's database call; throws SalesFunctionError on a refusal
 * @param deps.saveResult(args)     public.hq_sales_transcript_result as the service role
 * @param deps.signed(path, secs)   a signed link to an object in the hq-sales bucket
 * @param deps.remove(paths)        removes objects from the hq-sales bucket
 * @param deps.fetch, deps.falKey   the transcriber (no key: transcription answers 503 transcription_not_set_up)
 * @param deps.now()                the time (tests pass their own)
 * @param deps.background(promise)  keeps work going after the answer (EdgeRuntime.waitUntil); optional
 * @param deps.wait(ms)             a pause between checks (tests pass their own)
 * @param deps.log(message)         where a leftover object is reported (never its path or a name)
 */
export function createSales(deps) {
  const wizper = wizperClient({ fetch: deps.fetch, key: deps.falKey ?? '' });
  const notSetUp = () => new SalesFunctionError('transcription_not_set_up', 503);
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? ((message) => console.error(message));

  async function fileUrl(body) {
    const file = await deps.rpc('hq_sales_file_get', { p_id: idOf(body) });
    return { url: await deps.signed(file.path, 600), name: file.name, mime: file.mime, size: file.size };
  }

  async function deleteFile(body) {
    const done = await deps.rpc('hq_sales_file_delete', { p_id: idOf(body) });
    if (typeof done?.path === 'string') {
      // The row is gone and the object can no longer be read through HQ; a leftover object is not a failure here.
      // Tried twice, then reported for the follow-up sweep (docs/hq/sales.md).
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          await deps.remove([done.path]);
          break;
        } catch {
          if (attempt === 2) log(`[hq-sales] a deleted file's stored object could not be removed (file ${done.deleted})`);
        }
      }
    }
    return { deleted: done?.deleted ?? null };
  }

  async function send(fileId, path, language) {
    let sent;
    try {
      sent = await wizper.submit(await deps.signed(path, 3 * 3600), language);
    } catch {
      // Not sent (the network, a timeout): marked failed now, so «أعد المحاولة» works at once.
      await deps.saveResult({ p_file: fileId, p_job: null, p_text: null, p_lang: null, p_error: 'The recording could not be sent to the transcriber.' });
      throw new SalesFunctionError('transcription_failed', 502);
    }
    if (sent.notSetUp) throw notSetUp();
    if (!sent.ok) {
      await deps.saveResult({ p_file: fileId, p_job: null, p_text: null, p_lang: null, p_error: `The transcriber refused the recording (HTTP ${sent.status}).` });
      throw new SalesFunctionError('transcription_failed', 502);
    }
    await deps.saveResult({ p_file: fileId, p_job: sent.job, p_text: null, p_lang: null, p_error: null });
  }

  async function check(fileId) {
    const job = await deps.rpc('hq_sales_transcript_job', { p_file: fileId });
    if (job?.status === 'pending' && !job?.job) {
      // Asked, but the transcriber never took it (the request was lost): failed after five minutes.
      if (job.at && now() - new Date(job.at).getTime() > LOST_MS) {
        await deps.saveResult({ p_file: fileId, p_job: null, p_text: null, p_lang: null, p_error: 'The transcriber never took the recording.' });
        return { status: 'failed' };
      }
      return { status: 'pending' };
    }
    if (job?.status !== 'pending') return { status: job?.status ?? 'none' };
    if (!deps.falKey) throw notSetUp();
    const answer = await wizper.check(job.job);
    if (answer.state === 'pending') return { status: 'pending' };
    if (answer.state === 'retry') {
      await send(fileId, job.path, 'ar');
      return { status: 'pending' };
    }
    if (answer.state === 'failed') {
      await deps.saveResult({ p_file: fileId, p_job: job.job, p_text: null, p_lang: null, p_error: answer.reason });
      return { status: 'failed' };
    }
    await deps.saveResult({ p_file: fileId, p_job: job.job, p_text: answer.text, p_lang: answer.language, p_error: null });
    return { status: 'done' };
  }

  /**
   * After a voice note is sent, the function itself keeps asking until its text is saved (most notes take seconds), so
   * the text is there whether or not anyone opens the company page. Gives up quietly after FOLLOW_TRIES; the page's
   * own check still finishes it then.
   */
  async function follow(fileId) {
    const wait = deps.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    for (let tries = 0; tries < FOLLOW_TRIES; tries += 1) {
      await wait(FOLLOW_MS);
      try {
        const { status } = await check(fileId);
        if (status !== 'pending') return status;
      } catch {
        return 'stopped';
      }
    }
    return 'pending';
  }

  async function transcribe(body) {
    const fileId = idOf(body, 'fileId');
    if (body?.check) return check(fileId);
    if (!deps.falKey) throw notSetUp();
    const begun = await deps.rpc('hq_sales_transcript_begin', { p_file: fileId });
    await send(fileId, begun.path, null);
    deps.background?.(follow(fileId));
    return { status: 'pending' };
  }

  /**
   * A Google Maps short link (maps.app.goo.gl, goo.gl/maps) hides its point behind redirects the browser cannot follow
   * across origins. Followed here by hand, only through Google's maps addresses, at most five steps, eight seconds each.
   */
  async function expandLink(body) {
    const start = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!SHORT_LINK.test(start)) throw new SalesFunctionError('invalid_request');
    // Only someone who may see the companies (and has the second factor) may use it.
    await deps.rpc('hq_sales_geo', { p_level: 'countries', p_parent: null });
    let at = start;
    for (let step = 0; step <= MAX_REDIRECTS; step += 1) {
      const url = new URL(at);
      if (url.protocol !== 'https:' || !MAPS_HOSTS.has(url.hostname) || url.username || url.password) throw new SalesFunctionError('link_not_followed', 422);
      // Google's cookie page carries the real address in «continue».
      if (url.hostname === 'consent.google.com' && url.searchParams.get('continue')) { at = url.searchParams.get('continue'); continue; }
      const shortHost = url.hostname === 'maps.app.goo.gl' || url.hostname === 'goo.gl';
      if (!shortHost) return { url: at };
      if (step === MAX_REDIRECTS) break;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let answer;
      try {
        answer = await deps.fetch(at, { method: 'GET', redirect: 'manual', signal: controller.signal });
      } catch {
        throw new SalesFunctionError('link_not_followed', 502);
      } finally {
        clearTimeout(timer);
      }
      const next = answer.status >= 300 && answer.status < 400 ? answer.headers.get('location') : null;
      if (!next) throw new SalesFunctionError('link_not_followed', 422);
      at = new URL(next, at).toString();
    }
    throw new SalesFunctionError('link_not_followed', 422);
  }

  const routes = { '/file-url': fileUrl, '/file-delete': deleteFile, '/transcribe': transcribe, '/expand-link': expandLink };

  /** One request: { status, body }. */
  async function handle(path, body) {
    const route = routes[path];
    if (!route) return { status: 404, body: { error: 'not_found' } };
    try {
      return { status: 200, body: { result: await route(body ?? {}) } };
    } catch (error) {
      if (error instanceof SalesFunctionError) return { status: error.status, body: { error: error.code } };
      return { status: 500, body: { error: 'failed' } };
    }
  }

  return { handle, fileUrl, deleteFile, transcribe, expandLink, follow };
}
