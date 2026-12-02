// One development ticket: what is wrong and how to check it is fixed, the steps or processes it concerns, the
// mockup (a standalone HTML file shown in a sandboxed frame), a video or voice note, files and comments.
import { ArrowRight, Mic, Square, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  TICKET_STATUSES, commentTicket, deleteOwned, fileText, loadOperators, loadProcess, loadProcesses, loadScreens, loadTicket, saveTicket,
  uploadFile, deleteFile, type DevFile, type DevTicket, type DevTicketTarget, type FileRole, type TicketStatus,
} from '../../../data/dev';
import type { HqSource } from '../../../data/hq';
import { useHqText } from '../../../hqI18n';
import { formatNumber } from '../../../i18n';
import { HqLink, type Navigate } from '../routes';
import { Busy, Choices, Empty, Loaded, Notice, PageTitle, dangerButton, dangerStyle, mainButton, outlineButton, quietButton, useLoad } from '../ui';
import { FileCard } from './SourcePage';
import { Field, FileButton, Meta, PickOne, ScreenPicture, Section, formatDate, inputClass, screenLabel, ticketWords, useFileLinks, useRefusal, useT } from './devUi';

type Ctx = { operators: { id: string; email: string }[] };

export default function TicketPage({ source, id, ws, targets, navigate }: { source: HqSource; id: string; ws?: string; targets?: string; navigate: Navigate }) {
  const T = useT();
  const [state, reload, replace] = useLoad(async () => {
    const operators = await loadOperators(source);
    if (id === 'new') return { ticket: null, targets: await resolveTargets(source, ws ?? 'property', targets), ctx: { operators } };
    return { ticket: await loadTicket(source, id), targets: [] as DevTicketTarget[], ctx: { operators } };
  }, [source, id, ws, targets]);
  return (
    <Loaded state={state} onRetry={reload} missing={<Empty title={T('التذكرة غير موجودة', 'Ticket not found')} hint={T('ربما حُذفت.', 'It may have been deleted.')} />}>
      {(data) => data.ticket
        ? <TicketView source={source} ticket={data.ticket} ctx={data.ctx} navigate={navigate} reload={reload} onSaved={(ticket) => replace({ ...data, ticket })} />
        : <NewTicket source={source} ws={ws ?? 'property'} initial={data.targets} ctx={data.ctx} navigate={navigate} />}
    </Loaded>
  );
}

/** The selection a new ticket starts from ("step:<id>,process:<id>"), with titles, all in the workspace. */
async function resolveTargets(source: HqSource, ws: string, raw?: string): Promise<DevTicketTarget[]> {
  const parts = (raw ?? '').split(',').map((part) => [part.slice(0, part.indexOf(':')), part.slice(part.indexOf(':') + 1)]);
  const wanted = parts.filter(([kind, value]) => (kind === 'step' || kind === 'process') && /^[0-9a-f-]{36}$/i.test(value ?? ''));
  const screenKeys = parts.filter(([kind, value]) => kind === 'screen' && /^[a-z][a-z0-9_/-]{0,160}$/.test(value ?? '')).map(([, value]) => value!);
  const result: DevTicketTarget[] = [];
  if (screenKeys.length) {
    const screens = await loadScreens(source, { includeRetired: true });
    for (const key of screenKeys) {
      const screen = screens.find((item) => item.key === key);
      if (screen) result.push({ kind: 'screen', id: screen.key, title: `${screen.labelAr} · ${screen.labelEn}`, processId: null });
    }
  }
  if (!wanted.length) return result;
  const processes = await loadProcesses(source, ws);
  for (const [, value] of wanted.filter(([kind]) => kind === 'process')) {
    const found = processes.find((p) => p.id === value);
    if (found) result.push({ kind: 'process', id: found.id, title: found.title, processId: found.id });
  }
  const stepIds = new Set(wanted.filter(([kind]) => kind === 'step').map(([, value]) => value!));
  if (stepIds.size) {
    const details = await Promise.all(processes.filter((p) => p.steps > 0).map((p) => loadProcess(source, p.id)));
    for (const detail of details) for (const step of detail.stepList) {
      if (stepIds.has(step.id)) result.push({ kind: 'step', id: step.id, title: `${detail.title} · ${step.title}`, processId: detail.id });
    }
  }
  return result;
}

function Targets({ targets, onRemove, navigate }: { targets: DevTicketTarget[]; onRemove?: (target: DevTicketTarget) => void; navigate: Navigate }) {
  const T = useT();
  if (!targets.length) return <p className="text-base text-brand-earth">{T('لا تخص خطوة أو عملية بعينها. افتح التذكرة من اللوحة لتربطها بالمحدد.', 'Not on a particular step or process. Open a ticket from the board to tie it to a selection.')}</p>;
  return (
    <ul className="space-y-1">
      {targets.map((target) => (
        <li key={`${target.kind}:${target.id}`} className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-brand-earth">{target.kind === 'step' ? T('خطوة', 'Step') : target.kind === 'screen' ? T('شاشة', 'Screen') : T('عملية', 'Process')}</span>
          {target.processId
            ? <HqLink to={{ name: 'devProcess', id: target.processId }} navigate={navigate} className="min-h-11 py-2 font-bold underline-offset-4 hover:underline">{target.processTitle ? `${target.processTitle} · ${target.title ?? ''}` : target.title ?? '—'}</HqLink>
            : <span>{target.title ?? '—'}</span>}
          {onRemove && <button type="button" className={quietButton} onClick={() => onRemove(target)} aria-label={T(`إزالة ${target.title ?? ''}`, `Remove ${target.title ?? ''}`)}><X aria-hidden="true" size={18} /></button>}
        </li>
      ))}
    </ul>
  );
}

function NewTicket({ source, ws, initial, ctx, navigate }: { source: HqSource; ws: string; initial: DevTicketTarget[]; ctx: Ctx; navigate: Navigate }) {
  const T = useT();
  const refusal = useRefusal();
  const [targets, setTargets] = useState(initial);
  const [title, setTitle] = useState('');
  const [problem, setProblem] = useState('');
  const [checkText, setCheckText] = useState('');
  const [assignee, setAssignee] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Everything missing is said at once (design rule P7.4), before anything is sent.
    const missing = [
      title.trim().length < 3 ? T('عنواناً من ثلاثة أحرف على الأقل', 'a title of at least three characters') : null,
      !problem.trim() ? T('ما المشكلة', 'what is wrong') : null,
    ].filter(Boolean);
    if (missing.length) {
      setError(T(`أكمل قبل الفتح: ${missing.join('، و')}.`, `Fill in before opening: ${missing.join(', and ')}.`));
      document.getElementById(title.trim().length < 3 ? 'ticket-title' : 'ticket-problem')?.focus();
      return;
    }
    setBusy(true); setError(null);
    try {
      const saved = await saveTicket(source, { workspace: ws, title, problem, checkText, ...(assignee ? { assignee } : {}), targets: targets.map((t) => ({ kind: t.kind, id: t.id })) });
      navigate({ name: 'devTicket', id: saved.id });
    } catch (e) {
      setError(refusal(e));
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <HqLink to={{ name: 'dev', ws, tab: 'tickets' }} navigate={navigate} className={`${quietButton} -ms-4`}><ArrowRight aria-hidden="true" size={18} className="ltr:rotate-180" />{T('التذاكر', 'Tickets')}</HqLink>
      <PageTitle title={T('تذكرة جديدة', 'New ticket')} hint={T('صغيرة؟ جملة ولقطة شاشة تكفي. تدفق جديد؟ أضف نموذجاً (Mockup) بعد الحفظ.', 'Small? A sentence and a screenshot are enough. A new flow? Add a mockup after saving.')} />
      <form onSubmit={submit} noValidate className="space-y-5">
        <Section title={T('تخص', 'Concerns')}><Targets targets={targets} navigate={navigate} onRemove={(t) => setTargets((current) => current.filter((x) => x !== t))} /></Section>
        <Section title={T('التذكرة', 'The ticket')}>
          <div className="space-y-4">
            <Field label={T('العنوان (مطلوب)', 'Title (required)')} htmlFor="ticket-title"><input id="ticket-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus /></Field>
            <Field label={T('ما المشكلة (مطلوب)', 'What is wrong (required)')} htmlFor="ticket-problem"><textarea id="ticket-problem" rows={5} className={inputClass} value={problem} onChange={(e) => setProblem(e.target.value)} /></Field>
            <Field label={T('كيف نتحقق أنها حُلّت', 'How to check it is fixed')} hint={T('مثلاً: على شركة الاختبار، سجّل دفعة نقدية وتأكد من ظهورها في كشف المالك.', 'For example: on the test company, record a cash payment and check it shows on the owner statement.')} htmlFor="ticket-check">
              <textarea id="ticket-check" rows={3} className={inputClass} value={checkText} onChange={(e) => setCheckText(e.target.value)} />
            </Field>
            <PickOne id="ticket-assignee" label={T('المسؤول', 'Assigned to')} value={assignee} onChange={setAssignee} emptyLabel={T('لا أحد بعد', 'Nobody yet')} options={ctx.operators.map((o) => ({ value: o.id, label: o.email }))} />
          </div>
          {error && <div className="mt-4"><Notice tone="danger">{error}</Notice></div>}
          <button type="submit" className={`${mainButton} mt-4`} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('فتح التذكرة', 'Open the ticket')}</button>
        </Section>
      </form>
    </div>
  );
}

function TicketView({ source, ticket, ctx, navigate, reload, onSaved }: { source: HqSource; ticket: DevTicket; ctx: Ctx; navigate: Navigate; reload: () => void; onSaved: (ticket: DevTicket) => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [title, setTitle] = useState(ticket.title);
  const [problem, setProblem] = useState(ticket.problem);
  const [checkText, setCheckText] = useState(ticket.checkText);
  const [status, setStatus] = useState<TicketStatus>(ticket.status);
  const [assignee, setAssignee] = useState(ticket.assignee ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      onSaved(await saveTicket(source, { id: ticket.id, version: ticket.version, title, problem, checkText, status, assignee: assignee || null }));
      setMessage({ tone: 'success', text: T('حُفظت التذكرة.', 'Ticket saved.') });
    } catch (e) {
      setMessage({ tone: 'danger', text: refusal(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <HqLink to={{ name: 'dev', ws: ticket.workspace, tab: 'tickets' }} navigate={navigate} className={`${quietButton} -ms-4`}><ArrowRight aria-hidden="true" size={18} className="ltr:rotate-180" />{T('التذاكر', 'Tickets')}</HqLink>
      <PageTitle title={`#${formatNumber(ticket.number, language)} ${ticket.title}`} />
      <Meta className="-mt-3 text-base text-brand-earth" parts={[ticket.createdByEmail ? `${T('فتحها', 'Opened by')} ${ticket.createdByEmail}` : null, formatDate(ticket.createdAt, language)]} />
      <Concerns source={source} ticket={ticket} navigate={navigate} onSaved={onSaved} />
      {(ticket.stepDetails.length > 0 || ticket.screenDetails.length > 0) && <BuilderDetails source={source} ticket={ticket} navigate={navigate} />}
      <form onSubmit={submit} noValidate>
        <Section title={T('التذكرة', 'The ticket')}>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <Field label={T('العنوان', 'Title')} htmlFor="ticket-title"><input id="ticket-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
              <Field label={T('ما المشكلة', 'What is wrong')} htmlFor="ticket-problem"><textarea id="ticket-problem" rows={6} className={inputClass} value={problem} onChange={(e) => setProblem(e.target.value)} /></Field>
              <Field label={T('كيف نتحقق أنها حُلّت', 'How to check it is fixed')} htmlFor="ticket-check"><textarea id="ticket-check" rows={4} className={inputClass} value={checkText} onChange={(e) => setCheckText(e.target.value)} /></Field>
            </div>
            <div className="space-y-4">
              <Choices label={T('الحالة', 'Status')} value={status} onChange={setStatus} options={TICKET_STATUSES.map((value) => ({ value, label: T(...ticketWords[value]) }))} />
              <PickOne id="ticket-assignee" label={T('المسؤول', 'Assigned to')} value={assignee} onChange={setAssignee} emptyLabel={T('لا أحد', 'Nobody')} options={ctx.operators.map((o) => ({ value: o.id, label: o.email }))} />
            </div>
          </div>
          {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
          <button type="submit" className={`${mainButton} mt-4`} disabled={busy}><Busy busy={busy}>{null}</Busy>{T('حفظ التذكرة', 'Save the ticket')}</button>
        </Section>
      </form>
      <Mockup source={source} ticket={ticket} reload={reload} />
      <Media source={source} ticket={ticket} reload={reload} />
      <Comments source={source} ticket={ticket} onSaved={onSaved} />
      <DeleteTicket source={source} ticket={ticket} navigate={navigate} />
    </div>
  );
}

function Mockup({ source, ticket, reload }: { source: HqSource; ticket: DevTicket; reload: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const [html, setHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    let current = true;
    setHtml(null);
    if (ticket.mockup) void fileText(source, ticket.mockup.path).then((text) => { if (current) setHtml(text); }).catch(() => { if (current) setError(T('تعذّر فتح النموذج.', 'The mockup could not be opened.')); });
    return () => { current = false; };
  }, [source, ticket.mockup?.path]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Section title={T('النموذج (Mockup)', 'Mockup')} actions={ticket.mockup ? <Choices label={T('العرض', 'Width')} value={wide ? 'wide' : 'phone'} onChange={(v) => setWide(v === 'wide')} options={[{ value: 'wide', label: T('حاسوب', 'Computer') }, { value: 'phone', label: T('جوال', 'Phone') }]} /> : undefined}>
      <p className="mb-3 text-sm leading-6 text-brand-earth">{T('ملف HTML مستقل يُعرض داخل إطار معزول لا يصل إلى مقر وصل ولا إلى بياناتك.', 'A standalone HTML file, shown in an isolated frame that cannot reach HQ or your data.')}</p>
      {ticket.mockup && html !== null && (
        <div className={wide ? '' : 'mx-auto w-[390px] max-w-full'}>
          <iframe title={T('نموذج التذكرة', 'Ticket mockup')} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" srcDoc={html} className="h-[640px] w-full rounded-xl border border-brand-earth/20 bg-white" />
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="mt-3">
        <FileButton label={ticket.mockup ? T('استبدال النموذج', 'Replace the mockup') : T('رفع نموذج HTML', 'Upload an HTML mockup')} accept=".html,.htm,text/html" busy={busy} onFile={async (file) => {
          setBusy(true); setError(null);
          try {
            const previous = ticket.mockup;
            const stored = await uploadFile(source, new File([file], file.name, { type: 'text/html' }), { kind: 'ticket', id: ticket.id, role: 'mockup' });
            await saveTicket(source, { id: ticket.id, mockupFile: stored.id });
            if (previous) await deleteFile(source, previous.id).catch(() => undefined);
            reload();
          } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
        }} />
      </div>
    </Section>
  );
}

function Media({ source, ticket, reload }: { source: HqSource; ticket: DevTicket; reload: () => void }) {
  const T = useT();
  const refusal = useRefusal();
  const files = ticket.files.filter((file) => file.id !== ticket.mockup?.id);
  const links = useFileLinks(source, files.map((file) => file.path));
  const [role, setRole] = useState<FileRole>('screenshot');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File, as: FileRole) => {
    setBusy(true); setError(null);
    try { await uploadFile(source, file, { kind: 'ticket', id: ticket.id, role: as }); reload(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  const accept = role === 'screenshot' ? 'image/png,image/jpeg,image/webp' : role === 'video' ? 'video/*' : role === 'voice' ? 'audio/*' : undefined;
  return (
    <Section title={T('فيديو وملاحظة صوتية وملفات', 'Video, voice note and files')}>
      {files.length === 0 && <p className="mb-3 text-base text-brand-earth">{T('لا شيء بعد.', 'Nothing yet.')}</p>}
      <ul className="mb-4 grid gap-3 md:grid-cols-2">
        {files.map((file: DevFile) => <FileCard key={file.id} file={file} link={links[file.path]} busy={busy} onDelete={async () => {
          setBusy(true); setError(null);
          try { await deleteFile(source, file.id); reload(); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
        }} />)}
      </ul>
      <div className="space-y-3">
        <Choices label={T('نوع الملف', 'Kind of file')} value={role} onChange={setRole} options={[
          { value: 'screenshot' as FileRole, label: T('لقطة شاشة', 'Screenshot') }, { value: 'video' as FileRole, label: T('فيديو', 'Video') },
          { value: 'voice' as FileRole, label: T('ملاحظة صوتية', 'Voice note') }, { value: 'attachment' as FileRole, label: T('ملف آخر', 'Other file') },
        ]} />
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <FileButton label={T('رفع ملف', 'Upload a file')} accept={accept} busy={busy} onFile={(file) => void upload(file, role)} />
          <VoiceRecorder busy={busy} onRecorded={(file) => void upload(file, 'voice')} />
        </div>
      </div>
    </Section>
  );
}

/** Records a voice note in the browser (where the microphone is allowed) and hands it over as a file. */
function VoiceRecorder({ busy, onRecorded }: { busy: boolean; onRecorded: (file: File) => void }) {
  const T = useT();
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
  const start = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      next.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const type = (next.mimeType || 'audio/webm').split(';')[0]!;
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        onRecorded(new File(chunks, `voice-note-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`, { type }));
      };
      recorder.current = next;
      next.start();
      setRecording(true);
    } catch {
      setError(T('لم يُسمح باستخدام الميكروفون.', 'The microphone was not allowed.'));
    }
  };
  const stop = () => { recorder.current?.stop(); setRecording(false); };
  return (
    <>
      {recording
        ? <button type="button" className={`${dangerButton} border border-[#8E2F22]`} style={dangerStyle} onClick={stop}><Square aria-hidden="true" size={18} />{T('إيقاف وحفظ التسجيل', 'Stop and keep the recording')}</button>
        : <button type="button" className={outlineButton} disabled={busy} onClick={() => void start()}><Mic aria-hidden="true" size={18} />{T('تسجيل ملاحظة صوتية', 'Record a voice note')}</button>}
      {recording && <p role="status" className="self-center text-base">{T('يجري التسجيل…', 'Recording…')}</p>}
      {error && <p role="alert" className="self-center text-base text-[#8E2F22]">{error}</p>}
    </>
  );
}

function Comments({ source, ticket, onSaved }: { source: HqSource; ticket: DevTicket; onSaved: (ticket: DevTicket) => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Section title={T('التعليقات', 'Comments')}>
      {ticket.commentList.length === 0 && <p className="mb-3 text-base text-brand-earth">{T('لا تعليقات بعد. اسأل هنا عن أي تفصيل.', 'No comments yet. Ask about any detail here.')}</p>}
      <ol className="mb-4 space-y-3">
        {ticket.commentList.map((comment) => (
          <li key={comment.id} className="rounded-xl border border-brand-earth/15 p-3">
            <Meta parts={[comment.authorEmail ?? '—', comment.via === 'connector' ? T('عبر Claude', 'via Claude') : null, formatDate(comment.at, language)]} />
            <p className="mt-1 whitespace-pre-wrap text-base leading-7" dir="auto">{comment.body}</p>
          </li>
        ))}
      </ol>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true); setError(null);
        try { onSaved(await commentTicket(source, ticket.id, body)); setBody(''); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
      }} noValidate>
        <Field label={T('تعليق جديد', 'New comment')} htmlFor="ticket-comment"><textarea id="ticket-comment" rows={3} className={inputClass} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
        {error && <div className="mt-2"><Notice tone="danger">{error}</Notice></div>}
        <button type="submit" className={`${outlineButton} mt-3`} disabled={busy || !body.trim()}><Busy busy={busy}>{null}</Busy>{T('إضافة التعليق', 'Add the comment')}</button>
      </form>
    </Section>
  );
}

function DeleteTicket({ source, ticket, navigate }: { source: HqSource; ticket: DevTicket; navigate: Navigate }) {
  const T = useT();
  const refusal = useRefusal();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) return <button type="button" className={quietButton} onClick={() => setAsking(true)}><Trash2 aria-hidden="true" size={18} />{T('حذف التذكرة', 'Delete the ticket')}</button>;
  return (
    <div className="space-y-2 rounded-xl p-4" style={dangerStyle} role="alert">
      <p>{T('تُحذف التذكرة وملفاتها وتعليقاتها. لا يمكن التراجع. لإغلاقها دون حذف اختر «مُلغاة».', 'The ticket, its files and comments go. This cannot be undone. To close it without deleting, choose “Dropped”.')}</p>
      {error && <p>{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${dangerButton} border border-[#8E2F22]`} disabled={busy} onClick={async () => {
          setBusy(true);
          try { await deleteOwned(source, 'ticket.delete', { id: ticket.id }); navigate({ name: 'dev', ws: ticket.workspace, tab: 'tickets' }); } catch (e) { setError(refusal(e)); setBusy(false); }
        }}>{T('نعم، احذف التذكرة', 'Yes, delete the ticket')}</button>
        <button type="button" className={outlineButton} onClick={() => setAsking(false)}>{T('إبقاء التذكرة', 'Keep the ticket')}</button>
      </div>
    </div>
  );
}

/** All a ticket concerns (steps, processes, screens), editable after it was opened. */
function Concerns({ source, ticket, navigate, onSaved }: { source: HqSource; ticket: DevTicket; navigate: Navigate; onSaved: (ticket: DevTicket) => void }) {
  const T = useT();
  const { language } = useHqText();
  const refusal = useRefusal();
  const current: DevTicketTarget[] = [
    ...ticket.targets,
    ...ticket.screens.map((screen) => ({ kind: 'screen' as const, id: screen.key, title: language === 'ar' ? screen.labelAr : screen.labelEn, processId: null })),
  ];
  const [adding, setAdding] = useState(false);
  const [processes, setProcesses] = useState<{ id: string; title: string }[]>([]);
  const [processId, setProcessId] = useState('');
  const [steps, setSteps] = useState<{ id: string; title: string }[]>([]);
  const [stepId, setStepId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!adding) return;
    void loadProcesses(source, ticket.workspace).then((rows) => setProcesses(rows.map((p) => ({ id: p.id, title: p.title })))).catch(() => setProcesses([]));
  }, [adding, source, ticket.workspace]);
  useEffect(() => {
    setStepId('');
    if (!processId) { setSteps([]); return; }
    void loadProcess(source, processId).then((p) => setSteps(p.stepList.map((s) => ({ id: s.id, title: s.title })))).catch(() => setSteps([]));
  }, [processId, source]);
  const save = async (next: { kind: string; id: string }[]) => {
    setBusy(true); setError(null);
    try { onSaved(await saveTicket(source, { id: ticket.id, version: ticket.version, targets: next })); setAdding(false); setProcessId(''); } catch (e) { setError(refusal(e)); } finally { setBusy(false); }
  };
  const asTargets = current.map((t) => ({ kind: t.kind, id: t.id }));
  return (
    <Section title={T('تخص', 'Concerns')} actions={!adding ? <button type="button" className={quietButton} onClick={() => setAdding(true)}>{T('إضافة خطوة أو عملية', 'Add a step or process')}</button> : undefined}>
      <Targets targets={current} navigate={navigate} onRemove={busy ? undefined : (target) => void save(asTargets.filter((t) => !(t.kind === target.kind && t.id === target.id)))} />
      {/* Opened from (or linked to) a station of the Wassel map: the station stays linked whatever the steps above. */}
      {(ticket.stations ?? []).length > 0 && (
        <ul className="mt-3 space-y-1">
          {ticket.stations!.map((station) => (
            <li key={station.id} className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-brand-earth">{T('محطة في خريطة وصل', 'Station on the Wassel map')}</span>
              <HqLink to={{ name: 'devFlow', id: station.flowId, station: station.id }} navigate={navigate} className="inline-flex min-h-10 items-center font-bold underline-offset-4 hover:underline">
                {`${station.flowTitle} · ${formatNumber(station.number, language)}. ${station.title}`}
              </HqLink>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <div className="mt-3 space-y-3 rounded-xl border border-brand-earth/15 p-3">
          <PickOne id="concern-process" label={T('العملية', 'Process')} value={processId} onChange={setProcessId} options={processes.map((p) => ({ value: p.id, label: p.title }))} />
          {processId && <PickOne id="concern-step" label={T('خطوة منها (أو العملية كلها)', 'One of its steps (or the whole process)')} value={stepId} onChange={setStepId} emptyLabel={T('العملية كلها', 'The whole process')} options={steps.map((s) => ({ value: s.id, label: s.title }))} />}
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={outlineButton} disabled={busy || !processId} onClick={() => void save([...asTargets, stepId ? { kind: 'step', id: stepId } : { kind: 'process', id: processId }])}>{T('إضافة', 'Add')}</button>
            <button type="button" className={quietButton} onClick={() => setAdding(false)}>{T('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
      {!adding && error && <div className="mt-2"><Notice tone="danger">{error}</Notice></div>}
    </Section>
  );
}

/** What the builder needs without leaving the ticket: each step's roles, rules, real exceptions and screens. */
function BuilderDetails({ source, ticket, navigate }: { source: HqSource; ticket: DevTicket; navigate: Navigate }) {
  const T = useT();
  const { language } = useHqText();
  const pictures = useFileLinks(source, [...ticket.stepDetails.flatMap((s) => s.screens.map((x) => x.picture?.path)), ...ticket.screenDetails.map((x) => x.picture?.path)]);
  return (
    <Section title={T('للبناء: الخطوات وقواعدها واستثناءاتها وشاشاتها', 'To build: the steps, their rules, exceptions and screens')}>
      <div className="space-y-4">
        {ticket.stepDetails.map((step) => (
          <article key={step.id} className="space-y-2 rounded-xl border border-brand-earth/15 p-3">
            <HqLink to={{ name: 'devProcess', id: step.processId }} navigate={navigate} className="text-base font-bold underline-offset-4 hover:underline">{step.processTitle} · {step.title}</HqLink>
            {step.description && <p className="whitespace-pre-wrap text-base leading-7" dir="auto">{step.description}</p>}
            {step.roles.length > 0 && <p className="text-sm"><strong>{T('الأدوار: ', 'Roles: ')}</strong>{step.roles.join('، ')}</p>}
            {step.rules && <p className="whitespace-pre-wrap text-sm leading-6" dir="auto"><strong>{T('القواعد: ', 'Rules: ')}</strong>{step.rules}</p>}
            {step.exceptions.length > 0 && (
              <div>
                <p className="text-sm font-bold">{T('الاستثناءات الحقيقية (حالات الاختبار)', 'Real exceptions (the test cases)')}</p>
                <ul className="list-disc ps-6 text-sm leading-6">{step.exceptions.map((exception) => <li key={exception} dir="auto">{exception}</li>)}</ul>
              </div>
            )}
            {step.screens.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {step.screens.map((screen) => (
                  <li key={screen.key} className="w-32 space-y-1"><ScreenPicture screen={screen} link={screen.picture ? pictures[screen.picture.path] : undefined} /><span className="block text-sm">{screenLabel(screen, language)}</span></li>
                ))}
              </ul>
            )}
          </article>
        ))}
        {ticket.screenDetails.length > 0 && (
          <ul className="flex flex-wrap gap-3">
            {ticket.screenDetails.map((screen) => (
              <li key={screen.key} className="w-48 space-y-1">
                <ScreenPicture screen={screen} link={screen.picture ? pictures[screen.picture.path] : undefined} size="large" />
                <span className="block text-sm font-bold">{screenLabel(screen, language)}</span>
                <span className="block text-sm text-brand-earth">{screen.steps === 0 ? T('لا تخدم أي خطوة', 'Serves no step') : T(`تخدم ${formatNumber(screen.steps, language)} خطوات`, `Serves ${formatNumber(screen.steps, language)} steps`)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
