import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ send: vi.fn(), handlers: new Map<string, (payload: unknown) => void>() }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  channel: (name: string) => {
    const channel = { name, on: (_event: string, _filter: unknown, handler: (p: unknown) => void) => { f.handlers.set(name, handler); return channel; }, subscribe: () => channel };
    return channel;
  },
  removeChannel: vi.fn(),
} }));
vi.mock('@/lib/haberchat/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/haberchat/client')>()), sendMessage: f.send }));
import { useAppStore } from './appStore';

const wid = '966500000001@c.us';
const upload = 'wt_waha-outbound/3f2a9c1e-5b7d-4e2a-9c1f-0d8e7a6b5c4d.pdf';
const sentWid = 'true_966500000001@c.us_3EB0C1';
const document = { mediaFileId: upload, mediaFileName: 'عرض سعر · مساكن لافندر.pdf', kind: 'document' as const, mediaMime: 'application/pdf', mediaSize: 409_563 };
const lastBubble = () => useAppStore.getState().chatMessages[wid]!.at(-1)!;

beforeEach(() => {
  f.send.mockReset();
  useAppStore.setState({
    language: 'ar',
    models: [{ id: 'chats', name: 'chats' }] as never,
    records: { chats: [{ id: 'conversation', model_id: 'chats', data: { wid, kind: 'user', phone: '+966500000001', device_id: 'alkhoyool_sales' } }] as never },
    waDevices: [{ device_id: 'alkhoyool_sales', is_active: true, is_default: true, phone: '+966500000099' }] as never,
    waDevicesLive: [],
    chatMessages: {},
  });
});

describe('a document sent from the composer', () => {
  it("shows the rep's file name on the pending bubble and sends it with the file", async () => {
    let accept!: (result: { wid: string; status: string; reference: string | null }) => void;
    f.send.mockImplementation(() => new Promise((resolve) => { accept = resolve; }));
    const sending = useAppStore.getState().sendChatMessage(wid, document);
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
    expect(lastBubble()).toMatchObject({ pending: true, kind: 'document', media_file_id: upload, media_filename: 'عرض سعر · مساكن لافندر.pdf', media_size: 409_563 });
    expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ mediaFileId: upload, mediaFileName: 'عرض سعر · مساكن لافندر.pdf' }));
    accept({ wid: sentWid, status: 'sent', reference: lastBubble().reference });
    await sending;
    expect(lastBubble()).toMatchObject({ id: sentWid, ack: 'sent', media_filename: 'عرض سعر · مساكن لافندر.pdf' });
  });

  it('keeps the name when the row the send path recorded replaces the pending bubble', async () => {
    useAppStore.getState().subscribeToChat(wid);
    let accept!: (result: { wid: string; status: string; reference: string | null }) => void;
    f.send.mockImplementation(() => new Promise((resolve) => { accept = resolve; }));
    const sending = useAppStore.getState().sendChatMessage(wid, document);
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
    const reference = lastBubble().reference;
    // The route records the row (meta.media_filename) before it answers.
    f.handlers.get(`chat_messages:${wid}`)!({ eventType: 'INSERT', new: {
      id: sentWid, chat_wid: wid, device_id: 'alkhoyool_sales', flow: 'out', kind: 'document', subtype: null, body: null,
      from_phone: null, to_phone: '+966500000001', ack: 'sent', date: new Date().toISOString(), media_file_id: upload,
      media_mime: null, media_size: null, media_caption: null, reference, quoted: null, meta: { media_filename: 'عرض سعر · مساكن لافندر.pdf' },
    } });
    accept({ wid: sentWid, status: 'sent', reference });
    await sending;
    expect(useAppStore.getState().chatMessages[wid]).toHaveLength(1);
    expect(lastBubble()).toMatchObject({ id: sentWid, media_filename: 'عرض سعر · مساكن لافندر.pdf' });
    useAppStore.getState().unsubscribeFromChat(wid);
  });

  it('a retry sends the failed document under the same name', async () => {
    f.send.mockRejectedValueOnce(new Error('gateway down')).mockResolvedValueOnce({ wid: sentWid, status: 'sent', reference: null });
    await expect(useAppStore.getState().sendChatMessage(wid, document)).rejects.toThrow('gateway down');
    const failed = lastBubble();
    expect(failed).toMatchObject({ ack: 'failed', media_filename: 'عرض سعر · مساكن لافندر.pdf' });
    await useAppStore.getState().retryChatMessage(wid, failed.id);
    expect(f.send).toHaveBeenLastCalledWith(expect.objectContaining({ mediaFileId: upload, mediaFileName: 'عرض سعر · مساكن لافندر.pdf' }));
    expect(lastBubble()).toMatchObject({ id: sentWid, media_filename: 'عرض سعر · مساكن لافندر.pdf' });
  });
});
