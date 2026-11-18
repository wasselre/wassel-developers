import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Component, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

/** Reports a render error in the test's own failure message instead of an unmounted tree. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { process.stderr.write(`RENDER-ERROR ${error.stack?.split('\n').slice(0, 5).join(' | ')}\n`); return { error }; }
  render() { if (this.state.error) throw new Error(`FilesPage failed to render: ${this.state.error.stack?.split('\n').slice(0, 3).join(' | ')}`); return this.props.children; }
}

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
// Each list call is answered when the test chooses, keyed by the folder it asked for (null = the root).
const folderCalls: Array<{ folderId: string | null; answer: Deferred<unknown[]> }> = [];
const fileCalls: Array<{ folderId: string | null; answer: Deferred<unknown[]> }> = [];

vi.mock('@/lib/files/client', () => ({
  listFolders: (folderId: string | null) => { const answer = deferred<unknown[]>(); folderCalls.push({ folderId, answer }); return answer.promise; },
  listFiles: (folderId: string | null) => { const answer = deferred<unknown[]>(); fileCalls.push({ folderId, answer }); return answer.promise; },
  getFolder: async (id: string) => ({ id, name: `TEST folder ${id}`, parent_folder_id: null }),
  listSharedWithMe: async () => ({ folders: [], files: [] }),
  effectiveFileRoles: async () => ({}), effectiveFolderRoles: async () => ({}),
  signThumbUrls: async () => ({ thumb: {}, full: {} }), searchDrive: async () => ({ folders: [], files: [], contentMatchIds: new Set() }),
  roleSatisfies: () => true,
  deleteFile: vi.fn(), deleteFolder: vi.fn(), renameFile: vi.fn(), renameFolder: vi.fn(), requestPdfCompress: vi.fn(), signDownloadUrl: vi.fn(),
}));
vi.mock('@/stores/appStore', () => {
  const state = { language: 'en', users: [], currentUserId: 'me', authUid: 'me', addToast: () => undefined };
  const useAppStore = (selector: (s: typeof state) => unknown) => selector(state);
  useAppStore.getState = () => state;
  return { useAppStore };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
// Tiles show their names; the rest of the page's pieces are not under test here.
vi.mock('./components/FolderTile', () => ({ default: ({ folder }: { folder: { name: string } }) => <span data-tile="folder">{folder.name}</span> }));
vi.mock('./components/FileCard', () => ({ default: ({ file }: { file: { original_name: string } }) => <span data-tile="file">{file.original_name}</span> }));
for (const piece of ['FilesTabs', 'NewDocumentModal', 'FilesBreadcrumb', 'UploadDropzone', 'FilePreviewModal', 'ShareLinkModal', 'PermissionsPanel', 'MoveToFolderModal', 'BulkActionBar', 'BulkMoveModal']) {
  vi.doMock(`./components/${piece}`, () => ({ default: () => null }));
}
vi.mock('./components/FilesTabs', () => ({ default: () => null }));
vi.mock('./components/NewDocumentModal', () => ({ default: () => null }));
vi.mock('./components/FilesBreadcrumb', () => ({ default: () => null }));
vi.mock('./components/UploadDropzone', () => ({ default: () => null }));
vi.mock('./components/FilePreviewModal', () => ({ default: () => null }));
vi.mock('./components/ShareLinkModal', () => ({ default: () => null }));
vi.mock('./components/PermissionsPanel', () => ({ default: () => null }));
vi.mock('./components/MoveToFolderModal', () => ({ default: () => null }));
vi.mock('./components/BulkActionBar', () => ({ default: () => null }));
vi.mock('./components/BulkMoveModal', () => ({ default: () => null }));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({ ConfirmAction: () => null }));
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: () => null }));

import FilesPage from './FilesPage';

let renderer: ReactTestRenderer | null = null;
let go: (path: string) => void = () => undefined;
function Navigator() { const navigate = useNavigate(); go = (path) => navigate(path); return null; }
const tiles = () => renderer!.root.findAll((node) => node.type === 'span' && Boolean(node.props['data-tile'])).map((node) => String(node.children.join('')));
const alerts = () => renderer!.root.findAll((node) => node.props.role === 'alert').length;
const folder = (id: string, name: string) => ({ id, name, parent_folder_id: null, created_at: '', updated_at: '' });
const fileRow = (id: string, name: string) => ({ id, original_name: name, kind: 'pdf', mime_type: 'application/pdf', size_bytes: 1, folder_id: null, uploaded_by_user_id: 'me', created_at: '', updated_at: '' });

beforeEach(() => {
  const original = console.error;
  // React reports a render error through console.error; surface it so a crash names its cause.
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { const first = args.find((a) => a instanceof Error) as Error | undefined; if (first) process.stderr.write(`RENDER-ERROR ${first.stack?.split('\n').slice(0, 4).join(' | ')}\n`); else original(...args); });
  folderCalls.length = 0; fileCalls.length = 0;
  // Just enough document for the page's key and selection listeners.
  vi.stubGlobal('document', { addEventListener: () => undefined, removeEventListener: () => undefined, documentElement: { dir: 'ltr', lang: 'en', style: {}, classList: { add: () => undefined, remove: () => undefined } }, body: { style: {} }, activeElement: null, querySelector: () => null, querySelectorAll: () => [] });
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }), addEventListener: () => undefined, removeEventListener: () => undefined, setTimeout, clearTimeout });
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

async function openInFolderThenBack() {
  await act(async () => {
    renderer = create(
      <MemoryRouter initialEntries={['/files/folder/f-a']}><Boundary>
        <Navigator />
        <Routes>
          <Route path="/files" element={<FilesPage />} />
          <Route path="/files/folder/:folderId" element={<FilesPage />} />
        </Routes>
      </Boundary></MemoryRouter>,
    );
  });
  expect(folderCalls.map((c) => c.folderId)).toEqual(['f-a']);
  // Back to the root (as the breadcrumb does) while folder A is still loading.
  await act(async () => { go('/files'); });
  expect(folderCalls.map((c) => c.folderId)).toEqual(['f-a', null]);
  // The root answers first.
  await act(async () => { folderCalls[1]!.answer.resolve([folder('root-1', 'TEST root folder')]); fileCalls[1]!.answer.resolve([fileRow('rf', 'TEST root file.pdf')]); });
}

describe('FilesPage keeps the current folder when an earlier one answers late (DS4-ASYNC-1)', () => {
  it('never draws a slow answer for folder A over the root after Back', async () => {
    await openInFolderThenBack();
    expect(tiles()).toEqual(['TEST root folder', 'TEST root file.pdf']);
    await act(async () => { folderCalls[0]!.answer.resolve([folder('a-1', 'TEST inside A')]); fileCalls[0]!.answer.resolve([fileRow('af', 'TEST A file.pdf')]); });
    expect(tiles()).toEqual(['TEST root folder', 'TEST root file.pdf']);
  });

  it('never shows a slow failure of folder A over the root after Back', async () => {
    await openInFolderThenBack();
    await act(async () => { folderCalls[0]!.answer.reject(new Error('TEST folder A failed')); fileCalls[0]!.answer.resolve([]); });
    expect(alerts()).toBe(0);
    expect(tiles()).toEqual(['TEST root folder', 'TEST root file.pdf']);
  });
});
