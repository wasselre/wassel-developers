import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startClientSummaryPolling, type ClientSummaryPollTimers } from './poll';
import type { SavedClientSummary } from './client';

const saved = (overrides: Partial<SavedClientSummary> = {}): SavedClientSummary => ({
  summary: 'Existing summary', covered_until: '2026-11-04T10:00:00Z', generated_at: '2026-11-04T10:00:00Z', mode: 'full',
  stale: true, pending: true, last_error: null, waiting_for: null, ask_admins: [], ...overrides,
});

const timers = (): ClientSummaryPollTimers => ({
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
});

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('client summary polling', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('polls slowly through a budget wait and stops when the summary resumes', async () => {
    const load = vi.fn()
      .mockResolvedValueOnce(saved({ waiting_for: 'budget_reached' }))
      .mockResolvedValueOnce(saved({ waiting_for: null, pending: false, stale: false }));
    const onSummary = vi.fn();
    const stop = startClientSummaryPolling({ load, onSummary, onError: vi.fn(), timers: timers(), initialDelayMs: 1_000 });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(onSummary).toHaveBeenLastCalledWith(expect.objectContaining({ waiting_for: 'budget_reached' }));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onSummary).toHaveBeenLastCalledWith(expect.objectContaining({ pending: false }));
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('reports a transient read failure and retries slowly instead of stopping', async () => {
    const failure = new Error('temporary read failure');
    const load = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(saved({ pending: false, stale: false }));
    const onError = vi.fn();
    const onSummary = vi.fn();
    const stop = startClientSummaryPolling({ load, onSummary, onError, timers: timers(), initialDelayMs: 1_000 });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(onSummary).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onSummary).toHaveBeenCalledWith(expect.objectContaining({ pending: false }));
    stop();
  });

  it('never overlaps reads and suppresses a late response after stop', async () => {
    const read = deferred<SavedClientSummary>();
    const load = vi.fn(() => read.promise);
    const onSummary = vi.fn();
    const onError = vi.fn();
    const stop = startClientSummaryPolling({ load, onSummary, onError, timers: timers(), initialDelayMs: 1_000 });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
    read.resolve(saved({ pending: true }));
    await flush();
    expect(onSummary).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a client switch makes the old read and its scheduling inert', async () => {
    const oldRead = deferred<SavedClientSummary>();
    const oldSummary = vi.fn();
    const stopOld = startClientSummaryPolling({
      load: () => oldRead.promise, onSummary: oldSummary, onError: vi.fn(), timers: timers(), initialDelayMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(1_000);

    stopOld();
    const current = saved({ summary: 'Current client', pending: false, stale: false });
    const currentSummary = vi.fn();
    const stopCurrent = startClientSummaryPolling({
      load: vi.fn().mockResolvedValue(current), onSummary: currentSummary, onError: vi.fn(), timers: timers(), initialDelayMs: 1_000,
    });
    oldRead.resolve(saved({ summary: 'Old client', pending: true }));
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();

    expect(oldSummary).not.toHaveBeenCalled();
    expect(currentSummary).toHaveBeenCalledWith(current);
    expect(vi.getTimerCount()).toBe(0);
    stopCurrent();
  });

  it('a late failure after unmount is neither shown nor retried', async () => {
    const read = deferred<SavedClientSummary>();
    const onError = vi.fn();
    const stop = startClientSummaryPolling({
      load: () => read.promise, onSummary: vi.fn(), onError, timers: timers(), initialDelayMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    stop();
    read.reject(new Error('late failure'));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
