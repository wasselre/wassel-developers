/**
 * A post handed to Wassel's own connection waits on our server until its time (bundle_status WAITING). Until then every
 * page that names or counts it says scheduled: Publishing, the project's page and the project's row on the home.
 */
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const page = vi.hoisted(() => ({ studio: {} as Record<string, unknown>, file: {} as Record<string, unknown> }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true, useAccessStore: (pick: (state: unknown) => unknown) => pick({ me: null, status: 'ready' }) }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => false }));
vi.mock('@/hooks/usePermission', () => ({ useCanAccessPage: () => true }));
vi.mock('@/lib/marketingOS/planning', async (original) => ({ ...(await original<object>()), loadPlacements: async () => [] }));
vi.mock('./StudioWorkspace', async (original) => ({ ...(await original<object>()), useStudio: () => page.studio, ProjectChip: () => null }));
const workspace = vi.hoisted(() => ({
  freshness: {}, costReport: { report: async () => { throw new Error('not read here'); } },
  api: { act: async () => ({}), view: async (name: string) => { if (name === 'project') return page.file; throw new Error('not read here'); } },
}));
vi.mock('./workspace/context', () => ({ useWorkspace: () => workspace, useOptionalWorkspace: () => workspace, useCanOpen: () => () => true }));
vi.mock('./StudioForms', async (original) => ({ ...(await original<object>()), Modal: ({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) => <section data-dialog={title}>{children}{footer}</section> }));
import { OrganicPublishing } from './StudioPublishing';
import { HomePage } from './workspace/HomePage';
import { ProjectPage } from './workspace/ProjectsPage';
import { useAppStore } from '@/stores/appStore';

const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();
const publication = (id: string, status: string, bundle_status: string | null, scheduled_at: string, published_at: string | null = null) =>
  ({ id, content_id: `c-${id}`, platform: 'instagram', account_id: null, placement: null, status, bundle_status, bundle_error: null, hold_reason: null, hold_detail: null, scheduled_at, published_at, external_url: null, post_settings: null });
const job = (id: string, status: string) => ({ id: `e-${id}`, publication_id: id, status, reason: null, external_url: null, published_at: null, snapshot: {} });
let view: ReactTestRenderer | null = null;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined); // the reads this test leaves out
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => undefined, removeEventListener: () => undefined });
  useAppStore.setState({ language: 'en', authUid: 'me' });
  // One of each: waiting on our own connection, waiting at the partner service, being sent now, and out.
  const publications = [publication('own', 'scheduled', 'WAITING', hours(5)), publication('partner', 'scheduled', 'SCHEDULED', hours(6)), publication('now', 'scheduled', 'PROCESSING', hours(-0.05)), publication('out', 'published', 'POSTED', hours(-30), hours(-30))];
  page.studio = {
    text: (_: string, en: string) => en, ar: false, busy: false, project: '', userId: 'me', projectName: () => 'Sample project', href: (path: string) => path, reload: async () => undefined, act: async () => undefined, instagram: { activated: true, routes: [] },
    data: {
      projects: [{ id: 'p', project_name: 'Sample project' }], campaigns: [], tasks: [], assets: [], links: [], accounts: [], presets: [], people: [], types: [], versions: [], comments: [], standalone: [], paid: [], attributions: [], paidAds: [],
      content: publications.map((p) => ({ id: p.content_id, ref: p.id, title: `Post ${p.id}`, project_id: 'p', purpose: 'organic', target_publish_at: null, organic_platforms: ['instagram'], placements: [], data: {}, updated_at: hours(-40), created_at: hours(-50) })),
      publications, execution: [job('own', 'submitted'), job('partner', 'submitted'), job('now', 'submitted'), job('out', 'succeeded')],
    },
  };
  page.file = { id: 'p', live: { counts: {}, quotable: [] }, fingerprint: 'f', versions: [], changes: null, content: [] };
});
afterEach(async () => { await act(async () => view?.unmount()); view = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const open = async (path: string) => {
  await act(async () => { view = create(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/m" element={<HomePage />} /><Route path="/m/publishing" element={<OrganicPublishing />} /><Route path="/m/projects/:projectId" element={<ProjectPage />} />
  </Routes></MemoryRouter>); });
  return words(view!.toJSON()).join(' ').replace(/\s+/g, ' ');
};
const words = (node: unknown): string[] => node === null || node === undefined ? [] : typeof node === 'string' ? [node] : Array.isArray(node) ? node.flatMap(words) : words((node as { children: unknown }).children);
const textOf = (node: { children: unknown[] }): string => node.children.map((child) => typeof child === 'string' ? child : textOf(child as { children: unknown[] })).join('').trim();

describe('a post waiting for its time on Wassel’s own connection', () => {
  it('is counted as scheduled on Publishing, beside the one at the partner service', async () => {
    expect(await open('/m/publishing')).toContain('Scheduled 2 Publishing 1 Published 1 Needs attention 0');
  });
  it('changes only the word: the same buttons and links in the list and in the details as while it is being sent', async () => {
    const actions = async (bundle_status: string, extra = {}) => {
      const data = page.studio.data as { publications: Record<string, unknown>[] };
      data.publications[0] = { ...data.publications[0], bundle_status, ...extra };
      await open('/m/publishing');
      const title = (name: string) => view!.root.findAll((node) => node.type === 'button' && textOf(node).includes(name))[0]!;
      await act(async () => title('Post own').props.onClick());
      const dialog = view!.root.findAll((node) => node.type === 'section' && node.props['data-dialog'] === 'Publication details')[0]!;
      // The preview's Phone and Laptop switch only changes the drawing; the post's own buttons and links are what count.
      const found = dialog.findAll((node) => (node.type === 'button' && node.props.role !== 'tab') || node.type === 'a').map((node) => `${textOf(node)}${node.props.disabled ? ' (off)' : ''}`);
      await act(async () => view?.unmount());
      return found;
    };
    const waiting = await actions('WAITING');
    expect(waiting).toEqual(['Open approved creative', 'Connection settings', 'Cancel publication', 'Reschedule', 'Check publishing result']);
    expect(await actions('PROCESSING')).toEqual(waiting);
    // A post held for someone who can publish keeps its button, and a post with a link keeps the link.
    const held = { hold_reason: 'waiting_release', external_url: 'https://example.com/p/1' };
    const heldWaiting = await actions('WAITING', held);
    expect(heldWaiting).toEqual(['Open live post', 'Open approved creative', 'Connection settings', 'Send to publishing', 'Cancel publication', 'Reschedule', 'Check publishing result']);
    expect(await actions('PROCESSING', held)).toEqual(heldWaiting);
  });
  it('says Scheduled in the project page’s list of posts', async () => {
    const text = await open('/m/projects/p');
    expect(text).toMatch(/Post own Instagram Scheduled/);
    expect(text).toMatch(/Post partner Instagram Scheduled/);
    expect(text).toMatch(/Post now Instagram Being sent/);
  });
  it('is counted among the posts to go out in the project’s row on the home', async () => {
    expect(await open('/m')).toMatch(/Posting 2 to go out 0 planned 2 scheduled 1 posted/);
  });
});
