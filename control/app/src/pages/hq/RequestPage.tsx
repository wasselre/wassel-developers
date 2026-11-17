// One website meeting request: visitor details, contact actions and permission-checked handling.
import { ArrowLeft, ArrowRight, Copy, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  deleteWebsiteRequest, loadWebsiteRequest, updateWebsiteRequest,
  type HqSource, type HqWebsiteRequest, type WebsiteRequestDeleteReason, type WebsiteRequestFilter, type WebsiteRequestStatus,
} from '../../data/hq';
import { useHqText } from '../../hqI18n';
import { formatNumber, type Language } from '../../i18n';
import { useCan } from './access';
import { formatRequestDate } from './RequestsPage';
import { HqLink, type Navigate } from './routes';
import {
  Busy, Chip, Choices, Empty, Loaded, Notice, TextField,
  card, dangerButton, dangerStyle, mainButton, outlineButton, quietButton, quietTextStyle, refusalMessage, successStyle, useLoad, type Tone,
} from './ui';

const statuses: WebsiteRequestStatus[] = ['new', 'contacted', 'meeting_set', 'closed', 'spam'];
const deleteReasons: WebsiteRequestDeleteReason[] = ['data_deletion', 'spam', 'test', 'duplicate'];

export default function RequestPage({ source, id, from = 'new', navigate, onChanged, onDeleted }: {
  source: HqSource; id: string; from?: WebsiteRequestFilter; navigate: Navigate;
  onChanged: () => void; onDeleted: () => void;
}) {
  const { t, language } = useHqText();
  const [state, reload, replace] = useLoad(() => loadWebsiteRequest(source, id), [source, id]);
  const BackIcon = language === 'ar' ? ArrowRight : ArrowLeft;
  const back = <HqLink to={{ name: 'requests', status: from }} navigate={navigate} className={`${quietButton} -ms-4`}><BackIcon aria-hidden="true" size={20} strokeWidth={2} />{t('requestBack')}</HqLink>;

  async function refresh() {
    replace(await loadWebsiteRequest(source, id));
    onChanged();
  }

  return (
    <>
      {back}
      <div className="mt-2">
        <Loaded state={state} onRetry={reload} missing={<Empty heading="h1" title={t('refusal.request_not_found')} action={back} />}>
          {(request) => <RequestDetail request={request} source={source} language={language} onChanged={refresh} onDeleted={onDeleted} />}
        </Loaded>
      </div>
    </>
  );
}

export function whatsAppUrl(phone: string): string {
  const original = phone.replace(/\D/g, '');
  const digits = original.startsWith('05') ? `966${original.slice(1)}` : original.replace(/^00/, '');
  return digits ? `https://wa.me/${digits}` : '';
}

function statusTone(status: WebsiteRequestStatus): Tone {
  if (status === 'meeting_set' || status === 'closed') return 'success';
  if (status === 'spam') return 'danger';
  return 'neutral';
}

function RequestDetail({ request, source, language, onChanged, onDeleted }: {
  request: HqWebsiteRequest; source: HqSource; language: Language;
  onChanged: () => Promise<void>; onDeleted: () => void;
}) {
  const { t } = useHqText();
  const canManage = useCan('hq.requests.manage');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contacts = request.contactVia.map((value) => t(`requestContact.${value}` as const)).join(language === 'ar' ? '، ' : ', ') || '—';
  const departments = request.departments.map((value) => t(`requestDepartment.${value}` as const)).join(language === 'ar' ? '، ' : ', ') || '—';
  const whatsapp = request.phone ? whatsAppUrl(request.phone) : '';

  useEffect(() => { headingRef.current?.focus(); }, [request.id]);

  return (
    <>
      <header className="mt-2">
        <p className="text-sm" style={quietTextStyle}><bdi>{`${t('requestNumber')} #${formatNumber(request.number, language)}`}</bdi></p>
        <h1 ref={headingRef} tabIndex={-1} className="mt-1 break-words text-2xl font-bold leading-9 outline-none sm:text-[28px]"><bdi>{request.name}</bdi></h1>
        <div className="mt-2"><Chip tone={statusTone(request.status)}>{t(`requestStatus.${request.status}` as const)}</Chip></div>
      </header>
      <div className="mt-6 grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <section className={`${card} p-4`} aria-labelledby="website-request-details">
            <h2 id="website-request-details" className="mb-4 text-xl font-bold">{t('requestDetails')}</h2>
            <dl className="grid gap-5 sm:grid-cols-2">
              <DetailFact label={t('requestName')}><bdi>{request.name}</bdi></DetailFact>
              <DetailFact label={t('requestCompany')}><bdi>{request.company}</bdi></DetailFact>
              <DetailFact label={t('requestRole')}><bdi>{request.role ?? '—'}</bdi></DetailFact>
              <DetailFact label={t('requestLanguage')}>{t(`requestLanguage.${request.lang}` as const)}</DetailFact>
              <DetailFact label={t('requestEmail')}><bdi dir="ltr" className="break-all">{request.email}</bdi></DetailFact>
              <DetailFact label={t('requestPhone')}>{request.phone ? <bdi dir="ltr">{request.phone}</bdi> : '—'}</DetailFact>
              <DetailFact label={t('requestProjects')}>{t(`requestProjects.${request.projects}` as const)}</DetailFact>
              <DetailFact label={t('requestContact')}>{contacts}</DetailFact>
              <DetailFact label={t('requestDepartments')} wide>{departments}</DetailFact>
              <DetailFact label={t('requestMessage')} wide><p className="whitespace-pre-wrap" dir="auto">{request.message ?? '—'}</p></DetailFact>
            </dl>
          </section>
          <ContactActions request={request} whatsapp={whatsapp} source={source} language={language} onChanged={onChanged} />
        </div>
        <aside className="min-w-0 space-y-6">
          <dl className={`${card} space-y-4 p-4 text-base`}>
            <DetailFact label={t('received')}><time dateTime={request.receivedAt}><bdi>{formatRequestDate(request.receivedAt, language)}</bdi></time></DetailFact>
            <DetailFact label={t('requestUpdatedAt')}><time dateTime={request.updatedAt}><bdi>{formatRequestDate(request.updatedAt, language)}</bdi></time></DetailFact>
            <DetailFact label={t('requestHandledBy')}>{request.handledByEmail ? <bdi dir="ltr" className="break-all">{request.handledByEmail}</bdi> : '—'}</DetailFact>
            <DetailFact label={t('requestHandledAt')}>{request.handledAt ? <time dateTime={request.handledAt}><bdi>{formatRequestDate(request.handledAt, language)}</bdi></time> : '—'}</DetailFact>
            {!canManage && <DetailFact label={t('requestNote')}><p className="whitespace-pre-wrap">{request.note ?? t('requestNoNote')}</p></DetailFact>}
          </dl>
          {canManage && <HandleRequest request={request} source={source} language={language} onChanged={onChanged} />}
          {canManage && <DeleteRequest request={request} source={source} language={language} onDeleted={onDeleted} />}
        </aside>
      </div>
    </>
  );
}

function DetailFact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <dt className="text-sm font-bold text-brand-earth">{label}</dt>
      <dd className="mt-1 min-w-0 break-words text-base leading-7">{children}</dd>
    </div>
  );
}

function ContactActions({ request, whatsapp, source, language, onChanged }: {
  request: HqWebsiteRequest; whatsapp: string; source: HqSource; language: Language; onChanged: () => Promise<void>;
}) {
  const { t } = useHqText();
  const canManage = useCan('hq.requests.manage');
  const [copied, setCopied] = useState<'email' | 'phone' | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const savedRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => { if (saved) savedRef.current?.focus(); }, [saved]);

  async function copy(value: string, kind: 'email' | 'phone') {
    setCopied(null);
    setCopyFailed(false);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('clipboard_unavailable');
      await navigator.clipboard.writeText(value);
      setCopied(kind);
    } catch {
      setCopyFailed(true);
    }
  }

  async function markContacted() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await updateWebsiteRequest(source, request.id, { status: 'contacted' });
      await onChanged();
      setSaved(true);
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${card} p-4`} aria-label={t('requestContact')}>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={outlineButton} onClick={() => void copy(request.email, 'email')}><Copy aria-hidden="true" size={18} />{t('requestCopyEmail')}</button>
        {request.phone && <button type="button" className={outlineButton} onClick={() => void copy(request.phone!, 'phone')}><Copy aria-hidden="true" size={18} />{t('requestCopyPhone')}</button>}
        <a className={outlineButton} href={`mailto:${request.email}`}>{t('requestEmailAction')}</a>
        {request.phone && <a className={outlineButton} href={`tel:${request.phone}`}>{t('requestCallAction')}</a>}
        {whatsapp && <a className={outlineButton} href={whatsapp} target="_blank" rel="noreferrer">{t('requestWhatsAppAction')}</a>}
        {canManage && request.status === 'new' && <button type="button" className={mainButton} disabled={busy} onClick={() => void markContacted()}><Busy busy={busy}>{t('requestMarkContacted')}</Busy></button>}
      </div>
      {copied && <div className="mt-3"><Notice tone="success">{t('requestCopied')}</Notice></div>}
      {copyFailed && <div className="mt-3"><Notice tone="danger">{t('requestCopyFailed')}</Notice></div>}
      {error && <div className="mt-3"><Notice tone="danger">{error}</Notice></div>}
      {saved && <p ref={savedRef} tabIndex={-1} role="status" className="mt-3 rounded-xl px-4 py-3 text-base leading-7 outline-none" style={successStyle}>{t('requestSaved')}</p>}
    </section>
  );
}

function HandleRequest({ request, source, language, onChanged }: {
  request: HqWebsiteRequest; source: HqSource; language: Language; onChanged: () => Promise<void>;
}) {
  const { t } = useHqText();
  const [status, setStatus] = useState<WebsiteRequestStatus>(request.status);
  const [note, setNote] = useState(request.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setStatus(request.status); }, [request.status]);

  async function save() {
    if (note.trim().length > 2000) { setError(t('refusal.invalid_note')); return; }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await updateWebsiteRequest(source, request.id, { status, note });
      await onChanged();
      setSaved(true);
    } catch (cause) {
      setError(refusalMessage(cause, language));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`${card} space-y-4 p-4`} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Choices label={t('requestStatusLabel')} value={status} disabled={busy} onChange={(value) => { setStatus(value); setSaved(false); }} options={statuses.map((value) => ({ value, label: t(`requestStatus.${value}` as const) }))} />
      <TextField id="website-request-note" label={t('requestNote')} hint={t('requestNoteHint')} value={note} onChange={(value) => { setNote(value); setSaved(false); }} multiline dir="auto" disabled={busy} invalid={Boolean(error)} />
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="success">{t('requestSaved')}</Notice>}
      <button type="submit" className={mainButton} disabled={busy}><Busy busy={busy}>{busy ? t('saving') : t('requestSave')}</Busy></button>
    </form>
  );
}

function DeleteRequest({ request, source, language, onDeleted }: {
  request: HqWebsiteRequest; source: HqSource; language: Language; onDeleted: () => void;
}) {
  const { t } = useHqText();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState<WebsiteRequestDeleteReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstReasonRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (confirming) firstReasonRef.current?.focus(); }, [confirming]);

  async function remove() {
    if (!reason) { setError(t('refusal.invalid_reason')); firstReasonRef.current?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      await deleteWebsiteRequest(source, request.id, reason);
      onDeleted();
    } catch (cause) {
      setError(refusalMessage(cause, language));
      setBusy(false);
    }
  }

  if (!confirming) {
    return <button type="button" className={outlineButton} onClick={() => setConfirming(true)}><Trash2 aria-hidden="true" size={18} />{t('requestDelete')}</button>;
  }
  return (
    <form noValidate className={`${card} space-y-4 p-4`} aria-labelledby="delete-request-title" onSubmit={(event) => { event.preventDefault(); void remove(); }}>
      <h2 id="delete-request-title" className="text-xl font-bold">{t('requestDeleteTitle')}</h2>
      <p className="text-base leading-7 text-brand-earth">{t('requestDeleteHint')}</p>
      <fieldset>
        <legend className="mb-2 text-sm font-bold text-brand-earth">{t('requestDeleteReason')}</legend>
        <div className="space-y-2" role="radiogroup" aria-label={t('requestDeleteReason')} aria-required="true">
          {deleteReasons.map((value, index) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-brand-earth/30 bg-white px-4 py-2 text-base focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-earth">
              <input
                ref={index === 0 ? firstReasonRef : undefined}
                type="radio"
                required
                name={`website-request-delete-reason-${request.id}`}
                value={value}
                checked={reason === value}
                disabled={busy}
                onChange={() => { setReason(value); setError(null); }}
                className="size-5 shrink-0 accent-brand-earth"
              />
              <span>{t(`requestDeleteReason.${value}` as const)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={dangerButton} style={dangerStyle} disabled={busy}><Busy busy={busy}>{t('requestDeleteConfirm')}</Busy></button>
        <button type="button" className={quietButton} disabled={busy} onClick={() => { setConfirming(false); setError(null); }}>{t('cancel')}</button>
      </div>
    </form>
  );
}
