import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHatifWebhookHandler, type HatifWebhookAuth } from './handler.js';

const connectionId = '00000000-0000-4000-8000-0000000000a0';
const channelId = '00000000-0000-4000-8000-0000000000b1';
const signingKey = 'synthetic-channel-signing-key';
const urlSecret = 'synthetic-url-secret-with-enough-entropy';
const example = {
  callId: '00000000-0000-4000-8000-0000000000c1', workspaceId: '00000000-0000-4000-8000-0000000000a1', channelId,
  creationTime: '2026-10-20T09:15:03.120Z', status: 1, type: 2, callerNumber: '+966500000000', calleeNumber: '+966500000001',
  contactId: '00000000-0000-4000-8000-0000000000d1', contactNumber: '+966500000001', pickupTime: '2026-10-20T09:15:11.480Z',
  hangupTime: '2026-10-20T09:16:53.020Z', callLength: '00:01:42', userId: '00000000-0000-4000-8000-0000000000e1', userName: 'Test Agent', aiAgentId: null,
  recordingUrl: 'https://recordings.example.invalid/fake-call.mp3',
  transcription: { text: 'ألو. معك وكيل تجريبي من شركة تجريبية.', words: [{ text: 'ألو', start: 0.5, end: 0.8, type: 'word', speaker: 'speaker_1', role: 'Customer' }, { text: 'معك', start: 1, end: 1.3, type: 'word', speaker: 'speaker_0' }] },
  summary: '### الغرض\n∙ متابعة طلب تجريبي', sentiment: 2,
  evaluationCriteriaResult: [{ id: 'criterion-1', dataType: 'Boolean', description: 'Agent introduced the company', value: 'true', rationale: 'Fake rationale' }],
};

async function signature(raw: string, key = signingKey): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(raw))), byte => byte.toString(16).padStart(2, '0')).join('');
}

function setup(authOverrides: Partial<HatifWebhookAuth> = {}) {
  const auth: HatifWebhookAuth = { provider: 'hatif', status: 'waiting_for_test_call', webhook_secret: urlSecret, channels: [{ channel_id: channelId, signing_key: signingKey }], ...authOverrides };
  const ingest = vi.fn(async () => '00000000-0000-4000-8000-0000000000f1');
  const loadAuth = vi.fn(async () => auth);
  const defer = vi.fn(async () => '00000000-0000-4000-8000-0000000000f2');
  const handler = createHatifWebhookHandler({ enabled: true, projectUrl: 'https://fake1.supabase.co', projectRef: 'fake1', loadAuth, ingest, defer });
  return { handler, ingest, loadAuth, defer };
}
async function post(handler: ReturnType<typeof createHatifWebhookHandler>, body: unknown, options: { signed?: boolean; urlSecret?: boolean; raw?: string } = {}) {
  const raw = options.raw ?? (typeof body === 'string' ? body : JSON.stringify(body));
  const path = `/functions/v1/hatif-call/${connectionId}${options.urlSecret === false ? '' : `/${urlSecret}`}`;
  return handler(new Request(`https://fake1.supabase.co${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(options.signed === false ? {} : { 'X-Voxa-Signature': await signature(raw) }) }, body: raw }));
}
beforeEach(() => vi.clearAllMocks());

describe('Hatif call webhook', () => {
  it('authenticates the raw real-shaped body and ingests without exposing its recording link', async () => {
    const { handler, ingest } = setup();
    const response = await post(handler, example);
    expect(response.status).toBe(200); expect(ingest).toHaveBeenCalledOnce();
    const [connection, channel, call, recording] = ingest.mock.calls[0]!;
    expect(connection).toBe(connectionId); expect(channel).toBe(channelId); expect(recording).toBe(example.recordingUrl);
    expect(call).toMatchObject({ provider_call_id: example.callId, status: 'completed', direction: 'outbound', duration_seconds: 102, sentiment: 'neutral' });
    expect(JSON.stringify(call)).not.toContain('recordingUrl'); expect(JSON.stringify(call)).not.toContain('recordings.example.invalid');
  });

  it('rejects an unsigned request without a valid URL secret and performs no writes', async () => {
    const { handler, ingest } = setup();
    const response = await post(handler, example, { signed: false, urlSecret: false });
    expect(response.status).toBe(401); expect(ingest).not.toHaveBeenCalled();
  });

  it('does not let one channel key authenticate another channel, even with the URL secret', async () => {
    const { handler, ingest } = setup();
    const response = await post(handler, { ...example, channelId: '00000000-0000-4000-8000-0000000000b9' });
    expect(response.status).toBe(401); expect(ingest).not.toHaveBeenCalled();
  });

  it('requires a saved channel signature even when the URL fallback is correct', async () => {
    const { handler, ingest } = setup();
    const response = await post(handler, example, { signed: false });
    expect(response.status).toBe(401); expect(ingest).not.toHaveBeenCalled();
  });

  it('uses the URL secret only for an unsigned channel without a saved key', async () => {
    const { handler, ingest } = setup();
    const response = await post(handler, { ...example, channelId: '00000000-0000-4000-8000-0000000000b9' }, { signed: false });
    expect(response.status).toBe(200); expect(ingest).toHaveBeenCalledOnce();
  });

  it('acknowledges lifecycle events and paused connections without storage', async () => {
    const active = setup();
    expect((await post(active.handler, { eventType: 'AssignmentChanged' })).status).toBe(200);
    expect(active.ingest).not.toHaveBeenCalled();
    const paused = setup({ status: 'paused' });
    const response = await post(paused.handler, example);
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ dropped: 'connection_not_live' });
    expect(paused.ingest).not.toHaveBeenCalled();
  });

  it('returns 400 for malformed authenticated JSON but 2xx for provider payload drift and processing errors', async () => {
    const malformed = setup();
    expect((await post(malformed.handler, '', { raw: '{bad json', signed: false })).status).toBe(400);
    const drift = setup();
    const driftResponse = await post(drift.handler, { ...example, creationTime: undefined });
    expect(driftResponse.status).toBe(200); expect(drift.ingest).not.toHaveBeenCalled();
    const failure = setup(); failure.ingest.mockRejectedValue(new Error('synthetic failure'));
    const response = await post(failure.handler, example);
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ accepted: false, retry_queued: true });
    expect(failure.defer).toHaveBeenCalledOnce();
    const [, deferredChannel, deferredCall, deferredRecording] = failure.defer.mock.calls[0]!;
    expect(deferredChannel).toBe(channelId); expect(deferredRecording).toBe(example.recordingUrl);
    expect(JSON.stringify(deferredCall)).not.toContain('recordingUrl');
    expect(JSON.stringify(deferredCall)).not.toContain('recordings.example.invalid');
  });

  it('maps a missing or unknown status to unknown instead of guessing', async () => {
    const { handler, ingest } = setup();
    await post(handler, { ...example, status: undefined });
    expect(ingest.mock.calls[0]![2]).toMatchObject({ status: 'unknown' });
  });
});
