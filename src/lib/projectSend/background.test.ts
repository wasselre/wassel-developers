import { describe, expect, it, vi } from 'vitest';
import { allSends, startProjectSend } from './background';
import type { ProjectSendApi } from './client';

const input = (reference: string) => ({ clientId: 'c1', taskId: 't1', projectId: 'p1', lang: 'ar' as const, body: 'نص', fileIds: ['f1'], reference });
const labels = { project: 'الخيول 58', client: 'N', isAr: true };
const apiWith = (send: ProjectSendApi['send']) => ({ send } as unknown as ProjectSendApi);

describe('startProjectSend', () => {
  it('sends once and reports the result as a toast', async () => {
    const send = vi.fn(async () => ({ send: { id: 's1', status: 'sent' as const }, results: [{ part: 'text' as const, outcome: 'accepted' as const }] }));
    const toast = vi.fn();
    const done = await startProjectSend(input('ps_once_000001'), labels, apiWith(send), toast);
    expect(done.state).toBe('sent');
    expect(send).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('الخيول 58'), 'success');
    expect(allSends().find((s) => s.reference === 'ps_once_000001')?.state).toBe('sent');
  });

  it('retries a dropped connection with the same reference', async () => {
    vi.useFakeTimers();
    const refs: string[] = [];
    const send = vi.fn(async (i: { reference: string }) => {
      refs.push(i.reference);
      if (refs.length === 1) throw new TypeError('Failed to fetch');
      return { replayed: true };
    });
    const toast = vi.fn();
    const pending = startProjectSend(input('ps_retry_000001'), labels, apiWith(send as ProjectSendApi['send']), toast);
    await vi.runAllTimersAsync();
    const done = await pending;
    vi.useRealTimers();
    expect(refs).toEqual(['ps_retry_000001', 'ps_retry_000001']);
    expect(done.state).toBe('sent');
  });

  it('does not retry an answer from the server, and reports it', async () => {
    const send = vi.fn(async () => { throw new Error('Your WhatsApp line is not linked yet'); });
    const toast = vi.fn();
    const done = await startProjectSend(input('ps_refused_0001'), labels, apiWith(send), toast);
    expect(send).toHaveBeenCalledTimes(1);
    expect(done.state).toBe('failed');
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('not linked'), 'error');
  });

  it('ignores a second press of the same send while it is going out', async () => {
    let release: () => void = () => {};
    const send = vi.fn(() => new Promise<{ replayed: boolean }>((r) => { release = () => r({ replayed: false }); }));
    const first = startProjectSend(input('ps_twice_000001'), labels, apiWith(send as ProjectSendApi['send']), vi.fn());
    const second = await startProjectSend(input('ps_twice_000001'), labels, apiWith(send as ProjectSendApi['send']), vi.fn());
    expect(second.state).toBe('sending');
    release();
    await first;
    expect(send).toHaveBeenCalledTimes(1);
  });
});
