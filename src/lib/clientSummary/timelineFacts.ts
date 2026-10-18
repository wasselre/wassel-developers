// The client's unified-number (ManyChat) history for the AI summary (owner,
// 2026-10-18): WhatsApp messages on the official number, the bot buttons the
// client tapped, and the broadcasts they received. Read from the client
// timeline (alk_client_timeline, under the rep's own access) and trimmed to the
// newest items so the facts stay within the route's cap.

export interface TimelineEventLike { at: string; kind: string; detail: Record<string, unknown>; by: string | null }

export interface UnifiedMessageFact { date: string; from: 'client' | 'bot' | 'staff'; staff?: string; text: string }
export interface BotTapFact { date: string; action: string; campaign?: string }
export interface BroadcastFact { date: string; name: string }

export interface UnifiedNumberFacts { manychat: UnifiedMessageFact[]; botTaps: BotTapFact[]; broadcasts: BroadcastFact[] }

export const MAX_MANYCHAT = 80;
export const MAX_BOT_TAPS = 30;
export const MAX_BROADCASTS = 15;
const MAX_TEXT = 500;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const trunc = (v: string): string => (v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}…` : v);

/** Newest-first timeline events → the unified-number facts, each list oldest→newest. */
export function unifiedNumberFacts(events: TimelineEventLike[]): UnifiedNumberFacts {
  const newest = [...events].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  const manychat: UnifiedMessageFact[] = [];
  const botTaps: BotTapFact[] = [];
  const broadcasts: BroadcastFact[] = [];
  for (const e of newest) {
    const d = e.detail ?? {};
    if (e.kind === 'whatsapp_in' || e.kind === 'whatsapp_out' || e.kind === 'whatsapp_staff') {
      if (manychat.length >= MAX_MANYCHAT) continue;
      const text = str(d.text) || (str(d.template) ? `[template: ${str(d.template)}]` : '');
      if (!text) continue;
      manychat.push({
        date: e.at,
        from: e.kind === 'whatsapp_in' ? 'client' : e.kind === 'whatsapp_staff' ? 'staff' : 'bot',
        ...(e.kind === 'whatsapp_staff' && e.by ? { staff: e.by } : {}),
        text: trunc(text),
      });
    } else if (e.kind === 'bot_signal') {
      if (botTaps.length >= MAX_BOT_TAPS) continue;
      const action = str(d.label) || str(d.meaning);
      if (!action) continue;
      botTaps.push({ date: e.at, action, ...(str(d.campaign) ? { campaign: str(d.campaign) } : {}) });
    } else if (e.kind === 'broadcast') {
      if (broadcasts.length >= MAX_BROADCASTS) continue;
      const name = str(d.label) || str(d.tag);
      if (name) broadcasts.push({ date: e.at, name });
    }
  }
  return { manychat: manychat.reverse(), botTaps: botTaps.reverse(), broadcasts: broadcasts.reverse() };
}

/** The route's cap, with room for the request wrapper. */
export const FACTS_BUDGET_CHARS = 55_000;

interface Trimmable { calls: { transcript: string }[]; whatsapp: unknown[]; manychat: unknown[]; followups: unknown[]; botTaps: unknown[] }

/**
 * Keep the facts under the budget, dropping the least useful first: call
 * transcripts (oldest first; the call summary stays), then the oldest message
 * of whichever WhatsApp history is longer, then the oldest bot taps and tasks.
 * Lists are oldest→newest except calls and follow-ups (newest first).
 */
export function fitFacts<T extends Trimmable>(facts: T, budget = FACTS_BUDGET_CHARS): T {
  const f = structuredClone(facts);
  const size = () => JSON.stringify(f).length;
  for (let i = f.calls.length - 1; i >= 0 && size() > budget; i--) f.calls[i]!.transcript = '';
  while (size() > budget && (f.whatsapp.length || f.manychat.length)) {
    if (f.manychat.length >= f.whatsapp.length) f.manychat.shift(); else f.whatsapp.shift();
  }
  while (size() > budget && f.botTaps.length) f.botTaps.shift();
  while (size() > budget && f.followups.length) f.followups.pop();
  return f;
}
