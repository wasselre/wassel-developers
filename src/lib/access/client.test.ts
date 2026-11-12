import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAccessStore } from './useAccess';
import { ACCESS_READ_TIMEOUT_MS, AccessTimeoutError, accessRpc, installAccessPreviewRpc, loadMyAccess } from './client';

// RV-FA-1: the reads every route guard waits on fail after a bounded time, so a stalled request never leaves a
// guarded page waiting for ever.
describe('access reads have a deadline', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('fails app_access_me that never answers once the deadline passes', async () => {
    installAccessPreviewRpc(() => new Promise(() => undefined));
    const outcome = loadMyAccess().then(() => 'answered', (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(ACCESS_READ_TIMEOUT_MS - 1);
    let settled = false;
    void outcome.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBeInstanceOf(AccessTimeoutError);
  });

  it('bounds the modules read too, and passes a timely answer through', async () => {
    installAccessPreviewRpc((name) => (name === 'app_modules_me' ? new Promise(() => undefined) : Promise.resolve({ user_id: 'u' })));
    const modules = accessRpc('app_modules_me').catch((error: unknown) => error);
    await expect(loadMyAccess()).resolves.toEqual({ user_id: 'u' });
    await vi.advanceTimersByTimeAsync(ACCESS_READ_TIMEOUT_MS);
    expect(await modules).toBeInstanceOf(AccessTimeoutError);
  });

  it('does not put a deadline on a save', async () => {
    installAccessPreviewRpc(() => new Promise((resolve) => setTimeout(() => resolve('saved'), ACCESS_READ_TIMEOUT_MS * 2)));
    const save = accessRpc('app_access_save');
    await vi.advanceTimersByTimeAsync(ACCESS_READ_TIMEOUT_MS * 2);
    await expect(save).resolves.toBe('saved');
  });

  it('settles the access store as failed when app_access_me never answers, so a guard can decide', async () => {
    installAccessPreviewRpc(() => new Promise(() => undefined));
    useAccessStore.setState({ me: null, status: 'idle', error: '' });
    const load = useAccessStore.getState().load(true);
    expect(useAccessStore.getState().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(ACCESS_READ_TIMEOUT_MS);
    await load;
    expect(useAccessStore.getState().status).toBe('error');
  });
});
