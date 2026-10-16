import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ exists: vi.fn(), upload: vi.fn(), download: vi.fn(), list: vi.fn() }));
vi.mock('../whatsappConnection', async () => {
  const actual = await vi.importActual<typeof import('../whatsappConnection')>('../whatsappConnection');
  return { ...actual, gatewayTransport: () => ({ url: 'https://gateway-fixture.invalid', headers: { 'X-Api-Key': 'fixture-only' } }) };
});
vi.mock('../serviceClient', () => ({
  makeServiceClient: () => ({ storage: { from: () => ({ exists: f.exists, upload: f.upload, download: f.download, list: f.list }) } }),
}));
import { discardPrefetch, downloadFile, prefetchFile } from '../waha';

const file = 'wf_alkhoyool_sales/3EB0AA.jpeg';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
describe('WAHA media download', () => {
  const gateway = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', gateway.mockReset().mockImplementation(async () => new Response('gateway bytes', { headers: { 'content-type': 'image/jpeg' } })));
    f.exists.mockResolvedValue({ data: true, error: null });
    f.upload.mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('prefetches only gateway-hosted files', async () => {
    expect(prefetchFile('wt_waha-outbound/a.jpeg')).toBeUndefined();
    expect(prefetchFile('wm_alkhoyool_sales/a.jpeg')).toBeUndefined();
    await prefetchFile(file);
    expect(gateway).toHaveBeenCalledWith('https://gateway-fixture.invalid/api/files/alkhoyool_sales/3EB0AA.jpeg', { headers: { 'X-Api-Key': 'fixture-only' } });
  });
  it('serves the prefetched response without asking the gateway again', async () => {
    const early = prefetchFile(file);
    const response = await downloadFile(file, 'alkhoyool_sales', early);
    expect(await response.text()).toBe('gateway bytes');
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(gateway).toHaveBeenCalledOnce();
  });
  it('mirrors only a file the bucket does not hold yet', async () => {
    await downloadFile(file);
    await settle();
    expect(f.exists).toHaveBeenCalledWith('whatsapp-media/alkhoyool_sales/3EB0AA.jpeg');
    expect(f.upload).not.toHaveBeenCalled();
    f.exists.mockResolvedValue({ data: false, error: null });
    await downloadFile(file);
    await settle();
    expect(f.upload).toHaveBeenCalledWith('whatsapp-media/alkhoyool_sales/3EB0AA.jpeg', expect.any(Uint8Array), { contentType: 'image/jpeg', upsert: false });
  });
  it('falls back to the mirror when the gateway no longer has the prefetched file', async () => {
    gateway.mockResolvedValue(new Response('gone', { status: 404 }));
    f.download.mockResolvedValue({ data: new Blob(['mirror bytes'], { type: 'image/jpeg' }), error: null });
    const response = await downloadFile(file, 'alkhoyool_sales', prefetchFile(file));
    expect(await response.text()).toBe('mirror bytes');
    expect(f.download).toHaveBeenCalledWith('whatsapp-media/alkhoyool_sales/3EB0AA.jpeg');
  });
  it('releases a prefetched file whose access was refused', async () => {
    const cancel = vi.fn();
    gateway.mockResolvedValue({ body: { cancel } });
    discardPrefetch(prefetchFile(file));
    await settle();
    expect(cancel).toHaveBeenCalledOnce();
    expect(f.upload).not.toHaveBeenCalled();
  });
});
