/** The timer's template reads: each due account in turn, its outcome marked for the back-off, the mark tried twice. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn(), lines: vi.fn() }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: f.rpc }) }));
vi.mock('./lines.js', () => ({ cloudLines: f.lines }));
vi.mock('./token.js', () => ({ tokenForLine: vi.fn() }));
vi.mock('./send.js', () => ({ refusalFor: vi.fn() }));
vi.mock('./templateMedia.js', () => ({ dropHeaderFiles: vi.fn(), keepHeaderFile: vi.fn(), readHeaderFile: vi.fn() }));
vi.mock('./templateShapeChange.js', () => ({ templateShapeChanged: vi.fn() }));

import { syncDueTemplates } from './templates';

const marks = () => f.rpc.mock.calls.filter(([name]) => name === 'app_whatsapp_templates_read').map(([, args]) => args);

beforeEach(() => {
  f.rpc.mockReset();
  // No open line for these accounts: a read finds nothing to fetch and succeeds, unless the lines cannot be read.
  f.lines.mockReset().mockResolvedValue([]);
});

describe('the timer reading due template accounts', () => {
  it('reads each account on its own, marks success and failure, and goes on after a failure', async () => {
    f.rpc.mockImplementation(async (name: string) => (name === 'app_whatsapp_templates_due_accounts'
      ? { data: [{ waba_id: 'A' }, 'B'], error: null } : { data: null, error: null }));
    f.lines.mockRejectedValueOnce(new Error('lines unreadable'));
    expect(await syncDueTemplates()).toEqual({ read: 0, failed: 1 });
    expect(marks()).toEqual([{ p_waba: 'A', p_ok: false }, { p_waba: 'B', p_ok: true }]);
  });

  it('tries a mark that did not save once more, and no more', async () => {
    let calls = 0;
    f.rpc.mockImplementation(async (name: string) => {
      if (name === 'app_whatsapp_templates_due_accounts') return { data: ['A', 'B'], error: null };
      calls += 1;
      return calls === 1 || calls >= 3 ? { data: null, error: { message: 'timeout' } } : { data: null, error: null };
    });
    await syncDueTemplates();
    expect(marks()).toEqual([{ p_waba: 'A', p_ok: true }, { p_waba: 'A', p_ok: true }, { p_waba: 'B', p_ok: true }, { p_waba: 'B', p_ok: true }]);
  });
});
