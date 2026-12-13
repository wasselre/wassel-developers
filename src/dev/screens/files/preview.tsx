import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import FilesPick from '@/pages/Files/FilesPick';
import FilesPage from '@/pages/Files/FilesPage';
import FilesLibraryPage from '@/pages/Files/FilesLibraryPage';
import SalesKit from '@/pages/Sales/SalesKit';
import CompanyFilesPage from '@/pages/Settings/CompanyFilesPage';
import FilePickerModal from '@/pages/Files/library/FilePickerModal';
import PostUploadModal from '@/pages/Files/library/PostUploadModal';
import PermissionsPanel from '@/pages/Files/components/PermissionsPanel';
import BulkMoveModal from '@/pages/Files/components/BulkMoveModal';
import CreateFolderModal from '@/pages/Files/components/CreateFolderModal';
import DuplicateUploadModal from '@/pages/Files/components/DuplicateUploadModal';
import FilePreviewModal from '@/pages/Files/components/FilePreviewModal';
import SaveViewModal from '@/pages/Files/library/SaveViewModal';
import { answerSupabase, FILES, OTHER_USER, PREVIEW_USER_ID, SECOND_USER, savedDetails, TYPES, type FilesFail } from './fixture';
import '@/index.css';
import i18n from '@/lib/i18n';
import '@/components/ui/standard/tokens.css';

if (!import.meta.env.DEV) throw new Error('The Files design preview is development-only.');

/*
 * The real Files pickers and dialogs on synthetic TEST data, for review without signing in.
 *   ?view=picks|page|library|picker|post-upload|permissions|move|preview|duplicate|new-folder|save-view
 *          |sales-kit|company-papers
 *                                                           which piece opens (picks by default); page, library,
 *                                                           sales-kit and company-papers are whole screens
 *   ?kind=pdf|other                                           the file the preview opens (pdf by default)
 *   ?as=viewer                                                view-only: no rename, share, permissions or delete
 *   ?fail=move|create|preview|load|grant                      the sample server refuses that action (load: the list)
 *   ?lang=en                                                  English
 * Every Supabase request is answered here by fixture.ts; every other request outside this dev server is refused.
 */
const params = new URLSearchParams(window.location.search);
const view = params.get('view') ?? 'picks';
const kind = params.get('kind') === 'other' ? 'other' : 'pdf';
const viewer = params.get('as') === 'viewer';
const failValues: FilesFail[] = ['move', 'create', 'preview', 'load', 'grant', 'meta'];
(window as unknown as { __filesSaved: typeof savedDetails }).__filesSaved = savedDetails;
const fail: FilesFail = failValues.find((value) => value === params.get('fail')) ?? '';
const language = params.get('lang') === 'en' ? 'en' : 'ar';

const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin);
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  const answer = answerSupabase(url, method, fail, typeof init?.body === 'string' ? init.body : null);
  if (answer) return answer;
  if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) {
    throw new Error('The design preview makes no network requests.');
  }
  return originalFetch(input, init);
};
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;

// A viewer is signed in as someone else, so the sample files are not theirs to change.
const userId = viewer ? 'user-test-viewer' : PREVIEW_USER_ID;
useAppStore.setState({ initialized: true, currentUserId: userId, authUid: userId, language, users: [{ ...OTHER_USER, is_active: true }, { ...SECOND_USER, is_active: true }], models: [], records: {} } as never);
// Signed in with no workspace roles: access-gated extras stay hidden, as for a person without them. The company papers
// open as for someone who may add them.
useAccessStore.setState({ me: { is_owner: view === 'company-papers', workspaces: [] }, status: 'ready' } as never);
// The app's own t() follows i18n, which normally reads the saved language: set it from ?lang for this page only.
void i18n.changeLanguage(language);

const SHORT = ['draft', 'active', 'archived'].map((value) => ({ value, label: `TEST ${value}` }));
const LONG = Array.from({ length: 12 }, (_, index) => ({ value: `type-${index + 1}`, label: `TEST تصنيف ${index + 1}` }));

function Picks() {
  const [short, setShort] = React.useState('active');
  const [long, setLong] = React.useState('type-3');
  return (
    <div className="flex flex-col gap-6 max-w-xl" data-preview="picks">
      <FilesPick label="TEST الحالة" value={short} options={SHORT} onChange={setShort} />
      <FilesPick label="TEST نوع المستند" value={long} options={LONG} onChange={setLong} />
      <FilesPick label="TEST المالك" value="active" options={SHORT} onChange={() => {}} disabled sensitive />
      <output data-preview-values>{`${short}|${long}`}</output>
    </div>
  );
}

function Dialog() {
  const [open, setOpen] = React.useState(true);
  const [result, setResult] = React.useState('');
  const close = () => setOpen(false);
  const done = (what: string) => () => { setResult(what); setOpen(false); };
  return (
    <div data-preview={view} data-preview-open={open ? 'yes' : 'no'}>
      <output data-preview-result>{result}</output>
      {view === 'move' && <BulkMoveModal files={[FILES.pdf, FILES.image]} open={open} onClose={close} onMoved={done('moved')} />}
      {view === 'new-folder' && (
        <CreateFolderModal open={open} parentFolderId={null} existingNames={['TEST عقود تجريبية']} onClose={close} onCreated={done('created')} />
      )}
      {view === 'duplicate' && (
        <DuplicateUploadModal open={open} incomingName="TEST ملف تجريبي.pdf" incomingSize={182_340} matches={[FILES.pdf]} remaining={2}
          onDecide={(decision) => { setResult(decision); setOpen(false); }} />
      )}
      {view === 'save-view' && (
        <SaveViewModal open={open} existing={[{ id: 'view-test', name: 'TEST عقود هذا الشهر' } as never]} busy={false}
          onCancel={close} onSave={(name) => { setResult(`saved:${name}`); setOpen(false); }} />
      )}
      {view === 'picker' && (
        <FilePickerModal open={open} onClose={close} onPick={(file) => setResult(`picked:${file.title}`)} />
      )}
      {view === 'post-upload' && open && (
        <PostUploadModal files={[FILES.pdf, FILES.image]} types={TYPES as never} onDismiss={done('skipped')} onApplied={done('applied')} />
      )}
      {view === 'permissions' && (
        <PermissionsPanel target={{ kind: 'file', row: FILES.pdf }} open={open} onClose={close} />
      )}
      {view === 'preview' && (
        <FilePreviewModal file={FILES[kind]} open={open} canEdit={!viewer} canDelete={!viewer} onClose={close}
          onShare={() => setResult('share')} onPermissions={() => setResult('permissions')} onDelete={() => setResult('delete')} />
      )}
    </div>
  );
}

function Preview() {
  const lang = useStandardLanguage();
  const narrow = useNarrowScreen();
  React.useEffect(() => {
    document.documentElement.dir = standardDirection(lang);
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <div className={`design-files design-files--${narrow ? 'phone' : 'computer'} p-4`} dir={standardDirection(lang)} lang={lang}>
      <p className="mb-4 text-sm text-charcoal/60">
        {lang === 'ar' ? 'معاينة محلية · بيانات TEST تجريبية · لا اتصال بالشبكة' : 'Local preview · TEST sample data · no network'}
      </p>
      {view === 'picks' ? <Picks />
        : view === 'page' ? <div data-preview="page"><FilesPage /></div>
        : view === 'library' ? <div data-preview="library"><FilesLibraryPage /></div>
        : view === 'sales-kit' ? <div data-preview="sales-kit"><SalesKit /></div>
        : view === 'company-papers' ? <div data-preview="company-papers"><CompanyFilesPage /></div>
        : <Dialog />}
    </div>
  );
}

// The app always renders inside a router (the links rail navigates to records), so the preview does too. The two shelves
// land on their own address with nothing after it, as from the menu: this page's ?view= would read as a library view.
const landing = view === 'sales-kit' ? '/sales-workspace/kit' : view === 'company-papers' ? '/settings/company-files' : null;
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{landing
    ? <MemoryRouter initialEntries={[landing]}><Preview /></MemoryRouter>
    : <BrowserRouter basename="/design-standard-files-preview.html"><Preview /></BrowserRouter>}</React.StrictMode>,
);
