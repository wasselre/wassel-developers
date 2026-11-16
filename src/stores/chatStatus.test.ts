import { beforeEach, describe, expect, it, vi } from 'vitest';
// BW-S7-1: ending or reopening a chat is the app's own state. app_chat_set_status is the whole save: no gateway
// call, so a line that is not a gateway session (an official line) never reverts the change.
const f = vi.hoisted(() => ({ rpc: vi.fn(), patch: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: f.rpc, channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn() } }));
vi.mock('@/lib/haberchat/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/haberchat/client')>()), patchChat: f.patch }));
import { useAppStore } from './appStore';
import { chatStatusRefusalMessage } from './pendingWrites';

const wid = '966500000001@c.us';
const status = () => (useAppStore.getState().records.chats![0]!.data as { status?: string }).status;

beforeEach(() => {
  f.rpc.mockReset(); f.patch.mockReset();
  vi.stubGlobal('fetch', f.fetch);
  useAppStore.setState({
    language: 'ar',
    authUid: '00000000-0000-4000-8000-000000000001',
    authEmail: 'agent@example.invalid',
    models: [{ id: 'chats', name: 'chats' }] as never,
    // An official line: no gateway session for it, and no WhatsApp device in the list.
    records: { chats: [{ id: 'conversation', model_id: 'chats', data: { wid, status: 'resolved', device_id: 'cloud:1234' }, version: 3 }] as never },
    waDevices: [] as never,
    waDevicesLive: [],
  });
});

describe('ending or reopening a conversation', () => {
  it('saves through app_chat_set_status alone and keeps the change', async () => {
    f.rpc.mockResolvedValue({ data: { id: 'conversation', data: { wid, status: 'active', device_id: 'cloud:1234' }, version: 4 }, error: null, status: 200 });
    await useAppStore.getState().patchChat(wid, { status: 'active' });
    expect(f.rpc).toHaveBeenCalledWith('app_chat_set_status', { p_chat_id: 'conversation', p_status: 'active', p_labels: null });
    expect(f.patch).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
    expect(status()).toBe('active');
  });

  it('works with no WhatsApp device configured', async () => {
    f.rpc.mockResolvedValue({ data: { id: 'conversation', data: { wid, status: 'active' }, version: 4 }, error: null, status: 200 });
    await expect(useAppStore.getState().patchChat(wid, { status: 'active' })).resolves.toBeUndefined();
  });

  it('puts the screen back and names the permission when refused', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Ending or reopening conversations needs the «conversations.close» permission' }, status: 403 });
    await expect(useAppStore.getState().patchChat(wid, { status: 'active' })).rejects.toThrow(/إنهاء محادثة واتساب أو إعادة فتحها/);
    expect(status()).toBe('resolved');
    expect(f.patch).not.toHaveBeenCalled();
  });
});

describe('chat refusal wording', () => {
  it('says what is missing and where it is given, never the database text', () => {
    const close = { code: '42501', message: 'Ending or reopening conversations needs the «conversations.close» permission' };
    expect(chatStatusRefusalMessage(close, { status: 'resolved' }, true)).toContain('الإعدادات ← مساحات العمل ← المبيعات ← الأدوار');
    expect(chatStatusRefusalMessage(close, { status: 'resolved' }, false)).toContain('Settings → Workspaces → Sales → Roles');
    const tag = { code: '42501', message: 'Labelling conversations needs the «conversations.tag» permission' };
    expect(chatStatusRefusalMessage(tag, { labels: ['x'] }, true)).toContain('وضع الوسوم');
    const gone = { code: '42501', message: 'This conversation is not available to you' };
    expect(chatStatusRefusalMessage(gone, { status: 'active' }, false)).toMatch(/no longer among/);
    const other = { code: '22023', message: 'Unknown conversation status' };
    for (const ar of [true, false]) expect(chatStatusRefusalMessage(other, { status: 'active' }, ar)).not.toMatch(/Unknown conversation status|22023|conversations\./);
  });
});
