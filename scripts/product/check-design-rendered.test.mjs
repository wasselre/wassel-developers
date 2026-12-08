import { describe, expect, it } from 'vitest';
import { errors } from 'playwright-core';
import { boundCall, EVALUATE_TIMEOUT_MS } from './check-design-rendered.mjs';

/** A stand-in for Playwright's Page prototype: `evaluate` answers what the test gives it. */
function fakePage(answer) {
  const prototype = { evaluate() { return answer(); } };
  const page = Object.create(prototype);
  return { prototype, page };
}

const describePage = async (page) => `page ${page.name}: still drawn`;

describe('boundCall: no evaluation without an end', () => {
  it('keeps Playwright’s own 30 s default', () => {
    expect(EVALUATE_TIMEOUT_MS).toBe(30000);
  });

  it('fails a call the page never answers, naming the call and the page', async () => {
    const { prototype, page } = fakePage(() => new Promise(() => {}));
    page.name = 'http://127.0.0.1:1/x.html';
    boundCall(prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 20 });
    const failure = await page.evaluate().then(() => null, (error) => error);
    expect(failure).toBeInstanceOf(errors.TimeoutError);
    expect(failure.name).toBe('TimeoutError');
    expect(failure.message).toContain('page.evaluate: no answer in 0.02 s; the page stopped answering');
    expect(failure.message).toContain('page http://127.0.0.1:1/x.html: still drawn');
    // Its stack is the caller's, so the check's own line (the step) is in it, with the page's description.
    expect(failure.stack).toContain('page http://127.0.0.1:1/x.html: still drawn');
    expect(failure.stack).toContain('check-design-rendered.test.mjs');
  });

  it('passes an answer and an error through unchanged, and retries nothing', async () => {
    let calls = 0;
    const answered = fakePage(() => { calls += 1; return Promise.resolve(42); });
    boundCall(answered.prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 1000 });
    await expect(answered.page.evaluate()).resolves.toBe(42);
    expect(calls).toBe(1);

    const refusal = new Error('Execution context was destroyed');
    const failed = fakePage(() => { calls += 1; return Promise.reject(refusal); });
    boundCall(failed.prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 1000 });
    await expect(failed.page.evaluate()).rejects.toBe(refusal);
    expect(calls).toBe(2);
  });

  it('keeps a longer limit the check chose, and never shortens one', async () => {
    const slow = fakePage(() => new Promise((resolve) => setTimeout(() => resolve('late'), 60)));
    slow.page.name = 'slow';
    boundCall(slow.prototype, 'locator', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 20, chosenOf: () => 200 });
    await expect(slow.page.evaluate()).resolves.toBe('late');

    const stuck = fakePage(() => new Promise(() => {}));
    stuck.page.name = 'stuck';
    boundCall(stuck.prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 20, chosenOf: () => 40 });
    const failure = await stuck.page.evaluate().then(() => null, (error) => error);
    expect(failure.message).toContain('page.evaluate: no answer in 0.04 s');

    // A shorter chosen default (the HR checks' 12 s) or Playwright's 0 ("no limit") leaves the 30 s bound as it is.
    const short = fakePage(() => new Promise(() => {}));
    short.page.name = 'short';
    boundCall(short.prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 20, chosenOf: () => 0 });
    const shortFailure = await short.page.evaluate().then(() => null, (error) => error);
    expect(shortFailure.message).toContain('page.evaluate: no answer in 0.02 s');
  });

  it('still fails when the page cannot even be described', async () => {
    const { prototype, page } = fakePage(() => new Promise(() => {}));
    boundCall(prototype, 'locator', 'evaluate', { pageOf: () => { throw new Error('no page'); }, describe: describePage, timeoutMs: 20 });
    const failure = await page.evaluate().then(() => null, (error) => error);
    expect(failure).toBeInstanceOf(errors.TimeoutError);
    expect(failure.message).toBe('locator.evaluate: no answer in 0.02 s; the page stopped answering');
  });

  it('bounds a call once, however often the prototypes are patched', async () => {
    const { prototype } = fakePage(() => Promise.resolve(1));
    boundCall(prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 1000 });
    const first = prototype.evaluate;
    boundCall(prototype, 'page', 'evaluate', { pageOf: (owner) => owner, describe: describePage, timeoutMs: 1000 });
    expect(prototype.evaluate).toBe(first);
  });
});
