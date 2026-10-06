import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertWhatsAppChatAccess, assertWhatsAppMediaAccess, visibleWhatsAppChats } from '../whatsappChatAccess';
import { WhatsAppSetupError } from '../whatsappConnection';

const fake = vi.hoisted(() => ({
  create: vi.fn(), registered: vi.fn(), pages: [] as Array<unknown[]>,
  messages: [] as Array<Record<string, unknown>>, templates: [] as unknown[],
  queries: [] as Array<{ table: string; filters: Record<string, unknown> }>,
  failRecords: false,
}));
vi.mock('../whatsappConnection', async importOriginal => {
  const mod = await importOriginal<typeof import('../whatsappConnection')>();
  return { ...mod, requireRegisteredSession: fake.registered };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: fake.create }));
const request = () => new Request('https://app.example.test/api/haberchat/chats', { headers: { Authorization: 'Bearer caller-token' } });
beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://bcarvwvdwybriatohjoz.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'public-fixture-key');
  fake.registered.mockReset().mockResolvedValue({ expected_phone: '+966539488231' });
  fake.pages = [[{ id: 'visible', data: { wid: '966500000001@c.us' } }]];
  fake.messages = []; fake.templates = []; fake.queries = []; fake.failRecords = false;
  fake.create.mockReset().mockImplementation(() => ({ from: (table: string) => {
    const filters: Record<string, unknown> = {};
    fake.queries.push({ table, filters });
    const query = {
      select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query; }, order: () => query,
      maybeSingle: async () => ({ data: { id: filters.name === 'chats' ? 'chats-model' : 'templates-model' }, error: null }),
      range: async (start: number) => ({ data: fake.pages[start / 500] ?? [], error: fake.failRecords ? { message: 'offline' } : null }),
      limit: async () => ({ data: table === 'chat_messages' ? fake.messages : fake.templates, error: null }),
    };
    return query;
  } }));
});
afterEach(() => vi.unstubAllEnvs());
describe('WhatsApp provider access uses the caller conversation scope', () => {
  it('does not let a missing token access the registry or provider', async () => {
    await expect(visibleWhatsAppChats(new Request('https://app.test'), 'alkhoyool_sales')).rejects.toHaveProperty('status', 401);
    expect(fake.registered).not.toHaveBeenCalled();
  });
  it('passes the caller JWT and scopes records to chats before returning visible ids', async () => {
    expect(await visibleWhatsAppChats(request(), 'alkhoyool_sales')).toEqual(new Set(['966500000001@c.us']));
    expect(fake.create.mock.calls[0]?.[2].global.headers.Authorization).toBe('Bearer caller-token');
    expect(fake.queries.find(q => q.table === 'records')?.filters.model_id).toBe('chats-model');
    expect(fake.registered).toHaveBeenCalledWith('alkhoyool_sales', true, true);
  });
  it('allows a visible conversation but denies another agent’s conversation', async () => {
    await expect(assertWhatsAppChatAccess(request(), 'alkhoyool_sales', '966500000001@c.us')).resolves.toBeUndefined();
    await expect(assertWhatsAppChatAccess(request(), 'alkhoyool_sales', '966500000002@c.us')).rejects.toHaveProperty('status', 403);
  });
  it('fails closed when the scope lookup fails', async () => {
    fake.failRecords = true;
    await expect(visibleWhatsAppChats(request(), 'alkhoyool_sales')).rejects.toHaveProperty('status', 503);
  });
  it('does not truncate a manager’s scope to the database row limit', async () => {
    fake.pages = [Array.from({ length: 500 }, (_, n) => ({ id: String(n), data: { wid: `${n}@c.us` } })), [{ id: 'later', data: { wid: 'later@c.us' } }]];
    expect((await visibleWhatsAppChats(request(), 'alkhoyool_sales')).has('later@c.us')).toBe(true);
  });
  it('denies arbitrary/unverified sessions and preserves their error status', async () => {
    fake.registered.mockRejectedValue(new WhatsAppSetupError(403, 'SESSION_NOT_APPROVED', 'unapproved'));
    await expect(visibleWhatsAppChats(request(), 'source_sales')).rejects.toHaveProperty('status', 403);
    expect(fake.queries).toHaveLength(0);
  });
  it('requires a visible parent conversation for a message attachment', async () => {
    fake.messages = [{ device_id: 'alkhoyool_sales', chat_wid: '966500000001@c.us' }];
    await expect(assertWhatsAppMediaAccess(request(), 'attachment', 'alkhoyool_sales')).resolves.toBeUndefined();
    expect(fake.queries.find(q => q.table === 'chat_messages')?.filters).toEqual({ media_file_id: 'attachment', device_id: 'alkhoyool_sales' });
    fake.messages = [{ device_id: 'alkhoyool_sales', chat_wid: '966500000002@c.us' }];
    await expect(assertWhatsAppMediaAccess(request(), 'private-attachment', 'alkhoyool_sales')).rejects.toHaveProperty('status', 403);
  });
  it('denies a guessed file id and permits an accessible account template', async () => {
    await expect(assertWhatsAppMediaAccess(request(), 'guessed')).rejects.toHaveProperty('status', 403);
    fake.templates = [{ id: 'visible-template' }];
    await expect(assertWhatsAppMediaAccess(request(), 'template-file')).resolves.toBeUndefined();
    expect(fake.queries.find(q => q.filters['data->>media_file_id'])?.filters.model_id).toBe('templates-model');
  });
});
