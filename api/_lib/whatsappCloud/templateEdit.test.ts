// Templates (15 Dec 2026): editing sends the template back to Meta's review, a header file goes up as Meta's sample
// and is kept for sending, and a send fills the header, the link endings and the offer code from the kept parts.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  upserts: [] as Array<Record<string, unknown>>,
  updates: [] as Array<Record<string, unknown>>,
  kept: [] as string[],
  dropped: [] as string[],
  calls: [] as Array<{ url: string; method: string; body: unknown }>,
  shapes: [] as string[][],
  stored: [] as Array<Record<string, unknown>>,
  listed: [] as Array<Record<string, unknown>>,
  cutOff: 0,
}));

function builder() {
  const b: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'in', 'delete', 'lt', 'limit', 'order']) b[name] = () => b;
  b.maybeSingle = async () => ({ data: f.row, error: null });
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: f.stored, error: null }).then(resolve);
  b.update = (row: Record<string, unknown>) => { f.updates.push(row); return { eq: async () => ({ error: null }) }; };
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

vi.mock('./templateShapeChange.js', () => ({
  templateShapeChanged: async (_waba: string, name: string, language: string, from: string, to: string) => {
    if (from !== to) f.shapes.push([name, language, from, to]);
    return { returned: from === to ? 0 : 1, stopped: 0, flows: 0 };
  },
}));

const { createTemplate, editTemplate, keepTemplateFile, syncTemplates } = await import('./templates');
const { sendCloudTemplate } = await import('./send');

beforeEach(() => {
  vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001');
  vi.stubEnv('VITE_WA_CLOUD_APP_ID', '123456789012');
  f.row = null; f.upserts = []; f.updates = []; f.kept = []; f.dropped = []; f.calls = []; f.shapes = []; f.cutOff = 0; f.stored = []; f.listed = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    f.calls.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
    if (url.includes('/uploads?')) return Response.json({ id: 'upload:MTphdHRhY2htZW50' });
    if (url.includes('/upload:') && (init.method ?? 'GET') === 'GET') return Response.json({ id: 'upload:MTphdHRhY2htZW50', file_offset: 2 });
    if (url.includes('/upload:') && f.cutOff > 0) { f.cutOff -= 1; throw new TypeError('fetch failed'); }
    if (url.includes('/upload:')) return Response.json({ h: '4::aW1hZ2U=' });
    if (url.includes('/message_templates') && (init.method ?? 'GET') === 'GET') return Response.json({ data: f.listed });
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

  it('asks Meta where a cut-off upload stopped and sends the rest from there (Resumable Upload API)', async () => {
    f.cutOff = 1;
    await createTemplate('102290129340398', { name: 'spring_offer', language: 'ar', category: 'MARKETING', components: imageOffer }, 'person-1', undefined, file);
    const uploads = f.calls.filter((c) => c.url.includes('/upload:'));
    expect(uploads.map((c) => c.method)).toEqual(['POST', 'GET', 'POST']);
    expect(Array.from(uploads[2]!.body as Uint8Array)).toEqual([3]);
  });

  it('gives up after two resumes', async () => {
    f.cutOff = 5;
    await expect(createTemplate('102290129340398', { name: 'spring_offer', language: 'ar', category: 'MARKETING', components: imageOffer }, 'person-1', undefined, file)).rejects.toBeTruthy();
    expect(f.calls.filter((c) => c.url.includes('/upload:') && c.method === 'POST')).toHaveLength(3);
  });

  it('is refused before Meta is asked when the picture is missing', async () => {
    await expect(createTemplate('102290129340398', { name: 'spring_offer', language: 'ar', category: 'MARKETING', components: imageOffer }, 'person-1')).rejects.toMatchObject({ status: 400 });
    expect(f.calls).toEqual([]);
  });
});

describe('editing a template', () => {
  it("sends the kept picture again, keeps an approved one's category and shows it in review at once", async () => {
    f.row = { template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'APPROVED', header_file: '1234567890123/header.jpg', components: imageOffer };
    const row = await editTemplate('1234567890123', { category: 'UTILITY', components: imageOffer });
    expect(f.shapes).toEqual([]);
    const edit = f.calls.at(-1)!;
    expect(edit.url).toMatch(/\/1234567890123$/);
    expect(edit.body).toMatchObject({ components: [{ type: 'HEADER', example: { header_handle: ['4::aW1hZ2U='] } }, expect.anything(), expect.anything()] });
    expect(edit.body).not.toHaveProperty('category');
    expect(row).toMatchObject({ status: 'PENDING', category: 'MARKETING', header_file: '1234567890123/header.jpg' });
    expect(f.dropped).toEqual([]);
  });

  it('stops what was filled for the old values when the edit asks for other ones, read from the stored parts', async () => {
    f.row = { template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'APPROVED', header_file: '1234567890123/header.jpg', components: imageOffer };
    const twoValues = [imageOffer[0], { type: 'BODY', text: 'Hello {{1}}, units at {{2}}', example: { body_text: [['Sara', 'Riyadh']] } }];
    const row = await editTemplate('1234567890123', { components: twoValues });
    expect(f.shapes).toEqual([['spring_offer', 'ar', 'b1h0u1c0', 'b2h0u0c0']]);
    expect(row).toMatchObject({ changed: { returned: 1 } });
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

describe('values saved before the template changed shape', () => {
  const line = { open: true, active: true, wabaId: '102290129340398', phoneNumberId: '106540352242922', session: 'app_official_a' } as never;
  it('are refused when they were filled for another shape, even with the same number of values', async () => {
    f.row = { components: imageOffer, header_file: '1234567890123/header.jpg' };
    await expect(sendCloudTemplate(line, '966500000001', { name: 'spring_offer', language: 'ar', bodyParams: ['Sara', 'a-12'], shape: 'b2h0u0c0' }, null, 'line-token'))
      .rejects.toMatchObject({ status: 422, body: { code: 'TEMPLATE_VALUES_CHANGED' } });
    expect(f.calls.some((c) => c.url.endsWith('/messages'))).toBe(false);
  });

  it('go when filled for the same shape, or saved before shapes were recorded', async () => {
    f.row = { components: imageOffer, header_file: '1234567890123/header.jpg' };
    await sendCloudTemplate(line, '966500000001', { name: 'spring_offer', language: 'ar', bodyParams: ['Sara', 'a-12'], shape: 'b1h0u1c0' }, null, 'line-token').catch(() => undefined);
    await sendCloudTemplate(line, '966500000001', { name: 'spring_offer', language: 'ar', bodyParams: ['Sara', 'a-12'], shape: null }, null, 'line-token').catch(() => undefined);
    expect(f.calls.filter((c) => c.url.endsWith('/messages'))).toHaveLength(2);
  });
});

describe('a template made at Meta (review BW-1, BW-4, BW-5)', () => {
  it('keeps its header file here with no call to Meta', async () => {
    f.row = { template_id: '1234567890123', components: imageOffer, header_file: null };
    await expect(keepTemplateFile('1234567890123', file)).resolves.toMatchObject({ header_file: '1234567890123/header.jpg' });
    expect(f.calls).toEqual([]);
    expect(f.updates).toEqual([{ header_file: '1234567890123/header.jpg' }]);
  });

  it('refuses a file of the wrong kind for its header', async () => {
    f.row = { template_id: '1234567890123', components: imageOffer, header_file: null };
    await expect(keepTemplateFile('1234567890123', { type: 'application/pdf', bytes: new Uint8Array([1]) })).rejects.toMatchObject({ status: 400 });
    expect(f.updates).toEqual([]);
  });

  it("a copy takes the original's kept file when none is chosen", async () => {
    f.row = { header_file: '1234567890000/header.jpg' };
    await createTemplate('102290129340398', { name: 'spring_offer_copy', language: 'ar', category: 'MARKETING', components: imageOffer }, 'person-1', undefined, null, '1234567890000');
    expect(f.calls[0]!.url).toContain('file_name=sample.jpg');
  });

  it('refuses an edit that turns a picture header into a video while keeping the picture', async () => {
    f.row = { template_id: '1234567890123', waba_id: '102290129340398', name: 'spring_offer', language: 'ar', category: 'MARKETING', status: 'APPROVED', components: imageOffer, header_file: '1234567890123/header.jpg' };
    const video = [{ type: 'HEADER', format: 'VIDEO' }, ...imageOffer.slice(1)];
    await expect(editTemplate('1234567890123', { components: video })).rejects.toMatchObject({ status: 400 });
    expect(f.calls).toEqual([]);
  });
});

describe('a refresh from Meta (review M2)', () => {
  const twoValues = [{ type: 'BODY', text: 'Hello {{1}}, units at {{2}}', example: { body_text: [['Sara', 'Riyadh']] } }];
  it('counts a change made at Meta as soon as it is seen, also while Meta reviews it, before storing the new form', async () => {
    f.stored = [{ template_id: '1234567890123', status: 'APPROVED', components: imageOffer }];
    f.listed = [{ id: '1234567890123', name: 'spring_offer', language: 'ar', status: 'PENDING', category: 'MARKETING', components: twoValues }];
    await syncTemplates('102290129340398', 'line-token');
    expect(f.shapes).toEqual([['spring_offer', 'ar', 'b1h0u1c0', 'b2h0u0c0']]);
    expect(f.upserts.at(-1)).toEqual(expect.arrayContaining([expect.objectContaining({ parts_shape: 'b2h0u0c0' })]));
  });

  it('keeps the form of an edit made here while Meta still reviews it', async () => {
    f.stored = [{ template_id: '1234567890123', status: 'PENDING', components: twoValues }];
    f.listed = [{ id: '1234567890123', name: 'spring_offer', language: 'ar', status: 'PENDING', category: 'MARKETING', components: imageOffer }];
    await syncTemplates('102290129340398', 'line-token');
    expect(f.shapes).toEqual([]);
    expect(f.upserts.at(-1)).toEqual(expect.arrayContaining([expect.objectContaining({ components: twoValues, parts_shape: 'b2h0u0c0' })]));
  });
});
