/**
 * Development-only preview of Marketing → «السوق» (docs/marketing/market.md) on sample data, answered in memory.
 *   ?lang=en                 English
 *   ?path=/m/market/...      the page (default the competitors; /m/market/competitors/k1, /m/market/opportunities,
 *                            /m/market/indicators, /m/market/sources)
 *   ?client=c-self           one client chosen (default every client)
 *   ?access=view             sees everything, changes nothing
 *   ?empty=1                 nothing recorded yet
 *   ?state=failed|loading    every read fails or never ends
 *   ?save=fail               every save is refused
 * Nothing reaches Supabase or any network.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAppStore } from '@/stores/appStore';
import { CompetitorsPage } from '@/pages/Marketing/market/CompetitorsPage';
import { CompetitorFilePage } from '@/pages/Marketing/market/CompetitorFilePage';
import { OpportunitiesPage } from '@/pages/Marketing/market/OpportunitiesPage';
import { IndicatorsPage } from '@/pages/Marketing/market/IndicatorsPage';
import { SourcesPage } from '@/pages/Marketing/market/SourcesPage';
import { installMarketFixture } from './marketFixture';
import '@/index.css';
import '@/lib/i18n';
import '@/pages/Marketing/workspace/workspace.css';

if (!import.meta.env.DEV) throw new Error('The Market preview is development-only.');

const params = new URLSearchParams(window.location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
useAppStore.setState({ language: lang } as never);
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
const state = params.get('state');
installMarketFixture({
  access: params.get('access') === 'view' ? 'view' : 'all',
  state: state === 'failed' || state === 'loading' ? state : null,
  empty: params.get('empty') === '1',
  saveFails: params.get('save') === 'fail',
  clients: true,
});

const client = params.get('client');
const path = `${params.get('path') ?? '/m/market'}${client ? `?client=${client}` : ''}`;
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><UndoProvider>
    <MemoryRouter initialEntries={[path]}>
      <div className="app-marketing mw" dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ padding: 16 }}>
        <Routes>
          <Route path="/m/market" element={<CompetitorsPage />} />
          <Route path="/m/market/competitors/:competitorId" element={<CompetitorFilePage />} />
          <Route path="/m/market/opportunities" element={<OpportunitiesPage />} />
          <Route path="/m/market/indicators" element={<IndicatorsPage />} />
          <Route path="/m/market/sources" element={<SourcesPage />} />
        </Routes>
      </div>
    </MemoryRouter>
  </UndoProvider></React.StrictMode>,
);
