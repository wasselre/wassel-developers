// Everything gathered about a workspace: competitors, people met, interviews and meetings, our reports, files and
// links. One source can be linked to several workspaces, processes and steps.
import { Plus, Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { SOURCE_KINDS, loadSources, saveSource, type DevWorkspace, type SourceKind } from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Choices, Empty, Loaded, Notice, mainButton, outlineButton, useLoad } from '../ui';
import { Field, formatDate, inputClass, kindWords, useRefusal, useT } from './devUi';

export default function Sources({ source, workspace, navigate }: { source: HqSource; workspace: DevWorkspace; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const [kind, setKind] = useState<SourceKind | 'all'>('all');
  const [scope, setScope] = useState<'workspace' | 'all'>('workspace');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [state, reload] = useLoad(() => loadSources(source, {
    ...(kind !== 'all' ? { kind } : {}), ...(scope === 'workspace' ? { workspace: workspace.key } : {}), ...(query ? { search: query } : {}),
  }), [source, kind, scope, query, workspace.key]);
  return (
    <div className="space-y-5">
      <NewSource source={source} workspace={workspace} onSaved={(id) => navigate({ name: 'devSource', id })} />
      <div className="flex flex-wrap items-end gap-4">
        <Choices label={T('النوع', 'Kind')} value={kind} onChange={setKind}
          options={[{ value: 'all' as const, label: T('الكل', 'All') }, ...SOURCE_KINDS.map((value) => ({ value, label: T(...kindWords[value]) }))]} />
        <Choices label={T('المدى', 'Scope')} value={scope} onChange={setScope}
          options={[{ value: 'workspace' as const, label: T(`مرتبطة بـ ${workspace.nameAr}`, `Linked to ${workspace.nameEn}`) }, { value: 'all' as const, label: T('كل المصادر', 'Every source') }]} />
        <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); }}>
          <Field label={T('بحث', 'Search')} htmlFor="source-search"><input id="source-search" type="search" className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <button type="submit" className={outlineButton}><Search aria-hidden="true" size={18} />{T('ابحث', 'Search')}</button>
        </form>
      </div>
      <Loaded state={state} onRetry={reload}>{(rows) => rows.length === 0 ? (
        <Empty title={T('لا مصادر هنا بعد', 'No sources here yet')} hint={T('أضف منافساً أو شخصاً قابلته أو مقابلة أو تقريراً أو ملفاً أو رابطاً، واربطه بمساحة العمل أو بإجراء أو خطوة.', 'Add a competitor, a person met, an interview, a report, a file or a link, and link it to the workspace, a process or a step.')} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-2xl border border-brand-earth/20 bg-white p-4">
              <p className="text-sm font-bold text-brand-earth">{T(...kindWords[row.kind])}{row.consent?.status === 'given' ? T(' · وافق على التسجيل', ' · agreed to be recorded') : ''}</p>
              <HqLink to={{ name: 'devSource', id: row.id }} navigate={navigate} className="mt-1 block min-h-11 py-1 text-lg font-bold leading-7 text-brand-shade underline-offset-4 hover:underline">{row.title}</HqLink>
              {row.summaryStart && <p className="mt-1 line-clamp-2 text-base leading-7 text-brand-earth">{row.summaryStart}</p>}
              <p className="mt-2 text-sm text-brand-earth">
                {T('مرتبط بـ: ', 'Linked to: ')}{row.links.length ? row.links.map((link) => link.kind === 'workspace' ? (language === 'ar' ? link.labelAr : link.label) : link.label).filter(Boolean).join('، ') : T('لا شيء', 'nothing')}
                {' · '}<bdi>{formatDate(row.updatedAt, language)}</bdi>
              </p>
            </li>
          ))}
        </ul>
      )}</Loaded>
    </div>
  );
}

function NewSource({ source, workspace, onSaved }: { source: HqSource; workspace: DevWorkspace; onSaved: (id: string) => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SourceKind>('competitor');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" className={mainButton} onClick={() => setOpen(true)}><Plus aria-hidden="true" size={18} />{T('مصدر جديد', 'New source')}</button>;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const saved = await saveSource(source, {
        kind, title, ...(url.trim() ? { url: url.trim() } : {}),
        ...(kind === 'competitor' && url.trim() ? { details: { sites: [{ url: url.trim(), label: T('الموقع', 'Site') }] } } : {}),
        links: [{ kind: 'workspace', id: workspace.key }],
      });
      onSaved(saved.id);
    } catch (e) {
      setError(refusal(e));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-brand-earth/20 bg-white p-4" noValidate>
      <Choices label={T('نوع المصدر', 'Kind of source')} value={kind} onChange={setKind} options={SOURCE_KINDS.map((value) => ({ value, label: T(...kindWords[value]) }))} />
      <Field label={T('العنوان', 'Title')} htmlFor="new-source-title"><input id="new-source-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
      {(kind === 'competitor' || kind === 'link' || kind === 'report') && (
        <Field label={kind === 'link' ? T('الرابط', 'Address') : T('الرابط (اختياري)', 'Address (optional)')} htmlFor="new-source-url">
          <input id="new-source-url" dir="ltr" inputMode="url" className={inputClass} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        </Field>
      )}
      <p className="text-sm leading-6 text-brand-earth">{T(`يُربط بـ ${workspace.nameAr}. تضيف التفاصيل والملفات والموافقة في صفحته بعد الإضافة.`, `It is linked to ${workspace.nameEn}. Details, files and consent are added on its page next.`)}</p>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('إضافة', 'Add')}</button>
        <button type="button" className={outlineButton} onClick={() => setOpen(false)}>{T('إلغاء', 'Cancel')}</button>
      </div>
    </form>
  );
}
