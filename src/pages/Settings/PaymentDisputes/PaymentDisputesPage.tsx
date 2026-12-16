/**
 * Settings → Online payments → Card payments (docs/payments-disputes.md). A list page (P13.K2): the header row, four
 * key-figure boxes that are the list's filters, one compact line, then every card payment with its evidence status: complete,
 * or the items still missing named in their own column. Per payment: "Add proof of delivery" (a centred pop-up; a sheet on
 * a phone) and "Download dispute pack" (one ZIP file the person sends to the payment provider when a cardholder disputes
 * the payment). Opening a payment shows its ten evidence items as a checklist (P9.1).
 *
 * The payer's details arrive masked from the database and are never shown whole. No provider name and no fee or price on
 * this page. Needs Technical payments.disputes.view; adding proof and the pack need .edit, which the server and the
 * database check again.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StatusChip } from '@/components/ui/standard/Chips';
import { formatDate, formatFull } from '@/components/ui/standard/dates';
import { amountOnly } from '@/components/ui/standard/format';
import { Button } from '@/components/ui/standard/Button';
import { ListControls } from '@/components/ui/standard/ListControls';
import { KeyFigures, type KeyFigureItem } from '@/components/ui/standard/KeyFigure';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { icons } from '@/components/ui/standard/icons';
import { fileSize } from '@/components/ui/standard/files';
import { EVIDENCE_ITEMS, itemWords, missingItems, paymentKey, type DisputePayment, type DisputesRead } from '@/lib/payments/disputeEvidence';
import { paymentDisputesApi, PaymentDisputesError, saveFile, type PaymentDisputesApi } from '@/lib/payments/disputesApi';
import { AddProof } from './AddProof';
import { T, type Lang, type Texts } from './texts';
import '@/components/ui/standard/tokens.css';
import './paymentDisputes.css';

type Status = 'loading' | 'failed' | 'no-access' | 'ready';
type Filter = 'all' | 'complete' | 'missing' | 'proof';

interface Row extends DataRow {
  payment: DisputePayment;
  missing: ReturnType<typeof missingItems>;
}

/** What a payment is, in a few words of the page's language (the stored description is in both languages). */
function paymentName(p: DisputePayment, t: Texts): string {
  if (p.kind === 'ai_payment') {
    const invoice = p.delivery_kind === 'ai_invoice_paid' || Boolean(p.invoice_ref);
    return invoice ? t.aiInvoice : t.aiCredit;
  }
  return t.kind[p.kind];
}

const BRAND: Record<string, string> = { mada: 'mada', visa: 'Visa', master: 'Mastercard', amex: 'Amex', unionpay: 'UnionPay' };

/** The card as the screen shows it: the brand and the last four digits ("Visa •••• 1111"). */
function cardWords(p: DisputePayment): string | null {
  if (!p.card_last4) return null;
  return `${p.card_brand ? `${BRAND[p.card_brand] ?? p.card_brand} ` : ''}•••• ${p.card_last4}`;
}

/** A year never shown as the current one, so every date carries its year (a dispute can come months later). */
const LONG_AGO = new Date('2000-01-01T00:00:00Z');
const dayWithYear = (iso: string, lang: Lang) => formatDate(iso.slice(0, 10), LONG_AGO, lang);
const fullWithYear = (iso: string, lang: Lang) => formatFull(new Date(iso), LONG_AGO, lang);

/** What the search matches: the payment's name, the card's last four, the amount (as typed or shown) and the date. */
function searchText(p: DisputePayment, t: Texts, lang: Lang): string {
  const riyals = (p.amount_halalas ?? 0) / 100;
  return [paymentName(p, t), p.card_last4 ?? '', p.card_brand ?? '', String(riyals), riyals.toFixed(2), amountOnly(riyals),
    p.paid_at?.slice(0, 10) ?? '', p.paid_at ? dayWithYear(p.paid_at, lang) : ''].join(' ').toLowerCase();
}

/** The missing items in a few words: the first one or two, then how many more (the checklist names them all). */
function missingShort(missing: Row['missing'], lang: Lang, t: Texts): string {
  if (!missing.length) return t.none;
  const shown = missing.slice(0, missing.length > 2 ? 1 : 2).map((item) => itemWords(item, lang)).join(lang === 'ar' ? '، ' : ', ');
  return missing.length > 2 ? `${shown} ${t.andMore(missing.length - 1)}` : shown;
}

export default function PaymentDisputesScreen() {
  const navigate = useNavigate();
  return <PaymentDisputesPage onOpenPlan={() => navigate('/settings/plan')} />;
}

export function PaymentDisputesPage({ api = paymentDisputesApi, onOpenPlan, initialProof, initialDetails }: {
  api?: PaymentDisputesApi;
  /** The empty state's first action: open Plan and usage, where card payments start. */
  onOpenPlan?: () => void;
  /** Preview only: open the proof pop-up (or the evidence checklist) for this payment at once. */
  initialProof?: string;
  initialDetails?: string;
}) {
  const lang = useStandardLanguage() as Lang;
  const t = T[lang];
  const narrow = useNarrowScreen();
  const [status, setStatus] = useState<Status>('loading');
  const [read, setRead] = useState<DisputesRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [proofFor, setProofFor] = useState<string | null>(initialProof ?? null);
  const [detailsFor, setDetailsFor] = useState<string | null>(initialDetails ?? null);
  const [packing, setPacking] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<{ missing: number; leftOut: number } | null>(null);
  const [search, setSearch] = useState('');
  const [reread, setReread] = useState<{ key: string; state: 'busy' | 'done' } | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number; retry?: () => Promise<void> } | null>(null);

  const load = useCallback(async () => {
    try {
      setRead(await api.read());
      setStatus('ready');
    } catch (e) {
      setStatus(e instanceof PaymentDisputesError && e.kind === 'no_access' ? 'no-access' : 'failed');
      setAttempt((n) => n + 1);
      throw e;
    }
  }, [api]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);

  const rows: Row[] = useMemo(() => (read?.payments ?? []).map((payment) => ({ id: paymentKey(payment), payment, missing: missingItems(payment.missing) })), [read]);
  const counts = useMemo(() => ({
    all: rows.length,
    complete: rows.filter((r) => r.missing.length === 0).length,
    missing: rows.filter((r) => r.missing.length > 0).length,
    proof: rows.filter((r) => r.payment.proofs.length > 0).length,
  }), [rows]);
  const query = search.trim().toLowerCase();
  const shown = useMemo(() => rows.filter((r) => filter === 'all' || (filter === 'complete' ? r.missing.length === 0
    : filter === 'missing' ? r.missing.length > 0 : r.payment.proofs.length > 0))
    .filter((r) => !query || searchText(r.payment, t, lang).includes(query))
    // Payments that miss the most evidence first (P13.S5.5): they are what the person acts on; then newest first.
    .sort((a, b) => b.missing.length - a.missing.length || (b.payment.paid_at ?? '').localeCompare(a.payment.paid_at ?? '')), [rows, filter, query, t, lang]);

  const downloadPack = useCallback(async (p: DisputePayment) => {
    const key = paymentKey(p);
    setPacking(key);
    setFailure(null);
    setDownloaded(null);
    const run = async () => {
      const { blob, fileName, leftOut } = await api.pack(p.kind, p.payment_id, lang);
      saveFile(blob, fileName);
      setDownloaded({ missing: missingItems(p.missing).length, leftOut });
    };
    try {
      await run();
    } catch (e) {
      const message = e instanceof UserFacingError ? e.message : t.packFailed;
      const retryable = e instanceof PaymentDisputesError ? e.retryable || e.kind === 'failed' : true;
      setFailure((f) => ({ message, attempt: (f?.attempt ?? 0) + 1, ...(retryable ? { retry: async () => { await run(); setFailure(null); } } : {}) }));
    } finally {
      setPacking(null);
    }
  }, [api, lang, t.packFailed]);

  const dir = standardDirection(lang);
  const shell = (content: ReactNode, withTop = true) => (
    <div className={`pay-disputes${narrow ? ' pay-disputes--phone' : ''}`} dir={dir} lang={lang}>
      {withTop && (
        <PageTop title={t.title} phone={narrow} breadcrumb={[{ label: t.crumbSettings, href: '/settings' }, { label: t.title }]}
          help={{ topic: t.title, content: <><p>{t.help}</p><p>{t.helpPack}</p><p>{t.helpPrivacy}</p></> }}
          {...(status === 'ready' ? { refresh: { onClick: () => { void load().catch(() => undefined); } } } : {})} />
      )}
      {content}
    </div>
  );

  if (status === 'loading') return shell(<LoadingShapes variant="list" label={t.title} rows={5} />, false);
  if (status === 'no-access') return shell(<NoAccessState message={t.noAccess} grantedBy={t.grantedBy} />);
  if (status === 'failed' || !read) return shell(<FailedState message={t.loadFailed} attempt={attempt} onRetry={load} />);
  if (rows.length === 0) {
    return shell(<EmptyState icon={icons.empty} message={t.empty} {...(onOpenPlan ? { action: { label: t.openPlan, onClick: onOpenPlan } } : {})} />);
  }

  const canEdit = read.can_edit;
  const figures: KeyFigureItem[] = [
    { key: 'all', label: t.all, value: counts.all, hint: t.allHint },
    { key: 'missing', label: t.missing, value: counts.missing, hint: t.missingHint, tone: counts.missing > 0 ? 'danger' : 'default' },
    { key: 'complete', label: t.complete, value: counts.complete },
    { key: 'proof', label: t.withProof, value: counts.proof },
  ];

  const columns: DataColumn<Row>[] = [
    { key: 'payment', label: t.cols.payment, kind: 'text', primary: true, phone: 'title', value: (r) => paymentName(r.payment, t) },
    // The day only: the time is in the checklist and the pack.
    { key: 'date', label: t.cols.date, kind: 'date', phone: 'fact', value: (r) => r.payment.paid_at?.slice(0, 10) ?? '',
      render: (r) => (r.payment.paid_at ? dayWithYear(r.payment.paid_at, lang) : t.none) },
    { key: 'amount', label: t.cols.amount, kind: 'money', phone: 'number', value: (r) => (r.payment.amount_halalas ?? 0) / 100 },
    // The brand and the last four digits only; the first six stay in the pack (and never reach the browser).
    { key: 'card', label: t.cols.card, kind: 'text', phone: 'fact', value: (r) => cardWords(r.payment) ?? t.none,
      render: (r) => (r.payment.card_last4
        ? <span className="pay-disputes__card"><bdi dir="ltr">{cardWords(r.payment)}</bdi></span>
        : t.none) },
    { key: 'status', label: t.cols.status, kind: 'status', phone: 'chip',
      value: (r) => (r.missing.length === 0 ? { label: t.completeChip, tone: 'success' } : { label: t.missingChip(r.missing.length), tone: 'danger' }) },
    { key: 'missing', label: t.cols.missingItems, kind: 'text', phone: 'fact', value: (r) => missingShort(r.missing, lang, t) },
  ];

  const proofRow = proofFor ? rows.find((r) => r.id === proofFor) ?? null : null;
  const detailsRow = detailsFor ? rows.find((r) => r.id === detailsFor) ?? null : null;

  return shell(
    <>
      <KeyFigures label={t.figuresLabel} items={figures} selected={filter} onSelect={(key) => setFilter((key === filter ? 'all' : key) as Filter)} />
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} {...(failure.retry ? { onRetry: failure.retry } : {})} />}
      <ListControls search={search} onSearchChange={setSearch} searchLabel={t.searchLabel} searchPlaceholder={t.searchPlaceholder}
        quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} outsideFiltersOn={filter === 'all' ? 0 : 1}
        totalShownElsewhere resultCount={shown.length} onClearFilters={() => { setSearch(''); setFilter('all'); }} />
      <p className="pay-disputes__line" role="status" aria-live="polite">
        <icons.lock aria-hidden="true" size={20} /> {downloaded !== null ? t.downloaded(downloaded.missing, downloaded.leftOut) : canEdit ? t.lock : `${t.needEdit}. ${t.grantedByLine}`}
      </p>
      <DataList<Row>
        rows={shown}
        columns={columns}
        totalShownElsewhere
        filtered={filter !== 'all' || Boolean(query)}
        resetKey={`${filter}:${query}`}
        autoMore={false}
        openCue
        onOpen={(r) => setDetailsFor(r.id)}
        lateReasonLine={false}
        rowActionsLabel={t.cols.actions}
        // Without the edit key both actions are left out (P1.5: only a missing permission removes an action); the line
        // above the list says why.
        {...(canEdit ? { rowActions: (r: Row) => [
          { key: 'proof', label: `${t.addProof}: ${paymentName(r.payment, t)}`, text: t.addProof, opensDialog: true,
            icon: <icons.upload aria-hidden="true" size={20} />, next: r.missing.includes('delivery_proof'), onClick: () => setProofFor(r.id) },
          { key: 'pack', label: `${t.pack}: ${paymentName(r.payment, t)}`, text: t.pack, icon: <icons.download aria-hidden="true" size={20} />,
            ...(packing === r.id ? { busy: true } : {}), onClick: () => { void downloadPack(r.payment); } },
        ] } : {})}
      />
      {proofRow && (
        <AddProof payment={proofRow.payment} name={paymentName(proofRow.payment, t)} api={api} lang={lang} onClose={() => setProofFor(null)}
          onSaved={async () => { await load().catch(() => undefined); }} />
      )}
      {detailsRow && (
        <Evidence row={detailsRow} t={t} lang={lang} canEdit={canEdit} busy={packing === detailsRow.id}
          onClose={() => setDetailsFor(null)} onPack={() => downloadPack(detailsRow.payment)}
          reread={reread?.key === detailsRow.id ? reread.state : null}
          onReread={async () => {
            setReread({ key: detailsRow.id, state: 'busy' });
            try {
              await api.recapture(detailsRow.payment.kind, detailsRow.payment.payment_id, lang);
              await load().catch(() => undefined);
              setReread({ key: detailsRow.id, state: 'done' });
            } catch (e) {
              setReread(null);
              throw e;
            }
          }} />
      )}
    </>,
  );
}

/** The ten items of a payment's evidence as a checklist (P9.1), with the proof added by hand. One main button: the pack. */
function Evidence({ row, t, lang, canEdit, busy, onClose, onPack, reread, onReread }: {
  row: Row; t: Texts; lang: Lang; canEdit: boolean; busy: boolean; onClose: () => void; onPack: () => Promise<void>;
  reread: 'busy' | 'done' | null; onReread: () => Promise<void>;
}) {
  const p = row.payment;
  const when = (iso: string) => fullWithYear(iso, lang);
  const [rereadFailure, setRereadFailure] = useState<{ message: string; attempt: number } | null>(null);
  // Capture again: only what the payment provider holds can be read again, and only for Wassel's own payment kinds.
  const providerGap = row.missing.some((item) => item === 'card_number' || item === 'approval_code');
  const canReread = canEdit && p.kind !== 'payment_link' && providerGap;
  const rereadNow = async () => {
    setRereadFailure(null);
    try { await onReread(); } catch (e) {
      setRereadFailure((f) => ({ message: e instanceof UserFacingError ? e.message : t.failed, attempt: (f?.attempt ?? 0) + 1 }));
    }
  };
  return (
    <Overlay open onClose={onClose} title={t.detailsTitle(paymentName(p, t))}
      {...(canEdit ? { primary: { label: t.pack, busy, onClick: onPack } } : {})}
      secondary={{ label: t.close, onClick: onClose }}>
      <div className="pay-disputes__evidence">
        <dl className="pay-disputes__pairs">
          <div><dt>{t.cols.date}</dt><dd>{p.paid_at ? when(p.paid_at) : t.none}</dd></div>
          <div><dt>{t.approval}</dt><dd><bdi dir="ltr">{p.approval_code ?? t.none}</bdi></dd></div>
          {/* Masked by the database: a first word and dots, never the whole name or email. */}
          <div><dt>{t.payerLine}</dt><dd>{p.payer_name ?? t.none}{p.payer_email && <> · <bdi dir="ltr">{p.payer_email}</bdi></>}</dd></div>
        </dl>
        <ul className="pay-disputes__checklist" aria-label={t.cols.status}>
          {EVIDENCE_ITEMS.map((item) => {
            const missing = row.missing.includes(item);
            return (
              <li key={item}>
                <span>{itemWords(item, lang)}</span>
                <StatusChip tone={missing ? 'danger' : 'success'}>{missing ? t.absent : t.present}</StatusChip>
              </li>
            );
          })}
        </ul>
        {canReread && (
          <div className="pay-disputes__reread">
            <span>{t.rereadWhy}</span>
            <Button tone="secondary" busy={reread === 'busy'} onClick={() => { void rereadNow(); }}>{t.reread}</Button>
          </div>
        )}
        {reread === 'done' && !providerGap && <p className="pay-disputes__quiet" role="status">{t.rereadDone}</p>}
        {rereadFailure && <FailureBanner message={rereadFailure.message} attempt={rereadFailure.attempt} onClose={() => setRereadFailure(null)} onRetry={rereadNow} />}
        {p.delivery_kind && p.delivered_at && <p className="pay-disputes__quiet">{t.delivery[p.delivery_kind]} · {when(p.delivered_at)}</p>}
        <h3>{t.proofs}</h3>
        {p.proofs.length === 0 ? <p className="pay-disputes__quiet">{t.noProofs}</p> : (
          <ul className="pay-disputes__proofs">
            {p.proofs.map((proof) => (
              <li key={proof.id}>
                {proof.note && <span>{proof.note}</span>}
                {proof.file_name && <span className="pay-disputes__file"><bdi>{proof.file_name}</bdi>{proof.file_size ? <> · <bdi>{fileSize(proof.file_size, lang)}</bdi></> : null}</span>}
                <span className="pay-disputes__quiet">{t.addedBy(proof.added_by, when(proof.added_at))}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Overlay>
  );
}
