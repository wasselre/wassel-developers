import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPoll, type PollEnvironment } from './poll';

function page() {
  let hidden = false;
  const doc = new EventTarget(), win = new EventTarget();
  const env: PollEnvironment = {
    document: {
      get hidden() { return hidden; },
      addEventListener: (type, listener) => doc.addEventListener(type, listener),
      removeEventListener: (type, listener) => doc.removeEventListener(type, listener),
    },
    window: {
      addEventListener: (type, listener) => win.addEventListener(type, listener),
      removeEventListener: (type, listener) => win.removeEventListener(type, listener),
    },
  };
  return {
    env,
    setHidden(value: boolean) { hidden = value; doc.dispatchEvent(new Event('visibilitychange')); },
    fire(type: string) { win.dispatchEvent(new Event(type)); },
  };
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('startPoll', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('ticks only while visible and refreshes at once when the page returns', async () => {
    const { env, setHidden } = page();
    const run = vi.fn(async () => {});
    const onHidden = vi.fn();
    startPoll(run, { intervalMs: 30_000, onHidden }, env);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(true);
    expect(onHidden).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(false);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('skips ticks during a slow run and queues one rerun for refreshes that land mid-run', async () => {
    const { env } = page();
    const slow = deferred();
    const run = vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValue(undefined);
    const poll = startPoll(run, { intervalMs: 30_000 }, env);
    poll.refresh();
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(65_000);
    expect(run).toHaveBeenCalledTimes(1);
    poll.refresh();
    poll.refresh();
    expect(run).toHaveBeenCalledTimes(1);
    slow.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('measures the period from the last refresh, whatever triggered it', async () => {
    const { env } = page();
    const run = vi.fn(async () => {});
    const poll = startPoll(run, { intervalMs: 30_000 }, env);
    await vi.advanceTimersByTimeAsync(20_000);
    poll.refresh();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('refreshes on configured window events while visible, runs explicit refreshes while hidden, and stops cleanly', async () => {
    const { env, setHidden, fire } = page();
    const run = vi.fn(async () => {});
    const poll = startPoll(run, { intervalMs: 30_000, refreshOn: ['online'] }, env);
    fire('online');
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    fire('focus');
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(true);
    fire('online');
    expect(run).toHaveBeenCalledTimes(1);
    poll.refresh();
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    poll.stop();
    setHidden(false);
    fire('online');
    poll.refresh();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('with catchUpOnly, runs on return only when a tick came due while hidden', async () => {
    const { env, setHidden } = page();
    const run = vi.fn(async () => {});
    startPoll(run, { intervalMs: 30_000, catchUpOnly: true }, env);
    await vi.advanceTimersByTimeAsync(10_000);
    setHidden(true);
    await vi.advanceTimersByTimeAsync(5_000);
    setHidden(false);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(true);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(false);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('swallows failures and keeps polling', async () => {
    const { env } = page();
    const run = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => { throw new Error('bug'); })
      .mockResolvedValue(undefined);
    const poll = startPoll(run, { intervalMs: 30_000 }, env);
    poll.refresh();
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(3);
  });
});
