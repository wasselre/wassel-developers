import { useEffect, useRef, useState, lazy, Suspense } from 'react';
import VideoTranscriptSection from '@/components/files/VideoTranscriptSection';
import { useTranslation } from 'react-i18next';
import { Download, Link2, Pencil, RefreshCw, Share2, Shield, Trash2 } from 'lucide-react';
import type { FileRow } from '@/types';
import {
  isOfficePreviewMime,
  renameFile,
  requestOfficePreview,
  signDownloadUrl,
  signViewUrl,
} from '@/lib/files/client';
import { useAppStore } from '@/stores/appStore';
import { serviceOn } from '@/lib/services';
import { formatBytes, kindIcon, kindLabel } from '@/lib/files/format';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { LoadingShapes } from '@/components/ui/standard/States';
import FileLinksPanel from './FileLinksPanel';

// The standard PDF reader (pdf.js), lazy so its worker only loads when a PDF opens.
const PdfView = lazy(() => import('@/components/ui/standard/PdfView'));

function PdfFill({ url, name }: { url: string; name: string }) {
  return (
    <div className="w-full h-full min-h-[60vh]" data-files-preview="pdf">
      <Suspense fallback={<LoadingShapes variant="cards" rows={1} label={name} />}>
        <PdfView url={url} name={name} />
      </Suspense>
    </div>
  );
}

interface Props {
  file: FileRow | null;
  open: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onShare: (f: FileRow) => void;
  onPermissions: (f: FileRow) => void;
  onDelete: (f: FileRow) => void;
  /** Called after a successful rename so callers can refresh their lists. */
  onRenamed?: (file: FileRow) => void;
}

/**
 * Full-screen file viewer. Branches by MIME:
 *   image/*           → <img> lightbox
 *   application/pdf   → in-app PdfViewer (pdf.js) — NOT the browser plugin
 *   office docs       → converted to PDF, same in-app PdfViewer
 *   video/*           → <video controls>
 *   audio/*           → <audio controls>
 *   else              → metadata card + Download button
 */
export default function FilePreviewModal({
  file,
  open,
  canEdit,
  canDelete,
  onClose,
  onShare,
  onPermissions,
  onDelete,
  onRenamed,
}: Props) {
  const { t } = useTranslation();
  const isAr = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** Local override for the displayed name so a successful rename is visible
   *  immediately without waiting for the parent to refresh the FileRow. */
  const [displayName, setDisplayName] = useState<string>('');
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  /** Links rail (project link + linked records). Open by default on wide
   *  screens; a header toggle controls it everywhere. */
  const [showLinks, setShowLinks] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  useEffect(() => {
    if (!open || !file) {
      setUrl(null);
      setRenaming(false);
      return;
    }
    let cancelled = false;
    setDisplayName(file.original_name);
    // Office documents render through the converted-PDF pipeline (OfficePreview
    // owns its own URL lifecycle) — signing the original here would be a
    // wasted round-trip for a URL nothing renders.
    if (isOfficePreviewMime(file.mime_type)) {
      setUrl(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void signViewUrl(file.id)
      .then((res) => {
        if (!cancelled) setUrl(res.url);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, file]);

  if (!open || !file) return null;

  const Icon = kindIcon[file.kind];
  // Rename only changes the display name — it never breaks a record's pointer
  // (records reference files by id, not name) — so it's safe to expose wherever
  // the user owns the file, even in record-field previews that pass
  // canEdit=false to hide share/permissions/delete. Owner check mirrors the
  // Files-page logic; the server's RLS is still the authoritative gate.
  const ownsFile = !!currentUserId && file.uploaded_by_user_id === currentUserId;
  const showRename = canEdit || ownsFile;

  const handleDownload = async () => {
    try {
      const res = await signDownloadUrl(file.id);
      window.location.href = res.url;
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleStartRename = () => {
    setRenameDraft(displayName || file.original_name);
    setRenaming(true);
  };

  const handleCommitRename = async () => {
    const next = renameDraft.trim();
    if (!next || next === (displayName || file.original_name)) {
      setRenaming(false);
      return;
    }
    setRenameBusy(true);
    try {
      const updated = await renameFile(file.id, next);
      setDisplayName(updated.original_name);
      setRenaming(false);
      onRenamed?.(updated);
    } catch {
      /* surfaceError already toasted */
    } finally {
      setRenameBusy(false);
    }
  };

  const name = displayName || file.original_name;
  const primary = renaming
    ? {
        label: t('common.save'),
        onClick: () => handleCommitRename(),
        busy: renameBusy,
        disabledReason: renameDraft.trim() ? undefined : t('files.actions.rename'),
      }
    : { label: t('files.actions.download'), onClick: () => handleDownload() };

  return (
    <Overlay
      open={open}
      onClose={renaming ? () => setRenaming(false) : onClose}
      closeBlocked={renameBusy}
      title={name}
      // Opened from inside another dialog (Library details, the Drive picker), it takes that dialog's place and
      // closing it returns there: only one dialog is ever active. Opened on its own, this changes nothing.
      replace
      size="wide"
      primary={primary}
    >
      <div className="flex flex-col gap-3" data-files-preview-root>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-sm text-charcoal/70">
            <Icon size={18} className="shrink-0 text-charcoal/60" aria-hidden />
            <span>{kindLabel(file.kind, isAr)} · {formatBytes(file.size_bytes, isAr)}</span>
          </div>
          {!renaming && (
            <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label={name}>
              <IconButton
                label={t('files.links.panel_toggle')}
                icon={<Link2 size={18} aria-hidden />}
                aria-pressed={showLinks}
                onClick={() => setShowLinks((v) => !v)}
              />
              {showRename && (
                <IconButton label={t('files.actions.rename')} icon={<Pencil size={18} aria-hidden />} onClick={handleStartRename} />
              )}
              {canEdit && serviceOn('/api/share-links/create') && (
                <IconButton label={t('files.actions.share')} icon={<Share2 size={18} aria-hidden />} onClick={() => onShare(file)} />
              )}
              {canEdit && (
                <IconButton label={t('files.actions.permissions')} icon={<Shield size={18} aria-hidden />} onClick={() => onPermissions(file)} />
              )}
              {canDelete && (
                <IconButton tone="danger" label={t('files.actions.delete')} icon={<Trash2 size={18} aria-hidden />} onClick={() => onDelete(file)} />
              )}
            </div>
          )}
        </div>

        {renaming && (
          <form onSubmit={(e) => { e.preventDefault(); void handleCommitRename(); }}>
            <TextField id="preview-rename" label={t('files.actions.rename')} value={renameDraft} dir="auto"
              disabled={renameBusy} onChange={(v) => setRenameDraft(v)} />
          </form>
        )}

        {/* Body: the file itself, and the links rail beside it on wide screens. */}
        <div className="flex flex-col lg:flex-row gap-3 min-h-0">
          <div className="flex-1 min-w-0 flex items-center justify-center rounded-xl bg-cream/40 min-h-[40vh] overflow-auto">
            {isOfficePreviewMime(file.mime_type) ? (
              <OfficePreview file={file} onDownload={handleDownload} />
            ) : (
              <>
                {loading && <LoadingShapes variant="cards" rows={1} label={name} />}
                {!loading && url && <PreviewBody file={file} url={url} name={name} onDownload={handleDownload} />}
                {!loading && !url && (
                  <p role="alert" className="text-sm text-(--standard-danger)">{t('files.upload.failed')}</p>
                )}
              </>
            )}
          </div>
          {/* FileLinksPanel includes the unified linked-records list (UsedInPanel). */}
          {showLinks && <FileLinksPanel fileId={file.id} canEdit={canEdit} />}
        </div>
      </div>
    </Overlay>
  );
}

/**
 * Office documents (DOC/DOCX/PPT/PPTX/XLS/XLSX): rendered via the cached
 * LibreOffice→PDF conversion. First open of a file kicks the conversion and
 * polls /api/files/office-preview until ready (typically a few seconds);
 * every later open is instant from cache. Failure shows a download card with
 * a Retry button — never a dead spinner.
 */
const OFFICE_POLL_MS = 2_500;
const OFFICE_POLL_TIMEOUT_MS = 150_000;

function OfficePreview({ file, onDownload }: { file: FileRow; onDownload: () => void }) {
  const { t } = useTranslation();
  // No converter here: go straight to the download, with nothing to retry.
  const convertible = serviceOn('/api/files/office-preview');
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>(convertible ? 'loading' : 'failed');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bumped to cancel a stale poll chain when the file changes or a retry
   *  starts a fresh one. */
  const pollGenRef = useRef(0);

  const startPolling = (retry: boolean) => {
    const gen = ++pollGenRef.current;
    const startedAt = Date.now();
    setState('loading');
    setPdfUrl(null);
    setError(null);

    const tick = async (isFirst: boolean) => {
      const res = await requestOfficePreview(file.id, isFirst && retry);
      if (pollGenRef.current !== gen) return; // superseded
      if (res.status === 'ready' && res.url) {
        setPdfUrl(res.url);
        setState('ready');
        return;
      }
      if (res.status === 'failed') {
        setError(res.error ?? null);
        setState('failed');
        return;
      }
      if (Date.now() - startedAt > OFFICE_POLL_TIMEOUT_MS) {
        setError(t('files.preview.timeout'));
        setState('failed');
        return;
      }
      window.setTimeout(() => void tick(false), OFFICE_POLL_MS);
    };
    void tick(true);
  };

  useEffect(() => {
    if (!convertible) return;
    startPolling(false);
    return () => {
      pollGenRef.current += 1; // cancel in-flight chain on unmount/file change
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  if (state === 'loading') {
    return (
      <div className="p-8 flex flex-col items-center gap-4 max-w-md w-full mx-4 text-center" role="status">
        <LoadingShapes variant="cards" rows={1} label={t('files.preview.preparing')} />
        <div className="font-bold text-charcoal">{t('files.preview.preparing')}</div>
        <p className="text-charcoal/60 text-sm">{t('files.preview.preparing_hint')}</p>
      </div>
    );
  }

  if (state === 'failed') {
    const Icon = kindIcon[file.kind];
    return (
      <div className="p-8 flex flex-col items-center gap-4 max-w-md w-full mx-4 text-center">
        <Icon size={48} className="text-charcoal/40" aria-hidden />
        <div className="font-bold text-charcoal">{t('files.preview.unavailable')}</div>
        {error && <p className="text-charcoal/50 text-xs wrap-break-word max-w-full">{error}</p>}
        <div className="flex flex-col gap-2 w-full">
          {convertible && (
            <Button tone="main" fullWidth icon={<RefreshCw size={16} aria-hidden />} onClick={() => startPolling(true)}>
              {t('files.preview.retry')}
            </Button>
          )}
          <Button tone={convertible ? 'secondary' : 'main'} fullWidth icon={<Download size={16} aria-hidden />} onClick={onDownload}>
            {t('files.actions.download')}
          </Button>
        </div>
      </div>
    );
  }

  // ready — render the converted PDF in the same in-app viewer as native PDFs.
  return pdfUrl ? <PdfFill url={pdfUrl} name={file.original_name} /> : null;
}

function PreviewBody({ file, url, name, onDownload }: { file: FileRow; url: string; name: string; onDownload: () => void }) {
  const { t } = useTranslation();
  const Icon = kindIcon[file.kind];

  if (file.kind === 'image') {
    // The picture itself, never cropped or recoloured.
    return <img src={url} alt={name} className="max-w-full max-h-[75vh] object-contain" data-files-preview="image" />;
  }
  if (file.kind === 'pdf') {
    return <PdfFill url={url} name={name} />;
  }
  if (file.kind === 'video') {
    return (
      // The player, then what the video says: its short AI description and the
      // spoken-word transcript, readable without leaving the preview.
      <div className="flex max-h-[75vh] w-full max-w-3xl flex-col items-center gap-3 overflow-y-auto p-2" data-files-preview="video">
        <video src={url} controls autoPlay className="max-w-full max-h-[55vh] rounded-lg" aria-label={name} />
        <div className="w-full space-y-2 px-1">
          {file.ai_description && (
            <p className="text-xs leading-relaxed text-charcoal/70" dir="auto">{file.ai_description}</p>
          )}
          <VideoTranscriptSection
            fileId={file.id}
            title={file.original_name}
            durationSeconds={file.duration_seconds}
            description={file.ai_description}
          />
        </div>
      </div>
    );
  }
  if (file.kind === 'audio') {
    return (
      <div className="p-8 flex flex-col items-center gap-4 max-w-md w-full mx-4" data-files-preview="audio">
        <Icon size={48} className="text-copper" aria-hidden />
        <div className="font-bold text-charcoal text-center" dir="auto">{name}</div>
        <audio src={url} controls autoPlay className="w-full" aria-label={name} />
      </div>
    );
  }
  // document / archive / other: what it is, and the download as the way in.
  return (
    <div className="p-10 flex flex-col items-center gap-4 max-w-md w-full mx-4" data-files-preview="other">
      <Icon size={64} className="text-charcoal/40" aria-hidden />
      <div className="font-bold text-charcoal text-center text-lg" dir="auto">{name}</div>
      <p className="text-sm text-charcoal/60 text-center">{t('files.preview.unavailable')}</p>
      <Button tone="secondary" icon={<Download size={16} aria-hidden />} onClick={onDownload}>
        {t('files.actions.download')}
      </Button>
    </div>
  );
}
