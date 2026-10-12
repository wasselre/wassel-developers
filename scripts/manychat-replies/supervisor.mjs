// Keeps the reply sender up through database blips without ever sending a reply
// twice. Retried inside the process: everything before a reply is claimed (the
// startup probe, lease, heartbeat, claim and release). A claimed reply that fails
// is recorded (blocked or uncertain) and the worker stops, as before. If the
// database is down at that moment, recording the reply and releasing the lease
// are retried first. Recovery only writes outcomes and frees the lease: it never
// opens a browser or sends.
const FATAL = 'browser_release_unconfirmed_lease_retained';
const CODES = ['queue_unavailable', 'browser_busy', 'worker_disabled', 'unfinished_job_lease_retained', 'reply_unrecorded', 'lease_lost', 'source_unavailable'];
const code = error => CODES.includes(error?.message) ? error.message : 'source_unavailable';
export const backoffMs = (attempt, { baseMs = 5000, maxMs = 300000 } = {}) =>
  Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));

/** Records what a failed cycle left behind for its lease token, then frees the lease. */
export async function recoverReply(store, pending) {
  for (const row of await store.claimedBy(pending.leaseToken)) {
    const own = row.request_id === pending.requestId;
    // A send result that could not be written is written now; anything else is
    // blocked (never begun) or uncertain (begun), exactly as a failed cycle would.
    if (own && pending.result && row.state === 'attempting') await store.finish(pending.leaseToken, row.request_id, pending.result);
    else await store.fail(pending.leaseToken, row.request_id, own ? pending.reason : 'preparation_failed');
  }
  await store.lease(pending.leaseToken, 'release'); // false: no longer ours
}

export async function superviseReplies({ mode = 'watch', store, runOnce, probe, sleep, stopped = () => false, now = Date.now,
  log = () => {}, pollIntervalMs = 3000, disabledPollMs = 60000, retry = {} }) {
  let pending = null, failures = 0, since = null, probed = false, gated = true, idleLogged = false;
  const done = entry => { log(entry); return entry; };
  const settle = () => pending && recoverReply(store, pending).then(() => { pending = null; }, () => {});
  while (!stopped()) {
    try {
      if (pending) {
        const recovered = pending;
        await recoverReply(store, recovered); pending = null;
        log({ status: 'recovered_lease', phase: recovered.phase, requestId: recovered.requestId ?? null });
        if (recovered.stopAfter) return done({ status: 'stopped', code: 'reply_requires_review', requestId: recovered.requestId ?? null });
        if (recovered.outcome && recovered.outcome.status !== 'idle') log(recovered.outcome);
      }
      // While switched off, wait without the lease or a browser; probe again once on.
      if (gated) {
        if (!await store.enabled()) {
          if (mode !== 'watch') return done({ status: 'disabled' });
          if (!idleLogged) { await store.offline(); idleLogged = true; log({ status: 'disabled' }); }
          await sleep(disabledPollMs); continue;
        }
        gated = false; idleLogged = false; probed = false;
      }
      if (!probed) { await store.offline(); log(await probe()); probed = true; }
      const result = await runOnce();
      if (failures) log({ status: 'recovered', attempts: failures, downMs: now() - since });
      failures = 0; since = null;
      if (result.status !== 'idle') log(result);
      if (result.status === 'stopped' || mode !== 'watch') return result;
      await sleep(pollIntervalMs);
    } catch (error) {
      if (error?.message === FATAL) return done({ status: 'stopped', code: FATAL, leaseHeld: true });
      if (error?.leaseToken && !pending) pending = { leaseToken: error.leaseToken, phase: error.phase || 'probe', requestId: error.requestId,
        result: error.result, reason: error.reason, stopAfter: Boolean(error.stopAfter), outcome: error.outcome };
      if (mode !== 'watch') { await settle(); return done({ status: error?.message === 'worker_disabled' ? 'disabled' : 'stopped', code: code(error), leaseHeld: Boolean(pending) }); }
      if (error?.message === 'worker_disabled') {
        // Waits for the database gates instead of exiting: Fly restarts any exit.
        failures = 0; since = null; gated = true;
        if (!stopped()) await sleep(disabledPollMs);
        continue;
      }
      failures++; since ??= now();
      const wait = backoffMs(failures, retry);
      log({ status: 'retrying', code: code(error), attempt: failures, retryInMs: wait, leaseHeld: Boolean(pending), requestId: pending?.requestId ?? null });
      if (!stopped()) await sleep(wait);
    }
  }
  // Shutting down (SIGTERM): one last attempt to record and free what a failed cycle left.
  await settle();
  return done({ status: 'shutdown', leaseHeld: Boolean(pending) });
}
