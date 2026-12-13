import { beforeEach, describe, expect, it, vi } from 'vitest';
const kept = vi.hoisted(() => new Map<string, string>());
vi.mock('../../../lib/isolation/storage', () => ({ appLocalStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } }));
import { openChatLine, setOpenChatLine } from '@/lib/chat/openLine';
import { chatUrl } from '@/components/whatsappOwner';
import { resolveConversationIdentity } from './conversationIdentity';
import { loadDraftText, openDraft, saveDraftText } from './drafts';
import { answeredPageLine, decidePageLine, incomingLine } from './pageLine';

const device = (device_id: string, extra: object = {}) => ({ device_id, phone: '+12025550101', is_default: false, is_active: true, ...extra });
const A = device('app_a', { is_default: true }), B = device('app_b');
const both = [A, B] as never;
const meta = (at: string, flow: 'in' | 'out') => ({ last_message_at: `2026-12-13T${at}:00Z`, last_message_flow: flow, unread_count: 0 });
const chat = (a: object, b: object) => ({ wid: '12025550199@c.us', device_id: 'app_a', lines: ['app_a', 'app_b'], line_meta: { app_a: a, app_b: b } });
const decide = (data: object, line: string | null = null, lines = both) => decidePageLine(data as never, lines, line);

describe('the line a chat opens on', () => {
  it('the address\'s line, when the customer has a chat on it', () => {
    expect(decide(chat(meta('10:00', 'in'), meta('12:00', 'in')), 'app_a')).toEqual({ status: 'open', group: 'app_a' });
  });
  it('without one, or with one that is gone, the newest incoming message\'s', () => {
    const data = chat(meta('10:00', 'in'), meta('12:00', 'in'));
    for (const line of [null, 'app_gone']) expect(decide(data, line)).toEqual({ status: 'open', group: 'app_b' });
    expect(decide(chat(meta('10:00', 'out'), meta('12:00', 'in')))).toEqual({ status: 'open', group: 'app_b' });
  });
  it('asks the messages when our own answer is newer than what they are known to have written', () => {
    const asked = decide(chat(meta('13:00', 'out'), meta('12:00', 'in')));
    expect(asked?.status).toBe('ask');
    const rows = asked!.status === 'ask' ? asked!.rows : [];
    expect(answeredPageLine(rows, both, 'app_b')).toBe('app_b');
    expect(answeredPageLine(rows, both, 'app_a')).toBe('app_a');
    expect(answeredPageLine(rows, both, null)).toBe('app_a'); // never wrote: our newest message
    expect(answeredPageLine(rows, both, undefined)).toBe('app_b'); // could not be read: what the list knows
    expect(answeredPageLine(rows, both, 'retired_session')).toBe('app_a'); // the list keeps it under the default line
  });
  it('a customer with one line opens on it, and nothing is asked', () => {
    expect(decide({ device_id: 'app_b', lines: ['app_b'] })).toEqual({ status: 'open', group: 'app_b' });
    expect(decide({ device_id: 'app_b' }, null, [] as never)).toBeNull();
  });
  it('a link from the alert or the bell carries the line they wrote on', () => {
    const data = chat(meta('13:00', 'out'), meta('12:00', 'in'));
    expect(incomingLine(data)).toBe('app_b');
    expect(chatUrl({ id: 'c1', data } as never)).toBe('/model/chats/c1?line=app_b');
    expect(chatUrl({ id: 'c1', data: {} } as never)).toBe('/model/chats/c1');
  });
});

describe('who a chat answers from', () => {
  const of = (line: string | null, devices: object[], devicesLoaded = true) => resolveConversationIdentity({
    recordId: 'c1', chatsModel: { id: 'chats' } as never, waDevicesLive: [], devicesLoaded, waDevices: devices as never, line,
    chatRecords: [{ id: 'c1', data: { wid: '12025550199@c.us', phone: '+12025550199', kind: 'user', device_id: 'app_a' } }] as never,
  });
  it('the line it is open on, not the first one the conversation was seen on', () => {
    expect(of('app_b', [A, B])).toMatchObject({ status: 'ready', deviceId: 'app_b' });
  });
  it('nobody, once that line is off; and nobody before the lines are here', () => {
    expect(of('app_b', [A, { ...B, is_active: false }])).toEqual({ status: 'incomplete', reason: 'line-off' });
    expect(of(null, [], false)).toEqual({ status: 'loading' });
  });
  it('a pop-up over the same customer\'s chat gives the place back when it closes', () => {
    const page = setOpenChatLine('w', 'app_a'), popup = setOpenChatLine('w', 'app_b');
    expect(openChatLine('w')).toBe('app_b');
    popup();
    expect(openChatLine('w')).toBe('app_a');
    page();
    expect(openChatLine('w')).toBeNull();
  });
});

describe('drafts', () => {
  beforeEach(() => kept.clear());
  it('one typed before there was a second line stays with the first line, once', () => {
    saveDraftText('w', 'Typed earlier');
    expect(openDraft({ key: 'w|app_b', from: null }).key).toBe('w|app_b');
    expect(loadDraftText('w|app_b')).toBe('');
    openDraft({ key: 'w|app_a', from: 'w' });
    expect([loadDraftText('w|app_a'), loadDraftText('w')]).toEqual(['Typed earlier', '']);
  });
  it('never replaces one this line already has', () => {
    saveDraftText('w', 'Old');
    saveDraftText('w|app_a', 'Mine');
    openDraft({ key: 'w|app_a', from: 'w' });
    expect([loadDraftText('w|app_a'), loadDraftText('w')]).toEqual(['Mine', 'Old']);
  });
});
