// Templates (15 Dec 2026): editing sends the template back to Meta's review, a header file goes up as Meta's sample
// and is kept for sending, and a send fills the header, the link endings and the offer code from the kept parts.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  upserts: [] as Array<Record<string, unknown>>,
  kept: [] as string[],
  dropped: [] as string[],
  calls: [] as Array<{ url: string; method: string; body: unknown }>,
}));

function builder() {
  const b: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'in', 'delete', 'lt', 'limit', 'order']) b[name] = () => b;
  b.maybeSingle = async () => ({ data: f.row, error: null });
  b.upsert = async (row: Record<string, unknown>) => { f.upserts.push(row); return { error: null }; };
  return b;
}
vi.mock('../supabaseServer.js', () => ({ getServiceSupabase: () => ({ from: () => builder() }) }));
vi.mock('./lines.js', () => ({ cloudLines: async () => [{ open: true, wabaId: '102290129340398', phoneNumberId: '106540352242922', session: 'app_official_a' }] }));
vi.mock('./token.js', () => ({ tokenForLine: async () => 'line-token' }));
vi.mock('./templateMedia.js', () => ({
  keepHeaderFile: async (id: string) => { f.kept.push(id); return `${id}/header.jpg`; },
  readHeaderFile: async () => ({ type: 'image/jpeg', bytes: new Uint8Array([7]) }),
  dropHeaderFiles: async (paths: string[]) => { f.dropped.push(...paths); },
  headerFileLink: async (path: string) => `https://files.example/${path}?token=t`,
}));

const { createTemplate, editTemplate } = await import('./templates');
const { sendCloudTemplate } = await import('./send');

beforeEach(() => {
  vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001');
  vi.stubEnv('VITE_WA_CLOUD_APP_ID', '123456789012');
  f.row = null; f.upserts = []; f.kept = []; f.dropped = []; f.calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    f.calls.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    if (url.includes('/uploads?')) return Response.json({ id: 'upload:MTphdHRhY2htZW50' });
    if (url.includes('/upload:')) return Response.json({ h: '4::aW1hZ2U=' });
    if (url.includes('/message_templates')) return Response.json({ id: '1234567890123', status: 'PENDING', category: 'MARKETING' });
    if (url.endsWith('/messages')) return Response.json({ messages: [{ id: 'wamid.1' }] });
    return Response.json({ success: true });
  }));
});

const imageOffer = [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hello {{1}}', example: { body_text: [['Sara']] } },
  { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'See it', url: 'https://example.com/u/{{1}}', example: ['https://example.com/u/a-1'] }] }];
const file = { type: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) };

describe('writing a template with a picture header', () => {
  it("uploads the picture as Meta's sample, submits it with the handle and keeps the file for sending", async () => {
    const row = await createTemplate('102290129340398', { name: 'spring_offer', language: 'ar', category: 'MARKETING', components: imageOffer }, 'person-1', undefined, file);
    expect(f.calls.map((c) => c.url.replace(/^https:\/\/graph\.facebook\.com\/v[0-9.]+\//, ''))).toEqual([
      '123456789012/uploads?file_name=sample.jpg&file_length=3&file_type=image%2Fjpeg', 'upload:MTphdHRhY2htZW50', '102290129340398/message_templates']);
    expect((f.calls[2]!.body as { components: Array<{ example?: unknown }> }).components[0]!.example).toEqual({ header_handle: ['4::aW1hZ2U='] });
    expect(f.kept).toEqual(['1234567890123']);
    expect(row.header_file).toBe('1234567890123/header.jpg');
  });

  it('is refused before Meta is asked when the picture is missing', async () => {
    await expect(createTemplate('102290129340398', { name: 'spring_offer', language: 'ar', category: 'MARKETING', components: imageOffer }, 'person-1')).rejects.toMatchObject({ status: 400 });
    expect(f.calls).toEqual([]);
  });
});

describe('editing a template', () => {
  it("sends the kept picture again, keeps an approved one's category and shows it in review at once", async () => {
    f.row = { template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'APPROVED', header_file: '1234567890123/header.jpg' };
    const row = await editTemplate('1234567890123', { category: 'UTILITY', components: imageOffer });
    const edit = f.calls.at(-1)!;
    expect(edit.url).toMatch(/\/1234567890123$/);
    expect(edit.body).toMatchObject({ components: [{ type: 'HEADER', example: { header_handle: ['4::aW1hZ2U='] } }, expect.anything(), expect.anything()] });
    expect(edit.body).not.toHaveProperty('category');
    expect(row).toMatchObject({ status: 'PENDING', category: 'MARKETING', header_file: '1234567890123/header.jpg' });
    expect(f.dropped).toEqual([]);
  });

  it('is refused while Meta is still reviewing it', async () => {
    f.row = { template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'PENDING', header_file: null };
    await expect(editTemplate('1234567890123', { components: imageOffer })).rejects.toMatchObject({ status: 409 });
    expect(f.calls).toEqual([]);
  });

  it('drops the kept file when the header is no longer a file', async () => {
    f.row = { template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'REJECTED', header_file: '1234567890123/header.jpg' };
    const row = await editTemplate('1234567890123', { components: [{ type: 'BODY', text: 'Hello' }] });
    expect(row.header_file).toBeNull();
    expect(f.dropped).toEqual(['1234567890123/header.jpg']);
  });
});

describe('sending a template with a picture header and a link ending', () => {
  it('fills the kept picture, the body and the ending', async () => {
    f.row = { components: imageOffer, header_file: '1234567890123/header.jpg' };
    const line = { open: true, active: true, wabaId: '102290129340398', phoneNumberId: '106540352242922', session: 'app_official_a' } as never;
    await sendCloudTemplate(line, '966500000001', { name: 'spring_offer', language: 'ar', bodyParams: ['Sara', 'a-12'] }, null, 'line-token').catch(() => undefined);
    const sent = f.calls.find((c) => c.url.endsWith('/messages'));
    expect((sent?.body as { template: { components: unknown[] } }).template.components).toEqual([
      { type: 'header', parameters: [{ type: 'image', image: { link: 'https://files.example/1234567890123/header.jpg?token=t' } }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Sara' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'a-12' }] },
    ]);
  });
});
