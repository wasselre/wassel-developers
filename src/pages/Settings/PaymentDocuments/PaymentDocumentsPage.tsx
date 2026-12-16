/**
 * Settings → Online payments → Payment account documents (docs/payments-documents.md). A record page (P13.K1): the
 * header row with the account's status, four key figures, the papers the payment provider asks for in the main column,
 * and the steps (documents › send for review › sign with Nafath › account active) with the provider's review in the
 * side column. On a phone the papers that need the person come first and the current step's action sits in the bottom
 * bar. Uploading is a centred pop-up (a sheet on a phone) offering PDF, PNG, JPEG or WEBP up to 3 MB.
 *
 * Personal data arrives masked from the database and is never shown whole. No provider name and no fee or price is on
 * this page: it says «حساب الدفع» and «مزود الدفع». Needs Technical payments.documents.view; changing needs .edit, which
 * the database and the server check again.
 */
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { standardLinkClassName } from '@/components/ui/standard/Link';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { formatFull } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FilePreview } from '@/components/ui/standard/FilePreview';
import type { StandardFile } from '@/components/ui/standard/files';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { PageTop, type PageTag } from '@/components/ui/standard/PageTop';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { StageStrip, type StageStripStep } from '@/components/ui/standard/StageBar';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { paymentDocumentsApi, PaymentDocumentsError, type PaymentDocumentsApi } from '@/lib/payments/api';
import { DOC_SPECS, docTitle } from '@/lib/payments/documentTypes';
import { reasonWords } from '@/lib/payments/reasons';
import { ChoiceCards } from '@/components/ui/standard/Field';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { actionFirst, pageModel, SIGNATORY_TYPES, type SignatoryType, type PageModel, type PaperRow, type PaperStatus, type PaymentAccountRead, type ProviderStatus, type StepBlock } from '@/lib/payments/status';
import { UploadPaper } from './UploadPaper';
import { ProfileNumber } from './ProfileNumber';
import { icons } from '@/components/ui/standard/icons';
import { useCanAccessPage } from '@/hooks/usePermission';
import { T, type Lang, type Texts } from './texts';
import '@/components/ui/standard/tokens.css';
import './paymentDocuments.css';

type Status = 'loading' | 'failed' | 'no-access' | 'ready';

const STATUS_TONE: Record<ProviderStatus, StatusTone> = {
  not_opened: 'quiet', pending: 'sand', missing_docs: 'danger', under_review: 'sand', semi_active: 'sand',
  active: 'success', hold: 'danger', rejected: 'danger', disabled: 'danger',
};
const PAPER_TONE: Record<PaperStatus, StatusTone> = { missing: 'danger', needs_new: 'danger', uploaded: 'sand', accepted: 'success', not_needed: 'quiet' };

/** The one main button of the screen state (P1.2): the current step's action when it can be pressed, else the first paper to act on. */
function mainTarget(model: PageModel, canEdit: boolean): string | null {
  if (model.current === 1 && model.send.can) return 'step:send';
  if (model.current === 2 && model.sign.can) return 'step:sign';
  if (!canEdit) return null;
  const first = actionFirst(model.rows)[0];
  return first && (first.status === 'needs_new' || (first.status === 'missing' && first.required)) ? `row:${first.key}` : null;
}

/** The first two typed details, as the database gave them (masked); each value isolated so a number keeps its order (B6.6). */
function detailsLine(row: PaperRow, t: Texts, lang: Lang): ReactNode {
  const paper = row.paper;
  if (!paper) return '';
  if (row.profile) return '';
  const parts = DOC_SPECS[row.type].fields.flatMap((field) => {
    const value = paper.details[field.key];
    return value ? [{ key: field.key, label: lang === 'ar' ? field.ar : field.en, value, latin: field.kind !== 'text' || !/[\u0600-\u06FF]/.test(value) }] : [];
  }).slice(0, 2);
  if (!parts.length) return t.noDetails;
  return parts.map((part, i) => (
    <Fragment key={part.key}>{i > 0 && ' · '}{part.label} <bdi dir={part.latin ? 'ltr' : 'auto'}>{part.value}</bdi></Fragment>
  ));
}

/** The routed page: whether the person may open the Company profile, or the Website settings, decides if each link is shown. */
export default function PaymentDocumentsScreen() {
  return <PaymentDocumentsPage canOpenProfile={useCanAccessPage('company_profile')} canOpenWebsite={useCanAccessPage('settings_website')} />;
}

export function PaymentDocumentsPage({ api = paymentDocumentsApi, now = () => new Date(), initialUpload, canOpenProfile = false, canOpenWebsite = false }: {
  api?: PaymentDocumentsApi;
  now?: () => Date;
  /** Preview only: open the upload pop-up for this row at once ("uploading" state). */
  initialUpload?: string;
  /** Shows «غيّرها من ملف الشركة» only to people who may open the Company profile. */
  canOpenProfile?: boolean;
  /** Owner, 16 Dec: the Public page line links to the Website settings, for people who may open them. */
  canOpenWebsite?: boolean;
}) {
  const lang = useStandardLanguage() as Lang;
  const t = T[lang];
  const narrow = useNarrowScreen();
  const [status, setStatus] = useState<Status>('loading');
  const [read, setRead] = useState<PaymentAccountRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [upload, setUpload] = useState<string | null>(initialUpload ?? null);
  const [preview, setPreview] = useState<{ id: string; file: StandardFile } | null>(null);
  const [busy, setBusy] = useState<'send' | 'refresh' | null>(null);
  const [done, setDone] = useState<'send' | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number; retry?: () => Promise<void> } | null>(null);

  const load = useCallback(async () => {
    try {
      setRead(await api.read());
      setStatus('ready');
    } catch (e) {
      setStatus(e instanceof PaymentDocumentsError && e.kind === 'no_access' ? 'no-access' : 'failed');
      setAttempt((n) => n + 1);
      throw e;
    }
  }, [api]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const model = useMemo(() => (read ? pageModel(read) : null), [read]);

  const act = useCallback(async (kind: 'send' | 'refresh') => {
    setBusy(kind);
    setFailure(null);
    try {
      if (kind === 'send') await api.send(lang); else await api.refresh(lang);
      await load().catch(() => undefined);
      if (kind === 'send') setDone('send');
    } catch (e) {
      const message = e instanceof UserFacingError ? e.message : t.failed;
      const retryable = e instanceof PaymentDocumentsError ? e.retryable : true;
      setFailure((f) => ({ message, attempt: (f?.attempt ?? 0) + 1,
        ...(retryable ? { retry: async () => { await api[kind](lang); await load().catch(() => undefined); setFailure(null); } } : {}) }));
    } finally {
      setBusy(null);
    }
  }, [api, lang, load, t.failed]);

  const dir = standardDirection(lang);
  const crumbs = [{ label: t.crumbSettings, href: '/settings' }, { label: t.crumbPayments, href: '/settings' }, { label: t.title }];
  const top = (extra: { tags?: PageTag[]; refresh?: boolean; primary?: Parameters<typeof PageTop>[0]['primary'] } = {}) => (
    <PageTop title={t.title} phone={narrow} breadcrumb={crumbs}
      help={{ topic: t.title, content: <><p>{t.help}</p><p>{t.helpPrivacy}</p></> }}
      tags={extra.tags} {...(extra.refresh ? { refresh: { onClick: () => { void act('refresh'); }, busy: busy === 'refresh' } } : {})}
      {...(extra.primary ? { primary: extra.primary } : {})} />
  );

  if (status === 'loading') return <div className={`pay-docs${narrow ? ' pay-docs--phone' : ''}`} dir={dir} lang={lang}><LoadingShapes variant="record" label={t.title} /></div>;
  if (status === 'no-access') {
    return <div className={`pay-docs${narrow ? ' pay-docs--phone' : ''}`} dir={dir} lang={lang}>{top()}<NoAccessState message={t.noAccess} grantedBy={t.grantedBy} /></div>;
  }
  if (status === 'failed' || !read || !model) {
    return <div className={`pay-docs${narrow ? ' pay-docs--phone' : ''}`} dir={dir} lang={lang}>{top()}<FailedState message={t.loadFailed} attempt={attempt} onRetry={load} /></div>;
  }

  const account = read.account;
  const banner = failure && (
    <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} {...(failure.retry ? { onRetry: failure.retry } : {})} />
  );

  // S1: the account is not opened yet, so there is no list of papers.
  if (!account.opened || model.rows.length === 0) {
    return (
      <div className={`pay-docs${narrow ? ' pay-docs--phone' : ''}`} dir={dir} lang={lang}>
        {top({ tags: [{ key: 'status', label: t.status[account.status], tone: STATUS_TONE[account.status] }] })}
        {banner}
        {/* Before the account is opened there is nothing to read back, so no refresh is offered. */}
        <EmptyState message={account.opened ? t.emptyOpened : t.empty}
          {...(account.opened ? { action: { label: t.refresh, onClick: () => act('refresh'), disabledReason: busy ? t.working : undefined } } : {})} />
        {/* Who signs is answered while waiting: Wassel's opening step sends it to the provider with the new account. */}
        {!account.opened && (
          <section className="pay-docs__box" aria-label={t.signatory.question}>
            <p className="pay-docs__lock"><icons.lock aria-hidden="true" size={20} /> {t.lockLine}</p>
            <SignatoryQuestion t={t} compact={narrow} type={account.signatory_type ?? 'owner'} count={account.signatory_count ?? 1}
              disabledReason={read.can_edit ? undefined : t.needEdit}
              onSave={async (type, count) => { await api.signatory(type, count, lang); await load().catch(() => undefined); }} />
            <p className="pay-docs__quiet">{t.signatory.beforeOpening}</p>
          </section>
        )}
      </div>
    );
  }

  const main = mainTarget(model, read.can_edit);
  const blockWords = (block: StepBlock) => t.block[block](model);
  const sendButton = (
    <Button tone={main === 'step:send' && !narrow ? 'main' : 'secondary'} busy={busy === 'send'} result={done === 'send' ? 'saved' : undefined}
      onResultEnd={() => setDone(null)} disabledReason={model.send.can ? (busy && busy !== 'send' ? t.working : undefined) : blockWords(model.send.block)}
      onClick={() => act('send')}>{t.send}</Button>
  );
  const sign = model.sign;
  const signButton = (
    <Button tone={main === 'step:sign' && !narrow ? 'main' : 'secondary'} disabledReason={sign.can ? undefined : blockWords(sign.block)}
      onClick={() => { if (sign.can) window.open(sign.url, '_blank', 'noopener,noreferrer'); }}>{t.sign}</Button>
  );
  const docsStatus = t.docsLine(model);
  const steps: StageStripStep[] = [
    { key: 'documents', name: t.steps.documents, status: docsStatus },
    { key: 'review', name: t.steps.review, status: account.sent_for_review_at ? t.sentOn(formatFull(new Date(account.sent_for_review_at), now(), lang)) : t.reviewHint,
      action: sendButton },
    // On a phone the step buttons stay (greyed with their reasons); the current step's action is also the bottom bar's
    // main button, so here they are secondary (one main button, P1.2).
    { key: 'sign', name: t.steps.sign, status: account.signature_status === 'signed' ? t.signed : t.signHint, action: signButton },
    { key: 'active', name: t.steps.active, status: account.status === 'active' ? t.activeNow : t.activeHint },
  ];
  // P13.S9.2: on a phone the current step's action is in the bottom bar.
  const phonePrimary = !narrow ? undefined
    : model.current === 2 && sign.can ? { label: t.sign, onClick: () => { window.open(sign.url, '_blank', 'noopener,noreferrer'); } }
      : model.current < 3 ? { label: t.send, busy: busy === 'send', result: done === 'send' ? 'saved' as const : undefined, onResultEnd: () => setDone(null),
        disabledReason: model.send.can ? undefined : blockWords(model.send.block), onClick: () => act('send') }
        : undefined;

  const tags: PageTag[] = [{ key: 'status', label: t.status[account.status], tone: STATUS_TONE[account.status] }];
  if (model.counts.missing > 0) tags.push({ key: 'missing', label: t.missingOf(model.counts.missing, model.counts.total), tone: 'sand' });

  const firstNamed = (s: PaperStatus) => {
    const row = model.rows.find((r) => r.status === s && (s !== 'missing' || r.required));
    return row ? docTitle(row.type, row.index, row.count, lang) : undefined;
  };
  const figures: KeyFigureItem[] = [
    { key: 'uploaded', label: t.figures.uploaded, value: model.counts.uploaded, hint: t.figures.ofTotal(model.counts.total) },
    { key: 'needs_new', label: t.figures.needsNew, value: model.counts.needsNew, hint: firstNamed('needs_new'), tone: model.counts.needsNew > 0 ? 'danger' : 'default' },
    { key: 'missing', label: t.figures.missing, value: model.counts.missing, hint: firstNamed('missing') },
    { key: 'accepted', label: t.figures.accepted, value: model.counts.accepted ?? undefined, hint: t.figures.acceptedHint },
  ];

  const blocked = account.status === 'hold' || account.status === 'rejected' || account.status === 'disabled';
  const above = (
    <>
      {banner}
      {blocked && <p className="pay-docs__line pay-docs__line--danger" role="status">{t.blocked[account.status as 'hold' | 'rejected' | 'disabled']}</p>}
      {!read.can_edit && <p className="pay-docs__line">{t.viewOnly}</p>}
    </>
  );

  const rows = narrow ? actionFirst(model.rows) : model.rows;
  const openFile = (row: PaperRow) => {
    if (!row.paper?.file) return;
    setPreview({ id: row.paper.id, file: { id: row.paper.id, name: row.paper.file.name, type: row.paper.file.mime, size: row.paper.file.size, status: 'done' } });
  };
  const rowAction = (row: PaperRow) => {
    const isMain = main === `row:${row.key}`;
    const title = docTitle(row.type, row.index, row.count, lang);
    if (row.status === 'missing' || row.status === 'needs_new') {
      return (
        <Button tone={isMain ? 'main' : 'secondary'} fullWidth={narrow} disabledReason={read.can_edit ? undefined : t.needEdit}
          aria-label={`${row.status === 'missing' ? t.upload : t.replace}: ${title}`} onClick={() => setUpload(row.key)}>
          {row.status === 'missing' ? t.upload : t.replace}
        </Button>
      );
    }
    return (
      <div className="pay-docs__row-actions">
        <Button tone="quiet" aria-label={`${t.view}: ${title}`} onClick={() => openFile(row)}>{t.view}</Button>
        {row.status !== 'accepted' && read.can_edit && (
          <Button tone="quiet" aria-label={`${t.change}: ${title}`} onClick={() => setUpload(row.key)}>{t.change}</Button>
        )}
      </div>
    );
  };
  // A sent CR or VAT paper whose Company profile number changed: it asks to be sent again with the new number.
  const profileChangedLine = (row: PaperRow) => row.profileChanged && (
    <div className="pay-docs__changed">
      <span>{t.profileChanged}</span>
      <Button tone="secondary" disabledReason={read.can_edit ? undefined : t.needEdit}
        onClick={async () => { await api.save({ type: row.type, index: row.index, details: {}, file: null }, lang); await load().catch(() => undefined); }}>
        {t.useNewNumber}
      </Button>
    </div>
  );
  const reasonLine = (row: PaperRow) => row.status !== 'uploaded' && row.status !== 'accepted' && row.reasons.length > 0 && (
    <p className="pay-docs__reason"><strong>{t.reasonFrom}</strong> {row.reasons.map((code) => reasonWords(code, lang)).join(' ')}</p>
  );
  const chip = (row: PaperRow) => <StatusChip tone={PAPER_TONE[row.status]}>{t.paper[row.status]}</StatusChip>;
  const need = (row: PaperRow) => (row.required ? (row.count > 1 ? t.requiredEach : t.required) : row.status === 'not_needed' ? t.keptNotNeeded : t.optional);

  const list = narrow ? (
    <ul className="pay-docs__cards" aria-label={t.papers}>
      {rows.map((row) => (
        <li key={row.key} className={`pay-docs__card${row.status === 'needs_new' || (row.status === 'missing' && row.required) ? ' pay-docs__card--act' : ''}`}>
          <div className="pay-docs__card-head">
            <div className="pay-docs__card-name">
              <h3>{docTitle(row.type, row.index, row.count, lang)}</h3>
              <span className="pay-docs__quiet">{row.paper?.file?.name ?? need(row)}</span>
            </div>
            {chip(row)}
          </div>
          {row.profile && <ProfileNumber row={row} t={t} lang={lang} canOpenProfile={canOpenProfile} />}
          {profileChangedLine(row)}
          {reasonLine(row)}
          {rowAction(row)}
        </li>
      ))}
    </ul>
  ) : (
    <div className="pay-docs__table-wrap">
      <table className="pay-docs__table">
        <thead>
          <tr><th scope="col">{t.cols.paper}</th><th scope="col">{t.cols.details}</th><th scope="col">{t.cols.status}</th><th scope="col"><span className="standard-visually-hidden">{t.cols.action}</span></th></tr>
        </thead>
        {rows.map((row) => (
          <tbody key={row.key} className="pay-docs__group">
            <tr>
              <th scope="row">
                <span className="pay-docs__name">{docTitle(row.type, row.index, row.count, lang)}</span>
                <span className="pay-docs__quiet">{need(row)}</span>
              </th>
              <td>
                {row.profile ? (
                  <>
                    <ProfileNumber row={row} t={t} lang={lang} canOpenProfile={canOpenProfile} />
                    {row.paper?.file && <span className="pay-docs__file"><bdi>{row.paper.file.name}</bdi></span>}
                  </>
                ) : row.paper ? (
                  <>
                    <span className="pay-docs__details">{detailsLine(row, t, lang)}</span>
                    {row.paper.file && <span className="pay-docs__file"><bdi>{row.paper.file.name}</bdi></span>}
                  </>
                ) : <span className="pay-docs__quiet">{t.nothingYet}</span>}
              </td>
              <td>{chip(row)}</td>
              <td className="pay-docs__action">{rowAction(row)}</td>
            </tr>
            {reasonLine(row) && <tr className="pay-docs__reason-row"><td colSpan={4}>{reasonLine(row)}</td></tr>}
            {row.profileChanged && <tr className="pay-docs__reason-row"><td colSpan={4}>{profileChangedLine(row)}</td></tr>}
          </tbody>
        ))}
      </table>
    </div>
  );

  const publicPage = model.publicPageReasons.length > 0 && (
    <p className="pay-docs__line pay-docs__line--danger"><strong>{t.publicPage}:</strong> {model.publicPageReasons.map((code) => reasonWords(code, lang)).join(' ')}
      {canOpenWebsite && <> <a href="/settings/website" className={standardLinkClassName('pay-docs__profile-link', true)}>{t.changeInWebsite}</a></>}</p>
  );
  const unknown = model.unknownReasons.length > 0 && <p className="pay-docs__line">{reasonWords(model.unknownReasons[0] ?? '', lang)}</p>;

  const papersCard = (
    <section className="pay-docs__box" aria-labelledby="pay-docs-papers">
      <div className="pay-docs__box-head">
        <h2 id="pay-docs-papers">{t.papers} <Num className="pay-docs__count">{model.rows.length}</Num></h2>
        <HelpButton topic={t.papers}><p>{t.papersHelp}</p></HelpButton>
        <span className="pay-docs__quiet pay-docs__formats">{t.formats}</span>
      </div>
      <p className="pay-docs__lock"><icons.lock aria-hidden="true" size={20} /> {t.lockLine}</p>
      {/* Set when the account was opened: one read-only line, no cards above the list. */}
      <p className="pay-docs__signed-by"><strong>{t.signatory.signedBy(t.signatory[account.signatory_type ?? 'owner'],
        (account.signatory_type ?? 'owner') === 'owner' ? 1 : account.signatory_count ?? 1)}</strong> {t.signatory.fixed}</p>
      {list}
      {publicPage}
      {unknown}
    </section>
  );
  const stagesBox = (
    <section className="pay-docs__box" aria-labelledby="pay-docs-steps">
      <div className="pay-docs__box-head"><h2 id="pay-docs-steps">{t.stepsTitle}</h2></div>
      <StageStrip compact steps={steps} current={model.current} label={t.stepsTitle} />
    </section>
  );
  const docReasons = account.reasons.filter((code) => !model.publicPageReasons.includes(code)).length;
  const reviewBox = (
    <section className="pay-docs__box" aria-labelledby="pay-docs-review">
      <div className="pay-docs__box-head">
        <h2 id="pay-docs-review">{t.review}</h2>
        <HelpButton topic={t.review}><p>{t.reviewHelp}</p></HelpButton>
      </div>
      <dl className="pay-docs__pairs">
        <div><dt>{t.reviewNotes}</dt><dd>{docReasons > 0 ? <Num>{docReasons}</Num> : t.none}</dd></div>
        <div><dt>{t.publicPage}</dt><dd><StatusChip tone={model.publicPageReasons.length ? 'danger' : 'success'}>{model.publicPageReasons.length ? t.notes(model.publicPageReasons.length) : t.noNotes}</StatusChip></dd></div>
        <div><dt>{t.lastRead}</dt><dd>{account.last_read_at ? formatFull(new Date(account.last_read_at), now(), lang) : t.never}</dd></div>
      </dl>
    </section>
  );

  const uploadRow = upload ? model.rows.find((r) => r.key === upload) ?? null : null;

  return (
    <div className={`pay-docs${narrow ? ' pay-docs--phone' : ''}`} dir={dir} lang={lang}>
      {top({ tags, refresh: true, ...(phonePrimary ? { primary: phonePrimary } : {}) })}
      <RecordLayout
        above={above}
        figures={<KeyFigures label={t.figuresLabel} items={figures} />}
        main={papersCard}
        side={<>{stagesBox}{reviewBox}</>}
      />
      {uploadRow && (
        <UploadPaper row={uploadRow} api={api} lang={lang} canOpenProfile={canOpenProfile} onClose={() => setUpload(null)}
          onSaved={async () => { await load().catch(() => undefined); }} />
      )}
      <FilePreview file={preview?.file ?? null} onClose={() => setPreview(null)}
        resolveUrl={async () => { if (!preview) throw new Error('no file'); return api.fileUrl(preview.id, lang); }} />
    </div>
  );
}

/** Who signs for the company: one question as choice cards (the owner, a signatory under the articles of association,
 * or a power of attorney), and how many signatories when it is not the owner. Saves on its own (L7.3). */
function SignatoryQuestion({ t, type, count, disabledReason, onSave, compact = false }: {
  t: Texts; type: SignatoryType; count: number; disabledReason?: string;
  onSave: (type: SignatoryType, count: number) => Promise<void>;
  /** A phone: one card per row, one line each, without descriptions. */
  compact?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [failures, setFailures] = useState(0);
  const [last, setLast] = useState<[SignatoryType, number] | null>(null);
  const attempt = async (next: SignatoryType, n: number) => {
    setLast([next, n]);
    setState('saving');
    await onSave(next, n);
    setState('saved');
    window.setTimeout(() => setState('idle'), 2000);
  };
  const save = async (next: SignatoryType, n: number) => {
    try { await attempt(next, n); } catch { setState('failed'); setFailures((f) => f + 1); }
  };
  const disabled = Boolean(disabledReason) || state === 'saving';
  return (
    <div className={`pay-docs__signatory${compact ? ' pay-docs__signatory--compact' : ''}`}>
      <ChoiceCards label={t.signatory.question} value={type}
        options={SIGNATORY_TYPES.map((v) => ({ value: v, label: t.signatory[v], ...(compact ? {} : { description: t.signatory[`${v}Hint` as const] }), disabled }))}
        onChange={(v) => { const next = SIGNATORY_TYPES.find((x) => x === v); if (next && next !== type) void save(next, next === 'owner' ? 1 : count); }} />
      {type !== 'owner' && (
        <ChoiceButtons label={t.signatory.count} value={String(count)}
          options={['1', '2', '3'].map((v) => ({ value: v, label: v, disabled }))}
          onChange={(v) => { const n = Number(v); if (n !== count) void save(type, n); }} />
      )}
      {disabledReason && <p className="pay-docs__quiet">{disabledReason}</p>}
      <span className="pay-docs__saved" role="status" aria-live="polite">{state === 'saved' ? t.saved : ''}</span>
      {state === 'failed' && last && (
        <FailureBanner message={t.signatory.failed} attempt={failures} onClose={() => setState('idle')}
          onRetry={async () => { try { await attempt(last[0], last[1]); } catch (e) { setState('failed'); throw e; } }} />
      )}
    </div>
  );
}
