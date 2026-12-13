import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertWhatsAppChatAccess, assertWhatsAppMediaAccess, prepareWhatsAppMediaAccess, visibleWhatsAppChats } from '../whatsappChatAccess';
import { WhatsAppSetupError } from '../whatsappConnection';

type Query = { table: string; select: string; filters: Record<string, unknown>; range?: number; sent?: boolean };
const fake = vi.hoisted(() => ({
  create: vi.fn(), registered: vi.fn(), pages: [] as Array<Array<{ id: string; data: Record<string, unknown> }>>,
  messages: [] as Array<Record<string, unknown>>, templates: [] as unknown[],
  queries: [] as Query[], failRecords: false, model: 'found' as 'found' | 'missing' | 'failed',
  hold: null as Promise<void> | null, held: null as { device_id: string; media_mime: string | null } | null,
}));
vi.mock('../whatsappConnection', async importOriginal => {
  const mod = await importOriginal<typeof import('../whatsappConnection')>();
  return { ...mod, requireRegisteredSession: fake.registered };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: fake.create }));

/** What PostgREST answers under the caller's RLS, from the fixture rows. */
function answer(q: Query) {
  if (q.table === 'models') {
    if (fake.model === 'failed') return { data: null, error: { message: 'offline' } };
    return { data: fake.model === 'missing' ? null : { id: q.filters.name === 'chats' ? 'chats-model' : 'templates-model' }, error: null };
  }
  if (q.table === 'chat_messages') return { data: fake.messages, error: null };
  if (fake.failRecords) return { data: null, error: { message: 'offline' } };
  if ('data->>media_file_id' in q.filters) return { data: fake.templates, error: null };
  if (q.range !== undefined) return { data: fake.pages[q.range / 500] ?? [], error: null };
  // The media check reads chat records by conversation id: `eq` for the hint, `in` for the rest.
  if (q.filters['models.name'] === 'chats' && fake.model !== 'found') return { data: [], error: null };
  const wanted = ([] as unknown[]).concat(q.filters['data->>wid']).map(String);
  return { data: fake.pages.flat().filter((row) => wanted.includes(String(row.data.wid))).map((row) => ({ wid: row.data.wid })), error: null };
}
const request = (headers: Record<string, string> = { Authorization: 'Bearer caller-token' }) => new Request('https://app.example.test/api/haberchat/chats', { headers });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const visible = '966500000001@c.us';
beforeEach(() => {
  vi.stubEnv('SUPABASE_ANON_KEY', 'public-fixture-key');
  fake.registered.mockReset().mockResolvedValue({ expected_phone: '+966500000009' });
  fake.pages = [[{ id: 'visible', data: { wid: visible } }]];
  fake.messages = []; fake.templates = []; fake.queries = []; fake.failRecords = false; fake.model = 'found'; fake.hold = null; fake.held = null;
  fake.create.mockReset().mockImplementation(() => ({ rpc: async () => ({ data: fake.held, error: null }), from: (table: string) => {
    const q: Query = { table, select: '', filters: {} };
    fake.queries.push(q);
    const query = {
      select: (columns: string) => { q.select = columns; return query; },
      eq: (key: string, value: unknown) => { q.filters[key] = value; return query; },
      in: (key: string, values: unknown[]) => { q.filters[key] = values; return query; },
      order: () => query, limit: () => query, maybeSingle: () => query,
      range: (start: number) => { q.range = start; return query; },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
        q.sent = true;
        return (fake.hold ?? Promise.resolve()).then(() => answer(q)).then(resolve, reject);
      },
    };
    return query;
  } }));
});
afterEach(() => vi.unstubAllEnvs());
describe('WhatsApp provider access uses the caller conversation scope', () => {
  it('does not let a missing token access the registry or provider', async () => {
    await expect(visibleWhatsAppChats(new Request('https://app.test'), 'app_sales')).rejects.toHaveProperty('status', 401);
    await expect(assertWhatsAppMediaAccess(new Request('https://app.test'), 'attachment', 'app_sales')).rejects.toHaveProperty('status', 401);
    expect(fake.registered).not.toHaveBeenCalled();
    expect(fake.queries).toHaveLength(0);
  });
  it('passes the caller JWT and scopes records to chats before returning visible ids', async () => {
    expect(await visibleWhatsAppChats(request(), 'app_sales')).toEqual(new Set([visible]));
    expect(fake.create.mock.calls[0]?.[2].global.headers.Authorization).toBe('Bearer caller-token');
    expect(fake.queries.find(q => q.table === 'records')?.filters.model_id).toBe('chats-model');
    expect(fake.registered).toHaveBeenCalledWith('app_sales', true, true);
  });
  it('allows a visible conversation but denies another agent’s conversation', async () => {
    await expect(assertWhatsAppChatAccess(request(), 'app_sales', visible)).resolves.toBeUndefined();
    await expect(assertWhatsAppChatAccess(request(), 'app_sales', '966500000002@c.us')).rejects.toHaveProperty('status', 403);
  });
  it('fails closed when the scope lookup fails', async () => {
    fake.failRecords = true;
    await expect(visibleWhatsAppChats(request(), 'app_sales')).rejects.toHaveProperty('status', 503);
    fake.messages = [{ device_id: 'app_sales', chat_wid: visible }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', visible)).rejects.toHaveProperty('status', 503);
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales')).rejects.toHaveProperty('status', 503);
  });
  it('does not truncate a manager’s scope to the database row limit', async () => {
    fake.pages = [Array.from({ length: 500 }, (_, n) => ({ id: String(n), data: { wid: `${n}@c.us` } })), [{ id: 'later', data: { wid: 'later@c.us' } }]];
    expect((await visibleWhatsAppChats(request(), 'app_sales')).has('later@c.us')).toBe(true);
    fake.messages = [{ device_id: 'app_sales', chat_wid: 'later@c.us' }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales')).resolves.toBeUndefined();
  });
  it('denies arbitrary/unverified sessions and preserves their error status', async () => {
    fake.registered.mockRejectedValue(new WhatsAppSetupError(403, 'SESSION_NOT_APPROVED', 'unapproved'));
    await expect(visibleWhatsAppChats(request(), 'source_sales')).rejects.toHaveProperty('status', 403);
    expect(fake.queries).toHaveLength(0);
    fake.messages = [{ device_id: 'source_sales', chat_wid: visible }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'source_sales', visible)).rejects.toMatchObject({ status: 403, message: 'unapproved' });
  });
  it('requires a visible parent conversation for a message attachment', async () => {
    fake.messages = [{ device_id: 'app_sales', chat_wid: visible }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales')).resolves.toBeUndefined();
    expect(fake.queries.find(q => q.table === 'chat_messages')?.filters).toEqual({ media_file_id: 'attachment', device_id: 'app_sales' });
    fake.messages = [{ device_id: 'app_sales', chat_wid: '966500000002@c.us' }];
    await expect(assertWhatsAppMediaAccess(request(), 'private-attachment', 'app_sales')).rejects.toHaveProperty('status', 403);
  });
  it('denies a guessed file id and permits an accessible account template', async () => {
    await expect(assertWhatsAppMediaAccess(request(), 'guessed')).rejects.toHaveProperty('status', 403);
    fake.templates = [{ id: 'visible-template' }];
    await expect(assertWhatsAppMediaAccess(request(), 'template-file')).resolves.toBeUndefined();
    expect(fake.queries.find(q => 'data->>media_file_id' in q.filters)?.filters['models.name']).toBe('chat_templates');
  });
});
describe('Media access in one round trip', () => {
  it('sends every read a bubble needs before any answer arrives, and nothing after', async () => {
    let release!: () => void;
    fake.hold = new Promise((resolve) => { release = resolve; });
    fake.messages = [{ device_id: 'app_sales', chat_wid: visible }];
    const check = prepareWhatsAppMediaAccess(request(), 'attachment', 'app_sales', visible);
    await settle();
    expect(fake.queries.filter((q) => q.sent).map((q) => q.table).sort()).toEqual(['chat_messages', 'models', 'records']);
    expect(fake.queries.find((q) => q.table === 'records')?.filters).toEqual({ 'models.name': 'chats', 'data->>wid': visible });
    expect(fake.registered).toHaveBeenCalledOnce();
    release();
    await expect(check()).resolves.toBeUndefined();
    expect(fake.queries).toHaveLength(3);
    expect(fake.registered).toHaveBeenCalledOnce();
  });
  it('never lets the hinted conversation grant access on its own', async () => {
    fake.messages = [{ device_id: 'app_sales', chat_wid: '966500000002@c.us' }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', visible)).rejects.toMatchObject({ status: 403, message: 'Media access is not permitted' });
    fake.messages = [];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', visible)).rejects.toMatchObject({ status: 403, message: 'Media access is not permitted' });
  });
  it('reads the message’s own conversation when the hint is missing or wrong', async () => {
    fake.messages = [{ device_id: 'app_sales', chat_wid: visible }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales')).resolves.toBeUndefined();
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', '966500000009@c.us')).resolves.toBeUndefined();
    expect(fake.queries.filter((q) => Array.isArray(q.filters['data->>wid'])).map((q) => q.filters))
      .toEqual([{ model_id: 'chats-model', 'data->>wid': [visible] }, { model_id: 'chats-model', 'data->>wid': [visible] }]);
  });
  it('counts only text conversation ids, as the conversation list does', async () => {
    fake.pages = [[{ id: 'numeric', data: { wid: 966500000003 } }]];
    fake.messages = [{ device_id: 'app_sales', chat_wid: '966500000003' }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', '966500000003')).rejects.toHaveProperty('status', 403);
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales')).rejects.toHaveProperty('status', 403);
  });
  it('keeps the outcomes of a missing or failing conversation model', async () => {
    fake.messages = [{ device_id: 'app_sales', chat_wid: visible }];
    fake.model = 'missing';
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', visible)).rejects.toMatchObject({ status: 403, message: 'Conversation access is not permitted' });
    fake.model = 'failed';
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'app_sales', visible)).rejects.toMatchObject({ status: 503, message: 'Conversation access lookup failed' });
  });
  it('without a line, still refuses at the first message on an unapproved line', async () => {
    fake.registered.mockImplementation(async (session: string) => {
      if (session === 'source_sales') throw new WhatsAppSetupError(403, 'SESSION_NOT_APPROVED', 'unapproved');
      return { expected_phone: '+966500000009' };
    });
    fake.messages = [{ device_id: 'source_sales', chat_wid: visible }, { device_id: 'app_sales', chat_wid: visible }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment')).rejects.toMatchObject({ status: 403, message: 'unapproved' });
    fake.messages.reverse();
    await expect(assertWhatsAppMediaAccess(request(), 'attachment')).resolves.toBeUndefined();
  });
});

describe('A file in the conversation of an open reply the caller holds', () => {
  const file = (session?: string) => assertWhatsAppMediaAccess(request(), 'attachment', session, 'sample@c.us');
  it('opens though the caller sees no message row, only through the line it came in on', async () => {
    fake.held = { device_id: 'app_sales', media_mime: 'image/jpeg' };
    await expect(file('app_sales')).resolves.toBeUndefined();
    await expect(file()).resolves.toBeUndefined();
    await expect(file('app_other')).rejects.toMatchObject({ status: 403 });
  });
  it('stays shut when the database says it is not in such a conversation', async () => {
    await expect(file('app_sales')).rejects.toMatchObject({ status: 403 });
  });
  it('never opens the conversation itself for the routes that act on it: status and history', async () => {
    fake.held = { device_id: 'app_sales', media_mime: null };
    await expect(assertWhatsAppChatAccess(request(), 'app_sales', 'sample@c.us')).rejects.toMatchObject({ status: 403 });
  });
});
