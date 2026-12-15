// Automated conversations on official WhatsApp lines (docs/whatsapp/official-platform.md,
// milestone 6). A flow is a graph of steps a company draws in the flow builder; the runner
// walks it one step at a time, driven by the customer's replies and a timer. Pure types,
// shared by the builder screen and the server runner.

export type NodeId = string;

/** How long an open question waits for an answer, and where to go when it gives up. */
export interface FlowTimeout {
  minutes: number;
  next: NodeId | null;
}

/** A reply button or a list row. `id` is what WhatsApp sends back when the customer taps it. */
export interface FlowChoice {
  id: string;
  title: string;
  /** List rows only. */
  description?: string;
  next: NodeId | null;
}

export type FlowCondition =
  | { subject: 'var'; name: string; op: 'equals' | 'contains' | 'empty' | 'filled'; value?: string }
  | { subject: 'tag'; tag: string; op: 'has' | 'lacks' }
  /** Local time of day, `HH:MM`; from > to wraps past midnight. */
  | { subject: 'hours'; from: string; to: string }
  /** Local weekdays, 0 Sunday to 6 Saturday. */
  | { subject: 'weekday'; days: number[] };

export type MediaNodeKind = 'image' | 'video' | 'document' | 'audio';

export type FlowNode =
  | { id: NodeId; type: 'text'; text: string; next: NodeId | null }
  | { id: NodeId; type: 'media'; kind: MediaNodeKind; link: string; caption?: string; filename?: string; next: NodeId | null }
  | {
      id: NodeId;
      type: 'buttons';
      text: string;
      header?: string;
      footer?: string;
      buttons: FlowChoice[];
      /** Where a typed answer goes instead of a tap; null asks again. */
      otherwise: NodeId | null;
      timeout?: FlowTimeout;
      /** Keep the tapped title in this variable. */
      saveAs?: string;
    }
  | {
      id: NodeId;
      type: 'list';
      text: string;
      header?: string;
      footer?: string;
      /** The label of the button that opens the list. */
      button: string;
      rows: FlowChoice[];
      otherwise: NodeId | null;
      timeout?: FlowTimeout;
      saveAs?: string;
    }
  | {
      id: NodeId;
      type: 'question';
      text: string;
      saveAs: string;
      expect: 'text' | 'number' | 'email' | 'phone';
      /** Sent when the answer doesn't fit; the question waits again, up to three tries. */
      retry?: string;
      next: NodeId | null;
      timeout?: FlowTimeout;
    }
  | { id: NodeId; type: 'condition'; rules: Array<{ when: FlowCondition; next: NodeId | null }>; otherwise: NodeId | null }
  | { id: NodeId; type: 'tag'; add: string[]; remove: string[]; next: NodeId | null }
  | { id: NodeId; type: 'assign'; userId: string; next: NodeId | null }
  /** Ends the flow and leaves the conversation to a person. */
  | { id: NodeId; type: 'handoff'; note?: string }
  | { id: NodeId; type: 'wait'; minutes: number; next: NodeId | null }
  /** An approved template: the only kind of message that can go after the 24-hour window. */
  // `shape`: what the template asked for when the values were filled (templateShape); the send refuses another.
  | { id: NodeId; type: 'template'; name: string; language: string; params: string[]; shape?: string; next: NodeId | null }
  | { id: NodeId; type: 'set'; name: string; value: string; next: NodeId | null }
  | { id: NodeId; type: 'end' };

export type FlowNodeType = FlowNode['type'];

export interface FlowGraph {
  version: 1;
  start: NodeId | null;
  nodes: FlowNode[];
  /** Where the builder draws each step; the runner ignores it. */
  positions?: Record<NodeId, { x: number; y: number }>;
}

export type FlowTrigger =
  | { type: 'keyword'; keywords: string[]; match: 'exact' | 'contains' | 'starts' }
  /** The customer's first message to this line. */
  | { type: 'first_message' }
  /** Any message no other flow takes, at most once per cooldown. */
  | { type: 'any_message'; cooldownHours: number }
  /** A message that comes from a Click-to-WhatsApp ad; no ids means any ad. */
  | { type: 'ad'; adIds: string[] }
  /** A quick-reply button on a template, by its payload. */
  | { type: 'button'; payloads: string[] }
  /** Started by a person from the inbox. */
  | { type: 'manual' };

export type FlowTriggerType = FlowTrigger['type'];

export type FlowWaiting =
  | { kind: 'reply'; node: NodeId; since: string; until: string | null; tries: number }
  | { kind: 'timer'; node: NodeId; until: string };

export interface FlowRunState {
  /** The next step to run; null when the flow has finished. */
  node: NodeId | null;
  waiting: FlowWaiting | null;
  vars: Record<string, string>;
  /** Steps taken so far, to stop a flow that loops without ever waiting. */
  steps: number;
}

export interface FlowContext {
  now: Date;
  /** IANA zone for the hours and weekday conditions. */
  timeZone: string;
  contact: { name: string | null; phone: string };
  /** Tag keys on the conversation. */
  tags: ReadonlySet<string>;
  /** The customer wrote within the last 24 hours, so free-form messages may go. */
  windowOpen: boolean;
}

export type FlowInput =
  | { type: 'none' }
  | { type: 'reply'; text: string | null; choiceId: string | null }
  | { type: 'timer' };

export type FlowAction =
  | { type: 'text'; node: NodeId; text: string }
  | { type: 'media'; node: NodeId; kind: MediaNodeKind; link: string; caption: string | null; filename: string | null }
  | { type: 'buttons'; node: NodeId; text: string; header: string | null; footer: string | null; buttons: Array<{ id: string; title: string }> }
  | {
      type: 'list';
      node: NodeId;
      text: string;
      header: string | null;
      footer: string | null;
      button: string;
      rows: Array<{ id: string; title: string; description: string | null }>;
    }
  | { type: 'template'; node: NodeId; name: string; language: string; params: string[]; shape?: string }
  | { type: 'tag'; node: NodeId; add: string[]; remove: string[] }
  | { type: 'assign'; node: NodeId; userId: string }
  | { type: 'handoff'; node: NodeId; note: string | null };

/**
 * `continue` means call again with no input; the others stop the runner until a reply,
 * the timer, or never.
 */
export type FlowHalt = 'continue' | 'wait_reply' | 'wait_timer' | 'done' | 'handoff' | 'failed';

export type FlowFailure = 'missing_node' | 'too_many_steps' | 'window_closed' | 'no_start';

export interface FlowStep {
  actions: FlowAction[];
  state: FlowRunState;
  halt: FlowHalt;
  /** When the timer should call again: a wait's end or a question's timeout. */
  wakeAt: string | null;
  error: FlowFailure | null;
}
