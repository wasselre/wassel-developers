import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HomeView } from '@/pages/Home/HomeOverview';
import { Button } from '@/components/ui/standard/Button';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { homeFixture } from './fixture';
import '@/lib/i18n';
import '@/index.css';

if (!import.meta.env.DEV) throw new Error('Local design preview only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'en' ? 'en' : 'ar';
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language;
useAppStore.setState({ initialized: true, language, currentUserId: 'SYNTHETIC-A', authUid: 'SYNTHETIC-auth-A' });
useAccessStore.setState({ status: 'ready', me: { user_id: 'SYNTHETIC-A', is_owner: false, kinds: [], model_grants: [], workspaces: [] } });
const fixture = homeFixture(params);
Object.assign(window, { homeCalls: fixture.calls, homeFail: fixture.controls.fail, homeDeny: fixture.controls.deny,
  homeHold: fixture.controls.hold, homeRelease: fixture.controls.release, homeHoldNext: fixture.controls.holdNext,
  homeSetActor: (who: string) => { fixture.controls.actor(who); useAppStore.setState({ currentUserId: `SYNTHETIC-${who}`, authUid: `SYNTHETIC-auth-${who}` });
    useAccessStore.setState({ me: { user_id: `SYNTHETIC-${who}`, is_owner: false, kinds: [], model_grants: [], workspaces: [] } }); } });
function Destination() {
  const route = useLocation(), navigate = useNavigate();
  return <main data-home-destination={route.pathname}><h1>{language === 'ar' ? 'السجل التجريبي' : 'Sample record'}</h1><p>{route.pathname}</p>
    <Button tone="secondary" onClick={() => navigate(-1)}>{language === 'ar' ? 'رجوع' : 'Back'}</Button></main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><Routes>
  <Route path="/design-standard-home-preview.html" element={<main className="home-preview" style={{ padding: 16 }}><HomeView api={fixture.api} bare={params.get('bare') === '1'} /></main>} />
  <Route path="*" element={<Destination />} />
</Routes></BrowserRouter></React.StrictMode>);
