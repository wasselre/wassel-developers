import config from '../../../config/maqsam-incoming.json' with { type: 'json' };
import voiceConfig from '../../../config/maqsam-voice.json' with { type: 'json' };
import telephony from '../../../config/telephony.json' with { type: 'json' };
import { createVoiceProvider } from './voice.ts';
import webpush from 'npm:web-push@3.6.7';
import { getServiceClient } from '../_shared/supabase.ts';
import { deploymentBinding } from '../_shared/deployment.ts';
import { resolveMaqsamConnection, type MaqsamConnection } from '../_shared/maqsamConnection.ts';
import { createProvider } from '../maqsam-auto-import/provider.ts';
import { createHandler, type Delivery } from './handler.ts';

const client = () => getServiceClient('edge:maqsam-incoming-alerts');
async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error('Call alert database operation failed');
  return data as T;
}
let account: Promise<MaqsamConnection> | undefined;
function connection(): Promise<MaqsamConnection> {
  account ??= resolveMaqsamConnection(rpc, {
    origin: Deno.env.get('MAQSAM_API_BASE'),
    clientId: Deno.env.get('MAQSAM_AUTO_IMPORT_ACCESS_KEY_ID'),
    clientSecret: Deno.env.get('MAQSAM_AUTO_IMPORT_ACCESS_SECRET'),
  }).catch(error => { account = undefined; throw error; });
  return account;
}
async function provider() {
  const value = await connection();
  return createProvider(value.apiOrigin, value.clientId, value.clientSecret);
}
async function voice() {
  const value = await connection();
  return createVoiceProvider(value.apiOrigin, value.portalOrigin, value.clientId, value.clientSecret);
}

const publicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const privateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const subject = Deno.env.get('VAPID_SUBJECT') ?? '';
let callIdPath: string[] | undefined;
try { const parsed = JSON.parse(Deno.env.get('MAQSAM_INCOMING_CALL_ID_PATH') ?? 'null'); if (Array.isArray(parsed)) callIdPath = parsed; } catch { /* Missing/invalid mapping fails closed. */ }

// Independent webhook and scheduler secrets. Never use the provider key as webhook authentication.
Deno.serve(createHandler({
  enabled: config.enabled && telephony.enabled && telephony.providers.maqsam.enabled
    && Deno.env.get('TELEPHONY_ENABLED') === 'true' && Deno.env.get('MAQSAM_INCOMING_ENABLED') === 'true',
  projectUrl: Deno.env.get('SUPABASE_URL') ?? '', projectRef: deploymentBinding().supabaseProjectRef, dataOrigin: deploymentBinding().dataOrigin, appOrigin: deploymentBinding().appOrigin,
  webhookSecret: Deno.env.get('MAQSAM_INCOMING_WEBHOOK_SECRET') ?? '', schedulerSecret: Deno.env.get('MAQSAM_INCOMING_SCHEDULER_SECRET') ?? '', publicKey: privateKey && subject ? publicKey : '', callIdPath,
  getCall: async id => (await provider()).get(id),
  stage: call => rpc('app_maqsam_incoming_stage', { p_id: String(call.id), p_started: new Date(call.timestamp * 1000).toISOString(), p_direction: call.type, p_state: call.state, p_phone: call.callerNumber ?? null }),
  refreshIds: () => rpc<string[]>('app_maqsam_incoming_refresh'),
  claim: () => rpc<Delivery[]>('app_maqsam_incoming_claim'),
  finish: (job, status) => rpc('app_maqsam_incoming_finish', { p_id: job.id, p_lease: job.lease, p_status: status }),
  async send(job, ttl) {
    if (!publicKey || !privateKey || !/^mailto:|^https:\/\//.test(subject)) throw new Error('Push not configured');
    const url = new URL(job.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || !['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com'].includes(url.hostname) && !url.hostname.endsWith('.notify.windows.com')) throw new Error('Unreviewed push service');
    if (job.payload.kind === 'maqsam_incoming') {
      const { data, error } = await client().from('app_maqsam_incoming_calls').select('state,expires_at').eq('provider_id', job.payload.callId).maybeSingle();
      if (error) throw new Error('Call state unavailable'); if (data?.state !== 'ringing' || Date.parse(data.expires_at) <= Date.now()) throw { expired: true };
    }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(job.payload.tag ?? job.id))));
    const topic = Array.from(hash, x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
    await webpush.sendNotification({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } }, JSON.stringify(job.payload), { TTL: ttl, urgency: 'high', topic, timeout: 8000, vapidDetails: { subject, publicKey, privateKey } });
  },
  async deviceUser(token) {
    const { data, error } = await client().auth.getUser(token);
    if (error || !data.user) return null;
    const result = await client().from('users').select('id').eq('auth_uid', data.user.id).eq('is_active', true).maybeSingle();
    return result.error ? null : result.data?.id ?? null;
  },
  test: (user, endpoint) => rpc('app_maqsam_incoming_test', { p_user: user, p_endpoint: endpoint }),
  voiceEnabled: voiceConfig.enabled && telephony.enabled && telephony.providers.maqsam.enabled
    && Deno.env.get('TELEPHONY_ENABLED') === 'true' && Deno.env.get('MAQSAM_VOICE_ENABLED') === 'true',
  voiceContext: user => rpc('app_maqsam_voice_context', { p_user: user }),
  voiceClaim: user => rpc('app_maqsam_voice_claim_session', { p_user: user }),
  voiceStatus: async email => (await voice()).status(email),
  voiceSession: async email => (await voice()).session(email),
}));
