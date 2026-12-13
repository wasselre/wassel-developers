import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Files, places and project messages sent from outside an open conversation (the client's page, a unit's page, a
// follow-up): they leave from a line somebody chose, or from the customer's only one, and never from a guess.
const f = vi.hoisted(() => ({ send: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/isolation/storage', () => ({ appLocalStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), length: 0, key: () => null } }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ upsert: async () => ({ error: null }), update: () => ({ eq: async () => ({ error: null }) }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));
vi.mock('@/lib/haberchat/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/haberchat/client')>()),
  sendMessage: f.send,
  uploadLocalFile: async (file: File) => ({ fileId: 'wt_waha-outbound/sample.pdf', mime: file.type, size: file.size, filename: file.name }),
}));
import { setOpenChatLine } from '@/lib/chat/openLine';
import { resolveSendLine, sendLineName } from '@/lib/chat/sendLine';
import { sendProjectImageMessages } from '@/lib/projectMessageImages';
import { enqueueBulkProjectSend } from '@/lib/projects/bulkProjectSend';
import { sendPdfToChat } from '@/lib/projects/sendPdfToChat';
import { sendTrackedUnitLinks, sendTrackedUnitsLink } from '@/lib/trackedLinks/client';
import { useAppStore } from './appStore';

const WID = '12025550101@c.us';
const PHONE = '+12025550101';
const line = (device_id: string, extra: Record<string, unknown> = {}) => ({ device_id, phone: '+12025550190', friendly_name_ar: null, friendly_name_en: device_id, is_default: false, is_operations: false, is_active: true, ...extra });
const A = line('app_a', { is_default: true });
const B = line('app_b');
const C = line('app_c');
const chat = (lines: string[] | null, device = lines?.[0] ?? null) => ({
  id: 'conversation', model_id: 'chats', data: { wid: WID, kind: 'user', phone: PHONE, device_id: device, ...(lines ? { lines } : {}) },
});
const set = (lines: string[] | null, devices: object[] = [A, B, C]) => useAppStore.setState({
  records: { chats: lines ? [chat(lines)] : [] } as never, waDevices: devices as never, waDevicesLoaded: true, waDevicesLive: [], chatMessages: {}, toasts: [],
});
const photoLines = () => f.fetch.mock.calls.filter(([url]) => url === '/api/whatsapp/send-media-batch').map(([, init]) => JSON.parse(init.body).deviceId);
const textLines = () => f.send.mock.calls.map(([input]) => input.deviceId);
const toasts = () => useAppStore.getState().toasts.map((t) => t.message).join(' | ');

/** Every way a file, a place or a project leaves from outside the message box, as its screen calls it. */
const WAYS: [string, (deviceId?: string) => Promise<unknown>][] = [
  ['a location (unit page, project card)', (deviceId) => useAppStore.getState().sendChatMessage(WID, { body: 'Location', deviceId })],
  ['a units or unit link (client page, unit page, follow-up)', (deviceId) => sendTrackedUnitsLink({ chatWid: WID, projectId: 'p', lang: 'en', caption: '', deviceId } as never)],
  ['several unit links (client page)', (deviceId) => sendTrackedUnitLinks({ chatWid: WID, units: [{ projectId: 'p', unitId: 'u', label: 'U1' }], lang: 'en', caption: '', deviceId } as never)],
  ['a PDF (units, payment plans)', (deviceId) => sendPdfToChat(WID, new Blob(['%PDF']), 'units.pdf', '', { deviceId } as never)],
  ['a project message with its photos', (deviceId) => enqueueBulkProjectSend({ kind: 'new', phone: PHONE, deviceId } as never, [{ projectId: 'p', projectName: 'P', text: 'Project', orderedRefs: ['photo-1', 'photo-2'] }])],
  ['photos alone (the sales kit)', (deviceId) => sendProjectImageMessages(WID, ['photo-1', 'photo-2'], { deviceId } as never)],
];
const sentFrom = () => [...new Set([...textLines(), ...photoLines()])];

beforeEach(() => {
  f.send.mockReset().mockResolvedValue({ wid: 'true_sample', status: 'sent', reference: null });
  f.fetch.mockReset().mockImplementation(async (url: string) => new Response(JSON.stringify(url.includes('tracked-links')
    ? { token: 't', sections: [], urls: { units: 'https://example.invalid/v/t' }, unitUrl: 'https://example.invalid/v/u', block: null, coverFileId: null }
    : { sent: 2, failed: 0 })));
  vi.stubGlobal('fetch', f.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  useAppStore.setState({ language: 'en', models: [{ id: 'chats', name: 'chats' }] as never });
  set(['app_a', 'app_b']);
});
afterEach(() => { setOpenChatLine(WID, null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each(WAYS)('%s', (way, send) => {
  it('a customer on two lines: nothing leaves until a line is given, and the person is told', async () => {
    const result = await send().then((r) => r, (err: Error) => err);
    expect(sentFrom()).toEqual([]);
    expect(`${toasts()} ${result instanceof Error ? result.message : JSON.stringify(result ?? '')}`).toContain('Choose the line to send from');
  });
  it('a customer on two lines: everything leaves from the line that was chosen, the second as well as the first', async () => {
    for (const id of ['app_b', 'app_a']) {
      f.send.mockClear(); f.fetch.mockClear();
      await send(id);
      expect(sentFrom()).toEqual([id]);
    }
  });
  it('a customer on one line: that line, though it is not the default', async () => {
    set(['app_b']);
    await send();
    expect(sentFrom()).toEqual(['app_b']);
  });
  it('a customer whose line is unknown: nothing leaves without a choice', async () => {
    set(['retired_session']);
    await send().catch(() => undefined);
    expect(sentFrom()).toEqual([]);
    await send('app_c');
    expect(sentFrom()).toEqual(['app_c']);
  });
  it('a line that is off: refused, never another line', async () => {
    set(['app_a', 'app_b'], [A, { ...B, is_active: false }, C]);
    const result = await send('app_b').then((r) => r, (err: Error) => err);
    expect(sentFrom()).toEqual([]);
    expect(`${toasts()} ${result instanceof Error ? result.message : JSON.stringify(result ?? '')}`).toContain('this WhatsApp line is off');
  });
  it('one of their two lines is off: the other, which they know', async () => {
    set(['app_a', 'app_b'], [A, { ...B, is_active: false }]);
    await send();
    expect(sentFrom()).toEqual(['app_a']);
  });
  it('their only line is off and one other is left: a number they do not know, so nothing leaves without a press', async () => {
    set(['app_b'], [A, { ...B, is_active: false }]);
    await send().catch(() => undefined);
    expect(sentFrom()).toEqual([]);
    await send('app_a');
    expect(sentFrom()).toEqual(['app_a']);
  });
  it('no known line, and the company has one: that one, without a question', async () => {
    set(['retired_session'], [A]);
    await send();
    expect(sentFrom()).toEqual(['app_a']);
  });
  it('from an open chat: its line', async () => {
    if (way.startsWith('a project message')) return; // it starts from a client, not from a chat
    setOpenChatLine(WID, 'app_b');
    await send();
    expect(sentFrom()).toEqual(['app_b']);
  });
});

describe('a project message with photos', () => {
  it('its text and every photo go on one line', async () => {
    await enqueueBulkProjectSend({ kind: 'chat', chatWid: WID, deviceId: 'app_b' }, [
      { projectId: 'p1', projectName: 'P1', text: 'One', orderedRefs: ['a', 'b'] }, { projectId: 'p2', projectName: 'P2', text: 'Two', orderedRefs: ['c'] }]);
    expect(textLines()).toEqual(['app_b', 'app_b']);
    expect(photoLines()).toEqual(['app_b', 'app_b']);
  });
});

describe('sending again', () => {
  it('a failed message keeps its line, also after the open chat moved to another', async () => {
    f.send.mockRejectedValueOnce(new Error('gateway down'));
    await expect(useAppStore.getState().sendChatMessage(WID, { body: 'Location', deviceId: 'app_b' })).rejects.toThrow('gateway down');
    setOpenChatLine(WID, 'app_a');
    const failed = useAppStore.getState().chatMessages[WID]!.at(-1)!;
    expect(failed).toMatchObject({ ack: 'failed', device_id: 'app_b' });
    await useAppStore.getState().retryChatMessage(WID, failed.id);
    expect(textLines()).toEqual(['app_b', 'app_b']);
  });
  it('a failed message whose line was switched off meanwhile is refused and stays', async () => {
    f.send.mockRejectedValueOnce(new Error('gateway down'));
    await useAppStore.getState().sendChatMessage(WID, { body: 'Location', deviceId: 'app_b' }).catch(() => undefined);
    useAppStore.setState({ waDevices: [A, { ...B, is_active: false }, C] as never });
    f.send.mockClear();
    await useAppStore.getState().retryChatMessage(WID, useAppStore.getState().chatMessages[WID]!.at(-1)!.id);
    expect(f.send).not.toHaveBeenCalled();
    expect(useAppStore.getState().chatMessages[WID]!.at(-1)).toMatchObject({ ack: 'failed', body: 'Location' });
  });
  it('the same words to two lines at one moment are two messages, not one', async () => {
    await Promise.all(['app_a', 'app_b'].map((deviceId) => useAppStore.getState().sendChatMessage(WID, { body: 'Same', deviceId })));
    const references = f.send.mock.calls.map(([input]) => input.reference);
    expect(new Set(references).size).toBe(2);
  });
});

describe('a new conversation with a customer we already talk to', () => {
  it('says its line, and the line joins theirs, so the chat opens on it', async () => {
    set(['app_a']);
    const started = await useAppStore.getState().startNewChat({ phone: PHONE, body: 'Hello', deviceId: 'app_b' });
    expect(started.deviceId).toBe('app_b');
    const data = useAppStore.getState().records.chats!.find((r) => r.id === started.recordId)!.data;
    expect(data.lines).toEqual(['app_a', 'app_b']);
    expect((data.line_meta as Record<string, object>).app_b).toMatchObject({ last_message_flow: 'out', last_message_preview: 'Hello' });
  });
});

describe('the rule (resolveSendLine)', () => {
  const of = (data: object | null, devices: object[], more: object = {}) => resolveSendLine({ data: data as never, waDevices: devices as never, ...more });
  it('the operations line is not offered to a customer whose line is unknown', () => {
    const ops = line('app_ops', { is_operations: true });
    expect(of(null, [A, ops])).toEqual({ status: 'line', deviceId: 'app_a' });
    expect(of(null, [A, B, ops])).toMatchObject({ status: 'choose', why: 'unknown', options: [{ device_id: 'app_a' }, { device_id: 'app_b' }] });
  });
  it('says why it asks, and why it cannot', () => {
    expect(of({ lines: ['app_c'] }, [A, B, { ...C, is_active: false }])).toMatchObject({ status: 'choose', why: 'off' });
    expect(of({ lines: ['app_c'] }, [A, { ...C, is_active: false }])).toMatchObject({ status: 'choose', why: 'off', options: [{ device_id: 'app_a' }] });
    expect(of({ lines: ['app_c'] }, [{ ...C, is_active: false }])).toEqual({ status: 'none', why: 'off' });
    expect(of({ lines: ['app_a', 'app_b'] }, [], { loaded: false })).toEqual({ status: 'none', why: 'loading' });
  });
  it('the first line a conversation was seen on does not decide', () => {
    expect(of({ device_id: 'app_a', lines: ['app_a', 'app_b'] }, [A, B])).toMatchObject({ status: 'choose', why: 'several' });
  });
  it('names a line by the switcher word and the end of its number', () => {
    expect(sendLineName({ ...A, phone: '+12025550142' } as never, false)).toBe('Sales · \u2066…0142\u2069');
    expect(sendLineName({ ...A, phone: '+12025550142' } as never, true)).toBe('المبيعات · \u2066…0142\u2069');
  });
});
