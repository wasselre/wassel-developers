import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ stored: vi.fn(), bump: vi.fn(), automatic: vi.fn(), queue: vi.fn(), dlq: vi.fn() }));
vi.mock('../../../config/runtimeBindings.js', async (original) => {
  const real = await original<typeof import('../../../config/runtimeBindings.js')>();
  return { ...real, whatsappAgent: { ...real.whatsappAgent, enabled: true } };
});
vi.mock('../chatIngest.js', async (original) => {
  const real = await original<typeof import('../chatIngest.js')>();
  return { ...real, upsertChatMessage: f.stored, bumpConversationRecord: f.bump };
});
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ from: () => ({ insert: f.dlq }) }) }));
vi.mock('../activityLogger.js', () => ({ logWebhookReceipt: vi.fn() }));
vi.mock('../whatsappLine.js', () => ({ observeLine: vi.fn() }));
vi.mock('../whatsappAgentQueue.js', () => ({ queueForAgent: f.queue }));
vi.mock('../whatsappCloud/automation.js', () => ({ afterInbound: f.automatic, afterStatus: vi.fn(), optOutWord: async () => false }));
vi.mock('../whatsappCloud/usage.js', () => ({ meterCloudStatus: vi.fn() }));
vi.mock('../whatsappCloud/lines.js', () => ({ cloudLineByNumber: async () => ({ session: 'app_official', active: true, purpose: 'sales' }) }));
vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));

import { handleWhatsAppCloudWebhook } from '../../webhook/whatsapp-cloud';

const payload = {
  object: 'whatsapp_business_account',
  entry: [{ id: 'account', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '15550000000', phone_number_id: 'number-1' },
    contacts: [{ profile: { name: 'Customer' }, wa_id: '966500000001' }],
    messages: [{ from: '966500000001', id: 'wamid.inbound', timestamp: '1762900000', type: 'text', text: { body: 'Hello' } }],
  } }] }],
};

beforeEach(() => {
  process.env.APP_WA_CLOUD_APP_SECRET = 'synthetic-test-app-secret';
  f.stored.mockReset().mockResolvedValue({ isNew: true });
  f.bump.mockReset().mockResolvedValue(undefined);
  f.automatic.mockReset().mockResolvedValue(undefined);
  f.queue.mockReset().mockResolvedValue({ queued: true });
  f.dlq.mockReset().mockResolvedValue({ error: null });
});

describe('official-line agent intake', () => {
  it('queues the filed inbound message just like a gateway line', async () => {
    const raw = JSON.stringify(payload);
    const signature = `sha256=${createHmac('sha256', process.env.APP_WA_CLOUD_APP_SECRET!).update(raw).digest('hex')}`;
    const response = await handleWhatsAppCloudWebhook(new Request('https://company.example.test/api/webhook/whatsapp-cloud', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature }, body: raw,
    }));
    expect(response.status).toBe(200);
    expect(f.queue).toHaveBeenCalledWith('app_official', { flow: 'in' }, 'wamid.inbound');
    expect(f.dlq).not.toHaveBeenCalled();
  });
});
