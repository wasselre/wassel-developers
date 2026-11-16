import type { ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAccessStore } from '@/lib/access/useAccess';
import type { LinkedInCommentsView, PublishRouteView } from '@/lib/marketingOS/instagram';
import type { WorkspaceData } from '@/lib/marketingOS/app';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/stores/appStore';
import '../index.css';
import { Studio } from '../pages/Marketing/StudioWorkspace';
import { SocialResults, type SocialResultsApi } from '../pages/Marketing/social/SocialPage';

// Development-only rendered QA: the real Results screen, with synthetic access and responses.
if (!import.meta.env.DEV) throw Error('This fixture is development-only.');

const params = new URLSearchParams(window.location.search);
const state = params.get('state') ?? 'list';
const ar = params.get('lang') !== 'en';
const userId = '00000000-0000-4000-8000-000000000016';
const publicationId = '00000000-0000-4000-8000-000000000017';
const linkedin: PublishRouteView = { platform: 'linkedin', route: 'in_house', reason: null, inHouseOn: true, bridgeOn: false, handle: 'Synthetic Page', accountId: null };
const empty: LinkedInCommentsView = { comments: [], total: 0, ownPageName: null, external_url: null };
const list: LinkedInCommentsView = {
  comments: [
    { id: '1', text: `https://example.com/${'x'.repeat(500)}\nsecond line`, createdAt: '2023-08-31T11:31:15.980Z', from: 'member', hasImage: true, replies: 1200 },
    { id: '2', text: 'A comment from the connected Page', createdAt: null, from: 'own_page', hasImage: false, replies: 0 },
  ],
  total: 68,
  ownPageName: 'Synthetic Page',
  external_url: 'https://www.linkedin.com/posts/synthetic',
};

const client = supabase;
if (!client) throw Error('The rendered comments fixture needs its synthetic Supabase configuration.');
client.auth.getSession = async () => ({
  data: { session: { access_token: 'synthetic-rendered-token' } },
  error: null,
} as Awaited<ReturnType<typeof client.auth.getSession>>);

const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, window.location.origin);
  if (url.pathname !== '/api/instagram') return nativeFetch(input, init);
  if (state === 'loading') return new Promise<Response>(() => {});
  if (state === 'error' || state === 'reconnect') {
    return Promise.resolve(Response.json(
      { error: 'SERVER ENGLISH DETAIL', reason: state === 'error' ? 'unclear' : 'reconnect' },
      { status: state === 'error' ? 502 : 409 },
    ));
  }
  return Promise.resolve(Response.json(state === 'empty' ? empty : list));
};

useAppStore.setState({
  language: ar ? 'ar' : 'en', currentUserId: userId,
  users: [{ id: userId, is_active: true, profile_id: 'synthetic-profile' }] as unknown as ReturnType<typeof useAppStore.getState>['users'],
  profiles: [{ id: 'synthetic-profile', is_admin: true, page_access: {} }] as unknown as ReturnType<typeof useAppStore.getState>['profiles'],
});
useAccessStore.setState({
  me: { user_id: userId, is_owner: true, kinds: [], model_grants: [], workspaces: [] },
  status: 'ready',
});
document.documentElement.lang = ar ? 'ar' : 'en';
document.documentElement.dir = ar ? 'rtl' : 'ltr';

const studio: NonNullable<ContextType<typeof Studio>> = {
  instagram: { ready: true, connected: true, handle: 'Synthetic Page', routes: [linkedin] },
  currency: 'SAR',
  data: {} as WorkspaceData,
  ar,
  userId,
  project: '',
  setProject: () => {},
  reload: async () => {},
  act: async <T = { id?: string }>() => ({} as T),
  busy: false,
  text: (a, e) => ar ? a : e,
  projectName: () => '',
  personName: () => '',
  href: path => path,
};
const results: SocialResultsApi = {
  load: async () => ({ posts: [{
    publication_id: publicationId, content_id: '00000000-0000-4000-8000-000000000018', title: 'Synthetic post', platform: 'linkedin', placement: 'feed',
    published_at: '2026-11-16T09:00:00Z', external_url: null, views: null, engagement: null, likes: null, comments: null, saves: null, measured_at: null,
    reach: null, shares: null, clicks: null, source: null, read_state: null, read_error: null, read_at: null, meta_in_house: false,
  }] }),
  refresh: async () => ({ checked: 0, updated: 0 }),
  capability: async () => ({ enabled: false }),
  refreshMeta: async () => ({ outcome: 'ok', checked: 0, updated: 0, noData: 0, errors: 0, stopped: false }),
};

createRoot(document.getElementById('root')!).render(
  <div className="app-marketing" dir={ar ? 'rtl' : 'ltr'}>
    <MemoryRouter>
      <Studio.Provider value={studio}><SocialResults api={results} /></Studio.Provider>
    </MemoryRouter>
  </div>,
);
