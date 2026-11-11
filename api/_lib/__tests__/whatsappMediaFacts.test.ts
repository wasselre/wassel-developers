import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return {
    ...actual,
    assertSendingEnabled: () => {},
    gatewayTransport: () => ({ url: 'https://gateway-fixture.invalid', headers: { 'X-Api-Key': 'fixture-only' } }),
  };
});
vi.mock('../serviceClient', () => ({ makeServiceClient: () => ({ rpc: vi.fn(async () => ({ data: false, error: null })), storage: { from: () => ({ upload: f.upload }) } }) }));
import { outgoingFileName, wahaMediaFacts } from '../whatsappMediaFacts';
import { sendMessage } from '../waha';

// The shape GOWS reported for a brochure we sent on 2026-10-14 (activity_log).
const sentBrochure = {
  media: { url: 'https://gateway-fixture.invalid/api/files/app_sales/3EB0F1.pdf', mimetype: 'application/pdf', filename: 'Untitled' },
  _data: { Message: { documentWithCaptionMessage: { message: { documentMessage: { fileName: 'Untitled', title: 'Untitled', fileLength: '5205732', mimetype: 'application/pdf' } } } } },
};

describe('WhatsApp document names and sizes', () => {
  it('reads the size of a captioned document and treats "Untitled" as no name', () => {
    expect(wahaMediaFacts(sentBrochure)).toEqual({ fileName: null, fileSize: 5_205_732 });
  });

  it('keeps the name a client gave their document', () => {
    expect(wahaMediaFacts({
      media: { url: 'u', mimetype: 'application/pdf', filename: 'عرض سعر.pdf' },
      _data: { Message: { documentMessage: { fileName: 'عرض سعر.pdf', fileLength: 410_000 } } },
    })).toEqual({ fileName: 'عرض سعر.pdf', fileSize: 410_000 });
    // WAHA's own field stands in when the decoded message is missing.
    expect(wahaMediaFacts({ media: { url: 'u', filename: 'contract.docx' } })).toEqual({ fileName: 'contract.docx', fileSize: null });
  });

  it('reads protobuf Long sizes and ignores a document quoted by a text reply', () => {
    expect(wahaMediaFacts({ _data: { Message: { imageMessage: { fileLength: { low: 118_000, high: 0 } } } } }))
      .toEqual({ fileName: null, fileSize: 118_000 });
    expect(wahaMediaFacts({ _data: { Message: { extendedTextMessage: { text: 'هذا؟', contextInfo: { quotedMessage: { documentMessage: { fileName: 'old.pdf', fileLength: 9 } } } } } } }))
      .toEqual({ fileName: null, fileSize: null });
  });

  it('never keeps a path in a name', () => {
    expect(wahaMediaFacts({ media: { url: 'u', filename: '../x/y.pdf' } }).fileName).toBe('.._x_y.pdf');
  });

  it('sends a project file under its own name, with its extension', () => {
    expect(outgoingFileName('مشروع_الواحة_-_الملف_التعريفي', 'application/pdf')).toBe('مشروع_الواحة_-_الملف_التعريفي.pdf');
    expect(outgoingFileName('قائمة الأسعار.PDF', 'application/pdf')).toBe('قائمة الأسعار.PDF');
    expect(outgoingFileName('Untitled', 'application/pdf')).toBeUndefined();
    expect(outgoingFileName(null, 'application/pdf')).toBeUndefined();
  });
});

describe('sending a document', () => {
  const gateway = vi.fn();
  const signedUrl = 'https://storage-fixture.invalid/object/sign/wassel-files/projects/brochure.pdf?token=fixture';
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', gateway.mockReset().mockImplementation(async (url: string) =>
      url.endsWith('/api/sendFile') ? Response.json({ id: 'true_966500000001@c.us_3EB0F2' }) : new Response('%PDF')));
    f.upload.mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('tells WhatsApp the file name, so the client does not receive "Untitled"', async () => {
    await sendMessage({ deviceId: 'app_sales', phone: '+966500000001', mediaFileId: signedUrl, mediaFileName: 'مساكن لافندر · الملف التعريفي' });
    const send = gateway.mock.calls.find(([url]) => String(url).endsWith('/api/sendFile'));
    expect(JSON.parse(String(send?.[1]?.body)).file).toEqual({ url: signedUrl, mimetype: 'application/pdf', filename: 'مساكن لافندر · الملف التعريفي.pdf' });
  });

  it('sends without a name when the file has none', async () => {
    await sendMessage({ deviceId: 'app_sales', phone: '+966500000001', mediaFileId: signedUrl });
    const send = gateway.mock.calls.find(([url]) => String(url).endsWith('/api/sendFile'));
    expect(JSON.parse(String(send?.[1]?.body)).file).toEqual({ url: signedUrl, mimetype: 'application/pdf' });
  });
});
