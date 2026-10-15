/**
 * Background refresh for always-mounted surfaces. Each request from Riyadh to
 * the Sydney database costs about half a second, so polling is a safety net:
 *
 * - The timer ticks only while the page is visible; nothing runs while
 *   `document.hidden`, and becoming visible again refreshes at once (or, with
 *   `catchUpOnly`, only when a tick came due while hidden).
 * - In-flight guard: a tick that lands while the previous run is still pending
 *   is skipped. An explicit `refresh()` (a realtime event, a service-worker
 *   message) that lands mid-run is queued and runs once when the run settles,
 *   so a change announced during a request is never lost.
 * - Every run restarts the countdown, so the period is measured from the last
 *   refresh, whatever triggered it.
 *
 * `run` reports its own errors; a thrown error or rejection is swallowed here.
 * Nothing runs until the first tick unless the caller calls `refresh()`.
 */
export interface PollOptions {
  /** Period between refreshes while the page is visible. */
  intervalMs: number;
  /** Window events that refresh at once while the page is visible. */
  refreshOn?: ReadonlyArray<'online' | 'focus'>;
  /** On becoming visible, run only if a tick came due while hidden; otherwise resume the countdown. */
  catchUpOnly?: boolean;
  /** Called whenever the page becomes hidden. */
  onHidden?: () => void;
}

export interface Poll {
  /** Run now, even while hidden; mid-run, run once more when the current run settles. */
  refresh(): void;
  stop(): void;
}

type Listen = (type: string, listener: () => void) => void;
/** The page APIs a poll uses; tests pass a stand-in. */
export interface PollEnvironment {
  document: { readonly hidden: boolean; addEventListener: Listen; removeEventListener: Listen };
  window: { addEventListener: Listen; removeEventListener: Listen };
}

export function startPoll(
  run: () => unknown,
  { intervalMs, refreshOn = [], catchUpOnly = false, onHidden }: PollOptions,
  env: PollEnvironment = { document, window },
): Poll {
  // The countdown starts now; `lastStart` then tracks the latest run.
  let stopped = false, running = false, queued = false, lastStart = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const arm = (delay = intervalMs) => {
    disarm();
    if (stopped || env.document.hidden) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (running) arm(); // Skip this tick; the pending run is still fresh.
      else execute();
    }, delay);
  };
  const execute = () => {
    running = true;
    queued = false;
    lastStart = Date.now();
    arm();
    let pending: unknown;
    try { pending = run(); } catch { pending = undefined; }
    void Promise.resolve(pending).catch(() => undefined).finally(() => {
      running = false;
      if (queued && !stopped) execute();
    });
  };
  const onVisibility = () => {
    if (stopped) return;
    if (env.document.hidden) {
      disarm();
      onHidden?.();
      return;
    }
    if (running) return arm();
    const due = lastStart + intervalMs - Date.now();
    if (catchUpOnly && due > 0) arm(due);
    else execute();
  };
  const onWindowEvent = () => {
    if (!stopped && !running && !env.document.hidden) execute();
  };
  env.document.addEventListener('visibilitychange', onVisibility);
  for (const type of refreshOn) env.window.addEventListener(type, onWindowEvent);
  arm();
  return {
    refresh() {
      if (stopped) return;
      if (running) queued = true;
      else execute();
    },
    stop() {
      stopped = true;
      disarm();
      env.document.removeEventListener('visibilitychange', onVisibility);
      for (const type of refreshOn) env.window.removeEventListener(type, onWindowEvent);
    },
  };
}
