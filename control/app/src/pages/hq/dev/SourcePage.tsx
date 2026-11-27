// One source: what it is, its details by kind, the person's agreement (people and interviews), its files and
// recordings with the transcript, and every workspace, process and step it is linked to.
import { ArrowRight, Download, Link2, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  deleteFile, deleteOwned, linkSource, loadProcess, loadProcesses, loadSource, loadSources, loadWorkspaces, saveSource,
  saveTranscript, transcribe, unlinkSource, uploadFile, type DevFile, type DevSource, type DevWorkspace, type FileRole,
} from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Choices, Empty, Loaded, Notice, PageTitle, dangerButton, dangerStyle, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { Field, FileButton, Meta, PickOne, Section, formatDate, inputClass, kindWords, useFileLinks, useRefusal, useT } from './devUi';

type Ctx = { spaces: DevWorkspace[]; people: { id: string; title: string }[] };

export default function SourcePage({ source, id, navigate }: { source: HqSource; id: string; navigate: Navigate }) {
  const T = useT();
  const [state, reload, replace] = useLoad(async () => {
    const [item, spaces, people] = await Promise.all([loadSource(source, id), loadWorkspaces(source), loadSources(source, { kind: 'person' })]);
    return { item, ctx: { spaces, people: people.map((p) => ({ id: p.id, title: p.title })) } };
  }, [source, id]);
  return (
    <Loaded state={state} onRetry={reload} missing={<Empty title={T('المصدر غير موجود', 'Source not found')} hint={T('ربما حُذف.', 'It may have been deleted.')} />}>
      {({ item, ctx }) => <SourceView source={source} item={item} ctx={ctx} navigate={navigate} reload={reload} onSaved={(next) => replace({ item: next, ctx })} />}
    </Loaded>
  );
}

function SourceView({ source, item, ctx, navigate, reload, onSaved }: { source: HqSource; item: DevSource; ctx: Ctx; navigate: Navigate; reload: () => void; onSaved: (item: DevSource) => void }) {
  const T = useT();
  const { language } = useHqText();
  const home = item.links.find((link) => link.workspace)?.workspace ?? undefined;
  return (
    <div className="space-y-5">
      <HqLink to={{ name: 'dev', ws: home, tab: 'sources' }} navigate={navigate} className={`${quietButton} -ms-4`}>
        <ArrowRight aria-hidden="true" size={18} className="ltr:rotate-180" />{T('المصادر', 'Sources')}
      </HqLink>
      <PageTitle title={item.title} />
      <Meta className="-mt-3 text-base text-brand-earth" parts={[T(...kindWords[item.kind]), item.createdByEmail ? `${T('أضافه', 'Added by')} ${item.createdByEmail}` : null, formatDate(item.createdAt, language)]} />
      <Details source={source} item={item} ctx={ctx} onSaved={onSaved} />
      {(item.kind === 'person' || item.kind === 'interview') && <Consent source={source} item={item} onSaved={onSaved} />}
      <Files source={source} item={item} reload={reload} />
      {item.kind === 'interview' && <Transcript source={source} item={item} reload={reload} onSaved={onSaved} />}
      <Links source={source} item={item} ctx={ctx} navigate={navigate} reload={reload} />
      <DeleteSource source={source} item={item} navigate={navigate} home={home} />
    </div>
  );
}

function Details({ source, item, ctx, onSaved }: { source: HqSource; item: DevSource; ctx: Ctx; onSaved: (item: DevSource) => void }) {
  const T = useT();
  const refusal = useRefusal();
  const d = item.details as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const [title, setTitle] = useState(item.title);
  const [url, setUrl] = useState(item.url ?? '');
  const [summary, setSummary] = useState(item.summary);
  const [sites, setSites] = useState(Array.isArray(d.sites) ? d.sites.map((s: { url: string; label?: string }) => s.label ? `${s.url} ${s.label}` : s.url).join('\n') : '');
  const [fields, setFields] = useState<Record<string, string>>(Object.fromEntries(Object.entries(d).filter(([key]) => key !== 'sites').map(([key, value]) => [key, String(value)])));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const set = (key: string) => (value: string) => setFields((current) => ({ ...current, [key]: value }));
  const text = (key: string, label: string, hint?: string) => (
    <Field key={key} label={label} hint={hint} htmlFor={`source-${key}`}><input id={`source-${key}`} className={inputClass} value={fields[key] ?? ''} onChange={(e) => set(key)(e.target.value)} maxLength={1000} /></Field>
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setMessage(null);
    const details: Record<string, unknown> = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    if (item.kind === 'competitor') {
      details.sites = sites.split('\n').map((line: string) => line.trim()).filter(Boolean).map((line: string) => {
        const [address, ...rest] = line.split(/\s+/);
        return rest.length ? { url: address, label: rest.join(' ') } : { url: address };
      });
    }
    try {
      onSaved(await saveSource(source, { id: item.id, version: item.version, title, url: url.trim() || null, summary, details }));
      setMessage({ tone: 'success', text: T('حُفظ المصدر.', 'Source saved.') });
    } catch (e) {
      setMessage({ tone: 'danger', text: refusal(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate>
      <Section title={T('التفاصيل', 'Details')}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <Field label={T('العنوان', 'Title')} htmlFor="source-title"><input id="source-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
            <Field label={T('الرابط', 'Address')} htmlFor="source-url"><input id="source-url" dir="ltr" inputMode="url" className={inputClass} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></Field>
            {item.kind === 'competitor' && (
              <>
                <Field label={T('مواقعه وصفحاته (رابط في كل سطر، ويمكن بعده وصف)', 'Its sites and pages (one address per line, optionally followed by a label)')} htmlFor="source-sites">
                  <textarea id="source-sites" dir="ltr" rows={4} className={inputClass} value={sites} onChange={(e) => setSites(e.target.value)} />
                </Field>
                {text('country', T('البلد', 'Country'))}
              </>
            )}
            {item.kind === 'person' && (
              <>
                <Choices label={T('من هو', 'Who they are')} value={fields.person_kind ?? 'operator'} onChange={set('person_kind')}
                  options={[{ value: 'operator', label: T('مشغّل يعمل في المجال', 'An operator in the field') }, { value: 'expert', label: T('خبير', 'An expert') }, { value: 'other', label: T('غير ذلك', 'Other') }]} />
                {text('role', T('دوره', 'Their role'))}
                {text('organisation', T('جهته', 'Their organisation'))}
                {text('contact', T('للتواصل', 'Contact'), T('لا تكتب ما لم يوافق الشخص على حفظه.', 'Only what the person agreed to have kept.'))}
              </>
            )}
            {item.kind === 'interview' && (
              <>
                {text('held_on', T('التاريخ (YYYY-MM-DD)', 'Date (YYYY-MM-DD)'))}
                <Choices label={T('كيف تمت', 'How it was held')} value={fields.medium ?? 'in_person'} onChange={set('medium')}
                  options={[{ value: 'in_person', label: T('حضورياً', 'In person') }, { value: 'call', label: T('اتصال', 'Call') }, { value: 'video', label: T('فيديو', 'Video') }, { value: 'other', label: T('غير ذلك', 'Other') }]} />
                <PickOne id="source-person" label={T('مع من', 'With whom')} value={fields.person_source ?? ''} onChange={set('person_source')} emptyLabel={T('لم يُحدد', 'Not set')}
                  options={ctx.people.map((p) => ({ value: p.id, label: p.title }))} />
                {text('participants', T('الحاضرون', 'Participants'))}
              </>
            )}
            {item.kind === 'report' && text('author', T('كاتبه', 'Written by'))}
          </div>
          <Field label={item.kind === 'report' ? T('التقرير (يمكن أن يكون Markdown)', 'The report (Markdown is fine)') : T('الملاحظات والملخص', 'Notes and summary')} htmlFor="source-summary">
            <textarea id="source-summary" rows={14} className={inputClass} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </Field>
        </div>
        {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
        <button type="submit" className={`${mainButton} mt-4`} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('حفظ المصدر', 'Save the source')}</button>
      </Section>
    </form>
  );
}

function Consent({ source, item, onSaved }: { source: HqSource; item: DevSource; onSaved: (item: DevSource) => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [status, setStatus] = useState<string>(item.consent?.status ?? 'not_asked');
  const [how, setHow] = useState<string>(item.consent?.how ?? 'verbal');
  const [on, setOn] = useState(item.consent?.on ?? '');
  const [note, setNote] = useState(item.consent?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      onSaved(await saveSource(source, { id: item.id, version: item.version, consent: { status, how: status === 'given' ? how : null, on: on.trim() || null, note } }));
      setMessage({ tone: 'success', text: T('حُفظت الموافقة.', 'Agreement saved.') });
    } catch (e) {
      // The refused choice is not what is saved: show the saved agreement again.
      setStatus(item.consent?.status ?? 'not_asked');
      setHow(item.consent?.how ?? 'verbal');
      setMessage({ tone: 'danger', text: refusal(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate>
      <Section title={T('موافقة الشخص', "The person's agreement")}>
        <p className="mb-3 text-base leading-7 text-brand-earth">{T('هل وافق على تسجيله وحفظ ما قاله والاقتباس منه؟ لا يُحفظ تسجيل إلا بموافقة.', 'Did they agree to be recorded and to have what they said kept and quoted? No recording is kept without it.')}</p>
        <div className="space-y-4">
          <Choices label={T('الموافقة', 'Agreement')} value={status} onChange={setStatus}
            options={[{ value: 'given', label: T('وافق', 'Agreed') }, { value: 'refused', label: T('رفض', 'Refused') }, { value: 'not_asked', label: T('لم يُسأل بعد', 'Not asked yet') }]} />
          {status === 'given' && (
            <Choices label={T('كيف وافق', 'How they agreed')} value={how} onChange={setHow}
              options={[{ value: 'verbal', label: T('شفهياً', 'Spoken') }, { value: 'written', label: T('كتابةً', 'In writing') }, { value: 'recorded', label: T('في التسجيل نفسه', 'In the recording itself') }]} />
          )}
          <Field label={T('التاريخ (YYYY-MM-DD)', 'Date (YYYY-MM-DD)')} htmlFor="consent-on"><input id="consent-on" dir="ltr" className={inputClass} value={on} onChange={(e) => setOn(e.target.value)} maxLength={10} /></Field>
          <Field label={T('ملاحظة (مثلاً: دون ذكر اسمه)', 'Note (for example: without naming them)')} htmlFor="consent-note"><input id="consent-note" className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} /></Field>
        </div>
        {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
        <button type="submit" className={`${outlineButton} mt-4`} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('حفظ الموافقة', 'Save the agreement')}</button>
      </Section>
    </form>
  );
}

function Files({ source, item, reload }: { source: HqSource; item: DevSource; reload: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const roles: { value: FileRole; label: string }[] = [
    { value: 'attachment', label: T('ملف', 'File') },
    { value: 'screenshot', label: T('لقطة شاشة', 'Screenshot') },
    ...(item.kind === 'interview' ? [{ value: 'recording' as FileRole, label: T('تسجيل صوتي أو مرئي', 'Audio or video recording') }] : []),
  ];
  const [role, setRole] = useState<FileRole>(item.kind === 'interview' ? 'recording' : 'attachment');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const links = useFileLinks(source, item.files.map((file) => file.path));
  const accept = role === 'recording' ? 'audio/*,video/*' : role === 'screenshot' ? 'image/png,image/jpeg,image/webp' : undefined;
  return (
    <Section title={T('الملفات', 'Files')}>
      {item.files.length === 0 && <p className="mb-3 text-base text-brand-earth">{T('لا ملفات بعد.', 'No files yet.')}</p>}
      <ul className="mb-4 grid gap-3 md:grid-cols-2">
        {item.files.map((file) => <FileCard key={file.id} file={file} link={links[file.path]} busy={busy} onDelete={async () => {
          setBusy(true); setError(null);
          try { await deleteFile(source, file.id); reload(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
        }} />)}
      </ul>
      <div className="space-y-3">
        <Choices label={T('نوع الملف', 'Kind of file')} value={role} onChange={setRole} options={roles} />
        {role === 'recording' && item.consent?.status !== 'given' && <Notice tone="danger">{T('سجّل موافقة الشخص أعلاه قبل رفع التسجيل.', "Record the person's agreement above before uploading the recording.")}</Notice>}
        {error && <Notice tone="danger">{error}</Notice>}
        <FileButton label={T('رفع ملف', 'Upload a file')} accept={accept} busy={busy} disabled={role === 'recording' && item.consent?.status !== 'given'} onFile={async (file) => {
          setBusy(true); setError(null);
          try { await uploadFile(source, file, { kind: 'source', id: item.id, role }); reload(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
        }} />
        <p className="text-sm leading-6 text-brand-earth">{T('تُحفظ الملفات في مخزن خاص بمقر وصل لا يفتحه إلا من يستخدم مساحة التطوير. حتى 50 ميجابايت.', 'Files are kept in a private HQ store that only development-space users can open. Up to 50 MB.')}</p>
      </div>
    </Section>
  );
}

export function FileCard({ file, link, busy, onDelete }: { file: DevFile; link?: string; busy: boolean; onDelete: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const [asking, setAsking] = useState(false);
  return (
    <li className="space-y-2 rounded-xl border border-brand-earth/15 p-3">
      {link && file.mime.startsWith('image/') && <img src={link} alt={file.name} className="max-h-60 w-full rounded-lg object-contain" loading="lazy" />}
      {link && file.mime.startsWith('audio/') && <audio controls preload="none" src={link} className="w-full" aria-label={file.name} />}
      {link && file.mime.startsWith('video/') && <video controls preload="none" src={link} className="max-h-72 w-full rounded-lg" aria-label={file.name} />}
      <p className="break-all text-base font-bold" dir="auto">{file.name}</p>
      <Meta parts={[`${Math.max(1, Math.round(file.size / 1024))} KB`, file.createdByEmail, formatDate(file.createdAt, language)]} />
      <div className="flex flex-wrap gap-2">
        {link && <a className={outlineButton} href={link} download={file.name} target="_blank" rel="noreferrer"><Download aria-hidden="true" size={18} />{T('تنزيل', 'Download')}</a>}
        {!asking
          ? <button type="button" className={quietButton} disabled={busy} onClick={() => setAsking(true)}><Trash2 aria-hidden="true" size={18} />{T('حذف', 'Delete')}</button>
          : <>
            <button type="button" className={`${dangerButton} border border-[#8E2F22]`} style={dangerStyle} disabled={busy} onClick={onDelete}>{T('نعم، احذف الملف', 'Yes, delete the file')}</button>
            <button type="button" className={outlineButton} onClick={() => setAsking(false)}>{T('إبقاء', 'Keep')}</button>
          </>}
      </div>
    </li>
  );
}

function Transcript({ source, item, reload, onSaved }: { source: HqSource; item: DevSource; reload: () => void; onSaved: (item: DevSource) => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [text, setText] = useState(item.transcript);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const recordings = item.files.filter((file) => file.role === 'recording' || file.mime.startsWith('audio/') || file.mime.startsWith('video/'));
  useEffect(() => { setText(item.transcript); }, [item.transcript]);
  // While the transcriber works, ask every 15 seconds whether it is done.
  useEffect(() => {
    if (item.transcriptStatus !== 'pending') return undefined;
    const timer = setInterval(() => { void transcribe(source, item.id).then((result) => { if (result.status !== 'pending') reload(); }).catch(() => undefined); }, 15_000);
    return () => clearInterval(timer);
  }, [item.transcriptStatus, item.id, source, reload]);
  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true); setMessage(null);
    try { await work(); if (done) setMessage({ tone: 'success', text: done }); reload(); } catch (e) { setMessage({ tone: 'danger', text: refusal(e) }); } finally { setBusy(false); }
  };
  const statusText = {
    none: T('لا يوجد نص بعد.', 'No transcript yet.'),
    pending: T('يجري تحويل التسجيل إلى نص… تتحدث الصفحة وحدها.', 'The recording is being transcribed… this page updates itself.'),
    done: T(`النص جاهز (${formatDate(item.transcriptAt, language)}).`, `Transcript ready (${formatDate(item.transcriptAt, language)}).`),
    failed: T(`تعذّر التحويل: ${item.transcriptError ?? ''}`, `Transcription failed: ${item.transcriptError ?? ''}`),
  }[item.transcriptStatus];
  return (
    <Section title={T('النص المكتوب للمقابلة', 'Interview transcript')}>
      <p className="mb-3 text-base" role="status">{statusText}</p>
      {recordings.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {recordings.map((file) => (
            <button key={file.id} type="button" className={outlineButton} disabled={busy || item.transcriptStatus === 'pending' || item.consent?.status !== 'given'}
              onClick={() => act(() => transcribe(source, item.id, file.id), T('أُرسل التسجيل للتحويل.', 'Sent to the transcriber.'))}>
              <RefreshCw aria-hidden="true" size={18} />{T(`تحويل «${file.name}» إلى نص`, `Transcribe “${file.name}”`)}
            </button>
          ))}
          {item.transcriptStatus === 'pending' && <button type="button" className={quietButton} disabled={busy} onClick={() => act(() => transcribe(source, item.id))}>{T('تحقق الآن', 'Check now')}</button>}
        </div>
      )}
      <form onSubmit={(event) => { event.preventDefault(); void act(async () => onSaved(await saveTranscript(source, item.id, text)), T('حُفظ النص.', 'Transcript saved.')); }} noValidate>
        <Field label={T('النص (يمكن لصقه أو كتابته أو تركه لـ Claude)', 'Transcript (paste, type or leave to Claude)')} htmlFor="source-transcript">
          <textarea id="source-transcript" rows={10} dir="auto" className={inputClass} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        {message && <div className="mt-3"><Notice tone={message.tone}>{message.text}</Notice></div>}
        <button type="submit" className={`${outlineButton} mt-3`} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('حفظ النص', 'Save the transcript')}</button>
      </form>
    </Section>
  );
}

function Links({ source, item, ctx, navigate, reload }: { source: HqSource; item: DevSource; ctx: Ctx; navigate: Navigate; reload: () => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [kind, setKind] = useState<'workspace' | 'process' | 'step'>('workspace');
  // Start on the workspace the source already belongs to, else the first one.
  const own = item.links.find((link) => link.kind === 'workspace')?.id;
  const [ws, setWs] = useState(ctx.spaces.find((space) => space.key === own)?.key ?? ctx.spaces[0]?.key ?? 'property');
  const [processes, setProcesses] = useState<{ id: string; title: string }[]>([]);
  const [processId, setProcessId] = useState('');
  const [steps, setSteps] = useState<{ id: string; title: string }[]>([]);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (kind === 'workspace') return;
    let current = true;
    void loadProcesses(source, ws).then((rows) => { if (current) setProcesses(rows.map((p) => ({ id: p.id, title: p.title }))); }).catch(() => setProcesses([]));
    return () => { current = false; };
  }, [source, ws, kind]);
  useEffect(() => {
    if (kind !== 'step' || !processId) { setSteps([]); return; }
    let current = true;
    void loadProcess(source, processId).then((p) => { if (current) setSteps(p.stepList.map((s) => ({ id: s.id, title: s.title }))); }).catch(() => setSteps([]));
    return () => { current = false; };
  }, [source, processId, kind]);
  const chosen = kind === 'workspace' ? ws : kind === 'process' ? processId : target;
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); setTarget(''); reload(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  const wsName = (key: string | null) => { const s = ctx.spaces.find((x) => x.key === key); return s ? (language === 'ar' ? s.nameAr : s.nameEn) : key ?? ''; };
  return (
    <Section title={T('مرتبط بـ', 'Linked to')}>
      {item.links.length === 0 && <p className="mb-3 text-base text-brand-earth">{T('غير مرتبط بشيء بعد.', 'Not linked to anything yet.')}</p>}
      <ul className="mb-4 space-y-1">
        {item.links.map((link) => (
          <li key={`${link.kind}:${link.id}`} className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-brand-earth">{link.kind === 'workspace' ? T('مساحة عمل', 'Workspace') : link.kind === 'process' ? T('إجراء', 'Process') : T('خطوة', 'Step')}</span>
            {link.kind === 'workspace'
              ? <HqLink to={{ name: 'dev', ws: link.id }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">{wsName(link.id)}</HqLink>
              : link.processId
                ? <HqLink to={{ name: 'devProcess', id: link.processId }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">{link.label ?? '—'}</HqLink>
                : <span>{link.label ?? '—'}</span>}
            {link.kind !== 'workspace' && <span className="text-sm text-brand-earth">{wsName(link.workspace)}</span>}
            <button type="button" className={quietButton} disabled={busy} onClick={() => act(() => unlinkSource(source, item.id, link.kind, link.id))} aria-label={T('إزالة الربط', 'Remove the link')}><X aria-hidden="true" size={18} /></button>
          </li>
        ))}
      </ul>
      <div className="space-y-3 rounded-xl border border-brand-earth/15 p-4">
        <Choices label={T('ربط بـ', 'Link to')} value={kind} onChange={(value) => { setKind(value); setTarget(''); setProcessId(''); }}
          options={[{ value: 'workspace' as const, label: T('مساحة عمل', 'A workspace') }, { value: 'process' as const, label: T('إجراء', 'A process') }, { value: 'step' as const, label: T('خطوة', 'A step') }]} />
        <PickOne id="link-workspace" label={T('مساحة العمل', 'Workspace')} value={ws} onChange={(value) => { setWs(value); setProcessId(''); setTarget(''); }}
          options={ctx.spaces.map((s) => ({ value: s.key, label: language === 'ar' ? s.nameAr : s.nameEn }))} />
        {kind !== 'workspace' && <PickOne id="link-process" label={T('الإجراء', 'Process')} value={processId} onChange={(value) => { setProcessId(value); setTarget(''); }} options={processes.map((p) => ({ value: p.id, label: p.title }))} />}
        {kind !== 'workspace' && processes.length === 0 && <p className="text-sm text-brand-earth">{T('لا إجراءات في هذه المساحة بعد.', 'No processes in this workspace yet.')}</p>}
        {kind === 'step' && processId && <PickOne id="link-step" label={T('الخطوة', 'Step')} value={target} onChange={setTarget} options={steps.map((s) => ({ value: s.id, label: s.title }))} />}
        {error && <Notice tone="danger">{error}</Notice>}
        <button type="button" className={outlineButton} disabled={busy || !chosen} onClick={() => act(() => linkSource(source, item.id, kind, chosen))}><Link2 aria-hidden="true" size={18} />{T('ربط', 'Link')}</button>
      </div>
    </Section>
  );
}

function DeleteSource({ source, item, navigate, home }: { source: HqSource; item: DevSource; navigate: Navigate; home?: string }) {
  const T = useT();
  const refusal = useRefusal();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) return <button type="button" className={quietButton} onClick={() => setAsking(true)}><Trash2 aria-hidden="true" size={18} />{T('حذف المصدر', 'Delete the source')}</button>;
  return (
    <div className="space-y-2 rounded-xl p-4" style={dangerStyle} role="alert">
      <p>{T('يُحذف المصدر وملفاته وتسجيلاته وروابطه. لا يمكن التراجع.', 'The source, its files, recordings and links go. This cannot be undone.')}</p>
      {error && <p>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${dangerButton} border border-[#8E2F22]`} disabled={busy} onClick={async () => {
          setBusy(true);
          try { await deleteOwned(source, 'source.delete', { id: item.id }); navigate({ name: 'dev', ws: home, tab: 'sources' }); } catch (e) { setError(refusal(e)); setBusy(false); }
        }}>{T('نعم، احذف المصدر', 'Yes, delete the source')}</button>
        <button type="button" className={outlineButton} onClick={() => setAsking(false)}>{T('إبقاء المصدر', 'Keep the source')}</button>
      </div>
    </div>
  );
}
