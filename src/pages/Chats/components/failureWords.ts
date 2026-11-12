import { groundworkError } from '@/lib/parties/errors';

/** A fetch that never reached the server. Everything else is the server (or WhatsApp) saying no. */
export function connectionFailed(error: unknown): boolean {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return error instanceof TypeError || /Failed to fetch|NetworkError|Load failed|network request failed/i.test(raw);
}

/**
 * Why something did not go through, in the person's words (W4, W5, wave 2 lesson 3): a lost connection says so; a
 * refusal with words of ours says them; one without words says it was refused and nothing changed. Never a raw
 * error, code or English server sentence.
 */
export function failureWords(error: unknown, isAr: boolean): string {
  if (connectionFailed(error)) {
    return isAr ? 'تعذّر الاتصال. تحقّق من الإنترنت ثم أعد المحاولة.' : 'Could not connect. Check the connection and try again.';
  }
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const worded = groundworkError(error, isAr);
  if (worded && worded !== raw) return worded;
  return isAr ? 'رفض الخادم الطلب، ولم يتغيّر شيء.' : 'The server refused the request; nothing was changed.';
}
