/** A send on a dead line: the gateway module, the send endpoint and what each records. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  send: vi.fn(),
  status: vi.fn(),
  rpc: vi.fn(),
  record: vi.fn(async () => undefined),
  log: vi.fn(async () => undefined),
  authorize: vi.fn(),
  cloudLine: vi.fn(),
  cloudSend: vi.fn(),
  sendingOn: vi.fn(),
  lineRow: vi.fn((): object | null => ({ is_active: true })),
}));
vi.mock('../waha', () => {
  class WahaError extends Error { constructor(public status: number, message: string, public body?: unknown) { super(message); } }
  return { sendMessage: f.send, getSessionStatus: f.status, WahaError };
});
vi.mock('../whatsappCloud/lines', () => ({ cloudLineForSend: f.cloudLine }));
vi.mock('../whatsappCloud/send', () => ({ sendOnCloudLine: f.cloudSend }));
vi.mock('../whatsappConnection', () => ({ assertSendingEnabled: f.sendingOn }));
vi.mock('../serviceClient', () => ({
  makeServiceClient: () => ({
    rpc: f.rpc,
    from: () => { const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: f.lineRow(), error: null }) }; return chain; },
  }),
}));
vi.mock('../auth', () => ({
  withAuth: (_req: Request, run: (user: { userId: string }) => Promise<Response>) => run({ userId: 'synthetic-user' }),
  jsonOk: (body: unknown) => Response.json(body),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../whatsappSendAuth', () => ({ authorizeWhatsappSend: f.authorize, recordOutboundMessage: f.record, logSendAttempt: f.log, findPriorSendByReference: async () => null }));

import { readLine, sendAnswerOnLine, sendMessage, sendOnLine, WhatsAppLineDownError } from '../whatsappGateway';
import { refusedLineStatus } from '../whatsappLine';
import { HaberchatError } from '../whatsappTypes';
import { WahaError } from '../waha';
import handler from '../../haberchat/messages';

const LINE = { session_name: 'app_sales', label_ar: 'خط المبيعات', label_en: 'Sales line', status: 'STOPPED', down_since: '2026-11-01T08:00:00.000Z', needs_relink: false };
const input = { deviceId: 'app_sales', phone: '+966500000001', body: 'Hello', reference: 'ref-1' };
const state = (down: typeof LINE | null) => f.rpc.mockImplementation(async (name: string) => ({
  data: name === 'app_whatsapp_line_down_state' ? down : name === 'app_wa_agent_block' ? null : true,
  error: null,
}));
const observed = () => f.rpc.mock.calls.filter(([name]) => name === 'app_whatsapp_line_observe').map(([, args]) => args as { p_status: string; p_source: string });
const refused = (status: string) => new WahaError(422, `WAHA POST /api/sendText failed: 422 {"status":"${status}"}`, { error: 'Session status is not as expected', session: 'app_sales', status, expected: ['WORKING'] });
const post = (body: Record<string, unknown>) => handler(new Request('https://app.invalid/api/haberchat/messages', { method: 'POST', body: JSON.stringify({ ...input, ...body }) }));

beforeEach(() => {
  vi.clearAllMocks();
  f.lineRow.mockReset().mockReturnValue({ is_active: true });
  state(null);
  f.cloudLine.mockResolvedValue(null);
  f.cloudSend.mockResolvedValue({ wid: 'wamid.sent', status: 'sent', reference: 'ref-1' });
  f.send.mockResolvedValue({ wid: 'wid-1', status: 'sent', reference: 'ref-1' });
  f.status.mockResolvedValue({ name: 'app_sales', status: 'WORKING', me: null, activityTs: null });
  f.authorize.mockResolvedValue({ ok: true, chatWid: '966500000001@c.us', clientId: null, conversationId: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('an answer the customer asked for (a stop\'s confirmation)', () => {
  const answer = { deviceId: 'app_sales', phone: '12025550123@c.us', body: 'Stopped', reference: 'optout:m1' };
  it('goes on exactly that line, whoever has the chat', async () => {
    await sendAnswerOnLine(answer);
    expect(f.send).toHaveBeenCalledWith(answer);
    expect(f.rpc.mock.calls.map(([name]) => name)).not.toContain('app_wa_agent_block');
  });
  it('is not sent on a line that is not linked', async () => {
    state(LINE);
    f.status.mockResolvedValue({ name: 'app_sales', status: 'SCAN_QR_CODE', me: null, activityTs: null });
    await expect(sendAnswerOnLine(answer)).rejects.toBeInstanceOf(WhatsAppLineDownError);
    expect(f.send).not.toHaveBeenCalled();
  });
  it('is not sent while sending is off for the company, nor to a group', async () => {
    f.sendingOn.mockImplementationOnce(() => { throw new Error('WhatsApp sending has not been activated.'); });
    await expect(sendAnswerOnLine(answer)).rejects.toThrow(/not been activated/);
    await expect(sendAnswerOnLine({ ...answer, phone: '1@g.us' })).rejects.toThrow(/direct client/);
    expect(f.send).not.toHaveBeenCalled();
  });
});

describe('what a refusal from the gateway means', () => {
  it('reads a dead line from the status WAHA names', () => {
    expect(refusedLineStatus(422, { status: 'STOPPED' }, '')).toBe('STOPPED');
    expect(refusedLineStatus(422, { status: 'scan_qr_code' }, '')).toBe('SCAN_QR_CODE');
    expect(refusedLineStatus(422, null, 'Session status is not as expected')).toBe('UNKNOWN');
    expect(refusedLineStatus(422, null, 'Session "x" does not exist')).toBe('NOT_FOUND');
  });
  it('leaves a bad message alone', () => {
    expect(refusedLineStatus(422, { status: 'WORKING' }, '')).toBeNull();
    expect(refusedLineStatus(422, null, 'chatId is not valid')).toBeNull();
    expect(refusedLineStatus(500, { status: 'STOPPED' }, '')).toBeNull();
  });
});

describe('a person\'s send', () => {
  it('goes straight out on a line that is up, without asking the gateway', async () => {
    await expect(sendMessage(input)).resolves.toMatchObject({ wid: 'wid-1' });
    expect(f.status).not.toHaveBeenCalled();
  });
  it('is refused on a dead line, naming the line, and nothing reaches the gateway', async () => {
    state(LINE);
    f.status.mockResolvedValue({ name: 'app_sales', status: 'SCAN_QR_CODE', me: null, activityTs: null });
    const err = await sendMessage(input).catch((e: unknown) => e) as WhatsAppLineDownError;
    expect(err).toBeInstanceOf(WhatsAppLineDownError);
    expect(err.status).toBe(409);
    expect(err.line).toMatchObject({ label_ar: 'خط المبيعات', status: 'SCAN_QR_CODE', needs_relink: true });
    expect(f.send).not.toHaveBeenCalled();
  });
  it('goes out when the stored state is behind the gateway, and heals the state', async () => {
    state(LINE);
    await expect(sendMessage(input)).resolves.toMatchObject({ wid: 'wid-1' });
    expect(observed()).toEqual([expect.objectContaining({ p_status: 'WORKING', p_source: 'send' })]);
  });
  it('is not stopped by a state read that fails', async () => {
    f.rpc.mockRejectedValue(new Error('database down'));
    await expect(sendMessage(input)).resolves.toMatchObject({ wid: 'wid-1' });
  });
  it('turns a refusal from the gateway into the same error, and reports it', async () => {
    f.send.mockRejectedValue(refused('STOPPED'));
    await expect(sendMessage(input)).rejects.toBeInstanceOf(WhatsAppLineDownError);
    expect(observed()).toEqual([expect.objectContaining({ p_status: 'STOPPED', p_source: 'send' })]);
  });
  it('asks the gateway once more when the send got no answer', async () => {
    f.send.mockRejectedValue(new TypeError('fetch failed'));
    f.status.mockRejectedValue(new TypeError('fetch failed'));
    const err = await sendMessage(input).catch((e: unknown) => e) as WhatsAppLineDownError;
    expect(err).toBeInstanceOf(WhatsAppLineDownError);
    expect(err.line.status).toBe('UNREACHABLE');
    expect(observed()).toEqual([expect.objectContaining({ p_status: 'UNREACHABLE' })]);
  });
  it('keeps the original error when the line turns out to be up', async () => {
    f.send.mockRejectedValue(new TypeError('fetch failed'));
    await expect(sendMessage(input)).rejects.toThrow('fetch failed');
    expect(observed()).toEqual([expect.objectContaining({ p_status: 'WORKING' })]);
  });
  it('a bad message stays a bad message', async () => {
    f.send.mockRejectedValue(new WahaError(422, 'chatId is not valid', {}));
    await expect(sendMessage(input)).rejects.not.toBeInstanceOf(WhatsAppLineDownError);
    expect(observed()).toEqual([]);
  });
});

describe('asking the gateway about a line', () => {
  it('a passing network fault does not become an outage: the second read answers', async () => {
    f.status.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(readLine('app_sales', 'delivery', 2)).resolves.toMatchObject({ status: 'WORKING' });
    expect(observed()).toEqual([expect.objectContaining({ p_status: 'WORKING', p_source: 'delivery' })]);
  });
  it('two failures in a row are UNREACHABLE, reported once', async () => {
    f.status.mockRejectedValue(new TypeError('fetch failed'));
    await expect(readLine('app_sales', 'delivery', 2)).resolves.toMatchObject({ status: 'UNREACHABLE', me: null });
    expect(f.status).toHaveBeenCalledTimes(2);
    expect(observed()).toEqual([expect.objectContaining({ p_status: 'UNREACHABLE' })]);
  });
  it('a 404 is an answer, so it is not asked twice', async () => {
    f.status.mockRejectedValue(new WahaError(404, 'Session not found'));
    await expect(readLine('app_sales', 'delivery', 2)).resolves.toMatchObject({ status: 'NOT_FOUND' });
    expect(f.status).toHaveBeenCalledOnce();
  });
});

describe('an automated send', () => {
  it('becomes a line-down only on an explicit refusal', async () => {
    f.send.mockRejectedValue(refused('STOPPED'));
    await expect(sendOnLine(input)).rejects.toBeInstanceOf(WhatsAppLineDownError);
  });
  it('never treats no answer as a line-down: the message may have gone', async () => {
    f.send.mockRejectedValue(new TypeError('fetch failed'));
    await expect(sendOnLine(input)).rejects.toThrow('fetch failed');
    expect(f.status).not.toHaveBeenCalled();
  });
  it('returns the database wait reason before any provider call', async () => {
    f.rpc.mockImplementation(async (name: string) => ({ data: name === 'app_wa_agent_block' ? 'new_contact_cap' : null, error: null }));
    await expect(sendOnLine(input)).resolves.toEqual({ status: 'waiting', reason: 'new_contact_cap', wid: null, reference: null });
    expect(f.rpc).toHaveBeenCalledWith('app_wa_agent_block', { p_session: 'app_sales', p_chat: '966500000001@c.us', p_delivery: false, p_handoff: false });
    expect(f.cloudLine).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it("asks as a delivery, and says when the send is a handover's own acknowledgement", async () => {
    f.rpc.mockImplementation(async (name: string) => ({ data: name === 'app_wa_agent_block' ? 'human' : null, error: null }));
    await expect(sendOnLine({ ...input, delivery: true, handoff: false })).resolves.toMatchObject({ status: 'waiting', reason: 'human' });
    expect(f.rpc).toHaveBeenCalledWith('app_wa_agent_block', { p_session: 'app_sales', p_chat: '966500000001@c.us', p_delivery: true, p_handoff: false });
    f.rpc.mockClear();
    await sendOnLine({ ...input, delivery: true, handoff: true }).catch(() => null);
    expect(f.rpc).toHaveBeenCalledWith('app_wa_agent_block', { p_session: 'app_sales', p_chat: '966500000001@c.us', p_delivery: true, p_handoff: true });
  });
  it('fails closed when the blocking check cannot be read', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
    await expect(sendOnLine(input)).rejects.toThrow('app_wa_agent_block failed');
    expect(f.send).not.toHaveBeenCalled();
  });
  it('chooses Meta for an official line after the same check', async () => {
    const line = { session: 'app_official', phoneNumberId: 'number-1' };
    f.cloudLine.mockResolvedValue(line);
    await expect(sendOnLine({ ...input, deviceId: 'app_official' })).resolves.toMatchObject({ wid: 'wamid.sent' });
    expect(f.cloudSend).toHaveBeenCalledWith(line, expect.objectContaining({ deviceId: 'app_official' }));
    expect(f.send).not.toHaveBeenCalled();
  });
  it('on an official line Meta refuses as broken is a line-down: it never left, and WAHA is never asked', async () => {
    f.cloudLine.mockResolvedValue({ session: 'app_official', phoneNumberId: 'number-1' });
    f.cloudSend.mockRejectedValue(new HaberchatError(503, 'The official line cannot send until it is fixed: token expired', { code: 'LINE_REFUSED', meta_code: 190, retryable: false }));
    const err = await sendOnLine({ ...input, deviceId: 'app_official' }).catch((e: unknown) => e) as WhatsAppLineDownError;
    expect(err).toBeInstanceOf(WhatsAppLineDownError);
    expect(err.line).toMatchObject({ session_name: 'app_official', status: 'FAILED' });
    // Meta's refusal already marked the line FAILED (whatsappCloud/send.ts); nothing here reports again.
    expect(observed()).toEqual([]);
    expect(f.status).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it.each([
    ['the 24-hour window closed', 409, 'WINDOW_CLOSED'],
    ['the customer cannot be reached', 422, 'RECIPIENT_UNAVAILABLE'],
    ['Meta did not complete it', 503, 'META_UNAVAILABLE'],
  ])('on an official line leaves any other Meta refusal as it was (%s)', async (_why, status, code) => {
    f.cloudLine.mockResolvedValue({ session: 'app_official', phoneNumberId: 'number-1' });
    f.cloudSend.mockRejectedValue(new HaberchatError(status, 'Meta refused the message', { code, meta_code: null, retryable: false }));
    const err = await sendOnLine({ ...input, deviceId: 'app_official' }).catch((e: unknown) => e) as HaberchatError;
    expect(err).not.toBeInstanceOf(WhatsAppLineDownError);
    expect(err).toMatchObject({ status, body: { code } });
  });
});

describe('the send endpoint', () => {
  const failedBubble = () => (f.record.mock.calls as unknown as Array<[{ outcome: string }]>).filter(([a]) => a.outcome === 'failed');

  it('answers a dead line with a clear code and the line, for the browser to word', async () => {
    state(LINE);
    f.status.mockResolvedValue({ name: 'app_sales', status: 'STOPPED', me: null, activityTs: null });
    const res = await post({});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'LINE_DOWN', line: { label_en: 'Sales line', status: 'STOPPED' } });
  });
  it('leaves a person\'s failed send on the thread, so they can retry it', async () => {
    state(LINE);
    f.status.mockResolvedValue({ name: 'app_sales', status: 'STOPPED', me: null, activityTs: null });
    await post({});
    expect(failedBubble()).toHaveLength(1);
  });
  it('records nothing on the customer\'s thread for a workflow\'s message', async () => {
    state(LINE);
    f.status.mockResolvedValue({ name: 'app_sales', status: 'STOPPED', me: null, activityTs: null });
    const res = await post({ source: 'workflow' });
    expect(res.status).toBe(409);
    expect(f.record).not.toHaveBeenCalled();
    expect(f.log).toHaveBeenCalledWith(expect.objectContaining({ reason: 'line_down' }));
  });
  it('leaves any other failure of a workflow as it was', async () => {
    f.send.mockRejectedValue(new WahaError(500, 'gateway error'));
    await post({ source: 'workflow' });
    expect(failedBubble()).toHaveLength(1);
  });
});

describe('a line the company switched off', () => {
  // The first read is the line's own row, the second the company's active default.
  const off = () => f.lineRow.mockReturnValueOnce({ is_active: false }).mockReturnValue({ device_id: 'app_default' });
  it('refuses what a person sends on it, by name, and sends from no other line', async () => {
    off();
    const response = await post({});
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'LINE_OFF' });
    expect(f.send).not.toHaveBeenCalled();
  });
  it('leaves a workflow, a project send and a retired line id as they were: the default line', async () => {
    off();
    expect((await post({ source: 'workflow' })).status).toBe(200);
    off();
    await sendMessage(input);
    f.lineRow.mockReturnValueOnce(null).mockReturnValue({ device_id: 'app_default' });
    expect((await post({})).status).toBe(200);
    expect(f.send.mock.calls.map(([sent]) => sent.deviceId)).toEqual(['app_default', 'app_default', 'app_default']);
  });
  it('is not asked at all for the assistant or a stop\'s confirmation, which never move', async () => {
    f.lineRow.mockReturnValue({ is_active: false });
    await sendOnLine({ deviceId: 'app_sales', phone: '+12025550101', body: 'Hi', reference: 'r' });
    await sendAnswerOnLine({ deviceId: 'app_sales', phone: '+12025550101', body: 'Stopped', reference: 'r' });
    expect(f.lineRow).not.toHaveBeenCalled();
    expect(f.send).toHaveBeenCalledTimes(2);
  });
});
