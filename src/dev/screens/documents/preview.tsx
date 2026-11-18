import './noSockets';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useAppStore } from '@/stores/appStore';
import DocumentEditorPage from '@/pages/Documents/DocumentEditorPage';
import { answerSupabase, DOC_ID, PREVIEW_USER_ID, readStore, resetStore, type DocsFail, type DocsRole } from './fixture';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The Documents design preview is development-only.');

/*
 * The real document editor page on one synthetic TEST document, for review without signing in.
 *   ?as=owner|viewer|none   the signed-in person's role on it (none: row security hides it). viewer is a
 *                           simulation only: the current foundation role check answers owner or nothing.
 *   ?fail=load|save         the sample server refuses that
 *   ?fresh=1                start again from the format baseline
 *   ?lang=en                English
 * Every Supabase request is answered here by fixture.ts; sockets and every other request are refused.
 * window.__docStore() returns what the sample server holds, so a check can see what was saved.
 */
const params = new URLSearchParams(window.location.search);
const roles: DocsRole[] = ['owner', 'viewer', 'none'];
const role: DocsRole = roles.find((value) => value === params.get('as')) ?? 'owner';
const failValues: DocsFail[] = ['load', 'save', 'restore'];
const fail: DocsFail = failValues.find((value) => value === params.get('fail')) ?? '';
const language = params.get('lang') === 'en' ? 'en' : 'ar';
if (params.get('fresh') === '1') resetStore();
(window as unknown as { __docStore: () => unknown }).__docStore = () => readStore();

const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init?.headers ?? request?.headers);
  const wantsObject = (headers.get('Accept') ?? '').includes('vnd.pgrst.object');
  const body = typeof init?.body === 'string' ? init.body : request ? await request.clone().text() : null;
  const answer = await answerSupabase(url, method, body, fail, role, wantsObject);
  if (answer) return answer;
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) {
    throw new Error('The design preview makes no network requests.');
  }
  return originalFetch(input, init);
};

useAppStore.setState({ initialized: true, currentUserId: PREVIEW_USER_ID, authUid: PREVIEW_USER_ID, language } as never);
void i18n.changeLanguage(language);

function Preview() {
  const lang = useStandardLanguage();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <div dir={standardDirection(lang)} lang={lang} data-preview="document" data-preview-role={role}>
      <p className="p-2 text-sm text-(--standard-earth)">
        {lang === 'ar' ? 'معاينة محلية · مستند TEST تجريبي · لا اتصال بالشبكة' : 'Local preview · TEST document · no network'}
      </p>
      <MemoryRouter initialEntries={[`/files/doc/${DOC_ID}`]}>
        <Routes>
          <Route path="/files/doc/:fileId" element={<DocumentEditorPage />} />
          <Route path="*" element={<p data-preview-left>{lang === 'ar' ? 'غادرت المحرر' : 'Left the editor'}</p>} />
        </Routes>
      </MemoryRouter>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview /></React.StrictMode>);
