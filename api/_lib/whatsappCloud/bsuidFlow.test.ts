import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ stored: vi.fn(), bump: vi.fn(), dlq: vi.fn(), automatic: vi.fn() }));
vi.mock('../chatIngest.js', async (original) => {
  const real = await original<typeof import('../chatIngest.js')>();
  return { ...real, upsertChatMessage: f.stored, bumpConversationRecord: f.bump };
});
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ from: (table: string) => {
  if (table !== 'haberchat_webhook_dlq') throw new Error(`Unexpected table ${table}`);
  return { insert: f.dlq };
} }) }));
vi.mock('../activityLogger.js', () => ({ logWebhookReceipt: vi.fn() }));
vi.mock('../whatsappLine.js', () => ({ observeLine: vi.fn() }));
vi.mock('./automation.js', () => ({ afterInbound: f.automatic, afterStatus: vi.fn(), optOutWord: async () => false }));
vi.mock('./usage.js', () => ({ meterCloudStatus: vi.fn() }));
vi.mock('./lines.js', () => ({ cloudLineByNumber: async () => ({ session: 'app_official', active: true, purpose: 'sales' }) }));
vi.mock('../isolation.js', () => ({ isolatedHandler: (handler: unknown) => handler }));

import { handleWhatsAppCloudWebhook } from '../../webhook/whatsapp-cloud';

const documented = {
  object: 'whatsapp_business_account', entry: [{ id: '1444133197851144', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '15551945085', phone_number_id: '1417581324770534' },
    contacts: [{ profile: { name: 'Sheena Nelson', username: 'realsheenanelson' }, user_id: 'US.13491208655302741918', parent_user_id: 'US.ENT.11815799212886844830' }],
    messages: [{ from_user_id: 'US.13491208655302741918', from_parent_user_id: 'US.ENT.11815799212886844830',
      id: 'wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=', timestamp: '1749416383', type: 'text', text: { body: 'Does it come in another color?' } }],
  } }] }],
};

beforeEach(() => {
  process.env.APP_WA_CLOUD_APP_SECRET = 'synthetic-test-app-secret';
  f.stored.mockReset().mockResolvedValue({ isNew: true });
  f.bump.mockReset().mockResolvedValue(undefined);
  f.dlq.mockReset().mockResolvedValue({ error: null });
  f.automatic.mockReset().mockResolvedValue(undefined);
});

describe('Meta’s documented hidden-number example end to end', () => {
  it('stores the message and its BSUID conversation without using the DLQ', async () => {
    const raw = JSON.stringify(documented);
    const signature = `sha256=${createHmac('sha256', process.env.APP_WA_CLOUD_APP_SECRET!).update(raw).digest('hex')}`;
    const response = await handleWhatsAppCloudWebhook(new Request('https://company.example.test/api/webhook/whatsapp-cloud', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature }, body: raw,
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(f.stored).toHaveBeenCalledWith(expect.objectContaining({
      id: documented.entry[0]!.changes[0]!.value.messages[0]!.id, chat_wid: 'bsuid:US.13491208655302741918', from_phone: null,
    }));
    expect(f.bump).toHaveBeenCalledWith(expect.objectContaining({ chatWid: 'bsuid:US.13491208655302741918', phone: null }));
    expect(f.dlq).not.toHaveBeenCalled();
    expect(f.automatic).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'US.13491208655302741918' }), 'bsuid:US.13491208655302741918', false);
  });
});
