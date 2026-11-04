export interface RequestTicket<Key> {
  readonly key: Key;
  readonly sequence: number;
}

export type RequestOutcome<Value> =
  | { status: 'ok'; value: Value }
  | { status: 'error'; error: unknown }
  | { status: 'stale' };

export interface RequestOwner<Key> {
  activate(key: Key): void;
  begin(key: Key): RequestTicket<Key> | null;
  owns(ticket: RequestTicket<Key>): boolean;
  run<Value>(ticket: RequestTicket<Key>, request: () => Promise<Value>): Promise<RequestOutcome<Value>>;
  invalidate(): void;
}

/** Only the mounted scope may start work, and only its newest request may settle state. */
export function createRequestOwner<Key>(): RequestOwner<Key> {
  let sequence = 0;
  let scope: { key: Key } | null = null;
  let current: RequestTicket<Key> | null = null;
  const owns = (ticket: RequestTicket<Key>) => current === ticket;
  return {
    activate(key) {
      if (scope?.key === key) return;
      scope = { key }; current = null; sequence += 1;
    },
    begin(key) {
      if (scope?.key !== key) return null;
      current = { key, sequence: ++sequence };
      return current;
    },
    owns,
    async run(ticket, request) {
      if (!owns(ticket)) return { status: 'stale' };
      try {
        const value = await request();
        return owns(ticket) ? { status: 'ok', value } : { status: 'stale' };
      } catch (error) {
        return owns(ticket) ? { status: 'error', error } : { status: 'stale' };
      }
    },
    invalidate() { scope = null; current = null; sequence += 1; },
  };
}
