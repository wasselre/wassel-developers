// fal's wizper transcriber through its queue, for Control's functions: hq-sales uses it for voice notes. hq-dev keeps
// its own copy of the same rules in its core.mjs for now (moving it here is a follow-up). No Deno here: the caller hands in fetch and the FAL_KEY, so the logic is tested with a fake fetch.
// Rule (the same as the AI worker's transcription lane): ask with the language detected; when the answer comes back
// empty, or the detected language is neither Arabic nor English (a short Najdi clip can be heard as another language),
// ask again with Arabic forced.

export const WIZPER = 'fal-ai/wizper';
export const FAL_QUEUE = 'https://queue.fal.run';

/** The transcriber's request: language detected first (null), Arabic on the retry. */
export function wizperRequest(audioUrl, language = null) {
  return { audio_url: audioUrl, task: 'transcribe', chunk_level: 'segment', version: '3', language };
}

/** The language the answer was heard in: the forced one, else the first detected, when it is a two-letter code. */
export function wizperLanguage(answer, language) {
  if (language) return language;
  const inferred = answer?.languages ?? answer?.inferred_languages;
  const first = Array.isArray(inferred) ? String(inferred[0] ?? '') : '';
  return /^[a-z]{2}$/.test(first) ? first : null;
}

/**
 * The transcriber's answer as text. Returns { text } or { retryArabic: true } when auto-detect heard another
 * language in a clip, or the clip came back empty.
 */
export function wizperText(answer, language) {
  const raw = String(answer?.text ?? '').trim();
  const inferred = answer?.languages ?? answer?.inferred_languages;
  const misfire = language === null && Array.isArray(inferred) && inferred[0] && !['ar', 'en'].includes(inferred[0]);
  if (language === null && (!raw || misfire)) return { retryArabic: true };
  return { text: misfire ? '' : raw };
}

/** The job id kept on the row: which language it asked for, then fal's request id. */
export const jobKey = (language, requestId) => `${language ?? 'auto'}:${requestId}`;
export function parseJobKey(value) {
  const match = /^(auto|ar):([A-Za-z0-9-]{8,100})$/.exec(String(value ?? ''));
  return match ? { language: match[1] === 'ar' ? 'ar' : null, requestId: match[2] } : null;
}

/**
 * A small wizper client. `fetch` is the platform's (or a fake); `key` is FAL_KEY (empty: every call answers
 * { notSetUp: true } and nothing leaves). Each call has its own time limit.
 *   submit(audioUrl, language) → { ok: true, job } | { ok: false, status } | { notSetUp: true }
 *   check(job)                 → { state: 'pending' } | { state: 'failed', reason } | { state: 'retry' } | { state: 'done', text, language }
 */
export function wizperClient({ fetch, key, timeoutMs = 20_000 }) {
  const ask = (target, init = {}) => fetch(target, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Key ${key}`, Accept: 'application/json' },
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
  });
  async function submit(audioUrl, language = null) {
    if (!key) return { notSetUp: true };
    const response = await ask(`${FAL_QUEUE}/${WIZPER}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wizperRequest(audioUrl, language)),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.request_id) return { ok: false, status: response.status };
    return { ok: true, job: jobKey(language, body.request_id) };
  }
  async function check(job) {
    if (!key) return { notSetUp: true };
    const parsed = parseJobKey(job);
    if (!parsed) return { state: 'failed', reason: 'The transcription job is not known.' };
    const base = `${FAL_QUEUE}/${WIZPER}/requests/${parsed.requestId}`;
    const state = await ask(`${base}/status`);
    const status = String((await state.json().catch(() => ({})))?.status ?? '').toUpperCase();
    if (status === 'FAILED' || status === 'ERROR') return { state: 'failed', reason: 'The transcriber could not read the recording.' };
    if (status !== 'COMPLETED') return { state: 'pending' };
    const result = await ask(base);
    if (!result.ok) return { state: 'failed', reason: `The transcriber's answer could not be read (HTTP ${result.status}).` };
    const answer = await result.json().catch(() => null);
    const read = wizperText(answer, parsed.language);
    if (read.retryArabic) return { state: 'retry' };
    return { state: 'done', text: read.text ?? '', language: wizperLanguage(answer, parsed.language) };
  }
  return { submit, check };
}
