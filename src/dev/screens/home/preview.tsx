import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HomeView } from '@/pages/Home/HomeOverview';
import { Button } from '@/components/ui/standard/Button';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { homeFixture } from './fixture';
import { CREATE_MODELS, PREVIEW_PROFILE, previewPerson, withCreateKeys } from './createKeys';
import '@/lib/i18n';
import '@/index.css';

if (!import.meta.env.DEV) throw new Error('Local design preview only.');
const params = new URLSearchParams(location.search), language = params.get('lang') === 'en' ? 'en' : 'ar';
document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = language;
// The sample people may create clients and follow-ups, so the greeting keeps both quick actions (createKeys.ts).
const accessFor = (who: string) => withCreateKeys({ user_id: `SYNTHETIC-${who}`, is_owner: false, kinds: [], model_grants: [], workspaces: [] });
useAppStore.setState({ initialized: true, language, currentUserId: 'SYNTHETIC-A', authUid: 'SYNTHETIC-auth-A',
  models: CREATE_MODELS, users: [previewPerson('SYNTHETIC-A'), previewPerson('SYNTHETIC-B')], profiles: [PREVIEW_PROFILE] } as never);
useAccessStore.setState({ status: 'ready', me: accessFor('A') });
const fixture = homeFixture(params);
Object.assign(window, { homeCalls: fixture.calls, homeFail: fixture.controls.fail, homeDeny: fixture.controls.deny,
  homeHold: fixture.controls.hold, homeRelease: fixture.controls.release, homeHoldNext: fixture.controls.holdNext,
  homeSetActor: (who: string) => { fixture.controls.actor(who); useAppStore.setState({ currentUserId: `SYNTHETIC-${who}`, authUid: `SYNTHETIC-auth-${who}` });
    useAccessStore.setState({ me: accessFor(who) }); } });
function Destination() {
  const route = useLocation(), navigate = useNavigate();
  return <main data-home-destination={route.pathname}><h1>{language === 'ar' ? 'السجل التجريبي' : 'Sample record'}</h1><p>{route.pathname}</p>
    <Button tone="secondary" onClick={() => navigate(-1)}>{language === 'ar' ? 'رجوع' : 'Back'}</Button></main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><BrowserRouter><Routes>
  <Route path="/design-standard-home-preview.html" element={<main className="home-preview" style={{ padding: 16 }}><HomeView api={fixture.api} bare={params.get('bare') === '1'} /></main>} />
  <Route path="*" element={<Destination />} />
</Routes></BrowserRouter></React.StrictMode>);
