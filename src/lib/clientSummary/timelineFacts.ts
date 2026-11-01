// Keeps the facts sent to the AI summary under the prompt budget.

/** The route's cap, with room for the request wrapper. */
export const FACTS_BUDGET_CHARS = 55_000;

interface Trimmable { calls: { transcript: string }[]; whatsapp: unknown[]; followups: unknown[] }

/**
 * Keep the facts under the budget, dropping the least useful first: call
 * transcripts (oldest first; the call summary stays), then the oldest WhatsApp
 * messages and tasks. Lists are oldest→newest except calls and follow-ups
 * (newest first).
 */
export function fitFacts<T extends Trimmable>(facts: T, budget = FACTS_BUDGET_CHARS): T {
  const f = structuredClone(facts);
  const size = () => JSON.stringify(f).length;
  for (let i = f.calls.length - 1; i >= 0 && size() > budget; i--) f.calls[i]!.transcript = '';
  while (size() > budget && f.whatsapp.length) f.whatsapp.shift();
  while (size() > budget && f.followups.length) f.followups.pop();
  return f;
}
