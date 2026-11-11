import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./supabaseServer', () => ({ getServiceSupabase: vi.fn() }));
vi.mock('./maqsamAssets', () => ({ archiveMaqsamRecording: vi.fn() }));
import { getServiceSupabase } from './supabaseServer.js';
import { archiveMaqsamRecording } from './maqsamAssets.js';
import { ingestMaqsamCall } from './maqsamIngest.js';
import type { MaqsamConnection } from './maqsam.js';

const id = '00000000-0000-4000-8000-000000000071';
const connection: MaqsamConnection = { connectionId: '00000000-0000-4000-8000-000000000072', apiOrigin: 'https://api.fake1.maqsam.com', portalOrigin: 'https://portal.fake1.maqsam.com', clientId: 'synthetic-id', clientSecret: 'synthetic-secret', status: 'live' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServiceSupabase).mockReturnValue({ rpc: vi.fn(async () => ({ data: id, error: null })) } as never);
  vi.mocked(archiveMaqsamRecording).mockResolvedValue('pending');
});

describe('manual Maqsam shared ingest', () => {
  it('uses the connection-scoped service RPC and archives against the returned row', async () => {
    const result = await ingestMaqsamCall({ id: 42, timestamp: 1791260000, state: 'future_state', type: 'outbound', callerNumber: '+966500000000', calleeNumber: '+966500000001', agents: [{ identifier: 'agent-1', name: 'Synthetic Agent' }] }, undefined, connection);
    const db = vi.mocked(getServiceSupabase).mock.results[0]!.value;
    expect(db.rpc).toHaveBeenCalledWith('app_telephony_ingest_service', { p_connection: connection.connectionId, p_call: expect.objectContaining({ provider_call_id: '42', status: 'unknown', agent_provider_id: 'agent-1', agent_name: 'Synthetic Agent', customer_phone: '+966500000001' }) });
    expect(archiveMaqsamRecording).toHaveBeenCalledWith(id, '42', connection);
    expect(result).toEqual({ id, maqsamId: '42', recording: 'pending' });
  });

  it('keeps internal calls out of customer records and provider recording work', async () => {
    await expect(ingestMaqsamCall({ id: 43, timestamp: 1791260000, state: 'completed', type: 'internal' }, undefined, connection)).resolves.toMatchObject({ maqsamId: '43', skipped: 'internal' });
    expect(getServiceSupabase).not.toHaveBeenCalled(); expect(archiveMaqsamRecording).not.toHaveBeenCalled();
  });
});
