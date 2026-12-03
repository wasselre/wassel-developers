import telephony from '../../../config/telephony.json' with { type: 'json' };
import { deploymentBinding } from '../_shared/deployment.ts';
import { getServiceClient } from '../_shared/supabase.ts';
import { createHatifWebhookHandler, type HatifWebhookAuth } from './handler.ts';

const client = () => getServiceClient('edge:hatif-call');
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error('Hatif webhook database operation failed');
  return data as T;
}

// Custom authentication is required: verify_jwt=false at the gateway. The handler
// authenticates the raw body with the channel HMAC key or its URL-secret fallback.
Deno.serve(createHatifWebhookHandler({
  enabled: telephony.enabled && telephony.providers.hatif.enabled && Deno.env.get('TELEPHONY_ENABLED') === 'true',
  projectUrl: Deno.env.get('SUPABASE_URL') ?? '', projectRef: deploymentBinding().supabaseProjectRef, dataOrigin: deploymentBinding().dataOrigin,
  async loadAuth(connectionId) {
    const value = await rpc<unknown>('app_hatif_webhook_auth', { p_connection: connectionId });
    if (value === null) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid webhook authentication');
    const row = value as Record<string, unknown>;
    if (row.provider !== 'hatif' || typeof row.status !== 'string' || !Array.isArray(row.channels)) throw new Error('Invalid webhook authentication');
    return row as unknown as HatifWebhookAuth;
  },
  async ingest(connectionId, channelId, call, recordingUrl) {
    const id = await rpc<unknown>('app_hatif_call_ingest', { p_connection: connectionId, p_channel: channelId, p_call: call, p_recording_url: recordingUrl });
    if (typeof id !== 'string') throw new Error('Hatif call was not saved');
    return id;
  },
  async defer(connectionId, channelId, call, recordingUrl) {
    const id = await rpc<unknown>('app_hatif_call_retry_store', { p_connection: connectionId, p_channel: channelId, p_call: call, p_recording_url: recordingUrl });
    if (typeof id !== 'string') throw new Error('Hatif call retry was not saved');
    return id;
  },
}));
