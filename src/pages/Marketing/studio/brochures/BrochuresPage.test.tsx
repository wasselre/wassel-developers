// The page's own promises: each permission's reads, one brochure's pages at a time, and Make it again with its choices.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrochureRow } from '@/lib/studioBrochures/client';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person', addToast: vi.fn() }));
const rights = vi.hoisted(() => ({ make: true, release: true }));
const api = vi.hoisted(() => ({ overview: vi.fn(), status: vi.fn(), waiting: vi.fn(), run: vi.fn(), brochure: vi.fn(), act: vi.fn(), subscribe: vi.fn(() => () => undefined) }));
const cost = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_: string, key: string) => (key === 'studio.brochure_make' ? rights.make : rights.release) }));
vi.mock('@/lib/studioBrochures/client', () => ({ brochureApi: api }));
vi.mock('@/lib/files/client', () => ({ uploadFile: vi.fn() }));
vi.mock('@/lib/studioWriter/client', () => ({ WriterError: class extends Error { code = ''; }, useWriterApi: () => ({ brand: async () => null, company: async () => null }) }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));
vi.mock('@/lib/companyProfile/client', () => ({ companyLogoUrl: () => null }));
vi.mock('@/lib/files/privateUrls', () => ({ privateFileUrl: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/components/AiCostConfirm', () => ({ useAiCostConfirm: () => ({ confirmCost: cost.confirm, costDialog: null }) }));
vi.mock('@/components/ui/ConfirmModal', () => ({ default: (props: { title: string; confirmLabel: string; onConfirm: () => void }) => <div data-question={props.title}><button type="button" onClick={props.onConfirm}>{`Yes: ${props.confirmLabel}`}</button></div> }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('@/components/ui/standard/TaskPage', () => ({
  captureTaskPageReturn: () => null, restoreTaskPageReturn: () => true,
  TaskPage: (props: { title: string; primary: { label: string; disabledReason?: string; onClick: () => void }; children: React.ReactNode }) => (
    <div data-task={props.title} data-why={props.primary.disabledReason}><button type="button" onClick={props.primary.onClick}>{props.primary.label}</button>{props.children}</div>),
}));
vi.mock('../../StudioWorkspace', () => ({
  useStudio: () => ({ ar: false, text: (_: string, en: string) => en, project: '', projectName: (id: string) => id, data: { projects: [{ id: 'North', project_name: 'North' }, { id: 'South', project_name: 'South' }] } }),
  Status: ({ children }: { children: React.ReactNode }) => <b>{children}</b>, dateText: () => 'a day', ErrorNotice: ({ error }: { error: string | null }) => (error ? <div data-error={error} /> : null),
}));

const { BrochuresPage } = await import('./BrochuresPage');
const row = (id: string, n: number, patch: Partial<BrochureRow> = {}): BrochureRow => ({
  id, brochure_no: n, project_id: 'North', profile_id: null, profile_version: null, orientation: 'portrait', language: 'ar', is_sample: false, note: null, status: 'ready', stage: null, progress: {},
  pages: [1, 2].map((page) => ({ page, path: `${id}/${page}`, layout: 'photo' })), issues: [], pdf_file_id: 'f', error_kind: null, released_at: null, created_at: `2026-12-0${n}`, finished_at: null, blocked: null, ...patch,
});
const switched = { enabled: true, in_plan: true, switched_on: true };
const overview = (patch = {}) => ({ ...switched, has_contact: true, budget_max_sar: 200, sources: [], runs: [], profiles: [], covers: {},
  brochures: [row('c', 3, { status: 'failed', error_kind: 'no_pictures', project_id: 'South', orientation: 'landscape', language: 'ar_en', note: 'Start with the garden.', pages: [] }), row('b', 2), row('a', 1, { released_at: 'x' })], ...patch });

let page: ReactTestRenderer | undefined;
const open = async () => {
  await act(async () => { page = create(<MemoryRouter><BrochuresPage /></MemoryRouter>, { createNodeMock: () => ({ querySelector: () => null, getBoundingClientRect: () => ({ width: 0, top: 0, bottom: 0 }), closest: () => null }) }); });
};
const text = () => JSON.stringify(page!.toJSON());
const button = (name: string) => page!.root.findAll((n) => n.type === 'button' && (n.props['aria-label'] === name || n.children.join('') === name || n.findAll((c) => c.type === 'span' && c.children.join('') === name).length > 0))[0]!;
const press = async (name: string) => { await act(async () => { button(name).props.onClick({ stopPropagation() {}, preventDefault() {} }); }); };

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: () => 0, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  rights.make = true; rights.release = true;
  api.overview.mockReset().mockImplementation(async () => overview());
  api.waiting.mockReset().mockImplementation(async () => ({ brochures: [row('b', 2)], covers: {} }));
  api.status.mockReset().mockImplementation(async () => switched);
  api.brochure.mockReset().mockImplementation(async (id: string) => ({ brochure: row(id, 1), previews: { [`${id}/1`]: 'one', [`${id}/2`]: 'two' }, pdf_url: null }));
  api.act.mockReset().mockResolvedValue({}); cost.confirm.mockReset().mockResolvedValue(true); app.addToast.mockReset();
});
afterEach(() => { if (page) act(() => page!.unmount()); page = undefined; vi.unstubAllGlobals(); });

describe('who reads what', () => {
  it('someone who may make and release reads the overview and the waiting list', async () => {
    await open();
    expect([api.overview, api.waiting, api.status].map((f) => f.mock.calls.length)).toEqual([1, 1, 0]);
  });
  it('a maker never asks for the waiting list, and sees no release button', async () => {
    rights.release = false; await open();
    expect([api.overview, api.waiting, api.status].map((f) => f.mock.calls.length)).toEqual([1, 0, 0]);
    expect(text()).not.toContain('Release to send');
  });
  it('a releaser sees only what waits: no making, no library', async () => {
    rights.make = false; await open();
    expect([api.overview, api.waiting, api.status].map((f) => f.mock.calls.length)).toEqual([0, 1, 1]);
    expect(text()).toContain('Waiting to be released');
    for (const word of ['Make a brochure', 'Style library', 'Make it again']) expect(text()).not.toContain(word);
  });
  it('someone with neither reads nothing', async () => {
    rights.make = false; rights.release = false; await open();
    for (const f of [api.overview, api.waiting, api.status, api.brochure]) expect(f).not.toHaveBeenCalled();
  });
});

describe('the open brochure', () => {
  it('asks for the pages of the newest ready one only, then of the one pressed', async () => {
    await open();
    expect(api.brochure.mock.calls).toEqual([['b', true]]);
    await press('Show the pages of Brochure 1 of North');
    expect(api.brochure.mock.calls).toEqual([['b', true], ['a', false]]);
  });
  it('asks for no pages of one that has none', async () => {
    await open(); api.brochure.mockClear();
    await press('Show the pages of Brochure 3 of South');
    expect(api.brochure).not.toHaveBeenCalled();
    expect(text()).toContain('No pages: it was not finished');
  });
});

describe('making', () => {
  it('waits for a project, with its reason', async () => {
    await open(); await press('Make a brochure');
    expect(page!.root.findByProps({ 'data-task': 'Make a brochure' }).props['data-why']).toBe('Choose a project first.');
  });
  it('Make it again brings the brochure’s own choices, asks the cost, sends them and returns to the list', async () => {
    await open(); await press('Make Brochure 3 of South again');
    expect(page!.root.findByProps({ 'data-task': 'Make a brochure' }).props['data-why']).toBeUndefined();
    await press('Make the brochure');
    expect(cost.confirm).toHaveBeenCalledWith({ feature: 'brochure_design', units: 1, what: { ar: 'صنع بروشور لمشروع South.', en: 'Making a brochure for South.' } });
    expect(api.act).toHaveBeenCalledWith('brochure_make', { project_id: 'South', profile_id: null, language: 'ar_en', orientation: 'landscape', note: 'Start with the garden.' });
    expect(app.addToast).toHaveBeenCalledWith('The brochure is being made. It shows here when it is done.', 'success');
    expect(page!.root.findAllByProps({ 'data-task': 'Make a brochure' })).toHaveLength(0);
  });
  it('makes nothing when the cost is refused, and keeps the task when the work is', async () => {
    cost.confirm.mockResolvedValueOnce(false);
    await open(); await press('Make Brochure 3 of South again'); await press('Make the brochure');
    expect(api.act).not.toHaveBeenCalled();
    api.act.mockRejectedValueOnce(new Error('no')); await press('Make the brochure');
    expect(page!.root.findAllByProps({ 'data-task': 'Make a brochure' })).toHaveLength(1);
  });
});

describe('releasing', () => {
  it('asks first, then says where the brochure went', async () => {
    await open(); await press('Release Brochure 2 of North to send');
    expect(api.act).not.toHaveBeenCalled();
    await press('Yes: Release to send');
    expect(api.act).toHaveBeenCalledWith('brochure_release', { brochure_id: 'b' });
    expect(text()).toContain("Open the project's files");
  });
});
