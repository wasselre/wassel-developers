import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

// Deferred answers: each call returns a promise the test settles when it chooses.
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const lists: Array<{ fileId: string; answer: Deferred<unknown[]> }> = [];
const grants: Array<{ fileId: string; userId: string; answer: Deferred<void> }> = [];

vi.mock('@/lib/files/client', () => ({
  listFilePermissions: (fileId: string) => { const answer = deferred<unknown[]>(); lists.push({ fileId, answer }); return answer.promise; },
  listFolderPermissions: () => Promise.resolve([]),
  grantFilePermission: ({ fileId, userId }: { fileId: string; userId: string }) => { const answer = deferred<void>(); grants.push({ fileId, userId, answer }); return answer.promise; },
  grantFolderPermission: () => Promise.resolve(),
  revokeFilePermission: () => Promise.resolve(),
  revokeFolderPermission: () => Promise.resolve(),
}));
const USERS = [
  { id: 'u-a', name_ar: 'TEST أ', name_en: 'TEST A', email: 'a@example.test', is_active: true },
  { id: 'u-b', name_ar: 'TEST ب', name_en: 'TEST B', email: 'b@example.test', is_active: true },
];
vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: unknown) => unknown) => selector({ language: 'en', users: USERS, currentUserId: 'me', authUid: 'me' }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key) }) }));
// The dialog frame itself is the standard Overlay (tested on its own); here it simply draws its content.
vi.mock('@/components/ui/standard/Overlay', () => ({
  Overlay: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) => (open ? <section data-title={title}>{children}</section> : null),
}));

import PermissionsPanel from './PermissionsPanel';

const file = (id: string, name: string) => ({ kind: 'file' as const, row: { id, original_name: name, uploaded_by_user_id: 'owner' } as never });
const FILE_1 = file('file-1', 'TEST one.pdf');
const FILE_2 = file('file-2', 'TEST two.pdf');
const grantRow = (fileId: string, userId: string) => ({ id: `${fileId}-${userId}`, file_id: fileId, user_id: userId, role: 'viewer', created_at: '2026-11-18T00:00:00Z' });

let renderer: ReactTestRenderer | null = null;
const text = () => JSON.stringify(renderer!.toJSON());
type Node = ReactTestRenderer['root'];
const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map((child) => textOf(child as Node | string)).join(''));
/** The rows of people who have access (not the choices offered to add someone). */
const grantRows = () => renderer!.root.findAll((node) => node.type === 'li').map((li) => textOf(li));
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  lists.length = 0; grants.length = 0;
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) });
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

describe('PermissionsPanel keeps each answer with its own file (DS4-ASYNC-2)', () => {
  it("drops a slow list for the previous file instead of showing its rows on the new one", async () => {
    await act(async () => { renderer = create(<PermissionsPanel target={FILE_1} open onClose={() => undefined} />); });
    await act(async () => { renderer!.update(<PermissionsPanel target={FILE_2} open onClose={() => undefined} />); });
    expect(lists.map((l) => l.fileId)).toEqual(['file-1', 'file-2']);
    await act(async () => { lists[1]!.answer.resolve([grantRow('file-2', 'u-b')]); });
    await act(async () => { lists[0]!.answer.resolve([grantRow('file-1', 'u-a')]); });
    await flush();
    expect(grantRows().join('|')).toContain('TEST B');
    expect(grantRows().join('|')).not.toContain('TEST A'); // file-1's grant never appears under file-2
  });

  it('drops a slow failure for the previous file, so no old retry can act under the new title', async () => {
    await act(async () => { renderer = create(<PermissionsPanel target={FILE_1} open onClose={() => undefined} />); });
    await act(async () => { renderer!.update(<PermissionsPanel target={FILE_2} open onClose={() => undefined} />); });
    await act(async () => { lists[1]!.answer.resolve([]); });
    await act(async () => { lists[0]!.answer.reject(new Error('TEST old list failed')); });
    await flush();
    expect(renderer!.root.findAll((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(text()).not.toContain('TEST old list failed');
  });

  it('drops a refused grant that answers after the panel was closed and reopened on another file', async () => {
    await act(async () => { renderer = create(<PermissionsPanel target={FILE_1} open onClose={() => undefined} />); });
    await act(async () => { lists[0]!.answer.resolve([]); });
    // Choose TEST A and grant on file-1, then close and open file-2 before the server answers.
    await act(async () => { renderer!.root.findAll((n) => n.type === 'button' && n.props.role === 'radio' && textOf(n).includes('TEST A'))[0]!.props.onClick(); });
    const add = renderer!.root.findAll((n) => n.type === 'button' && textOf(n).includes('files.permissions.add_user'))[0]!;
    await act(async () => { add.props.onClick(); });
    expect(grants.map((g) => [g.fileId, g.userId])).toEqual([['file-1', 'u-a']]);
    await act(async () => { renderer!.update(<PermissionsPanel target={FILE_1} open={false} onClose={() => undefined} />); });
    await act(async () => { renderer!.update(<PermissionsPanel target={FILE_2} open onClose={() => undefined} />); });
    await act(async () => { lists[1]!.answer.resolve([]); });
    await act(async () => { grants[0]!.answer.reject(new Error('TEST old grant refused')); });
    await flush();
    expect(text()).not.toContain('TEST old grant refused');
    expect(renderer!.root.findAll((node) => node.props.role === 'alert')).toHaveLength(0);
    // The new file's Add is not left busy by the old request.
    expect(text()).not.toContain('"aria-busy":true');
  });
});
