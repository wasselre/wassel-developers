// The app's screens for a workspace: every page and tab of the access catalogue (src/lib/access/pages.ts), and the
// named views inside them (pop-ups, drawers, dialogs), each with its current picture and the steps it serves.
// A screen linked to no step is a candidate for removal.
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { decideScreen, deleteOwned, loadScreens, saveView, setScreenPicture, setScreenRoute, type DevScreen, type DevWorkspace } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Choices, Empty, Loaded, Notice, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { ConfirmAction, Field, FileButton, ScreenPicture, formatDate, inputClass, screenLabel, useFileLinks, useRefusal, useT } from './devUi';

export default function Screens({ source, workspace, navigate }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [show, setShow] = useState<'all' | 'unlinked' | 'retired'>('all');
  const [kind, setKind] = useState<'any' | 'page' | 'tab' | 'view'>('any');
  const [query, setQuery] = useState('');
  const [state, reload] = useLoad(() => loadScreens(source, { workspace: workspace.key, includeRetired: show === 'retired' }), [source, workspace.key, show]);
  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-base leading-7 text-brand-earth">
        {T('صور الصفحات والتبويبات تُلتقط تلقائياً على شركة الاختبار بعد كل إصدار. صور النوافذ المنبثقة تُرفع يدوياً أو يرفعها Claude. الشاشة غير المرتبطة بأي خطوة مرشحة للإزالة.', 'Page and tab pictures are captured automatically on the test company after each release. Pop-up pictures are uploaded by a person or by Claude. A screen linked to no step is a candidate for removal.')}
      </p>
      <Choices label={T('اعرض', 'Show')} value={show} onChange={setShow} options={[
        { value: 'all' as const, label: T('كل الشاشات', 'Every screen') },
        { value: 'unlinked' as const, label: T(`مرشحة للإزالة (${formatNumber(workspace.unlinkedScreens, language)})`, `Removal candidates (${formatNumber(workspace.unlinkedScreens, language)})`) },
        { value: 'retired' as const, label: T('مع الشاشات المُزالة من التطبيق', 'Including screens removed from the app') },
      ]} />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <Field label={T('بحث بالاسم أو المفتاح أو العنوان', 'Search by name, key or address')} htmlFor="screen-search">
          <input id="screen-search" type="search" className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Choices label={T('النوع', 'Kind')} value={kind} onChange={setKind} options={[
          { value: 'any' as const, label: T('الكل', 'All') }, { value: 'page' as const, label: T('صفحات', 'Pages') },
          { value: 'tab' as const, label: T('تبويبات', 'Tabs') }, { value: 'view' as const, label: T('نوافذ', 'Views') },
        ]} />
      </div>
      {show === 'unlinked' && (
        <p className="max-w-3xl text-sm leading-6 text-brand-earth">
          {T('شاشات لا تخدم أي خطوة ولم يُقرر إبقاؤها. القائمة نهائية فقط بعد ربط كل عمليات المساحة بشاشاتها؛ قبل ذلك هي قائمة للمراجعة.', 'Screens that serve no step and were not decided to be kept. The list is final only once every process of the workspace is mapped to its screens; until then it is a list to review.')}
        </p>
      )}
      <Loaded state={state} onRetry={reload}>{(screens) => {
        const words = query.trim().toLowerCase();
        const rows = (show === 'unlinked' ? screens.filter((s) => s.steps === 0 && !s.retired && s.decision !== 'keep') : show === 'retired' ? screens : screens.filter((s) => !s.retired))
          .filter((s) => kind === 'any' || s.kind === kind)
          .filter((s) => !words || `${s.labelAr} ${s.labelEn} ${s.key} ${s.route ?? ''}`.toLowerCase().includes(words));
        if (!rows.length) {
          if (query.trim() || kind !== 'any') {
            return <Empty title={T('لا شاشات تطابق البحث', 'No screens match the search')}
              action={<button type="button" className={outlineButton} onClick={() => { setQuery(''); setKind('any'); }}>{T('مسح البحث', 'Clear the search')}</button>} />;
          }
          return <Empty title={show === 'unlinked' ? T('كل الشاشات مرتبطة بخطوات', 'Every screen is linked to a step') : T('لا شاشات بعد', 'No screens yet')}
            hint={show === 'unlinked' ? undefined : T('تُضاف الصفحات والتبويبات حين يعمل سكربت التقاط الشاشات بعد إصدار على شركة الاختبار.', 'Pages and tabs arrive when the screen-capture script runs after a test-company release.')} />;
        }
        return (
          <>
            <p role="status" className="text-base text-brand-earth">{T(`${formatNumber(rows.length, language)} شاشة`, rows.length === 1 ? '1 screen' : `${formatNumber(rows.length, language)} screens`)}</p>
            <ScreenGrid source={source} screens={rows} all={screens} navigate={navigate} reload={reload} />
          </>
        );
      }}</Loaded>
    </div>
  );
}

function ScreenGrid({ source, screens, all, navigate, reload }: { source: HqSource; screens: DevScreen[]; all: DevScreen[]; navigate: Navigate; reload: () => void }) {
  const links = useFileLinks(source, screens.map((screen) => screen.picture?.path));
  return (
    <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {screens.map((screen) => <ScreenCard key={screen.key} source={source} screen={screen} link={screen.picture ? links[screen.picture.path] : undefined} pages={all} navigate={navigate} reload={reload} />)}
    </ul>
  );
}

function ScreenCard({ source, screen, link, navigate, reload }: { source: HqSource; screen: DevScreen; link?: string; pages: DevScreen[]; navigate: Navigate; reload: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingRoute, setEditingRoute] = useState(false);
  const [route, setRoute] = useState(screen.route ?? '');
  const [addingView, setAddingView] = useState(false);
  const act = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(null);
    try { await work(); reload(); return true; } catch (e) { setError(refusal(e)); return false; } finally { setBusy(false); }
  };
  const routeInvalid = route.trim() !== '' && !/^\/\S*$/.test(route.trim());
  const kind = screen.kind === 'page' ? T('صفحة', 'Page') : screen.kind === 'tab' ? T('تبويب', 'Tab') : T('نافذة داخل صفحة', 'View inside a page');
  return (
    <li className="space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-4">
      <ScreenPicture screen={screen} link={link} size="large" />
      <div>
        <p className="text-sm font-bold text-brand-earth">{kind}{screen.retired ? T(' · أُزيلت من التطبيق', ' · removed from the app') : ''}</p>
        <h3 className="text-lg font-bold leading-7">{screenLabel(screen, language)}</h3>
        <p className="text-sm text-brand-earth" dir="ltr">{screen.key}{screen.route ? ` · ${screen.route}` : ''}</p>
        {screen.pictureAt && (
          <p className="text-sm text-brand-earth">
            {screen.pictureOrigin === 'capture' ? T('التُقطت تلقائياً', 'Captured automatically') : T('رُفعت يدوياً', 'Uploaded')} · <bdi title={screen.pictureRelease ? T(`الإصدار ${screen.pictureRelease.slice(0, 8)}`, `Release ${screen.pictureRelease.slice(0, 8)}`) : undefined}>{formatDate(screen.pictureAt, language)}</bdi>
          </p>
        )}
      </div>
      <div>
        {screen.steps === 0
          ? <Decision source={source} screen={screen} navigate={navigate} onSaved={reload} />
          : (
            <ul className="space-y-1">
              {(screen.stepList ?? []).map((step) => (
                <li key={step.id}>
                  <HqLink to={{ name: 'devProcess', id: step.processId }} navigate={navigate} className="inline-flex min-h-11 items-center text-base underline-offset-4 hover:underline">{step.processTitle} {language === 'ar' ? '←' : '→'} {step.title}</HqLink>
                </li>
              ))}
            </ul>
          )}
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <FileButton label={screen.picture ? T('استبدال الصورة', 'Replace the picture') : T('رفع صورة', 'Upload a picture')} accept="image/png,image/jpeg,image/webp" busy={busy}
          onFile={(file) => void act(() => setScreenPicture(source, screen.key, file))} />
        {screen.kind !== 'view' && <button type="button" className={quietButton} onClick={() => setAddingView((value) => !value)}><Plus aria-hidden="true" size={18} />{T('نافذة داخلها', 'A view inside it')}</button>}
        {screen.kind !== 'view' && <button type="button" className={quietButton} onClick={() => setEditingRoute((value) => !value)}>{T('عنوان الالتقاط', 'Capture address')}</button>}
        {screen.kind === 'view' && <ConfirmAction busy={busy} label={T('حذف النافذة', 'Delete the view')}
          warning={T('تُحذف النافذة وصورتها وروابطها بالخطوات. لا يمكن التراجع.', 'The view, its picture and its links to steps go. This cannot be undone.')}
          confirmLabel={T('نعم، احذف النافذة', 'Yes, delete the view')} onConfirm={async () => { await act(() => deleteOwned(source, 'screen.view_delete', { key: screen.key })); }} />}
      </div>
      {editingRoute && (
        <form className="space-y-2" noValidate onSubmit={(event) => {
          event.preventDefault();
          if (routeInvalid) return;
          void act(() => setScreenRoute(source, screen.key, route.trim())).then((done) => { if (done) setEditingRoute(false); });
        }}>
          <Field label={T('العنوان في التطبيق (يبدأ بـ /)', 'Address in the app (starts with /)')} hint={routeInvalid ? undefined : T('يفتحه سكربت الالتقاط على شركة الاختبار.', 'The capture script opens it on the test company.')} htmlFor={`route-${screen.key}`}>
            <input id={`route-${screen.key}`} dir="ltr" aria-invalid={routeInvalid || undefined} aria-describedby={routeInvalid ? `route-error-${screen.key}` : undefined} className={inputClass} value={route} onChange={(e) => setRoute(e.target.value)} placeholder="/property-management/today" />
          </Field>
          {routeInvalid && <p id={`route-error-${screen.key}`} className="text-sm text-[#8E2F22]">{T('يبدأ العنوان بـ / ولا يحوي مسافات، مثل /property-management/today', 'The address starts with / and has no spaces, like /property-management/today')}</p>}
          <button type="submit" className={outlineButton} disabled={busy}>{T('حفظ العنوان', 'Save the address')}</button>
        </form>
      )}
      {addingView && <NewView source={source} screen={screen} onSaved={() => { setAddingView(false); reload(); }} />}
    </li>
  );
}

function NewView({ source, screen, onSaved }: { source: HqSource; screen: DevScreen; onSaved: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [labelAr, setLabelAr] = useState('');
  const [labelEn, setLabelEn] = useState('');
  const [name, setName] = useState('');
  const [viewKind, setViewKind] = useState('popup');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try { await saveView(source, { pageKey: screen.key, name: name.trim().toLowerCase(), labelAr, labelEn, viewKind }); onSaved(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-brand-earth/15 p-3" noValidate>
      <Choices label={T('النوع', 'Kind')} value={viewKind} onChange={setViewKind} options={[
        { value: 'popup', label: T('نافذة منبثقة', 'Pop-up') }, { value: 'drawer', label: T('درج جانبي', 'Drawer') }, { value: 'dialog', label: T('مربع حوار', 'Dialog') }, { value: 'other', label: T('غير ذلك', 'Other') },
      ]} />
      <Field label={T('الاسم بالعربية', 'Arabic name')} htmlFor={`view-ar-${screen.key}`}><input id={`view-ar-${screen.key}`} className={inputClass} value={labelAr} onChange={(e) => setLabelAr(e.target.value)} maxLength={200} /></Field>
      <Field label={T('الاسم بالإنجليزية', 'English name')} htmlFor={`view-en-${screen.key}`}><input id={`view-en-${screen.key}`} dir="ltr" className={inputClass} value={labelEn} onChange={(e) => setLabelEn(e.target.value)} maxLength={200} /></Field>
      <Field label={T('مفتاح قصير (حروف لاتينية وشرطات)', 'Short key (letters and dashes)')} hint="renew-dialog" htmlFor={`view-key-${screen.key}`}>
        <input id={`view-key-${screen.key}`} dir="ltr" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </Field>
      {error && <Notice tone="danger">{error}</Notice>}
      <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('إضافة النافذة', 'Add the view')}</button>
    </form>
  );
}

/** A screen no step uses: keep it (and why) or remove it, and a ticket for its removal. */
function Decision({ source, screen, navigate, onSaved }: { source: HqSource; screen: DevScreen; navigate: Navigate; onSaved: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [choice, setChoice] = useState<'undecided' | 'keep' | 'remove'>(screen.decision ?? 'undecided');
  const [note, setNote] = useState(screen.decisionNote);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      await decideScreen(source, screen.key, choice === 'undecided' ? null : choice, note);
      setMessage({ tone: 'success', text: T('حُفظ القرار.', 'Decision saved.') });
      onSaved();
    } catch (e) { setMessage({ tone: 'danger', text: refusal(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <p className={`text-base font-bold ${screen.decision === 'keep' ? '' : 'text-[#8E2F22]'}`}>
        {screen.decision === 'keep' ? T('لا تخدم خطوة — تقرر إبقاؤها', 'Serves no step — decided to keep')
          : screen.decision === 'remove' ? T('لا تخدم خطوة — تقرر إزالتها', 'Serves no step — decided to remove')
            : T('لا تخدم أي خطوة — مرشحة للإزالة', 'Serves no step — a candidate for removal')}
      </p>
      <Choices label={T('القرار', 'Decision')} value={choice} onChange={setChoice} options={[
        { value: 'undecided' as const, label: T('لم يُقرر', 'Not decided') }, { value: 'keep' as const, label: T('إبقاء', 'Keep') }, { value: 'remove' as const, label: T('إزالة', 'Remove') },
      ]} />
      {choice !== 'undecided' && (
        <Field label={choice === 'keep' ? T('لماذا تبقى', 'Why it stays') : T('ملاحظة (اختيارية)', 'Note (optional)')} htmlFor={`decision-${screen.key}`}>
          <input id={`decision-${screen.key}`} className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
        </Field>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={outlineButton} disabled={busy} onClick={() => void save()}><Busy busy={busy}>{null}</Busy>{T('حفظ القرار', 'Save the decision')}</button>
        {choice === 'remove' && (
          <HqLink className={quietButton} navigate={navigate} to={{ name: 'devTicket', id: 'new', ws: screen.workspace, targets: `screen:${screen.key}` }}>
            {screen.openTickets > 0 ? T('هدف إزالة آخر', 'Another removal goal') : T('إنشاء هدف لإزالتها', 'Create a goal to remove it')}
          </HqLink>
        )}
      </div>
    </div>
  );
}
