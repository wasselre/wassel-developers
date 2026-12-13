/**
 * The stop and start words on an official line, through the real afterInbound: what is written to the opt-outs,
 * what the customer is told, and that no flow runs on the same message. The database, the send and the flows are
 * recorded, nothing leaves the test.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ saved: vi.fn(), removed: vi.fn(), send: vi.fn(), record: vi.fn(), flows: vi.fn() }));
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ rpc: async (name: string, args: { p_chat_wid: string }) => {
  if (name === 'app_wa_opt_out_file') { f.saved(args); return { data: { stopped: true, confirm: true }, error: null }; }
  if (name === 'app_wa_opt_back_keyword') { f.removed(args.p_chat_wid); return { data: { back: true, chats: [args.p_chat_wid] }, error: null }; }
  throw new Error(`Unexpected call ${name}`);
} }) }));
vi.mock('../whatsappSendAuth.js', () => ({ recordOutboundMessage: f.record }));
vi.mock('../whatsappGateway.js', () => ({ sendAnswerOnLine: () => { throw new Error('An official line never goes through the gateway'); } }));
vi.mock('./lines.js', () => ({ cloudLineForSend: async (session: string) => ({ session }) }));
vi.mock('./send.js', () => ({ sendOnCloudLine: f.send }));
vi.mock('./flows.js', () => ({ flowsOnInbound: f.flows }));

import { afterInbound } from './automation';

type Line = Parameters<typeof afterInbound>[0];
type Message = Parameters<typeof afterInbound>[1];
const CHAT = 'synthetic-chat@c.us';
const SENT = '2026-12-13T12:00:00.000Z';
const says = (text: string) => afterInbound({ session: 'app_official' } as Line, { type: 'text', text, messageId: 'wamid.TEST', fromPhone: '12025550123', sentAt: SENT } as Message, CHAT);

beforeEach(() => {
  for (const mock of Object.values(f)) mock.mockReset();
  f.send.mockResolvedValue({ wid: 'wamid.REPLY' });
});

const STOPS = ['وقف', 'وقف.', 'وقف؟', 'وقف?', 'وقف!', 'وقف…', 'وقف،', '  وقف  ', 'وقف\n', '«وقف»', 'وَقِف', 'وقّف', 'وَقْفٌ', 'وقـــف', '\u200Fوقف\u200F', 'و\u200Fقف', 'وق\u06E1ف',
  'stop', 'STOP!', 'unsubscribe', 'إيقاف', 'ايقاف', 'إيقاف؟', 'الغاء الاشتراك', 'إلغاء الاشتراك'];
const OTHERS = ['وقف الأرض', 'الأرض وقف', 'عندي وقف', 'وين أوقف السيارة', 'موقف', 'الوقف', 'أوقف', 'اوقف', 'وقف الموعد', 'وقفت عند المشروع', 'و قف', 'وقف 1', 'stop by tomorrow', 'إيقاف الموعد'];

describe('a stop word that is the whole message', () => {
  it.each(STOPS)('«%s» unsubscribes, says how to come back, and starts no flow', async (text) => {
    await says(text);
    expect(f.saved).toHaveBeenCalledWith(expect.objectContaining({ p_chat_wid: CHAT, p_note: text, p_at: SENT }));
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![1].body).toContain('للعودة اكتب: اشتراك');
    expect(f.flows).not.toHaveBeenCalled();
  });
  it.each(OTHERS)('«%s» is an ordinary message: the flows get it', async (text) => {
    await says(text);
    expect(f.saved).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.flows).toHaveBeenCalledWith(expect.objectContaining({ text }));
  });
});

describe('a start word', () => {
  it.each(['start', 'START', 'اشتراك', 'اشتراك.'])('«%s» brings the customer back', async (text) => {
    await says(text);
    expect(f.removed).toHaveBeenCalledWith(CHAT);
    expect(f.saved).not.toHaveBeenCalled();
    expect(f.flows).not.toHaveBeenCalled();
  });
});
