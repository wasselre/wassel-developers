// A virtual clock for the replay harness: Date, setTimeout and AbortSignal.timeout run on simulated time, so a 40-minute
// order is replayed in a second and its durations are exact. PGlite reads Date.now() for now(), so the database agrees.
// Time moves only when nothing real is in flight: database calls and digests are counted (`real`), then the earliest
// timer fires.
const RealDate = globalThis.Date;
const realSetImmediate = globalThis.setImmediate;

let current = 0;
let queue = [];
let sequence = 0;
let inFlight = 0;

class VirtualDate extends RealDate {
  constructor(...args) { if (args.length === 0) super(current); else super(...args); }
  static now() { return current; }
}

export const nowMs = () => current;

export function at(ms, fn) {
  const entry = { at: ms, order: sequence += 1, fn };
  queue.push(entry);
  return entry;
}

export const sleep = (ms) => new Promise((resolve) => { at(current + Math.max(0, ms), resolve); });

/** Count a really asynchronous call, so time never moves while it runs. */
export function real(promise) {
  inFlight += 1;
  return Promise.resolve(promise).finally(() => { inFlight -= 1; });
}

export function install(start) {
  current = start;
  globalThis.Date = VirtualDate;
  globalThis.setTimeout = (fn, ms = 0, ...args) => {
    const entry = at(current + Math.max(0, Number(ms) || 0), () => fn(...args));
    entry.unref = () => entry;
    entry.ref = () => entry;
    return entry;
  };
  globalThis.clearTimeout = (entry) => { queue = queue.filter((item) => item !== entry); };
  AbortSignal.timeout = (ms) => {
    const controller = new AbortController();
    at(current + ms, () => controller.abort(new DOMException('The operation timed out', 'TimeoutError')));
    return controller.signal;
  };
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest = (...args) => real(digest(...args));
}

/** Start a new scenario: later than every earlier one, with no timers left from it. */
export function reset(start) {
  queue = [];
  current = Math.max(current, start);
}

const turn = () => new Promise((resolve) => { realSetImmediate(resolve); });

async function settle() {
  for (let quiet = 0; quiet < 6;) {
    await turn();
    quiet = inFlight === 0 ? quiet + 1 : 0;
  }
}

/** Run until `finished()` answers true, or until `until` (virtual ms). Answers whether it finished. */
export async function runUntil(finished, until) {
  for (;;) {
    await settle();
    if (finished()) return true;
    if (queue.length === 0) return false;
    let next = queue[0];
    for (const item of queue) if (item.at < next.at || (item.at === next.at && item.order < next.order)) next = item;
    if (next.at > until) { current = until; return false; }
    queue = queue.filter((item) => item !== next);
    current = Math.max(current, next.at);
    next.fn();
  }
}
