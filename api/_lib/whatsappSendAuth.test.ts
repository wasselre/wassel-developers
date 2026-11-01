import { beforeEach, describe, expect, it, vi } from 'vitest';

// A query builder that answers every chain with the result for its table.
function builder(result: () => unknown) {
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'gte']) b[m] = () => b;
  b.maybeSingle = async () => result();
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve(result()).then(ok);
  return b;
}

const state = { legacyCreate: false, salesSend: 'none' as string, chatExists: false };
const service = {
  from: (table: string) => builder(() => (table === 'activity_log' ? { count: 0, error: null }
    : table === 'models' ? { data: { id: 'chats-model' }, error: null }
    : { data: state.chatExists ? { id: 'chat-1' } : null, error: null })),
  rpc: async () => ({ data: state.legacyCreate, error: null }),
};
const caller = {
  from: () => builder(() => ({ data: null, error: null })),
  rpc: vi.fn(async (_name: string, _args: unknown) => ({ data: state.salesSend, error: null })),
};
vi.mock('./supabaseServer.js', () => ({ getServiceSupabase: () => service }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => caller }));
vi.mock('./chatIngest.js', () => ({ uuidV5FromWidSync: () => 'x' }));
vi.mock('./activityLogger.js', () => ({ logServerActivity: async () => {} }));

const { authorizeWhatsappSend } = await import('./whatsappSendAuth');
const run = () => authorizeWhatsappSend({ req: new Request('https://x', { headers: { Authorization: 'Bearer t' } }),
  user: { userId: 'u1' }, phone: '+966568989290', source: 'other' });

describe('authorizeWhatsappSend: starting a new conversation', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co'; process.env.SUPABASE_ANON_KEY = 'anon';
    Object.assign(state, { legacyCreate: false, salesSend: 'none', chatExists: false });
    caller.rpc.mockClear();
  });

  it('allows a Sales member with Reply on WhatsApp, read under the caller', async () => {
    state.salesSend = 'all';
    await expect(run()).resolves.toMatchObject({ ok: true, isNewConversation: true });
    expect(caller.rpc).toHaveBeenCalledWith('app_can', { p_kind: 'sales', p_key: 'conversations.send' });
  });

  it('still allows the legacy chats create permission', async () => {
    state.legacyCreate = true;
    await expect(run()).resolves.toMatchObject({ ok: true, isNewConversation: true });
    expect(caller.rpc).not.toHaveBeenCalled();
  });

  it('refuses someone with neither', async () => {
    await expect(run()).resolves.toMatchObject({ ok: false, status: 403, reason: 'cannot_start_conversation' });
  });

  it('keeps refusing an existing conversation outside the caller\'s scope', async () => {
    state.salesSend = 'all'; state.chatExists = true;
    await expect(run()).resolves.toMatchObject({ ok: false, reason: 'not_permitted' });
  });
});
