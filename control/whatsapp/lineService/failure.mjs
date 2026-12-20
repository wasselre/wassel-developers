// Why a run stopped on an error nobody expected, in a form that may be kept and shown: one word for the order's reason,
// and the error's own words with everything masked that could be a number, a code, a name, an address or a secret.
// 20 Dec 2026: the replay ended an order as "automation_error" and nothing anywhere said why.
import { masked } from './screenHelper.mjs';

const WORD = /^[a-z][a-z_]{1,39}$/;

/** One word: the phone's or gateway's own reason, else what kind of error it was. Never a part of the message. */
export function failureWord(error) {
  if (error?.companyDown === true) return 'company_unreachable';
  if (typeof error?.reason === 'string' && WORD.test(error.reason)) return error.reason;
  const message = String(error?.message ?? '');
  if (message === 'The company refused the line-order callback') return 'company_refused';
  if (['TimeoutError', 'AbortError'].includes(error?.name)) return 'timeout';
  if (error?.name === 'TypeError' && /fetch failed|network|load failed/i.test(message)) return 'network';
  // PostgreSQL's five-character error code.
  if (/^[0-9A-Z]{5}$/.test(String(error?.code ?? ''))) return 'database';
  const name = String(error?.name ?? '').replace(/Error$/, '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
  return WORD.test(name) ? `${name}_error` : 'unknown';
}

/**
 * The error's words for the log: quoted parts, addresses, any word with a digit, held values and code-like words in
 * capitals are masked, then cut. Only the first line: what follows can hold a value or a query.
 */
export function failureText(error, held = []) {
  const line = String(error?.message ?? '').split('\n')[0]
    .replace(/(["'`«]).*?(["'`»])/g, '#').replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]').replace(/(?<![\p{L}\p{Nd}_])(?=\S*[A-Z]{2})[A-Z-]{6,}(?![\p{L}\p{Nd}_])/gu, '#');
  return masked(line, held) || null;
}

/** Both, for a hand-over's note and the service's log. */
export const failureNote = (error, held = []) => ({ error: failureWord(error), error_text: failureText(error, held) });
