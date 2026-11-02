import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { downloadName, fileAddress, fileNotAvailable, openStoredFile, sha256Hex, variantOf } from './publicFiles';

type Signed = { path: string; ttl: number; options: unknown; bucket: string };

function fakeStorage(fail = false) {
  const calls: Signed[] = [];
  const storage = {
    from: (bucket: string) => ({
      createSignedUrl: async (path: string, ttl: number, options?: unknown) => {
        calls.push({ bucket, path, ttl, options });
        return fail ? { data: null, error: { message: 'boom' } } : { data: { signedUrl: `https://storage.test/${bucket}/${path}` }, error: null };
      },
    }),
  };
  return { storage: storage as never, calls };
}

describe('files for people with no account', () => {
  it('gives the page an address on our own route, never a storage address', () => {
    expect(fileAddress('/api/broker-portal', 'tok', 'f1', 'thumb')).toBe('/api/broker-portal?t=tok&f=f1&v=thumb');
    expect(fileAddress('/api/tracked-link', 'Ab12', 'f2', 'full')).toBe('/api/tracked-link?t=Ab12&f=f2&v=full');
    expect(variantOf('download')).toBe('download');
    expect(variantOf('cover')).toBe('cover');
    expect(variantOf('evil')).toBe('full');
    expect(variantOf(null)).toBe('full');
  });

  it('hashes the way the database keeps portal links', async () => {
    expect(await sha256Hex('abc')).toBe(createHash('sha256').update('abc').digest('hex'));
  });

  it('opens a file through a one-minute storage address that is never cached', async () => {
    const { storage, calls } = fakeStorage();
    const res = await openStoredFile(storage, { bucket: 'b', path: 'p/x.jpg', kind: 'image' }, 'thumb');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://storage.test/b/p/x.jpg');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(calls[0]!.ttl).toBe(60);
    expect(calls[0]!.options).toEqual({ transform: { width: 640, height: 640, resize: 'contain', quality: 70 } });
    await openStoredFile(storage, { bucket: 'b', path: 'p/x.mp4', kind: 'video' }, 'thumb');
    expect(calls[1]!.options).toBeUndefined();
    await openStoredFile(storage, { bucket: 'b', path: 'p/brochure.pdf', name: 'Project brochure', kind: 'pdf' }, 'download');
    expect(calls[2]!.options).toEqual({ download: 'Project brochure.pdf' });
  });

  it('says so when storage cannot make the address, and answers every refusal the same', async () => {
    const res = await openStoredFile(fakeStorage(true).storage, { bucket: 'b', path: 'p' }, 'full');
    expect(res.status).toBe(502);
    expect(fileNotAvailable().status).toBe(404);
    expect(fileNotAvailable().headers.get('Cache-Control')).toBe('no-store');
  });

  it('names downloads safely', () => {
    expect(downloadName({ bucket: 'b', path: 'a/b/plan.PDF', name: 'Plan A' })).toBe('Plan A.pdf');
    expect(downloadName({ bucket: 'b', path: 'a/b/plan.pdf', name: 'Plan A.pdf' })).toBe('Plan A.pdf');
    expect(downloadName({ bucket: 'b', path: 'a/noext', name: 'x/y:z' })).toBe('x y z');
    expect(downloadName({ bucket: 'b', path: 'a.dir/file', name: null })).toBe('file');
  });
});
