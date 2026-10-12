// Keeps the cloud collector alive through transient failures (a database or
// pooler blip, a ManyChat/Browserbase hiccup). Only a browser that may still be
// running stops the process; it keeps the shared lease on purpose so no second
// browser opens until someone confirms the first one is gone.
const KNOWN = ['database_unavailable', 'lease_lost', 'browser_release_unconfirmed', 'collector_disabled'];
export const FATAL_CODES = new Set(['browser_release_unconfirmed']);
export const failureCode = error => KNOWN.includes(error?.message) ? error.message : 'source_unavailable';
export const backoffMs = (attempt, { baseMs = 5000, maxMs = 300000 } = {}) =>
  Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));

/**
 * Runs collector cycles until stopped. A failed cycle waits 5s, 10s, 20s … up to
 * 5 min and tries again. The failure is written to the collector row (which
 * raises the health alert) only once it has lasted `reportAfterMs`, so a brief
 * blip does not page anyone; a longer outage also shows as a stale heartbeat.
 * A lease the failed cycle could not release is released before the next one.
 */
export async function superviseCollector({ mode = 'watch', runOnce, store, sleep, pollIntervalMs,
  stopped = () => false, now = Date.now, log = () => {}, disabledPollMs = 60000, retry = {} }) {
  const reportAfterMs = retry.reportAfterMs ?? 120000;
  let failures = 0, since = null, reported = false, heldLease = null, last = null;
  while (!stopped()) {
    try {
      if (heldLease) {
        const released = await store.lease(heldLease, 'release'); // false: no longer ours, nothing to free
        log({ status: 'lease_released', released }); heldLease = null;
      }
      last = await runOnce();
      if (failures) log({ status: 'recovered', attempts: failures, downMs: now() - since });
      failures = 0; since = null; reported = false;
      log(last);
      if (mode !== 'watch') return last;
      // Disabled waits for the database gate instead of exiting: Fly restarts any exit.
      if (!stopped()) await sleep(last.status === 'disabled' ? disabledPollMs : pollIntervalMs);
    } catch (error) {
      const code = failureCode(error);
      if (error?.leaseToken) heldLease = error.leaseToken;
      if (FATAL_CODES.has(code) || mode !== 'watch') {
        if (heldLease && !FATAL_CODES.has(code)) await store.lease(heldLease, 'release').then(() => { heldLease = null; }, () => {});
        await store.failed(code).catch(() => {});
        last = { status: 'stopped', code, leaseHeld: Boolean(heldLease) || FATAL_CODES.has(code) };
        log(last); return last;
      }
      failures++; since ??= now();
      if (!reported && now() - since >= reportAfterMs) reported = await store.failed(code).then(() => true, () => false);
      const wait = backoffMs(failures, retry);
      log({ status: 'retrying', code, attempt: failures, retryInMs: wait, reported, leaseHeld: Boolean(heldLease) });
      if (!stopped()) await sleep(wait);
    }
  }
  // Shutting down (SIGTERM): one last attempt to free a lease left by a failed cycle.
  if (heldLease) await store.lease(heldLease, 'release').then(() => { heldLease = null; }, () => {});
  last = { status: 'shutdown', leaseHeld: Boolean(heldLease) };
  log(last); return last;
}
