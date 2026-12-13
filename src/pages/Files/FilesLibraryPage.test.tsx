/**
 * What the library asks of the server, on Marketing material and on the pages that share it. The search is answered
 * here; the filter bar, the chips and the results are the real page's props.
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { LibraryFilters } from '@/types';

interface Asked { q?: string; filters: LibraryFilters; sort: string; page: number }
const { searches, store, access, put } = vi.hoisted(() => ({
  access: { add: true }, put: { calls: [] as Array<[string[], string]>, answer: null as null | (() => unknown) },
  searches: [] as unknown[],
  store: { language: 'en', users: [], models: [] as Array<{ id: string; name: string }>, records: {}, currentUserId: 'me', addToast: () => undefined },
}));
const asked = searches as Asked[];

vi.mock('@/lib/files/library', () => ({
  LIBRARY_PAGE_SIZE: 60, ASPECT_FAMILIES: ['landscape', 'portrait', 'square'],
  libraryErrorReason: () => 'generic',
  searchBusinessFiles: async (args: unknown) => { searches.push(args); return { rows: [], total: 200, facets: { document_type: {}, linked_model: {} } }; },
  fetchPageLinks: async () => new Map(), listDocumentTypes: async () => [], listFileVocabularies: async () => [], fetchFileRights: async () => ({}),
}));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => key !== 'assets.add' || access.add }));
vi.mock('@/lib/files/material', () => ({
  addMarketingMaterial: async (ids: string[], project: string) => {
    put.calls.push([ids, project]);
    return put.answer ? put.answer() : { added: ids, already: [], elsewhere: [], refused: [] };
  },
}));
vi.mock('@/lib/files/client', () => ({ deleteFile: vi.fn(), getFile: vi.fn(), signDownloadUrl: vi.fn(), signThumbUrls: async () => ({ thumb: {}, full: {} }) }));
vi.mock('@/stores/appStore', () => {
  const useAppStore = (selector: (s: typeof store) => unknown) => selector(store);
  useAppStore.getState = () => store;
  return { useAppStore };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/layout/WorkspaceFrame', () => ({ useFrameDrawsTitle: () => false }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('@/components/ui/standard/PageTop', () => ({ PageTop: () => null }));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({ ConfirmAction: () => null }));
vi.mock('@/components/ui/standard/Overlay', () => ({ Overlay: () => null }));
vi.mock('@/components/ui/standard/FailureBanner', () => ({ FailureBanner: () => null }));
vi.mock('@/components/ui/standard/States', () => ({ EmptyState: () => null, LoadingShapes: () => null }));
vi.mock('./useMarqueeSelection', () => ({ useMarqueeSelection: () => ({ marquee: null, onGridMouseDown: () => undefined }) }));
vi.mock('./components/FilesTabs', () => ({ default: () => null }));
vi.mock('./components/FilePreviewModal', () => ({ default: () => null }));
vi.mock('./components/UploadDropzone', () => ({ default: () => null }));
vi.mock('./library/LibraryFilterBar', () => ({ default: () => null }));
vi.mock('./library/MaterialBar', () => ({ MaterialBar: () => null }));
vi.mock('@/pages/Marketing/MarketingPageHead', () => ({ MarketingPageHead: () => null }));
vi.mock('./library/LibraryResults', () => ({ default: () => null }));
vi.mock('./library/LibraryViewsRail', () => ({ default: () => null }));
vi.mock('./library/LibraryDetailPanel', () => ({ default: () => null }));
vi.mock('./library/LibraryBulkBar', () => ({ default: () => null }));
vi.mock('./library/BulkEditModal', () => ({ default: () => null }));
vi.mock('./library/BulkLinkModal', () => ({ default: () => null }));
vi.mock('./library/PostUploadModal', () => ({ default: () => null }));

import FilesLibraryPage from './FilesLibraryPage';
import { MarketingPageHead } from '@/pages/Marketing/MarketingPageHead';
import LibraryFilterBar from './library/LibraryFilterBar';
import { MaterialBar } from './library/MaterialBar';
import LibraryResults from './library/LibraryResults';
import PostUploadModal from './library/PostUploadModal';
import UploadDropzone from './components/UploadDropzone';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import type { FileRow } from '@/types';

const P1 = '00000000-0000-4000-8000-000000000001', P2 = '00000000-0000-4000-8000-000000000002';
let renderer: ReactTestRenderer | null = null;
let address = '';
let go: ReturnType<typeof useNavigate>;
function Address() { go = useNavigate(); const { pathname, search } = useLocation(); address = `${pathname}${search}`; return null; }
/** MarketingShell's setProject: it changes ?project= in the address bar and nothing else. */
async function pickProject(id: string) {
  const [path, query = ''] = address.split('?');
  const params = new URLSearchParams(query);
  if (id) params.set('project', id); else params.delete('project');
  await act(async () => { go({ pathname: path, search: `?${params}` }, { replace: true }); });
}
const bar = () => renderer!.root.findByType(MaterialBar).props as Parameters<typeof MaterialBar>[0];
const head = () => renderer!.root.findByType(MarketingPageHead).props as Parameters<typeof MarketingPageHead>[0];
const results = () => renderer!.root.findByType(LibraryResults).props as Parameters<typeof LibraryResults>[0];
const last = () => asked[asked.length - 1]!;

async function open(element: React.ReactElement, at: string) {
  await act(async () => { renderer = create(<MemoryRouter initialEntries={[at]}><Address />{element}</MemoryRouter>); });
}
const material = (at = '/m/library') => open(<FilesLibraryPage basePath="/m/library" defaultView="marketing" shelf={{ titleAr: 'م', titleEn: 'M', material: true }} />, at);

beforeEach(() => {
  searches.length = 0; store.models = []; access.add = true; put.calls = []; put.answer = null;
  vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }), addEventListener: () => undefined, removeEventListener: () => undefined, setTimeout, clearTimeout });
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

describe('Marketing material asks only for marketing files', () => {
  it('from the first search on, with and without a project in the address', async () => {
    await material();
    expect(asked.map((s) => s.filters)).toEqual([{ marketing: true }]);
    act(() => renderer!.unmount()); asked.length = 0;
    await material(`/m/library?project=${P1}`);
    expect(asked.map((s) => s.filters)).toEqual([{ marketing: true, record_id: P1 }]);
  });

  it('after a filter, a sort, a grouping, a page and Clear all, and keeps the project through them', async () => {
    store.models = [{ id: 'model-projects', name: 'all_projects' }];
    await material(`/m/library?project=${P1}`);
    const fixed = { marketing: true, record_id: P1, model_id: 'model-projects' };
    await act(async () => { bar().onFilters({ document_type: ['design'], kind: ['image'] }); });
    expect(last().filters).toEqual({ ...fixed, document_type: ['design'], kind: ['image'] });
    await act(async () => { bar().onSort('title_asc'); });
    await act(async () => { bar().onGrouping('owner'); });
    await act(async () => { results().onPage(2); });
    expect(last()).toMatchObject({ page: 2, sort: 'title_asc', filters: { ...fixed, document_type: ['design'], kind: ['image'] } });
    await act(async () => { bar().onClear(); });
    expect(last()).toMatchObject({ page: 1, filters: fixed });
    expect(last().filters).toEqual(fixed);
    expect(asked.every((s) => s.filters.marketing === true && s.filters.record_id === P1)).toBe(true);
    expect(address).toBe(`/m/library?sort=title_asc&project=${P1}`);
  });

  it('holds several values, in the address, and Back takes the last one off', async () => {
    await material();
    await act(async () => { bar().onFilters({ document_type: ['design'] }); });
    await act(async () => { bar().onFilters({ document_type: ['design', 'raw_photo'], aspect_family: ['portrait', 'square'], expired: true }); });
    expect(last().filters).toEqual({ marketing: true, document_type: ['design', 'raw_photo'], aspect_family: ['portrait', 'square'], expired: true });
    expect(new URLSearchParams(address.split('?')[1]).get('type')).toBe('design,raw_photo');
    expect(new URLSearchParams(address.split('?')[1]).get('aspect')).toBe('portrait,square');
    expect(bar().counted).toEqual({ q: '', filters: { document_type: ['design', 'raw_photo'], aspect_family: ['portrait', 'square'], expired: true } });
    await act(async () => { go(-1); });
    expect(bar().filters).toEqual({ document_type: ['design'] });
  });

  it('keeps one Upload, and switches pictures and list from the page head', async () => {
    await material();
    expect(head().primary?.label).toBe('files.upload.button');
    expect(renderer!.root.findAllByType(LibraryFilterBar)).toHaveLength(0);
    const views = head().views as React.ReactElement<{ value: string; onChange: (key: string) => void }>;
    await act(async () => { views.props.onChange('list'); });
    expect(address).toBe('/m/library?layout=list');
    expect(results().layout).toBe('list');
  });

  it('narrows to the project the workspace picks, from page 1, and widens again on All projects', async () => {
    await material('/m/library?page=3');
    expect(last()).toMatchObject({ page: 3, filters: { marketing: true } });
    await pickProject(P1);
    expect(last()).toMatchObject({ page: 1, filters: { marketing: true, record_id: P1 } });
    expect(address).toBe(`/m/library?project=${P1}`);
    await act(async () => { results().onPage(3); });
    expect(last()).toMatchObject({ page: 3, filters: { record_id: P1 } });
    await pickProject(P2);
    expect(last()).toMatchObject({ page: 1, filters: { record_id: P2 } });
    await pickProject('');
    expect(last().filters).toEqual({ marketing: true });
    expect(last().page).toBe(1);
    // No search went out for a new project on the old project's page, and none was asked twice.
    expect(asked.map((s) => [s.filters.record_id ?? '', s.page])).toEqual([['', 3], [P1, 1], [P1, 3], [P2, 1], ['', 1]]);
  });

  it('goes back to the page it was on', async () => {
    await material(`/m/library?project=${P1}`);
    await act(async () => { results().onPage(2); });
    await act(async () => { go(`/m/library?project=${P2}`); });
    await act(async () => { go(-1); });
    expect(last()).toMatchObject({ page: 2, filters: { record_id: P1 } });
  });

  it('opens grouped by type, and Back undoes «No grouping»', async () => {
    await material();
    expect(results()).toMatchObject({ grouping: 'document_type', material: true });
    await act(async () => { bar().onGrouping('none'); });
    expect(results().grouping).toBe('none');
    expect(address).toBe('/m/library?group=none');
    await act(async () => { go(-1); });
    expect(results().grouping).toBe('document_type');
  });

  it('offers the project as no filter of its own', async () => {
    await material(`/m/library?project=${P1}&type=design`);
    expect(bar().filters).toEqual({ document_type: ['design'] });
  });
});

describe('the other pages that share the library ask as before', () => {
  const kit = <FilesLibraryPage basePath="/sales-workspace/kit" defaultView="sales_kit" shelf={{ titleAr: 'ح', titleEn: 'K', readOnly: true }} />;
  const papers = <FilesLibraryPage basePath="/settings/company-files" defaultView="company_papers" shelf={{ titleAr: 'أ', titleEn: 'P' }} />;

  it('each opens on its own view, and ?project= means nothing to them', async () => {
    await open(kit, '/sales-workspace/kit');
    expect(last().filters).toEqual({ linked_model: 'all_projects', reach: ['clients', 'public'] });
    expect(address).toContain('view=sales_kit');
    act(() => renderer!.unmount());
    await open(papers, '/settings/company-files');
    expect(last().filters).toEqual({ shelf: ['company'] });
    act(() => renderer!.unmount());
    await open(<FilesLibraryPage />, `/files?project=${P1}`);
    expect(renderer!.root.findAllByType(LibraryFilterBar)).toHaveLength(1);
    expect(renderer!.root.findAllByType(MaterialBar)).toHaveLength(0);
    expect(last().filters).toEqual({});
    expect(address).toBe(`/files?project=${P1}`);
    expect(results()).toMatchObject({ grouping: 'none', material: false });
  });
});

describe('an upload on Marketing material', () => {
  const dropzone = () => renderer!.root.findByType(UploadDropzone).props as Parameters<typeof UploadDropzone>[0];
  const banners = () => renderer!.root.findAllByType(FailureBanner).map((b) => b.props as Parameters<typeof FailureBanner>[0]);
  const details = () => renderer!.root.findAllByType(PostUploadModal).map((m) => (m.props as { files: FileRow[] }).files.map((f) => f.id));
  const file = (id: string) => ({ id, original_name: `${id}.png` }) as FileRow;

  it('puts the files on the page under the project, asks again, and then offers their details', async () => {
    await material(`/m/library?project=${P1}`);
    const before = asked.length;
    await act(async () => { dropzone().onUploaded([file('a'), file('b')], []); });
    expect(put.calls).toEqual([[['a', 'b'], P1]]);
    expect(asked.length).toBe(before + 1);
    expect(details()).toEqual([['a', 'b']]);
    expect(banners()).toEqual([]);
  });

  it('keeps the project the upload started with', async () => {
    await material(`/m/library?project=${P1}`);
    const started = dropzone().onUploaded;
    await pickProject(P2);
    await act(async () => { started([file('a')], []); });
    expect(put.calls).toEqual([[['a'], P1]]);
  });

  it('says so when the step fails, and Try again finishes it with the same files and project', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await material(`/m/library?project=${P1}`);
    put.answer = () => { throw new Error('down'); };
    await act(async () => { dropzone().onUploaded([file('a')], []); });
    expect(banners().map((b) => b.message)).toEqual(['files.material.not_shown']);
    expect(details()).toEqual([]);
    await act(async () => { await expect(banners()[0]!.onRetry!()).rejects.toThrow(); });
    expect(banners()).toHaveLength(1);
    put.answer = null;
    await pickProject(P2);
    await act(async () => { await banners()[0]!.onRetry!(); });
    expect(put.calls.at(-1)).toEqual([['a'], P1]);
    expect(banners()).toEqual([]);
    expect(details()).toEqual([['a']]);
  });

  it('says why a file was not added, and still offers the others', async () => {
    await material();
    put.answer = () => ({ added: ['a'], already: [], elsewhere: [], refused: ['b'] });
    await act(async () => { dropzone().onUploaded([file('a'), file('b')], []); });
    expect(banners().map((b) => [b.message, b.onRetry])).toEqual([['files.material.refused', undefined]]);
    expect(details()).toEqual([['a']]);
  });

  it('is not offered without the permission; the other pages that share the library are as before', async () => {
    access.add = false;
    await material();
    expect([head().primary, dropzone().enabled]).toEqual([undefined, false]);
    act(() => renderer!.unmount());
    await open(<FilesLibraryPage />, '/files');
    expect(dropzone().enabled).toBe(true);
    await act(async () => { dropzone().onUploaded([file('a')], []); });
    expect([put.calls, details()]).toEqual([[], [['a']]]);
  });
});
