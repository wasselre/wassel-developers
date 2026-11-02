// Which flow, if any, a customer's message starts. One flow per message, in this order:
// an ad, a template button, a keyword (exact, then starting with, then containing), the
// first message, then the default reply. While a flow is already running with the customer,
// only an ad, a template button or an exact keyword takes over; anything else belongs to
// the running flow.

import { normalizeText } from './text.js';
import type { FlowTrigger, FlowTriggerType } from './types.js';

export interface TriggerFlow {
  id: string;
  triggers: FlowTrigger[];
}

export interface TriggerMessage {
  /** The message text, a caption, or a tapped button's title. */
  text: string | null;
  /** A template quick-reply payload, when the customer tapped one. */
  buttonPayload: string | null;
  /** The ad's id when the message came from a Click-to-WhatsApp ad. */
  adId: string | null;
  fromAd: boolean;
  /** No earlier message from this customer to this line. */
  firstMessage: boolean;
}

export interface TriggerState {
  now: Date;
  /** A flow is running with this customer on this line. */
  running: boolean;
  /** When a default-reply flow last started with this customer, per flow id. */
  lastDefaultReply: ReadonlyMap<string, string>;
}

export interface TriggerMatch {
  flowId: string;
  trigger: FlowTriggerType;
  /** Replaces the flow already running with the customer. */
  interrupts: boolean;
}

/**
 * 0 for the whole message, 1 for its start, 2 anywhere in it. Matching is on letters, not
 * whole words: Arabic joins "the", "and" and "with" to the word, so "سعر" must match "السعر".
 */
function keywordRank(trigger: Extract<FlowTrigger, { type: 'keyword' }>, text: string): number | null {
  let best: number | null = null;
  for (const raw of trigger.keywords) {
    const keyword = normalizeText(raw);
    if (keyword === '') continue;
    let rank: number | null = null;
    if (text === keyword) rank = 0;
    else if (trigger.match !== 'exact' && text.startsWith(keyword)) rank = 1;
    else if (trigger.match === 'contains' && text.includes(keyword)) rank = 2;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

export function matchTrigger(flows: TriggerFlow[], message: TriggerMessage, state: TriggerState): TriggerMatch | null {
  const first = <T extends FlowTrigger>(type: T['type'], test: (trigger: T) => boolean): string | null => {
    for (const flow of flows) {
      if (flow.triggers.some((t) => t.type === type && test(t as T))) return flow.id;
    }
    return null;
  };

  if (message.fromAd) {
    const specific = message.adId ? first<Extract<FlowTrigger, { type: 'ad' }>>('ad', (t) => t.adIds.includes(message.adId as string)) : null;
    const any = specific ?? first<Extract<FlowTrigger, { type: 'ad' }>>('ad', (t) => t.adIds.length === 0);
    if (any) return { flowId: any, trigger: 'ad', interrupts: state.running };
  }

  if (message.buttonPayload) {
    const payload = message.buttonPayload;
    const id = first<Extract<FlowTrigger, { type: 'button' }>>('button', (t) => t.payloads.includes(payload));
    if (id) return { flowId: id, trigger: 'button', interrupts: state.running };
  }

  const text = message.text ? normalizeText(message.text) : '';
  if (text !== '') {
    let best: { id: string; rank: number } | null = null;
    for (const flow of flows) {
      for (const trigger of flow.triggers) {
        if (trigger.type !== 'keyword') continue;
        const rank = keywordRank(trigger, text);
        if (rank !== null && (best === null || rank < best.rank)) best = { id: flow.id, rank };
      }
    }
    if (best && (!state.running || best.rank === 0)) return { flowId: best.id, trigger: 'keyword', interrupts: state.running };
  }

  if (state.running) return null;

  if (message.firstMessage) {
    const id = first('first_message', () => true);
    if (id) return { flowId: id, trigger: 'first_message', interrupts: false };
  }

  for (const flow of flows) {
    for (const trigger of flow.triggers) {
      if (trigger.type !== 'any_message') continue;
      const last = state.lastDefaultReply.get(flow.id);
      const lastAt = last ? Date.parse(last) : NaN;
      if (Number.isFinite(lastAt) && state.now.getTime() - lastAt < trigger.cooldownHours * 3_600_000) continue;
      return { flowId: flow.id, trigger: 'any_message', interrupts: false };
    }
  }
  return null;
}
