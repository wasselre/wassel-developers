// The hq-sales function's logic, without Deno: index.ts hands in the operator's database calls, the service role's
// transcript writer, storage and the transcriber, so the tests run it with fakes.
//
//   /file-url     {id}               → {url, name, mime, size}   a 10-minute link to one company file (hq.sales.view)
//   /file-delete  {id}               → {deleted}                 the database lets the file go, then its object goes
//   /transcribe   {fileId}           → {status: 'pending'}       sends a voice note to fal's wizper (hq.sales.manage)
//   /transcribe   {fileId, check}    → {status}                  asks wizper once; saves the text when it is ready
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
  return 400;
}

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
 */
export function createSales(deps) {
  const wizper = wizperClient({ fetch: deps.fetch, key: deps.falKey ?? '' });
  const notSetUp = () => new SalesFunctionError('transcription_not_set_up', 503);

  async function fileUrl(body) {
    const file = await deps.rpc('hq_sales_file_get', { p_id: idOf(body) });
    return { url: await deps.signed(file.path, 600), name: file.name, mime: file.mime, size: file.size };
  }

  async function deleteFile(body) {
    const done = await deps.rpc('hq_sales_file_delete', { p_id: idOf(body) });
    if (typeof done?.path === 'string') {
      try {
        await deps.remove([done.path]);
      } catch {
        // The row is gone and the object can no longer be read through HQ; a leftover object is not a failure here.
      }
    }
    return { deleted: done?.deleted ?? null };
  }

  async function send(fileId, path, language) {
    const sent = await wizper.submit(await deps.signed(path, 3 * 3600), language);
    if (sent.notSetUp) throw notSetUp();
    if (!sent.ok) {
      await deps.saveResult({ p_file: fileId, p_job: null, p_text: null, p_lang: null, p_error: `The transcriber refused the recording (HTTP ${sent.status}).` });
      throw new SalesFunctionError('transcription_failed', 502);
    }
    await deps.saveResult({ p_file: fileId, p_job: sent.job, p_text: null, p_lang: null, p_error: null });
  }

  async function check(fileId) {
    const job = await deps.rpc('hq_sales_transcript_job', { p_file: fileId });
    if (job?.status !== 'pending' || !job?.job) return { status: job?.status ?? 'none' };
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

  async function transcribe(body) {
    const fileId = idOf(body, 'fileId');
    if (body?.check) return check(fileId);
    if (!deps.falKey) throw notSetUp();
    const begun = await deps.rpc('hq_sales_transcript_begin', { p_file: fileId });
    await send(fileId, begun.path, null);
    return { status: 'pending' };
  }

  const routes = { '/file-url': fileUrl, '/file-delete': deleteFile, '/transcribe': transcribe };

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

  return { handle, fileUrl, deleteFile, transcribe };
}
