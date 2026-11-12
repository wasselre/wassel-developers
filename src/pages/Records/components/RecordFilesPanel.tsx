import { appLocalStorage } from '../../../lib/isolation/storage';
/**
 * Phase 3 · B6 — the unified Files panel on a record form.
 *
 * Spec §9: "One component, RecordFilesPanel, mounted on every record form... It
 * queries file_links for (model_id, record_id) and groups by role."
 *
 * ── THIS IS THE SURFACE THAT MAKES MANY-TO-MANY VISIBLE ───────────────────
 * The same brochure genuinely appears under a project and three units, and the
 * panel says **linked**, not copied. That is the one piece of conceptual load
 * Phase 3 puts on users, and it is worth it: the alternative is a Files UI that
 * silently disagrees with the record form.
 *
 * ── DERIVED ENTRIES ARE READ-ONLY, AND SAY WHY ────────────────────────────
 * An entry that comes from a record FIELD cannot be unlinked here — the truth
 * is the field, and removing the projection would either do nothing or make
 * this panel disagree with the form two inches above it. Those rows show where
 * they come from instead. Only a manual link has a remove button.
 *
 * ── IT DOES NOT REPLACE DOCUMENT GENERATION ───────────────────────────────
 * The spec describes this panel as replacing "the current split between
 * LinkedDocumentsPanel and RecordDocumentsPanel". It replaces the FIRST.
 * RecordDocumentsPanel is the document-GENERATION surface (template picker,
 * job polling, send-to-customer) backed by its own worker queue; folding that
 * into this panel is cosmetic reorganisation with real regression risk, and
 * generated PDFs already appear HERE anyway — the generator writes a
 * `document_links` row, so its output arrives through the projection like
 * everything else. Deliberate scope call, recorded rather than silent.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2, Circle, Download, Link2, Lock, Paperclip, Plus, Unlink, Upload,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useAppStore } from '@/stores/appStore';
import { formatBytes, kindIcon } from '@/lib/files/format';
import { getFile, signDownloadUrl, signViewUrls, uploadFile } from '@/lib/files/client';
import { errorText, listDocumentTypes } from '@/lib/files/library';
import {
  detachFileFromRecord, groupByRole, listRecordFiles, type RecordFileEntry,
} from '@/lib/files/recordFiles';
import type { FileDocumentTypeRow, FileRow } from '@/types';
import { documentTypeLabel } from '@/pages/Files/library/labels';
import { useHas } from '@/lib/access/useAccess';
import { useIsAdmin } from '@/hooks/usePermission';
import { reachLabel } from '@/lib/files/reach';
import FilePreviewModal from '@/pages/Files/components/FilePreviewModal';
import AttachExistingFileModal from './AttachExistingFileModal';
import '../records.css';

interface Props {
  modelId: string;
  recordId: string;
}

/** Stand-in reads for the local design preview only (like installAccessPreviewRpc): sample files, no network. */
interface RecordFilesPreview {
  list: (modelId: string, recordId: string) => Promise<RecordFileEntry[]>;
  types: () => Promise<FileDocumentTypeRow[]>;
}
let filesPreview: RecordFilesPreview | null = null;
export function installRecordFilesPreview(preview: RecordFilesPreview) {
  if (!import.meta.env.DEV) throw new Error('Stand-in record files are for local previews only.');
  filesPreview = preview;
}
const readRecordFiles = (modelId: string, recordId: string) =>
  (import.meta.env.DEV && filesPreview ? filesPreview.list(modelId, recordId) : listRecordFiles(modelId, recordId));
const readDocumentTypes = () => (import.meta.env.DEV && filesPreview ? filesPreview.types() : listDocumentTypes());

/** Records whose files are deal papers (docs/library.md): a client and what hangs on it. */
const DEAL_MODELS = new Set(['clients', 'reservations', 'offer_prices', 'financing', 'ownership_transfer']);
/** Records whose files are project material. */
const PROJECT_MODELS = new Set(['all_projects', 'our_projects', 'project_details', 'units']);
/** The papers a deal needs, in the order they usually arrive. */
const DEAL_PAPERS: Array<{ type: string; ar: string; en: string }> = [
  { type: 'national_id', ar: 'الهوية', en: 'National ID' },
  { type: 'reservation_form', ar: 'نموذج الحجز', en: 'Reservation form' },
  { type: 'sales_contract', ar: 'عقد البيع', en: 'Sales contract' },
  { type: 'payment_receipt', ar: 'إيصال الدفع', en: 'Payment receipt' },
];

export default function RecordFilesPanel({ modelId, recordId }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isAr = useAppStore((s) => s.language === 'ar');
  const narrow = useNarrowScreen();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const modelName = useAppStore((s) => s.models.find((m) => m.id === modelId)?.name ?? '');
  const isDeal = DEAL_MODELS.has(modelName);
  const isProject = PROJECT_MODELS.has(modelName);
  // Each button asks the permission its shelf gives (the database checks again):
  // project material needs project_files.manage, deal papers deal_papers.manage, and attaching an
  // existing file writes a manual link, which only system owners and files.manage may do.
  const canManageProject = useHas('inventory', 'project_files.manage');
  const canSeePapers = useHas('sales', 'deal_papers.view');
  const canManagePapers = useHas('sales', 'deal_papers.manage');
  const owner = useIsAdmin();
  const canUpkeep = useHas('technical', 'files.manage');
  const canUpload = owner || canUpkeep || (isProject ? canManageProject : true);
  const canAttach = owner || canUpkeep;
  /** The type the next upload gets; set by a paper's Add button. */
  const [uploadType, setUploadType] = useState<string | null>(null);

  const [entries, setEntries] = useState<RecordFileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [types, setTypes] = useState<FileDocumentTypeRow[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [detachTarget, setDetachTarget] = useState<RecordFileEntry | null>(null);
  // Signed thumbnails for the image files in the panel (one batch request, the
  // same pattern the Library uses) and the row currently open in the full
  // preview modal.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [previewRow, setPreviewRow] = useState<FileRow | null>(null);
  // Grid (file/thumbnail-focused) vs list (name + metadata-focused), the same
  // two layouts the Files Library offers. Remembered per browser.
  const [layout, setLayout] = useState<'grid' | 'list'>(() => {
    if (typeof window === 'undefined') return 'grid';
    return appLocalStorage.getItem('wassell_record_files_layout') === 'list' ? 'list' : 'grid';
  });
  const changeLayout = useCallback((next: 'grid' | 'list') => {
    setLayout(next);
    try { appLocalStorage.setItem('wassell_record_files_layout', next); } catch { /* private mode — the choice still applies this session */ }
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setEntries(await readRecordFiles(modelId, recordId));
    } catch (e) {
      // A record whose files could not load must NOT render as a record with
      // no files. Separate state, separate screen, with a retry.
      setError(errorText(e));
      setLoadAttempt((n) => n + 1);
      setEntries([]);
    }
  }, [modelId, recordId]);

  useEffect(() => { void load(); }, [load]);

  // Upload NEW files straight into this record: uploadFile stamps model_id +
  // record_id, which converges into file_links, so they appear here at once —
  // no separate trip to the Library. Failures are surfaced by uploadFile.
  const onUpload = useCallback(async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(fileList)) {
        await uploadFile(file, { modelId, recordId, documentType: uploadType });
      }
      await load();
    } catch {
      // uploadFile toasted; whatever succeeded before the failure is kept.
    } finally {
      setUploading(false);
      setUploadType(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [modelId, recordId, load, uploadType]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await readDocumentTypes();
        if (!cancelled) setTypes(list);
      } catch {
        // listDocumentTypes toasted. Labels fall back to the raw slug — ugly
        // but true, and far better than refusing to render the panel.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Thumbnails: one batch sign for the image files on show, exactly as the
  // Library page does — a tile never signs its own URL. Ids are de-duplicated
  // because the same file legitimately appears under more than one role. A
  // failure is silent (signViewUrls surfaces it): a thumbnail is decoration and
  // the tile falls back to its kind icon.
  useEffect(() => {
    const imageIds = [
      ...new Set((entries ?? []).filter((e) => e.file.kind === 'image').map((e) => e.file.id)),
    ];
    if (imageIds.length === 0) { setThumbs({}); return; }
    let cancelled = false;
    void (async () => {
      try {
        const map = await signViewUrls(imageIds);
        if (!cancelled) setThumbs(map);
      } catch {
        if (!cancelled) setThumbs({});
      }
    })();
    return () => { cancelled = true; };
  }, [entries]);

  const openPreview = useCallback(async (fileId: string) => {
    try {
      // FilePreviewModal needs the full storage row (mime, preview cache); the
      // record-files payload deliberately omits those, so one row is fetched on
      // demand rather than widening every entry.
      const row = await getFile(fileId);
      if (row) setPreviewRow(row);
    } catch {
      // getFile toasted.
    }
  }, []);

  const onDetach = useCallback(async () => {
    const target = detachTarget;
    if (!target) return;
    // A failure rejects, so the confirmation keeps the dialog open and says why (detachFileFromRecord also toasted).
    await detachFileFromRecord(target.file.id, modelId, recordId);
    setDetachTarget(null);
    await load();
  }, [detachTarget, modelId, recordId, load]);

  const download = useCallback(async (fileId: string) => {
    try {
      const { url } = await signDownloadUrl(fileId);
      window.open(url, '_blank', 'noopener');
    } catch {
      // signDownloadUrl surfaced it.
    }
  }, []);

  const linkedIds = useMemo(
    () => new Set((entries ?? []).map((e) => e.file.id)),
    [entries],
  );
  const groups = useMemo(() => groupByRole(entries ?? []), [entries]);

  // A doc opens its editor; everything else opens the full previewer — images,
  // PDFs, video, audio and office files all render inline there, so a record
  // reads like the Library rather than forcing a download to see what a file is.
  const openEntry = (e: RecordFileEntry) => {
    if (e.file.kind === 'wassel_doc') navigate(`/files/doc/${e.file.id}`);
    else void openPreview(e.file.id);
  };

  // Where a non-removable row comes from — a field, or another derivation.
  const sourceSuffix = (e: RecordFileEntry) =>
    e.removable ? null : (
      <span className="records-tools" style={{ gap: 4 }}>
        <Lock size={12} aria-hidden="true" />
        {e.sourceField ? t('files.record.from_field', { field: e.sourceField }) : t('files.record.derived')}
      </span>
    );

  // How far the file may go, on every tile and row: the first thing to know before sending it.
  const reachChip = (e: RecordFileEntry) => e.file.reach ? (
    <StatusChip tone={e.file.reach_waiting ? 'sand' : 'quiet'}>
      {e.file.reach_waiting ? (isAr ? 'بانتظار الاعتماد' : 'Waiting for approval') : reachLabel(e.file.reach, isAr)}
    </StatusChip>
  ) : null;

  const fileActions = (e: RecordFileEntry) => (
    <span className="records-file__actions">
      <IconButton
        label={`${t('files.library.download')} — ${e.file.title}`}
        icon={<Download />}
        onClick={() => void download(e.file.id)}
      />
      {e.removable && (
        <IconButton
          tone="danger"
          label={`${t('files.record.unlink')} — ${e.file.title}`}
          icon={<Unlink />}
          onClick={() => setDetachTarget(e)}
        />
      )}
    </span>
  );

  // Grid: file-focused. A big thumbnail (or the kind icon) leads; name + size sit under it; download / unlink are
  // always shown (a phone has no hover).
  const renderTile = (e: RecordFileEntry) => {
    const Icon = kindIcon[e.file.kind];
    const thumb = thumbs[e.file.id];
    return (
      <div key={e.link_id} className="records-file">
        <button type="button" onClick={() => openEntry(e)} className="records-file__open" aria-label={isAr ? `فتح ${e.file.title}` : `Open ${e.file.title}`}>
          <span className="records-file__thumb">
            {thumb ? <img src={thumb} alt="" loading="lazy" /> : <Icon aria-hidden="true" />}
          </span>
          <span className="records-file__text">
            <span className="records-file__title" dir="auto" title={e.file.title}>{e.file.title}</span>
            <span className="records-file__meta">
              <Num>{formatBytes(e.file.size_bytes, isAr)}</Num>
              {reachChip(e)}
              {sourceSuffix(e)}
            </span>
          </span>
        </button>
        {fileActions(e)}
      </div>
    );
  };

  // List: name + metadata focused. A small thumbnail, the title, and the type · size line; actions at the end.
  const renderRow = (e: RecordFileEntry) => {
    const Icon = kindIcon[e.file.kind];
    const thumb = thumbs[e.file.id];
    return (
      <div key={e.link_id} className="records-file records-file--row">
        <button type="button" onClick={() => openEntry(e)} className="records-file__open" aria-label={isAr ? `فتح ${e.file.title}` : `Open ${e.file.title}`}>
          <span className="records-file__thumb">
            {thumb ? <img src={thumb} alt="" loading="lazy" /> : <Icon aria-hidden="true" />}
          </span>
          <span className="records-file__text">
            <span className="records-file__title" dir="auto" title={e.file.title}>{e.file.title}</span>
            <span className="records-file__meta">
              {documentTypeLabel(e.file.document_type, types, isAr)} · <Num>{formatBytes(e.file.size_bytes, isAr)}</Num>
              {reachChip(e)}
              {sourceSuffix(e)}
            </span>
          </span>
        </button>
        {fileActions(e)}
      </div>
    );
  };

  return (
    <section className={`records-panel${narrow ? ' records-panel--phone' : ''}`} aria-labelledby={`record-files-${recordId}`}>
      <div className="records-panel__head">
        <h2 id={`record-files-${recordId}`} className="records-panel__title">
          <Paperclip aria-hidden="true" />
          {t('files.record.panel_title')}
          {entries && entries.length > 0 && <Num className="records-note">{entries.length}</Num>}
        </h2>
        <div className="records-tools">
          {/* Grid (files) vs list (names + metadata) — the same choice /files offers. */}
          <ChoiceButtons
            label={isAr ? 'عرض الملفات' : 'Show files as'}
            options={[
              { value: 'grid', label: t('files.library.layout.grid') },
              { value: 'list', label: t('files.library.layout.list') },
            ]}
            value={layout}
            onChange={(next) => changeLayout(next as 'grid' | 'list')}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            aria-label={t('files.record.upload_new')}
            onChange={(e) => void onUpload(e.target.files)}
          />
          {canUpload && (
            <Button
              tone="secondary"
              icon={<Upload />}
              busy={uploading}
              onClick={() => { setUploadType(null); fileInputRef.current?.click(); }}
            >
              {t('files.record.upload_new')}
            </Button>
          )}
          {canAttach && (
            <Button tone="quiet" icon={<Link2 />} onClick={() => setAttachOpen(true)}>
              {t('files.record.attach_existing')}
            </Button>
          )}
        </div>
      </div>

      {isDeal && canSeePapers && entries !== null && !error && (
        <div className="records-papers" role="group" aria-label={isAr ? 'أوراق الصفقة' : 'Deal papers'}>
          <p className="records-note">
            {isAr ? 'أوراق الصفقة · لفريق الصفقة فقط' : 'Deal papers · the deal team only'}
          </p>
          <div className="records-papers__list">
            {DEAL_PAPERS.map((p) => {
              const have = entries.some((e) => e.file.document_type === p.type || e.role === p.type);
              const label = isAr ? p.ar : p.en;
              return have || !canManagePapers ? (
                <StatusChip key={p.type} tone={have ? 'success' : 'quiet'}>
                  <span className="records-tools" style={{ gap: 4 }}>
                    {have ? <CheckCircle2 size={14} aria-hidden="true" /> : <Circle size={14} aria-hidden="true" />}
                    {label}
                    <span className="sr-only">{have ? (isAr ? '(موجودة)' : '(on file)') : (isAr ? '(ناقصة)' : '(missing)')}</span>
                  </span>
                </StatusChip>
              ) : (
                <Button
                  key={p.type}
                  tone="quiet"
                  icon={<Plus />}
                  disabled={uploading}
                  onClick={() => { setUploadType(p.type); fileInputRef.current?.click(); }}
                >
                  {isAr ? `أضف ${label}` : `Add ${label}`}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {error ? (
        // A record whose files could not load never reads as a record with no files: the reason and a retry.
        <FailureBanner
          message={`${t('files.record.load_failed')} — ${error}`}
          attempt={loadAttempt}
          onRetry={async () => { await load(); }}
          onClose={() => setError(null)}
        />
      ) : entries === null ? (
        <LoadingShapes variant="cards" label={isAr ? 'جارٍ تحميل الملفات' : 'Loading the files'} rows={2} />
      ) : entries.length === 0 ? (
        <p className="records-note">{t('files.record.empty')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((g) => (
            <section key={g.role} aria-label={documentTypeLabel(g.role, types, isAr)}>
              <h3 className="records-panel__group-title">
                {documentTypeLabel(g.role, types, isAr)} <Num>{g.entries.length}</Num>
              </h3>
              <div className={layout === 'grid' ? 'records-files-grid' : 'records-files-list'}>
                {g.entries.map((e) => (layout === 'grid' ? renderTile(e) : renderRow(e)))}
              </div>
            </section>
          ))}
        </div>
      )}

      <AttachExistingFileModal
        open={attachOpen}
        modelId={modelId}
        recordId={recordId}
        types={types}
        alreadyLinkedFileIds={linkedIds}
        onClose={() => setAttachOpen(false)}
        onAttached={() => { void load(); }}
      />

      {/* The honest warning: an edge proven by a field AND a manual link does not disappear when the manual link
          goes, so the confirmation says so instead of promising a removal the panel will not show. */}
      <ConfirmAction
        open={Boolean(detachTarget)}
        onClose={() => setDetachTarget(null)}
        title={t('files.record.unlink_title')}
        consequence={`${t('files.record.unlink_message', { name: detachTarget?.file.title ?? '' })}${detachTarget?.survivesRemoval ? ` ${t('files.record.unlink_survives')}` : ''}`}
        actionLabel={t('files.record.unlink')}
        onConfirm={onDetach}
      />

      {/* The same full-screen previewer the Files Library uses. Read-only from a record: canEdit/canDelete are false
          so it hides share/permissions/delete and never mutates links. A rename (owner-only) refreshes the panel. */}
      <FilePreviewModal
        file={previewRow}
        open={Boolean(previewRow)}
        canEdit={false}
        canDelete={false}
        onClose={() => setPreviewRow(null)}
        onShare={() => {}}
        onPermissions={() => {}}
        onDelete={() => {}}
        onRenamed={() => { void load(); }}
      />
    </section>
  );
}
