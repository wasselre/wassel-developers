// The hq-sales function's logic and the shared wizper client, with a fake database, storage and fetch (no network).
import { describe, expect, it } from 'vitest';
import { createSales, refusalCode, refusalStatus, SalesFunctionError } from '../supabase/functions/hq-sales/core.mjs';
import { jobKey, parseJobKey, wizperClient, wizperLanguage, wizperRequest, wizperText } from '../supabase/functions/_shared/wizper.mjs';

const FILE = '11111111-2222-4333-8444-555555555555';

function fakeFetch(answers) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected fetch ${url}`);
    return { ok: (next.status ?? 200) < 400, status: next.status ?? 200, json: async () => next.body };
  };
  return { fetch, calls };
}

function harness({ falKey = 'test-key', answers = [], job = { status: 'pending', job: 'auto:req-12345678', path: 'up/a/voice.webm' }, refuse,
  fetch: givenFetch, remove, now, background, wait } = {}) {
  const log = { rpc: [], saved: [], removed: [], signed: [], logged: [] };
  const fake = fakeFetch(answers);
  const fetch = givenFetch ?? fake.fetch, calls = fake.calls;
  const sales = createSales({
    rpc: async (name, args) => {
      log.rpc.push({ name, args });
      if (refuse) throw new SalesFunctionError(refuse, refusalStatus(refuse));
      if (name === 'hq_sales_file_get') return { path: 'up/a/offer.pdf', name: 'offer.pdf', mime: 'application/pdf', size: 10 };
      if (name === 'hq_sales_file_delete') return { ok: true, deleted: args.p_id, path: 'up/a/offer.pdf' };
      if (name === 'hq_sales_transcript_begin') return { path: 'up/a/voice.webm' };
      if (name === 'hq_sales_transcript_job') return job;
      if (name === 'hq_sales_geo') return [];
      throw new Error(name);
    },
    saveResult: async (args) => { log.saved.push(args); },
    signed: async (path, seconds) => { log.signed.push({ path, seconds }); return `https://signed/${path}`; },
    remove: remove ?? (async (paths) => { log.removed.push(...paths); }),
    fetch,
    falKey,
    now,
    background,
    wait,
    log: (message) => log.logged.push(message),
  });
  return { sales, log, calls };
}

describe('wizper (shared)', () => {
  it('asks with the language detected, then Arabic', () => {
    expect(wizperRequest('u')).toEqual({ audio_url: 'u', task: 'transcribe', chunk_level: 'segment', version: '3', language: null });
    expect(wizperRequest('u', 'ar').language).toBe('ar');
  });
  it('retries in Arabic when auto-detect hears another language or nothing', () => {
    expect(wizperText({ text: '', languages: ['ar'] }, null)).toEqual({ retryArabic: true });
    expect(wizperText({ text: 'hola', languages: ['es'] }, null)).toEqual({ retryArabic: true });
    expect(wizperText({ text: 'مرحبا', languages: ['ar'] }, null)).toEqual({ text: 'مرحبا' });
    expect(wizperText({ text: '' }, 'ar')).toEqual({ text: '' });
    expect(wizperLanguage({ languages: ['en'] }, null)).toBe('en');
    expect(wizperLanguage({}, 'ar')).toBe('ar');
  });
  it('keeps the asked language in the job key', () => {
    expect(parseJobKey(jobKey(null, 'abcdefgh-1'))).toEqual({ language: null, requestId: 'abcdefgh-1' });
    expect(parseJobKey(jobKey('ar', 'abcdefgh-1'))).toEqual({ language: 'ar', requestId: 'abcdefgh-1' });
    expect(parseJobKey('nonsense')).toBeNull();
  });
  it('sends nothing without a key', async () => {
    const { fetch, calls } = fakeFetch([]);
    expect(await wizperClient({ fetch, key: '' }).submit('u')).toEqual({ notSetUp: true });
    expect(calls).toHaveLength(0);
  });
});

describe('hq-sales function', () => {
  it('reads refusal codes', () => {
    expect(refusalCode({ message: 'permission_required' })).toBe('permission_required');
    expect(refusalCode({ message: 'syntax error at or near' })).toBe('failed');
    expect(refusalStatus('file_not_found')).toBe(404);
    expect(refusalStatus('second_factor_required')).toBe(403);
  });

  it('gives a ten-minute link to a file', async () => {
    const { sales, log } = harness();
    const answer = await sales.handle('/file-url', { id: FILE });
    expect(answer).toEqual({ status: 200, body: { result: { url: 'https://signed/up/a/offer.pdf', name: 'offer.pdf', mime: 'application/pdf', size: 10 } } });
    expect(log.signed).toEqual([{ path: 'up/a/offer.pdf', seconds: 600 }]);
  });

  it('removes the object only after the database let the file go', async () => {
    const { sales, log } = harness();
    expect((await sales.handle('/file-delete', { id: FILE })).body).toEqual({ result: { deleted: FILE } });
    expect(log.removed).toEqual(['up/a/offer.pdf']);
    const refused = harness({ refuse: 'permission_required' });
    expect(await refused.sales.handle('/file-delete', { id: FILE })).toEqual({ status: 403, body: { error: 'permission_required' } });
    expect(refused.log.removed).toEqual([]);
  });

  it('refuses a bad id and an unknown path', async () => {
    const { sales } = harness();
    expect(await sales.handle('/file-url', { id: 'x' })).toEqual({ status: 400, body: { error: 'invalid_request' } });
    expect((await sales.handle('/nope', {})).status).toBe(404);
  });

  it('answers 503 when transcription is not set up, and calls nothing', async () => {
    const { sales, log, calls } = harness({ falKey: '' });
    expect(await sales.handle('/transcribe', { fileId: FILE })).toEqual({ status: 503, body: { error: 'transcription_not_set_up' } });
    expect(log.rpc).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('sends a voice note and keeps the job', async () => {
    const { sales, log, calls } = harness({ answers: [{ body: { request_id: 'req-12345678' } }] });
    expect((await sales.handle('/transcribe', { fileId: FILE })).body).toEqual({ result: { status: 'pending' } });
    expect(log.rpc.map((call) => call.name)).toEqual(['hq_sales_transcript_begin']);
    expect(calls[0]).toMatchObject({ url: 'https://queue.fal.run/fal-ai/wizper', method: 'POST', auth: 'Key test-key' });
    expect(calls[0].body).toMatchObject({ audio_url: 'https://signed/up/a/voice.webm', language: null });
    expect(log.saved).toEqual([{ p_file: FILE, p_job: 'auto:req-12345678', p_text: null, p_lang: null, p_error: null }]);
  });

  it('follows a sent voice note itself until its text is saved', async () => {
    const work = [];
    const waits = [];
    const { sales, log, calls } = harness({
      answers: [{ body: { request_id: 'req-12345678' } }, { body: { status: 'IN_PROGRESS' } }, { body: { status: 'COMPLETED' } },
        { body: { text: 'المكتب كان فاضي', languages: ['ar'] } }],
      background: (promise) => work.push(promise), wait: async (ms) => { waits.push(ms); },
    });
    expect((await sales.handle('/transcribe', { fileId: FILE })).body).toEqual({ result: { status: 'pending' } });
    expect(work).toHaveLength(1);
    expect(await work[0]).toBe('done');
    expect(waits).toEqual([4000, 4000]);
    expect(calls).toHaveLength(4);
    expect(log.saved.at(-1)).toEqual({ p_file: FILE, p_job: 'auto:req-12345678', p_text: 'المكتب كان فاضي', p_lang: 'ar', p_error: null });
  });

  it('stops following quietly when a check is refused', async () => {
    const work = [];
    const { sales } = harness({ answers: [{ body: { request_id: 'req-12345678' } }, { status: 500, body: {} }],
      background: (promise) => work.push(promise), wait: async () => undefined });
    await sales.handle('/transcribe', { fileId: FILE });
    expect(['stopped', 'failed']).toContain(await work[0]);
  });

  it('records a refused submission as failed', async () => {
    const { sales, log } = harness({ answers: [{ status: 422, body: {} }] });
    expect(await sales.handle('/transcribe', { fileId: FILE })).toEqual({ status: 502, body: { error: 'transcription_failed' } });
    expect(log.saved[0].p_error).toMatch(/HTTP 422/);
  });

  it('saves the text when it is ready', async () => {
    const { sales, log, calls } = harness({ answers: [{ body: { status: 'COMPLETED' } }, { body: { text: ' اتفقنا على زيارة ', languages: ['ar'] } }] });
    expect((await sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'done' } });
    expect(calls.map((call) => call.url)).toEqual([
      'https://queue.fal.run/fal-ai/wizper/requests/req-12345678/status', 'https://queue.fal.run/fal-ai/wizper/requests/req-12345678']);
    expect(log.saved).toEqual([{ p_file: FILE, p_job: 'auto:req-12345678', p_text: 'اتفقنا على زيارة', p_lang: 'ar', p_error: null }]);
  });

  it('asks again in Arabic when another language was heard', async () => {
    const { sales, log, calls } = harness({ answers: [
      { body: { status: 'COMPLETED' } }, { body: { text: 'x', languages: ['fa'] } }, { body: { request_id: 'req-87654321' } }] });
    expect((await sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'pending' } });
    expect(calls[2].body.language).toBe('ar');
    expect(log.saved).toEqual([{ p_file: FILE, p_job: 'ar:req-87654321', p_text: null, p_lang: null, p_error: null }]);
  });

  it('waits while the job runs and reports a failed one', async () => {
    const waiting = harness({ answers: [{ body: { status: 'IN_PROGRESS' } }] });
    expect((await waiting.sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'pending' } });
    expect(waiting.log.saved).toEqual([]);
    const failed = harness({ answers: [{ body: { status: 'FAILED' } }] });
    expect((await failed.sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'failed' } });
    expect(failed.log.saved[0].p_error).toBeTruthy();
  });

  it('marks a note failed at once when it could not be sent, so it can be tried again', async () => {
    const { sales, log } = harness({ fetch: async () => { throw new Error('network down'); } });
    expect(await sales.handle('/transcribe', { fileId: FILE })).toEqual({ status: 502, body: { error: 'transcription_failed' } });
    expect(log.saved).toEqual([{ p_file: FILE, p_job: null, p_text: null, p_lang: null, p_error: 'The recording could not be sent to the transcriber.' }]);
  });

  it('marks a note the transcriber never took as failed after five minutes', async () => {
    const at = '2026-12-15T10:00:00Z';
    const job = { status: 'pending', job: null, path: 'p', at };
    const early = harness({ job, now: () => Date.parse(at) + 4 * 60_000 });
    expect((await early.sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'pending' } });
    expect(early.log.saved).toEqual([]);
    const late = harness({ job, now: () => Date.parse(at) + 6 * 60_000 });
    expect((await late.sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'failed' } });
    expect(late.log.saved[0]).toMatchObject({ p_file: FILE, p_job: null, p_error: 'The transcriber never took the recording.' });
    expect(late.calls).toEqual([]);
  });

  it('tries a failed object removal twice and reports it without its path', async () => {
    let tries = 0;
    const { sales, log } = harness({ remove: async () => { tries += 1; throw new Error('storage down'); } });
    expect((await sales.handle('/file-delete', { id: FILE })).body).toEqual({ result: { deleted: FILE } });
    expect(tries).toBe(2);
    expect(log.logged).toHaveLength(1);
    expect(log.logged[0]).not.toContain('offer.pdf');
  });

  it('does not ask the transcriber about a finished note', async () => {
    const { sales, calls } = harness({ job: { status: 'done', job: 'auto:req-12345678', path: 'p' } });
    expect((await sales.handle('/transcribe', { fileId: FILE, check: true })).body).toEqual({ result: { status: 'done' } });
    expect(calls).toEqual([]);
  });
});

describe('Google Maps short links', () => {
  const redirects = (hops) => {
    const asked = [];
    const fetch = async (url, init) => {
      asked.push({ url: String(url), redirect: init.redirect });
      const next = hops.shift();
      if (!next) throw new Error(`unexpected fetch ${url}`);
      return { status: next.status ?? 302, headers: { get: (name) => (name.toLowerCase() === 'location' ? next.location ?? null : null) } };
    };
    return { fetch, asked };
  };
  const FULL = 'https://www.google.com/maps/place/Office/@24.7741,46.7385,17z/data=!3d24.77421!4d46.73862';

  it('follows maps.app.goo.gl and goo.gl/maps to the full address, by hand and without cookies', async () => {
    const { fetch, asked } = redirects([{ location: FULL }]);
    const { sales, log } = harness({ fetch });
    expect((await sales.handle('/expand-link', { url: 'https://maps.app.goo.gl/AbCd123' })).body).toEqual({ result: { url: FULL } });
    expect(asked).toEqual([{ url: 'https://maps.app.goo.gl/AbCd123', redirect: 'manual' }]);
    expect(log.rpc.map((call) => call.name)).toEqual(['hq_sales_geo']);
    const old = redirects([{ location: 'https://maps.app.goo.gl/Xy9' }, { location: `https://consent.google.com/m?continue=${encodeURIComponent(FULL)}` }]);
    expect((await harness({ fetch: old.fetch }).sales.handle('/expand-link', { url: 'https://goo.gl/maps/Zz12' })).body).toEqual({ result: { url: FULL } });
  });

  it('follows nothing else: other addresses, other hosts on the way, too many steps, no answer', async () => {
    const quiet = redirects([]);
    for (const url of ['https://example.com/x', 'http://maps.app.goo.gl/AbCd123', 'https://goo.gl/other', 'https://maps.app.goo.gl.evil.test/a']) {
      expect(await harness({ fetch: quiet.fetch }).sales.handle('/expand-link', { url })).toEqual({ status: 400, body: { error: 'invalid_request' } });
    }
    expect(quiet.asked).toEqual([]);
    const away = redirects([{ location: 'https://evil.example/maps' }]);
    expect((await harness({ fetch: away.fetch }).sales.handle('/expand-link', { url: 'https://maps.app.goo.gl/A1' })).status).toBe(422);
    const loop = redirects(Array.from({ length: 6 }, () => ({ location: 'https://maps.app.goo.gl/A1' })));
    expect((await harness({ fetch: loop.fetch }).sales.handle('/expand-link', { url: 'https://maps.app.goo.gl/A1' })).status).toBe(422);
    expect(loop.asked).toHaveLength(5);
    const down = harness({ fetch: async () => { throw new Error('timeout'); } });
    expect((await down.sales.handle('/expand-link', { url: 'https://maps.app.goo.gl/A1' })).status).toBe(502);
    const refused = harness({ refuse: 'permission_required', fetch: quiet.fetch });
    expect((await refused.sales.handle('/expand-link', { url: 'https://maps.app.goo.gl/A1' })).status).toBe(403);
  });
});
