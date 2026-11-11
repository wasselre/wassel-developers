import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ visible: true, exists: false, sendScope: 'all', writes: vi.fn() }));
function query(result: () => unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte']) builder[method] = () => builder;
  builder.maybeSingle = async () => result();
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return builder;
}
const scoped = {
  from: () => query(() => ({ data: f.visible ? { id: 'chat-bsuid', data: {} } : null, error: null })),
  rpc: vi.fn(async () => ({ data: f.sendScope, error: null })),
};
vi.mock('@supabase/supabase-js', () => ({ createClient: () => scoped }));
vi.mock('../activityLogger.js', () => ({ logServerActivity: vi.fn() }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({
  from: (table: string) => {
    if (table === 'activity_log') return query(() => ({ count: 0, error: null }));
    if (table === 'models') return query(() => ({ data: { id: 'chats-model' }, error: null }));
    if (table === 'records') return query(() => ({ data: f.exists ? { id: 'chat-bsuid' } : null, error: null }));
    if (table === 'chat_messages') return {
      upsert: (row: unknown, options: unknown) => {
        f.writes(row, options);
        return { select: async () => ({ data: [{ id: 'wamid.OUT1' }], error: null }) };
      },
    };
    throw new Error(`Unexpected table ${table}`);
  },
}) }));

import { authorizeWhatsappSend, recordOutboundMessage } from '../whatsappSendAuth';

const bsuid = 'bsuid:US.13491208655302741918';
const answer = (phone = bsuid) => authorizeWhatsappSend({
  req: new Request('https://company.example.test', { headers: { Authorization: 'Bearer caller-token' } }),
  user: { userId: 'user-1' }, phone, source: 'composer',
});

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://fakewhatsappcloud001.supabase.co';
  process.env.APP_PROJECT_REF = 'fakewhatsappcloud001';
  process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
  f.visible = true; f.exists = false; f.sendScope = 'all';
  f.writes.mockReset(); scoped.rpc.mockClear();
});

describe('answering a hidden-number customer', () => {
  it('allows a reply in a visible existing BSUID thread under conversations.send', async () => {
    await expect(answer()).resolves.toEqual({ ok: true, chatWid: bsuid, conversationId: 'chat-bsuid', clientId: null, isNewConversation: false });
    expect(scoped.rpc).toHaveBeenCalledWith('app_can', { p_kind: 'sales', p_key: 'conversations.send' });
  });

  it('never lets a raw BSUID or a hidden existing thread become a new conversation', async () => {
    f.visible = false;
    await expect(answer()).resolves.toMatchObject({ ok: false, status: 403, reason: 'not_permitted' });
    f.exists = true;
    await expect(answer()).resolves.toMatchObject({ ok: false, status: 403, reason: 'not_permitted' });
    expect(scoped.rpc).not.toHaveBeenCalled();
  });

  it('records the outbound message with a null phone, never the BSUID as a phone number', async () => {
    await recordOutboundMessage({ chatWid: bsuid, deviceId: 'app_official', body: 'Yes, it is available in green.', reference: 'reply-1', messageWid: 'wamid.OUT1', outcome: 'accepted', sendSource: 'composer' });
    expect(f.writes).toHaveBeenCalledWith(expect.objectContaining({ chat_wid: bsuid, from_phone: null, to_phone: null, send_source: 'composer' }), { onConflict: 'id', ignoreDuplicates: true });
  });
});
