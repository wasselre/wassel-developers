import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], sendStatus: 201 }));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  withAuth: (_req: Request, handler: (user: unknown) => Promise<Response>) => handler({ userId: 'synthetic-rep' }),
  jsonOk: (body: unknown) => Response.json(body),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return {
    ...actual,
    assertSendingEnabled: () => {},
    gatewayTransport: () => ({ url: 'https://gateway-fixture.invalid', headers: { 'X-Api-Key': 'fixture-only' } }),
  };
});
vi.mock('../serviceClient', () => ({
  makeServiceClient: () => ({
    rpc: async () => ({ data: false, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_active: true }, error: null }) }) }) }),
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage-fixture.invalid/object/sign/wassel-files/${path}?token=fixture` }, error: null }),
        upload: async () => ({ error: null }),
      }),
    },
  }),
}));
// The row the send path records in chat_messages.
vi.mock('../supabaseServer', () => ({
  getServiceSupabase: () => ({ from: () => ({ upsert: (row: Record<string, unknown>) => {
    f.rows.push(row);
    return { select: async () => ({ data: [{ id: row.id }], error: null }) };
  } }) }),
}));
vi.mock('../whatsappSendAuth', async () => {
  const actual = await vi.importActual<typeof import('../whatsappSendAuth')>('../whatsappSendAuth');
  return {
    ...actual,
    authorizeWhatsappSend: async () => ({ ok: true, chatWid: '966500000001@c.us', clientId: null, conversationId: null }),
    findPriorSendByReference: async () => null,
    logSendAttempt: async () => {},
  };
});
import handler from '../../haberchat/messages';

// What the composer's upload returns: the bytes stored as `<uuid>.<ext>`, the name kept apart.
const upload = 'wt_waha-outbound/3f2a9c1e-5b7d-4e2a-9c1f-0d8e7a6b5c4d.pdf';
const send = (fields: Record<string, unknown>) => handler(new Request('https://app.example.test/api/haberchat/messages', {
  method: 'POST',
  body: JSON.stringify({ deviceId: 'app_sales', phone: '+966500000001', mediaFileId: upload, reference: 'composer-1', ...fields }),
}));

describe('a document sent from the composer', () => {
  const gateway = vi.fn();
  const sentFile = () => {
    const call = gateway.mock.calls.find(([url]) => String(url).endsWith('/api/sendFile'));
    return JSON.parse(String(call?.[1]?.body)).file as Record<string, unknown>;
  };
  beforeEach(() => {
    f.rows = []; f.sendStatus = 201;
    vi.stubGlobal('fetch', gateway.mockReset().mockImplementation(async (url: string) => String(url).endsWith('/api/sendFile')
      ? Response.json(f.sendStatus < 300 ? { id: 'true_966500000001@c.us_3EB0C1' } : { message: 'gateway down' }, { status: f.sendStatus })
      : new Response('%PDF')));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reaches WhatsApp under the name the rep's file had, and the recorded row keeps it", async () => {
    const response = await send({ mediaFileName: 'عرض سعر · مساكن لافندر.pdf' });
    expect(response.status).toBe(200);
    expect(sentFile().filename).toBe('عرض سعر · مساكن لافندر.pdf');
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0]).toMatchObject({ id: 'true_966500000001@c.us_3EB0C1', reference: 'composer-1', meta: { media_filename: 'عرض سعر · مساكن لافندر.pdf' } });
  });

  it('keeps the name on a failed send, so the retry sends it too', async () => {
    f.sendStatus = 500;
    expect((await send({ mediaFileName: 'قائمة الأسعار.pdf' })).status).toBe(500);
    expect(f.rows[0]).toMatchObject({ id: 'failed:composer-1', ack: 'failed', meta: { media_filename: 'قائمة الأسعار.pdf' } });
  });

  it('without a name goes out as before: meta only says who sent it', async () => {
    await send({});
    expect(sentFile().filename).toBe('3f2a9c1e-5b7d-4e2a-9c1f-0d8e7a6b5c4d.pdf');
    expect(f.rows[0]!.meta).toEqual({ sent_by: 'synthetic-rep' });
  });

  it('never records WhatsApp\'s placeholder as a name', async () => {
    await send({ mediaFileName: 'Untitled' });
    expect(sentFile().filename).toBe('3f2a9c1e-5b7d-4e2a-9c1f-0d8e7a6b5c4d.pdf');
    expect(f.rows[0]!.meta).toEqual({ sent_by: 'synthetic-rep' });
  });
});
