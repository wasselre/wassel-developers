import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../supabaseServer', () => ({ getServiceSupabase: () => ({ rpc: f.rpc }) }));

import { queueForAgent } from '../whatsappAgentQueue';

beforeEach(() => {
  f.rpc.mockReset().mockResolvedValue({ data: { queued: true }, error: null });
});

describe('queueForAgent', () => {
  it('uses the existing durable inbound enqueue path', async () => {
    await expect(queueForAgent('app_sales', { flow: 'in' }, 'message-1')).resolves.toEqual({ queued: true });
    expect(f.rpc).toHaveBeenCalledWith('app_wa_agent_enqueue', { p_session: 'app_sales', p_message: 'message-1' });
  });

  it('keeps the existing outbound human-observation path', async () => {
    await queueForAgent('app_sales', { flow: 'out' }, 'message-2');
    expect(f.rpc).toHaveBeenCalledWith('app_wa_agent_human', { p_session: 'app_sales', p_message: 'message-2' });
  });

  it('does not swallow a persistence failure', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
    await expect(queueForAgent('app_sales', { flow: 'in' }, 'message-3')).rejects.toThrow('Agent event persistence failed');
  });
});
