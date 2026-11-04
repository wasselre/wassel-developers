import type { SavedClientSummary } from './client';

export interface ClientSummaryPollTimers {
  setTimeout: (callback: () => void, delayMs: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
}

interface ClientSummaryPollOptions {
  load: () => Promise<SavedClientSummary>;
  onSummary: (summary: SavedClientSummary) => void;
  onError: (error: unknown) => void;
  timers?: ClientSummaryPollTimers;
  initialDelayMs?: number;
  pendingDelayMs?: number;
  waitingDelayMs?: number;
  activeLimitMs?: number;
}

const browserTimers = (): ClientSummaryPollTimers => ({
  setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
  now: () => Date.now(),
});

/**
 * Follow a queued summary with reads only. One instance owns one timer and at most one read;
 * stopping it makes an in-flight response inert, so an old client cannot repaint or reschedule.
 */
export function startClientSummaryPolling({
  load, onSummary, onError, timers = browserTimers(), initialDelayMs = 8_000,
  pendingDelayMs = 8_000, waitingDelayMs = 60_000, activeLimitMs = 4 * 60_000,
}: ClientSummaryPollOptions): () => void {
  let stopped = false;
  let inFlight = false;
  let timer: unknown = null;
  let activeStarted: number | null = null;

  const stop = () => {
    stopped = true;
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };
  const schedule = (delayMs: number) => {
    if (stopped || timer !== null) return;
    timer = timers.setTimeout(() => { timer = null; void tick(); }, delayMs);
  };
  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const summary = await load();
      if (stopped) return;
      onSummary(summary);
      if (stopped) return;
      if (summary.waiting_for) activeStarted = null;
      else if (activeStarted === null) activeStarted = timers.now();
      if (!summary.pending || (activeStarted !== null && timers.now() - activeStarted > activeLimitMs)) return;
      schedule(summary.waiting_for ? waitingDelayMs : pendingDelayMs);
    } catch (error) {
      if (stopped) return;
      onError(error);
      if (!stopped) schedule(waitingDelayMs);
    } finally {
      inFlight = false;
    }
  };

  schedule(initialDelayMs);
  return stop;
}
