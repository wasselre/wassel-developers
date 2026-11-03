import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({
  log: [] as unknown[][],
  file: null as Record<string, unknown> | null,
  deleteError: null as { code: string; message: string } | null,
  denied: false,
  children: {} as Record<string, string[]>,
  folderFiles: [] as Record<string, unknown>[],
}));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../auth', () => ({
  AuthError: class extends Error { constructor(public status: number, message: string) { super(message); } },
  withAuth: async (_req: Request, handler: (user: unknown) => Promise<Response>) => {
    try { return await handler({ email: 'person@example.invalid' }); } catch (error) {
      return Response.json({ error: (error as Error).message }, { status: (error as { status: number }).status });
    }
  },
  jsonOk: (body: unknown) => Response.json(body),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../files', async () => {
  const actual = await vi.importActual<typeof import('../files')>('../files');
  const { AuthError } = await import('../auth');
  const refuse = async () => { if (f.denied) throw new AuthError(403, 'not allowed'); };
  const svc = {
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: () => ({ maybeSingle: async () => ({ data: table === 'folders' ? { id: 'root', name: 'Root' } : f.file, error: null }) }),
        in: async (column: string, ids: string[]) => {
          if (table === 'folders') return { data: ids.flatMap((id) => (f.children[id] ?? []).map((child) => ({ id: child }))), error: null };
          f.log.push(['list', columns, column]);
          return { data: f.folderFiles, error: null };
        },
      }),
      delete: () => {
        const run = async (ids: unknown) => {
          f.log.push(['delete', table, ids]);
          return { error: f.deleteError };
        };
        return { eq: (_column: string, id: string) => run(id), in: (_column: string, ids: string[]) => run(ids) };
      },
    }),
    storage: { from: (bucket: string) => ({ remove: async (paths: string[]) => { f.log.push(['remove', bucket, paths]); return { error: null }; } }) },
  };
  return {
    ...actual,
    getJwtClient: () => ({}),
    getServiceClient: () => svc,
    assertCanAccessFile: refuse,
    assertCanAccessFolder: refuse,
    logFileActivityServer: async (entry: { event_type: string }) => { f.log.push(['logged', entry.event_type]); },
  };
});
import deleteFile from '../../files/delete';
import deleteFolder from '../../files/delete-folder';

const post = (handler: (req: Request) => Promise<Response>, body: unknown) =>
  handler(new Request('https://app.example.test/api/files', { method: 'POST', body: JSON.stringify(body) }));
const FILE = { id: 'f1', storage_bucket: 'wassel-files', storage_path: 'u/f1.pdf', preview_storage_path: 'u/f1.preview.pdf', original_name: 'Plan.pdf' };

beforeEach(() => {
  f.log = []; f.file = FILE; f.deleteError = null; f.denied = false; f.children = {}; f.folderFiles = [];
});

describe('deleting a file', () => {
  it('removes the row first, then the object and its preview, and records it', async () => {
    const res = await post(deleteFile, { fileId: 'f1' });
    expect(res.status).toBe(200);
    expect(f.log).toEqual([
      ['delete', 'files', 'f1'],
      ['remove', 'wassel-files', ['u/f1.pdf', 'u/f1.preview.pdf']],
      ['logged', 'delete'],
    ]);
  });

  it('touches nothing for someone the file rule refuses', async () => {
    f.denied = true;
    const res = await post(deleteFile, { fileId: 'f1' });
    expect(res.status).toBe(403);
    expect(f.log).toEqual([]);
  });

  it.each(['P0001', '23503'])('keeps the object when the database refuses the row (%s), and says so plainly', async (code) => {
    f.deleteError = { code, message: 'Issued inventory PDF objects cannot be replaced or deleted' };
    const res = await post(deleteFile, { fileId: 'f1' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('cannot be deleted');
    expect(f.log).toEqual([['delete', 'files', 'f1']]);
  });

  it('has no object to remove for an in-app document', async () => {
    f.file = { ...FILE, storage_path: 'doc:f1', preview_storage_path: null };
    await post(deleteFile, { fileId: 'f1' });
    expect(f.log.some(([step]) => step === 'remove')).toBe(false);
  });

  it('answers 404 for a file that is gone', async () => {
    f.file = null;
    expect((await post(deleteFile, { fileId: 'f1' })).status).toBe(404);
  });
});

describe('deleting a folder', () => {
  beforeEach(() => {
    f.children = { root: ['child'], child: ['grandchild'] };
    f.folderFiles = [FILE, { ...FILE, id: 'f2', storage_path: 'doc:f2', preview_storage_path: null }];
  });

  it('removes every file, the objects, then the folders deepest first', async () => {
    const res = await post(deleteFolder, { folderId: 'root' });
    expect(await res.json()).toEqual({ ok: true, folders_deleted: 3, files_deleted: 2 });
    expect(f.log.slice(1)).toEqual([
      ['delete', 'files', ['f1', 'f2']],
      ['remove', 'wassel-files', ['u/f1.pdf', 'u/f1.preview.pdf']],
      ['delete', 'folders', ['grandchild']],
      ['delete', 'folders', ['child']],
      ['delete', 'folders', ['root']],
      ['logged', 'folder_delete'],
    ]);
  });

  it('keeps the whole folder when one file inside is protected', async () => {
    f.deleteError = { code: 'P0001', message: 'Issued inventory PDF objects cannot be replaced or deleted' };
    const res = await post(deleteFolder, { folderId: 'root' });
    expect(res.status).toBe(409);
    expect(f.log.filter(([step]) => step === 'remove')).toEqual([]);
    expect(f.log.filter(([step, table]) => step === 'delete' && table === 'folders')).toEqual([]);
  });
});
