// Header files up to Meta's own limits (15 Dec 2026): the browser puts the file in the private bucket through a
// one-use signed upload; the server reads it back and checks its kind, its first bytes and its size.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ bytes: new Uint8Array(), removed: [] as string[][], slots: [] as string[] }));
vi.mock('../supabaseServer.js', () => ({
  getServiceSupabase: () => ({
    storage: {
      from: () => ({
        createSignedUploadUrl: async (path: string) => { f.slots.push(path); return { data: { token: 'tok', path }, error: null }; },
        list: async () => ({ data: [{ name: 'old.pdf', created_at: '2026-12-01T00:00:00Z' }, { name: 'new.pdf', created_at: new Date().toISOString() }], error: null }),
        remove: async (paths: string[]) => { f.removed.push(paths); return { error: null }; },
        download: async () => ({ data: new Blob([f.bytes as BlobPart]), error: null }),
      }),
    },
  }),
}));

const { headerUploadSlot, stagedHeaderFile } = await import('./templateMedia');
const MB = 1024 * 1024;
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];
const staged = 'staging/0f8fad5b-d9cb-469f-a165-70867728950e.pdf';

beforeEach(() => { f.bytes = new Uint8Array(); f.removed = []; f.slots = []; });

describe('a place for a header file', () => {
  it("takes each kind up to Meta's own limit: 5 MB pictures, 16 MB video, 100 MB PDF", async () => {
    await expect(headerUploadSlot('application/pdf', 100 * MB)).resolves.toMatchObject({ token: 'tok' });
    await expect(headerUploadSlot('video/mp4', 16 * MB)).resolves.toBeTruthy();
    await expect(headerUploadSlot('image/png', 5 * MB)).resolves.toBeTruthy();
    await expect(headerUploadSlot('image/jpeg', 5 * MB + 1)).rejects.toMatchObject({ status: 400, body: { code: 'TEMPLATE_FILE_TOO_BIG' } });
    await expect(headerUploadSlot('video/mp4', 16 * MB + 1)).rejects.toMatchObject({ status: 400 });
    await expect(headerUploadSlot('application/pdf', 100 * MB + 1)).rejects.toMatchObject({ status: 400 });
    await expect(headerUploadSlot('image/gif', 10)).rejects.toMatchObject({ body: { code: 'TEMPLATE_FILE_INVALID' } });
    expect(f.slots.every((p) => /^staging\/[0-9a-f-]{36}\.(pdf|mp4|png)$/.test(p))).toBe(true);
  });

  it('drops staged files left over a day', async () => {
    await headerUploadSlot('application/pdf', 10);
    expect(f.removed).toEqual([['staging/old.pdf']]);
  });
});

describe('a staged header file', () => {
  it('is read back when its first bytes match its kind', async () => {
    f.bytes = new Uint8Array([...PDF, 1, 2, 3]);
    await expect(stagedHeaderFile({ path: staged, name: 'Brochure (Malqa).pdf' })).resolves.toMatchObject({ type: 'application/pdf', staged, name: 'Brochure (Malqa).pdf' });
  });

  it('is refused when it is not what its name says, or the path is not a staging one', async () => {
    f.bytes = new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0]);
    await expect(stagedHeaderFile({ path: staged })).rejects.toMatchObject({ body: { code: 'TEMPLATE_FILE_INVALID' } });
    await expect(stagedHeaderFile({ path: '1234567890123/header.pdf' })).rejects.toMatchObject({ status: 400 });
    await expect(stagedHeaderFile({ path: 'staging/../x.pdf' })).rejects.toMatchObject({ status: 400 });
    await expect(stagedHeaderFile(null)).resolves.toBeNull();
  });
});
