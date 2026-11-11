import { describe, expect, it, vi } from 'vitest';
import { drainHatifCallRetries, type HatifCallRetryJob } from './callRetries';

const job = (id: string, channel = 'channel-1'): HatifCallRetryJob => ({
  id, connection_id: 'connection-1', payload: { provider_call_id: id, provider_channel_id: channel, raw_event: { callId: id } }, recording_url: 'https://recordings.voxa.sa/private', attempts: 0,
});

describe('Hatif durable call retries', () => {
  it('keeps the recording URL separate and finishes each retry independently', async () => {
    const ingest = vi.fn(async (_connection: string, _channel: string, call: Record<string, unknown>) => {
      if (call.provider_call_id === 'failed') throw new Error('Synthetic processing failure');
      return 'call-id';
    });
    const finish = vi.fn(async () => {});
    const result = await drainHatifCallRetries({ claim: vi.fn(async () => [job('saved'), job('failed')]), ingest, finish });
    expect(result).toEqual({ claimed: 2, processed: 1, failed: 1 });
    expect(ingest).toHaveBeenCalledWith('connection-1', 'channel-1', job('saved').payload, 'https://recordings.voxa.sa/private');
    expect(JSON.stringify(ingest.mock.calls[0]![2])).not.toContain('recordings.voxa.sa');
    expect(finish).toHaveBeenNthCalledWith(1, 'saved', true);
    expect(finish).toHaveBeenNthCalledWith(2, 'failed', false);
  });

  it('fails a retry with no channel without calling ingest', async () => {
    const ingest = vi.fn();
    const finish = vi.fn(async () => {});
    expect(await drainHatifCallRetries({ claim: async () => [job('missing', '')], ingest, finish })).toEqual({ claimed: 1, processed: 0, failed: 1 });
    expect(ingest).not.toHaveBeenCalled(); expect(finish).toHaveBeenCalledWith('missing', false);
  });
});
