/**
 * One paid model call per reader step (board B10, live test 29 Nov). A refresh cut the browser off from a page
 * call in flight; the call still finished and was billed, and the resumed reading paid for the same page again.
 * The browser now sends each step's key (project, file, page, step); the route claims it in
 * `app_reader_step_answers` before calling the model. A kept answer is returned without a call; a call still
 * running for the same key is waited for; a claim whose call never finished is taken over after a while.
 * When the store itself cannot be reached (an older database, a network blip), the step is asked as before:
 * the reading never stops because of this guard.
 */
import { createHash } from 'node:crypto';

export type ClaimState = { state: 'claimed' } | { state: 'running' } | { state: 'done'; result: unknown };

export interface StepStore {
  claim(key: string, action: string): Promise<ClaimState>;
  finish(key: string, result: unknown | null): Promise<void>;
}

export interface StepOnceOptions {
  /** How often a waiting request looks again. */
  pollMs?: number;
  /** How long a request waits for another one's call before it gives up (inside the route's 180 s). */
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export type StepOutcome<T> = { result: T; reused: boolean } | { busy: true };

/** The stored key: a hash of the step and the browser's key, so no file name is kept on the server. */
export function stepKey(action: string, requestKey: string): string {
  return createHash('sha256').update(`${action}|${requestKey}`).digest('hex');
}

/** The browser's key, when it sent a usable one. */
export function requestKeyOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 600 ? value : null;
}

export async function stepOnce<T>(store: StepStore, key: string, action: string, call: () => Promise<T>, options: StepOnceOptions = {}): Promise<StepOutcome<T>> {
  const pollMs = options.pollMs ?? 2_000;
  const waitMs = options.waitMs ?? 150_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const started = now();
  for (;;) {
    let claim: ClaimState;
    try {
      claim = await store.claim(key, action);
    } catch {
      return { result: await call(), reused: false };
    }
    if (claim.state === 'done') return { result: claim.result as T, reused: true };
    if (claim.state === 'claimed') {
      let result: T;
      try {
        result = await call();
      } catch (err) {
        await store.finish(key, null).catch(() => undefined);
        throw err;
      }
      await store.finish(key, result).catch(() => undefined);
      return { result, reused: false };
    }
    if (now() - started >= waitMs) return { busy: true };
    await sleep(pollMs);
  }
}
