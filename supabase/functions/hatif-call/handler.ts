import { projectOriginFor } from '../_shared/projectOrigin.ts';
import { hatifSecretsEqual, hatifWebhookChannel, normalizeHatifWebhook, verifyHatifSignature } from '../_shared/hatif.ts';

export type HatifWebhookAuth = {
  provider: 'hatif';
  status: string;
  webhook_secret: string | null;
  channels: { channel_id: string; signing_key: string | null }[];
};

export type HatifWebhookDependencies = {
  enabled: boolean;
  projectUrl: string;
  projectRef: string;
  dataOrigin?: string;
  loadAuth(connectionId: string): Promise<HatifWebhookAuth | null>;
  ingest(connectionId: string, channelId: string, call: Record<string, unknown>, recordingUrl: string | null): Promise<string>;
  defer?(connectionId: string, channelId: string, call: Record<string, unknown>, recordingUrl: string | null): Promise<string>;
  verifySignature?: typeof verifyHatifSignature;
};

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function address(pathname: string): { id: string; secret: string } | null {
  const marker = '/hatif-call/';
  const at = pathname.indexOf(marker);
  if (at < 0) return null;
  const parts = pathname.slice(at + marker.length).split('/').filter(Boolean);
  if (parts.length < 1 || parts.length > 2 || !/^[0-9a-f-]{36}$/i.test(parts[0] ?? '')) return null;
  try { return { id: parts[0]!, secret: parts[1] ? decodeURIComponent(parts[1]) : '' }; }
  catch { return null; }
}

export function createHatifWebhookHandler(deps: HatifWebhookDependencies) {
  const verify = deps.verifySignature ?? verifyHatifSignature;
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return reply(405, { error: 'POST required' });
    if (!deps.enabled) return reply(503, { error: 'Hatif calling is disabled' });
    if (!deps.projectRef || deps.projectUrl !== projectOriginFor(deps.projectRef, deps.dataOrigin)) return reply(503, { error: 'Project binding mismatch' });
    const target = address(new URL(req.url).pathname);
    if (!target) return reply(400, { error: 'Invalid Hatif webhook address' });
    const length = Number(req.headers.get('content-length') ?? 0);
    if (length > 2_000_000) return reply(413, { error: 'Webhook body is too large' });
    let bytes: Uint8Array;
    let raw: string;
    try {
      const body = await req.arrayBuffer();
      if (body.byteLength > 2_000_000) return reply(413, { error: 'Webhook body is too large' });
      bytes = new Uint8Array(body);
      raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch { return reply(400, { error: 'Invalid webhook body' }); }

    let auth: HatifWebhookAuth | null;
    try { auth = await deps.loadAuth(target.id); }
    catch {
      console.error(JSON.stringify({ event: 'hatif_webhook_auth_unavailable' }));
      return reply(503, { error: 'Webhook authentication is unavailable' });
    }
    if (!auth || auth.provider !== 'hatif') return reply(404, { error: 'Phone connection not found' });

    // Verify every saved channel key against the raw body before parsing JSON. The
    // matching key, not a payload field alone, authenticates a signed delivery.
    let signedChannel: string | null = null;
    const signature = req.headers.get('x-voxa-signature');
    for (const channel of auth.channels.slice(0, 200)) {
      if (channel.signing_key && await verify(bytes, channel.signing_key, signature)) {
        signedChannel = channel.channel_id;
        break;
      }
    }
    const urlAuthenticated = hatifSecretsEqual(target.secret, auth.webhook_secret ?? '');
    if (!signedChannel && !urlAuthenticated) return reply(401, { error: 'Webhook authentication failed' });

    let payload: unknown;
    try { payload = JSON.parse(raw); }
    catch { return reply(400, { error: 'Invalid JSON' }); }
    const namedChannel = hatifWebhookChannel(payload);
    if (signedChannel && namedChannel && signedChannel !== namedChannel) return reply(401, { error: 'Channel authentication mismatch' });
    const keyedChannel = auth.channels.find(channel => channel.channel_id === namedChannel && channel.signing_key);
    if (keyedChannel && signedChannel !== namedChannel) return reply(401, { error: 'Channel signature required' });

    const event = normalizeHatifWebhook(payload);
    if (event.kind === 'ignored') {
      console.log(JSON.stringify({ event: 'hatif_lifecycle_dropped', eventType: event.eventType.slice(0, 100) }));
      return reply(200, { received: true, dropped: 'lifecycle_event' });
    }
    if (event.kind === 'invalid') {
      if (event.error === 'Call ID required' || event.error === 'JSON object required') return reply(400, { error: event.error });
      // Payload drift is acknowledged after authentication: Hatif disables the whole
      // integration after three non-2xx replies (docs/calling/providers/hatif.md §4.1).
      console.error(JSON.stringify({ event: 'hatif_payload_dropped', reason: event.error.slice(0, 100) }));
      return reply(200, { received: true, dropped: 'unrecognized_payload' });
    }
    if (!['waiting_for_test_call', 'live'].includes(auth.status)) {
      console.log(JSON.stringify({ event: 'hatif_delivery_dropped', reason: 'connection_not_live' }));
      return reply(200, { received: true, dropped: 'connection_not_live' });
    }
    try {
      const id = await deps.ingest(target.id, event.channelId, event.call, event.recordingUrl);
      return reply(200, { received: true, id });
    } catch {
      let retryId: string | null = null;
      try { retryId = await deps.defer?.(target.id, event.channelId, event.call, event.recordingUrl) ?? null; }
      catch { console.error(JSON.stringify({ event: 'hatif_call_retry_storage_failed' })); }
      console.error(JSON.stringify({ event: 'hatif_call_processing_failed', retry_queued: retryId !== null }));
      return reply(200, { received: true, accepted: false, retry_queued: retryId !== null });
    }
  };
}
