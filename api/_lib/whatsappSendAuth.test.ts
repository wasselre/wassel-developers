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
    process.env.SUPABASE_ANON_KEY = 'anon';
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

describe('authorizeWhatsappSend: somebody who only holds the customer\'s open reply', () => {
  type Reply = { access: string; line?: string; can_send?: boolean };
  let replies: Reply[] = [];
  const send = (replyLine?: string | null) => authorizeWhatsappSend({ req: new Request('https://x', { headers: { Authorization: 'Bearer t' } }),
    user: { userId: 'u1' }, chatWid: 'x@c.us', source: 'composer', replyLine });
  beforeEach(() => {
    process.env.SUPABASE_ANON_KEY = 'anon';
    Object.assign(state, { legacyCreate: false, salesSend: 'all', chatExists: true });
    replies = [{ access: 'open_reply', line: 'app_line', can_send: true }];
    caller.rpc.mockClear();
    caller.rpc.mockImplementation(async (name: string) => ({ data: (name === 'app_open_reply_access' ? (replies.length > 1 ? replies.shift() : replies[0]) : state.salesSend) as string, error: null }));
  });

  it('may answer on the line the customer wrote to; the database is asked as the person, about that conversation', async () => {
    await expect(send('app_line')).resolves.toMatchObject({ ok: true, isNewConversation: false, conversationId: 'chat-1' });
    expect(caller.rpc).toHaveBeenCalledWith('app_open_reply_access', { p_chat: 'chat-1' });
  });

  it('is refused on another line, whatever the browser sends', async () => {
    await expect(send('app_other')).resolves.toMatchObject({ ok: false, status: 403, reason: 'not_permitted' });
  });

  it('is refused without the right to send', async () => {
    replies = [{ access: 'open_reply', line: 'app_line', can_send: false }];
    await expect(send('app_line')).resolves.toMatchObject({ ok: false, status: 403, reason: 'not_permitted' });
  });

  it('is refused once the reply is handed on, closed or 30 minutes old: the second press finds it gone', async () => {
    replies = [{ access: 'open_reply', line: 'app_line', can_send: true }, { access: 'none' }];
    await expect(send('app_line')).resolves.toMatchObject({ ok: true });
    await expect(send('app_line')).resolves.toMatchObject({ ok: false, status: 403, reason: 'not_permitted' });
  });

  it('is refused where the caller does not name the reply\'s line, and the database is not even asked', async () => {
    await expect(send()).resolves.toMatchObject({ ok: false, status: 403 });
    expect(caller.rpc).not.toHaveBeenCalledWith('app_open_reply_access', expect.anything());
  });

  it('only two routes name it: a text sent now, and marking read; a flow, a template and a project do not', async () => {
    const { readFileSync } = await import('node:fs');
    const names = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').includes('replyLine');
    expect(['haberchat/messages.ts', 'whatsapp/cloud-read.ts', 'whatsapp/cloud-send.ts', 'whatsapp/cloud-flow.ts', 'whatsapp/send-project.ts'].filter(names))
      .toEqual(['haberchat/messages.ts', 'whatsapp/cloud-read.ts']);
    expect(readFileSync(new URL('../haberchat/messages.ts', import.meta.url), 'utf8')).toContain("source === 'composer' && body && !mediaFileId && !deliverAt ? deviceId : null");
  });
});
