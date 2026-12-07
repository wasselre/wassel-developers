/**
 * Telling a refusal from a lost connection on the assistant's settings page (wave 2 lesson 3): only a
 * request that never got an answer says the connection failed; anything the server answered is a refusal.
 */
/** The server answered with a refusal: it carries a SQLSTATE or HTTP code, and keeps its message for the page's own matches. */
export class ServerRefusal extends Error {
  readonly code: string;
  constructor(message: string, code: string) { super(message); this.code = code; }
}
/** True only when the request never got an answer: no network, or the browser could not reach the server. */
export function isConnectionFailure(e: unknown): boolean {
  if (e instanceof ServerRefusal) return false;
  const message = e instanceof Error ? e.message : String(e ?? '');
  return e instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed|not_configured/i.test(message);
}
