import { afterEach, describe, expect, it } from 'vitest';
import { installCallTapPreviewRpc, tapThenCall } from './callTap';

afterEach(() => installCallTapPreviewRpc(null));

describe('Call-button tap', () => {
  it('logs the tap on the task before the phone app opens', async () => {
    const order: string[] = [];
    installCallTapPreviewRpc(async (name, args) => { order.push(`${name}:${args.p_task}`); return { logged: true, call_started_at: '2027-01-03T07:00:00Z', taps: 1 }; });
    const r = await tapThenCall('task-1', 'tel:+966500000001', { open: (h) => order.push(`open:${h}`) });
    expect(order).toEqual(['app_followup_call_tap:task-1', 'open:tel:+966500000001']);
    expect(r?.logged).toBe(true);
  });
  it('a slow network never blocks the call; a refusal is reported and the call still opens', async () => {
    const opened: string[] = [];
    installCallTapPreviewRpc(() => new Promise(() => undefined));
    const started = Date.now();
    await tapThenCall('task-2', 'tel:1', { waitMs: 50, open: (h) => opened.push(h) });
    expect(opened).toEqual(['tel:1']);
    expect(Date.now() - started).toBeLessThan(1000);
    const errors: unknown[] = [];
    installCallTapPreviewRpc(async () => { throw new Error('Only the person assigned to this task can log its call'); });
    expect(await tapThenCall('task-3', 'tel:2', { open: (h) => opened.push(h), onError: (e) => errors.push(e) })).toBeNull();
    expect(opened).toEqual(['tel:1', 'tel:2']);
    expect(errors).toHaveLength(1);
  });
});
