export type HatifCallRetryJob = {
  id: string;
  connection_id: string;
  payload: Record<string, unknown>;
  recording_url: string | null;
  attempts: number;
};

export async function drainHatifCallRetries(deps: {
  claim(limit: number): Promise<HatifCallRetryJob[]>;
  ingest(connectionId: string, channelId: string, call: Record<string, unknown>, recordingUrl: string | null): Promise<string>;
  finish(id: string, success: boolean): Promise<void>;
}, limit = 2) {
  const jobs = await deps.claim(limit);
  let processed = 0;
  let failed = 0;
  for (const job of jobs) {
    const channelId = typeof job.payload.provider_channel_id === 'string' ? job.payload.provider_channel_id : '';
    try {
      if (!channelId) throw new Error('Hatif retry channel is missing');
      await deps.ingest(job.connection_id, channelId, job.payload, job.recording_url);
      await deps.finish(job.id, true);
      processed++;
    } catch {
      await deps.finish(job.id, false);
      failed++;
    }
  }
  return { claimed: jobs.length, processed, failed };
}
