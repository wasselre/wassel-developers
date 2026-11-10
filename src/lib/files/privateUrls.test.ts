import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { privateFileUrl, privateFileUrls } from './privateUrls';

function fixture(metadataError: Error | null = null, storageError: Error | null = null) {
  const sign = vi.fn().mockResolvedValue({ data: storageError ? null : { signedUrl: 'https://own-storage/signed' }, error: storageError });
  const bucket = vi.fn().mockReturnValue({ createSignedUrl: sign });
  const client = { from: vi.fn().mockReturnValue({ select: () => ({ eq: () => ({ single: async () => ({
    data: metadataError ? null : { storage_bucket: 'private', storage_path: 'owner/id.pdf', original_name: 'عقد', mime_type: 'application/pdf' },
    error: metadataError,
  }) }) }) }), storage: { from: bucket } } as unknown as SupabaseClient;
  return { client, sign, bucket };
}

describe('private file signing permissions', () => {
  it('does not attempt storage signing when metadata access is denied', async () => {
    const f = fixture(new Error('Row access denied'));
    await expect(privateFileUrl(f.client, 'hidden')).rejects.toThrow('Row access denied');
    expect(f.bucket).not.toHaveBeenCalled();
  });
  it('does not produce a URL when storage access is denied', async () => {
    const f = fixture(null, new Error('Storage access denied'));
    await expect(privateFileUrl(f.client, 'visible')).rejects.toThrow('Storage access denied');
  });
  it('limits URL lifetime and preserves Arabic download names with extensions', async () => {
    const f = fixture();
    await expect(privateFileUrl(f.client, 'visible', true)).resolves.toMatchObject({ url: 'https://own-storage/signed' });
    expect(f.sign).toHaveBeenCalledWith('owner/id.pdf', 300, { download: 'عقد.pdf' });
  });
});

describe('batch signing for tiles', () => {
  function batch(rows: Array<{ id: string; kind: string; thumb_path: string | null }>) {
    const createSignedUrls = vi.fn(async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://own-storage/${path}`, error: null })), error: null }));
    const client = {
      from: vi.fn().mockReturnValue({ select: () => ({ in: async () => ({
        data: rows.map((r) => ({ ...r, storage_bucket: 'private', storage_path: `${r.id}.bin` })), error: null,
      }) }) }),
      storage: { from: vi.fn().mockReturnValue({ createSignedUrls }) },
    } as unknown as SupabaseClient;
    return client;
  }
  it('uses the poster when there is one and the original only for images', async () => {
    const client = batch([
      { id: 'img', kind: 'image', thumb_path: null },
      { id: 'pdf', kind: 'pdf', thumb_path: null },
      { id: 'vid', kind: 'video', thumb_path: 'vid.jpg' },
    ]);
    const { thumb, full } = await privateFileUrls(client, ['img', 'pdf', 'vid']);
    expect(thumb).toEqual({ img: 'https://own-storage/img.bin', vid: 'https://own-storage/vid.jpg' });
    expect(Object.keys(full).sort()).toEqual(['img', 'pdf', 'vid']);
  });
});
