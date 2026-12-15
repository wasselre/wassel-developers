import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GRAPH_VERSION } from '../../../src/lib/isolation/whatsappCloud';

const registry = vi.hoisted(() => ({ template: vi.fn(async (id: string) => id === '1234567890123') }));
vi.mock('../whatsappCloud/lines.js', () => ({
  cloudNumberApproved: vi.fn(async () => false), cloudAccountApproved: vi.fn(async () => false), cloudTemplateApproved: registry.template,
}));

const { guardMetaMutations } = await import('./transport');
const { permitsWhatsAppCloudLine } = await import('../networkIsolation');

beforeEach(() => {
  vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001');
  vi.stubEnv('APP_ORIGIN', 'https://example.invalid');
  vi.stubEnv('VITE_WA_CLOUD_APP_ID', '123456789012');
});

describe("a template's edit and its header sample (templates, 15 Dec 2026)", () => {
  const sent = vi.fn(async () => new Response('{}'));
  const guarded = guardMetaMutations(sent as unknown as typeof fetch);
  const graph = (path: string) => `https://graph.facebook.com/${GRAPH_VERSION}/${path}`;

  it("edits only a template synced from this company's open line, at both guards", async () => {
    await guarded(graph('1234567890123'), { method: 'POST', body: '{}' });
    expect(sent).toHaveBeenCalledTimes(1);
    await expect(guarded(graph('9999999999999'), { method: 'POST', body: '{}' })).rejects.toThrow();
    expect(await permitsWhatsAppCloudLine(new URL(graph('1234567890123')), 'POST', async () => false, async () => false, registry.template)).toBe(true);
    // A phone number's or an account's own address is not a template: the registry refuses it.
    expect(await permitsWhatsAppCloudLine(new URL(graph('106540352242922')), 'POST', async () => true, async () => true, registry.template)).toBe(false);
    expect(await permitsWhatsAppCloudLine(new URL(`${graph('1234567890123')}?fields=x`), 'POST', async () => true, async () => true, registry.template)).toBe(false);
  });

  it("uploads a header sample to this deployment's own app, in the four kinds Meta takes", async () => {
    sent.mockClear();
    for (const [name, type] of [['sample.jpg', 'image/jpeg'], ['sample.png', 'image/png'], ['sample.mp4', 'video/mp4'], ['sample.pdf', 'application/pdf']]) {
      await guarded(graph(`123456789012/uploads?file_name=${name}&file_length=10&file_type=${encodeURIComponent(type!)}`), { method: 'POST' });
    }
    expect(sent).toHaveBeenCalledTimes(4);
    await expect(guarded(graph('123456789012/uploads?file_name=sample.exe&file_length=10&file_type=application%2Foctet-stream'), { method: 'POST' })).rejects.toThrow();
    await expect(guarded(graph('123456789012/uploads?file_name=sample.mp4&file_length=10&file_type=image%2Fjpeg'), { method: 'POST' })).rejects.toThrow();
  });
});
