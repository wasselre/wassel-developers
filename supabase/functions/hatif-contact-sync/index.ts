import config from '../../../config/telephony.json' with { type: 'json' };
import { createHatifClient } from '../_shared/hatif.ts';
import { deploymentBinding } from '../_shared/deployment.ts';
import { getServiceClient } from '../_shared/supabase.ts';
import { createCallingSyncHandler } from './handler.ts';
import { syncHatifContacts, type HatifContactItem } from './contacts.ts';
import { drainHatifRecordings, processHatifRecording, type HatifAudioReceipt, type HatifRecordingJob } from './recordings.ts';
import { drainHatifCallRetries, type HatifCallRetryJob } from './callRetries.ts';

const client = () => getServiceClient('edge:hatif-contact-sync');
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error(`Calling database operation failed (${name})`);
  return data as T;
}
function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error('Invalid calling job identity');
  return value;
}
function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value ? value.slice(0, 500) : null;
}
function contactItems(value: unknown): HatifContactItem[] {
  if (!Array.isArray(value) || value.length > config.contactSyncWritesPerTick) throw new Error('Invalid contact sync batch');
  return value.map(value => {
    const row = object(value);
    if (!row || typeof row.phone_number !== 'string' || row.phone_number.length > 100) throw new Error('Invalid contact sync item');
    return {
      id: id(row.id), phone_number: row.phone_number,
      client_name: optionalText(row.client_name), client_code: optionalText(row.client_code),
      sent_name: optionalText(row.sent_name), provider_contact_id: optionalText(row.provider_contact_id),
    };
  });
}
function recordingJobs(value: unknown): HatifRecordingJob[] {
  if (!Array.isArray(value) || value.length > 2) throw new Error('Invalid recording batch');
  return value.map(value => {
    const row = object(value);
    if (!row || typeof row.provider_url !== 'string' || row.provider_url.length > 4096 || !Number.isInteger(row.attempts)) throw new Error('Invalid recording job');
    return {
      id: id(row.id), connection_id: id(row.connection_id), call_id: id(row.call_id), file_id: id(row.file_id),
      provider_url: row.provider_url, attempts: row.attempts as number,
    };
  });
}
async function credentials(connectionId: string) {
  const row = object(await rpc('app_telephony_credentials', { p_id: connectionId }));
  if (!row || row.provider !== 'hatif' || row.connection_id !== connectionId || row.status !== 'live'
    || row.api_origin !== null && row.api_origin !== config.providers.hatif.apiOrigin
    || typeof row.client_id !== 'string' || !row.client_id || typeof row.client_secret !== 'string' || !row.client_secret) {
    throw new Error('Hatif connection is not ready');
  }
  return { clientId: row.client_id, clientSecret: row.client_secret };
}

async function contacts() {
  const connectionId = await rpc<unknown>('app_telephony_provider_connection', { p_provider: 'hatif' });
  if (connectionId === null) return { processed: 0, writes: 0, synced: 0, kept: 0, skipped: 0, failed: 0, parked: 0, stopped: false, retryAfter: 0 };
  const items = contactItems(await rpc('app_hatif_contact_due', { p_connection: id(connectionId), p_limit: config.contactSyncWritesPerTick }));
  if (!items.length) return { processed: 0, writes: 0, synced: 0, kept: 0, skipped: 0, failed: 0, parked: 0, stopped: false, retryAfter: 0 };
  const provider = createHatifClient({ connectionId: id(connectionId), credentials: await credentials(id(connectionId)) });
  return syncHatifContacts(items, {
    client: provider,
    saveResult: (itemId, status, desiredName, providerContactId, detail) => rpc('app_hatif_contact_result', {
      p_id: itemId, p_status: status, p_desired_name: desiredName, p_provider_contact_id: providerContactId ?? null, p_detail: detail ?? null,
    }),
    retry: (itemId, delaySeconds, detail) => rpc('app_hatif_contact_retry', { p_id: itemId, p_delay_seconds: delaySeconds, p_detail: detail }),
  }, config.contactSyncWritesPerTick);
}

function callRetryJobs(value: unknown): HatifCallRetryJob[] {
  if (!Array.isArray(value) || value.length > 2) throw new Error('Invalid call retry batch');
  return value.map(value => {
    const row = object(value);
    const payload = object(row?.payload);
    if (!row || !payload || JSON.stringify(payload).match(/recording[_-]?url|https?:\/\/[^" ]*(?:secret|token)/i)
      || typeof row.recording_url !== 'string' && row.recording_url !== null || !Number.isInteger(row.attempts)) throw new Error('Invalid call retry job');
    return { id: id(row.id), connection_id: id(row.connection_id), payload, recording_url: row.recording_url as string | null, attempts: row.attempts as number };
  });
}

async function retryCalls() {
  return drainHatifCallRetries({
    claim: async limit => callRetryJobs(await rpc('app_hatif_call_retry_claim', { p_limit: limit })),
    ingest: async (connectionId, channelId, call, recordingUrl) => {
      const value = await rpc<unknown>('app_hatif_call_ingest', { p_connection: connectionId, p_channel: channelId, p_call: call, p_recording_url: recordingUrl });
      if (typeof value !== 'string') throw new Error('Hatif retry was not ingested');
      return value;
    },
    finish: async (jobId, success) => { await rpc('app_hatif_call_retry_finish', { p_id: jobId, p_success: success, p_error: success ? null : 'Call processing failed' }); },
  });
}

async function recordings() {
  const retries = await retryCalls();
  const recordings = await drainHatifRecordings({
    claim: async limit => recordingJobs(await rpc('app_hatif_recording_claim', { p_limit: limit })),
    process: job => processHatifRecording(job, {
      maxBytes: config.recordingMaxBytes,
      async upload(_job, bytes, mime, path) {
        const { error } = await client().storage.from(config.recordingBucket).upload(path, bytes, { contentType: mime, upsert: true });
        if (error) throw new Error('Private recording upload failed');
      },
      finish: async (jobId, state, error, receipt?: HatifAudioReceipt) => {
        await rpc('app_hatif_recording_finish', {
          p_id: jobId, p_state: state, p_error: error, p_bytes: receipt?.bytes ?? null,
          p_hash: receipt?.hash ?? null, p_mime: receipt?.mime ?? null, p_storage_path: receipt?.path ?? null,
        });
      },
    }),
  });
  return { retries, recordings };
}

// Custom scheduler Bearer authentication; the matching secret lives in Vault for pg_cron.
Deno.serve(createCallingSyncHandler({
  enabled: config.enabled && config.providers.hatif.enabled && Deno.env.get('TELEPHONY_ENABLED') === 'true',
  secret: Deno.env.get('HATIF_SCHEDULER_SECRET') ?? '',
  projectUrl: Deno.env.get('SUPABASE_URL') ?? '', projectRef: deploymentBinding().supabaseProjectRef, dataOrigin: deploymentBinding().dataOrigin,
  contacts,
  recordings,
}));
